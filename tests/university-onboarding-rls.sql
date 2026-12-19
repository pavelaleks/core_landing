-- CORE admin onboarding, ORCID roster and invitation acceptance.
begin;
select set_config('onboard.admin', gen_random_uuid()::text, true);
select set_config('onboard.leader', gen_random_uuid()::text, true);
select set_config('onboard.outsider', gen_random_uuid()::text, true);
select set_config('onboard.science', gen_random_uuid()::text, true);
select set_config('onboard.local_science', gen_random_uuid()::text, true);
select set_config('onboard.legacy_person', gen_random_uuid()::text, true);
select set_config('onboard.existing', 'ORG-TEST-' || gen_random_uuid()::text, true);
insert into auth.users(id, email, email_confirmed_at) values
  (current_setting('onboard.admin')::uuid, 'onboard-admin@example.invalid', now()),
  (current_setting('onboard.leader')::uuid, 'onboard-leader@example.invalid', now()),
  (current_setting('onboard.outsider')::uuid, 'onboard-outsider@example.invalid', now()),
  (current_setting('onboard.science')::uuid, 'onboard-science@example.invalid', now()),
  (current_setting('onboard.local_science')::uuid, 'onboard-local-science@example.invalid', now());
insert into public.admins(user_id) values (current_setting('onboard.admin')::uuid);
insert into public.organizations(id, type, name, country)
values (current_setting('onboard.existing'), 'university', 'Onboarding Existing University', 'UZ');

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.outsider'))::text, true);
do $$ begin
  begin
    perform public.core_admin_universities();
    raise exception 'An unprivileged user could read the admin catalog';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.core_admin_university_import(current_setting('onboard.existing'),
      '[{"orcid":"0000-0002-1825-0097"}]');
    raise exception 'An unprivileged user could import ORCID';
  exception when insufficient_privilege then null;
  end;
  if has_function_privilege('authenticated', 'public.core_university_mail_settings()', 'EXECUTE') then
    raise exception 'Authenticated users can read mail settings';
  end if;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.admin'))::text, true);
do $$
declare existing_id text := current_setting('onboard.existing'); new_id text; invitation uuid; result jsonb;
begin
  if not exists (select 1 from jsonb_array_elements(public.core_admin_universities()) as u
                 where u->>'id' = existing_id and u->>'cabinet_id' is null) then
    raise exception 'Existing university missing before setup';
  end if;

  new_id := public.core_admin_university_create('Onboarding New University', 'UZ', 'private', null, null);
  perform set_config('onboard.new', new_id, true);
  perform set_config('onboard.new_org', public.core_admin_university(new_id)->'university'->>'cabinet_id', true);
  begin
    perform public.core_admin_university_create(' onboarding new university ', 'uz', 'state', null, null);
    raise exception 'Duplicate university name accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%уже есть%' then raise; end if;
  end;
  begin
    perform public.admin_update('organizations', new_id, '{"type":"company"}');
    raise exception using errcode = 'P0002', message = 'A linked university could disappear from the catalog';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%подключённого вуза%' then raise; end if;
  end;

  begin
    perform public.core_admin_university_invite(existing_id, current_setting('onboard.leader')::uuid,
      'Onboarding Leader', 'onboard-leader@example.invalid', '');
    raise exception 'A missing title was accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%должность%' then raise; end if;
  end;
  invitation := public.core_admin_university_invite(existing_id, current_setting('onboard.leader')::uuid,
    'Onboarding Leader', 'onboard-leader@example.invalid', 'Rector');
  perform set_config('onboard.invitation', invitation::text, true);
  perform public.core_admin_university_invitation_sent(invitation);
  result := public.core_admin_university(existing_id);
  perform set_config('onboard.org', result->'university'->>'cabinet_id', true);
  if result->'leaders'->0->>'job_title' is distinct from 'Rector' or result->'leaders'->0->>'sent_at' is null then
    raise exception 'Invitation details missing: %', result;
  end if;

  result := public.core_admin_university_import(existing_id, '[{"orcid":"0000-0002-1825-0097","full_name":null}]');
  if result <> '{"created":1,"linked":0,"already_linked":0}'::jsonb then
    raise exception 'Initial import result: %', result;
  end if;
  if public.core_admin_university(existing_id)->'people'->0->>'full_name' is not null then
    raise exception 'The ORCID-only card acquired an invented name';
  end if;
  result := public.core_admin_university_import(new_id, '[{"orcid":"0000-0002-1825-0097","full_name":"Onboarding Scientist"}]');
  if result <> '{"created":0,"linked":1,"already_linked":0}'::jsonb then
    raise exception 'The second university did not reuse the person: %', result;
  end if;
  result := public.core_admin_university_import(existing_id, '[{"orcid":"0000-0002-1825-0097"}]');
  if result <> '{"created":0,"linked":0,"already_linked":1}'::jsonb then
    raise exception 'Repeated import changed the roster: %', result;
  end if;
  if public.core_admin_university(existing_id)->'people'->0->>'full_name' is distinct from 'Onboarding Scientist' then
    raise exception 'Retry did not complete the shared name';
  end if;
  begin
    perform public.core_admin_university_import(new_id, '[{"orcid":"0000-0002-1825-0098"}]');
    raise exception 'An invalid ORCID was accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%ORCID%' then raise; end if;
  end;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.outsider'))::text, true);
