# Hotel Admin Client (`admin-client/`) — Architecture and Component Diagrams

Diagrams for the property back-office: the Nuxt 4 SPA under `admin-client/`.
It covers reservations and bookings, rooms and availability, property and
promotion editing, guest messaging, payments/refunds/payouts, reviews, and
account/team settings.

Sources are Mermaid (`*.mmd`); rendered `.svg` and `.png` files sit next to each
source. The views reflect `admin-client/` as of 2026-12-12.

## Files

| File | View |
|---|---|
| [`architecture.mmd`](./architecture.mmd) | Runtime topology: browser, Cloudflare, Traefik, Nitro SPA pod, Admin BFF, Keycloak, media bucket, `/property` socket, local dev |
| [`components.mmd`](./components.mmd) | App shell → page groups → shared UI, domain components, charts, composables |
| [`services.mmd`](./services.mmd) | Feature consumers → API service modules → `apiFetch`/Keycloak/socket → Admin BFF and shared endpoints |
| [`state-management.mmd`](./state-management.mmd) | Pinia auth session, active hotel, page-local state, editor registry, request-version guard, persistence |
| [`routes.mmd`](./routes.mmd) | Page/route map with the permissions each page and action checks |
| [`auth-sequence.mmd`](./auth-sequence.mmd) | Keycloak PKCE, `/admin/me`, active hotel selection, per-request Bearer + `X-Hotel-Id`, 401 handling |
| [`booking-refund-sequence.mmd`](./booking-refund-sequence.mmd) | Booking list/detail → status/cancel → transaction refund → refund retry/review |

## Key invariants

- **Nuxt 4, SPA only.** `nuxt.config.ts` sets `ssr: false`. `nuxt build` still
  produces a Nitro server (`.output/server/index.mjs`) that serves the SPA shell
  and `_nuxt` assets; the container runs that Node server on port 3000. The
  `nginx/` config in the repo is not what the Dockerfile runs.
- **Public runtime config is baked at build time.** `NUXT_PUBLIC_API_BASE`,
  `NUXT_PUBLIC_MEDIA_BASE`, and the Keycloak URL/realm/client values are read by
  the Vite/Nuxt build. Rebuild the image when they change; never put storage or
  Stripe secrets here.
- **Keycloak owns sign-in.** `keycloak-js` uses authorization code + PKCE
  (`check-sso`, `checkLoginIframe: false`, silent SSO). The client is
  `travelnest-admin`. The API never uses session cookies; the SPA sends bearer
  tokens.
- **The BFF session is `/admin/me`.** It returns the user, `globalRoles`,
  `tokenRoles`, effective `permissions`, and the managed `hotels` (each with a
  role and permissions). The Pinia store keeps `activeHotelId` in
  `localStorage` and falls back to the first managed hotel.
- **Every request is hotel-scoped.** `services/http.ts` sends
  `Authorization: Bearer` and, when an active hotel is set, `X-Hotel-Id`.
  Server-side authorization remains authoritative; the UI gates are advisory.
- **Permission source depends on the identity.**
  `usePermissions` uses the global permission set for platform staff
  (`admin` / `support_agent`) and the active hotel's permission list for
  owners, managers, and staff. Navigation, `Can`, and page actions all call
  `can()` / `canAny()`.
- **One HTTP seam.** `apiFetch` resolves the base URL, attaches the token and
  hotel header, JSON-encodes non-`FormData` bodies, unwraps
  `{ data, meta }` payloads, normalises `{ error: { code, message } }` into
  `ApiError`, and resets the session on 401.
- **Auth middleware prevents redirect loops.** If Keycloak has a valid session
  but the BFF rejects the local identity, the middleware sends the user to
  `/login?error=<code>` once instead of re-running the Keycloak redirect. If the
  Keycloak session itself is gone, it starts the login redirect.
- **Only the session is global.** There is one Pinia store (`auth`). Lists,
  filters, selected rows, drawers, and editable drafts are page-local. Admin
  filters are not URL-backed, unlike the superadmin console.
