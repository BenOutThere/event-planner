import { describe, expect, it } from "vitest";
import { Packer } from "docx";
import { briefDocument } from "./brief-docx";

describe("brief as Word", () => {
  it("produces a .docx with every kind of item", async () => {
    const doc = briefDocument({
      title: "SN40", generatedAt: "2026-11-29T00:00:00Z", facts: [{ label: "Dates", value: "1–4 Jan 2027" }],
      areas: [{ id: "a", title: "Overview", sections: [{ title: null, items: [
        { kind: "text", label: "Summary", text: "Line one\nLine two" },
        { kind: "pairs", label: "Gates", pairs: [{ key: "Open", value: "7am" }] },
        { kind: "table", label: "Team", columns: ["Role", "Name"], rows: [["EM", "Grace"]] },
        { kind: "links", label: "Docs", links: [{ label: "Plan", url: "https://a.test" }] },
        { kind: "files", label: "Maps", files: ["map.pdf"] },
      ] }] }],
    });
    const buf = await Packer.toBuffer(doc);
    expect(buf.subarray(0, 2).toString()).toBe("PK");
    expect(buf.length).toBeGreaterThan(5000);
  });
});
