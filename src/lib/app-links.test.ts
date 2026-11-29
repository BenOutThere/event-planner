import { describe, expect, it } from "vitest";
import { appForUrl, equipmentSummary, suggestAssetJobs, type AssetJob } from "./app-links";

describe("app links", () => {
  it("recognises task boards, ticketing and OTG apps", () => {
    expect(appForUrl("https://app.asana.com/0/123").kind).toBe("tasks");
    expect(appForUrl("https://client.oztix.com.au/events/1").kind).toBe("ticketing");
    expect(appForUrl("https://assetmanager.outthereadmin.com.au/events/x").label).toBe("Asset Manager");
    expect(appForUrl("https://controlcentre.outthereadmin.com.au").kind).toBe("otg");
    expect(appForUrl("https://contoso.sharepoint.com/x").kind).toBe("files");
    expect(appForUrl("not a url").kind).toBe("other");
  });
  it("suggests the Asset Manager job with the same name and nearest date, skipping jobs linked elsewhere", () => {
    const j = (p: Partial<AssetJob>): AssetJob => ({ id: "x", name: "", venue: null, start_date: null, end_date: null, status: "planned", linked_event_id: null, ...p });
    const jobs = [
      j({ id: "a", name: "Summernats 39", start_date: "2026-01-02" }),
      j({ id: "b", name: "Summernats 40", start_date: "2027-01-01" }),
      j({ id: "c", name: "Northern Nats", start_date: "2027-01-01" }),
      j({ id: "d", name: "Summernats 40 extra", start_date: "2027-01-01", linked_event_id: "other" }),
    ];
    const out = suggestAssetJobs(jobs, { name: "SUMMERNATS 40", proposed_date: "2027-01-02" }, "me");
    expect(out.map((x) => x.id)).toEqual(["b", "a", "c"]);
  });
  it("sums equipment by status", () => {
    const row = { asset_event_id: "a", asset_event_name: "A", inventory_code: null, category: null, item_name: "x" };
    expect(equipmentSummary([
      { ...row, item_id: "1", quantity: 40, status: "deployed" },
      { ...row, item_id: "2", quantity: 2, status: "reserved" },
      { ...row, item_id: null, quantity: null, status: null },
    ])).toEqual({ lines: 2, units: 42, byStatus: { deployed: 40, reserved: 2 } });
  });
});