do $$ begin
  begin
    perform public.cab_accept_invitation(current_setting('onboard.invitation')::uuid);
    raise exception 'Wrong account accepted the invitation';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%Приглашение%' then raise; end if;
  end;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.leader'))::text, true);
do $$ declare membership jsonb;
begin
  if public.cab_me()->'memberships' <> '[]'::jsonb
    or cab.is_org_member(current_setting('onboard.org')::uuid) then
    raise exception 'Pending invitation gave access';
  end if;
  if public.cab_accept_invitation(current_setting('onboard.invitation')::uuid)::text <> current_setting('onboard.invitation') then
    raise exception 'Invitation did not return the exact assignment';
  end if;
  membership := public.cab_me()->'memberships'->0;
  if membership->>'membership_id' is distinct from current_setting('onboard.invitation')
    or membership->>'role' is distinct from 'leadership' or membership->>'unit_id' is null then
    raise exception 'Accepted assignment has the wrong role or missing university root: %', membership;
  end if;
  if not exists (select 1 from jsonb_array_elements(public.cab_people(current_setting('onboard.org')::uuid)) as p
                 where p->>'full_name' = 'Onboarding Scientist') then
    raise exception 'A named imported scientist is missing from the university directory';
  end if;
end $$;

reset role;
do $$ begin
  if (select count(*) from cab.people where orcid = '0000-0002-1825-0097') <> 1 then
    raise exception 'Multiple ORCID cards were created';
  end if;
  if (select count(*) from cab.members m join cab.people p on p.id = m.person_id
      where p.orcid = '0000-0002-1825-0097' and m.role is null and m.user_id is null) <> 2 then
    raise exception 'Scientist should have exactly two roster links and no access assignment';
  end if;
end $$;

-- A legacy card's ORCID can be reused in another university's roster without
-- giving the second university access to the first university's local details.
insert into cab.people(id, org_id, full_name, orcid, birth_year, sex, degree)
values (current_setting('onboard.legacy_person')::uuid, current_setting('onboard.org')::uuid,
  'Legacy Scientist', '0000-0002-1694-233X', 1980, 'f', 'phd');
