-- Task 004: release dates/version visibility. Every fixture and ledger effect rolls back.
begin;
select set_config('catalog_test.owner', gen_random_uuid()::text, true);
select set_config('catalog_test.stranger', gen_random_uuid()::text, true);
select set_config('catalog_test.org', 'ORG-CATALOG-TEST-' || gen_random_uuid()::text, true);
select set_config('catalog_test.dataset', 'DS-CATALOG-TEST-' || gen_random_uuid()::text, true);
select set_config('catalog_test.draft', 'DS-CATALOG-DRAFT-' || gen_random_uuid()::text, true);
select set_config('catalog_test.file', gen_random_uuid()::text, true);
select set_config('catalog_test.pending_file', gen_random_uuid()::text, true);

insert into auth.users (id, email) values
  (current_setting('catalog_test.owner')::uuid, 'catalog-owner@example.invalid'),
  (current_setting('catalog_test.stranger')::uuid, 'catalog-stranger@example.invalid');
insert into public.organizations (id, type, name) values (current_setting('catalog_test.org'), 'company', 'Catalog release test');
insert into public.profiles (user_id, name, organization_id, role, is_verified)
select current_setting('catalog_test.' || who)::uuid, 'Catalog fixture', current_setting('catalog_test.org'), 'contributor', true
from (values ('owner'), ('stranger')) fixture(who);

do $$ begin
  if has_function_privilege('anon', 'core_catalog.stamp_dataset_dates()', 'execute')
      or has_function_privilege('authenticated', 'core_catalog.stamp_dataset_dates()', 'execute')
      or has_function_privilege('authenticated', 'core_catalog.record_dataset_version()', 'execute')
      or has_function_privilege('authenticated', 'core_catalog.touch_dataset_for_file()', 'execute') then
    raise exception 'Private trigger functions are exposed';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('catalog_test.owner'), 'role', 'authenticated')::text, true);
insert into public.datasets (owner_id, organization_id, title, data_version, license_id)
values (auth.uid(), current_setting('catalog_test.org'), jsonb_build_object('ru', current_setting('catalog_test.dataset')), '  v1  ', 'metadata-only');
-- Normal client INSERT does not choose the generated dataset ID.
select set_config('catalog_test.created', (select id from public.datasets where owner_id = auth.uid() and title->>'ru' = current_setting('catalog_test.dataset')), true);
insert into public.datasets (owner_id, organization_id, title, data_version, license_id)
values (auth.uid(), current_setting('catalog_test.org'), jsonb_build_object('ru', current_setting('catalog_test.draft')), 'draft-version', 'metadata-only');
select set_config('catalog_test.created_draft', (select id from public.datasets where owner_id = auth.uid() and title->>'ru' = current_setting('catalog_test.draft')), true);

do $$
declare dataset_row public.datasets;
begin
  select * into dataset_row from public.datasets where id = current_setting('catalog_test.created');
  if dataset_row.published_at is not null or dataset_row.data_version <> 'v1'
      or exists (select 1 from public.dataset_versions where dataset_id in (dataset_row.id, current_setting('catalog_test.created_draft'))) then
    raise exception 'Draft generated a release or version normalization failed';
  end if;
  perform set_config('catalog_test.draft_updated', dataset_row.updated_at::text, true);
  update public.datasets set updated_at = '2100-01-01'::timestamptz where id = dataset_row.id;
  if (select updated_at from public.datasets where id = dataset_row.id) <> dataset_row.updated_at then raise exception 'A spoof-only update changed the server timestamp'; end if;
  begin
    update public.datasets set published_at = '2000-01-01'::timestamptz where id = dataset_row.id;
    raise exception 'Client could forge publication time';
  exception when insufficient_privilege then null; end;
end $$;

-- First publication uses server time, not the timestamp supplied by the browser.
update public.datasets set publication_status = 'published', updated_at = '2100-01-01'::timestamptz
where id = current_setting('catalog_test.created');
do $$
declare dataset_row public.datasets; released timestamptz;
begin
  select * into dataset_row from public.datasets where id = current_setting('catalog_test.created');
  select published_at into released from public.dataset_versions where dataset_id = dataset_row.id and version = 'v1';
  if dataset_row.published_at is null or released is null or dataset_row.published_at <> dataset_row.updated_at or released <> dataset_row.published_at
      or dataset_row.published_at < dataset_row.created_at or dataset_row.published_at > clock_timestamp()
      or dataset_row.updated_at <= current_setting('catalog_test.draft_updated')::timestamptz then
    raise exception 'First publication was not stamped by the server';
  end if;
  perform set_config('catalog_test.first_published', dataset_row.published_at::text, true);
  perform set_config('catalog_test.first_updated', dataset_row.updated_at::text, true);
end $$;

