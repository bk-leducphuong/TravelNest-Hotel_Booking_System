# Guest Client (`client/`) — Architecture and Component Diagrams

Diagrams for the user-facing Trestay web app: the Vue 3 SPA under `client/`.
They describe the guest storefront — search, hotel details, checkout, trips,
messages, reviews, account settings, and partner onboarding — plus the browser
seams it depends on (Keycloak, Stripe, object storage, sockets).

Sources are Mermaid (`*.mmd`); rendered `.svg` and `.png` files sit next to each
source. The views reflect `client/` as of 2026-12-12.

## Files

| File | View |
|---|---|
| [`architecture.mmd`](./architecture.mmd) | Runtime topology: browser, Cloudflare, k3s frontend nginx, API, Keycloak, Stripe, media storage, OpenStreetMap, admin app; prod vs local dev paths |
| [`components.mmd`](./components.mmd) | Component map: bootstrap → router → route-view groups → page chrome and feature component groups |
| [`services.mmd`](./services.mmd) | Service layer: feature consumers → domain services → HTTP/socket transports → API, Keycloak, Stripe, media |
| [`state-management.mmd`](./state-management.mmd) | Vuex modules, state/actions/getters, persistence, and consumers |
| [`routes.mmd`](./routes.mmd) | Route tree with public/auth boundaries, locale prefix, and redirects |
| [`auth-sequence.mmd`](./auth-sequence.mmd) | Bootstrap, Keycloak PKCE, `/auth/session`, per-request Bearer token, 401 retry, login and logout |
| [`booking-sequence.mmd`](./booking-sequence.mmd) | Search → hotel details → hold → promo quote → booking → Stripe payment → confirmation |

## Key invariants

- **SPA with route-level code splitting.** `src/main.js` is the entry; `HomeView`
  is imported eagerly so the landing page paints without an extra chunk, and
  every other view is a lazy `import()`. `vite.config.js` deliberately has no
  `manualChunks`: splitting vendors into a shared chunk hoisted Leaflet and most
  Element Plus components into the entry bundle.
- **Auth is resolved before mount.** `main.js` awaits
  `auth/initializeAuth` before creating the app, then awaits `router.isReady()`
  before `app.mount('#app')`. The router guard also initializes auth if a later
  navigation finds it unloaded.
- **Keycloak owns identity.** The app uses `keycloak-js` with authorization code
  + PKCE (`check-sso`, `checkLoginIframe: false`, silent SSO at
  `public/silent-check-sso.html`). The API session (`GET /auth/session`) maps
  `user.type` to a UI role: `STAFF`/`ADMIN` → `partner`, `USER` → `customer`.
  There is no password form in the SPA; `/login` redirects to Keycloak.
- **One HTTP seam.** Every data-domain service imports `services/http.js`. It
  builds the `/api/v1` base URL from `VITE_SERVER_HOST`, attaches the Keycloak
  access token as a Bearer header, unwraps `response.data`, and retries a `401`
  once after forcing a token refresh. `withCredentials` is off; auth is
  bearer-only.
- **Two socket connections.** `services/socket.js` connects the default
  namespace (used by the auth store for partner sessions).
  `services/userSocket.js` connects `/user` for guest notifications, chat, and
  `hold:expired`. Both pass the access token in the Socket.IO handshake.
- **Locale lives in the URL.** Every route gets an optional `/:locale(vi)?`
  prefix. `/vi/...` forces Vietnamese; unprefixed paths are English unless a
  stored `language=vi` redirects the *first* navigation to the prefixed URL.
  `BaseHeader` changes the language, stores it, updates i18n, and dispatches
  `user/updateUserLanguage` so signed-in users persist the preference.
- **State is split by lifetime.** Vuex modules are `auth`, `user`, `search`,
  `book`, `booking`, and `join`. Only `search`, `book`, and `booking` are
  persisted (via `vuex-persist` to `sessionStorage`). `auth`, `user`, and the
  onboarding draft are rebuilt in memory. Search history also writes
  `localStorage.recentSearches` (max 10) in `search/saveSearchInformation`.
- **Booking is hold-first.** `HotelDetails` creates a server hold
  (`POST /hold`) before navigating to `/book`; the hold id, price breakdown,
  policies, and pricing fingerprint are stored in Vuex. `Book` previews promo
  codes against the hold; `CheckOut` then creates the booking with an
  `Idempotency-Key`, and only creates/confirms a Stripe PaymentIntent when the
  server says payment is required. Abandoned holds are released.
