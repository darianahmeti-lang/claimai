# Outgoing webhooks

ClaimAI tells a customer's own systems when something happens to a claim.
Tenant admins set webhooks up under **Einstellungen → Webhooks** (with
`FEATURE_WEBHOOKS=true`). Each webhook has a target URL and the events it
subscribes to.

## Events

| Event | Sent when |
|---|---|
| `claim.created` | A claim was submitted, through the public form or by staff |
| `claim.status_changed` | A claim's status changed, by a person or by the AI analysis step |
| `claim.closed` | A claim was closed (sent in addition to `claim.status_changed`) |
| `claim.ai_completed` | The AI analysis finished. Its result is a proposal for a person to review, not a decision |
| `claim.updated` | Assignment, reserve or approved amount changed |
| `webhook.test` | Only from the **Test senden** button, and only to that webhook |

Events are sent after the change is saved, so a receiver never hears of a
change that was rolled back.

## What is sent

Every delivery is an HTTP `POST` with a JSON body:

```json
{
  "id": "5d0c6e0a-…",
  "event": "claim.status_changed",
  "createdAt": "2026-11-26T08:15:02.113Z",
  "data": {
    "claim": { "id": "98133390-…", "number": "CL-2026-000001", "status": "APPROVED" },
    "previousStatus": "MANUAL_REVIEW"
  }
}
```

Extra fields in `data`, depending on the event:

- `claim.status_changed` and `claim.closed`: `previousStatus`.
- `claim.created`: `source`.
- `claim.updated`: `changed`, for example `["reserve"]`.
- `claim.ai_completed`: `aiRunId` and `recommendedNextAction`, one of
  `REVIEW_STANDARD`, `REVIEW_WITH_ATTENTION`, `REQUEST_MORE_INFORMATION`,
  `REFER_TO_SPECIALIST` — a next step for a person, never a decision
  (see `docs/AI.md`). Runs before analysis v2 sent `APPROVE_CANDIDATE`,
  `ESCALATE_MANUAL_REVIEW` or `LIKELY_REJECT_CANDIDATE`; those values are
  no longer produced.

**No personal data is sent.** The body carries no names, addresses,
descriptions, documents, justifications or amounts. A receiver that needs
them fetches the claim through the API with its own key, so that access is
authorised and logged in ClaimAI.

Headers:

| Header | Content |
|---|---|
| `X-ClaimAI-Event` | The event name |
| `X-ClaimAI-Delivery` | The delivery id. It stays the same on every retry, so use it to ignore duplicates |
| `X-ClaimAI-Signature` | `t=<unix seconds>,v1=<hex HMAC-SHA256>` |
| `User-Agent` | `ClaimAI-Webhooks/1.0` |

## Verifying the signature

The signing secret is shown once, when the webhook is created. To verify a
delivery:

1. Compute HMAC-SHA256 with that secret over `<t>.<raw body>`.
2. Compare it with `v1`, in constant time.
3. Reject deliveries whose `t` is more than a few minutes old.

Always use the raw body as received, before parsing it as JSON.

```js
import crypto from "node:crypto";

export function verifyClaimAIWebhook(rawBody, signatureHeader, secret, toleranceSeconds = 300) {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signatureHeader ?? "");
  if (!match) return false;
  const [, t, v1] = match;
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSeconds) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected));
}
```

## Delivery and retries

- Any 2xx answer counts as delivered. Anything else, a timeout (10 s) or a
  connection error counts as a failed attempt.
- **Redirects are not followed.** A 3xx counts as a failure; point the
  webhook at the final URL.
- A failed delivery is retried up to 8 times, with exponential backoff
  starting at 30 seconds. The last attempt runs about an hour after the first.
- The page shows the latest deliveries of each webhook: status, attempts,
  HTTP status and the reason for a failure. A failed delivery can be sent
  again from there, with the same id and body.
- A webhook that is disabled receives nothing: no new deliveries are
  created for it, and a delivery queued before it was disabled is not sent
  but marked failed with the reason «Der Webhook ist deaktiviert» (the last
  real answer of the receiver stays in the log). Sending a test event or
  resending a delivery to a disabled webhook is refused (409).
- Receivers should answer quickly and do their work asynchronously.

## Security

- **Production:** webhook URLs must use `https` on the standard port, must
  not contain credentials, and must not point to private, loopback,
  link-local or cloud-metadata addresses.
- **When checked:** when the webhook is saved, and again before every
  delivery.
- **Connection pinning:** the connection goes to the address validated at
  that moment, and the host is not resolved again. A DNS answer that changes
  in between therefore cannot redirect the request inside our network.
- **Outside production:** a receiver on `localhost` is allowed, for
  development and the end-to-end tests.
- **Secret storage:** signing secrets are stored in the database so that
  every delivery can be signed (see `SECURITY.md`); they are not encrypted by
  the application (database encryption at rest is up to operations). The
  secret is returned once, when the webhook is created, and never in a list,
  a delivery log, an audit entry or a delivery itself (only the signature is
  sent). To rotate one, delete the webhook and create it again.
- **Tenants:** a tenant sees, tests, resends and deletes only its own webhooks
  and deliveries; anything else is answered as not found.
