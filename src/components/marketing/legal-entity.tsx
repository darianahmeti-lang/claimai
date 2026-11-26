import { REQUIRED_LEGAL_SETTINGS, type LegalEntity } from "@/lib/legal-entity";

/**
 * Shown instead of the provider's details where they are not configured.
 * Production cannot reach this state — it refuses to start without them —
 * so this only ever appears in development, test and staging.
 */
export function LegalEntityMissingNotice() {
  return (
    <p data-testid="legal-entity-missing" className="mt-4 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      Die Angaben zum Anbieter sind in dieser Umgebung nicht hinterlegt. Für den produktiven Betrieb müssen{" "}
      {REQUIRED_LEGAL_SETTINGS.map((name, i) => (
        <span key={name}>
          {i > 0 && (i === REQUIRED_LEGAL_SETTINGS.length - 1 ? " und " : ", ")}
          <code>{name}</code>
        </span>
      ))}{" "}
      gesetzt sein.
    </p>
  );
}

/** "Name, Adresse, E-Mail" for running text. */
export function LegalEntityLine({ entity }: { entity: LegalEntity }) {
  return (
    <>
      {entity.name}, {entity.address},{" "}
      <a href={`mailto:${entity.email}`} className="underline">
        {entity.email}
      </a>
    </>
  );
}
