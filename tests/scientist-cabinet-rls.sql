-- Task 001-refactor: coins, rating journal, likes, ranking, access requests and grants. All fixtures roll back.
begin;
select set_config('core_sci.s', gen_random_uuid()::text, true);
select set_config('core_sci.g', gen_random_uuid()::text, true);
select set_config('core_sci.c', gen_random_uuid()::text, true);
select set_config('core_sci.company', 'ORG-SCI-TEST-' || gen_random_uuid()::text, true);
insert into auth.users (id, email) values
  (current_setting('core_sci.s')::uuid, 'core-sci-s@example.invalid'),
  (current_setting('core_sci.g')::uuid, 'core-sci-g@example.invalid'),
  (current_setting('core_sci.c')::uuid, 'core-sci-c@example.invalid');
insert into public.organizations (id, type, name) values (current_setting('core_sci.company'), 'company', 'Scientist test company');
insert into public.profiles (user_id, name, organization_id, role, is_verified)
select current_setting('core_sci.' || who)::uuid, 'Test ' || who, o.id, who_role, true
from (values ('s', 'contributor'), ('g', 'management')) as f(who, who_role)
cross join lateral (select id from public.organizations where type = 'university' order by id limit 1) o;
insert into public.profiles (user_id, name, organization_id, role, is_verified) values
  (current_setting('core_sci.c')::uuid, 'Test c', current_setting('core_sci.company'), 'contributor', true);

do $$ begin
  if (select count(*) from public.profiles where user_id::text in (current_setting('core_sci.s'), current_setting('core_sci.c')) and coin_balance = 50) <> 2 then
    raise exception 'Profile bonus of 50 expected for university and company users';
  end if;
  if public.coin_apply(current_setting('core_sci.s')::uuid, 50, 'profile_bonus') then raise exception 'Profile bonus was paid twice'; end if;
  if public.next_billing_date('2027-01-31', 31) <> '2027-02-28' or public.next_billing_date('2027-02-28', 31) <> '2027-03-31'
    or public.next_billing_date('2027-03-15', 15) <> '2027-04-15' then
    raise exception 'Monthly billing dates are wrong';
  end if;
end $$;

-- Scientist: products, coins, journal ------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_sci.s'), 'role', 'authenticated')::text, true);
do $$
declare product text; balance integer;
begin
  begin
    update public.profiles set coin_balance = 1000 where user_id = auth.uid();
    raise exception 'Balance was writable from the browser';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.coin_transactions (user_id, amount, reason, balance_after) values (auth.uid(), 1000, 'adjustment', 1000);
    raise exception 'Ledger was writable from the browser';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.coin_apply(auth.uid(), 1000, 'adjustment');
    raise exception 'coin_apply was callable from the browser';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.charge_ranking_fees();
    raise exception 'charge_ranking_fees was callable from the browser';
  exception when insufficient_privilege then null;
  end;

  insert into public.datasets (owner_id, organization_id, title, description, product_type, license_id)
  select auth.uid(), organization_id, '{"ru":"Статья"}', '{"ru":"Описание"}', 'article', 'metadata-only' from public.profiles where user_id = auth.uid()
  returning id into product;
  perform set_config('core_sci.product', product, true);
  if (select coin_balance from public.profiles where user_id = auth.uid()) <> 50 then raise exception 'A draft changed the balance'; end if;

  update public.datasets set publication_status = 'published' where id = product;
  update public.datasets set description = '{"ru":"Новое описание"}' where id = product;
  update public.datasets set publication_status = 'unpublished' where id = product;
  update public.datasets set publication_status = 'published' where id = product;
  select coin_balance into balance from public.profiles where user_id = auth.uid();
  if balance <> 100 then raise exception 'First publication should pay 50 once, balance is %', balance; end if;

  update public.datasets set links = '[{"type":"publication","url":"https://doi.org/10.1000/test"}]' where id = product;
  if (select (my_rating_summary()->>'with_doi')::int) <> 1 or (select (my_rating_summary()->>'without_doi')::int) <> 0 then
    raise exception 'DOI counts are wrong';
  end if;
  if not exists (select 1 from public.rating_events where dataset_id = product and metric = 'productivity_doi' and reason = 'doi_added' and old_value = 0 and new_value = 1)
    or not exists (select 1 from public.rating_events where dataset_id = product and metric = 'productivity_no_doi' and reason = 'doi_added' and old_value = 1 and new_value = 0)
    or (select count(*) from public.rating_events where dataset_id = product and reason in ('published', 'unpublished')) <> 3 then
    raise exception 'Productivity journal is wrong';
  end if;
  begin
    perform public.toggle_product_like(product);
    raise exception 'Own like was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Another user: likes, requests, ranking rights -------------------------------------------------
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_sci.g'), 'role', 'authenticated')::text, true);
do $$
declare product text := current_setting('core_sci.product'); liked boolean;
begin
  -- Toggle and count run as separate statements: a stable count sees only earlier statements.
  liked := public.toggle_product_like(product);
  if not liked or public.product_like_count(product) <> 1 then raise exception 'Like was not set'; end if;
  liked := public.toggle_product_like(product);
  if liked or public.product_like_count(product) <> 0 then raise exception 'Repeat did not remove the like'; end if;
  perform public.toggle_product_like(product);
  if (select count(*) from public.rating_events) <> 0 then raise exception 'Owner journal leaked to another user'; end if;
  if (select count(*) from public.coin_transactions) <> 1 then raise exception 'Another user sees foreign coin history'; end if;
  insert into public.access_requests (dataset_id, contact, message) values (product, 'g@example.invalid', 'Нужен доступ');
  begin
    perform public.set_ranking_participation(true);
    raise exception 'A management role joined the scientist ranking';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Anonymous visitor ------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$
