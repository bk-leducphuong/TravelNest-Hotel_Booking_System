# Cloudflare Tunnel — TravelNest VPS ingress

> **Superseded path.** The tunnel also runs in-cluster as a two-replica
> Deployment (`deploy/k8s/infra/cloudflared/`), and that is the intended
> end state. This host unit remains the cutover source (its
> `/etc/cloudflared/<tunnel-id>.json` becomes the in-cluster credentials Secret)
> and the rollback path; keep it until the in-cluster connectors are verified.

Public ingress for the TravelNest k3s cluster runs **outside** the cluster on the
VPS host via **Cloudflare Tunnel**. TLS is terminated by Cloudflare at the edge;
`cloudflared` forwards each hostname as plain HTTP to **k3s Traefik on
`localhost:80`** (published by k3s ServiceLB). Traefik routes by the `Host`
header, which `cloudflared` preserves.

> Ports 80/443 are **not** opened on the host — `cloudflared` is outbound-only, so
> the Cloudflare firewall/ufw rule allowing only `22/tcp` still holds.

## Tunnel

|            |                                                                    |
| ---------- | ------------------------------------------------------------------ |
| Name       | `travelnest`                                                       |
| ID         | `f3cf83fa-a17c-4e1e-ae43-8c2774b0def8`                             |
| Management | **locally-managed** (`config_src: local`)                          |
| Runtime    | systemd unit `cloudflared.service` on the VPS host                 |
| Account    | `938ceca1e7de73dcb1f962d4c48a462e`                                 |
| Zone       | `trestay.com` (primary). `deployserver.work` is legacy and paused. |

## Hostnames

