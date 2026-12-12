# Superadmin Client (`superadmin-client/`) — Architecture and Component Diagrams

Diagrams for the platform console: the Nuxt 4 SPA under
`superadmin-client/`. It is a read-only, cross-hotel monitoring console for
platform staff — overview, hotels, users, finance/ledger, and audit.

Sources are Mermaid (`*.mmd`); rendered `.svg` and `.png` files sit next to each
source. The views reflect `superadmin-client/` as of 2026-12-12.

## Files

| File | View |
|---|---|
| [`architecture.mmd`](./architecture.mmd) | Runtime topology: browser, Cloudflare, Traefik, Nitro SPA pod, superadmin API, Keycloak, local dev |
| [`components.mmd`](./components.mmd) | App shell → page groups → shared UI, directory/finance features, composables |
| [`services.mmd`](./services.mmd) | Feature consumers → read-only API modules → `apiFetch`/Keycloak → `/superadmin/*` |
| [`state-management.mmd`](./state-management.mmd) | Pinia platform session, URL-backed filters, paged-list/resource state, runtime config |
| [`routes.mmd`](./routes.mmd) | Page map with global `platform.*` permissions, `/403`, and fallback |
| [`auth-sequence.mmd`](./auth-sequence.mmd) | Keycloak PKCE, `/superadmin/me`, platform-staff gate, permission checks, 401/403 handling |
| [`list-read-sequence.mmd`](./list-read-sequence.mmd) | URL filters → validation → permission gate → API read → table/drawer/detail |

## Key invariants

- **Nuxt 4, SPA only.** `ssr: false`; the build still ships a Nitro server that
  serves the shell and `_nuxt` assets on port 3000. The repo's `nginx/` config
  is not what the image runs.
- **Public runtime config is baked at build time.** `NUXT_PUBLIC_API_BASE` and
  the Keycloak URL/realm/client values are read by the Nuxt build (`nuxt build`
  → `fresh` image when they change).
- **Keycloak owns sign-in.** `keycloak-js` uses authorization code + PKCE
  (`check-sso`, `checkLoginIframe: false`, silent SSO). The client is
  `travelnest-superadmin`. The API uses bearer tokens, never session cookies.
- **Platform staff only.** `/superadmin/me` returns the user, `globalRoles`,
  `tokenRoles`, and global `permissions`. Only `admin` and `support_agent`
  enter the console; everyone else is routed to `/403`.
- **Cross-tenant by design.** Unlike the hotel admin console, `apiFetch` never
  sends `X-Hotel-Id`. Scope is the whole platform.
- **Two permission gates.** The global middleware checks the destination's
  permission using `navigationForPath`. Pages also call `usePlatformResource`
  with an explicit permission, which re-checks and redirects on 401/403. The API
  remains authoritative.
- **No overview access still has a home.** Signed-in staff who lack
  `platform.overview.read` are sent to the first permitted destination, or
  `/403` if none exists.
- **URL is the source of truth for lists.** Filters, page, and limit live in
  `route.query`. `parseListQuery` validates option sets, UUIDs, ISO dates,
  currency codes, and page/limit bounds before any request. `listApiParams`
  converts date filters to inclusive UTC days (`T00:00:00.000Z` …
  `T23:59:59.999Z`).
- **Read-only console.** There are no mutation endpoints in the client. Finance
  and audit tables open `RecordDrawer` from the already-fetched row; they do not
  call unsupported detail APIs. Directory rows navigate to real detail pages.
- **PII masking is server-side.** The UI only labels whether PII is visible;
  `platform.user.pii_read` controls unmasked API responses and audit behavior.
- **Snapshots are snapshots.** The overview reads a stored snapshot; Refresh
  re-reads it and does not recalculate platform totals. Finance totals stay
  separated by currency.
- **Only the session is global.** Pinia stores `auth`; list/resource state is
  per page/composable. There is no `sessionStorage`/`localStorage` persistence
  for platform data.
- **i18n does not touch the URL.** `@nuxtjs/i18n` uses `no_prefix`; the locale
  preference lives in the `tn_platform_locale` cookie.
- **Never indexed.** `routeRules` adds `X-Robots-Tag: noindex, nofollow` and the
  shell sets a robots meta tag.

## Service map