declare product text := current_setting('core_sci.product');
begin
  insert into public.access_requests (dataset_id, contact) values (product, '+998 90 000 00 00');
  begin
    insert into public.access_requests (dataset_id, contact) values (product, ' ');
    raise exception 'Request without contact was accepted';
  exception when check_violation then null;
  end;
  begin
    perform count(*) from public.access_requests;
    raise exception 'Anonymous visitor read requests';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.teams;
    raise exception 'Teams are readable';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Owner: likes journal, requests, grants, ranking ------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_sci.s'), 'role', 'authenticated')::text, true);
do $$
declare product text := current_setting('core_sci.product'); request uuid; anonymous uuid; grant_id uuid;
begin
  if (select count(*) from public.rating_events where metric = 'likes' and reason = 'like_added') <> 2
    or (select count(*) from public.rating_events where metric = 'likes' and reason = 'like_removed') <> 1 then
    raise exception 'Likes journal is wrong';
  end if;
  begin
    insert into public.access_requests (dataset_id, contact) values (product, 'self@example.invalid');
    raise exception 'Owner requested own product';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from public.access_requests where dataset_id = product) <> 2 then raise exception 'Owner should see both requests'; end if;
  select id into request from public.access_requests where requester_id = current_setting('core_sci.g')::uuid;
  select id into anonymous from public.access_requests where requester_id is null;
  begin
    insert into public.access_grants (dataset_id, request_id, grantee_user_id, level) values (product, anonymous, current_setting('core_sci.c')::uuid, 'full');
    raise exception 'Grant to someone who did not ask was allowed';
  exception when insufficient_privilege then null;
  end;
  insert into public.access_grants (dataset_id, request_id, grantee_user_id, level) values (product, request, current_setting('core_sci.g')::uuid, 'partial')
  returning id into grant_id;
  perform set_config('core_sci.grant', grant_id::text, true);
  update public.datasets set publication_status = 'unpublished' where id = product;

  perform public.set_ranking_participation(true);
  if (select coin_balance from public.profiles where user_id = auth.uid()) <> 90 then raise exception 'Joining the ranking should cost 10'; end if;
  perform public.set_ranking_participation(false);
  perform public.set_ranking_participation(true);
  if (select coin_balance from public.profiles where user_id = auth.uid()) <> 90 then raise exception 'Paid period was charged again'; end if;
end $$;

