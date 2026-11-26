# API access for a customer's systems

ClaimAI's REST API lives under `/api/v1/`. People use it through their
browser session; a customer's own systems use a **tenant API key**. The full
operation list is in [`openapi/openapi.yaml`](../openapi/openapi.yaml).

## API keys

Tenant admins create keys under **Einstellungen → API-Keys**.

- A key is shown once, and only its hash is stored.
- Every key expires: the admin chooses 30, 90, 180 or 365 days (default
  365). An expired key is refused like a revoked one; the page marks keys
  that expire within 14 days. Create a new key before the old one expires.
- It is prefixed `clm_live_` in production and `clm_test_` elsewhere.
- A key belongs to one tenant and sees only that tenant's data. The tenant
  comes from the key, never from the request.
- Revoking a key takes effect immediately.
- A key stops working while its tenant is suspended.
- The page shows when each key was last used.

Send the key as a bearer token:

```bash
curl -H "Authorization: Bearer clm_live_…" https://app.example.com/api/v1/claims?status=MANUAL_REVIEW
```

## What a key can do

Keys are **read-only** and open two endpoints:

| Endpoint | Content |
|---|---|
| `GET /api/v1/claims` | The tenant's claims, paginated. Filters: `status`, `claimType`, `priority`, `assignedUserId`, `search`, `page`, `pageSize` |
| `GET /api/v1/claims/{id}` | One claim with customer, policy, documents and messages, as staff see it |

A typical integration combines a key with webhooks (`docs/WEBHOOKS.md`):

1. A webhook reports that a claim changed, with id and status only.
2. Your system fetches the details with the key.

How keys are treated:

- Every read of a single claim through a key is recorded in the tenant's
  audit log as `CLAIM_VIEWED` with `via: "api-key"` and the key's id and name.
- Each key may send 300 requests per minute. Above that the API answers `429`.

## Errors

| Status | When |
|---|---|
| `401 UNAUTHORIZED` | The key is malformed, unknown, expired or revoked, or its tenant is suspended |
| `403 FORBIDDEN` | The claim belongs to another tenant, or the endpoint does not accept API keys. The body says which in German |
| `429 RATE_LIMITED` | Too many requests for this key |

## Why a key never unlocks anything else

Requests with an `Authorization` header are treated as programmatic. They
are exempt from the browser's CSRF check, and for that reason they are
**never authenticated by a session cookie**, even one sent along by mistake.
On every endpoint other than the two above they are refused with `403`.
Writing through the API (creating or changing claims) is not offered to keys.
