# Subprocessor Registry — Template

> **Template.** Fill in with your actual chosen vendors before publishing.
> Do not invent contractual terms — this list must reflect real, signed
> agreements with each subprocessor before being presented to customers.

| Provider (example) | Purpose | Country of processing | Data categories | Status |
|---|---|---|---|---|
| {{CLOUD_PROVIDER}} (e.g. AWS/Azure/GCP) | Application hosting, database, object storage | {{REGION}} (e.g. Switzerland/EU) | All claim/account data | Configure before production use |
| {{AI_PROVIDER}} (e.g. OpenAI/Anthropic/Azure OpenAI) | AI-assisted claim analysis | See provider's documented processing region (`AI_PROVIDER_REGION` setting) | Claim fields + document text sent for the specific analysis (data-minimized) | Configure `AI_PROVIDER`/`AI_API_KEY`; mock by default |
| {{EMAIL_PROVIDER}} (e.g. Postmark/Resend/SES) | Transactional email delivery | See provider's documented region | Recipient address, claim number, claim summary fields used in the notification template | Configure `EMAIL_PROVIDER`; mock by default |
| {{MONITORING_PROVIDER}} (e.g. Sentry) | Error tracking | See provider's documented region | Error metadata only — logging is redacted of PII (`src/lib/logger.ts`) | Configure `SENTRY_DSN` if used |
| Stripe | Billing/payments (if enabled) | See Stripe's documented region | Billing contact details, subscription/invoice data. No card data touches ClaimAI servers. | Configure only if `FEATURE_STRIPE=true` |

## AI data retention

Whether the configured AI provider retains submitted data, and for how
long, depends entirely on that provider's own policy and your contract
with them. `AI_DATA_RETENTION_MODE=no_training` is the application
default and communicates intent, but enforcement requires the actual
provider contract/settings (e.g., an enterprise agreement with
zero-retention or opt-out-of-training terms) to match. Verify and
document this per provider before processing real claim data.

## Change notification

{{COMPANY_NAME}} will notify customers of new or replaced subprocessors
per the notice period in the Data Processing Agreement before the change
takes effect, and will maintain the then-current version of this document
at a stable, customer-accessible location.
