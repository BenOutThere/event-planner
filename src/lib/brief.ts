// R25: an event brief: the event's saved information, area by area, in a form
// that prints, exports to Word, and backs the read-only share link.
// Only fields that hold information are included; superseded documents are left out.

import { asTable, hasInformation, isEventCell } from "@/lib/coverage";
import { formatAuDate } from "@/lib/dates";
import type { StructArea, StructField } from "@/lib/event-structure";

export type BriefItem =
  | { kind: "text"; label: string; text: string }
  | { kind: "pairs"; label: string; pairs: Array<{ key: string; value: string }> }
  | { kind: "table"; label: string; columns: string[]; rows: string[][] }
  | { kind: "links"; label: string; links: Array<{ label: string; url: string }> }
  | { kind: "files"; label: string; files: string[] };

export type BriefSection = { title: string | null; items: BriefItem[] };
export type BriefArea = { id: string; title: string; sections: BriefSection[] };
export type Brief = { title: string; facts: Array<{ label: string; value: string }>; areas: BriefArea[]; generatedAt: string };

const clean = (v: unknown) => String(v ?? "").trim();

/** One field's information for the brief, or null when it holds none. */
export function briefItem(field: StructField, value: any): BriefItem | null {
  if (!value || value.not_applicable || !hasInformation(field, value)) return null;
  const label = field.label;
  switch (field.kind) {
    case "date":
      return { kind: "text", label, text: formatAuDate(value.value_text, clean(value.value_text)) };
    case "text":
    case "phone":
    case "email":
      return { kind: "text", label, text: clean(value.value_text) };
    case "kv": {
      const pairs = (value.value_kv as any[]).map((r) => ({ key: clean(r?.key), value: clean(r?.value) })).filter((r) => r.value);
      return pairs.length ? { kind: "pairs", label, pairs } : null;
    }
    case "table": {
      const t = asTable(value.value_table);
      if (!t) return null;
      // Template scaffolding (labels the template pre-fills) isn't event information on its own.
      const scaffold = new Map<string, Set<string>>();
      const d = asTable(field.default_table);
      if (d) d.columns.forEach((c, ci) => scaffold.set(clean(c).toLowerCase(), new Set(d.rows.map((r) => clean(r[ci]).toLowerCase()).filter(Boolean))));
      const rows = t.rows.filter((r) => r.some((cell, ci) => isEventCell(cell, t.columns[ci] ?? "", scaffold))).map((r) => t.columns.map((_, ci) => clean(r[ci])));
      const keep = t.columns.map((_, ci) => rows.some((r) => r[ci]));
      const columns = t.columns.filter((_, ci) => keep[ci]);
      return rows.length ? { kind: "table", label, columns, rows: rows.map((r) => r.filter((_, ci) => keep[ci])) } : null;
    }
    case "links": {
      const links = (value.value_links as any[]).filter((l) => l?.status !== "superseded" && clean(l?.url)).map((l) => ({ label: clean(l.label) || clean(l.url), url: clean(l.url) }));
      return links.length ? { kind: "links", label, links } : null;
    }
    case "files": {
      const files = (value.value_links as any[]).filter((f) => f?.status !== "superseded" && (clean(f?.path) || clean(f?.url))).map((f) => clean(f.label) || clean(f.path).split("/").pop() || "File");
      return files.length ? { kind: "files", label, files } : null;
    }
    default:
      return null;
  }
}

export function buildBrief(opts: {
  title: string;
  facts?: Array<{ label: string; value: string | null | undefined }>;
  areas: StructArea[];
  getValue: (f: StructField) => any;
  /** Only these areas (by id); all when left out. */
  only?: Set<string> | null;
  /** Leave files out (the share link can't open them). */
  withoutFiles?: boolean;
  now?: Date;
}): Brief {
  const areas: BriefArea[] = [];
  for (const a of opts.areas) {
    if (opts.only && !opts.only.has(a.id)) continue;
    const sections: BriefSection[] = [];
    for (const s of a.sections) {
      const items = s.fields
        .filter((f) => !(opts.withoutFiles && f.kind === "files"))
        .map((f) => briefItem(f, opts.getValue(f)))
        .filter((x): x is BriefItem => !!x);
      if (items.length) sections.push({ title: a.hasSubsections && s.title !== a.title ? s.title : null, items });
    }
    if (sections.length) areas.push({ id: a.id, title: a.title, sections });
  }
  return {
    title: opts.title,
    facts: (opts.facts ?? []).filter((f): f is { label: string; value: string } => !!clean(f.value)),
    areas,
    generatedAt: (opts.now ?? new Date()).toISOString(),
  };
}

