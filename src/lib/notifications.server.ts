// R23: queues review reminders and sends notification emails (instant and the
// Monday digest) through Resend. Server only. Called by POST /api/notifications.
//
// Environment: RESEND_API_KEY (no emails without it; the bell still works),
// EMAIL_FROM (optional), SITE_URL (optional, defaults to the Event Planner address).

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { DEFAULT_SITE_URL, digestDue, digestEmail, instantEmail, type AppNotification, type DigestItem, type Email } from "@/lib/notifications";

const FROM = () => process.env.EMAIL_FROM || "OTG Event Planner <noreply@mail.outthereadmin.com.au>";
const SITE = () => (process.env.SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, "");

async function sendEmail(to: string, e: Email): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from: FROM(), to: [to], subject: e.subject, html: e.html, text: e.text }),
  });
  if (!res.ok) console.error("[notifications] email failed", res.status, (await res.text()).slice(0, 300));
  return res.ok;
}

type Person = { id: string; email: string | null; is_active: boolean };
type Prefs = { user_id: string; email_instant: boolean; email_weekly: boolean; last_digest_at: string | null };

export async function runNotifications(opts: { now?: Date; forceDigest?: boolean } = {}) {
  const now = opts.now ?? new Date();
  const db = supabaseAdmin;
  const queued = (await db.rpc("queue_review_reminders")).data ?? 0;
  const emailOn = !!process.env.RESEND_API_KEY;

  const people = new Map<string, Person>(((await db.from("profiles").select("id, email, is_active")).data ?? []).map((p) => [p.id, p as Person]));
  const prefs = new Map<string, Prefs>(((await db.from("notification_prefs").select("*")).data ?? []).map((p) => [p.user_id, p as Prefs]));
  const pref = (id: string): Prefs => prefs.get(id) ?? { user_id: id, email_instant: true, email_weekly: true, last_digest_at: null };

  // Instant emails: everything not yet emailed from the last two days, one email per person.
  let instant = 0;
  const since = new Date(now.getTime() - 2 * 24 * 3600 * 1000).toISOString();
  const pending = (await db.from("notifications").select("*").is("emailed_at", null).gte("created_at", since).order("created_at")).data ?? [];
  const byUser = new Map<string, AppNotification[]>();
  for (const n of pending) byUser.set(n.user_id, [...(byUser.get(n.user_id) ?? []), n as AppNotification]);
  for (const [userId, list] of byUser) {
    const person = people.get(userId);
    const wants = pref(userId).email_instant && person?.is_active && person.email;
    // Unread only: if it was already seen in the app, there's no need to email it.
    const unread = list.filter((n) => !n.read_at);
    let sent = false;
    if (emailOn && wants && unread.length) sent = await sendEmail(person!.email!, instantEmail(unread, SITE()));
    if (sent) instant++;
    // Mark as handled whether or not an email was wanted (so turning email on later doesn't send old news).
    if (sent || !wants || !unread.length || !emailOn) {
      await db.from("notifications").update({ emailed_at: now.toISOString() }).in("id", list.map((n) => n.id));
    }
  }

  // Monday digest.
  let digests = 0;
  if (emailOn) {
    const weekAgo = new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString();
    for (const person of people.values()) {
      const p = pref(person.id);
      if (!person.is_active || !person.email || !p.email_weekly) continue;
      if (!opts.forceDigest && !digestDue(now, p.last_digest_at)) continue;
      const items = ((await db.rpc("digest_items", { _user: person.id })).data ?? []) as DigestItem[];
      const week = ((await db.from("notifications").select("*").eq("user_id", person.id).gte("created_at", weekAgo).order("created_at", { ascending: false }).limit(30)).data ?? []) as AppNotification[];
      const e = digestEmail(items, week, SITE());
      if (e && (await sendEmail(person.email, e))) digests++;
      await db.from("notification_prefs").upsert({ user_id: person.id, last_digest_at: now.toISOString() }, { onConflict: "user_id" });
    }
  }
  return { queued, instant, digests, emailOn };
}
