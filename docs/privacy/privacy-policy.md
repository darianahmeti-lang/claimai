# Privacy Policy — Template

> **Template – juristische Prüfung erforderlich / legal review required
> before publication.** Placeholders (`{{...}}`) must be filled in for
> your legal entity and reviewed against applicable law (Swiss FADP/DSG,
> and GDPR if you process data of EU data subjects) before use.

## 1. Controller

{{COMPANY_NAME}}, {{COMPANY_ADDRESS}}, {{CONTACT_EMAIL}} ("we", "us")
operates ClaimAI. For a tenant using ClaimAI to process its own customers'
claims, that tenant is typically the data **controller** for the personal
data of its claimants, and {{COMPANY_NAME}} acts as a data **processor**
under a separate Data Processing Agreement (`data-processing-agreement.md`).

## 2. What data we process

- **Account data**: name, email, password hash, role, MFA status.
- **Claim data**: claimant name, contact details, policy number, incident
  details, description, amount, uploaded documents (which may contain
  further personal data, e.g. photos, medical or financial information
  depending on claim type).
- **Usage/technical data**: IP address (for security/audit purposes),
  timestamps, audit log entries.
- **AI processing metadata**: which AI provider/model analyzed a claim,
  when, and the structured output — not raw chain-of-thought.

## 3. Purpose and legal basis

Processing is carried out to provide the claims-management service
requested by the tenant (contract performance) and to meet security/audit
obligations (legitimate interest / legal obligation, depending on
jurisdiction). AI-assisted analysis is used to structure and prepare
claims for human review — see `dpia-template.md` for the fuller data-flow
description used in a Datenschutz-Folgenabschätzung (DPIA).

## 4. AI-assisted processing

ClaimAI uses AI to extract structured information, summarize claims,
detect missing information, and draft response text. **A human always
makes the final decision on a claim.** The AI provider used, and whether
it processes data outside Switzerland/the EU, is documented per tenant in
the admin panel and in `subprocessors.md`. Data sent to the AI provider is
minimized to what the specific analysis requires.

## 5. Recipients / subprocessors

See `subprocessors.md` for the current list of subprocessors (cloud
hosting, AI provider, email provider, monitoring), their purpose, and
processing location.

## 6. International data transfers

Where a subprocessor processes data outside Switzerland/the EU, this is
disclosed in `subprocessors.md` together with the safeguard relied upon
(e.g., Standard Contractual Clauses). Tenants can configure a preferred
data region (`dataRegion`: CH or EU) subject to subprocessor availability.

## 7. Retention

Retention periods are configurable per tenant (claims, documents, audit
logs, AI outputs) — see `retention-policy.md` for defaults and the
deletion mechanics.

## 8. Your rights

Subject to applicable law, data subjects may request: access to their
data, correction, deletion (subject to legal/contractual retention
obligations), and a copy of their data in a portable format. ClaimAI's
Privacy Center (in-app) provides self-service export and deletion request
tools; a tenant's own support channel should be used for requests routed
through them as controller.

## 9. Security

See `security-measures.md` (Technical and Organisational Measures).

## 10. Changes

We will update the version number below when this policy changes
materially. Users are shown the version they accepted at claim submission
time (`Claim.privacyNoticeVersion`).

---
Version: v1 (template) — Effective date: {{EFFECTIVE_DATE}}