| Service | Main endpoints | Used by |
|---|---|---|
| `api/me.ts` | `GET /superadmin/me` | auth store / middleware |
| `api/overview.ts` | `GET /superadmin/overview` | overview |
| `api/hotels.ts` | `GET /superadmin/hotels`, `/superadmin/hotels/:id` | directory hotel list/detail |
| `api/users.ts` | `GET /superadmin/users`, `/superadmin/users/:id` | directory user list/detail |
| `api/finance.ts` | `GET /superadmin/finance/overview`, `/payments`, `/refunds`, `/payouts`, `/ledger` | finance pages |
| `api/audit.ts` | `GET /superadmin/audit` | audit log |
| `services/http.ts` | shared `apiFetch` transport; Bearer only, `ApiError`, 401 reset | every service |
| `services/keycloak.ts` | OIDC PKCE, token refresh, login/logout | auth store, `apiFetch` |

## Route and permission map

Every page requires an authenticated platform-staff session. The permission
column is enforced by the middleware and repeated by the page/resource gate.

| Path | Permission |
|---|---|
| `/login` | Public; signed-in staff go to their first permitted page or `/403` |
| `/` | `platform.overview.read` |
| `/hotels` | `platform.hotel.read` |
| `/hotels/:hotelId` | `platform.hotel.read`; owner links also need `platform.user.read` |
| `/users` | `platform.user.read` |
| `/users/:userId` | `platform.user.read`; unmasked PII needs `platform.user.pii_read` |
| `/finance` | `platform.finance.read` |
| `/finance/payments` | `platform.finance.read` |
| `/finance/refunds` | `platform.finance.read` |
| `/finance/payouts` | `platform.finance.read` |
| `/finance/ledger` | `platform.finance.read` |
| `/audit` | `platform.audit.read` |
| `/403` | Authenticated fallback for missing scope |
| `/:slug(.*)*` | Authenticated not-found page; still behind platform access |

## Reading the diagrams

- **`architecture.mmd`** is intentionally small: the console has one API target
  (`/superadmin/*`) and Keycloak. There is no media bucket, Stripe SDK, or
  Socket.IO path in this client.
- **`components.mmd`** shows the shell (sidebar, quick search, language, account)
  and the three page families. `DirectoryList` and `FinanceRecords` are the
  shared list engines; `RecordDrawer` is the read-only inspector.
- **`services.mmd`** groups one module per read domain and keeps all traffic on
  `apiFetch`. `me.ts` is the session entry point.
- **`state-management.mmd`** highlights the two competing sources of truth: the
  Pinia session and the URL query. `usePagedList` owns the draft/apply/clear
  cycle; `usePlatformResource` owns permission, loading, and error state;
  `useRequestVersion` discards superseded responses.
- **`routes.mmd`** shows the middleware gate and the `/403` escape hatch. Finance
  sub-pages inherit the `/finance` permission through segment-aware matching.
- **`auth-sequence.mmd`** covers Keycloak init, `/superadmin/me`, the
  platform-staff and destination-permission checks, and the Bearer-only request
  path with 401/403 handling.
- **`list-read-sequence.mmd`** is the representative read flow for hotels,
  users, finance, and audit: URL query → validation → permission → API →
  table, then either a row-only drawer or a directory detail fetch.

## Known drift

- `superadmin-client/nginx/` is an unused alternative config; the image runs the
  Nitro Node server (`superadmin-client/Dockerfile`).
- The test fixture registers a synthetic session plugin under
  `tests/fixtures/console`; it is not part of this production app.

## Rendering

The diagrams are Mermaid sources. Render every source with Mermaid CLI 12.x:

```bash
for source in *.mmd; do
  mmdc -i "$source" -o "${source%.mmd}.svg" -b white
  mmdc -i "$source" -o "${source%.mmd}.png" -b white -s 2
done
```

The tall sequence diagrams keep their full detail in the `.svg`; open the SVG
when the PNG preview is too small.

## Related

- Superadmin README: [`superadmin-client/README.md`](../../../superadmin-client/README.md)
- Admin client diagrams: [`docs/diagrams/admin-client/`](../admin-client/)
- Guest client diagrams: [`docs/diagrams/guest-client/`](../guest-client/)
- Deployment and Argo CD: [`deploy/docs/CICD.md`](../../../deploy/docs/CICD.md)
