# Architecture

> **Backend modularisation in progress:** the API is being organised into
> bounded-context modules under `server/modules` with a thin admin BFF. See
> **[Modular Monolith](Modular-Monolith)** for the pattern, and the per-feature docs
> ([Review & Moderation](Module-Review), [Inventory Admin](Module-Inventory),
> [Payment & Refunds](Module-Payment)).

## System Overview

TravelNest follows a **monorepo architecture** with a Node.js/Express modular monolith, a Vue 3 guest app, two Nuxt 4 consoles (admin + superadmin), and a BullMQ worker. Analytics and media were migrated back from Go into Node modules; NATS was removed. Cross-process communication is limited to realtime socket hints over Redis pub/sub.

The whole stack runs on a single-node **k3s** cluster on a Hetzner VPS (ARM64), exposed through a **Cloudflare Tunnel** and reconciled by **Argo CD**. All stateful dependencies run in-cluster; hotel search is MySQL-only, with no external search engine.

```
┌─────────────────────────────────────────────────────────┐
│                     Cloudflare Tunnel                    │
└──────────────────────┬──────────────────────────────────┘
                       │
              ┌────────┴────────┐
              │   Ingress (k3s) │
              └────────┬────────┘
                       │
         ┌─────────────┼──────────────┐
         │             │              │
    ┌────┴────┐  ┌────┴────┐  ┌─────┴─────┐
    │  User   │  │  Admin  │  │    API    │
    │ Client  │  │ Client  │  │ (Express) │
    │ (Vue 3) │  │(Nuxt 4) │  │  Node.js  │
    └─────────┘  └─────────┘  └─────┬─────┘
                                    │
         ┌──────────────────────────┼──────────────────────┐
         │                          │                      │
    ┌────┴────┐              ┌──────┴───┐           ┌──────┴───┐
    │  MySQL  │              │  Redis   │           │  R2/S3   │
    │(SQL+srch)│             │cache/queue│          │(storage) │
    └─────────┘              └────┬─────┘           └──────────┘
                                  │
                            ┌─────┴─────┐
                            │  BullMQ   │
                            │  Worker   │
                            └───────────┘
```

Realtime fanout: API handlers and BullMQ workers publish through `RealtimePublisher` — Socket.IO + Redis adapter in the API, Redis emitter in the worker — so each event is published once and delivered to every API pod over Redis. Domain events stay in-process and are not used for socket fanout. See [`docs/diagrams/realtime/`](../docs/diagrams/realtime/README.md) for the component and sequence diagrams.

## Component Breakdown

### Frontend Layer

- **User Client** (`client/`): Vue 3 SPA for guests — browse hotels, search, book, review
- **Admin Client** (`admin-client/`): Nuxt 4 app for property owners/admins — manage listings, bookings, analytics
- **Superadmin Client** (`superadmin-client/`): Nuxt 4 console for platform-level administration

### Backend Layer

- **API Server** (`server/`): Express.js REST API, Socket.IO realtime, modular monolith
- **BullMQ Worker** (`server/workers`): notifications, payouts, analytics retention, image variant processing
- **Event transport**: in-process domain bus; Redis pub/sub for realtime socket hints

### Data Layer

- **MySQL 8.0**: Primary relational database (Sequelize ORM, 47+ models)
- **Redis 7**: Caching, rate limiting, BullMQ queue backend, pub/sub fanout
- **Analytics tables**: Search logs and hotel view events (`analytics_*`), written directly by Node
- **Object storage**: S3-compatible (Cloudflare R2 in production, MinIO locally) for images and media

### External Integrations

- **Stripe**: Payment processing, webhooks, refunds, payouts, ledger
- **Infobip**: SMS notifications
- **Nodemailer**: Email delivery
- **Keycloak**: OIDC sign-in and access tokens; provider flows managed by the realm

## Migration Path

1. ✅ **Phase 1**: Modular monolith boundaries under `server/modules`
2. ✅ **Phase 2**: Notifications moved into Node with a MySQL delivery outbox
3. ✅ **Phase 3**: Kubernetes + Argo CD
4. ✅ **Phase 4**: Keycloak integration for unified auth
5. ✅ **Phase 5**: Analytics and media migrated back into Node; NATS removed
6. ⏳ **Deferred**: further service extraction (search/catalog/booking/payments/identity) until a context needs an independent runtime

## Request Flow

```
Browser → Cloudflare Tunnel → Ingress → Service (k3s)
                                              │
                                     ┌────────┴────────┐
                                     │  API (Express)   │
                                     └────────┬────────┘
                                              │
                    ┌─────────────────────────┼──────────────────────┐
                    │              │          │             │        │
              ┌─────┴────┐  ┌─────┴────┐ ┌───┴────┐  ┌────┴────┐   │
              │ Validator│  │Controller│ │Service │  │Repository│   │
              │  (Joi)   │  │  (thin)  │ │(logic) │  │  (DB)   │   │
              └──────────┘  └──────────┘ └────────┘  └─────────┘   │
                                                                    │
              ┌─────────────────────────────────────────────────────┘
              │
        ┌─────┴─────┐
        │ Middleware │
        │(auth,cors, │
        │ rate-limit)│
        └───────────┘
```
