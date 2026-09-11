# Cloudflare WAF Configuration

Illustrative configuration for putting Cloudflare in front of a ClaimAI
production deployment. Apply via the Cloudflare dashboard or Terraform
(`cloudflare` provider) — adjust rule expressions to your actual domain
and origin.

## DNS & proxy
- Proxy (orange-cloud) the app's DNS record so all traffic routes through
  Cloudflare.
- Set SSL/TLS mode to **Full (strict)** — requires a valid certificate on
  the origin load balancer.

## Rate limiting rules

| Rule | Path | Limit | Action |
|---|---|---|---|
| Login throttle | `/api/v1/auth/login` | 10 requests / 1 min / IP | Challenge (managed challenge) then block |
| Registration throttle | `/api/v1/auth/register` | 5 requests / 15 min / IP | Block |
| Public claim submission | `/api/v1/public/claims` | 10 requests / 1 min / IP | Managed challenge |
| Upload endpoints | `/api/v1/claims/*/documents` | 30 requests / 5 min / IP | Block |
| Admin API | `/api/v1/admin/*` | 20 requests / 1 min / IP | Block |
| General API | `/api/*` | 300 requests / 1 min / IP | Log then throttle |

These are a backstop in front of the application's own Redis-backed rate
limiters (`src/security/rate-limit.ts`) — the app remains correctly rate
limited even if these WAF rules are misconfigured or bypassed (defense in
depth), and vice versa.

## Managed rulesets

Enable Cloudflare's **OWASP Core Ruleset** and **Cloudflare Managed
Ruleset** at a "High" sensitivity for paths under `/api/`, with logging
enabled before switching to full blocking mode to tune false positives.

## Custom firewall rules (examples)

```
# Block common SQL injection / path traversal patterns hitting the API,
# as an additional layer over Prisma's parameterized queries.
(http.request.uri.path contains "/api/" and
 (http.request.uri.query contains "union select" or
  http.request.uri.query contains "../../" or
  http.request.uri.query contains "<script"))
-> Block

# Block known bad bot user agents on the public claim form.
(http.request.uri.path eq "/api/v1/public/claims" and
 cf.client.bot_score lt 10)
-> Managed Challenge
```

## Bot management
Enable Cloudflare Bot Fight Mode (or Bot Management on higher plans) for
`/schaden-melden` and `/api/v1/public/claims` — the only unauthenticated,
state-changing endpoints in the system.

## Country/ASN restrictions
Not enabled by default (claims may legitimately originate from travel
claims abroad). If your customer base is geographically constrained,
consider a challenge (not outright block) for traffic from unexpected
regions on the public claim form specifically.

## Origin protection
- Restrict the origin load balancer's security group/firewall to accept
  traffic only from Cloudflare's published IP ranges.
- Use a Cloudflare Authenticated Origin Pull certificate so the origin can
  reject direct (non-Cloudflare) requests entirely.
