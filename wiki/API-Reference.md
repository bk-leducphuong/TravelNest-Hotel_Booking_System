# API Reference

Business API endpoints are mounted under `/api/v1` and documented with OpenAPI/Swagger.

> **Live Swagger docs**: [api.deployserver.work/api-docs](https://api.deployserver.work/api-docs)

## Route Overview

| Route File                                    | Base Path               | Description                              |
| --------------------------------------------- | ----------------------- | ---------------------------------------- |
| `modules/identity/auth.routes.js`             | `/api/v1/auth`          | Bearer-token session view                |
| `modules/booking/guest.routes.js`             | `/api/v1/bookings`      | Create, manage, cancel reservations      |
| `modules/catalog/guest.routes.js`             | `/api/v1/hotels`        | CRUD for hotels and rooms                |
| `modules/search/guest.routes.js`              | `/api/v1/search`        | Hotel search, autocomplete, destinations |
| `modules/review/guest.routes.js`              | `/api/v1/reviews`       | Create, read, update reviews + replies   |
| `modules/identity/user.routes.js`             | `/api/v1/user`          | Profile, settings, saved hotels          |
| `modules/payment/guest.routes.js`             | `/api/v1/payments`      | Stripe payments, refunds                 |
| `modules/booking/hold.routes.js`              | `/api/v1/hold`          | Temporary booking holds                  |
| `modules/media/image.routes.js`               | `/api/v1/images`        | Image upload and serving                 |
| `modules/notification/notification.routes.js` | `/api/v1/notifications` | List, mark read                          |
| `modules/analytics/analytics.routes.js`       | `/api/v1/analytics`     | Analytics data                           |
| `modules/onboarding/join.routes.js`           | `/api/v1/join`          | Become-a-host flow                       |
| `modules/payment/webhook.routes.js`           | `/api/v1/webhooks`      | Stripe webhooks                          |
| `platform/health/health.routes.js`            | `/health`               | Health check                             |

## Authentication

The API verifies Keycloak OIDC access tokens. Sign-in, registration, social-provider
flows, and logout are handled by Keycloak. Global and hotel-scoped permissions
control access to protected resources.

### Common Headers

```http
Authorization: Bearer <keycloak-access-token>
Content-Type: application/json
```

### Auth Endpoints

| Method | Path                   | Description                                                          |
| ------ | ---------------------- | -------------------------------------------------------------------- |
| GET    | `/api/v1/auth/session` | Application session view; anonymous when no bearer token is supplied |
| GET    | `/api/v1/user`         | Authenticated user profile                                           |

## Common Patterns

### Pagination

List endpoints support pagination via query params:

```http
GET /api/v1/bookings?page=1&limit=20
```

### Error Responses

```json
{
  "error": {
    "code": "HOTEL_NOT_FOUND",
    "message": "Hotel not found"
  }
}
```

### Success Responses

```json
{
  "data": [{ "id": "booking-id" }],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 100
  }
}
```

## Additional Endpoints

- `GET /health` — Health check (no auth required)
- `/admin/queues` — Bull Board queue monitoring dashboard
- `GET /api-docs` — Swagger UI
