import { describe, expect, it } from "vitest";
import { briefFileName, briefItem, buildBrief } from "./brief";
import type { StructArea, StructField } from "./event-structure";

const f = (p: Partial<StructField>): StructField => ({ id: p.key ?? "k", key: "k", label: "Field", kind: "text", ref: { section_id: "s", extra_section_id: null, field_key: p.key ?? "k" }, refKey: `s::${p.key ?? "k"}`, scope: "template", ...p } as StructField);

describe("event brief", () => {
  it("formats each kind of field and skips empty ones", () => {
    expect(briefItem(f({ kind: "text" }), { value_text: "  Hello " })).toEqual({ kind: "text", label: "Field", text: "Hello" });
    expect(briefItem(f({ kind: "date" }), { value_text: "2027-02-24" })).toEqual({ kind: "text", label: "Field", text: "24 Feb 2027" });
    expect(briefItem(f({ kind: "text" }), { value_text: "" })).toBeNull();
    expect(briefItem(f({ kind: "text", allow_na: true }), { value_text: "x", not_applicable: true })).toBeNull();
    expect(briefItem(f({ kind: "kv" }), { value_kv: [{ key: "Gate", value: "7am" }, { key: "Empty", value: "" }] })).toEqual({ kind: "pairs", label: "Field", pairs: [{ key: "Gate", value: "7am" }] });
  });
  it("drops template-only table rows and empty columns", () => {
    const def = f({ kind: "table", default_table: { columns: ["Role", "Name", "Email"], rows: [["Event Manager", "", ""], ["Medical", "", ""]] } });
    const v = { value_table: { columns: ["Role", "Name", "Email"], rows: [["Event Manager", "Grace", ""], ["Medical", "", ""]] } };
    expect(briefItem(def, v)).toEqual({ kind: "table", label: "Field", columns: ["Role", "Name"], rows: [["Event Manager", "Grace"]] });
  });
  it("leaves out superseded documents", () => {
    expect(briefItem(f({ kind: "links" }), { value_links: [{ label: "Old", url: "https://a.test/1", status: "superseded" }, { label: "Plan", url: "https://a.test/2" }] }))
      .toEqual({ kind: "links", label: "Field", links: [{ label: "Plan", url: "https://a.test/2" }] });
    expect(briefItem(f({ kind: "files" }), { value_links: [{ path: "e/a/site-map.pdf" }] })).toEqual({ kind: "files", label: "Field", files: ["site-map.pdf"] });
  });
  it("builds areas with only the chosen ones and without files when asked", () => {
    const text = f({ key: "t", label: "Overview" });
    const files = f({ key: "fl", label: "Maps", kind: "files" });
    const areas: StructArea[] = [
      { id: "a1", key: "a1", title: "Overview", navGroup: null, hasSubsections: false, sections: [{ id: "a1", title: "Overview", scope: "template", fields: [text, files] }] },
      { id: "a2", key: "a2", title: "Medical", navGroup: null, hasSubsections: false, sections: [{ id: "a2", title: "Medical", scope: "template", fields: [f({ key: "m", label: "Provider" })] }] },
    ];
    const values: Record<string, any> = { t: { value_text: "Big show" }, fl: { value_links: [{ path: "x/map.pdf" }] }, m: { value_text: "St John" } };
    const b = buildBrief({ title: "SN40", facts: [{ label: "Dates", value: "1–4 Jan" }, { label: "Venue", value: null }], areas, getValue: (x) => values[x.key], only: new Set(["a1"]), withoutFiles: true, now: new Date("2026-11-29T00:00:00Z") });
    expect(b.facts).toEqual([{ label: "Dates", value: "1–4 Jan" }]);
    expect(b.areas).toEqual([{ id: "a1", title: "Overview", sections: [{ title: null, items: [{ kind: "text", label: "Overview", text: "Big show" }] }] }]);
  });
  it("makes a safe file name", () => {
    expect(briefFileName('SN40: "Final"', "docx")).toBe("SN40 Final - event brief.docx");
  });
});

import { briefHtml } from "./brief";
describe("brief HTML", () => {
  it("escapes text and refuses unsafe links", () => {
    const html = briefHtml({ title: "<SN40>", facts: [], generatedAt: "2026-11-29T00:00:00Z", areas: [{ id: "a", title: "A & B", sections: [{ title: null, items: [
      { kind: "text", label: "Note", text: "<script>x</script>" },
      { kind: "links", label: "L", links: [{ label: "bad", url: "javascript:alert(1)" }, { label: "ok", url: "https://a.test/?q=\"x\"" }] },
    ] }] }] });
    expect(html).toContain("&lt;SN40&gt;");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="https://a.test/?q=&quot;x&quot;"');
    expect(html).toContain("A &amp; B");
  });
});
