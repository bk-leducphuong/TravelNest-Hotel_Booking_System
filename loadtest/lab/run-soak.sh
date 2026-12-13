#!/usr/bin/env bash
#
# VM capacity/endurance runner. Runs on the KVM host next to the guest, starts
# both in-guest collectors (API pods + worker/MySQL/Redis/node), runs one k6
# soak, copies the collectors into the run directory, and re-summarizes the
# evidence with the run window.
#
#   TN_VM_SSH="ssh -n -p 2222 ubuntu@127.0.0.1" \
#   ./loadtest/lab/run-soak.sh 120 10m p1-worker-telemetry 4 1
#
#   args: <rate> <duration> <run-id> [expected-replicas] [expected-cpu]
#
# Environment (defaults match the lab on this machine):
#   TN_VM_DIR       ~/travelnest-vm          guest scripts/KUBECONFIG on the host
#   TN_REPO         ~/travelnest-loadtest    checkout used by run.sh on the host
#   TN_BASE_URL     http://api.travelnest.local:8080
#   TN_VM_SSH       ssh command for the guest (must be non-interactive)
#   TN_DOCKER_CPUSET 12-19                   isolate the generator from the VM
#
# The combined collector is what closes the P1 evidence gap: the API scraper
# alone cannot show worker queue/backlog behaviour, so a capacity run without
# it is not valid evidence for the bottleneck explanation.
set -euo pipefail

RATE="${1:?rate}"
DURATION="${2:?duration}"
RUN_ID="${3:?run id}"
REPLICAS="${4:-2}"
CPU="${5:-1}"

REPO="${TN_REPO:-$HOME/travelnest-loadtest}"
VM_DIR="${TN_VM_DIR:-$HOME/travelnest-vm}"
BASE_URL="${TN_BASE_URL:-http://api.travelnest.local:8080}"
VM_SSH="${TN_VM_SSH:-ssh -n -p 2222 -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null ubuntu@127.0.0.1}"

export PATH="$HOME/travelnest-tools/node/bin:$HOME/travelnest-tools/bin:$PATH"
export KUBECONFIG="${KUBECONFIG:-$VM_DIR/kubeconfig}"
export BASE_URL
export HOST_ALIAS_IP="${HOST_ALIAS_IP:-127.0.0.1}"
export DOCKER_CPUSET="${TN_DOCKER_CPUSET:-12-19}"
export LOADTEST_CAPTURE_ENV=1
export LOADTEST_GENERATOR_SAMPLE=1

ready=$(kubectl -n travelnest get deploy api -o jsonpath="{.status.readyReplicas}")
spec=$(kubectl -n travelnest get deploy api -o jsonpath="{.spec.replicas}")
cpu=$(kubectl -n travelnest get deploy api -o jsonpath="{.spec.template.spec.containers[0].resources.limits.cpu}")
worker_ready=$(kubectl -n travelnest get deploy worker -o jsonpath="{.status.readyReplicas}")
[[ "$ready" == "$REPLICAS" && "$spec" == "$REPLICAS" && "$cpu" == "$CPU" ]] || {
  echo "shape mismatch: ready=$ready spec=$spec cpu=$cpu expected=$REPLICAS/$CPU" >&2
  exit 1
}
[[ "$worker_ready" == "1" ]] || {
  echo "worker is not ready (ready=$worker_ready); worker telemetry/capacity evidence would be invalid" >&2
  exit 1
}

# Observe the running application independently of the harness checkout commit.
# The manifest's commit block already records the harness; an unknown image
# source revision must stay null, never become `git rev-parse HEAD` here.
api_observation=$(node "$REPO/loadtest/scripts/telemetry/observe-deployment.mjs" \
  --target local --kubernetes --require-ready --json)
worker_observation=$(node "$REPO/loadtest/scripts/telemetry/observe-deployment.mjs" \
  --target local --kubernetes --require-ready --deployment worker --json)
