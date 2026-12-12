# Getting Started

## Prerequisites

- **Node.js** >= 20.0.0
- **Yarn** >= 4.0.0 (Berry) — enable via `corepack enable`
- **Docker** + **Docker Compose** (for local infrastructure)
- **MySQL** client (`mysql` CLI optional but helpful)

## Clone & Install

```bash
git clone https://github.com/bk-leducphuong/TravelNest.git
cd TravelNest

# Enable Yarn Berry (if not already)
corepack enable
corepack prepare yarn@4.13.0 --activate

# Install all workspace dependencies
yarn install
```

## Infrastructure Setup

Start the required services via Docker:

```bash
# Start database/cache services only (the API also needs object storage and auth)
docker compose -f server/infra/docker-compose.yml up -d mysql redis

# Or start everything (MySQL, Redis, MinIO, Keycloak, Mailpit)
docker compose -f server/infra/docker-compose.yml up -d
```

## Backend Setup

See the detailed [Backend Development](Backend-Development) guide.

Create `server/.env.development` from its format file for a new checkout, then
set local MySQL, Redis, MinIO, and Keycloak values. Run from the repository root:

```bash
yarn workspace @travelnest/server migrate
yarn workspace @travelnest/server seed:all:quick
yarn dev:server
```

The API will be available at `http://localhost:3000` and Swagger docs at `http://localhost:3000/api-docs`.

## User Client Setup

```bash
cd client

# Create environment file
cp .env.format .env.development.local
# Edit as needed (VITE_API_BASE_URL, etc.)

# Start the dev server
npm run dev
```

The app will be available at `http://localhost:5173`.

## Admin Client Setup

```bash
cd admin-client

# Create environment file
cp .env.example .env
# Edit as needed (NUXT_PUBLIC_API_BASE, etc.)

# Start the dev server
npm run dev
```

The admin app will be available at `http://localhost:8000`.

## Background Worker (Optional but needed for notifications/images)

```bash
yarn dev:bullmq-worker
```

## Using Root Workspace Commands

From the repository root, you can use Yarn workspace commands:

```bash
yarn dev:server          # Start backend API
yarn dev:guest          # Start user client
yarn dev:admin           # Start admin client
yarn dev:bullmq-worker   # Start background worker
yarn lint                # Lint all packages
yarn test                # Test all packages
```

## Environment Files Reference

| Package         | Template File  | Key Variables                                          |
| --------------- | -------------- | ------------------------------------------------------ |
| `server/`       | `.env.format`  | `DB_*`, `REDIS_*`, `STRIPE_*`, `MINIO_*`, `KEYCLOAK_*` |
| `client/`       | `.env.format`  | `VITE_API_BASE_URL`, `VITE_STRIPE_PUBLIC_KEY`          |
| `admin-client/` | `.env.example` | `NUXT_PUBLIC_API_BASE`                                 |

## Verify Everything Works

```bash
# Health check the API
curl http://localhost:3000/health

# Run backend tests
yarn workspace @travelnest/server test
```

## Next Steps

- [Architecture](Architecture) — understand the system design
- [Backend Development](Backend-Development) — deep dive into the API
- [Frontend Development](Frontend-Development) — learn about the frontends
- [Testing](Testing) — how to run tests across all packages
