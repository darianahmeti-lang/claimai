/**
 * Events a tenant can subscribe a webhook to, with the sentence the settings
 * page shows for each. Kept free of server imports so the page can use it.
 */
export const WEBHOOK_EVENTS = [
  "claim.created",
  "claim.status_changed",
  "claim.closed",
  "claim.ai_completed",
  "claim.updated",
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** Sent only by the "Test senden" button, to the one webhook it was pressed for. */
export const WEBHOOK_TEST_EVENT = "webhook.test";

export const WEBHOOK_EVENT_LABEL: Record<WebhookEvent, string> = {
  "claim.created": "Neue Schadenmeldung eingegangen",
  "claim.status_changed": "Status eines Falls geändert",
  "claim.closed": "Fall abgeschlossen",
  "claim.ai_completed": "AI-Analyse abgeschlossen",
  "claim.updated": "Fall bearbeitet (Zuweisung, Reserve, genehmigter Betrag)",
};