- **Media URLs are derived, not stored.** `utils/images.js` turns an object key
  into `VITE_MINIO_URL/<key>` (R2 in prod, MinIO locally); absolute and
  data/blob URLs pass through unchanged.
- **SEO is split between runtime and build.** `App.vue` sets the document title
  and calls `utils/seo.js` on every route/locale change (title, description,
  canonical, `hreflang` en/vi/x-default, OG/Twitter, robots). The Docker build
  runs `scripts/prerender-hotels.mjs` after `vite build`, writing
  `dist/hotels/<id>/index.html` and `dist/vi/hotels/<id>/index.html` with
  per-hotel metadata. Hotel pages are currently `noindex` while descriptions
  are placeholder copy. nginx resolves these directories via
  `try_files $uri $uri/index.html /index.html`.
- **Prod is same-origin; dev is cross-origin.** In production the bundle is
  served by the `frontend` nginx pod and `/api/v1` + `/socket.io` are proxied
  to `api:3000`; with `VITE_SERVER_HOST` empty the Axios base is relative. In
  local dev `VITE_SERVER_HOST=http://localhost:3000/api/v1` and the browser calls
  the API cross-origin.
- **AI chat is local.** `AiChatWidget` is a scripted, locally simulated
  assistant (`replyTimer`); it does not call the API.

## Service map

| Service | Main endpoints | Used by |
|---|---|---|
| `search.service.js` | `GET /search/hotels`, `/search/hotels/map`, `/search/geo/ip`, `/search/hotels/:id/availability`, `/search/deals`, `/search/autocomplete`, `/search/recent`, `/search/destinations/trending`, `/search/destinations/autocomplete`; `POST /search/log` | `SearchBar`, `SearchResults`, `MapComponent`, home sections, `search` store |
| `hotel.service.js` | `GET /hotels/recently-viewed`, `/hotels/trending`, `/hotels/:id`, `/hotels/:id/policies`, `/hotels/:id/nearby-places`, `/hotels/:id/rooms`, `/search/hotels/:id/availability`; `POST /hotels/batch` | `HotelDetails`, home sections, `book` store |
| `hold.service.js` | `POST /hold`, `GET /hold`, `GET /hold/:id`, `DELETE /hold/:id` | `HotelDetails`, `Book` |
| `booking.service.js` | `POST /bookings`, `/bookings/:id/payment-intent`; `GET /bookings`, `/bookings/reviewable`, `/bookings/:id`, `/bookings/code/:code`, `/bookings/:id/cancellation-quote`, `/bookings/:id/refund`; `DELETE /bookings/:id` | `CheckOut`, `Bookings`, `BookingRecord`, `BookingCancellation`, `RefundTracker`, `Reviews` |
| `payment.service.js` | `GET /payments`, `/payments/bookings/:id`, `/payments/transactions/:id`, `/payments/methods`; `POST /payments`, `/payments/methods/setup-intent`, `/payments/methods`, `/payments/methods/:id/default`; `DELETE /payments/methods/:id` | `PaymentSettings`, `AddCardModal` |
| `promotion.service.js` | `POST /promotions/preview` | `Book` |
| `review.service.js` | `GET /reviews`, `/reviews/hotels/:id`, `/reviews/validate`, `/reviews/check`; `POST /reviews`; `PUT`/`DELETE /reviews/:id/vote` | `HotelDetails`, `Reviews`, `ReviewDetails`, `ReviewValidation` |
| `messaging.service.js` | `GET`/`POST /conversations`, `GET`/`POST /conversations/:id/messages`, `POST /conversations/:id/attachments`, `POST /conversations/:id/read`, `DELETE /conversations/:id` | `Messages`, `ChatBell` |
| `notification.service.js` | `GET /notifications`, `/notifications/unread-count`, `/notifications/preferences`; `PATCH /notifications/preferences`, `/notifications/read-all`, `/notifications/:id/read` | `Notification`, `EmailSettings` |
| `user.service.js` | `GET`/`PATCH /user`, `PATCH /user/password`, `PATCH /user/avatar`; `GET`/`POST /user/favorite-hotels`, `GET`/`DELETE /user/favorite-hotels/:id` | `SavedHotels`, `PersonalInformation`, `AccountMenu`, `SavedHotelIcon`, `user` store |
| `join.service.js` | `POST /join`, `POST /join/photos` | `Form6` |
| `analytics.service.js` | `POST /analytics/location-events`, `POST /analytics/directions` | `HotelDetails`, `MapComponent`, `SearchResults` |
| `auth.service.js` + `keycloak.service.js` | `GET /auth/session`; Keycloak OIDC login/register/logout/account management | `main.js`, router guards, `Login`, `auth` store |
| `http.js` / `socket.js` / `userSocket.js` | Axios + Socket.IO transports | all services; `Notification`, `ChatBell`, `Messages`, `Book` |

