-- R23: notifications, so nothing slips.
--
-- People are told, in the app's bell and by email, when:
--   * they're made responsible for an area of an event,
--   * an area they're responsible for is due for review (within 7 days) or overdue,
--   * someone else changes an area they're responsible for after it was reviewed.
-- A weekly email digest (Monday morning, Sydney time) lists the week's
-- notifications and every area they're responsible for that needs review.
--
-- Nobody is told about an area they can't read (staff-only and managers-only
-- rules apply), and nothing is sent for archived events. Each person can turn
-- the instant emails and the weekly digest off; the bell always works.
--
-- The emails are sent by the app (POST /api/notifications), which the
-- schedule in supabase/schedules/r23_notifications_schedule.sql calls every 15
-- minutes. That file is run separately, once the app's address is final.

CREATE TABLE IF NOT EXISTS eventplanner.notifications (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('assigned', 'review_due', 'review_overdue', 'changed_since_review')),
    event_id uuid NOT NULL REFERENCES eventplanner.events(id) ON DELETE CASCADE,
    area_id uuid,
    title text NOT NULL,
    body text,
    actor_name text,
    dedupe_key text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    emailed_at timestamptz,
    UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON eventplanner.notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_unsent_idx ON eventplanner.notifications (created_at) WHERE emailed_at IS NULL;

