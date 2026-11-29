// R25: the event brief as a Word document (.docx), built in the browser.

import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, Packer, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType,
} from "docx";
import type { Brief, BriefItem } from "@/lib/brief";

const FONT = "Arial";
const border = { style: BorderStyle.SINGLE, size: 4, color: "D9D5CC" };
const borders = { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border };

const label = (text: string) => new Paragraph({ spacing: { before: 160, after: 40 }, children: [new TextRun({ text, bold: true, font: FONT, size: 20, color: "334155" })] });
const body = (text: string) => text.split(/\r?\n/).map((line) => new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: line, font: FONT, size: 21 })] }));

function cell(text: string, header = false) {
  return new TableCell({
    shading: header ? { type: ShadingType.CLEAR, color: "auto", fill: "F1EFEA" } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({ children: [new TextRun({ text, bold: header, font: FONT, size: 19 })] })],
  });
}

function itemBlocks(item: BriefItem): Array<Paragraph | Table> {
  switch (item.kind) {
    case "text":
      return [label(item.label), ...body(item.text)];
    case "pairs":
      return [label(item.label), new Table({
        width: { size: 100, type: WidthType.PERCENTAGE }, borders,
        rows: item.pairs.map((p) => new TableRow({ children: [cell(p.key || "—", true), cell(p.value)] })),
      })];
    case "table":
      return [label(item.label), new Table({
        width: { size: 100, type: WidthType.PERCENTAGE }, borders,
        rows: [new TableRow({ tableHeader: true, children: item.columns.map((c) => cell(c, true)) }), ...item.rows.map((r) => new TableRow({ children: r.map((c) => cell(c)) }))],
      })];
    case "links":
      return [label(item.label), ...item.links.map((l) => new Paragraph({
        bullet: { level: 0 },
        children: [new ExternalHyperlink({ link: l.url, children: [new TextRun({ text: l.label, style: "Hyperlink", font: FONT, size: 21 })] })],
      }))];
    case "files":
      return [label(item.label), ...item.files.map((f) => new Paragraph({ bullet: { level: 0 }, children: [new TextRun({ text: f, font: FONT, size: 21 })] }))];
  }
}

export function briefDocument(brief: Brief): Document {
  const made = new Date(brief.generatedAt).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  const children: Array<Paragraph | Table> = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: brief.title, font: FONT, bold: true, size: 44 })] }),
    new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: `Event brief · Out There Group · ${made}`, font: FONT, size: 18, color: "64748B" })] }),
    ...brief.facts.map((f) => new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: `${f.label}: `, bold: true, font: FONT, size: 21 }), new TextRun({ text: f.value, font: FONT, size: 21 })] })),
  ];
  for (const a of brief.areas) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 360, after: 120 }, children: [new TextRun({ text: a.title, font: FONT, bold: true, size: 30 })] }));
    for (const s of a.sections) {
      if (s.title) children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 200, after: 60 }, children: [new TextRun({ text: s.title, font: FONT, bold: true, size: 24 })] }));
      for (const item of s.items) children.push(...itemBlocks(item));
    }
  }
  if (!brief.areas.length) children.push(new Paragraph({ children: [new TextRun({ text: "No information has been entered yet.", font: FONT, italics: true })] }));
  children.push(new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 400 }, children: [new TextRun({ text: "Generated from the OTG Event Planner. Check the Event Planner for the latest information.", font: FONT, size: 16, color: "64748B" })] }));
  return new Document({
    creator: "OTG Event Planner",
    title: `${brief.title} - event brief`,
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children }],
  });
}

export async function briefDocxBlob(brief: Brief): Promise<Blob> {
  return Packer.toBlob(briefDocument(brief));
}