## Route map

Every path below also accepts the `/vi` prefix (for example
`/vi/search`, `/vi/bookings/ABC123`).

| Path | Name | Access |
|---|---|---|
| `/` | `Home` | Public |
| `/search` | `SearchResults` | Public |
| `/hotels/:hotel_id` | `HotelDetails` | Public (prerendered shell) |
| `/about` | `About` | Public |
| `/login` | `Login` | Public (redirects to Keycloak) |
| `/join` | `Join` | Public |
| `/:pathMatch(.*)*` | `NotFound` | Public |
| `/join/become-a-host` | `JoinForm` | `requiresAuth` |
| `/book` | `Book` | `requiresAuth` |
| `/book/complete?bookingCode=` | `BookingConfirmation` | `requiresAuth` |
| `/bookings` | `Bookings` | `requiresAuth` |
| `/bookings/:bookingCode` | `BookingDetails` | `requiresAuth` |
| `/bookings/:bookingCode/cancel` | `BookingCancellation` | `requiresAuth` |
| `/messages` | `Messages` | `requiresAuth` |
| `/reviews` | `Reviews` | `requiresAuth` |
| `/reviews/review-details?bc=&hid=&hn=` | `ReviewDetails` | `requiresAuth` |
| `/account-settings` | `AccountSettings` | `requiresAuth` |
| `/account-settings/:details` | `SettingDetails` | `requiresAuth` |
| `/saved-hotels` | `SavedHotels` | `requiresAuth` |

## Reading the diagrams

- **`architecture.mmd`** separates the production path (Cloudflare → Traefik →
  frontend nginx → API) from local development (Vite dev server → API on
  `:3000`). The browser is the only client; API internals are out of scope and
  documented in the server/infra diagram sets.
- **`components.mmd`** is deliberately a two-level map. Public, authenticated,
  and account view groups sit in the middle; the right column lists the
  component folders each group renders. Page chrome (header, search bar,
  notification bell, chat bell, account menu) is shared across groups.
- **`services.mmd`** groups the thin per-domain service modules into four
  families and shows the shared transport seams. Direct SDK hops are drawn
  separately because Stripe.js runs in the browser and Socket.IO does not go
  through Axios.
- **`state-management.mmd`** shows which modules persist across reloads and
  which are rebuilt. The auth module is the only one connected to Keycloak;
  `search`, `book`, and `booking` are the only modules in the `vuex-persist`
  reducer.
- **`routes.mmd`** places `/login` inside the public cluster and draws the
  redirect edges from protected flows back to it. The `?redirect=` query is
  what returns a guest to the hotel page or onboarding form after Keycloak.
- **`auth-sequence.mmd`** covers the bootstrap/session path, the per-request
  Bearer/401 path, and the login/logout redirects. The API session call is the
  step that turns a Keycloak identity into a `customer` or `partner` UI role.
- **`booking-sequence.mmd`** is the end-to-end checkout contract: the browser
  never sends prices, only the hold id, an optional promo code, and the pricing
  fingerprint. The server returns the authoritative quote and payment policy.

## Known drift

These files exist but are not part of the live flows above, so they are not
drawn:

- `services/image.service.js` — no current importer; images are rendered from
  object keys via `utils/images.js`.
- `components/LanguageSwitch.vue` — the active language switcher is implemented
  inline in `components/common/BaseHeader.vue`.
- `components/review/ReviewForm.vue` — its import is commented out in
  `HotelDetails`; `ReviewDetails.vue` renders the review form inline.

## Rendering

The diagrams are Mermaid sources. Render every source with Mermaid CLI 12.x:

```bash
for source in *.mmd; do
  mmdc -i "$source" -o "${source%.mmd}.svg" -b white
  mmdc -i "$source" -o "${source%.mmd}.png" -b white -s 2
done
```

The tall/wide diagrams keep their full detail in the `.svg`; open the SVG when
the PNG preview is too small.

## Related

- Client README: [`client/README.md`](../../../client/README.md)
- Server module layout: [`AGENTS.md`](../../../AGENTS.md)
- Deployment and Argo CD: [`deploy/docs/CICD.md`](../../../deploy/docs/CICD.md)
- Other diagram sets: [`docs/diagrams/`](../)
