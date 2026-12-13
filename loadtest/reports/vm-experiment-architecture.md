# VM-based load-test experiment — architecture

Status: proposed. Nothing in this document authorizes running the experiment.

This describes the KVM/Multipass variant of the capacity and scaling experiment:
one disposable Ubuntu VM runs a single-node k3s with the API and its dependencies,
the load generator stays on the host, and all evidence (client + per-pod server
metrics) is copied out before the VM is deleted.

The harness interfaces shown here already exist on this branch:

- `HOST_ALIAS_IP` — k6 `options.hosts` plus a `curl --resolve` preflight.
- `DOCKER_CPUSET` — pins the k6 container to a CPU set.
- `DEPLOYMENT_JSON` — records the verified deployment in `manifest.json`.
- `deploy/k8s/apps/api/overlays/vm-experiment` — digest-pinned image with an
  explicit replica/CPU patch.
- `loadtest/scripts/telemetry/vm-metrics-scraper.sh` — runs inside the VM, scrapes each API
  pod on `:9464`, and writes JSONL.

## Architecture

```mermaid
flowchart TB
  subgraph HOST["work_computer: Ubuntu 24.04, 20 vCPU, 31 GiB RAM, KVM"]
    direction TB

    subgraph GEN["Generator, host side, outside the VM"]
      H["Load-test harness: resolve, manifest, verify, compare"]
      K6["k6 2.4.0 container: host network, DOCKER_CPUSET, HOST_ALIAS_IP"]
      R["results/run-id: manifest, summary, console, verification"]
    end

    subgraph OTHER["Other work, untouched"]
      O1["SessionUp containers"]
      O2["Docker Keycloak 8080, Vite 5173"]
      O3["existing volumes, old k3d leftovers"]
    end

    subgraph VM["Multipass VM tn-sut: 12 vCPU, 16 GiB, 100 GiB"]
      direction TB

      subgraph K3S["single-node k3s: Traefik, local-path"]
        TR["Traefik ingress: api.travelnest.local on 8080"]
        subgraph NS["namespace travelnest"]
          API["API Deployment, overlay vm-experiment<br/>A 1x1, B 1x2, C 2x1, D 4x1 CPU"]
          MY["MySQL StatefulSet and PVC"]
          RD["Redis"]
          NA["NATS"]
          JOB["migrate and seed-quick jobs"]
        end
      end

      SCR["vm-metrics-scraper.sh<br/>pod IPs :9464, kubectl top"]
      SNAP["Snapshot: seeded<br/>restore before each configuration"]
      MJSON["tn-metrics/metrics-*.jsonl"]
    end
  end

  H --> K6
  K6 -- "HTTP, Host api.travelnest.local:8080" --> TR
  TR --> API
  API --> MY
  API --> RD
  API --> NA
  JOB --> MY
  K6 -. "summary and phases" .-> R
  H --> R
  SCR -- "scrape every interval" --> API
  SCR --> MJSON
  VM -. "snapshot and restore" .-> SNAP
  HOST -. "teardown: multipass delete --purge tn-sut" .-> VM
```

Notes:

- The VM is reached on its bridge IP; nothing is published on host ports and no
  host directories are mounted.
- `HOST_ALIAS_IP` resolves `api.travelnest.local` to the VM IP while keeping the
  ingress `Host` header; the shell preflight uses `curl --resolve`.
- The generator and the cluster do not share a CPU set: the VM's vCPUs and
  `DOCKER_CPUSET` are chosen to be disjoint.
- `vm-metrics-scraper.sh` runs inside the VM because it needs pod IPs and
  `k3s kubectl`. Its JSONL is copied out before teardown; per-replica histogram
  buckets are aggregated before quantiles are computed.

## Experiment lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant Op as Harness / operator
  participant VM as tn-sut (k3s)
  participant SCR as Metrics scraper (in VM)
  participant K6 as k6 (host)
  participant DB as MySQL / Redis

  Op->>VM: restore seeded snapshot
  Op->>VM: apply vm-experiment overlay (replicas, CPU, digest)
  Op->>VM: wait for rollout, record DEPLOYMENT_JSON
  Op->>SCR: start scraping (stop file ends it)
  Op->>K6: warm-up run (2 min, low rate)
  K6->>VM: HTTP reads with Host api.travelnest.local:8080
  VM->>DB: search, detail, rooms, availability, trending
  Op->>K6: measurement runs (rates and duration per experiment)
  K6->>VM: sustained offered load
  K6-->>Op: summary.json (verdict, p95, dropped iterations)
  SCR-->>VM: metrics-*.jsonl + kubectl top
  Op->>SCR: stop, copy JSONL out of the VM
  Op->>Op: aggregate, compare configs, write report
  Op->>VM: next configuration or teardown
```

## Configurations

| Config | API replicas | CPU limit | Notes |
| --- | --- | --- | --- |
| A | 1 | 1 | manifest baseline |
| B | 1 | 2 | vertical change |
| C | 2 | 1 | replica change |
| D | 4 | 1 | replica change |

All other inputs stay constant: dataset and stay window, MySQL/Redis, image
digest, generator, and workload mix.

## Isolation and cleanup boundary

Inside the boundary (deleted with the VM): k3s, Traefik, namespaces, PVCs,
Argo-free manifests, images pulled into the VM's containerd, snapshots, scraper
output, and the VM disk.

Outside the boundary (never touched): the host's other containers, Docker
volumes, host ports, `/etc/hosts`, the shared repo checkout, and the host's
existing k3d leftovers. The generator runs on the host but writes only to a
run-specific `loadtest/results/<run-id>/` directory.

Teardown: copy metrics and results out, `multipass delete --purge tn-sut`, and
remove the VM image/snapshots if no longer needed.

## Limitations

- Single-node k3s: pod placement is not exercised, and there is no production edge.
- KVM on a shared host: other work still consumes CPU and memory bandwidth;
  disjoint CPU sets reduce but do not remove interference.
- Metrics are scraped by a shell loop, not a time-series database; resolution is
  the scrape interval and aggregation must be done after the run.
- Client latency includes the virtual-network hop from the host, but no
  Cloudflare/tunnel; it is not comparable to production client numbers.
