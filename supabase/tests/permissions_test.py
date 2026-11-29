"""Event Planner permission tests.

Runs every check as each kind of person against a scratch copy of OTG Shared
(Supabase stand-ins + Control Centre + Asset Manager + Event Planner, plus
supabase/tests/seed.sql) and compares the result with what the rules should allow.

Usage: python3 permissions_test.py <psql connection args...>
Prints a markdown report and exits 1 if anything differs from what's expected.
"""
import json, subprocess, sys

PSQL = sys.argv[1:] or ['psql', '-h', '/tmp', '-p', '5433', '-U', 'postgres', '-d', 'shared']

P = {  # person -> user id suffix
    'Admin': 'a1', 'Lead': 'a2', 'Member': 'a3', 'Viewer': 'a4',
    'Member, edit on A': 'a5', 'Member, manage on A': 'a6', 'Event lead of A': 'a7',
    'External, view on A': 'a8', 'External, edit on A': 'a9',
    'Tile but no role': 'b1', 'Role but no tile': 'b2', 'Deactivated in CC': 'b3',
    'Deactivated in EP': 'b4', 'CC admin, no EP role': 'b5', 'Other app only': 'b6',
}
def uid(p): return '00000000-0000-0000-0000-0000000000' + P[p]
A = '20000000-0000-0000-0000-00000000000a'; B = '20000000-0000-0000-0000-00000000000b'
O = '10000000-0000-0000-0000-0000000000a0'; S = '10000000-0000-0000-0000-0000000000b0'; M = '10000000-0000-0000-0000-0000000000c0'

STAFF = {'Admin', 'Lead', 'Member', 'Viewer', 'Member, edit on A', 'Member, manage on A', 'Event lead of A'}
EXT = {'External, view on A', 'External, edit on A'}
READ_A = STAFF | EXT
READ_B = STAFF
MANAGE_A = {'Admin', 'Member, manage on A', 'Event lead of A'}
EDIT_A = MANAGE_A | {'Member, edit on A', 'External, edit on A'}
CREATORS = STAFF - {'Viewer'}
OPS_MANAGERS = {'Admin', 'Lead'}
MEMBERS = READ_A | {'Tile but no role', 'CC admin, no EP role'}  # may open Event Planner at all
NOBODY = set()
ALL = set(P)

def visible(p, area):
    if area == O: return p in READ_A
    if area == S: return p in STAFF or p in MANAGE_A
    return p in MANAGE_A

def n_values(p):  # field values containing "secretword" a person can find
    return sum(visible(p, a) for a in (O, S, M)) + (p in READ_B)
def n_docs(p): return sum(visible(p, a) for a in (O, S, M))

COMPLETED = f"update eventplanner.events set stage='completed' where id='{A}';"
DIRECTORY = "insert into eventplanner.directory_contacts (name, organisation) values ('Sam Security', 'Acme Security');"
ARCHIVED = COMPLETED + f" update eventplanner.events set stage='archived' where id='{A}';"
BUDGET = (f"insert into eventplanner.budget_items (event_id, kind, label, estimated) values ('{A}', 'cost', 'Fencing', 1000), ('{B}', 'cost', 'Toilets', 500);"
          f" insert into eventplanner.event_tickets (event_id, name, price, capacity, sold) values ('{A}', 'Adult', 45, 1000, 10);"
          f" insert into eventplanner.event_finance (event_id, budget_source_url) values ('{A}', 'https://example.com/budget');")
MANAGERS_BUDGET = BUDGET + f" update eventplanner.event_finance set restricted_to='managers' where event_id='{A}';"
ASSIGN = (f"insert into eventplanner.event_area_meta (event_id, area_id, responsible_user_id) values ('{A}', '{O}', '{uid('External, view on A')}'),"
          f" ('{A}', '{S}', '{uid('External, edit on A')}'), ('{A}', '{M}', '{uid('Member, manage on A')}');")
ASSIGNED = {'External, view on A', 'Member, manage on A'}  # External, edit on A can't read the staff-only area, so isn't told
REVIEWED = (f"insert into eventplanner.event_area_meta (event_id, area_id, responsible_user_id, reviewed_at) values ('{A}', '{O}', '{uid('Member, edit on A')}', now() - interval '1 day');"
            f" update eventplanner.event_field_values set value_text='open secretword changed' where event_id='{A}' and section_id='{O}';")
