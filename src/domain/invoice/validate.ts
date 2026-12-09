import { divRoundHalfUp, formatRappen, formatRateBp, lineAmountRappen, parseQuantityMilli, percentOfRappen } from "@/domain/invoice/money";
import { assessVatRate } from "@/domain/invoice/vat";
import type { AuditFinding, AuditSeverity, InvoiceData } from "@/domain/invoice/types";

/**
 * Arithmetic checks of one invoice or quote, in Rappen:
 * quantity × unit price, line totals against the net total, VAT rate valid
 * on the document date, VAT amount, net + VAT (+ rounding) against the gross
 * total, Swiss 5-Rappen rounding, and identical lines.
 *
 * Tolerances only absorb rounding that legitimately happens on real
 * invoices (1 Rappen per computed amount; VAT computed per line and summed).
 * A finding says what does not add up and what to check; it never says the
 * invoice is wrong or that an amount must not be paid.
 */
export function checkInvoiceArithmetic(invoice: InvoiceData): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const add = (rule: string, severity: AuditSeverity, f: Partial<AuditFinding> & { message: string; nextStep: string }) =>
    findings.push({ rule, severity, lineIndex: null, expectedRappen: null, actualRappen: null, differenceRappen: null, confidence: "DETERMINISTIC", ...f });
  const currency = invoice.currency ?? "CHF";
  const money = (r: number) => formatRappen(r, currency);

  // 1. quantity × unit price per line
  invoice.lines.forEach((line, i) => {
    const qty = parseQuantityMilli(line.quantity ?? null);
    if (qty === null || line.unitPriceRappen == null || line.totalRappen == null) return;
    const expected = lineAmountRappen(qty, line.unitPriceRappen);
    const diff = line.totalRappen - expected;
    if (Math.abs(diff) > 1) {
      add("LINE_TOTAL_MISMATCH", "MEDIUM", {
        lineIndex: i,
        expectedRappen: expected,
        actualRappen: line.totalRappen,
        differenceRappen: diff,
        message: `Position «${line.description}»: ${line.quantity} × ${money(line.unitPriceRappen)} ergibt ${money(expected)}, ausgewiesen sind ${money(line.totalRappen)}.`,
        nextStep: "Menge und Einzelpreis der Position mit dem Rechnungssteller klären.",
      });
    }
  });

  // 2. identical lines (may be legitimate: same work on two days)
  const seen = new Map<string, number>();
  invoice.lines.forEach((line, i) => {
    const key = [line.description.toLowerCase().replace(/\s+/g, " ").trim(), line.quantity ?? "", line.unitPriceRappen ?? "", line.totalRappen ?? ""].join("|");
    if (seen.has(key)) {
      add("DUPLICATE_LINE", "LOW", {
        lineIndex: i,
        actualRappen: line.totalRappen ?? null,
        message: `Position «${line.description}» erscheint identisch ein zweites Mal (wie Position ${seen.get(key)! + 1}).`,
        nextStep: "Prüfen, ob die Leistung zweimal erbracht wurde (z. B. an zwei Tagen) oder doppelt verrechnet ist.",
      });
    } else seen.set(key, i);
  });

  // 3. line totals against the net (or, with VAT-inclusive prices, the gross) total
  const totals = invoice.lines.map((l) => l.totalRappen);
  const sumTarget = invoice.pricesIncludeVat ? invoice.grossRappen : invoice.netRappen;
  if (totals.length && totals.every((t): t is number => t != null) && sumTarget != null) {
    const sum = totals.reduce((a, b) => a + b, 0);
    const diff = sumTarget - sum;
    if (Math.abs(diff) > 1) {
      add(invoice.pricesIncludeVat ? "GROSS_SUM_MISMATCH" : "NET_SUM_MISMATCH", "MEDIUM", {
        expectedRappen: sum,
        actualRappen: sumTarget,
        differenceRappen: diff,
        message: `Die Positionen ergeben zusammen ${money(sum)}, ausgewiesen ${invoice.pricesIncludeVat ? "als Total" : "als Zwischensumme"} sind ${money(sumTarget)}.`,
        nextStep: "Fehlende, doppelte oder nicht aufgeführte Positionen klären.",
      });
    }
  }

  // 4. VAT: rate valid on the document date, amount = base × rate
  const vatLines = invoice.vat ?? [];
  const date = invoice.documentDate ?? null;
  for (const v of vatLines) {
    const rate = assessVatRate(v.rateBp, date);
    if (rate.status === "UNKNOWN_RATE") {
      add("VAT_RATE_UNKNOWN", "MEDIUM", {
        message: `MWST-Satz ${formatRateBp(v.rateBp)} ist ${date ? `am ${date}` : "zu keinem Zeitpunkt"} kein Schweizer MWST-Satz.`,
        nextStep: "Steuersatz und Steuerpflicht des Rechnungsstellers prüfen.",
      });
    } else if (rate.status === "PREVIOUS_PERIOD") {
      add("VAT_RATE_PREVIOUS_PERIOD", "LOW", {
        message: `MWST-Satz ${formatRateBp(v.rateBp)} galt bis zur Satzänderung (${rate.period.source}); das Rechnungsdatum ${date} liegt danach.`,
        nextStep: "Leistungsdatum prüfen: Für Leistungen vor der Satzänderung ist der frühere Satz richtig.",
      });
    }
    const base = v.baseRappen ?? (vatLines.length === 1 && !invoice.pricesIncludeVat ? invoice.netRappen : null);
    if (base == null || v.amountRappen == null) continue;
    const expected = invoice.pricesIncludeVat
      ? Number(divRoundHalfUp(BigInt(base) * BigInt(v.rateBp), BigInt(10000 + v.rateBp))) // VAT contained in a gross amount
      : percentOfRappen(base, v.rateBp);
    const linesAtRate = invoice.lines.filter((l) => l.vatRateBp == null || l.vatRateBp === v.rateBp).length;
    const tolerance = Math.max(1, Math.ceil(linesAtRate / 2));
    const diff = v.amountRappen - expected;
    if (Math.abs(diff) > tolerance) {
      add("VAT_AMOUNT_MISMATCH", "MEDIUM", {
        expectedRappen: expected,
        actualRappen: v.amountRappen,
        differenceRappen: diff,
        message: invoice.pricesIncludeVat
          ? `In ${money(base)} enthaltene MWST ${formatRateBp(v.rateBp)} beträgt ${money(expected)}, ausgewiesen sind ${money(v.amountRappen)}.`
          : `MWST ${formatRateBp(v.rateBp)} auf ${money(base)} ergibt ${money(expected)}, ausgewiesen sind ${money(v.amountRappen)}.`,
        nextStep: "Steuerbetrag und Bemessungsgrundlage mit dem Rechnungssteller klären.",
      });
    }
  }

  // 5. net + VAT (+ rounding) = gross; 5-Rappen rounding is normal in Switzerland.
  // Only when the VAT is known: an unread VAT line is not "no VAT".
  if (!invoice.pricesIncludeVat && invoice.vat !== undefined && invoice.netRappen != null && invoice.grossRappen != null && vatLines.every((v) => v.amountRappen != null)) {
    const computed = invoice.netRappen + vatLines.reduce((s, v) => s + (v.amountRappen ?? 0), 0) + (invoice.roundingRappen ?? 0);
    const diff = invoice.grossRappen - computed;
    if (diff !== 0) {
      const cashRounding = Math.abs(diff) <= 2 && invoice.grossRappen % 5 === 0;
      add(cashRounding ? "ROUNDING_5_RAPPEN" : "GROSS_TOTAL_MISMATCH", cashRounding ? "INFO" : "MEDIUM", {
        expectedRappen: computed,
        actualRappen: invoice.grossRappen,
        differenceRappen: diff,
        message: cashRounding
          ? `Total auf 5 Rappen gerundet (${money(computed)} → ${money(invoice.grossRappen)}).`
          : `Zwischensumme ${money(invoice.netRappen)} plus MWST ergibt ${money(computed)}, ausgewiesen als Total sind ${money(invoice.grossRappen)}.`,
        nextStep: cashRounding ? "Keine Prüfung nötig." : "Total mit dem Rechnungssteller klären.",
      });
    }
  }

  return findings;
}
