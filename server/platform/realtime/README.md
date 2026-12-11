# Realtime delivery

This directory owns Socket.IO and the single path for pushing realtime events to
clients. It is deliberately split from `@platform/events`: domain events say
"something happened" and may have many consumers, while realtime publishes say
"send this packet to these sockets" and must be published exactly once by one
process.

## Components

| File                          | Role                                                          |
| ----------------------------- | ------------------------------------------------------------- |
| `server.js`                   | API-only Socket.IO bootstrap, namespace auth, Redis adapter   |
| `publisher.js`                | transport-agnostic publish port used by business modules      |
| `targets.js`                  | namespace and room naming conventions                         |
| `transports/socket-io.js`     | API transport: emit through the local `io` (adapter fans out) |
| `transports/redis-emitter.js` | worker transport: publish on the adapter's Redis channels     |

The API configures the Socket.IO transport in `server/app.js`; the worker
configures the Redis emitter transport in `server/workers/index.js`. Business
modules import `@platform/realtime/publisher`, never `@platform/realtime`, so the
worker does not load socket.io or any namespace handlers.

## Publishing rules

1. **One publish per realtime command.** Do not also publish a domain event that
   every API pod consumes and re-emits; that is the duplicate-fanout bug this
   architecture removes.
2. **Use semantic targets.** `toUser`, `toHotel`, `toRoom`, `toNamespace`, or
   `publish({ targets })` using the helpers in `targets.js`. Do not build room
   strings in business modules.
3. **Realtime is best-effort.** The notification inbox / database row is the
   source of truth. A missed socket hint is recovered on the next fetch. The
   publisher does not retry and does not queue; callers that need an acceptance
   boundary (notification delivery) inspect the returned `published` flag.
4. **Only one process publishes a given event.** API request handlers use the
   Socket.IO transport; background jobs use the emitter. Never fall back from
   one to the other for the same call.

## Redis

Both processes must use the same adapter key. `REALTIME_REDIS_KEY` defaults to
`travelnest:socket.io` and is shared through `config.js`. The API duplicates the
main Redis client for the adapter's publish/subscribe pair; the worker reuses the
main publish-only client. The worker emitter tracks every `PUBLISH` promise so a
Redis failure makes the delivery row retry instead of reporting success.

## Adding an event

1. Resolve the target (user id, hotel id, conversation id, or explicit
   namespace/room) and call the publisher.
2. If the target is a notification, publish both the notification event and
   `notifications:unreadCountUpdate` to the same targets.
3. Add a unit test with a fake transport. For cross-pod behavior, run the live
   Redis integration test in `__tests__/integration/realtime-redis.test.js`.

Component and sequence diagrams live in
[`docs/diagrams/realtime/`](../../../docs/diagrams/realtime/README.md).
