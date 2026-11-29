import { describe, expect, it } from "vitest";
import { sharedBrief } from "./shared-brief";
import data from "./shared-brief.fixture.json";

describe("share link brief", () => {
  it("shows the open area from the database's answer, and nothing restricted", () => {
    const b = sharedBrief(data as never);
    expect(b.title).toBe("Event A");
    expect(b.areas.map((a) => a.title)).toEqual(["Open area"]);
    expect(JSON.stringify(b)).toContain("open secretword");
    expect(JSON.stringify(b)).not.toContain("staff secretword");
  });
});
