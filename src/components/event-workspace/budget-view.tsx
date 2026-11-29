import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Download, ExternalLink, Loader2, Lock, Pencil, Plus, Ticket, Trash2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  amountInput, budgetCsv, budgetTotals, budgetWarnings, formatAmount, formatCount, isWebLink, parseAmount, parseCount,
  ticketTotals, ticketsCsv, tierRemaining, tierRevenue, variance, type BudgetKind, type BudgetLine, type TicketTier,
} from "@/lib/budget";
import { useFinanceData, useFinanceSaver, type FinanceSettings, type FinanceTable, type SaveState } from "@/hooks/use-finance";
import { cn } from "@/lib/utils";
import { useWorkspace } from "./context";

export function BudgetView({ access }: { access: "edit" | "read" }) {
  const w = useWorkspace();
  const canEdit = access === "edit" && w.canEdit;
  const { lines, tiers, settings } = useFinanceData(w.eventId, true);
  const saver = useFinanceSaver(w.eventId);
  const allLines = lines.data ?? [];
  const allTiers = tiers.data ?? [];
  const s = settings.data;
  const totals = budgetTotals(allLines);
  const tt = ticketTotals(allTiers);
  const warnings = budgetWarnings(allLines, allTiers);
  const loading = lines.isLoading || tiers.isLoading || settings.isLoading;

  const download = (name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${w.event.name} - ${name}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section aria-labelledby="budget-title" className="space-y-4">
      <div className="rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 id="budget-title" className="text-xl font-display font-semibold">Budget &amp; tickets</h2>
            <p className="text-sm text-muted-foreground mt-0.5">Budget lines and ticket tiers for this event, in Australian dollars.</p>
          </div>
          <FinanceSaveIndicator status={saver.status} />
        </div>
        <VisibilityLine settings={s} canChange={w.canManage && canEdit} onChange={(v) => saver.saveSettings({ restricted_to: v })} />

        {loading ? (
          <p className="mt-4 text-sm text-muted-foreground inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>
        ) : (
          <dl className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Tile label="Income" main={formatAmount(totals.income.actual)} sub={`of ${formatAmount(totals.income.estimated)} estimated`} />
            <Tile label="Costs" main={formatAmount(totals.cost.actual)} sub={`of ${formatAmount(totals.cost.estimated)} estimated`} />
            <Tile label="Net result" main={formatAmount(totals.net.actual)} sub={`${formatAmount(totals.net.estimated)} estimated`} tone={totals.net.estimated < 0 ? "bad" : undefined} />
            <Tile label="Tickets sold" main={formatCount(tt.sold)} sub={tt.capacity ? `of ${formatCount(tt.capacity)} (${tt.pctSold}%) · ${formatAmount(tt.revenue)}` : `${formatAmount(tt.revenue)} revenue`} />
          </dl>
        )}
        {!loading && (totals.cost.lines + totals.income.lines > 0) && (
          <p className="mt-2 text-xs text-muted-foreground">Actuals entered on {totals.income.actualsEntered + totals.cost.actualsEntered} of {totals.income.lines + totals.cost.lines} budget lines. Blank actuals count as nothing spent yet.</p>
        )}
        {warnings.length > 0 && (
          <ul className="mt-3 space-y-1">
            {warnings.map((m) => <li key={m} className="text-xs text-destructive flex items-start gap-1.5"><AlertTriangle className="size-3.5 mt-px shrink-0" aria-hidden /> {m}</li>)}
          </ul>
        )}
      </div>

      {s && <SourceLinks settings={s} canEdit={canEdit} onSave={saver.saveSettings} />}

      <div className="rounded-xl border bg-card">
        <div className="px-4 sm:px-5 py-3 border-b flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display font-semibold flex items-center gap-2 text-base"><Wallet className="size-4 text-muted-foreground" aria-hidden /> Budget</h3>
          <Button size="sm" variant="outline" disabled={!allLines.length} onClick={() => download("budget", budgetCsv(allLines))}><Download className="size-3.5" /> Download CSV</Button>
        </div>
        {(["income", "cost"] as const).map((kind) => (
          <BudgetTable key={kind} kind={kind} lines={allLines.filter((l) => l.kind === kind)} canEdit={canEdit} saver={saver} />
        ))}
      </div>

      <div className="rounded-xl border bg-card">
        <div className="px-4 sm:px-5 py-3 border-b flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display font-semibold flex items-center gap-2 text-base"><Ticket className="size-4 text-muted-foreground" aria-hidden /> Ticket tiers</h3>
          <Button size="sm" variant="outline" disabled={!allTiers.length} onClick={() => download("ticket tiers", ticketsCsv(allTiers))}><Download className="size-3.5" /> Download CSV</Button>
        </div>
        <TicketTable tiers={allTiers} canEdit={canEdit} saver={saver} totals={tt} />
      </div>

      <ConflictDialog saver={saver} />
    </section>
  );
}