-- No-op saves (including whitespace around the same label) and status repeats are inert.
update public.datasets set title = title, data_version = ' v1 ', publication_status = 'published', updated_at = '1900-01-01'::timestamptz
where id = current_setting('catalog_test.created');
do $$ begin
  if (select updated_at from public.datasets where id = current_setting('catalog_test.created')) <> current_setting('catalog_test.first_updated')::timestamptz
      or (select count(*) from public.dataset_versions where dataset_id = current_setting('catalog_test.created')) <> 1 then
    raise exception 'A no-op save changed timestamps or duplicated the version';
  end if;
end $$;

-- A real metadata change updates only the card timestamp, not its first release date.
update public.datasets set description = '{"ru":"Updated description"}'::jsonb, updated_at = '1900-01-01'::timestamptz
where id = current_setting('catalog_test.created');
do $$ begin
  if (select updated_at from public.datasets where id = current_setting('catalog_test.created')) <= current_setting('catalog_test.first_updated')::timestamptz
      or (select published_at from public.datasets where id = current_setting('catalog_test.created')) <> current_setting('catalog_test.first_published')::timestamptz
      or (select count(*) from public.dataset_versions where dataset_id = current_setting('catalog_test.created')) <> 1 then
    raise exception 'Metadata edit changed release history or failed to update card time';
  end if;
end $$;

update public.datasets set data_version = ' 2.0 ' where id = current_setting('catalog_test.created');
do $$
declare released timestamptz;
begin
  select published_at into released from public.dataset_versions where dataset_id = current_setting('catalog_test.created') and version = '2.0';
  if released is null or released <= current_setting('catalog_test.first_published')::timestamptz
      or (select count(*) from public.dataset_versions where dataset_id = current_setting('catalog_test.created')) <> 2 then
    raise exception 'Published version change did not create one dated release';
  end if;
  perform set_config('catalog_test.second_published', released::text, true);
end $$;

-- Ready material changes affect the card date; reservations and no-ops do not.
select set_config('catalog_test.before_file', (select updated_at::text from public.datasets where id = current_setting('catalog_test.created')), true);
insert into public.dataset_files (id, dataset_id, filename, size, access_level)
values (current_setting('catalog_test.file')::uuid, current_setting('catalog_test.created'), 'release.csv', 10, 'full');
do $$ begin
  if (select updated_at from public.datasets where id = current_setting('catalog_test.created')) <> current_setting('catalog_test.before_file')::timestamptz then
    raise exception 'An unready reservation changed the card date';
  end if;
end $$;
update public.dataset_files set ready = true where id = current_setting('catalog_test.file')::uuid;
do $$ begin
  if (select updated_at from public.datasets where id = current_setting('catalog_test.created')) <= current_setting('catalog_test.before_file')::timestamptz then
    raise exception 'A completed file did not update the card date';
  end if;
end $$;
select set_config('catalog_test.ready_file', (select updated_at::text from public.datasets where id = current_setting('catalog_test.created')), true);
update public.dataset_files set ready = true, access_level = 'full' where id = current_setting('catalog_test.file')::uuid;
do $$ begin
  if (select updated_at from public.datasets where id = current_setting('catalog_test.created')) <> current_setting('catalog_test.ready_file')::timestamptz then
    raise exception 'A no-op file save changed the card date';
  end if;
end $$;
update public.dataset_files set access_level = 'partial' where id = current_setting('catalog_test.file')::uuid;
do $$ begin
  if (select updated_at from public.datasets where id = current_setting('catalog_test.created')) <= current_setting('catalog_test.ready_file')::timestamptz then
    raise exception 'A ready file scope change did not update the card date';
  end if;
end $$;
select set_config('catalog_test.level_file', (select updated_at::text from public.datasets where id = current_setting('catalog_test.created')), true);
delete from public.dataset_files where id = current_setting('catalog_test.file')::uuid;
do $$ begin
  if (select updated_at from public.datasets where id = current_setting('catalog_test.created')) <= current_setting('catalog_test.level_file')::timestamptz then
    raise exception 'Deleting ready material did not update the card date';
  end if;
end $$;
select set_config('catalog_test.deleted_file', (select updated_at::text from public.datasets where id = current_setting('catalog_test.created')), true);
insert into public.dataset_files (id, dataset_id, filename, size)
values (current_setting('catalog_test.pending_file')::uuid, current_setting('catalog_test.created'), 'unfinished.csv', 0);
delete from public.dataset_files where id = current_setting('catalog_test.pending_file')::uuid;
do $$ begin
  if (select updated_at from public.datasets where id = current_setting('catalog_test.created')) <> current_setting('catalog_test.deleted_file')::timestamptz
      or (select published_at from public.datasets where id = current_setting('catalog_test.created')) <> current_setting('catalog_test.first_published')::timestamptz
      or (select count(*) from public.dataset_versions where dataset_id = current_setting('catalog_test.created')) <> 2 then
    raise exception 'Pending-file removal changed dates, or file changes rewrote publication/version history';
  end if;