DUE = (f"insert into eventplanner.event_area_meta (event_id, area_id, responsible_user_id, review_due) values ('{A}', '{O}', '{uid('Member')}', current_date - 2), ('{A}', '{S}', '{uid('External, view on A')}', current_date + 1);"
       f" set local role service_role; do $$ begin perform eventplanner.queue_review_reminders(); end $$; reset role;")
AM = '40000000-0000-0000-0000-000000000001'
ASSETS = ("insert into assetmanager.categories (id, name, slug, prefix) values ('40000000-0000-0000-0000-0000000000c1', 'Fencing', 'fencing', 'FEN');"
          f" insert into assetmanager.events (id, name) values ('{AM}', 'Event A bump-in');"
          " insert into assetmanager.locations (id, name) values ('40000000-0000-0000-0000-0000000000b1', 'Warehouse');"
          " insert into assetmanager.inventory_items (id, inventory_code, name, category_id, current_location_id, storage_location_id) values ('40000000-0000-0000-0000-0000000000a1', 'FEN-001', 'Crowd barrier', '40000000-0000-0000-0000-0000000000c1', '40000000-0000-0000-0000-0000000000b1', '40000000-0000-0000-0000-0000000000b1');"
          f" insert into assetmanager.event_items (event_id, item_id, quantity) values ('{AM}', '40000000-0000-0000-0000-0000000000a1', 40);")
LINKED = ASSETS + f" insert into eventplanner.event_asset_links (event_id, asset_event_id) values ('{A}', '{AM}');"
TOKEN = 'test-share-token-abcdefghijklmnop'
SHARED = f"insert into eventplanner.event_share_links (id, event_id, token_hash, label, expires_at) values ('50000000-0000-0000-0000-000000000001', '{A}', encode(extensions.digest('{TOKEN}', 'sha256'), 'hex'), 'Supplier pack', now() + interval '30 days');"
AS_ANON = "do $$ begin perform set_config('role', 'anon', true); end $$; "
SHARED_SECRETS = f"select count(*) from jsonb_array_elements(eventplanner.shared_event('{TOKEN}')->'values') v where v->>'value_text' ilike '%secretword%'"
FIN_READ_A = STAFF  # staff and managers of A; external stakeholders never
FIN_EDIT_A = EDIT_A - EXT

