-- Task 012: research profiles are private by default; works are readable only by their owner.
-- All fixtures roll back.
begin;
select set_config('sci_test.a', gen_random_uuid()::text, true);
select set_config('sci_test.b', gen_random_uuid()::text, true);
insert into auth.users (id, email) values
  (current_setting('sci_test.a')::uuid, 'sci-a@example.invalid'),
  (current_setting('sci_test.b')::uuid, 'sci-b@example.invalid');
select set_config('sci_test.org', 'ORG-SCI-TEST-' || gen_random_uuid()::text, true);
insert into public.organizations (id, type, name) values (current_setting('sci_test.org'), 'university', 'Science test university');
insert into public.profiles (user_id, name, organization_id) values
  (current_setting('sci_test.a')::uuid, 'Scientist A', current_setting('sci_test.org')),
  (current_setting('sci_test.b')::uuid, 'Scientist B', current_setting('sci_test.org'));

-- h-index in SQL matches the JS rule.
do $$ begin
  if core_science.h_index('{}') <> 0 or core_science.h_index('{0,0,0}') <> 0 or core_science.h_index('{10,8,5,4,3}') <> 4
      or core_science.h_index('{25,8,5,3,3}') <> 3 or core_science.h_index('{3,0,6,1,5}') <> 3 or core_science.h_index('{100}') <> 1
      or core_science.h_index('{4,null,4,4,4}') <> 4 then
    raise exception 'SQL h-index differs from the JS rule';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('sci_test.a'), 'role', 'authenticated')::text, true);
insert into public.scientist_profiles (user_id, orcid, openalex_author_ids) values (auth.uid(), '0000-0002-1825-0097', '{A1234567}');
insert into public.scientist_works (user_id, openalex_work_id, status, title, cited_by_count, has_my_org) values
  (auth.uid(), 'W100001', 'confirmed', 'Paper one', 10, true),
  (auth.uid(), 'W100002', 'confirmed', 'Paper two', 3, false),
  (auth.uid(), 'W100003', 'rejected', 'Not mine', 500, null);
do $$ begin
  begin
    insert into public.scientist_works (user_id, openalex_work_id, status) values (current_setting('sci_test.b')::uuid, 'W100009', 'confirmed');
    raise exception 'A user wrote works for another user';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.scientist_profiles (user_id, openalex_author_ids) values (current_setting('sci_test.b')::uuid, '{A1234567}');
    raise exception 'A user created a profile for another user';
  exception when insufficient_privilege then null; end;
  begin
    update public.scientist_profiles set openalex_author_ids = '{not-an-id}' where user_id = auth.uid();
    raise exception 'An invalid OpenAlex id was accepted';
  exception when check_violation then null; end;
  if public.public_scientist_profile(auth.uid()) is not null then raise exception 'A private profile is visible'; end if;
end $$;

-- B sees nothing of A until A opts in.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('sci_test.b'), 'role', 'authenticated')::text, true);
do $$ begin
  if exists (select 1 from public.scientist_works) or exists (select 1 from public.scientist_profiles) then raise exception 'Another user reads private rows'; end if;
  update public.scientist_profiles set is_public = true where user_id = current_setting('sci_test.a')::uuid;
  if public.public_scientist_profile(current_setting('sci_test.a')::uuid) is not null then raise exception 'Another user switched the profile public'; end if;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('sci_test.a'), 'role', 'authenticated')::text, true);
update public.scientist_profiles set is_public = true where user_id = auth.uid();

-- Anonymous visitors: only the consented summary, only confirmed works, no e-mail.
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$
declare p jsonb := public.public_scientist_profile(current_setting('sci_test.a')::uuid);
begin
  if p is null or p->>'name' <> 'Scientist A' or p->'organization'->>'name' <> 'Science test university' or (p->>'h_index')::int <> 2 or (p->>'works_count')::int <> 2
      or (p->>'citations')::int <> 13 or jsonb_array_length(p->'works') <> 2 then raise exception 'Public profile is wrong: %', p; end if;
  if p::text like '%example.invalid%' or p::text like '%Not mine%' or p::text like '%has_my_org%' then raise exception 'Public profile leaks private fields'; end if;
  begin
    perform 1 from public.scientist_works;
    raise exception 'Anonymous read the works table';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.openalex_cache;
    raise exception 'Anonymous read the OpenAlex cache';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'passed: private by default, own rows only, consented public summary, SQL h-index' as result;
rollback;
