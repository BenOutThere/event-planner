-- R24: one event, many apps.
--
-- The Event Planner event ID is the shared event ID: the Control Centre's
-- New Event form already creates each edition's Event Planner event with it.
-- Other OTG apps link to an event by that ID.
--
-- Asset Manager: an event can be linked to its Asset Manager job, and the
-- event then shows the equipment booked for it (read-only; Asset Manager stays
-- where equipment is booked and moved). Nothing in Asset Manager changes.
--
-- Who sees what: everyone who can read the event sees that it's linked;
-- the equipment list is for OTG staff and people who manage the event.
-- People who manage the event (and admins) set or remove the link.

CREATE TABLE IF NOT EXISTS eventplanner.event_asset_links (
    event_id uuid PRIMARY KEY REFERENCES eventplanner.events(id) ON DELETE CASCADE,
    asset_event_id uuid NOT NULL UNIQUE,
    linked_by uuid DEFAULT auth.uid(),
    linked_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE eventplanner.event_asset_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_asset_links_read ON eventplanner.event_asset_links;
CREATE POLICY event_asset_links_read ON eventplanner.event_asset_links FOR SELECT TO authenticated
  USING (eventplanner_private.can_read_event(event_id, auth.uid()));
DROP POLICY IF EXISTS event_asset_links_write ON eventplanner.event_asset_links;
CREATE POLICY event_asset_links_write ON eventplanner.event_asset_links TO authenticated
  USING (eventplanner_private.can_manage_event(event_id, auth.uid()))
  WITH CHECK (eventplanner_private.can_manage_event(event_id, auth.uid()));
GRANT SELECT, INSERT, UPDATE, DELETE ON eventplanner.event_asset_links TO authenticated;
GRANT ALL ON eventplanner.event_asset_links TO service_role;

-- Asset Manager jobs to choose from (staff only), with any event already linked.
CREATE OR REPLACE FUNCTION eventplanner.asset_manager_events()
RETURNS TABLE (id uuid, name text, venue text, start_date date, end_date date, status text, linked_event_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT a.id, a.name, a.venue, a.start_date, a.end_date, a.status::text, l.event_id
  FROM assetmanager.events a
  LEFT JOIN eventplanner.event_asset_links l ON l.asset_event_id = a.id
  WHERE eventplanner_private.is_staff(auth.uid()) AND a.status::text <> 'archived'
  ORDER BY a.start_date DESC NULLS LAST, a.name
$$;

-- The linked Asset Manager job and its equipment, for people who can see it.
CREATE OR REPLACE FUNCTION eventplanner.event_equipment(_event_id uuid)
RETURNS TABLE (asset_event_id uuid, asset_event_name text, item_id uuid, item_name text, inventory_code text, category text, quantity integer, status text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT a.id, a.name, i.id, i.name, i.inventory_code, c.name, ei.quantity, ei.status::text
  FROM eventplanner.event_asset_links l
  JOIN assetmanager.events a ON a.id = l.asset_event_id
  LEFT JOIN assetmanager.event_items ei ON ei.event_id = a.id
  LEFT JOIN assetmanager.inventory_items i ON i.id = ei.item_id
  LEFT JOIN assetmanager.categories c ON c.id = i.category_id
  WHERE l.event_id = _event_id
    AND eventplanner_private.can_read_event(_event_id, auth.uid())
    AND (eventplanner_private.is_staff(auth.uid()) OR eventplanner_private.manages_event(_event_id, auth.uid()))
  ORDER BY c.name NULLS LAST, i.name
$$;

-- For other apps: which Event Planner event an Asset Manager job belongs to.
CREATE OR REPLACE FUNCTION eventplanner.event_for_asset_event(_asset_event_id uuid) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT l.event_id FROM eventplanner.event_asset_links l
  WHERE l.asset_event_id = _asset_event_id AND eventplanner_private.can_read_event(l.event_id, auth.uid())
$$;

REVOKE EXECUTE ON FUNCTION eventplanner.asset_manager_events() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION eventplanner.event_equipment(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION eventplanner.event_for_asset_event(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION eventplanner.asset_manager_events() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION eventplanner.event_equipment(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION eventplanner.event_for_asset_event(uuid) TO authenticated, service_role;
