import { describe, expect, it } from "vitest";
import { digestDue, digestEmail, instantEmail, notificationPath, sydneyClock, timeAgo, unreadCount, type AppNotification } from "./notifications";

const n = (p: Partial<AppNotification>): AppNotification => ({ id: "1", kind: "assigned", event_id: "ev", area_id: "ar", title: "You're responsible for Medical · SN40", body: "Grace made you responsible for this area.", created_at: "2026-11-29T00:00:00Z", read_at: null, ...p });

describe("notifications", () => {
  it("links to the area inside the event", () => {
    expect(notificationPath(n({}))).toBe("/events/ev?area=ar");
    expect(notificationPath(n({ area_id: null }))).toBe("/events/ev");
  });
  it("counts unread", () => {
    expect(unreadCount([n({}), n({ read_at: "x" })])).toBe(1);
  });
  it("says how long ago", () => {
    const now = new Date("2026-11-29T10:00:00Z");
    expect(timeAgo("2026-11-29T09:58:00Z", now)).toBe("2 min ago");
    expect(timeAgo("2026-11-29T07:00:00Z", now)).toBe("3 h ago");
    expect(timeAgo("2026-11-28T08:00:00Z", now)).toBe("Yesterday");
  });
  it("reads the Sydney clock", () => {
    // 2026-11-29 21:00 UTC is Monday 30 Nov, 8 am in Sydney (daylight time, UTC+11).
    expect(sydneyClock(new Date("2026-11-29T21:00:00Z"))).toEqual({ weekday: "Mon", hour: 8, date: "2026-11-30" });
  });
  it("sends the digest on Monday morning, once a week", () => {
    const monday8 = new Date("2026-11-29T21:00:00Z");
    expect(digestDue(monday8, null)).toBe(true);
    expect(digestDue(monday8, "2026-11-29T20:15:00Z")).toBe(false);
    expect(digestDue(monday8, "2026-11-22T20:15:00Z")).toBe(true);
    expect(digestDue(new Date("2026-11-29T19:00:00Z"), null)).toBe(false); // 6 am
    expect(digestDue(new Date("2026-11-30T21:00:00Z"), null)).toBe(false); // Tuesday
  });
  it("builds an instant email with links and escapes text", () => {
    const e = instantEmail([n({ title: "Site <b> plan · SN40" })], "https://x.test");
    expect(e.subject).toBe("Site <b> plan · SN40");
    expect(e.html).toContain("Site &lt;b&gt; plan");
    expect(e.html).toContain('href="https://x.test/events/ev?area=ar"');
    expect(e.text).toContain("https://x.test/events/ev?area=ar");
    expect(instantEmail([n({}), n({ id: "2" })]).subject).toBe("2 Event Planner updates for you");
  });
  it("builds the weekly digest, overdue first, or nothing when there's nothing to say", () => {
    expect(digestEmail([], [])).toBeNull();
    const e = digestEmail([
      { event_id: "e", event_name: "SN40", area_id: "a1", area_title: "Traffic", reason: "due", review_due: "2026-12-03" },
      { event_id: "e", event_name: "SN40", area_id: "a2", area_title: "Medical", reason: "overdue", review_due: "2026-11-20" },
    ], [n({})], "https://x.test")!;
    expect(e.subject).toBe("Your week in Event Planner: 2 areas to review");
    expect(e.text.indexOf("Medical")).toBeLessThan(e.text.indexOf("Traffic"));
    expect(e.text).toContain("Overdue for review (due 20 Nov 2026)");
    expect(e.text).toContain("This week's notifications");
  });
});
