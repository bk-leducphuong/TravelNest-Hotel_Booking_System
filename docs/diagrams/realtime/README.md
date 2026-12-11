# Realtime delivery — component and architecture diagrams

These diagrams describe the unified realtime delivery path introduced on
2026-12-11. They reflect the implementation under `server/platform/realtime/`,
the notification and hold-expiry producers, the messaging emitter, and the
Kubernetes API deployment.

The core rule is simple: **one realtime publish per target**. The API publishes
through Socket.IO (whose Redis adapter fans out to every API pod); the worker
publishes through the Redis emitter. No API pod re-publishes an event, and
domain events are not used for socket fanout.

## Files

| View | Mermaid source | PNG | SVG |
|---|---|---|---|
| Components and transports | [`components.mmd`](./components.mmd) | [`components.png`](./components.png) | [`components.svg`](./components.svg) |
| Runtime architecture and rollout topology | [`architecture.mmd`](./architecture.mmd) | [`architecture.png`](./architecture.png) | [`architecture.svg`](./architecture.svg) |
| Notification delivery sequence | [`sequence-notification.mmd`](./sequence-notification.mmd) | [`sequence-notification.png`](./sequence-notification.png) | [`sequence-notification.svg`](./sequence-notification.svg) |
| Chat delivery sequence | [`sequence-chat.mmd`](./sequence-chat.mmd) | [`sequence-chat.png`](./sequence-chat.png) | [`sequence-chat.svg`](./sequence-chat.svg) |

## Key invariants

- **Two transports, one publisher.** Business modules import
  `@platform/realtime/publisher`. The API composition root configures the
  Socket.IO transport; the worker composition root configures the Redis emitter
  transport. Business modules never import the Socket.IO server.
- **One API-side Socket.IO server per pod.** The Redis adapter is attached
  before namespaces are created. Each pod delivers to its own sockets and
  forwards one packet to the others over Redis.
- **The worker never hosts Socket.IO.** It publishes on the same Redis channels
  as the adapter. Both sides use `REALTIME_REDIS_KEY`
  (`travelnest:socket.io` by default).
- **One publisher per target.** Chat fans out to `/user` and `/property`; the
  notification job publishes the notification and unread-count events to the
  resolved personal rooms. No pod re-publishes a received packet.
- **Domain events are in-process.** `@platform/events` handles "something
  happened" events. Realtime delivery is a separate command and does not use
  the event bus for cross-pod fanout.
- **Delivery is best-effort.** MySQL notification inboxes, message history and
  hold state are authoritative. A missed socket hint is recovered by the client
  refetching after reconnect. Redis pub/sub is not a durable log.
- **Sticky sessions are required for polling.** Traefik sets
  `travelnest_api_affinity`; do not use ClientIP affinity behind Cloudflare,
  where every request arrives from the tunnel.
- **The delivery row decides.** The notification worker only marks a row sent
  after the publisher reports acceptance. A Redis failure or publish timeout
  leaves the row retryable instead of pretending the hint was delivered.

## Components

![Realtime components](components.svg)

The API subgraph represents one of two replicas. Each pod has the Express API,
the business modules, a `RealtimePublisher` configured with the Socket.IO
transport, the five Socket.IO namespaces, and the Redis adapter. The worker
subgraph has its own `RealtimePublisher` configured with the Redis emitter. Both
talk to the same Redis key; MySQL is the durable notification/message/hold store.

The dashed node lists the retired path: per-pod Redis pub/sub consumers on
`notification-realtime` and `hold-events`, plus direct `getIO()` emits from
business modules.

## Runtime architecture

![Realtime runtime architecture](architecture.svg)

Cloudflare terminates TLS and forwards through the two `cloudflared` connectors
to Traefik. The API Ingress sets the sticky cookie so an Engine.IO polling
session stays on one API pod. The `api` Service fans requests across the two API
replicas; the PodDisruptionBudget keeps at least one serving during voluntary
eviction.

The worker publishes jobs' realtime hints straight to Redis. Both API adapters
receive the packet and deliver it to their local sockets. Rolling updates use
`maxUnavailable: 0`, `maxSurge: 1`, `minReadySeconds: 10`, and a 10s `preStop`
hook so the new pod is Ready before the old one stops receiving traffic.

## Notification delivery

![Notification delivery sequence](sequence-notification.svg)

The worker claims an `in_app` delivery row, resolves the recipient's personal
rooms (`user_<id>`, `property_user_<id>`, `admin_<id>`), and publishes
`notification:new` and `notifications:unreadCountUpdate` through the Redis
emitter. The emitter tracks the Redis `PUBLISH` promise and `flush()` surfaces
failures. If either publish is not accepted, the delivery row stays pending for
retry; if both are accepted, the notification is marked sent and the delivery
row completes.

## Chat delivery

![Chat delivery sequence](sequence-chat.svg)

Sending a message is an HTTP write: the API locks the conversation, allocates the
next sequence, inserts the message, and commits before publishing. The messaging
module publishes to the `/user` and `/property` conversation rooms through the
Socket.IO transport. The adapter delivers locally and forwards the same packet
to the other API pod. Typing indicators, support messages, admin broadcasts and
inventory alerts use the same adapter path; socket handlers may still use
`socket.to(room)` when they need sender exclusion.

## Rendering

The diagrams are Mermaid sources. Render every source with Mermaid CLI:

```bash
cd docs/diagrams/realtime
for source in *.mmd; do
  mmdc -i "$source" -o "${source%.mmd}.svg" -b white
  mmdc -i "$source" -o "${source%.mmd}.png" -b white -s 2
done
```

The checked-in files were generated with Mermaid CLI 12.2.0.

## Related

- [Realtime publisher](../../../server/platform/realtime/publisher.js)
- [Socket.IO bootstrap and Redis adapter](../../../server/platform/realtime/server.js)
- [Socket.IO transport](../../../server/platform/realtime/transports/socket-io.js)
- [Redis emitter transport](../../../server/platform/realtime/transports/redis-emitter.js)
- [Notification delivery](../../../server/modules/notification/application/deliverPending.js)
- [Hold expiry worker](../../../server/modules/booking/jobs/holdExpiry.worker.js)
- [Messaging socket emitter](../../../server/modules/messaging/infrastructure/socket-emitter.js)
- [API deployment](../../../deploy/k8s/apps/api/base/deployment.yaml)
- [API Ingress](../../../deploy/k8s/apps/api/overlays/prod/ingress.yaml)
- [Realtime implementation notes](../../../server/platform/realtime/README.md)
