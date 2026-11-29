-- R25: read-only share links for external stakeholders.
--
-- People who manage an event (and admins) can make a link that shows the
-- event brief to anyone who has it, without signing in. A link:
--   * never shows staff-only or managers-only areas, files, budgets, history
--     or anything else outside the brief, even if the area is chosen;
--   * can be limited to chosen areas;
--   * expires (7, 30 or 90 days) and can be turned off at any time;
--   * stops working when the event is archived.
-- Only a fingerprint (SHA-256) of each link's secret is stored, so a link
-- can't be rebuilt from the database.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS eventplanner.event_share_links (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id uuid NOT NULL REFERENCES eventplanner.events(id) ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE,
    label text NOT NULL CHECK (btrim(label) <> ''),
    area_ids uuid[],
    expires_at timestamptz NOT NULL,
    created_by uuid DEFAULT auth.uid(),
    created_by_name text,
    created_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    revoked_by uuid,
    last_viewed_at timestamptz,
    view_count integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS event_share_links_event_idx ON eventplanner.event_share_links (event_id);

ALTER TABLE eventplanner.event_share_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_share_links_read ON eventplanner.event_share_links;
CREATE POLICY event_share_links_read ON eventplanner.event_share_links FOR SELECT TO authenticated
  USING (eventplanner_private.manages_event(event_id, auth.uid()));
-- Changes go through the functions below only.
GRANT SELECT ON eventplanner.event_share_links TO authenticated;
GRANT ALL ON eventplanner.event_share_links TO service_role;

CREATE OR REPLACE FUNCTION eventplanner_private.share_token_hash(_token text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ SELECT encode(extensions.digest(convert_to(_token, 'UTF8'), 'sha256'), 'hex') $$;

-- Makes a link and returns its secret once (it can't be shown again).
CREATE OR REPLACE FUNCTION eventplanner.create_share_link(_event_id uuid, _label text, _days integer DEFAULT 30, _area_ids uuid[] DEFAULT NULL)
RETURNS TABLE (id uuid, token text, expires_at timestamptz)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
DECLARE
  t text := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
  new_id uuid;
  exp timestamptz := now() + make_interval(days => LEAST(GREATEST(COALESCE(_days, 30), 1), 90));
BEGIN
  IF NOT eventplanner_private.can_manage_event(_event_id, auth.uid()) THEN
    RAISE EXCEPTION 'Only people who manage this event can share it' USING ERRCODE = '42501';
  END IF;
  INSERT INTO eventplanner.event_share_links (event_id, token_hash, label, area_ids, expires_at, created_by, created_by_name)
  VALUES (_event_id, eventplanner_private.share_token_hash(t), COALESCE(NULLIF(btrim(_label), ''), 'Shared link'),
          NULLIF(_area_ids, '{}'), exp, auth.uid(), eventplanner_private.person_name(auth.uid()))
  RETURNING event_share_links.id INTO new_id;
  RETURN QUERY SELECT new_id, t, exp;
END;
$$;

CREATE OR REPLACE FUNCTION eventplanner.revoke_share_link(_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
BEGIN
  UPDATE eventplanner.event_share_links SET revoked_at = now(), revoked_by = auth.uid()
  WHERE id = _id AND revoked_at IS NULL AND eventplanner_private.manages_event(event_id, auth.uid());
  RETURN FOUND;
END;
$$;

-- What a share link shows. Anyone with a working link can call this, signed in or not.
CREATE OR REPLACE FUNCTION eventplanner.shared_event(_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'eventplanner'
    AS $$
DECLARE
  l eventplanner.event_share_links%ROWTYPE;
  e eventplanner.events%ROWTYPE;
  areas uuid[];
BEGIN
  IF _token IS NULL OR length(_token) < 20 THEN RETURN NULL; END IF;
  SELECT * INTO l FROM eventplanner.event_share_links WHERE token_hash = eventplanner_private.share_token_hash(_token);
  IF NOT FOUND OR l.revoked_at IS NOT NULL OR l.expires_at < now() OR eventplanner_private.is_archived(l.event_id) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO e FROM eventplanner.events WHERE id = l.event_id;

  -- Open areas only: anything restricted to staff or managers is never shared.
  SELECT array_agg(s.id) INTO areas FROM eventplanner.template_sections s
  WHERE s.parent_id IS NULL AND s.is_active
    AND (l.area_ids IS NULL OR s.id = ANY (l.area_ids))
    AND eventplanner_private.area_restriction(l.event_id, s.id) IS NULL;
  areas := COALESCE(areas, '{}');

  UPDATE eventplanner.event_share_links SET last_viewed_at = now(), view_count = view_count + 1 WHERE id = l.id;

  RETURN jsonb_build_object(
    'event', jsonb_build_object('id', e.id, 'name', e.name, 'proposed_date', e.proposed_date, 'end_date', e.end_date,
                                'location', e.location, 'stage', e.stage::text, 'template_variant', e.template_variant),
    'link', jsonb_build_object('label', l.label, 'expires_at', l.expires_at),
    'sections', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM eventplanner.template_sections s
                          WHERE s.id = ANY (areas) OR s.parent_id = ANY (areas)), '[]'),
    'fields', COALESCE((SELECT jsonb_agg(to_jsonb(f)) FROM eventplanner.template_fields f
                        JOIN eventplanner.template_sections s ON s.id = f.section_id
                        WHERE (s.id = ANY (areas) OR s.parent_id = ANY (areas)) AND f.kind <> 'files'), '[]'),
    'extras', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM eventplanner.event_section_extras x
                        WHERE x.event_id = l.event_id AND x.parent_section_id = ANY (areas)), '[]'),
    'custom_fields', COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM eventplanner.event_custom_fields c
                               WHERE c.event_id = l.event_id AND c.kind <> 'files'
                                 AND eventplanner_private.area_of(c.section_id, c.extra_section_id) = ANY (areas)), '[]'),
    'values', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                          'section_id', v.section_id, 'extra_section_id', v.extra_section_id, 'field_key', v.field_key,
                          'kind', v.kind, 'value_text', v.value_text, 'value_kv', v.value_kv, 'value_links', v.value_links,
                          'value_table', v.value_table, 'not_applicable', v.not_applicable))
                        FROM eventplanner.event_field_values v
                        WHERE v.event_id = l.event_id AND v.kind <> 'files'
                          AND eventplanner_private.area_of(v.section_id, v.extra_section_id) = ANY (areas)), '[]')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION eventplanner_private.share_token_hash(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION eventplanner.create_share_link(uuid, text, integer, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION eventplanner.create_share_link(uuid, text, integer, uuid[]) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION eventplanner.revoke_share_link(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION eventplanner.revoke_share_link(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION eventplanner.shared_event(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eventplanner.shared_event(text) TO anon, authenticated, service_role;