-- Grantee opens an unpublished product by the grant link -----------------------------------------
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_sci.g'), 'role', 'authenticated')::text, true);
do $$
declare card jsonb := public.get_granted_product(current_setting('core_sci.grant')::uuid);
begin
  if card is null or card->>'level' <> 'partial' or card->>'author' <> 'Test s' or card ? 'links' then raise exception 'Granted card is wrong: %', card; end if;
  if exists (select 1 from public.datasets where id = current_setting('core_sci.product')) then raise exception 'Grant exposed the full row'; end if;
  insert into public.access_requests (dataset_id, contact) values (current_setting('core_sci.product'), 'g@example.invalid');
  if jsonb_array_length(public.my_access_grants()) <> 1 then raise exception 'Grantee list is wrong'; end if;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_sci.c'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.get_granted_product(current_setting('core_sci.grant')::uuid) is not null then raise exception 'Grant link opened for another user'; end if;
  if (select count(*) from public.access_grants) <> 0 or (select count(*) from public.access_requests) <> 0 then raise exception 'Foreign grants or requests are visible'; end if;
  begin
    perform public.toggle_product_like(current_setting('core_sci.product'));
    raise exception 'Like on an unpublished product was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_sci.s'), 'role', 'authenticated')::text, true);
update public.access_grants set expires_at = now() - interval '1 second' where id = current_setting('core_sci.grant')::uuid;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_sci.g'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.get_granted_product(current_setting('core_sci.grant')::uuid) is not null then raise exception 'Expired grant still works'; end if;
end $$;

-- Public ranking, monthly fee and switching off ------------------------------------------------
reset role;
update public.datasets set publication_status = 'published' where id = current_setting('core_sci.product');
set local role anon;
do $$
declare entry jsonb;
begin
  select r into entry from jsonb_array_elements(public.scientist_ranking()) r where r->>'name' = 'Test s';
  if entry is null or (entry->>'with_doi')::int <> 1 or (entry->>'likes')::int <> 1 or entry ? 'user_id' then raise exception 'Public ranking row is wrong: %', entry; end if;
end $$;

reset role;
-- Simulate a month passing: earlier fees move back, today becomes the paid-until date.
update public.coin_transactions set period = period - 31 where reason = 'ranking_fee' and user_id = current_setting('core_sci.s')::uuid;
update public.profiles set ranking_paid_until = current_date where user_id = current_setting('core_sci.s')::uuid;
select public.charge_ranking_fees();
do $$ begin
  if (select coin_balance from public.profiles where user_id = current_setting('core_sci.s')::uuid) <> 80
    or (select ranking_paid_until from public.profiles where user_id = current_setting('core_sci.s')::uuid) <= current_date then
    raise exception 'Monthly fee was not charged';
  end if;
end $$;
-- The daily job missed several months: one fee, the next date after today, no catch-up charges.
update public.coin_transactions set period = period - 100 where reason = 'ranking_fee' and user_id = current_setting('core_sci.s')::uuid;
update public.profiles set ranking_paid_until = current_date - 70 where user_id = current_setting('core_sci.s')::uuid;
-- Separate statements: a check in the same statement as the charge would read the snapshot taken before it.
do $$ begin
  if public.charge_ranking_fees() <> 1 then raise exception 'Missed days should give one fee'; end if;
end $$;
do $$ begin
  if (select coin_balance from public.profiles where user_id = current_setting('core_sci.s')::uuid) <> 70
    or (select ranking_paid_until from public.profiles where user_id = current_setting('core_sci.s')::uuid) <= current_date then
    raise exception 'Missed days were charged more than once';
  end if;
end $$;
-- A participant who switched off before the job runs is not charged.
update public.coin_transactions set period = period - 31 where reason = 'ranking_fee' and user_id = current_setting('core_sci.s')::uuid;
update public.profiles set ranking_paid_until = current_date, ranking_enabled = false where user_id = current_setting('core_sci.s')::uuid;
do $$ begin
  if public.charge_ranking_fees() <> 0 then raise exception 'A switched-off participant was charged'; end if;
end $$;
do $$ begin
  if (select coin_balance from public.profiles where user_id = current_setting('core_sci.s')::uuid) <> 70 then
    raise exception 'A switched-off participant lost coins';
  end if;
