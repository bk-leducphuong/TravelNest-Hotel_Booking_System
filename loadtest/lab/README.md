# Lab-only fixtures for the KVM/k3s capacity experiments

These are not part of any Argo application. They exist to keep the experiment
environment honest and are applied by hand after a fresh VM boot.

## mailpit.yaml

The sealed base has no SMTP sink, but the worker and Keycloak both expect a host
named `mailpit`. Without it, notification deliveries fail DNS and retry
continuously, which contaminates capacity measurements (see
`reports/2026-12-08-p2-vm-discovery.md`).

```bash
KUBECONFIG=~/travelnest-vm/kubeconfig kubectl apply -f loadtest/lab/mailpit.yaml
```

The Service exposes **587 → 1025** because the worker's default SMTP port is
587, plus Mailpit's native 1025/8025.

## Fresh-boot checklist

1. `boot-variant.sh <label> <replicas> <cpu>` — fresh overlay, expected shape.
2. Apply `mailpit.yaml`; wait until the worker stops logging delivery failures.
3. `wait-for-search.sh` — pod readiness is not enough, the API can be Ready and
   still return an empty hotel list while containers are restarting.
4. Start the matrix.

## run-soak.sh — capacity run with worker telemetry

The API-only scraper cannot explain a worker/queue bottleneck. `run-soak.sh`
starts both in-guest collectors (API pods plus worker/MySQL/Redis/node), runs
one soak, copies their files into the run directory, and re-summarizes the
evidence:

```bash
TN_VM_SSH="ssh -n -p 2222 ubuntu@127.0.0.1" \
TN_REPO="$HOME/travelnest-loadtest" \
  ./loadtest/lab/run-soak.sh 120 10m p1-vm-telemetry 4 1
```

It checks the API replica/CPU shape and worker readiness before starting, and
fails early instead of producing an unattributable run. Files land as
`telemetry-vm-api.jsonl` and `telemetry-vm-all.jsonl`, then `telemetry/` and
`telemetry/summary.json`; `verdict.json` is recomputed with the evidence
dimension. Missing sources are recorded as `unavailable` with a reason.
