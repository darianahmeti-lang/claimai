# DPIA Input Template (Datenschutz-Folgenabschätzung)

> **Template – this document provides technical inputs a Datenschutz-
> Folgenabschätzung (DPIA/PIA) needs. It is not itself a completed,
> legally valid DPIA.** A DPIA must be conducted and signed off by the
> responsible controller (typically the tenant), with legal/DPO input,
> before processing that presents a high risk to data subjects
> (e.g., large-scale processing of special categories of data, or
> systematic AI-assisted evaluation of individuals).

## 1. Purpose of processing
Receiving, structuring, and enabling human-reviewed decisions on insurance
claims, with AI-assisted extraction and drafting support.

## 2. Necessity and proportionality
- Data collected is limited to what is required to assess the specific
  claim type submitted (structured form fields + supporting documents).
- AI is used to *reduce* manual data entry and flag missing/inconsistent
  information — not to make the final decision (human-in-the-loop by
  design, see `../ARCHITECTURE.md`).

## 3. Categories of data subjects
Claimants/policyholders (may include vulnerable individuals depending on
claim type, e.g. health or accident claims), and Controller's staff.

## 4. Data flows
See `data-flow.md`.

## 5. Third parties / AI processing
See `subprocessors.md`. Key DPIA-relevant question per subprocessor: does
it process data outside Switzerland/the EU, and under what safeguard?

## 6. Risks identified (starting list — expand per your actual deployment)

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Cross-tenant data exposure (bug) | Low | High | Server-side tenant scoping on every query, dedicated isolation tests (`../ARCHITECTURE.md`) |
| AI misclassification leading to wrong recommendation | Medium | Medium | Human-in-the-loop required for every decision; AI output never auto-applied |
| Prompt injection via malicious document content | Low-Medium | Medium | Explicit untrusted-data framing + schema validation (`src/ai/prompts.ts`) |
| Document containing special-category data (health, biometric) processed by AI provider | Medium (claim-type dependent) | High | Data minimization; tenant-configurable AI provider/region; consider disabling AI for sensitive claim types if required |
| Excessive retention of personal data | Low | Medium | Configurable, automated retention/deletion job |
| Unauthorized access via compromised credentials | Medium | High | MFA, account lockout, audit logging, session revocation |
| Third-party subprocessor breach | Low | High | Subprocessor list maintained; DPA in place; incident notification process |

## 7. Residual risk assessment
{{To be completed by the controller/DPO after reviewing the mitigations
above against their specific claim types, data volumes, and subject
population.}}

## 8. Consultation
{{Record whether a supervisory authority consultation is required under
applicable law, and the outcome.}}

## 9. Sign-off
{{Name, role, date}} — Controller's DPO or equivalent responsible person.
