// R22: an event's budget lines and ticket tiers, and the totals worked out from them.
// All amounts are Australian dollars. Blank numbers stay blank (not zero) so a
// missing actual never reads as "spent nothing".

export type BudgetKind = "income" | "cost";

export type BudgetLine = {
  id: string;
  kind: BudgetKind;
  category: string | null;
  label: string;
  estimated: number | null;
  actual: number | null;
  notes: string | null;
  sort_order: number;
  updated_at: string;
};

export type TicketTier = {
  id: string;
  name: string;
  audience: string | null;
  price: number | null;
  capacity: number | null;
  sold: number | null;
  notes: string | null;
  sort_order: number;
  updated_at: string;
};

/** "$1,250.50", "1250.5", "1,250" -> 1250.5. Blank -> null. Anything else -> undefined (invalid). */
export function parseAmount(text: string): number | null | undefined {
  const t = text.trim().replace(/^\$/, "").replace(/,/g, "").trim();
  if (!t) return null;
  if (!/^-?\d+(\.\d{0,2})?$/.test(t)) return undefined;
  return Math.round(Number(t) * 100) / 100;
}

/** Whole numbers for capacity and tickets sold. Blank -> null, invalid -> undefined. */
export function parseCount(text: string): number | null | undefined {
  const t = text.trim().replace(/,/g, "");
  if (!t) return null;
  if (!/^\d+$/.test(t)) return undefined;
  return Number(t);
}

const AUD = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 0, maximumFractionDigits: 0 });
const AUD_CENTS = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const COUNT = new Intl.NumberFormat("en-AU");

export function formatAmount(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "";
  return (Number.isInteger(n) ? AUD : AUD_CENTS).format(n);
}

export function formatCount(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  return COUNT.format(n);
}

/** The amount as typed into an editor ("1250.5"), without symbols. */
export function amountInput(n: number | null | undefined): string {
  return n === null || n === undefined ? "" : String(n);
}

const sum = (xs: Array<number | null>) => Math.round(xs.reduce<number>((a, x) => a + (x ?? 0), 0) * 100) / 100;

export type SideTotals = { estimated: number; actual: number; lines: number; actualsEntered: number };
export type BudgetTotals = {
  income: SideTotals;
  cost: SideTotals;
  /** Income minus costs. */
  net: { estimated: number; actual: number };
};

function side(lines: BudgetLine[]): SideTotals {
  return {
    estimated: sum(lines.map((l) => l.estimated)),
    actual: sum(lines.map((l) => l.actual)),
    lines: lines.length,
    actualsEntered: lines.filter((l) => l.actual !== null).length,
  };
}

export function budgetTotals(lines: BudgetLine[]): BudgetTotals {
  const income = side(lines.filter((l) => l.kind === "income"));
  const cost = side(lines.filter((l) => l.kind === "cost"));
  return {
    income, cost,
    net: { estimated: Math.round((income.estimated - cost.estimated) * 100) / 100, actual: Math.round((income.actual - cost.actual) * 100) / 100 },
  };
}

/** Actual minus estimate, when both are known. For costs a positive number is an overspend. */
export function variance(line: Pick<BudgetLine, "estimated" | "actual">): number | null {
  if (line.estimated === null || line.actual === null) return null;
  return Math.round((line.actual - line.estimated) * 100) / 100;
}

/** Lines grouped by category in their saved order; lines without a category last. */
export function byCategory(lines: BudgetLine[]): Array<{ category: string; lines: BudgetLine[]; estimated: number; actual: number }> {
  const groups = new Map<string, BudgetLine[]>();
  for (const l of [...lines].sort((a, b) => a.sort_order - b.sort_order)) {
    const c = l.category?.trim() || "";
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c)!.push(l);
  }
  const named = [...groups.entries()].filter(([c]) => c).sort(([a], [b]) => a.localeCompare(b));
  const none = groups.get("");
  return [...named, ...(none ? [["", none] as [string, BudgetLine[]]] : [])].map(([category, ls]) => ({
    category, lines: ls, estimated: sum(ls.map((l) => l.estimated)), actual: sum(ls.map((l) => l.actual)),
  }));
}

