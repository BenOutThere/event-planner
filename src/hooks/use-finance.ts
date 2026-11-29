// R22: loads an event's budget lines, ticket tiers and source links, and saves
// changes one line at a time. Each save only goes through if nobody else has
// changed that line since it was loaded; otherwise the person chooses whose
// version to keep (the same "Use theirs / Keep mine" choice as event fields).

import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { BudgetLine, TicketTier } from "@/lib/budget";

export type FinanceAccess = "edit" | "read" | "none";
export type FinanceSettings = {
  event_id: string;
  restricted_to: "staff" | "managers";
  budget_source_url: string | null;
  budget_source_label: string | null;
  ticketing_source_url: string | null;
  ticketing_source_label: string | null;
  updated_at?: string;
};

export type FinanceTable = "budget_items" | "event_tickets";
type Row = { id: string; updated_at: string } & Record<string, unknown>;

export type Conflict = { table: FinanceTable; label: string; mine: Record<string, unknown>; theirs: Row };
export type SaveState = { state: "idle" | "saving" | "saved" | "error" | "conflict"; at?: Date; message?: string };

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
export const toLine = (r: any): BudgetLine => ({ ...r, kind: r.kind === "income" ? "income" : "cost", estimated: num(r.estimated), actual: num(r.actual) });
export const toTier = (r: any): TicketTier => ({ ...r, price: num(r.price), capacity: num(r.capacity), sold: num(r.sold) });

export function useFinanceAccess(eventId: string, enabled = true) {
  return useQuery({
    queryKey: ["finance-access", eventId],
    enabled,
    queryFn: async (): Promise<FinanceAccess> => {
      const { data, error } = await supabase.rpc("my_finance_access", { _event_id: eventId });
      if (error) return "none";
      return data === "edit" || data === "read" ? data : "none";
    },
  });
}

export function useFinanceData(eventId: string, enabled: boolean) {
  const lines = useQuery({
    queryKey: ["budget-lines", eventId], enabled,
    queryFn: async () => ((await supabase.from("budget_items").select("*").eq("event_id", eventId).order("sort_order").order("created_at")).data ?? []).map(toLine),
  });
  const tiers = useQuery({
    queryKey: ["ticket-tiers", eventId], enabled,
    queryFn: async () => ((await supabase.from("event_tickets").select("*").eq("event_id", eventId).order("sort_order").order("created_at")).data ?? []).map(toTier),
  });
  const settings = useQuery({
    queryKey: ["finance-settings", eventId], enabled,
    queryFn: async (): Promise<FinanceSettings> => {
      const { data } = await supabase.from("event_finance").select("*").eq("event_id", eventId).maybeSingle();
      return (data as FinanceSettings | null) ?? { event_id: eventId, restricted_to: "staff", budget_source_url: null, budget_source_label: null, ticketing_source_url: null, ticketing_source_label: null };
    },
  });
  return { lines, tiers, settings };
}

const KEY: Record<FinanceTable, string> = { budget_items: "budget-lines", event_tickets: "ticket-tiers" };
const PARSE: Record<FinanceTable, (r: any) => any> = { budget_items: toLine, event_tickets: toTier };

export function useFinanceSaver(eventId: string) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<SaveState>({ state: "idle" });
  const [conflict, setConflict] = useState<Conflict | null>(null);

  const putInCache = useCallback((table: FinanceTable, row: any) => {
    qc.setQueryData<any[]>([KEY[table], eventId], (old) => (old ?? []).map((r) => (r.id === row.id ? PARSE[table](row) : r)));
  }, [qc, eventId]);

  /** Saves a change to one line, guarded by the version the person was looking at. */
  const update = useCallback(async (table: FinanceTable, row: Row, patch: Record<string, unknown>, label: string): Promise<boolean> => {
    setStatus({ state: "saving" });
    const { data, error } = await supabase.from(table).update(patch as never).eq("id", row.id).eq("updated_at", row.updated_at).select().maybeSingle();
    if (error) { setStatus({ state: "error", message: error.message }); return false; }
    if (data) { putInCache(table, data); setStatus({ state: "saved", at: new Date() }); return true; }
    // Nothing matched: someone else saved this line first, or deleted it.
    const { data: current } = await supabase.from(table).select("*").eq("id", row.id).maybeSingle();
    if (!current) {
      setStatus({ state: "error", message: "Someone else deleted this line." });
      qc.invalidateQueries({ queryKey: [KEY[table], eventId] });
      return false;
    }
    setConflict({ table, label, mine: patch, theirs: current as Row });
    setStatus({ state: "conflict" });
    return false;
  }, [qc, eventId, putInCache]);

  const takeTheirs = useCallback(() => {
    if (!conflict) return;
    putInCache(conflict.table, conflict.theirs);
    setConflict(null);
    setStatus({ state: "saved", at: new Date() });
  }, [conflict, putInCache]);

  const keepMine = useCallback(async () => {
    if (!conflict) return;
    const c = conflict;
    setConflict(null);
    putInCache(c.table, c.theirs);
    await update(c.table, c.theirs, c.mine, c.label);
  }, [conflict, putInCache, update]);

  const insert = useCallback(async (table: FinanceTable, values: Record<string, unknown>) => {
    setStatus({ state: "saving" });
    const { data, error } = await supabase.from(table).insert({ event_id: eventId, ...values } as never).select().single();
    if (error || !data) { setStatus({ state: "error", message: error?.message }); return null; }
    qc.setQueryData<any[]>([KEY[table], eventId], (old) => [...(old ?? []), PARSE[table](data)]);
    setStatus({ state: "saved", at: new Date() });
    return data;
  }, [qc, eventId]);

  const remove = useCallback(async (table: FinanceTable, id: string) => {
    setStatus({ state: "saving" });
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) { setStatus({ state: "error", message: error.message }); return false; }
    qc.setQueryData<any[]>([KEY[table], eventId], (old) => (old ?? []).filter((r) => r.id !== id));
    setStatus({ state: "saved", at: new Date() });
    return true;
  }, [qc, eventId]);

  const saveSettings = useCallback(async (patch: Partial<FinanceSettings>) => {
    setStatus({ state: "saving" });
    const { data, error } = await supabase.from("event_finance").upsert({ event_id: eventId, ...patch } as never, { onConflict: "event_id" }).select().single();
    if (error || !data) { setStatus({ state: "error", message: error?.message }); return false; }
    qc.setQueryData(["finance-settings", eventId], data);
    qc.invalidateQueries({ queryKey: ["finance-access", eventId] });
    setStatus({ state: "saved", at: new Date() });
    return true;
  }, [qc, eventId]);

  return { status, conflict, update, insert, remove, saveSettings, takeTheirs, keepMine };
}