CHECKS = [
 # (group, label, sql, expected: set of people allowed, or function person -> expected count)
 ('Events', 'See Event A', f"select count(*) from eventplanner.events where id='{A}'", READ_A),
 ('Events', 'See Event B', f"select count(*) from eventplanner.events where id='{B}'", READ_B),
 ('Events', 'Create an event', "insert into eventplanner.events (name, created_by, proposed_date) values ('New', auth.uid(), '2027-05-01') returning 1", CREATORS),
 ('Events', 'Create an event with no start date', "insert into eventplanner.events (name, created_by) values ('New', auth.uid()) returning 1", NOBODY),
 ('Events', 'Create an "Untitled event"', "insert into eventplanner.events (name, created_by, proposed_date) values ('Untitled event', auth.uid(), '2027-05-01') returning 1", NOBODY),
 ('Events', 'Change Event A details', f"update eventplanner.events set name='x' where id='{A}' returning 1", MANAGE_A),
 ('Events', 'Change Event A\'s lead', f"update eventplanner.events set lead_user_id='{uid('Member')}' where id='{A}' returning 1", {'Admin'}),
 ('Events', 'Delete Event A', f"delete from eventplanner.events where id='{A}' returning 1", {'Admin'}),
 ('Events', 'Event directory for other apps (count)', "select count(*) from eventplanner.event_directory()",
   lambda p: 0 if p == 'Deactivated in CC' else 1 if p in EXT else 2),
 ('Areas', 'Read open area (A)', f"select count(*) from eventplanner.event_field_values where event_id='{A}' and section_id='{O}'", lambda p: int(visible(p, O))),
 ('Areas', 'Read staff-only area (A)', f"select count(*) from eventplanner.event_field_values where event_id='{A}' and section_id='{S}'", lambda p: int(visible(p, S))),
 ('Areas', 'Read managers-only area (A)', f"select count(*) from eventplanner.event_field_values where event_id='{A}' and section_id='{M}'", lambda p: int(visible(p, M))),
 ('Areas', 'Edit open area (A)', f"update eventplanner.event_field_values set value_text='x' where event_id='{A}' and section_id='{O}' returning 1", EDIT_A),
 ('Areas', 'Edit staff-only area (A)', f"update eventplanner.event_field_values set value_text='x' where event_id='{A}' and section_id='{S}' returning 1", EDIT_A & STAFF),
 ('Areas', 'Edit managers-only area (A)', f"update eventplanner.event_field_values set value_text='x' where event_id='{A}' and section_id='{M}' returning 1", MANAGE_A),
 ('Areas', 'Edit Event B', f"update eventplanner.event_field_values set value_text='x' where event_id='{B}' returning 1", {'Admin'}),
 ('Areas', 'Change who can see an area', f"insert into eventplanner.event_area_meta (event_id, area_id, restricted_to) values ('{A}','{O}','managers') returning 1", {'Admin'}),
 ('Areas', 'Mark open area reviewed (A)', f"insert into eventplanner.event_area_meta (event_id, area_id, reviewed_at, reviewed_by) values ('{A}','{O}', now(), auth.uid()) returning 1", EDIT_A),
 ('History', 'Change history visible on A (entries)', f"select count(*) from eventplanner.event_changes where event_id='{A}'", lambda p: sum(visible(p, a) for a in (O, S, M))),
 ('History', 'Write a history entry directly', f"insert into eventplanner.event_changes (event_id, change_kind, summary) values ('{A}','value','fake') returning 1", NOBODY),
 ('Search', 'Search field values ("secretword")', "select count(*) from eventplanner.search_event_values('secretword')", n_values),
 ('Search', 'Search inside files ("secretword")', "select count(*) from eventplanner.search_document_text('secretword')", n_docs),
 ('Files', 'Open file in open area (A)', f"select count(*) from storage.objects where bucket_id='eventplanner-files' and name like '{A}/{O}/%'", lambda p: int(visible(p, O))),
 ('Files', 'Open file in staff-only area (A)', f"select count(*) from storage.objects where bucket_id='eventplanner-files' and name like '{A}/{S}/%'", lambda p: int(visible(p, S))),
 ('Files', 'Open file in managers-only area (A)', f"select count(*) from storage.objects where bucket_id='eventplanner-files' and name like '{A}/{M}/%'", lambda p: int(visible(p, M))),
 ('Files', 'Open file in Event B', f"select count(*) from storage.objects where bucket_id='eventplanner-files' and name like '{B}/%'", lambda p: int(p in READ_B)),
 ('Files', 'Upload to open area (A)', f"insert into storage.objects (bucket_id,name) values ('eventplanner-files','{A}/{O}/new.pdf') returning 1", EDIT_A),
 ('Files', 'Upload to managers-only area (A)', f"insert into storage.objects (bucket_id,name) values ('eventplanner-files','{A}/{M}/new.pdf') returning 1", MANAGE_A),
 ('Files', 'Upload to Event B', f"insert into storage.objects (bucket_id,name) values ('eventplanner-files','{B}/{O}/new.pdf') returning 1", {'Admin'}),
 ('Ops plans', 'Read company SOPs', "select count(*) from eventplanner.ops_documents where event_id is null", lambda p: int(p in STAFF)),
 ('Ops plans', "Read Event A's plan", f"select count(*) from eventplanner.ops_documents where event_id='{A}'", lambda p: int(p in READ_A)),
 ('Ops plans', 'Search plans ("secretword")', "select count(*) from eventplanner.search_ops_documents('secretword', null, true)", lambda p: int(p in STAFF) + int(p in READ_A)),
 ('Ops plans', 'Open company SOP file', "select count(*) from storage.objects where bucket_id='eventplanner-ops-plans' and name like 'sop/%'", lambda p: int(p in STAFF)),
 ('Ops plans', 'Upload a company SOP', "insert into storage.objects (bucket_id,name) values ('eventplanner-ops-plans','sop/new.pdf') returning 1", OPS_MANAGERS),
 ('Ops plans', "Upload Event A's plan", f"insert into storage.objects (bucket_id,name) values ('eventplanner-ops-plans','events/{A}/new.pdf') returning 1", OPS_MANAGERS | MANAGE_A),
 ('Ops plans', 'Read categories', "select count(*) from eventplanner.ops_categories", lambda p: 9 if p in STAFF else 0),  # 8 main categories (R19) + 1 seeded
 ('Ops plans', 'Add a category', "insert into eventplanner.ops_categories (name) values ('Crowd modelling') returning 1", OPS_MANAGERS),
 ('Template', 'Read the template', "select count(*) from eventplanner.template_sections", lambda p: 4 if p in MEMBERS else 0),  # 3 seeded + Site Information (R10)
 ('Template', 'Change the template', f"update eventplanner.template_sections set title='x' where id='{O}' returning 1", {'Admin'}),
 ('People', 'See names (profiles)', "select count(*) > 0 from eventplanner.profiles", lambda p: 't' if p in MEMBERS else 'f'),
 ('People', 'Give someone the Admin role', f"insert into eventplanner.user_roles (user_id, role) values ('{uid('Tile but no role')}','admin') returning 1", {'Admin'}),
 ('People', 'Assign someone to Event A', f"insert into eventplanner.event_members (event_id, user_id, access_level) values ('{A}','{uid('Tile but no role')}','view') returning 1", MANAGE_A),
 ('People', 'Reactivate / deactivate yourself', "update eventplanner.profiles set is_active = true where id = auth.uid() returning 1", NOBODY),
 ('People', 'Open Event Planner (ensure_member)', "select eventplanner.ensure_member()", lambda p: 't' if p in MEMBERS else 'f'),
 # R5: lifecycle status and archiving (Event A archived by the setup step)
 ('Archive', 'Archive Event A while Draft', f"update eventplanner.events set stage='archived' where id='{A}' returning 1", NOBODY),
 ('Archive', 'Archive Event A once Completed', f"update eventplanner.events set stage='archived' where id='{A}' returning 1", MANAGE_A, COMPLETED),
 ('Archive', 'See archived Event A', f"select count(*) from eventplanner.events where id='{A}'", READ_A, ARCHIVED),
 ('Archive', 'Restore archived Event A', f"update eventplanner.events set stage='completed' where id='{A}' returning 1", MANAGE_A, ARCHIVED),
 ('Archive', 'Rename archived Event A', f"update eventplanner.events set name='x' where id='{A}' returning 1", NOBODY, ARCHIVED),
 ('Archive', 'Read archived A (open area)', f"select count(*) from eventplanner.event_field_values where event_id='{A}' and section_id='{O}'", lambda p: int(visible(p, O)), ARCHIVED),
 ('Archive', 'Edit archived A (open area)', f"update eventplanner.event_field_values set value_text='x' where event_id='{A}' and section_id='{O}' returning 1", NOBODY, ARCHIVED),
 ('Archive', 'Upload file to archived A', f"insert into storage.objects (bucket_id,name) values ('eventplanner-files','{A}/{O}/new.pdf') returning 1", NOBODY, ARCHIVED),
 ('Archive', 'Assign someone to archived A', f"insert into eventplanner.event_members (event_id, user_id, access_level) values ('{A}','{uid('Tile but no role')}','view') returning 1", NOBODY, ARCHIVED),
 ('Archive', 'Mark archived A reviewed', f"insert into eventplanner.event_area_meta (event_id, area_id, reviewed_at, reviewed_by) values ('{A}','{O}', now(), auth.uid()) returning 1", NOBODY, ARCHIVED),
 ('Archive', "Upload archived A's plan", f"insert into storage.objects (bucket_id,name) values ('eventplanner-ops-plans','events/{A}/new.pdf') returning 1", NOBODY, ARCHIVED),
 ('Archive', 'All-events search skips archived A', "select count(*) from eventplanner.search_event_values('secretword')", lambda p: int(p in READ_B), ARCHIVED),
 ('Archive', 'Search inside archived A still works', f"select count(*) from eventplanner.search_event_values('secretword', '{A}')", lambda p: sum(visible(p, a) for a in (O, S, M)), ARCHIVED),
 ('Archive', 'All-events plan search skips archived A', "select count(*) from eventplanner.search_ops_documents('secretword', null, true)", lambda p: int(p in STAFF), ARCHIVED),
 ('Directory', 'See the contacts directory', "select count(*) from eventplanner.directory_contacts", lambda p: int(p in STAFF), DIRECTORY),
 ('Directory', 'Add a contact', "insert into eventplanner.directory_contacts (name, phone) values ('Jo Supplier', '0412 345 678') returning 1", CREATORS),
 ('Directory', 'Change a contact', "update eventplanner.directory_contacts set phone='0400 000 000' returning 1", CREATORS, DIRECTORY),
 ('Directory', 'Delete a contact', "delete from eventplanner.directory_contacts returning 1", {'Admin'}, DIRECTORY),
 ('Copy', 'Copy Event A to a new event', f"do $$ begin perform set_config('t.copy', eventplanner.copy_event('{A}', 'Event A 2028', '2028-02-24')::text, true); end $$; select 1", lambda p: 1 if p in CREATORS & READ_A else 'blocked'),
 ('Copy', 'Copy Event B (no access for some)', f"do $$ begin perform eventplanner.copy_event('{B}', 'Event B 2028', '2028-03-10'); end $$; select 1", lambda p: 1 if p in CREATORS & READ_B else 'blocked'),
 ('Copy', 'Copied information only from areas they can read', f"do $$ begin perform set_config('t.copy', eventplanner.copy_event('{A}', 'Event A 2028', '2028-02-24')::text, true); end $$; select count(*) from eventplanner.event_field_values where event_id = current_setting('t.copy')::uuid and value_text ilike '%secretword%'",
   lambda p: sum(visible(p, a) for a in (O, S, M)) if p in CREATORS & READ_A else 'blocked'),
 ('Copy', 'Copy is a Draft led by the person copying', f"do $$ begin perform set_config('t.copy', eventplanner.copy_event('{A}', 'Event A 2028', '2028-02-24')::text, true); end $$; select count(*) from eventplanner.events where id = current_setting('t.copy')::uuid and stage = 'draft' and lead_user_id = auth.uid()",
   lambda p: 1 if p in CREATORS & READ_A else 'blocked'),
 ('Copy', 'Copy keeps a per-event area restriction', f"do $$ begin perform set_config('t.copy', eventplanner.copy_event('{A}', 'Event A 2028', '2028-02-24')::text, true); end $$; select count(*) from eventplanner.event_area_meta where event_id = current_setting('t.copy')::uuid and area_id = '{O}' and restricted_to = 'managers'",
   lambda p: 1 if p in CREATORS & READ_A else 'blocked', f"insert into eventplanner.event_area_meta (event_id, area_id, restricted_to) values ('{A}', '{O}', 'managers');"),
 ('Budget', 'See Event A budget lines', f"select count(*) from eventplanner.budget_items where event_id='{A}'", FIN_READ_A, BUDGET),
 ('Budget', 'See Event A ticket tiers', f"select count(*) from eventplanner.event_tickets where event_id='{A}'", FIN_READ_A, BUDGET),
 ('Budget', 'See Event A source links', f"select count(*) from eventplanner.event_finance where event_id='{A}'", FIN_READ_A, BUDGET),
 ('Budget', 'See Event B budget lines', f"select count(*) from eventplanner.budget_items where event_id='{B}'", READ_B, BUDGET),
 ('Budget', 'Add a budget line to A', f"insert into eventplanner.budget_items (event_id, label, estimated) values ('{A}', 'Security', 2000) returning 1", FIN_EDIT_A),
 ('Budget', 'Change a budget line on A', f"update eventplanner.budget_items set actual=1200 where event_id='{A}' returning 1", FIN_EDIT_A, BUDGET),
 ('Budget', 'Delete a budget line on A', f"delete from eventplanner.budget_items where event_id='{A}' returning 1", FIN_EDIT_A, BUDGET),
 ('Budget', 'Add a ticket tier to A', f"insert into eventplanner.event_tickets (event_id, name, price) values ('{A}', 'Child', 20) returning 1", FIN_EDIT_A),
 ('Budget', 'Change tickets sold on A', f"update eventplanner.event_tickets set sold=50 where event_id='{A}' returning 1", FIN_EDIT_A, BUDGET),
 ('Budget', 'Change the budget spreadsheet link', f"update eventplanner.event_finance set budget_source_url='https://example.com/v2' where event_id='{A}' returning 1", FIN_EDIT_A, BUDGET),
 ('Budget', 'Make A budget managers only', f"update eventplanner.event_finance set restricted_to='managers' where event_id='{A}' returning 1", MANAGE_A, BUDGET),
 ('Budget', 'Managers only: see A budget lines', f"select count(*) from eventplanner.budget_items where event_id='{A}'", MANAGE_A, MANAGERS_BUDGET),
 ('Budget', 'Managers only: see A ticket tiers', f"select count(*) from eventplanner.event_tickets where event_id='{A}'", MANAGE_A, MANAGERS_BUDGET),
 ('Budget', 'Managers only: change a budget line', f"update eventplanner.budget_items set actual=1 where event_id='{A}' returning 1", MANAGE_A, MANAGERS_BUDGET),
 ('Budget', 'Archived: add a budget line', f"insert into eventplanner.budget_items (event_id, label) values ('{A}', 'x') returning 1", NOBODY, ARCHIVED),
 ('Budget', 'Archived: still see the budget', f"select count(*) from eventplanner.budget_items where event_id='{A}'", FIN_READ_A, BUDGET + ARCHIVED),
 ('Budget', 'What the app shows for A', f"select eventplanner.my_finance_access('{A}')", lambda p: 'edit' if p in FIN_EDIT_A else 'read' if p in FIN_READ_A else 'none'),
 ('Notify', 'Told when made responsible (only for areas they can read)', "select count(*) from eventplanner.my_notifications()", ASSIGNED, ASSIGN),
 ('Notify', 'See only my own notifications', "select count(*) from eventplanner.notifications where user_id <> auth.uid()", lambda p: 0, ASSIGN),
 ('Notify', 'Add a notification directly', f"insert into eventplanner.notifications (user_id, kind, event_id, title, dedupe_key) values (auth.uid(), 'assigned', '{A}', 'x', 'x') returning 1", NOBODY),
 ('Notify', 'Mark all my notifications read', "select eventplanner.mark_notifications_read()", ASSIGNED, ASSIGN),
 ('Notify', 'Told when a reviewed area changes', "select count(*) from eventplanner.my_notifications() where kind = 'changed_since_review'", {'Member, edit on A'}, REVIEWED),
 ('Notify', 'Told about overdue and due reviews', "select count(*) from eventplanner.my_notifications() where kind in ('review_due','review_overdue')", {'Member'}, DUE),
 ('Notify', 'Run the review reminders', "select eventplanner.queue_review_reminders()", lambda p: 'blocked'),
 ('Notify', "Read someone's weekly digest", f"select count(*) from eventplanner.digest_items('{uid('Member')}')", lambda p: 'blocked', DUE),
 ('Notify', 'Change my email settings', "insert into eventplanner.notification_prefs (user_id, email_weekly) values (auth.uid(), false) returning 1", ALL),
 ('Notify', "Change someone else's email settings", f"insert into eventplanner.notification_prefs (user_id, email_weekly) values ('{uid('Lead')}', false) returning 1", {'Lead'}),
 ('Apps', 'See Asset Manager jobs to link', "select count(*) from eventplanner.asset_manager_events()", STAFF, ASSETS),
 ('Apps', 'Link Event A to its Asset Manager job', f"insert into eventplanner.event_asset_links (event_id, asset_event_id) values ('{A}', '{AM}') returning 1", MANAGE_A, ASSETS),
 ('Apps', 'Remove the Asset Manager link', f"delete from eventplanner.event_asset_links where event_id='{A}' returning 1", MANAGE_A, LINKED),
 ('Apps', 'See that Event A is linked', f"select count(*) from eventplanner.event_asset_links where event_id='{A}'", READ_A, LINKED),
 ('Apps', "See Event A's equipment", f"select count(*) from eventplanner.event_equipment('{A}')", STAFF, LINKED),
 ('Apps', 'Find the event from the Asset Manager job', f"select count(*) from (select eventplanner.event_for_asset_event('{AM}') x) t where x is not null", READ_A, LINKED),
 ('Share', 'Make a share link for Event A', f"select count(*) from eventplanner.create_share_link('{A}', 'Supplier pack', 30)", lambda p: 1 if p in MANAGE_A else 'blocked'),
 ('Share', "See Event A's share links", f"select count(*) from eventplanner.event_share_links where event_id='{A}'", MANAGE_A, SHARED),
 ('Share', 'Turn off a share link', "select eventplanner.revoke_share_link('50000000-0000-0000-0000-000000000001')", lambda p: 't' if p in MANAGE_A else 'f', SHARED),
 ('Share', 'Change a share link directly', "update eventplanner.event_share_links set expires_at = now() + interval '5 years' returning 1", NOBODY, SHARED),
 ('Share', 'Link shows only the open area (signed in)', SHARED_SECRETS, lambda p: 1, SHARED),
 ('Share', 'Link shows only the open area (not signed in)', AS_ANON + SHARED_SECRETS, lambda p: 1, SHARED),
 ('Share', 'Link limited to staff and managers areas shows nothing', SHARED_SECRETS, lambda p: 0, SHARED + f" update eventplanner.event_share_links set area_ids = array['{S}','{M}']::uuid[];"),
 ('Share', 'Turned-off link shows nothing', f"select count(*) from (select eventplanner.shared_event('{TOKEN}') x) t where x is not null", lambda p: 0, SHARED + " update eventplanner.event_share_links set revoked_at = now();"),
 ('Share', 'Expired link shows nothing', f"select count(*) from (select eventplanner.shared_event('{TOKEN}') x) t where x is not null", lambda p: 0, SHARED + " update eventplanner.event_share_links set expires_at = now() - interval '1 minute';"),
 ('Share', 'Archived event: link shows nothing', f"select count(*) from (select eventplanner.shared_event('{TOKEN}') x) t where x is not null", lambda p: 0, SHARED + ARCHIVED),
 ('Share', 'Wrong secret shows nothing', "select count(*) from (select eventplanner.shared_event('test-share-token-wrongwrongwrong') x) t where x is not null", lambda p: 0, SHARED),
 ('Share', 'Link never includes files', f"select count(*) from jsonb_array_elements(eventplanner.shared_event('{TOKEN}')->'values') v where v->>'kind' = 'files'", lambda p: 0, SHARED + f" insert into eventplanner.event_field_values (event_id, section_id, field_key, kind, value_links) values ('{A}', '{O}', 'docs', 'files', '[{{\"path\": \"x.pdf\"}}]');"),
 ('Copy', 'Copy needs a name and start date', f"do $$ begin perform eventplanner.copy_event('{A}', 'Untitled event', '2028-02-24'); end $$; select 1", lambda p: 'blocked'),
]