end $$;
update public.profiles set ranking_enabled = true where user_id = current_setting('core_sci.s')::uuid;
select public.coin_apply(current_setting('core_sci.s')::uuid, -65, 'adjustment');
-- Simulate a month passing: earlier fees move back, today becomes the paid-until date.
update public.coin_transactions set period = period - 31 where reason = 'ranking_fee' and user_id = current_setting('core_sci.s')::uuid;
update public.profiles set ranking_paid_until = current_date where user_id = current_setting('core_sci.s')::uuid;
select public.charge_ranking_fees();
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_sci.s'), 'role', 'authenticated')::text, true);
do $$
declare summary jsonb := public.my_rating_summary();
begin
  if (summary->>'ranking_enabled')::boolean or (summary->>'coin_balance')::int <> 5 or (summary->>'with_doi')::int <> 1 then
    raise exception 'Low balance should switch participation off and keep figures: %', summary;
  end if;
  if exists (select 1 from jsonb_array_elements(public.scientist_ranking()) r where r->>'name' = 'Test s') then raise exception 'Switched-off scientist is listed'; end if;
  begin
    perform public.set_ranking_participation(true);
    raise exception 'Joined the ranking with 5 coins';
  exception when raise_exception then null;
  end;
end $$;

-- Only profiles verified by CORE join the public ranking ---------------------------------------
reset role;
select set_config('core_sci.u', gen_random_uuid()::text, true);
insert into auth.users (id, email) values (current_setting('core_sci.u')::uuid, 'core-sci-u@example.invalid');
insert into public.profiles (user_id, name, organization_id, role)
select current_setting('core_sci.u')::uuid, 'Test u', id, 'contributor' from public.organizations where type = 'university' order by id limit 1;
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_sci.u'), 'role', 'authenticated')::text, true);
do $$ begin
  if (public.my_rating_summary()->>'is_verified')::boolean then raise exception 'Summary should report an unverified profile'; end if;
  begin
    perform public.set_ranking_participation(true);
    raise exception 'An unverified profile joined the ranking';
  exception when insufficient_privilege then null;
  end;
  if (select coin_balance from public.profiles where user_id = auth.uid()) <> 50 then raise exception 'Refused joining charged coins'; end if;
end $$;
reset role;
update public.profiles set ranking_enabled = true, ranking_paid_until = current_date + 10 where user_id = current_setting('core_sci.u')::uuid;
do $$ begin
  if exists (select 1 from jsonb_array_elements(public.scientist_ranking()) r where r->>'name' = 'Test u') then raise exception 'Unverified profile is listed'; end if;
end $$;

-- Deleting several published products of one owner keeps the ledger valid ---------------------------
with made as (
  insert into public.datasets (owner_id, organization_id, title, description, product_type, license_id, publication_status)
  select user_id, organization_id, '{"ru":"Удаляемый"}', '{"ru":"Описание"}', 'dataset', 'metadata-only', 'published'
  from public.profiles cross join generate_series(1, 2) where user_id = current_setting('core_sci.u')::uuid
  returning id)
select count(*) from made;
delete from public.datasets where owner_id = current_setting('core_sci.u')::uuid;
do $$ begin
  if (select count(*) from public.coin_transactions where user_id = current_setting('core_sci.u')::uuid and reason = 'first_publication') <> 2 then
    raise exception 'Publication bonuses of deleted products should stay in the ledger';
  end if;
end $$;

-- Admin panel sees and edits the product type ------------------------------------------------------
reset role;
insert into public.admins (user_id) values (current_setting('core_sci.c')::uuid);
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_sci.c'), 'role', 'authenticated')::text, true);
do $$ begin
  perform public.admin_update('datasets', current_setting('core_sci.product'), '{"product_type":"software"}');
  if not exists (select 1 from jsonb_array_elements(public.admin_list('datasets')) r
    where r->>'id' = current_setting('core_sci.product') and r->>'product_type' = 'software') then
    raise exception 'Admin cannot see or change the product type';
  end if;
end $$;

reset role;
select 'passed: coins, product types, rating journal, likes, scientist ranking, access requests and grants' as result;
rollback;
