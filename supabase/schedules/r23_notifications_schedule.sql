-- R23: run the Event Planner's notifications every 15 minutes.
--
-- Run this once in the Supabase SQL editor AFTER:
--   1. events.outthereadmin.com.au points at the new Event Planner (cutover), and
--   2. NOTIFICATIONS_TOKEN (any long random string) and RESEND_API_KEY are set
--      in the Event Planner's Vercel project.
-- Replace PASTE-THE-TOKEN below with the same NOTIFICATIONS_TOKEN first. It is
-- kept in Supabase Vault, not in the schedule itself. Safe to run again.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('PASTE-THE-TOKEN', 'eventplanner_notifications_token')
where not exists (select 1 from vault.secrets where name = 'eventplanner_notifications_token');

select cron.unschedule('eventplanner-notifications')
where exists (select 1 from cron.job where jobname = 'eventplanner-notifications');

select cron.schedule(
  'eventplanner-notifications',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://events.outthereadmin.com.au/api/notifications',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'eventplanner_notifications_token'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
