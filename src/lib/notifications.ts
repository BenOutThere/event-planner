// R23: notification wording, links and the emails built from them.

export type NotificationKind = "assigned" | "review_due" | "review_overdue" | "changed_since_review";

export type AppNotification = {
  id: string;
  kind: NotificationKind;
  event_id: string;
  area_id: string | null;
  title: string;
  body: string | null;
  actor_name?: string | null;
  created_at: string;
  read_at?: string | null;
};

export type DigestItem = { event_id: string; event_name: string; area_id: string; area_title: string; reason: "overdue" | "due" | "changed"; review_due: string | null };

export const KIND_LABEL: Record<NotificationKind, string> = {
  assigned: "Made responsible",
  review_due: "Review due",
  review_overdue: "Review overdue",
  changed_since_review: "Changed since review",
};

export const DEFAULT_SITE_URL = "https://events.outthereadmin.com.au";

/** Where a notification leads: the area inside its event. */
export function notificationPath(n: Pick<AppNotification, "event_id" | "area_id">): string {
  return `/events/${n.event_id}${n.area_id ? `?area=${encodeURIComponent(n.area_id)}` : ""}`;
}

export function unreadCount(list: Array<Pick<AppNotification, "read_at">>): number {
  return list.filter((n) => !n.read_at).length;
}

/** "5 min ago", "3 h ago", "Yesterday", "12 Nov". */
export function timeAgo(iso: string, now = new Date()): string {
  const t = new Date(iso).getTime();
  const mins = Math.max(0, Math.round((now.getTime() - t) / 60000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  if (hrs < 48) return "Yesterday";
  return new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
}

/** Sydney weekday and hour for a moment in time. */
export function sydneyClock(now: Date): { weekday: string; hour: number; date: string } {
  const parts = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", weekday: "short", hour: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { weekday: get("weekday"), hour: Number(get("hour")), date: `${get("year")}-${get("month")}-${get("day")}` };
}

/** The weekly digest goes out on Monday from 7 am Sydney time, once a week. */
export function digestDue(now: Date, lastDigestAt: string | null): boolean {
  const c = sydneyClock(now);
  if (c.weekday !== "Mon" || c.hour < 7) return false;
  if (!lastDigestAt) return true;
  return now.getTime() - new Date(lastDigestAt).getTime() > 5 * 24 * 3600 * 1000;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function layout(heading: string, inner: string, site: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;border:1px solid #e5e2da">
<tr><td style="background:#0f1a33;color:#ffffff;padding:16px 24px;border-radius:12px 12px 0 0;font-weight:bold;font-size:16px">Out There · Event Planner</td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 16px;font-size:20px">${esc(heading)}</h1>${inner}
<p style="margin:24px 0 0;font-size:12px;color:#64748b">You can turn these emails off in the Event Planner: open the bell at the top of any page and choose Email settings. <a href="${esc(site)}" style="color:#64748b">${esc(site.replace(/^https?:\/\//, ""))}</a></p>
</td></tr></table></td></tr></table></body></html>`;
}

function itemRow(title: string, sub: string | null, href: string): string {
  return `<tr><td style="padding:10px 0;border-top:1px solid #eeeae2"><a href="${esc(href)}" style="color:#0f172a;font-weight:bold;text-decoration:none">${esc(title)}</a>${sub ? `<div style="font-size:13px;color:#475569;margin-top:2px">${esc(sub)}</div>` : ""}</td></tr>`;
}

export type Email = { subject: string; html: string; text: string };

/** One email with everything new since the last one. */
export function instantEmail(list: AppNotification[], site = DEFAULT_SITE_URL): Email {
  const subject = list.length === 1 ? list[0].title : `${list.length} Event Planner updates for you`;
  const rows = list.map((n) => itemRow(n.title, n.body, site + notificationPath(n))).join("");
  const html = layout(list.length === 1 ? KIND_LABEL[list[0].kind] : "Updates for you", `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>`, site);
  const text = list.map((n) => `${n.title}${n.body ? `\n${n.body}` : ""}\n${site}${notificationPath(n)}`).join("\n\n");
  return { subject, html, text };
}

const REASON: Record<DigestItem["reason"], string> = { overdue: "Overdue for review", due: "Due for review", changed: "Changed since its review" };

function dueText(d: string | null): string {
  if (!d) return "";
  const [y, m, day] = d.split("-").map(Number);
  return ` (due ${new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })})`;
}

/** Monday's summary: areas to review now, then the week's notifications. Null when there's nothing to say. */
export function digestEmail(items: DigestItem[], week: AppNotification[], site = DEFAULT_SITE_URL): Email | null {
  if (!items.length && !week.length) return null;
  const order = { overdue: 0, changed: 1, due: 2 } as const;
  const sorted = [...items].sort((a, b) => order[a.reason] - order[b.reason]);
  let inner = "";
  let text = "";
  if (sorted.length) {
    inner += `<h2 style="font-size:15px;margin:0 0 4px">Areas you're responsible for that need review (${sorted.length})</h2><table role="presentation" width="100%" cellpadding="0" cellspacing="0">`;
    inner += sorted.map((i) => itemRow(`${i.area_title} · ${i.event_name}`, REASON[i.reason] + (i.reason === "changed" ? "" : dueText(i.review_due)), `${site}/events/${i.event_id}?area=${encodeURIComponent(i.area_id)}`)).join("");
    inner += "</table>";
    text += `Areas you're responsible for that need review:\n` + sorted.map((i) => `- ${i.area_title} · ${i.event_name}: ${REASON[i.reason]}${i.reason === "changed" ? "" : dueText(i.review_due)}\n  ${site}/events/${i.event_id}?area=${i.area_id}`).join("\n") + "\n\n";
  }
  if (week.length) {
    inner += `<h2 style="font-size:15px;margin:20px 0 4px">This week's notifications (${week.length})</h2><table role="presentation" width="100%" cellpadding="0" cellspacing="0">`;
    inner += week.map((n) => itemRow(n.title, n.body, site + notificationPath(n))).join("");
    inner += "</table>";
    text += `This week's notifications:\n` + week.map((n) => `- ${n.title}\n  ${site}${notificationPath(n)}`).join("\n");
  }
  const subject = sorted.length ? `Your week in Event Planner: ${sorted.length} area${sorted.length === 1 ? "" : "s"} to review` : "Your week in Event Planner";
  return { subject, html: layout("Your week in Event Planner", inner, site), text: text.trim() };
}