type Saver = ReturnType<typeof useFinanceSaver>;

export function FinanceSaveIndicator({ status }: { status: SaveState }) {
  if (status.state === "saving") return <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5" role="status"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Saving…</span>;
  if (status.state === "error") return <span className="text-xs text-destructive inline-flex items-center gap-1.5" role="alert"><AlertTriangle className="size-3.5" aria-hidden /> Couldn't save{status.message && /deleted/.test(status.message) ? `: ${status.message}` : ". Your change is still on the page; try again."}</span>;
  if (status.state === "conflict") return <span className="text-xs inline-flex items-center gap-1.5 rounded bg-warning/20 px-2 py-0.5" role="alert"><AlertTriangle className="size-3.5" aria-hidden /> Someone else changed the same line — choose a version</span>;
  if (status.state === "saved" && status.at) return <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5" role="status"><CheckCircle2 className="size-3.5 text-success" aria-hidden /> Saved at {status.at.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}</span>;
  return null;
}

function VisibilityLine({ settings, canChange, onChange }: { settings?: FinanceSettings; canChange: boolean; onChange: (v: "staff" | "managers") => void }) {
  const v = settings?.restricted_to ?? "staff";
  const text = v === "managers" ? "Only people who manage this event and admins can see this page." : "OTG staff and people who manage this event can see this page. External stakeholders can't.";
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <Lock className="size-3.5" aria-hidden />
      <span className="flex-1 min-w-[12rem]">{text}</span>
      {canChange && (
        <Select value={v} onValueChange={(x) => onChange(x as "staff" | "managers")}>
          <SelectTrigger className="h-8 w-48 text-xs" aria-label="Who can see the budget"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="staff">OTG staff</SelectItem>
            <SelectItem value="managers">Event managers and admins</SelectItem>
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

function Tile({ label, main, sub, tone }: { label: string; main: string; sub: string; tone?: "bad" }) {
  return (
    <div className="rounded-lg border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("text-lg font-semibold tabular-nums", tone === "bad" && "text-destructive")}>{main || "$0"}</dd>
      <dd className="text-xs text-muted-foreground tabular-nums">{sub}</dd>
    </div>
  );
}

function SourceLinks({ settings, canEdit, onSave }: { settings: FinanceSettings; canEdit: boolean; onSave: (p: Partial<FinanceSettings>) => Promise<boolean> }) {
  const [editing, setEditing] = useState<null | "budget" | "ticketing">(null);
  const rows = [
    { key: "budget" as const, title: "Budget spreadsheet", url: settings.budget_source_url, label: settings.budget_source_label },
    { key: "ticketing" as const, title: "Ticketing spreadsheet", url: settings.ticketing_source_url, label: settings.ticketing_source_label },
  ];
  const current = rows.find((r) => r.key === editing);
  return (
    <div className="rounded-xl border bg-card">
      <h3 className="px-4 sm:px-5 py-3 border-b font-display font-semibold text-base">Source spreadsheets</h3>
      <ul className="divide-y">
        {rows.map((r) => (
          <li key={r.key} className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-medium">{r.title}</div>
              {r.url && isWebLink(r.url)
                ? <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-xs text-primary underline underline-offset-2 inline-flex items-center gap-1 break-all">{r.label || r.url} <ExternalLink className="size-3 shrink-0" aria-hidden /></a>
                : <div className="text-xs text-muted-foreground">No link yet{canEdit ? ". Add the link to the Smartsheet, Excel or Google Sheet this event's numbers come from." : "."}</div>}
            </div>
            {canEdit && <Button size="sm" variant="outline" onClick={() => setEditing(r.key)}><Pencil className="size-3.5" /> {r.url ? "Change" : "Add link"}</Button>}
          </li>
        ))}
      </ul>
      {current && <LinkDialog title={current.title} url={current.url} label={current.label} onClose={() => setEditing(null)}
        onSave={async (url, label) => {
          const ok = await onSave(current.key === "budget" ? { budget_source_url: url, budget_source_label: label } : { ticketing_source_url: url, ticketing_source_label: label });
          if (ok) setEditing(null); else toast.error("Couldn't save the link.");
        }} />}
    </div>
  );
}

function LinkDialog({ title, url, label, onClose, onSave }: { title: string; url: string | null; label: string | null; onClose: () => void; onSave: (url: string | null, label: string | null) => void }) {
  const [u, setU] = useState(url ?? "");
  const [l, setL] = useState(label ?? "");
  const bad = u.trim() !== "" && !isWebLink(u);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>The link stays with the event so anyone can check the figures against the original.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="src-url">Web address</Label>
            <Input id="src-url" value={u} onChange={(e) => setU(e.target.value)} placeholder="https://app.smartsheet.com/…" aria-invalid={bad} />
            {bad && <p className="text-xs text-destructive">Paste a full web address starting with https://</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="src-label">Name (optional)</Label>
            <Input id="src-label" value={l} onChange={(e) => setL(e.target.value)} placeholder="e.g. SN40 budget v3" />
          </div>
        </div>
        <DialogFooter>
          {url && <Button variant="ghost" onClick={() => onSave(null, null)}>Remove link</Button>}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={bad || !u.trim()} onClick={() => onSave(u.trim(), l.trim() || null)}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A table cell that saves when you leave it (or press Enter). Escape puts the saved value back. */
function Cell({ value, onCommit, parse, label, className, align = "left", disabled }: {
  value: string; onCommit: (text: string) => void; parse?: (t: string) => unknown; label: string; className?: string; align?: "left" | "right"; disabled?: boolean;
}) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) { setShown(value); setText(value); }
  const invalid = parse ? parse(text) === undefined : false;
  return (
    <Input value={text} disabled={disabled} aria-label={label} aria-invalid={invalid}
      className={cn("h-8 px-2 text-sm", align === "right" && "text-right tabular-nums", invalid && "border-destructive", className)}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") { setText(value); (e.target as HTMLInputElement).blur(); }
      }}
      onBlur={() => { if (text !== value && !invalid) onCommit(text); }} />
  );
}

const nextOrder = (rows: Array<{ sort_order: number }>) => rows.reduce((m, r) => Math.max(m, r.sort_order), 0) + 1;

function BudgetTable({ kind, lines, canEdit, saver }: { kind: BudgetKind; lines: BudgetLine[]; canEdit: boolean; saver: Saver }) {
  const [toDelete, setToDelete] = useState<BudgetLine | null>(null);
  const title = kind === "income" ? "Income" : "Costs";
  const est = lines.reduce((a, l) => a + (l.estimated ?? 0), 0);
  const act = lines.reduce((a, l) => a + (l.actual ?? 0), 0);
  const save = (l: BudgetLine, patch: Record<string, unknown>) => saver.update("budget_items" as FinanceTable, l, patch, l.label);
  const add = async () => { await saver.insert("budget_items", { kind, label: kind === "income" ? "New income" : "New cost", sort_order: nextOrder(lines) }); };
  const text = (t: string) => t.trim() || null;
  return (
    <div className="px-4 sm:px-5 py-3 border-b last:border-b-0">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h4 className="text-sm font-semibold">{title}</h4>
        {canEdit && <Button size="sm" variant="ghost" onClick={add}><Plus className="size-3.5" /> Add {kind === "income" ? "income" : "a cost"}</Button>}
      </div>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">No {kind === "income" ? "income" : "costs"} added yet.</p>
      ) : (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full min-w-[44rem] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground text-left">
                <th className="font-medium px-1 py-1 w-36">Category</th>
                <th className="font-medium px-1 py-1">Item</th>
                <th className="font-medium px-1 py-1 w-28 text-right">Estimate</th>
                <th className="font-medium px-1 py-1 w-28 text-right">Actual</th>
                <th className="font-medium px-1 py-1 w-24 text-right">Variance</th>
                <th className="font-medium px-1 py-1">Notes</th>
                {canEdit && <th className="w-8"><span className="sr-only">Delete</span></th>}
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const v = variance(l);
                const over = v !== null && (kind === "cost" ? v > 0 : v < 0);
                return (
                  <tr key={l.id} className="align-middle">
                    {canEdit ? (
                      <>
                        <td className="px-1 py-0.5"><Cell label={`Category for ${l.label}`} value={l.category ?? ""} onCommit={(t) => save(l, { category: text(t) })} /></td>
                        <td className="px-1 py-0.5"><Cell label="Item" value={l.label} onCommit={(t) => t.trim() && save(l, { label: t.trim() })} /></td>
                        <td className="px-1 py-0.5"><Cell label={`Estimate for ${l.label}`} align="right" value={amountInput(l.estimated)} parse={parseAmount} onCommit={(t) => save(l, { estimated: parseAmount(t) })} /></td>
                        <td className="px-1 py-0.5"><Cell label={`Actual for ${l.label}`} align="right" value={amountInput(l.actual)} parse={parseAmount} onCommit={(t) => save(l, { actual: parseAmount(t) })} /></td>
                      </>
                    ) : (
                      <>
                        <td className="px-1 py-1.5 text-muted-foreground">{l.category}</td>
                        <td className="px-1 py-1.5">{l.label}</td>
                        <td className="px-1 py-1.5 text-right tabular-nums">{formatAmount(l.estimated)}</td>
                        <td className="px-1 py-1.5 text-right tabular-nums">{formatAmount(l.actual)}</td>
                      </>
                    )}
                    <td className={cn("px-1 py-1.5 text-right tabular-nums", over && "text-destructive")}>{v === null ? "" : `${v > 0 ? "+" : ""}${formatAmount(v)}`}</td>
                    {canEdit ? (
                      <>
                        <td className="px-1 py-0.5"><Cell label={`Notes for ${l.label}`} value={l.notes ?? ""} onCommit={(t) => save(l, { notes: text(t) })} /></td>
                        <td className="px-1 py-0.5"><Button size="icon" variant="ghost" className="size-8" onClick={() => setToDelete(l)} aria-label={`Delete ${l.label}`}><Trash2 className="size-4" /></Button></td>
                      </>
                    ) : <td className="px-1 py-1.5 text-muted-foreground">{l.notes}</td>}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t font-medium">
                <td className="px-1 py-1.5" colSpan={2}>Total {title.toLowerCase()}</td>
                <td className="px-1 py-1.5 text-right tabular-nums">{formatAmount(Math.round(est * 100) / 100)}</td>
                <td className="px-1 py-1.5 text-right tabular-nums">{formatAmount(Math.round(act * 100) / 100)}</td>
                <td colSpan={canEdit ? 3 : 2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <ConfirmDelete what={toDelete?.label} onCancel={() => setToDelete(null)} onConfirm={async () => { if (toDelete) await saver.remove("budget_items", toDelete.id); setToDelete(null); }} />
    </div>
  );
}

function TicketTable({ tiers, canEdit, saver, totals }: { tiers: TicketTier[]; canEdit: boolean; saver: Saver; totals: ReturnType<typeof ticketTotals> }) {
  const [toDelete, setToDelete] = useState<TicketTier | null>(null);
  const save = (t: TicketTier, patch: Record<string, unknown>) => saver.update("event_tickets", t, patch, t.name);
  const add = async () => { await saver.insert("event_tickets", { name: "New tier", sort_order: nextOrder(tiers) }); };
  const text = (t: string) => t.trim() || null;
  return (
    <div className="px-4 sm:px-5 py-3">
      {canEdit && <div className="flex justify-end mb-2"><Button size="sm" variant="ghost" onClick={add}><Plus className="size-3.5" /> Add a tier</Button></div>}
      {tiers.length === 0 ? (
        <p className="text-sm text-muted-foreground">No ticket tiers added yet.</p>
      ) : (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full min-w-[48rem] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground text-left">
                <th className="font-medium px-1 py-1">Tier</th>
                <th className="font-medium px-1 py-1 w-32">Audience</th>
                <th className="font-medium px-1 py-1 w-24 text-right">Price</th>
                <th className="font-medium px-1 py-1 w-24 text-right">Capacity</th>
                <th className="font-medium px-1 py-1 w-24 text-right">Sold</th>
                <th className="font-medium px-1 py-1 w-24 text-right">Remaining</th>
                <th className="font-medium px-1 py-1 w-28 text-right">Revenue</th>
                <th className="font-medium px-1 py-1">Notes</th>
                {canEdit && <th className="w-8"><span className="sr-only">Delete</span></th>}
              </tr>
            </thead>
            <tbody>
              {tiers.map((t) => {
                const oversold = t.capacity !== null && (t.sold ?? 0) > t.capacity;
                return (
                  <tr key={t.id}>
                    {canEdit ? (
                      <>
                        <td className="px-1 py-0.5"><Cell label="Tier name" value={t.name} onCommit={(x) => x.trim() && save(t, { name: x.trim() })} /></td>
                        <td className="px-1 py-0.5"><Cell label={`Audience for ${t.name}`} value={t.audience ?? ""} onCommit={(x) => save(t, { audience: text(x) })} /></td>
                        <td className="px-1 py-0.5"><Cell label={`Price for ${t.name}`} align="right" value={amountInput(t.price)} parse={(x) => { const n = parseAmount(x); return n !== undefined && (n === null || n >= 0) ? n : undefined; }} onCommit={(x) => save(t, { price: parseAmount(x) })} /></td>
                        <td className="px-1 py-0.5"><Cell label={`Capacity for ${t.name}`} align="right" value={t.capacity === null ? "" : String(t.capacity)} parse={parseCount} onCommit={(x) => save(t, { capacity: parseCount(x) })} /></td>
                        <td className="px-1 py-0.5"><Cell label={`Sold for ${t.name}`} align="right" value={t.sold === null ? "" : String(t.sold)} parse={parseCount} onCommit={(x) => save(t, { sold: parseCount(x) })} className={oversold ? "text-destructive" : undefined} /></td>
                      </>
                    ) : (
                      <>
                        <td className="px-1 py-1.5">{t.name}</td>
                        <td className="px-1 py-1.5 text-muted-foreground">{t.audience}</td>
                        <td className="px-1 py-1.5 text-right tabular-nums">{formatAmount(t.price)}</td>
                        <td className="px-1 py-1.5 text-right tabular-nums">{formatCount(t.capacity)}</td>
                        <td className={cn("px-1 py-1.5 text-right tabular-nums", oversold && "text-destructive")}>{formatCount(t.sold)}</td>
                      </>
                    )}
                    <td className="px-1 py-1.5 text-right tabular-nums">{formatCount(tierRemaining(t))}</td>
                    <td className="px-1 py-1.5 text-right tabular-nums">{formatAmount(tierRevenue(t))}</td>
                    {canEdit ? (
                      <>
                        <td className="px-1 py-0.5"><Cell label={`Notes for ${t.name}`} value={t.notes ?? ""} onCommit={(x) => save(t, { notes: text(x) })} /></td>
                        <td className="px-1 py-0.5"><Button size="icon" variant="ghost" className="size-8" onClick={() => setToDelete(t)} aria-label={`Delete ${t.name}`}><Trash2 className="size-4" /></Button></td>
                      </>
                    ) : <td className="px-1 py-1.5 text-muted-foreground">{t.notes}</td>}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t font-medium">
                <td className="px-1 py-1.5" colSpan={3}>Total</td>
                <td className="px-1 py-1.5 text-right tabular-nums">{formatCount(totals.capacity)}</td>
                <td className="px-1 py-1.5 text-right tabular-nums">{formatCount(totals.sold)}</td>
                <td />
                <td className="px-1 py-1.5 text-right tabular-nums">{formatAmount(totals.revenue)}</td>
                <td colSpan={canEdit ? 2 : 1} />
              </tr>
            </tfoot>
          </table>
          {totals.potential > 0 && <p className="px-1 mt-2 text-xs text-muted-foreground">A sell-out would bring in {formatAmount(totals.potential)}{totals.uncapped ? ` (not counting ${totals.uncapped} tier${totals.uncapped === 1 ? "" : "s"} with no capacity set)` : ""}.</p>}
        </div>
      )}
      <ConfirmDelete what={toDelete?.name} onCancel={() => setToDelete(null)} onConfirm={async () => { if (toDelete) await saver.remove("event_tickets", toDelete.id); setToDelete(null); }} />
    </div>
  );
}

function ConfirmDelete({ what, onCancel, onConfirm }: { what?: string; onCancel: () => void; onConfirm: () => void }) {
  return (
    <AlertDialog open={!!what} onOpenChange={(o) => !o && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{what}”?</AlertDialogTitle>
          <AlertDialogDescription>This removes the line from the event. It can't be undone.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Delete</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const FIELD_LABELS: Record<string, string> = {
  label: "Item", category: "Category", estimated: "Estimate", actual: "Actual", notes: "Notes",
  name: "Tier", audience: "Audience", price: "Price", capacity: "Capacity", sold: "Sold",
};
const MONEY = new Set(["estimated", "actual", "price"]);
const show = (k: string, v: unknown) => (v === null || v === undefined || v === "" ? "(blank)" : MONEY.has(k) ? formatAmount(Number(v)) : String(v));

function ConflictDialog({ saver }: { saver: Saver }) {
  const c = saver.conflict;
  return (
    <AlertDialog open={!!c}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Someone else changed “{c?.label}”</AlertDialogTitle>
          <AlertDialogDescription>They saved this line while you were editing it. Choose which version to keep.</AlertDialogDescription>
        </AlertDialogHeader>
        {c && (
          <table className="w-full text-sm">
            <thead><tr className="text-xs text-muted-foreground text-left"><th className="font-medium py-1" /><th className="font-medium py-1">Theirs</th><th className="font-medium py-1">Yours</th></tr></thead>
            <tbody>
              {Object.entries(c.mine).map(([k, v]) => (
                <tr key={k}><td className="py-1 pr-2 text-muted-foreground">{FIELD_LABELS[k] ?? k}</td><td className="py-1 pr-2">{show(k, c.theirs[k])}</td><td className="py-1">{show(k, v)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel onClick={saver.takeTheirs}>Use theirs</AlertDialogCancel>
          <AlertDialogAction onClick={() => void saver.keepMine()}>Keep mine</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
