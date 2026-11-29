import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "node:crypto";

// R23: the notifications heartbeat. Supabase calls it every 15 minutes
// (pg_cron, see supabase/schedules/r23_notifications_schedule.sql) with
//   Authorization: Bearer <NOTIFICATIONS_TOKEN>
// It queues review reminders, emails new notifications, and sends the
// Monday digest. POST { "digest": true } sends the digest now (for testing).

function authorised(request: Request) {
  const want = process.env.NOTIFICATIONS_TOKEN;
  const got = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!want || !got || want.length !== got.length) return false;
  return timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

export const Route = createFileRoute("/api/notifications")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!process.env.NOTIFICATIONS_TOKEN) return Response.json({ error: "NOTIFICATIONS_TOKEN isn't set" }, { status: 503 });
        if (!authorised(request)) return Response.json({ error: "Wrong token" }, { status: 401 });
        const body = (await request.json().catch(() => ({}))) as { digest?: boolean };
        const { runNotifications } = await import("@/lib/notifications.server");
        return Response.json(await runNotifications({ forceDigest: body.digest === true }));
      },
    },
  },
});
