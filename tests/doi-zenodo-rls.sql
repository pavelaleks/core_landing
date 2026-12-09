-- Task 005: DOI through Zenodo. All Auth, profile, product, file and ledger fixtures roll back.
begin;
select set_config('doi_test.owner', gen_random_uuid()::text, true);
select set_config('doi_test.other', gen_random_uuid()::text, true);
select set_config('doi_test.admin', gen_random_uuid()::text, true);
select set_config('doi_test.org', 'ORG-DOI-TEST-' || gen_random_uuid()::text, true);
select set_config('doi_test.open', 'DS-DOI-OPEN-' || gen_random_uuid()::text, true);
select set_config('doi_test.private', 'DS-DOI-PRIVATE-' || gen_random_uuid()::text, true);
select set_config('doi_test.meta', 'DS-DOI-META-' || gen_random_uuid()::text, true);
select set_config('doi_test.demo', gen_random_uuid()::text, true);
select set_config('doi_test.full', gen_random_uuid()::text, true);
select set_config('doi_test.late_demo', gen_random_uuid()::text, true);
select set_config('doi_test.open_file', gen_random_uuid()::text, true);

insert into auth.users (id, email) values
  (current_setting('doi_test.owner')::uuid, 'doi-owner@example.invalid'),
  (current_setting('doi_test.other')::uuid, 'doi-other@example.invalid'),
  (current_setting('doi_test.admin')::uuid, 'doi-admin@example.invalid');
insert into public.admins (user_id) values (current_setting('doi_test.admin')::uuid);
insert into public.organizations (id, type, name) values (current_setting('doi_test.org'), 'university', 'DOI test university');
insert into public.profiles (user_id, name, organization_id, role, is_verified)
select current_setting('doi_test.' || who)::uuid, 'Actual ' || who, current_setting('doi_test.org'), 'contributor', who <> 'other'
from (values ('owner'), ('other'), ('admin')) fixture(who);
insert into public.datasets (id, owner_id, organization_id, title, description, license_id, publication_status, data_version)
select current_setting('doi_test.' || kind), current_setting('doi_test.owner')::uuid, current_setting('doi_test.org'),
  jsonb_build_object('en', 'DOI ' || kind), jsonb_build_object('ru', 'Описание ' || kind), license, 'draft', '1.0'
from (values ('open', 'open-cc-by-4-0'), ('private', 'by-agreement'), ('meta', 'metadata-only')) fixture(kind, license);

-- 1. ORCID: format and check digit, pasted links, confirmation reset -------------------------
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('doi_test.owner'), 'role', 'authenticated')::text, true);
do $$ begin
  begin
    update public.profiles set orcid = '0000-0002-1825-0098' where user_id = auth.uid();
    raise exception 'Wrong ORCID check digit was accepted';
  exception when check_violation then null; end;
  update public.profiles set orcid = 'https://orcid.org/0000-0002-1694-233x' where user_id = auth.uid();
  if (select orcid from public.profiles where user_id = auth.uid()) <> '0000-0002-1694-233X' then raise exception 'ORCID link was not normalized'; end if;
  begin
    update public.profiles set orcid_confirmed = true where user_id = auth.uid();
    raise exception 'Browser confirmed its own ORCID';
  exception when insufficient_privilege then null; end;
  if public.dataset_doi_state(current_setting('doi_test.open'))->'blockers' ?| array['orcid_unconfirmed', 'not_published', 'files_missing'] is not true then
    raise exception 'Blockers are incomplete: %', public.dataset_doi_state(current_setting('doi_test.open'));
  end if;
end $$;
reset role;
-- The admin confirms; a later change by the user resets the confirmation.
update public.profiles set orcid_confirmed = true where user_id = current_setting('doi_test.owner')::uuid;
set local role authenticated;
do $$ begin
  update public.profiles set orcid = '0000-0002-1825-0097' where user_id = auth.uid();
  if (select orcid_confirmed from public.profiles where user_id = auth.uid()) then raise exception 'Changed ORCID kept its confirmation'; end if;
end $$;
reset role;
update public.profiles set orcid_confirmed = true where user_id = current_setting('doi_test.owner')::uuid;
do $$ begin
  begin
    update public.profiles set orcid = '0000-0002-1825-0097' where user_id = current_setting('doi_test.other')::uuid;
    raise exception 'One ORCID was attached to two profiles';
  exception when unique_violation then null; end;
end $$;

