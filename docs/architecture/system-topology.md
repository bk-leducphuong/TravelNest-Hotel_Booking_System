# System Topology

Current runtime and the target shape. Analytics and media were migrated back
into the Node modular monolith and NATS was removed; the extraction plan now
applies only to search, catalog, booking/inventory, payments and identity.

## Current runtime

```mermaid
flowchart TB
  subgraph C["Clients"]
    guest["Guest client (web / mobile)"]
    admin["Admin console"]
    staff["Property / staff tools"]
  end

  subgraph E["Edge — thin, no domain rules"]
    gw["Node.js API<br/>stable /api/v1/*<br/>auth · rate-limit · validation"]
    kc["Keycloak<br/>identity provider"]
    worker["Node BullMQ worker<br/>notifications · payouts · analytics purge · image processing"]
  end

  subgraph M["Node modular monolith"]
    identity["identity"]
    catalog["catalog + media"]
    search["search"]
    booking["booking + inventory"]
    payments["payments / ledger"]
    notifications["notifications"]
    analytics["analytics"]
  end

  subgraph D["Data"]
    mysql[("MySQL<br/>one owner per table")]
    redis[("Redis<br/>cache · holds · sessions<br/>BullMQ · pub/sub fanout")]
    minio[("S3-compatible object store<br/>Cloudflare R2 in prod<br/>MinIO locally")]
  end

  guest --> gw
  admin --> gw
  staff --> gw
  gw --> kc
  gw --> M

  worker --> M
  worker -- "redis pub/sub" --> redis
  gw -- "subscribe" --> redis

  M --> mysql
  M --> redis
  catalog --> minio
```

## Target architecture (deferred per context)

The Node API remains a modular monolith. Extracting a context is only justified
when it needs an independent runtime; analytics and media were evaluated and
reverted because BullMQ + MySQL removed the extra workloads without changing
the API contract. The remaining candidates are, in order: `search`, `catalog`,
`booking + inventory`, `payments`, `identity`.

No durable event bus is deployed. In-process domain events stay on the
`@platform/events` port; the only cross-process events are realtime socket
hints over Redis pub/sub (fire-and-forget, with MySQL as the source of truth).

## Notes

- The gateway preserves `/api/v1/*` response shapes; modules call each other
  through their public `index.js` interfaces.
- `wiki/Table-Ownership.md` is authoritative for which module owns each table.
- Notifications are Node-owned; there is no separate Go notification service.