- **Stale responses are discarded.** `useRequestVersion` stamps each request and
  also invalidates when `activeHotelId` changes, so a slow response from the
  previous hotel cannot overwrite the current hotel's data.
- **Unsaved editors are guarded.** `useEditorGuard` publishes dirty/pending
  state into the shared `useState('admin-editors')` registry and prompts before
  route changes or browser unload. The layout's hotel selector uses the same
  guard.
- **Realtime is additive.** `services/chatSocket.ts` connects the `/property`
  namespace for chat and notifications. Messages are persisted by the API
  before emit, and `Messages` keeps an 8-second poll as a fallback. The socket
  re-reads the token on reconnect.
- **Media is rendered from object keys.** `utils/images.ts` resolves keys
  against `NUXT_PUBLIC_MEDIA_BASE`, preserves absolute/CDN/blob/data URLs, and
  shows a placeholder on failure.
- **No card data in the console.** The admin app has no Stripe.js dependency;
  refunds and Stripe Connect onboarding links are created server-side. The
  console only calls refund and connected-account endpoints.
- **Never indexed.** `routeRules` adds `X-Robots-Tag: noindex, nofollow`, the
  shell sets a robots meta tag, and the app is behind Keycloak.
- **i18n does not touch the URL.** `@nuxtjs/i18n` uses `no_prefix` so auth
  redirects stay clean; the locale preference is stored in the
  `tn_admin_locale` cookie.

## Service map

| Service | Main endpoints | Used by |
|---|---|---|
| `api/me.ts` | `GET /admin/me` | auth store / middleware |
| `api/catalog.ts` | `/admin/hotels`, `/admin/hotels/:id`, rooms CRUD, policies, cancellation rules, amenities, locations; `POST /images/hotel/*`, `/images/room/*` | dashboard, rooms, availability, properties, promotions |
| `api/inventory.ts` | `/admin/inventory/hotels/:id/occupancy`, `/rooms`, `/admin/inventory/rooms/:id` | dashboard, availability, reservations |
| `api/bookings.ts` | `/admin/bookings`, `/:id`, `/:id/status`, `/:id/cancel`, `/hotels/:id/stats`, `/trend`, `/board`, `/calendar` | bookings, reservations, dashboard |
| `api/payments.ts` | `/admin/payments/hotels/:id/summary`, `/transactions`, `/transactions/:id`, refunds list/detail, `/:id/retry`, `/:id/review`, `POST /transactions/:id/refunds` | payments, refunds, transaction detail, booking detail |
| `api/payouts.ts` | `/admin/payouts`, `/:id`, `/settings`, `/eligible`, `/:id/process`, `/:id/status`, `/hotels/:id/summary`, `/connected-accounts*` | payouts, dashboard |
| `api/promotions.ts` | `/admin/hotels/:id/promotions*`, redemptions | promotions |
| `api/reviews.ts` | `/admin/reviews`, `/:id`, `/summary`, `/:id/status`, `/:id/reply` | reviews, dashboard |
| `api/messages.ts` | `/admin/conversations`, `/:id/messages`, `/:id/attachments`, `/:id/read`, `/unread-count` | messages |
| `api/notifications.ts` | `/notifications`, `/unread-count`, `/:id/read`, `/read-all`, `/preferences` | NotificationBell, settings |
| `api/account.ts` | `GET`/`PATCH /user` | settings |
| `api/staff.ts` | `/admin/hotels/:id/staff*` | settings/team |
| `services/http.ts` | shared `apiFetch` transport | every service |
| `services/keycloak.ts` | OIDC PKCE, token refresh, account URL | auth store, `apiFetch` |
| `services/chatSocket.ts` | Socket.IO `/property` | messages, NotificationBell |

## Route and permission map

The middleware enforces an authenticated session on every page. Permissions
below are UI gates used by navigation and page actions; the API authorizes the
actual request.