end $$;

-- Browser clients cannot insert, rewrite or delete the history, even their own.
do $$ begin
  begin
    insert into public.dataset_versions (dataset_id, version) values (current_setting('catalog_test.created'), 'forged');
    raise exception 'Client inserted a version';
  exception when insufficient_privilege then null; end;
  begin
    update public.dataset_versions set published_at = '2000-01-01'::timestamptz where dataset_id = current_setting('catalog_test.created');
    raise exception 'Client rewrote a version date';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.dataset_versions where dataset_id = current_setting('catalog_test.created');
    raise exception 'Client removed a version';
  exception when insufficient_privilege then null; end;
end $$;

update public.datasets set publication_status = 'unpublished' where id = current_setting('catalog_test.created');
update public.datasets set data_version = 'draft-3' where id = current_setting('catalog_test.created');
do $$ begin
  if exists (select 1 from public.dataset_versions where dataset_id = current_setting('catalog_test.created') and version = 'draft-3')
      or (select count(*) from public.dataset_versions where dataset_id = current_setting('catalog_test.created')) <> 2 then
    raise exception 'Unpublished edit leaked a new release or hid history from its owner';
  end if;
end $$;

set local role anon;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if exists (select 1 from public.dataset_versions where dataset_id in (current_setting('catalog_test.created'), current_setting('catalog_test.created_draft'))) then
    raise exception 'Anonymous reader saw unpublished history';
  end if;
  begin
    insert into public.dataset_versions (dataset_id, version) values (current_setting('catalog_test.created'), 'anon-forged');
    raise exception 'Anonymous reader wrote history';
  exception when insufficient_privilege then null; end;
end $$;

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('catalog_test.stranger'), 'role', 'authenticated')::text, true);
do $$ begin
  if exists (select 1 from public.dataset_versions where dataset_id = current_setting('catalog_test.created')) then raise exception 'Another account saw unpublished history'; end if;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('catalog_test.owner'), 'role', 'authenticated')::text, true);

-- Republishing the edited draft records its version, keeping the first card date.
update public.datasets set publication_status = 'published' where id = current_setting('catalog_test.created');
do $$ begin
  if (select published_at from public.datasets where id = current_setting('catalog_test.created')) <> current_setting('catalog_test.first_published')::timestamptz
      or not exists (select 1 from public.dataset_versions where dataset_id = current_setting('catalog_test.created') and version = 'draft-3' and published_at is not null) then
    raise exception 'Republish changed first publication time or omitted the draft version';
  end if;
end $$;

-- Reusing an older label must keep its original first release, even on republish.
update public.datasets set publication_status = 'unpublished' where id = current_setting('catalog_test.created');
update public.datasets set data_version = '2.0' where id = current_setting('catalog_test.created');
update public.datasets set publication_status = 'published' where id = current_setting('catalog_test.created');
do $$ begin
  if (select published_at from public.dataset_versions where dataset_id = current_setting('catalog_test.created') and version = '2.0') <> current_setting('catalog_test.second_published')::timestamptz
      or (select count(*) from public.dataset_versions where dataset_id = current_setting('catalog_test.created')) <> 3 then
    raise exception 'Reused version label duplicated or overwrote its first date';
  end if;
  begin
    update public.datasets set data_version = repeat('x', 101) where id = current_setting('catalog_test.created');
    raise exception 'Overlong new version label was accepted';
  exception when check_violation then null; end;
end $$;

-- Seeded history may have an unknown historical date. Reuse must not invent one.
reset role;
insert into public.dataset_versions (dataset_id, version, published_at) values (current_setting('catalog_test.created'), 'historical-label', null);
set local role authenticated;
update public.datasets set data_version = 'historical-label' where id = current_setting('catalog_test.created');
do $$ begin
  if (select published_at from public.dataset_versions where dataset_id = current_setting('catalog_test.created') and version = 'historical-label') is not null then
    raise exception 'Reused historical version acquired an invented first date';
  end if;
end $$;
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if (select count(*) from public.dataset_versions where dataset_id = current_setting('catalog_test.created')) <> 4
      or exists (select 1 from public.dataset_versions where dataset_id = current_setting('catalog_test.created_draft')) then
    raise exception 'Published history is not public or a never-published draft leaked';
  end if;
end $$;

reset role;
delete from public.datasets where id = current_setting('catalog_test.created');
do $$ begin
  if exists (select 1 from public.dataset_versions where dataset_id = current_setting('catalog_test.created')) then raise exception 'Dataset deletion did not cascade to version history'; end if;
end $$;
select 'passed: server dates, first publication, no-op/spoof protection, explicit versions, repeat labels, private drafts and history RLS' as result;
rollback;
