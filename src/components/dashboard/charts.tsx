"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { CLAIM_STATUS_LABEL } from "@/domain/claim-status-label";
import type { ClaimStatus } from "@prisma/client";

const INK = "#0f172a"; // slate-900: one series, one colour; the card title names it.
const GRID = "#e2e8f0"; // slate-200: recessive grid and axes.

const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("de-CH", { day: "2-digit", month: "2-digit", timeZone: "UTC" });

/**
 * Counts per category as horizontal bars with the label and the number as
 * text: readable without colour or hover, and a list for screen readers.
 */
function CountBars({ rows, label }: { rows: { name: string; count: number }[]; label: string }) {
  const max = Math.max(...rows.map((r) => r.count), 1);
  const sorted = [...rows].sort((a, b) => b.count - a.count);
  return (
    <ul aria-label={label} className="space-y-2">
      {sorted.map((r) => (
        <li key={r.name} className="grid grid-cols-[minmax(7rem,9rem)_1fr_2.5rem] items-center gap-3 text-sm">
          <span className="truncate text-slate-700" title={r.name}>{r.name}</span>
          <span className="h-3 rounded-r bg-slate-100" aria-hidden="true">
            <span className="block h-3 rounded-r" style={{ width: `${(r.count / max) * 100}%`, background: INK }} />
          </span>
          <span className="text-right tabular-nums text-slate-900">{r.count}</span>
        </li>
      ))}
    </ul>
  );
}

export function DashboardCharts({
  claimsPerDay,
  byStatus,
  byType,
}: {
  claimsPerDay: { day: string; count: number }[];
  byStatus: { status: string; count: number }[];
  byType: { claimType: string; count: number }[];
}) {
  const total30 = claimsPerDay.reduce((s, p) => s + p.count, 0);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Neue Fälle pro Tag (letzte 31 Tage)</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="sr-only">
            {total30} neue Fälle in den letzten 31 Tagen. Höchster Tageswert: {Math.max(0, ...claimsPerDay.map((p) => p.count))}.
          </p>
          <div aria-hidden="true">
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={claimsPerDay} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="day" tickFormatter={dayLabel} tick={{ fontSize: 11, fill: "#64748b" }} stroke={GRID} interval="preserveStartEnd" minTickGap={24} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} stroke={GRID} />
                <Tooltip labelFormatter={(d) => dayLabel(String(d))} formatter={(v) => [v, "Neue Fälle"]} />
                <Line type="linear" dataKey="count" stroke={INK} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Fälle nach Status</CardTitle>
        </CardHeader>
        <CardContent>
          <CountBars label="Fälle nach Status" rows={byStatus.map((r) => ({ name: CLAIM_STATUS_LABEL[r.status as ClaimStatus] ?? r.status, count: r.count }))} />
        </CardContent>
      </Card>
      <Card className="lg:col-span-3">
        <CardHeader>
          <CardTitle>Fälle nach Schadentyp</CardTitle>
        </CardHeader>
        <CardContent>
          <CountBars label="Fälle nach Schadentyp" rows={byType.map((r) => ({ name: r.claimType, count: r.count }))} />
        </CardContent>
      </Card>
    </div>
  );
}
