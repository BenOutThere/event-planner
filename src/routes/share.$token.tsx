import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Lock, Printer } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { BRIEF_CSS, briefHtml, briefPrintPage } from "@/lib/brief";
import { sharedBrief, type Shared } from "@/lib/shared-brief";
import { formatAuTimestamp } from "@/lib/currency";

// R25: a read-only event brief anyone with the link can open, without signing in.
// The database decides what the link shows (open areas only, never files,
// budgets, history or staff-only and managers-only areas).

export const Route = createFileRoute("/share/$token")({
  head: () => ({
    meta: [
      { title: "Event brief — Out There Group" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: SharedBrief,
});

function SharedBrief() {
  const { token } = Route.useParams();
  const q = useQuery({
    queryKey: ["shared-event", token],
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("shared_event", { _token: token });
      if (error) throw error;
      return (data as unknown as Shared | null) ?? null;
    },
  });
  const brief = q.data ? sharedBrief(q.data) : null;

  return (
    <div className="min-h-screen bg-background">
      <style>{BRIEF_CSS}</style>
      <header className="border-b bg-card">
        <div className="mx-auto max-w-4xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm"><span className="font-semibold">Out There Group</span> <span className="text-muted-foreground">· Event brief</span></div>
          {brief && (
            <Button size="sm" variant="outline" onClick={() => {
              const win = window.open("", "_blank");
              if (!win) return window.print();
              win.document.write(briefPrintPage(brief)); win.document.close(); win.focus(); setTimeout(() => win.print(), 300);
            }}><Printer className="size-4" /> Save as PDF</Button>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-6">
        {q.isLoading ? <p className="text-muted-foreground">Loading…</p>
          : !brief ? (
            <div className="rounded-xl border bg-card p-6 text-center space-y-2 max-w-md mx-auto mt-10">
              <Lock className="size-6 mx-auto text-muted-foreground" aria-hidden />
              <h1 className="text-lg font-semibold">This link isn't working</h1>
              <p className="text-sm text-muted-foreground">It may have expired or been turned off. Ask the person who sent it for a new one.</p>
            </div>
          ) : (
            <>
              <p className="text-xs text-muted-foreground mb-4 rounded-md border bg-card px-3 py-2">Read-only copy shared by Out There Group{q.data?.link.label ? ` for ${q.data.link.label}` : ""}. Link expires {formatAuTimestamp(q.data!.link.expires_at)}. Please don't forward it.</p>
              <div className="rounded-xl border bg-card p-5 sm:p-8" dangerouslySetInnerHTML={{ __html: briefHtml(brief, "Shared from the OTG Event Planner. This copy shows the information at the time you opened it.") }} />
            </>
          )}
      </main>
    </div>
  );
}