/** A safe file name, e.g. "SUMMERNATS 40 - event brief.docx". */
export function briefFileName(title: string, ext: string): string {
  const base = title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "Event";
  return `${base} - event brief.${ext}`;
}

export const SHARE_DAYS = [7, 30, 90] as const;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : null);

/** Styles for the brief (printing and the share page). Scoped to .ep-brief. */
export const BRIEF_CSS = `
.ep-brief{font-family:Arial,Helvetica,sans-serif;color:#0f172a;line-height:1.45;font-size:14px;max-width:820px;margin:0 auto}
.ep-brief h1{font-size:26px;margin:0 0 2px}
.ep-brief .ep-meta{color:#64748b;font-size:12px;margin:0 0 14px}
.ep-brief .ep-facts{margin:0 0 8px;padding:0;list-style:none}
.ep-brief .ep-facts li{margin:2px 0}
.ep-brief h2{font-size:19px;margin:26px 0 8px;padding-bottom:4px;border-bottom:2px solid #0f1a33;break-after:avoid}
.ep-brief h3{font-size:15px;margin:16px 0 4px;break-after:avoid}
.ep-brief .ep-label{font-weight:bold;font-size:13px;color:#334155;margin:12px 0 3px;break-after:avoid}
.ep-brief p{margin:0 0 4px;white-space:pre-wrap}
.ep-brief table{border-collapse:collapse;width:100%;margin:2px 0 6px;font-size:13px}
.ep-brief th,.ep-brief td{border:1px solid #d9d5cc;padding:4px 7px;text-align:left;vertical-align:top}
.ep-brief th{background:#f1efea}
.ep-brief tbody th{width:35%}
.ep-brief tr{break-inside:avoid}
.ep-brief ul.ep-list{margin:2px 0 6px;padding-left:20px}
.ep-brief a{color:#1d4ed8}
.ep-brief .ep-foot{color:#64748b;font-size:11px;margin-top:28px}
@media print{.ep-brief{max-width:none}.ep-brief a{color:#0f172a}}
`;

function itemHtml(i: BriefItem): string {
  const head = `<div class="ep-label">${esc(i.label)}</div>`;
  switch (i.kind) {
    case "text": return head + `<p>${esc(i.text)}</p>`;
    case "pairs": return head + `<table><tbody>${i.pairs.map((p) => `<tr><th scope="row">${esc(p.key || "—")}</th><td>${esc(p.value)}</td></tr>`).join("")}</tbody></table>`;
    case "table": return head + `<table><thead><tr>${i.columns.map((c) => `<th scope="col">${esc(c)}</th>`).join("")}</tr></thead><tbody>${i.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    case "links": return head + `<ul class="ep-list">${i.links.map((l) => { const u = safeUrl(l.url); return `<li>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>` : esc(l.label)}</li>`; }).join("")}</ul>`;
    case "files": return head + `<ul class="ep-list">${i.files.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>`;
  }
}

/** The brief as HTML (all text escaped). */
export function briefHtml(b: Brief, footer = "Generated from the OTG Event Planner. Check the Event Planner for the latest information."): string {
  const made = new Date(b.generatedAt).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  const body = b.areas.map((a) => `<section><h2>${esc(a.title)}</h2>${a.sections.map((s) => `${s.title ? `<h3>${esc(s.title)}</h3>` : ""}${s.items.map(itemHtml).join("")}`).join("")}</section>`).join("");
  return `<article class="ep-brief"><h1>${esc(b.title)}</h1><p class="ep-meta">Event brief · Out There Group · ${esc(made)}</p>`
    + (b.facts.length ? `<ul class="ep-facts">${b.facts.map((f) => `<li><strong>${esc(f.label)}:</strong> ${esc(f.value)}</li>`).join("")}</ul>` : "")
    + (body || `<p><em>No information has been entered yet.</em></p>`)
    + `<p class="ep-foot">${esc(footer)}</p></article>`;
}

/** A full printable page for the brief (used for Save as PDF). */
export function briefPrintPage(b: Brief): string {
  return `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><title>${esc(briefFileName(b.title, "pdf").replace(/\.pdf$/, ""))}</title><style>@page{size:A4;margin:16mm}body{margin:0;padding:24px}@media print{body{padding:0}}${BRIEF_CSS}</style></head><body>${briefHtml(b)}</body></html>`;
}
