import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, Clock, Pencil, Settings2, UserRoundCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { KIND_LABEL, timeAgo, unreadCount, type AppNotification, type NotificationKind } from "@/lib/notifications";
import { cn } from "@/lib/utils";

const ICON: Record<NotificationKind, React.ComponentType<{ className?: string }>> = {
  assigned: UserRoundCheck, review_due: Clock, review_overdue: Clock, changed_since_review: Pencil,
};

/** The bell in the top bar: notifications for areas you're responsible for (R23). */
export function NotificationBell() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const list = useQuery({
    queryKey: ["notifications", user?.id],
    enabled: !!user,
    refetchInterval: 120_000,
    refetchOnWindowFocus: true,
    queryFn: async () => ((await supabase.rpc("my_notifications", { _limit: 30 })).data ?? []) as AppNotification[],
  });
  const items = list.data ?? [];
  const unread = unreadCount(items);

  const markRead = async (ids?: string[]) => {
    const { error } = await supabase.rpc("mark_notifications_read", ids ? { _ids: ids } : {});
    if (!error) qc.setQueryData<AppNotification[]>(["notifications", user?.id], (old) => (old ?? []).map((n) => (!ids || ids.includes(n.id) ? { ...n, read_at: n.read_at ?? new Date().toISOString() } : n)));
  };

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSettings(false); }}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
          <Bell className="size-5" />
          {unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 rounded-full bg-destructive text-destructive-foreground text-[10px] font-semibold grid place-items-center px-1 tabular-nums">{unread > 9 ? "9+" : unread}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-2rem))] p-0">
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b">
          <span className="text-sm font-semibold">{settings ? "Email settings" : "Notifications"}</span>
          <div className="flex gap-1">
            {!settings && unread > 0 && <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => markRead()}><CheckCheck className="size-3.5" /> Mark all read</Button>}
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setSettings((s) => !s)}>{settings ? "Back" : <><Settings2 className="size-3.5" /> Email settings</>}</Button>
          </div>
        </div>
        {settings ? <EmailSettings /> : items.length === 0 ? (
          <p className="px-3 py-6 text-sm text-muted-foreground text-center">Nothing yet. You'll be told here when you're made responsible for an area, when one of your areas is due for review, or when someone changes it after its review.</p>
        ) : (
          <ul className="max-h-[60vh] overflow-y-auto divide-y">
            {items.map((n) => {
              const Icon = ICON[n.kind] ?? Bell;
              return (
                <li key={n.id}>
                  <Link to="/events/$id" params={{ id: n.event_id }} search={n.area_id ? { area: n.area_id } : {}}
                    onClick={() => { setOpen(false); if (!n.read_at) void markRead([n.id]); }}
                    className={cn("flex gap-2.5 px-3 py-2.5 hover:bg-muted focus-visible:outline-none focus-visible:bg-muted", !n.read_at && "bg-primary/5")}>
                    <Icon className={cn("size-4 mt-0.5 shrink-0", n.kind === "review_overdue" ? "text-destructive" : "text-muted-foreground")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium leading-snug">{n.title}</span>
                      {n.body && <span className="block text-xs text-muted-foreground mt-0.5">{n.body}</span>}
                      <span className="block text-[11px] text-muted-foreground mt-0.5">{KIND_LABEL[n.kind]} · {timeAgo(n.created_at)}</span>
                    </span>
                    {!n.read_at && <span className="size-2 rounded-full bg-primary mt-1.5 shrink-0" aria-label="Unread" />}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

function EmailSettings() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const prefs = useQuery({
    queryKey: ["notification-prefs", user?.id],
    enabled: !!user,
    queryFn: async () => (await supabase.from("notification_prefs").select("email_instant, email_weekly").eq("user_id", user!.id).maybeSingle()).data ?? { email_instant: true, email_weekly: true },
  });
  const save = async (patch: { email_instant?: boolean; email_weekly?: boolean }) => {
    const next = { ...(prefs.data ?? { email_instant: true, email_weekly: true }), ...patch };
    qc.setQueryData(["notification-prefs", user?.id], next);
    const { error } = await supabase.from("notification_prefs").upsert({ user_id: user!.id, ...next, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    if (error) { toast.error("Couldn't save your email settings."); void prefs.refetch(); }
  };
  const p = prefs.data ?? { email_instant: true, email_weekly: true };
  return (
    <div className="p-3 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <Label htmlFor="np-instant" className="text-sm font-normal leading-snug">Email me as things happen<span className="block text-xs text-muted-foreground">Sent within 15 minutes, grouped into one email. Skipped if you've already seen it here.</span></Label>
        <Switch id="np-instant" checked={p.email_instant} onCheckedChange={(v) => save({ email_instant: v })} />
      </div>
      <div className="flex items-start justify-between gap-3">
        <Label htmlFor="np-weekly" className="text-sm font-normal leading-snug">Weekly summary email<span className="block text-xs text-muted-foreground">Monday morning: your areas that need review, and the week's notifications.</span></Label>
        <Switch id="np-weekly" checked={p.email_weekly} onCheckedChange={(v) => save({ email_weekly: v })} />
      </div>
      <p className="text-xs text-muted-foreground">The bell always shows your notifications.</p>
    </div>
  );
}