export DEPLOYMENT_JSON="$(jq -nc --argjson api "$api_observation" --argjson worker "$worker_observation" \
  '$api + {worker: $worker}')"
# Container allocation is declared separately from sampled CPU/RSS telemetry.
export LOADTEST_GENERATOR_JSON="$(jq -nc --arg name "$(hostname)" --arg cpuset "$DOCKER_CPUSET" \
  --arg location 'lab host, separate CPU set from VM' \
  '{name:$name, cpuset:$cpuset, location:$location, runtime:"docker"}')"

scp -q -P 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
  "$REPO/loadtest/scripts/telemetry/vm-metrics-scraper.sh" ubuntu@127.0.0.1:/home/ubuntu/vm-metrics-scraper.sh
scp -q -P 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
  "$REPO/loadtest/scripts/telemetry/vm-telemetry-collector.sh" ubuntu@127.0.0.1:/home/ubuntu/vm-telemetry-collector.sh

$VM_SSH "pkill -f '^bash /home/ubuntu/vm-metrics-scraper.sh\$' 2>/dev/null || true; \
  pkill -f '^bash /home/ubuntu/vm-telemetry-collector.sh\$' 2>/dev/null || true; \
  rm -f /tmp/tn-metrics.stop /tmp/tn-telemetry.stop; \
  nohup bash /home/ubuntu/vm-metrics-scraper.sh >/tmp/tn-scraper.log 2>&1 </dev/null & \
  nohup bash /home/ubuntu/vm-telemetry-collector.sh >/tmp/tn-telemetry.log 2>&1 </dev/null &"
sleep 2

cd "$REPO"
set +e
./loadtest/scripts/run.sh --target local --profile soak --rate "$RATE" --duration "$DURATION" \
  --run-id "$RUN_ID" --results-root "$REPO/loadtest/results"
run_status=$?
set -e

$VM_SSH "touch /tmp/tn-metrics.stop /tmp/tn-telemetry.stop" || true
sleep 3

out="$REPO/loadtest/results/$RUN_ID"
mkdir -p "$out"
metrics="$($VM_SSH "ls -t /home/ubuntu/tn-metrics/*.jsonl 2>/dev/null | head -1")"
telemetry="$($VM_SSH "ls -t /home/ubuntu/tn-telemetry/*.jsonl 2>/dev/null | head -1")"

if [[ -n "$metrics" ]]; then
  scp -q -P 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    "ubuntu@127.0.0.1:$metrics" "$out/telemetry-vm-api.jsonl"
  node "$REPO/loadtest/scripts/telemetry/summarize-vm-metrics.mjs" --run-dir "$out" "$out/telemetry-vm-api.jsonl" \
    > "$out/telemetry-summary.md" 2>/dev/null || true
fi
if [[ -n "$telemetry" ]]; then
  scp -q -P 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    "ubuntu@127.0.0.1:$telemetry" "$out/telemetry-vm-all.jsonl"
fi

attached=()
[[ -n "$metrics" ]] && attached+=("$out/telemetry-vm-api.jsonl")
[[ -n "$telemetry" ]] && attached+=("$out/telemetry-vm-all.jsonl")
if [[ ${#attached[@]} -gt 0 ]]; then
  node "$REPO/loadtest/scripts/telemetry/attach-telemetry.mjs" --run-dir "$out" "${attached[@]}" || true
  node "$REPO/loadtest/scripts/analysis/run-verdict.mjs" --run-dir "$out" >/dev/null 2>&1 || true
  summary_inputs=("${attached[@]}")
  [[ -f "$out/generator.jsonl" ]] && summary_inputs+=("$out/generator.jsonl")
  node "$REPO/loadtest/scripts/telemetry/summarize-telemetry.mjs" --run-dir "$out" "${summary_inputs[@]}" \
    > "$out/telemetry-summary.md" 2>/dev/null || true
fi

echo "telemetry: ${telemetry:-missing}"
echo "soak artifacts: $out"
exit "$run_status"
