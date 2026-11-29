import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Download, FileText, Link2, Loader2, Lock, Printer } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { briefFileName, briefPrintPage, buildBrief, SHARE_DAYS, type Brief } from "@/lib/brief";
import { formatAuRange } from "@/lib/dates";
import { STAGE_INFO } from "@/lib/event-status";
import { formatAuTimestamp, RESTRICTION_INFO } from "@/lib/currency";
import { useWorkspace, type WorkspaceCtx } from "./context";

/** The brief for this event, as the signed-in person can read it. */
export function eventBrief(w: WorkspaceCtx, only: Set<string>): Brief {
  const e = w.event;
  return buildBrief({
    title: e.name,
    facts: [
      { label: "Dates", value: e.proposed_date || e.end_date ? formatAuRange(e.proposed_date, e.end_date) : null },
      { label: "Location", value: e.location },
      { label: "Status", value: STAGE_INFO[e.stage]?.label },
      { label: "Event lead", value: e.lead_user_id ? w.profiles.get(e.lead_user_id) : null },
    ],
    areas: w.areas,
    getValue: w.getValue,
    only,
  });
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Opens the brief in a new tab and starts printing (choose "Save as PDF"). */
export function printBrief(brief: Brief) {
  const win = window.open("", "_blank");
  if (!win) { toast.error("Your browser blocked the new tab. Allow pop-ups for this site and try again."); return; }
  win.document.open();
  win.document.write(briefPrintPage(brief));
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
}

export function BriefDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const w = useWorkspace();
  const restriction = (id: string) => w.areaPerms?.get(id)?.restricted_to ?? null;
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(w.areas.filter((a) => !restriction(a.id)).map((a) => a.id)));
  const [busy, setBusy] = useState(false);
  const canShare = w.canManage && !w.archived;
  const toggle = (id: string, on: boolean) => setChosen((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const restrictedChosen = w.areas.some((a) => chosen.has(a.id) && restriction(a.id));

  const downloadWord = async () => {
    setBusy(true);
    try {
      const { briefDocxBlob } = await import("@/lib/brief-docx");
      saveBlob(await briefDocxBlob(eventBrief(w, chosen)), briefFileName(w.event.name, "docx"));
    } catch (e) {
      console.error("[brief] Word export failed", e);
      toast.error("Couldn't make the Word document.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Event brief</DialogTitle>
          <DialogDescription>The event's saved information, area by area. Empty fields are left out.</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="download">
          <TabsList>
            <TabsTrigger value="download"><Download className="size-3.5" /> Download</TabsTrigger>
            {canShare && <TabsTrigger value="share"><Link2 className="size-3.5" /> Share a read-only link</TabsTrigger>}
          </TabsList>

          <TabsContent value="download" className="space-y-4 pt-2">
            <AreaPicker chosen={chosen} toggle={toggle} setAll={(on) => setChosen(new Set(on ? w.areas.map((a) => a.id) : []))} restriction={restriction} />
            {restrictedChosen && (
              <p className="text-xs rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1.5 flex items-start gap-1.5"><Lock className="size-3.5 mt-px shrink-0" aria-hidden />
                You've included staff-only or managers-only areas. Only send this file to people allowed to see them.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={downloadWord} disabled={busy || chosen.size === 0}>{busy ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />} Download Word</Button>
              <Button variant="outline" onClick={() => printBrief(eventBrief(w, chosen))} disabled={chosen.size === 0}><Printer className="size-4" /> Save as PDF</Button>
            </div>
            <p className="text-xs text-muted-foreground">Save as PDF opens the brief in a new tab with your browser's print window: choose “Save as PDF” as the printer. File uploads are listed by name.</p>
          </TabsContent>

          {canShare && (
            <TabsContent value="share" className="pt-2">
              <SharePanel />
            </TabsContent>
          )}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function AreaPicker({ chosen, toggle, setAll, restriction, only }: {
  chosen: Set<string>; toggle: (id: string, on: boolean) => void; setAll: (on: boolean) => void; restriction: (id: string) => string | null; only?: (id: string) => boolean;
}) {
  const w = useWorkspace();
  const list = w.areas.filter((a) => !only || only(a.id));
  return (
    <fieldset className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <legend className="text-sm font-medium">Areas to include</legend>
        <div className="flex gap-1">
          <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setAll(true)}>All</Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setAll(false)}>None</Button>
        </div>
      </div>
      <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1.5 max-h-60 overflow-y-auto rounded-md border p-2.5">
        {list.map((a) => {
          const r = restriction(a.id);
          return (
            <label key={a.id} className="flex items-center gap-2 text-sm">
              <Checkbox checked={chosen.has(a.id)} onCheckedChange={(c) => toggle(a.id, !!c)} />
              <span className="flex-1 min-w-0 truncate">{a.title}</span>
              {r && <span className="text-[11px] text-muted-foreground inline-flex items-center gap-0.5 shrink-0"><Lock className="size-3" aria-hidden /> {RESTRICTION_INFO[r]?.short ?? r}</span>}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

type ShareRow = { id: string; label: string; area_ids: string[] | null; expires_at: string; created_by_name: string | null; created_at: string; revoked_at: string | null; last_viewed_at: string | null; view_count: number };

function SharePanel() {
  const w = useWorkspace();
  const qc = useQueryClient();
  const restriction = (id: string) => w.areaPerms?.get(id)?.restricted_to ?? null;
  const open = (id: string) => !restriction(id) && w.areas.find((a) => a.id === id)?.id === id;
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(w.areas.filter((a) => !restriction(a.id)).map((a) => a.id)));
  const [label, setLabel] = useState("");
  const [days, setDays] = useState("30");
  const [made, setMade] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const links = useQuery({
    queryKey: ["share-links", w.eventId],
    queryFn: async () => ((await supabase.from("event_share_links").select("*").eq("event_id", w.eventId).order("created_at", { ascending: false })).data ?? []) as ShareRow[],
  });
  const openAreas = useMemo(() => w.areas.filter((a) => open(a.id)), [w.areas]); // eslint-disable-line react-hooks/exhaustive-deps
  const allOpen = openAreas.every((a) => chosen.has(a.id));
  const titleOf = (id: string) => w.areas.find((a) => a.id === id)?.title;

  const create = async () => {
    setBusy(true);
    const ids = allOpen ? null : openAreas.filter((a) => chosen.has(a.id)).map((a) => a.id);
    const { data, error } = await supabase.rpc("create_share_link", { _event_id: w.eventId, _label: label.trim() || "Shared link", _days: Number(days), _area_ids: ids ?? undefined });
    setBusy(false);
    const row = Array.isArray(data) ? data[0] : null;
    if (error || !row) return toast.error("Couldn't make the link.");
    const url = `${window.location.origin}/share/${row.token}`;
    setMade(url);
    setLabel("");
    void navigator.clipboard?.writeText(url).then(() => toast.success("Link copied"), () => undefined);
    qc.invalidateQueries({ queryKey: ["share-links", w.eventId] });
  };
  const revoke = async (id: string) => {
    const { data, error } = await supabase.rpc("revoke_share_link", { _id: id });
    if (error || !data) return toast.error("Couldn't turn the link off.");
    qc.invalidateQueries({ queryKey: ["share-links", w.eventId] });
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Anyone with the link can read the brief without signing in, until it expires or you turn it off. Staff-only and managers-only areas, files, budgets and history are never shown.</p>
      <AreaPicker chosen={chosen} toggle={(id, on) => setChosen((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; })}
        setAll={(on) => setChosen(new Set(on ? openAreas.map((a) => a.id) : []))} restriction={restriction} only={open} />
      <div className="grid sm:grid-cols-[1fr_10rem] gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="share-label">Who it's for</Label>
          <Input id="share-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Traffic management contractor" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="share-days">Expires after</Label>
          <Select value={days} onValueChange={setDays}>
            <SelectTrigger id="share-days"><SelectValue /></SelectTrigger>
            <SelectContent>{SHARE_DAYS.map((d) => <SelectItem key={d} value={String(d)}>{d} days</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      <Button onClick={create} disabled={busy || ![...chosen].some(open)}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />} Make link</Button>
      {made && (
        <div className="rounded-md border border-success/40 bg-success/10 p-2.5 space-y-1.5">
          <p className="text-sm font-medium">Link ready. Copy it now: it can't be shown again.</p>
          <div className="flex gap-2">
            <Input readOnly value={made} aria-label="Share link" onFocus={(e) => e.target.select()} className="text-xs" />
            <Button variant="outline" size="sm" onClick={() => navigator.clipboard?.writeText(made).then(() => toast.success("Link copied"))}><Copy className="size-3.5" /> Copy</Button>
          </div>
        </div>
      )}

      <div>
        <h3 className="text-sm font-medium mb-1.5">Links for this event</h3>
        {links.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !links.data?.length ? <p className="text-sm text-muted-foreground">No links yet.</p> : (
          <ul className="divide-y rounded-md border">
            {links.data.map((l) => {
              const expired = new Date(l.expires_at).getTime() < Date.now();
              const state = l.revoked_at ? "Turned off" : expired ? "Expired" : `Expires ${formatAuTimestamp(l.expires_at)}`;
              return (
                <li key={l.id} className="px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{l.label}</div>
                    <div className="text-xs text-muted-foreground">
                      {state} · {l.area_ids?.length ? l.area_ids.map(titleOf).filter(Boolean).join(", ") : "All open areas"} · opened {l.view_count} time{l.view_count === 1 ? "" : "s"}{l.last_viewed_at ? `, last ${formatAuTimestamp(l.last_viewed_at)}` : ""}{l.created_by_name ? ` · made by ${l.created_by_name}` : ""}
                    </div>
                  </div>
                  {!l.revoked_at && !expired && <Button size="sm" variant="outline" onClick={() => revoke(l.id)}>Turn off</Button>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