-- 2. Files and publication -------------------------------------------------------------------
update public.datasets set publication_status = 'published' where owner_id = current_setting('doi_test.owner')::uuid;
insert into public.dataset_files (id, dataset_id, owner_id, filename, size, content_type, access_level, ready)
values
  (current_setting('doi_test.demo')::uuid, current_setting('doi_test.private'), current_setting('doi_test.owner')::uuid, 'demo.csv', 10, 'text/csv', 'partial', true),
  (current_setting('doi_test.full')::uuid, current_setting('doi_test.private'), current_setting('doi_test.owner')::uuid, 'full.csv', 99, 'text/csv', 'full', true),
  (current_setting('doi_test.open_file')::uuid, current_setting('doi_test.open'), current_setting('doi_test.owner')::uuid, 'open.csv', 20, 'text/csv', 'full', true);

-- 3. Requests ----------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('doi_test.other'), 'role', 'authenticated')::text, true);
do $$ begin
  begin
    perform public.request_dataset_doi(current_setting('doi_test.open'), 'v1');
    raise exception 'A stranger requested a DOI for someone else''s product';
  exception when insufficient_privilege then null; end;
  begin
    perform public.dataset_doi_state(current_setting('doi_test.open'));
    raise exception 'A stranger read the DOI state';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_list_doi();
    raise exception 'A non-admin read the moderation queue';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('doi_test.owner'), 'role', 'authenticated')::text, true);
do $$ declare first jsonb; again jsonb; demo jsonb; begin
  begin
    perform public.request_dataset_doi(current_setting('doi_test.open'), '');
    raise exception 'A DOI was requested without consent';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.request_dataset_doi(current_setting('doi_test.meta'), 'v1');
    raise exception 'Metadata-only product got a DOI request';
  exception when raise_exception then null; end;
  first := public.request_dataset_doi(current_setting('doi_test.open'), 'v1');
  if first->>'status' <> 'queued' or first->>'mode' <> 'open' then raise exception 'Open request is wrong: %', first; end if;
  again := public.request_dataset_doi(current_setting('doi_test.open'), 'v1');
  if again->>'id' <> first->>'id' then raise exception 'Repeated request created a second deposit'; end if;
  demo := public.request_dataset_doi(current_setting('doi_test.private'), 'v1');
  if demo->>'status' <> 'moderation' or demo->>'mode' <> 'demo' then raise exception 'By-agreement request skipped moderation: %', demo; end if;
  perform set_config('doi_test.open_deposit', first->>'id', true);
  perform set_config('doi_test.demo_deposit', demo->>'id', true);
  begin
    insert into public.dataset_doi_deposits (dataset_title, owner_id, mode, status, consent_version) values ('x', auth.uid(), 'open', 'published', 'v1');
    raise exception 'Browser inserted a deposit';
  exception when insufficient_privilege then null; end;
  begin
    update public.datasets set doi = '10.5281/zenodo.1' where id = current_setting('doi_test.open');
    raise exception 'Browser set a DOI on its product';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_review_doi(current_setting('doi_test.demo_deposit')::uuid, true);
    raise exception 'Author approved own moderation';
  exception when insufficient_privilege then null; end;
  begin
    perform public.doi_claim_deposit(current_setting('doi_test.open_deposit')::uuid);
    raise exception 'Browser claimed a deposit';
  exception when insufficient_privilege then null; end;
end $$;

-- 4. Moderation: the demo files present at approval are the ones sent ----------------------------
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('doi_test.admin'), 'role', 'authenticated')::text, true);
do $$ declare reviewed jsonb; begin
  if jsonb_array_length(public.admin_list_doi()) <> 2 then raise exception 'Moderation queue is wrong'; end if;
  if (select jsonb_array_length(r->'files') from jsonb_array_elements(public.admin_list_doi()) r where r->>'mode' = 'demo') <> 1 then
    raise exception 'Moderator saw full files of a by-agreement product';
  end if;
  begin
    perform public.admin_review_doi(current_setting('doi_test.demo_deposit')::uuid, false, ' ');
    raise exception 'Rejection without a note was accepted';
  exception when invalid_parameter_value then null; end;
  reviewed := public.admin_review_doi(current_setting('doi_test.demo_deposit')::uuid, true);
  if reviewed->>'status' <> 'queued' then raise exception 'Approval did not queue the deposit'; end if;
end $$;
reset role;
insert into public.dataset_files (id, dataset_id, owner_id, filename, size, content_type, access_level, ready)
values (current_setting('doi_test.late_demo')::uuid, current_setting('doi_test.private'), current_setting('doi_test.owner')::uuid, 'late.csv', 5, 'text/csv', 'partial', true);

