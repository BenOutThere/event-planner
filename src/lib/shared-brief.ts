// R25: turns what a share link returns (eventplanner.shared_event) into a brief.
import { buildEventStructure, refKey } from "@/lib/event-structure";
import { buildBrief, type Brief } from "@/lib/brief";
import { formatAuRange } from "@/lib/dates";

export type Shared = {
  event: { name: string; proposed_date: string | null; end_date: string | null; location: string | null; template_variant: string | null };
  link: { label: string; expires_at: string };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sections: any[]; fields: any[]; extras: any[]; custom_fields: any[]; values: any[];
};

export function sharedBrief(d: Shared): Brief {
  const areas = buildEventStructure({ sections: d.sections, fields: d.fields, extras: d.extras, customFields: d.custom_fields, values: d.values, variant: d.event.template_variant });
  const byKey = new Map(d.values.map((v) => [refKey(v), v]));
  return buildBrief({
    title: d.event.name,
    facts: [
      { label: "Dates", value: d.event.proposed_date || d.event.end_date ? formatAuRange(d.event.proposed_date, d.event.end_date) : null },
      { label: "Location", value: d.event.location },
    ],
    areas,
    getValue: (f) => byKey.get(f.refKey),
    withoutFiles: true,
  });
}