export type TicketTotals = {
  capacity: number;
  sold: number;
  /** Price × sold, for tiers with a price. */
  revenue: number;
  /** Price × capacity: what a sell-out would bring in. */
  potential: number;
  /** Sold as a share of capacity, 0–100, when any capacity is set. */
  pctSold: number | null;
  /** Some tiers have no capacity, so the totals don't cover them. */
  uncapped: number;
};

export function tierRevenue(t: Pick<TicketTier, "price" | "sold">): number | null {
  if (t.price === null || t.sold === null) return null;
  return Math.round(t.price * t.sold * 100) / 100;
}

export function tierRemaining(t: Pick<TicketTier, "capacity" | "sold">): number | null {
  if (t.capacity === null) return null;
  return Math.max(0, t.capacity - (t.sold ?? 0));
}

export function ticketTotals(tiers: TicketTier[]): TicketTotals {
  const capacity = tiers.reduce((a, t) => a + (t.capacity ?? 0), 0);
  const soldCapped = tiers.filter((t) => t.capacity !== null).reduce((a, t) => a + (t.sold ?? 0), 0);
  return {
    capacity,
    sold: tiers.reduce((a, t) => a + (t.sold ?? 0), 0),
    revenue: sum(tiers.map(tierRevenue)),
    potential: sum(tiers.map((t) => (t.price !== null && t.capacity !== null ? t.price * t.capacity : null))),
    pctSold: capacity > 0 ? Math.round((soldCapped / capacity) * 100) : null,
    uncapped: tiers.filter((t) => t.capacity === null).length,
  };
}

/** Problems worth flagging: oversold tiers and costs over their estimate. */
export function budgetWarnings(lines: BudgetLine[], tiers: TicketTier[]): string[] {
  const out: string[] = [];
  for (const t of tiers) if (t.capacity !== null && (t.sold ?? 0) > t.capacity) out.push(`${t.name}: ${formatCount(t.sold)} sold but capacity is ${formatCount(t.capacity)}.`);
  for (const l of lines) {
    const v = variance(l);
    if (l.kind === "cost" && v !== null && v > 0) out.push(`${l.label}: ${formatAmount(v)} over its estimate.`);
  }
  return out;
}

const csvCell = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: Array<Array<string | number | null | undefined>>) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

export function budgetCsv(lines: BudgetLine[]): string {
  const rows: Array<Array<string | number | null>> = [["Type", "Category", "Item", "Estimate (AUD)", "Actual (AUD)", "Variance (AUD)", "Notes"]];
  for (const kind of ["income", "cost"] as const) {
    for (const l of [...lines].filter((x) => x.kind === kind).sort((a, b) => a.sort_order - b.sort_order)) {
      rows.push([kind === "income" ? "Income" : "Cost", l.category ?? "", l.label, l.estimated, l.actual, variance(l), l.notes ?? ""]);
    }
  }
  const t = budgetTotals(lines);
  rows.push([], ["Total income", "", "", t.income.estimated, t.income.actual, "", ""], ["Total costs", "", "", t.cost.estimated, t.cost.actual, "", ""], ["Net result", "", "", t.net.estimated, t.net.actual, "", ""]);
  return csv(rows);
}

export function ticketsCsv(tiers: TicketTier[]): string {
  const rows: Array<Array<string | number | null>> = [["Tier", "Audience", "Price (AUD)", "Capacity", "Sold", "Remaining", "Revenue (AUD)", "Notes"]];
  for (const t of [...tiers].sort((a, b) => a.sort_order - b.sort_order)) rows.push([t.name, t.audience ?? "", t.price, t.capacity, t.sold, tierRemaining(t), tierRevenue(t), t.notes ?? ""]);
  const tt = ticketTotals(tiers);
  rows.push([], ["Total", "", "", tt.capacity, tt.sold, "", tt.revenue, ""]);
  return csv(rows);
}

/** A link to the source spreadsheet must be a web address. */
export function isWebLink(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}
