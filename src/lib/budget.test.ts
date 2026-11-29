import { describe, expect, it } from "vitest";
import {
  budgetCsv, budgetTotals, budgetWarnings, byCategory, formatAmount, isWebLink, parseAmount, parseCount,
  ticketTotals, ticketsCsv, tierRemaining, tierRevenue, variance, type BudgetLine, type TicketTier,
} from "./budget";

const line = (p: Partial<BudgetLine>): BudgetLine => ({ id: Math.random().toString(), kind: "cost", category: null, label: "x", estimated: null, actual: null, notes: null, sort_order: 0, updated_at: "", ...p });
const tier = (p: Partial<TicketTier>): TicketTier => ({ id: Math.random().toString(), name: "Adult", audience: null, price: null, capacity: null, sold: null, notes: null, sort_order: 0, updated_at: "", ...p });

describe("parsing", () => {
  it("reads dollar amounts", () => {
    expect(parseAmount("$1,250.50")).toBe(1250.5);
    expect(parseAmount(" 45 ")).toBe(45);
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("abc")).toBeUndefined();
    expect(parseAmount("1.234")).toBeUndefined();
  });
  it("reads whole counts", () => {
    expect(parseCount("1,000")).toBe(1000);
    expect(parseCount("")).toBeNull();
    expect(parseCount("2.5")).toBeUndefined();
    expect(parseCount("-1")).toBeUndefined();
  });
  it("formats Australian dollars", () => {
    expect(formatAmount(1250.5)).toBe("$1,250.50");
    expect(formatAmount(1000)).toBe("$1,000");
    expect(formatAmount(null)).toBe("");
  });
  it("accepts only web links", () => {
    expect(isWebLink("https://contoso.sharepoint.com/x")).toBe(true);
    expect(isWebLink("javascript:alert(1)")).toBe(false);
    expect(isWebLink("budget.xlsx")).toBe(false);
  });
});

describe("budget totals", () => {
  const lines = [
    line({ kind: "income", label: "Tickets", estimated: 50000, actual: 42000 }),
    line({ kind: "cost", category: "Site", label: "Fencing", estimated: 8000, actual: 9000 }),
    line({ kind: "cost", category: "Site", label: "Toilets", estimated: 3000 }),
    line({ kind: "cost", label: "Misc", estimated: 500, actual: 200 }),
  ];
  it("adds up income, costs and the net result", () => {
    const t = budgetTotals(lines);
    expect(t.income).toEqual({ estimated: 50000, actual: 42000, lines: 1, actualsEntered: 1 });
    expect(t.cost.estimated).toBe(11500);
    expect(t.cost.actual).toBe(9200);
    expect(t.cost.actualsEntered).toBe(2);
    expect(t.net).toEqual({ estimated: 38500, actual: 32800 });
  });
  it("only works out variance when both numbers are known", () => {
    expect(variance(lines[1])).toBe(1000);
    expect(variance(lines[2])).toBeNull();
  });
  it("groups by category with uncategorised last", () => {
    const g = byCategory(lines.filter((l) => l.kind === "cost"));
    expect(g.map((x) => x.category)).toEqual(["Site", ""]);
    expect(g[0].estimated).toBe(11000);
  });
  it("flags overspends and oversold tiers", () => {
    const w = budgetWarnings(lines, [tier({ name: "VIP", capacity: 10, sold: 12 })]);
    expect(w).toEqual(["VIP: 12 sold but capacity is 10.", "Fencing: $1,000 over its estimate."]);
  });
  it("exports a spreadsheet-friendly CSV", () => {
    const out = budgetCsv([line({ kind: "cost", label: 'Hire, "big" tent', estimated: 10 })]);
    expect(out.split("\r\n")[1]).toBe('Cost,,"Hire, ""big"" tent",10,,,');
    expect(out).toContain("Net result,,,-10,0,,");
  });
});

describe("ticket tiers", () => {
  const tiers = [
    tier({ name: "Adult", price: 45, capacity: 1000, sold: 400 }),
    tier({ name: "Child", price: 20, capacity: 500, sold: 100 }),
    tier({ name: "Comp", price: 0, sold: 30 }),
  ];
  it("works out revenue and what's left", () => {
    expect(tierRevenue(tiers[0])).toBe(18000);
    expect(tierRemaining(tiers[0])).toBe(600);
    expect(tierRemaining(tiers[2])).toBeNull();
  });
  it("totals capacity, sales and revenue", () => {
    expect(ticketTotals(tiers)).toEqual({ capacity: 1500, sold: 530, revenue: 20000, potential: 55000, pctSold: 33, uncapped: 1 });
  });
  it("exports tiers", () => {
    expect(ticketsCsv(tiers).split("\r\n")[1]).toBe("Adult,,45,1000,400,600,18000,");
  });
});