def run(person, sql, setup=''):
    claims = json.dumps({'sub': uid(person), 'role': 'authenticated'})
    script = f"begin; {setup} set local role authenticated; set local request.jwt.claims = '{claims}'; {sql}; rollback;"
    p = subprocess.run(PSQL + ['-X', '-q', '-tA'], input=script, capture_output=True, text=True)
    if p.returncode or 'ERROR' in p.stderr:
        return 'blocked'
    out = [l for l in p.stdout.split('\n') if l.strip()]
    if sql.lstrip().startswith('select'):
        return out[0] if out else '?'
    if sql.lstrip().startswith('do '):  # a DO block, then a select that reports the result
        return out[-1] if out else '?'
    return 'allowed' if out else 'blocked'

def expected(exp, person, sql):
    if callable(exp): return str(exp(person))
    if sql.lstrip().startswith('select'): return '1' if person in exp else '0'
    return 'allowed' if person in exp else 'blocked'

people = list(P)
fails = 0; total = 0
print('| Group | Check | ' + ' | '.join(people) + ' |')
print('|---|---|' + '---|' * len(people))
for group, label, sql, exp, *setup in CHECKS:
    cells = []
    for person in people:
        got, want = run(person, sql, *setup), expected(exp, person, sql)
        total += 1
        short = {'allowed': '✅', 'blocked': '⛔', 't': '✅', 'f': '⛔'}.get(got, got)
        if got != want:
            fails += 1
            cells.append(f'**{short} (expected {want})**')
        else:
            cells.append(short)
    print(f'| {group} | {label} | ' + ' | '.join(cells) + ' |')
print(f'\n{total - fails} of {total} checks match the rules.' + (f' {fails} DIFFER.' if fails else ''))
sys.exit(1 if fails else 0)