insert into cab.members(org_id, user_id, role) values
  (current_setting('onboard.new_org')::uuid, current_setting('onboard.science')::uuid, 'science'),
  (current_setting('onboard.org')::uuid, current_setting('onboard.local_science')::uuid, 'science');

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.admin'))::text, true);
do $$
declare new_id text := current_setting('onboard.new'); person uuid;
begin
  if public.core_admin_university_import(new_id, '[{"orcid":"0000-0002-1694-233X","full_name":"Provider Name"}]')
      <> '{"created":0,"linked":1,"already_linked":0}'::jsonb then
    raise exception 'Second university did not link the legacy ORCID card';
  end if;
  perform public.core_admin_university_import(new_id,
    '[{"orcid":"0000-0001-5109-3700","full_name":"Single University Scientist"}]');
  perform set_config('onboard.single_person', (
    select p->>'id' from jsonb_array_elements(public.core_admin_university(new_id)->'people') as p
    where p->>'orcid' = '0000-0001-5109-3700'
  ), true);
  select (p->>'id')::uuid into person
  from jsonb_array_elements(public.core_admin_university(new_id)->'people') as p
  where p->>'orcid' = '0000-0002-1825-0097';
  if person is null then raise exception 'Shared ORCID card missing'; end if;
  perform set_config('onboard.shared_person', person::text, true);

  if not exists (select 1 from jsonb_array_elements(public.core_admin_university(new_id)->'people') as p
                 where p->>'id' = current_setting('onboard.legacy_person') and p->>'full_name' = 'Legacy Scientist') then
    raise exception 'Provider name overwrote a manually stored name';
  end if;
  perform public.core_admin_university_rename_person(new_id, person, 'Corrected Scientist');
  if not exists (select 1 from jsonb_array_elements(public.core_admin_university(current_setting('onboard.existing'))->'people') as p
                 where p->>'id' = person::text and p->>'full_name' = 'Corrected Scientist') then
    raise exception 'Correction did not update the shared card in the first university';
  end if;
  begin
    perform public.core_admin_university_rename_person(new_id, person, ' ');
    raise exception 'Manual name correction accepted an empty name';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%ФИО%' then raise; end if;
  end;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.science'))::text, true);
do $$
declare current_org uuid := current_setting('onboard.new_org')::uuid;
        person uuid := current_setting('onboard.shared_person')::uuid;
        legacy jsonb;
begin
  select p into legacy from jsonb_array_elements(public.cab_people(current_org, 'Legacy Scientist')) as p
  where p->>'id' = current_setting('onboard.legacy_person');
  if legacy->>'full_name' is distinct from 'Legacy Scientist'
     or legacy->>'orcid' is distinct from '0000-0002-1694-233X'
     or legacy->>'birth_year' is not null or legacy->>'sex' is not null
     or coalesce(legacy->>'degree', 'none') <> 'none' then
    raise exception 'A shared legacy card returned missing identity or foreign details: %', legacy;
  end if;
  if exists (select 1 from cab.people where id = current_setting('onboard.legacy_person')::uuid) then
    raise exception 'The second university could read the legacy university’s raw card';
  end if;

  begin
    perform public.core_admin_university_rename_person(current_setting('onboard.new'), person, 'Unauthorized Change');
    raise exception 'University role could edit the CORE admin registry';
  exception when insufficient_privilege then null;
  end;

  if public.cab_person_upsert(current_org, jsonb_build_object(
      'person_id', person, 'full_name', 'Corrected Scientist')) is distinct from person then
    raise exception 'The reporting form cannot use an unchanged shared card';
  end if;

  begin
    perform public.cab_person_upsert(current_org, jsonb_build_object(
      'person_id', person, 'full_name', 'Changed in Reporting'));
    if not exists (select 1 from jsonb_array_elements(public.cab_people(current_org, 'Changed in Reporting')) as p
                   where p->>'id' = person::text and p->>'full_name' = 'Changed in Reporting') then
      raise exception using errcode = 'P0002', message = 'Reporting save silently discarded a changed name';
    end if;
  exception when sqlstate 'P0001' or insufficient_privilege then
    if sqlerrm not like '%карточк%' and sqlerrm not like '%измен%' then raise; end if;
  end;

  perform public.cab_person_upsert(current_org, jsonb_build_object(
    'person_id', current_setting('onboard.single_person'), 'full_name', 'Locally Corrected Scientist', 'birth_year', 1990));
  if not exists (
    select 1 from jsonb_array_elements(public.cab_people(current_org, 'Locally Corrected Scientist')) as p
    where p->>'id' = current_setting('onboard.single_person') and p->>'birth_year' = '1990'
  ) then raise exception 'Authorized reporting edits to a single-university card were discarded'; end if;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.local_science'))::text, true);