| Hostname                                                  | Backend (in k3s)                                                                             |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `deployserver.work` / `trestay.com`                       | `frontend:80`                                                                                |
| `api.deployserver.work` / `api.trestay.com`               | `api:3000`                                                                                   |
| `admin.deployserver.work` / `admin.trestay.com`           | `admin-client:80`                                                                            |
| `superadmin.deployserver.work` / `superadmin.trestay.com` | `superadmin-client:80`                                                                       |
| `keycloak.deployserver.work` / `keycloak.trestay.com`     | `keycloak:8080`                                                                              |
| `argocd.deployserver.work` / `argocd.trestay.com`         | `argocd-server:80` (Argo CD dashboard; gated by Cloudflare Access)                           |
| `mysql.trestay.com` / `mysql.deployserver.work`           | `tcp://localhost:13306` (raw TCP; Cloudflare Access + `cloudflared access tcp`)              |
| `redis.trestay.com` / `redis.deployserver.work`           | `tcp://localhost:16379` (raw TCP; Cloudflare Access + `cloudflared access tcp`)              |
| `storage.deployserver.work` / `storage.trestay.com`       | _(no backend — MinIO was retired in #170; these ingress rules are stale and can be removed)_ |

Media is served by **Cloudflare R2** at `https://media.trestay.com`, using an
R2 custom domain. It is not a tunnel hostname and needs no `cloudflared` rule.

The `mysql`/`redis` hostnames are **not** HTTP and do not go through
Traefik — they are raw TCP served by `cloudflared access tcp`, with the loopback
ports published by `deploy/hetzner/db-access`. See that directory's README.

All DNS records are **proxied** `CNAME`s pointing at
`f3cf83fa-a17c-4e1e-ae43-8c2774b0def8.cfargotunnel.com`.

## Install (on the VPS host)

```bash
sudo deploy/hetzner/cloudflared/install-cloudflared.sh
```

The script installs `cloudflared` (arm64), derives the locally-managed
credentials file from the tunnel token (`cf tunnels token get`), installs
`/etc/cloudflared/config.yml` + the systemd unit, and starts the service.

### Credentials

Locally-managed tunnels need a **credentials file** at
`/etc/cloudflared/<tunnel-id>.json` containing `AccountTag`, `TunnelID`,
`TunnelSecret`. It is derived from the tunnel token:

```bash
cf tunnels token get f3cf83fa-a17c-4e1e-ae43-8c2774b0def8
# token = base64url(JSON {a: account, t: tunnel, s: secret})
# creds = {"AccountTag": a, "TunnelID": t, "TunnelSecret": s}
```

> The credentials file and the token are **secrets** — never commit them. This
> repo only versions `config.yml` and the systemd unit.

## DNS management (`cf` CLI)

```bash
# list
cf dns records list -z deployserver.work

# add a hostname
cf dns records create -z deployserver.work --body \
  '{"type":"CNAME","name":"HOST.deployserver.work","content":"f3cf83fa-a17c-4e1e-ae43-8c2774b0def8.cfargotunnel.com","proxied":true,"ttl":1}'

# delete (needs --force)
cf dns records delete -z deployserver.work <record-id> --force
```

## Zone SSL/TLS mode

Set to **Full** (Cloudflare edge → `cloudflared` is always encrypted; the last
hop `cloudflared` → Traefik is plain HTTP). Override only if you see a redirect
loop:

```bash
cf zones settings get  ssl -z deployserver.work
cf zones settings edit ssl -z deployserver.work --value full
```

## Zone must not be paused

A **paused** zone (`zones get` → `"paused": true`) makes Cloudflare serve DNS
only and bypass the proxy entirely, so the proxied CNAMEs to the tunnel stop
working. Check and resume it:

```bash
cf zones get  -z deployserver.work                       # look at "paused"
cf zones edit -z deployserver.work --paused=false        # resume
```

## Argo CD dashboard + Cloudflare Access

`argocd.deployserver.work` serves the Argo CD UI. Two pieces:

1. **Insecure mode + Ingress** — both are declared in
   `deploy/helm/platform/argo-cd/values-prod-k3s.yaml`
   (`configs.params.server.insecure`, `server.ingress`) and applied by the
   self-managed `argocd` Application. Argo CD serves plain HTTP; Cloudflare
   terminates TLS. No manual patch/Ingress needed.

2. **Cloudflare Access (Zero Trust)** — an Access application on
   `argocd.deployserver.work` forces login (email One-Time PIN or the Google
   IdP) before traffic reaches the tunnel. Only the listed emails are allowed.

   ```bash
   cf zero-trust access applications list
   cf zero-trust access applications create --body '{
     "name": "Argo CD",
     "domain": "argocd.deployserver.work",
     "type": "self_hosted",
     "session_duration": "24h",
     "allowed_idps": ["<google-idp-id>", "<onetimepin-idp-id>"],
     "policies": [{
       "name": "Allow listed emails",
       "decision": "allow",
       "include": [{"email": {"email": "you@example.com"}}]
     }]
   }'
   ```

> Access is the only thing protecting the dashboard — without it the Argo CD UI
> and API would be public. Keep the policy list tight.

## Verify

```bash
cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
cloudflared tunnel --config /etc/cloudflared/config.yml ingress rule https://api.deployserver.work
systemctl status cloudflared
cf tunnels get f3cf83fa-a17c-4e1e-ae43-8c2774b0def8   # status: healthy
```

Note: until **k3s + Traefik** are installed, requests return **502 Bad Gateway**
(there is nothing listening on `localhost:80` yet). That is expected.

## Visitor location headers

The zone-level **Add visitor location headers** managed transform is enabled for
`deployserver.work`, so requests forwarded to the origin include:

`cf-ipcountry`, `cf-ipcity`, `cf-region`, `cf-region-code`,
`cf-iplatitude`, `cf-iplongitude`, `cf-ipcontinent`, `cf-timezone`.

`GET /api/v1/search/geo/ip` reads these (requires `CF-Ray` to be present) and
returns a city-level hint; it never returns the raw IP.

Check or re-apply:

```bash
cf managed-transforms list -z deployserver.work
cf managed-transforms update -z deployserver.work \
  --managed-request-headers '[{"id":"add_visitor_location_headers","enabled":true}]'
```

## Caveats

- The app Ingresses in `deploy/k8s/apps/*/overlays/prod` still carry
  `cert-manager.io/cluster-issuer` annotations and `tls:` blocks. There is no
  cert-manager on the VPS (Cloudflare terminates TLS); these are inert over the
  tunnel but should be stripped separately.
- `cloudflared` → `localhost:80` depends on k3s ServiceLB publishing Traefik's
  `web` entrypoint on the host.
