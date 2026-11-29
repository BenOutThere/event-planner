-- R22: structured Budget and Ticketing for each event.
--
-- Budget lines: income or cost, category, item, estimate, actual, notes.
-- Ticket tiers: name, audience, price, capacity, sold, notes.
-- Each event keeps links to its source budget and ticketing spreadsheets.
--
-- Who can see it: staff and people who manage the event (external
-- stakeholders can't), or only people who manage the event and admins when
-- the event's managers choose "Managers only". People who can edit the event
-- and can see the budget can change it. Archived events are read-only.
--
-- budget_items and event_tickets were left over from the first version of
-- the app and were empty in the old app (Phase 3), so they are reshaped here.

-- Settings and source links, one row per event.
CREATE TABLE IF NOT EXISTS eventplanner.event_finance (
    event_id uuid PRIMARY KEY REFERENCES eventplanner.events(id) ON DELETE CASCADE,
    restricted_to text NOT NULL DEFAULT 'staff' CHECK (restricted_to IN ('staff', 'managers')),
    budget_source_url text,
    budget_source_label text,
    ticketing_source_url text,
    ticketing_source_label text,
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION eventplanner_private.finance_restriction(_event_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
  SELECT COALESCE((SELECT restricted_to FROM eventplanner.event_finance WHERE event_id = _event_id), 'staff')
$$;

CREATE OR REPLACE FUNCTION eventplanner_private.can_read_finance(_event_id uuid, _uid uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
  SELECT eventplanner_private.can_read_event(_event_id, _uid) AND
    CASE eventplanner_private.finance_restriction(_event_id)
      WHEN 'managers' THEN eventplanner_private.manages_event(_event_id, _uid)
      ELSE eventplanner_private.is_staff(_uid) OR eventplanner_private.manages_event(_event_id, _uid)
    END
$$;

CREATE OR REPLACE FUNCTION eventplanner_private.can_edit_finance(_event_id uuid, _uid uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
  SELECT eventplanner_private.can_edit_event(_event_id, _uid) AND eventplanner_private.can_read_finance(_event_id, _uid)
$$;

-- What the signed-in person can do with an event's budget: 'edit', 'read' or 'none'.
CREATE OR REPLACE FUNCTION eventplanner.my_finance_access(_event_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
  SELECT CASE
    WHEN eventplanner_private.can_edit_finance(_event_id, auth.uid()) THEN 'edit'
    WHEN eventplanner_private.can_read_finance(_event_id, auth.uid()) THEN 'read'
    ELSE 'none'
  END
$$;

-- Only people who manage the event can change who sees the budget.
CREATE OR REPLACE FUNCTION eventplanner.guard_event_finance() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'eventplanner'
    AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  IF (TG_OP = 'INSERT' AND NEW.restricted_to <> 'staff') OR (TG_OP = 'UPDATE' AND NEW.restricted_to IS DISTINCT FROM OLD.restricted_to) THEN
    IF auth.uid() IS NOT NULL AND NOT eventplanner_private.can_manage_event(NEW.event_id, auth.uid()) THEN
      RAISE EXCEPTION 'Only people who manage this event can change who sees its budget' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_event_finance_guard ON eventplanner.event_finance;
CREATE TRIGGER trg_event_finance_guard BEFORE INSERT OR UPDATE ON eventplanner.event_finance
  FOR EACH ROW EXECUTE FUNCTION eventplanner.guard_event_finance();

ALTER TABLE eventplanner.event_finance ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_finance_read ON eventplanner.event_finance;
CREATE POLICY event_finance_read ON eventplanner.event_finance FOR SELECT TO authenticated
  USING (eventplanner_private.can_read_finance(event_id, auth.uid()));
DROP POLICY IF EXISTS event_finance_insert ON eventplanner.event_finance;
CREATE POLICY event_finance_insert ON eventplanner.event_finance FOR INSERT TO authenticated
  WITH CHECK (eventplanner_private.can_edit_finance(event_id, auth.uid()));
DROP POLICY IF EXISTS event_finance_update ON eventplanner.event_finance;
CREATE POLICY event_finance_update ON eventplanner.event_finance FOR UPDATE TO authenticated
  USING (eventplanner_private.can_edit_finance(event_id, auth.uid()))
  WITH CHECK (eventplanner_private.can_edit_finance(event_id, auth.uid()));

-- Budget lines.
ALTER TABLE eventplanner.budget_items
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'cost',
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_by uuid,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE eventplanner.budget_items DROP CONSTRAINT IF EXISTS budget_items_kind_check;
ALTER TABLE eventplanner.budget_items ADD CONSTRAINT budget_items_kind_check CHECK (kind IN ('income', 'cost'));
ALTER TABLE eventplanner.budget_items ALTER COLUMN estimated DROP NOT NULL;
ALTER TABLE eventplanner.budget_items ALTER COLUMN estimated DROP DEFAULT;

-- Ticket tiers. The old free-text price becomes a number (the table was empty).
ALTER TABLE eventplanner.event_tickets
  ALTER COLUMN price TYPE numeric(10,2) USING NULLIF(regexp_replace(COALESCE(price, ''), '[^0-9.]', '', 'g'), '')::numeric;
ALTER TABLE eventplanner.event_tickets
  ADD COLUMN IF NOT EXISTS capacity integer,
  ADD COLUMN IF NOT EXISTS sold integer,
  ADD COLUMN IF NOT EXISTS updated_by uuid,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE eventplanner.event_tickets DROP CONSTRAINT IF EXISTS event_tickets_numbers_check;
ALTER TABLE eventplanner.event_tickets ADD CONSTRAINT event_tickets_numbers_check
  CHECK ((price IS NULL OR price >= 0) AND (capacity IS NULL OR capacity >= 0) AND (sold IS NULL OR sold >= 0));
ALTER TABLE eventplanner.event_tickets ALTER COLUMN audience DROP NOT NULL;
ALTER TABLE eventplanner.event_tickets ALTER COLUMN audience DROP DEFAULT;

-- Stamp who changed a line and when (used to spot simultaneous edits).
CREATE OR REPLACE FUNCTION eventplanner.touch_finance_row() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'eventplanner'
    AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  NEW.updated_by := auth.uid();
  IF TG_OP = 'UPDATE' THEN
    NEW.event_id := OLD.event_id;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_budget_items_touch ON eventplanner.budget_items;
CREATE TRIGGER trg_budget_items_touch BEFORE INSERT OR UPDATE ON eventplanner.budget_items
  FOR EACH ROW EXECUTE FUNCTION eventplanner.touch_finance_row();
DROP TRIGGER IF EXISTS trg_event_tickets_touch ON eventplanner.event_tickets;
CREATE TRIGGER trg_event_tickets_touch BEFORE INSERT OR UPDATE ON eventplanner.event_tickets
  FOR EACH ROW EXECUTE FUNCTION eventplanner.touch_finance_row();

-- Replace the old rules (anyone who could read or edit the event) with the budget rules.
DROP POLICY IF EXISTS budget_items_edit ON eventplanner.budget_items;
DROP POLICY IF EXISTS budget_items_read ON eventplanner.budget_items;
CREATE POLICY budget_items_read ON eventplanner.budget_items FOR SELECT TO authenticated
  USING (eventplanner_private.can_read_finance(event_id, auth.uid()));
CREATE POLICY budget_items_edit ON eventplanner.budget_items TO authenticated
  USING (eventplanner_private.can_edit_finance(event_id, auth.uid()))
  WITH CHECK (eventplanner_private.can_edit_finance(event_id, auth.uid()));

DROP POLICY IF EXISTS event_tickets_edit ON eventplanner.event_tickets;
DROP POLICY IF EXISTS event_tickets_read ON eventplanner.event_tickets;
CREATE POLICY event_tickets_read ON eventplanner.event_tickets FOR SELECT TO authenticated
  USING (eventplanner_private.can_read_finance(event_id, auth.uid()));
CREATE POLICY event_tickets_edit ON eventplanner.event_tickets TO authenticated
  USING (eventplanner_private.can_edit_finance(event_id, auth.uid()))
  WITH CHECK (eventplanner_private.can_edit_finance(event_id, auth.uid()));

GRANT SELECT, INSERT, UPDATE ON eventplanner.event_finance TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON eventplanner.budget_items, eventplanner.event_tickets TO authenticated;
GRANT ALL ON eventplanner.event_finance TO service_role;

REVOKE EXECUTE ON FUNCTION eventplanner.guard_event_finance() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION eventplanner.touch_finance_row() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION eventplanner.my_finance_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION eventplanner.my_finance_access(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION eventplanner_private.finance_restriction(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION eventplanner_private.can_read_finance(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION eventplanner_private.can_edit_finance(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION eventplanner_private.finance_restriction(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION eventplanner_private.can_read_finance(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION eventplanner_private.can_edit_finance(uuid, uuid) TO authenticated, service_role;