CREATE TABLE IF NOT EXISTS eventplanner.notification_prefs (
    user_id uuid PRIMARY KEY,
    email_instant boolean NOT NULL DEFAULT true,
    email_weekly boolean NOT NULL DEFAULT true,
    last_digest_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- The name shown for an area (template area or an area added to one event).
CREATE OR REPLACE FUNCTION eventplanner_private.area_title(_area_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
  SELECT COALESCE(
    (SELECT title FROM eventplanner.template_sections WHERE id = _area_id),
    (SELECT title FROM eventplanner.event_section_extras WHERE id = _area_id),
    'An area')
$$;

-- Adds one notification, unless the person can't read that area, the event
-- is archived, or the same notification was already sent.
CREATE OR REPLACE FUNCTION eventplanner_private.notify(_user uuid, _kind text, _event uuid, _area uuid, _body text, _actor text, _key text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
DECLARE
  ev text;
  ar text;
BEGIN
  IF _user IS NULL OR NOT eventplanner_private.is_member(_user) OR eventplanner_private.is_archived(_event)
     OR NOT eventplanner_private.can_read_area(_event, _area, _user) THEN
    RETURN;
  END IF;
  SELECT name INTO ev FROM eventplanner.events WHERE id = _event;
  ar := eventplanner_private.area_title(_area);
  INSERT INTO eventplanner.notifications (user_id, kind, event_id, area_id, title, body, actor_name, dedupe_key)
  VALUES (_user, _kind, _event, _area,
          CASE _kind
            WHEN 'assigned' THEN 'You''re responsible for ' || ar
            WHEN 'review_due' THEN ar || ' is due for review'
            WHEN 'review_overdue' THEN ar || ' is overdue for review'
            ELSE ar || ' changed since its review'
          END || ' · ' || COALESCE(ev, 'Event'),
          _body, _actor, _key)
  ON CONFLICT (user_id, dedupe_key) DO NOTHING;
END;
$$;

-- Made responsible for an area.
CREATE OR REPLACE FUNCTION eventplanner.notify_area_assigned() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
BEGIN
  IF NEW.responsible_user_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.responsible_user_id IS DISTINCT FROM OLD.responsible_user_id)
     AND NEW.responsible_user_id IS DISTINCT FROM auth.uid()
     AND COALESCE(current_setting('eventplanner.copying_event', true), '') <> 'on' THEN
    PERFORM eventplanner_private.notify(
      NEW.responsible_user_id, 'assigned', NEW.event_id, NEW.area_id,
      CASE WHEN auth.uid() IS NOT NULL THEN eventplanner_private.person_name(auth.uid()) || ' made you responsible for this area.' END,
      eventplanner_private.person_name(auth.uid()),
      'assigned:' || NEW.event_id || ':' || NEW.area_id || ':' || extract(epoch FROM clock_timestamp())::bigint);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_area_assigned ON eventplanner.event_area_meta;
CREATE TRIGGER trg_notify_area_assigned AFTER INSERT OR UPDATE OF responsible_user_id ON eventplanner.event_area_meta
  FOR EACH ROW EXECUTE FUNCTION eventplanner.notify_area_assigned();

-- Someone else changed a reviewed area. Once per review: after the next
-- review, the next change notifies again.
CREATE OR REPLACE FUNCTION eventplanner.notify_changed_since_review() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
DECLARE
  m eventplanner.event_area_meta%ROWTYPE;
BEGIN
  IF NEW.change_kind = 'review' OR NEW.area_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO m FROM eventplanner.event_area_meta WHERE event_id = NEW.event_id AND area_id = NEW.area_id;
  IF m.responsible_user_id IS NULL OR m.reviewed_at IS NULL OR m.responsible_user_id IS NOT DISTINCT FROM NEW.changed_by
     OR NEW.updated_at <= m.reviewed_at THEN
    RETURN NEW;
  END IF;
  PERFORM eventplanner_private.notify(
    m.responsible_user_id, 'changed_since_review', NEW.event_id, NEW.area_id,
    COALESCE(NEW.changed_by_name, 'Someone') || ' changed ' || COALESCE(NEW.field_label, 'this area') || ' after it was reviewed.',
    NEW.changed_by_name,
    'changed:' || NEW.event_id || ':' || NEW.area_id || ':' || extract(epoch FROM m.reviewed_at)::bigint);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_changed_since_review ON eventplanner.event_changes;
CREATE TRIGGER trg_notify_changed_since_review AFTER INSERT OR UPDATE ON eventplanner.event_changes
  FOR EACH ROW EXECUTE FUNCTION eventplanner.notify_changed_since_review();

-- Reviews due within 7 days or overdue (Sydney calendar). Called by the app's
-- schedule; safe to call as often as you like.
CREATE OR REPLACE FUNCTION eventplanner.queue_review_reminders() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Australia/Sydney')::date;
  r record;
  before integer;
  after integer;
BEGIN
  SELECT count(*) INTO before FROM eventplanner.notifications;
  FOR r IN
    SELECT m.* FROM eventplanner.event_area_meta m JOIN eventplanner.events e ON e.id = m.event_id
    WHERE m.responsible_user_id IS NOT NULL AND m.review_due IS NOT NULL
      AND m.review_due <= today + 7 AND e.stage::text NOT IN ('archived', 'completed', 'cancelled')
  LOOP
    IF r.review_due < today THEN
      PERFORM eventplanner_private.notify(r.responsible_user_id, 'review_overdue', r.event_id, r.area_id,
        'The review was due ' || to_char(r.review_due, 'FMDD Mon YYYY') || '.', NULL,
        'overdue:' || r.event_id || ':' || r.area_id || ':' || r.review_due);
    ELSE
      PERFORM eventplanner_private.notify(r.responsible_user_id, 'review_due', r.event_id, r.area_id,
        'Review due ' || to_char(r.review_due, 'FMDD Mon YYYY') || '.', NULL,
        'due:' || r.event_id || ':' || r.area_id || ':' || r.review_due);
    END IF;
  END LOOP;
  SELECT count(*) INTO after FROM eventplanner.notifications;
  RETURN after - before;
END;
$$;

-- The signed-in person's notifications (newest first), hiding any for areas
-- they can no longer read.
CREATE OR REPLACE FUNCTION eventplanner.my_notifications(_limit integer DEFAULT 30)
RETURNS TABLE (id uuid, kind text, event_id uuid, area_id uuid, title text, body text, actor_name text, created_at timestamptz, read_at timestamptz)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
  SELECT n.id, n.kind, n.event_id, n.area_id, n.title, n.body, n.actor_name, n.created_at, n.read_at
  FROM eventplanner.notifications n
  WHERE n.user_id = auth.uid() AND eventplanner_private.is_member(auth.uid())
    AND eventplanner_private.can_read_area(n.event_id, n.area_id, auth.uid())
  ORDER BY n.created_at DESC
  LIMIT LEAST(GREATEST(_limit, 1), 100)
$$;

CREATE OR REPLACE FUNCTION eventplanner.mark_notifications_read(_ids uuid[] DEFAULT NULL) RETURNS integer
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
  WITH u AS (
    UPDATE eventplanner.notifications SET read_at = now()
    WHERE user_id = auth.uid() AND read_at IS NULL AND (_ids IS NULL OR id = ANY (_ids))
    RETURNING 1
  ) SELECT count(*)::integer FROM u
$$;

ALTER TABLE eventplanner.notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notifications_read_own ON eventplanner.notifications;
CREATE POLICY notifications_read_own ON eventplanner.notifications FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND eventplanner_private.can_read_area(event_id, area_id, auth.uid()));

ALTER TABLE eventplanner.notification_prefs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notification_prefs_own ON eventplanner.notification_prefs;
CREATE POLICY notification_prefs_own ON eventplanner.notification_prefs TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

GRANT SELECT ON eventplanner.notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE ON eventplanner.notification_prefs TO authenticated;
GRANT ALL ON eventplanner.notifications, eventplanner.notification_prefs TO service_role;

REVOKE EXECUTE ON FUNCTION eventplanner_private.area_title(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION eventplanner_private.notify(uuid, text, uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION eventplanner.notify_area_assigned() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION eventplanner.notify_changed_since_review() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION eventplanner.queue_review_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION eventplanner.queue_review_reminders() TO service_role;
REVOKE EXECUTE ON FUNCTION eventplanner.my_notifications(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION eventplanner.my_notifications(integer) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION eventplanner.mark_notifications_read(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION eventplanner.mark_notifications_read(uuid[]) TO authenticated, service_role;

-- For the weekly digest: every area a person is responsible for that needs
-- review (overdue, due within 7 days, or changed since its review).
CREATE OR REPLACE FUNCTION eventplanner.digest_items(_user uuid)
RETURNS TABLE (event_id uuid, event_name text, area_id uuid, area_title text, reason text, review_due date)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
  WITH today AS (SELECT (now() AT TIME ZONE 'Australia/Sydney')::date AS d)
  SELECT m.event_id, e.name, m.area_id, eventplanner_private.area_title(m.area_id),
    CASE
      WHEN m.review_due < (SELECT d FROM today) THEN 'overdue'
      WHEN m.reviewed_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM eventplanner.event_changes c
        WHERE c.event_id = m.event_id AND c.area_id = m.area_id AND c.change_kind <> 'review' AND c.updated_at > m.reviewed_at + interval '1 second') THEN 'changed'
      ELSE 'due'
    END,
    m.review_due
  FROM eventplanner.event_area_meta m JOIN eventplanner.events e ON e.id = m.event_id
  WHERE m.responsible_user_id = _user
    AND e.stage::text NOT IN ('archived', 'completed', 'cancelled')
    AND eventplanner_private.can_read_area(m.event_id, m.area_id, _user)
    AND (m.review_due <= (SELECT d FROM today) + 7
         OR (m.reviewed_at IS NOT NULL AND EXISTS (
           SELECT 1 FROM eventplanner.event_changes c
           WHERE c.event_id = m.event_id AND c.area_id = m.area_id AND c.change_kind <> 'review' AND c.updated_at > m.reviewed_at + interval '1 second')))
  ORDER BY e.proposed_date NULLS LAST, e.name, 4
$$;
REVOKE EXECUTE ON FUNCTION eventplanner.digest_items(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION eventplanner.digest_items(uuid) TO service_role;
