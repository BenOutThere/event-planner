// R24: one event, many apps. The Event Planner event ID is the shared event ID.

export const ASSET_MANAGER_URL = String(import.meta.env?.VITE_ASSET_MANAGER_URL || "https://assetmanager.outthereadmin.com.au").replace(/\/+$/, "");

export type AppKind = "tasks" | "ticketing" | "assets" | "files" | "otg" | "other";

const RULES: Array<[AppKind, string, RegExp]> = [
  ["tasks", "Task board", /(^|\.)asana\.com$|(^|\.)trello\.com$|(^|\.)monday\.com$|(^|\.)planner\.cloud\.microsoft$|tasks\.office\.com$/],
  ["ticketing", "Ticketing", /oztix|ticketek|moshtix|humanitix|eventbrite|ticketmaster|ticketebo/],
  ["assets", "Asset Manager", /^assetmanager\.outthereadmin\.com\.au$/],
  ["files", "Files", /sharepoint|onedrive|^1drv\.ms$|dropbox|drive\.google|smartsheet/],
  ["otg", "OTG app", /outthereadmin\.com\.au$/],
];

/** What kind of workspace a link points to, from its address. */
export function appForUrl(url: string): { kind: AppKind; label: string } {
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return { kind: "other", label: "Link" }; }
  for (const [kind, label, re] of RULES) if (re.test(host)) return { kind, label };
  return { kind: "other", label: "Link" };
}

export type AssetJob = { id: string; name: string; venue: string | null; start_date: string | null; end_date: string | null; status: string; linked_event_id: string | null };

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2));

/** Asset Manager jobs most likely to be this event: shared name words, then nearest dates. */
export function suggestAssetJobs(jobs: AssetJob[], event: { name: string; proposed_date: string | null }, eventId: string): AssetJob[] {
  const ew = words(event.name);
  const day = (d: string | null) => (d ? Date.parse(d + "T00:00:00Z") / 864e5 : null);
  const ed = day(event.proposed_date);
  const score = (j: AssetJob) => {
    const shared = [...words(j.name)].filter((w) => ew.has(w)).length;
    const jd = day(j.start_date);
    const gap = ed !== null && jd !== null ? Math.abs(ed - jd) : 9999;
    return shared * 1000 - Math.min(gap, 999);
  };
  return jobs.filter((j) => !j.linked_event_id || j.linked_event_id === eventId).sort((a, b) => score(b) - score(a));
}

export type EquipmentRow = { asset_event_id: string; asset_event_name: string; item_id: string | null; item_name: string | null; inventory_code: string | null; category: string | null; quantity: number | null; status: string | null };

export const ITEM_STATUS: Record<string, string> = { reserved: "Reserved", picked: "Picked", deployed: "On site", returned: "Returned", missing: "Missing", damaged: "Damaged" };

/** Equipment counts by booking status, e.g. { reserved: 12, deployed: 40 }. */
export function equipmentSummary(rows: EquipmentRow[]): { lines: number; units: number; byStatus: Record<string, number> } {
  const items = rows.filter((r) => r.item_id);
  const byStatus: Record<string, number> = {};
  for (const r of items) byStatus[r.status ?? "reserved"] = (byStatus[r.status ?? "reserved"] ?? 0) + (r.quantity ?? 0);
  return { lines: items.length, units: items.reduce((a, r) => a + (r.quantity ?? 0), 0), byStatus };
}