| Path | Permission / action gate |
|---|---|
| `/login` | Public; redirects signed-in users to `/` |
| `/` | Any authenticated admin; each dashboard widget checks its own read permission |
| `/reservations` | `booking.read`, `room.read`; `booking.create` for new stays |
| `/bookings`, `/bookings/:bookingId` | `booking.read`; `booking.cancel` for cancellation |
| `/messages` | `chat.read`; `chat.respond` to reply |
| `/rooms` | `room.read`; `room.delete` |
| `/rooms/new` | `room.create` |
| `/rooms/:roomId` | `room.read`, `room.update` |
| `/availability` | `room.read`; `room.manage_inventory` to edit |
| `/properties` | `hotel.read` |
| `/properties/:hotelId` | `hotel.read`, `hotel.update`; room create/update/delete |
| `/promotions` | `promotion.read`; `promotion.manage` to edit |
| `/payments` | `payment.read` |
| `/payments/refunds` | `payment.read`, `payment.refund` |
| `/payments/transactions/:transactionId` | `payment.read`, `payment.refund` |
| `/payouts` | `payment.read`, `payment.process` |
| `/payouts/:payoutId` | `payment.read` |
| `/payouts/connected-accounts` | `payment.read`, `payment.manage_connected_accounts` |
| `/reviews`, `/reviews/:reviewId` | `review.read` |
| `/settings` | Any authenticated admin |
| `/settings/team` | `hotel.manage_staff` |

There is no catch-all page; unknown paths render the Nuxt error page.

## Reading the diagrams

- **`architecture.mmd`** shows the Nuxt/Nitro pod behind Traefik and Cloudflare.
  The browser talks to the API directly with an absolute `NUXT_PUBLIC_API_BASE`;
  the Nitro server only serves the shell and assets. Socket.IO and media are
  separate browser seams.
- **`components.mmd`** groups pages into operations, catalog, finance/admin, and
  auth. The layout owns the hotel selector and mobile drawer; shared UI,
  domain components, and composables are reused across page groups.
- **`services.mmd`** shows the one-way flow from feature consumers to the
  service modules and then through `apiFetch`. The Admin BFF and the shared
  `/user`, `/notifications`, and `/images` endpoints are separate targets.
- **`state-management.mmd`** makes the split explicit: Pinia holds only the
  session and hotels, while filters, drafts, drawers, and request-version
  guards live at page scope. The editor registry is the one cross-page
  `useState` value.
- **`routes.mmd`** treats permission checks as UI gates layered on top of the
  session middleware. A visible page can still hide individual actions.
- **`auth-sequence.mmd`** covers Keycloak initialization, the `/admin/me`
  session, active-hotel selection, the redirect-loop guard, and the
  Bearer + `X-Hotel-Id` request path.
- **`booking-refund-sequence.mmd`** is the operational money flow: booking
  status/cancel can trigger a refund, and refunds can be initiated, retried, or
  reviewed. Stripe execution stays on the server.

## Known drift

- `composables/useApiFetch.ts` is not imported anywhere. The live client is
  `services/http.ts` (`apiFetch`); the composable is a legacy `useFetch` variant.
- `admin-client/nginx/` is an unused alternative config. The production image
  runs the Nitro Node server, as defined in `admin-client/Dockerfile`.

## Rendering

The diagrams are Mermaid sources. Render every source with Mermaid CLI 12.x:

```bash
for source in *.mmd; do
  mmdc -i "$source" -o "${source%.mmd}.svg" -b white
  mmdc -i "$source" -o "${source%.mmd}.png" -b white -s 2
done
```

The tall sequence and route diagrams keep their full detail in the `.svg`; open
the SVG when the PNG preview is too small.

## Related

- Admin README: [`admin-client/README.md`](../../../admin-client/README.md)
- Guest client diagrams: [`docs/diagrams/guest-client/`](../guest-client/)
- Deployment and Argo CD: [`deploy/docs/CICD.md`](../../../deploy/docs/CICD.md)
- Other diagram sets: [`docs/diagrams/`](../)