do $$
declare legacy jsonb;
begin
  select p into legacy
  from jsonb_array_elements(public.cab_people(current_setting('onboard.org')::uuid, 'Legacy Scientist')) as p
  where p->>'id' = current_setting('onboard.legacy_person');
  if legacy->>'birth_year' is distinct from '1980' or legacy->>'sex' is distinct from 'f'
     or legacy->>'degree' is distinct from 'phd' then
    raise exception 'The source university lost access to its own reporting data: %', legacy;
  end if;
end $$;

reset role;
-- The account was invited before its ORCID was verified, and the ORCID already
-- has a roster card. The next import must reconcile that identity.
insert into public.profiles(user_id, name, organization_id, role, orcid)
values (current_setting('onboard.leader')::uuid, 'Onboarding Leader', current_setting('onboard.existing'),
  'management', '0000-0002-1825-0097');
update public.profiles set orcid_confirmed = true where user_id = current_setting('onboard.leader')::uuid;

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.admin'))::text, true);
select public.core_admin_university_import(current_setting('onboard.existing'), '[{"orcid":"0000-0002-1825-0097"}]');

reset role;
do $$
declare leader_user uuid := current_setting('onboard.leader')::uuid; target record;
begin
  select m.id, m.person_id, p.orcid
  into target
  from cab.members m left join cab.people p on p.id = m.person_id
  where m.org_id = current_setting('onboard.org')::uuid and m.user_id = leader_user and m.role = 'leadership';
  if target.orcid is distinct from '0000-0002-1825-0097'
     or (select count(*) from cab.people where orcid = target.orcid) <> 1
     or (select auth_user_id from cab.people where id = target.person_id) is distinct from leader_user then
    raise exception 'Verified ORCID did not connect the invited account to its roster card';
  end if;
  perform set_config('onboard.linked_leadership', target.id::text, true);
end $$;

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.science'))::text, true);
do $$ begin
  begin
    perform public.cab_member_remove(current_setting('onboard.linked_leadership')::uuid);
    raise exception using errcode = 'P0002', message = 'Second university could revoke leadership from the first university';
  exception when sqlstate 'P0001' or insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.local_science'))::text, true);
select public.cab_member_remove(current_setting('onboard.linked_leadership')::uuid);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.leader'))::text, true);
do $$ begin
  if cab.is_org_member(current_setting('onboard.org')::uuid) or public.cab_me()->'memberships' <> '[]'::jsonb then
    raise exception 'Leadership still opens the cabinet after revocation';
  end if;
end $$;

reset role;
do $$ begin
  if not exists (
    select 1 from cab.members m join cab.people p on p.id = m.person_id
    where m.org_id = current_setting('onboard.org')::uuid and p.orcid = '0000-0002-1825-0097'
      and m.role is null and m.user_id is null and not m.invitation_pending
  ) then raise exception 'Leadership revocation removed the shared scientist from the roster'; end if;
end $$;

-- Removing an Auth account has the same roster-preserving semantics.
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.admin'))::text, true);
select set_config('onboard.reinvited', public.core_admin_university_invite(current_setting('onboard.existing'),
  current_setting('onboard.leader')::uuid, 'Corrected Scientist', 'onboard-leader@example.invalid', 'Rector')::text, true);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('onboard.leader'))::text, true);
select public.cab_accept_invitation(current_setting('onboard.reinvited')::uuid);

reset role;
delete from auth.users where id = current_setting('onboard.leader')::uuid;
do $$ begin
  if not exists (
    select 1 from cab.members m join cab.people p on p.id = m.person_id
    where m.org_id = current_setting('onboard.org')::uuid and p.orcid = '0000-0002-1825-0097'
      and m.role is null and m.user_id is null and p.auth_user_id is null
  ) then raise exception 'Auth account deletion removed the scientist or kept account access'; end if;
end $$;
rollback;