-- 5. Server processing: claim, failure, retry, completion ----------------------------------------
set local role service_role;
do $$ declare job jsonb; open_job jsonb; result jsonb; balance_before integer; balance_after integer; begin
  job := public.doi_claim_deposit(current_setting('doi_test.demo_deposit')::uuid);
  if jsonb_array_length(job->'files') <> 1 or job->'files'->0->>'filename' <> 'demo.csv' then
    raise exception 'Demo job sends unapproved or full files: %', job->'files';
  end if;
  if public.doi_claim_deposit(current_setting('doi_test.demo_deposit')::uuid) is not null then raise exception 'One deposit was claimed twice'; end if;
  open_job := public.doi_claim_deposit(current_setting('doi_test.open_deposit')::uuid);
  if open_job->'author'->>'orcid' <> '0000-0002-1825-0097' or jsonb_array_length(open_job->'files') <> 1 then raise exception 'Open job is wrong: %', open_job; end if;
  perform public.doi_save_draft(current_setting('doi_test.open_deposit')::uuid, 123, '10.5281/zenodo.123', 'https://zenodo.org/records/123');
  perform public.doi_fail_deposit(current_setting('doi_test.open_deposit')::uuid, 'Zenodo timeout');
  open_job := public.doi_claim_deposit(current_setting('doi_test.open_deposit')::uuid);
  if (open_job->'deposit'->>'zenodo_id')::bigint <> 123 then raise exception 'Retry lost the Zenodo draft'; end if;
  select coin_balance into balance_before from public.profiles where user_id = current_setting('doi_test.owner')::uuid;
  result := public.doi_complete_deposit(current_setting('doi_test.open_deposit')::uuid, '10.5281/zenodo.123', '10.5281/zenodo.122', 'https://zenodo.org/records/123');
  perform public.doi_complete_deposit(current_setting('doi_test.open_deposit')::uuid, '10.5281/zenodo.123', '10.5281/zenodo.122', 'https://zenodo.org/records/123');
  select coin_balance into balance_after from public.profiles where user_id = current_setting('doi_test.owner')::uuid;
  if balance_after - balance_before <> 20 then raise exception 'DOI bonus is % instead of 20', balance_after - balance_before; end if;
  if (select doi from public.datasets where id = current_setting('doi_test.open')) <> '10.5281/zenodo.123' then raise exception 'Product DOI not set'; end if;
  if not exists (select 1 from public.rating_events where dataset_id = current_setting('doi_test.open') and reason = 'doi_added' and metric = 'productivity_doi') then
    raise exception 'Ranking did not count the DOI';
  end if;
end $$;
reset role;

-- 6. New version: blocked until the version changes, no second bonus -----------------------------
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('doi_test.owner'), 'role', 'authenticated')::text, true);
do $$ declare state jsonb; next_version jsonb; begin
  state := public.dataset_doi_state(current_setting('doi_test.open'));
  if not (state->'blockers' ? 'version_unchanged') or (state->>'bonus_available')::boolean then raise exception 'Published state is wrong: %', state; end if;
  update public.datasets set data_version = '2.0' where id = current_setting('doi_test.open');
  next_version := public.request_dataset_doi(current_setting('doi_test.open'), 'v1');
  perform set_config('doi_test.v2_deposit', next_version->>'id', true);
end $$;
reset role;
set local role service_role;
do $$ declare job jsonb; balance_before integer; begin
  job := public.doi_claim_deposit(current_setting('doi_test.v2_deposit')::uuid);
  if (job->>'previous_zenodo_id')::bigint <> 123 then raise exception 'New version does not continue the Zenodo record'; end if;
  select coin_balance into balance_before from public.profiles where user_id = current_setting('doi_test.owner')::uuid;
  perform public.doi_complete_deposit(current_setting('doi_test.v2_deposit')::uuid, '10.5281/zenodo.124', '10.5281/zenodo.122', 'https://zenodo.org/records/124');
  if (select coin_balance from public.profiles where user_id = current_setting('doi_test.owner')::uuid) <> balance_before then raise exception 'New version earned a second bonus'; end if;
  if (select doi from public.datasets where id = current_setting('doi_test.open')) <> '10.5281/zenodo.124' then raise exception 'Product DOI not moved to the new version'; end if;
  perform public.doi_complete_deposit(current_setting('doi_test.demo_deposit')::uuid, '10.5281/zenodo.200', '10.5281/zenodo.199', 'https://zenodo.org/records/200');
end $$;
reset role;

-- 7. Deleting products keeps DOI history; two deleted bonuses do not collide ------------------------
delete from public.datasets where id in (current_setting('doi_test.open'), current_setting('doi_test.private'));
do $$ begin
  if (select count(*) from public.dataset_doi_deposits where owner_id = current_setting('doi_test.owner')::uuid and dataset_id is null and status = 'published') <> 3 then
    raise exception 'DOI history was lost with the product';
  end if;
  if (select count(*) from public.coin_transactions where user_id = current_setting('doi_test.owner')::uuid and reason = 'doi_bonus') <> 2 then
    raise exception 'Bonus history is wrong';
  end if;
end $$;
select 'passed: ORCID check digit and confirmation, owner-only requests, consent, moderation with frozen demo files, claim/retry, one bonus per product, ranking, version DOI, deletion' as result;
rollback;
