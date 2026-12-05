-- Task 001-refactor: product types, coins, scientist ratings, likes,
-- access requests and personal grants, Teams tables.
-- Existing tables, IDs, grants and policies stay as they are; this migration only adds.
-- Balances and journals change only inside security definer functions and triggers.

-- 1. Product type --------------------------------------------------------------
-- "Product" is the interface word; the table keeps its name. `kind` keeps its own meaning.
alter table public.datasets
  add column product_type text not null default 'dataset' check (product_type in ('dataset', 'article', 'software'));
grant insert (product_type), update (product_type) on public.datasets to authenticated;
comment on column public.datasets.product_type is 'Product type shown in the interface: dataset, article or software. All rules apply to every type.';

-- 2. Coins and ranking participation on the profile ----------------------------
-- Browser grants on profiles stay column-specific (name, role), so these columns are server-only.
alter table public.profiles
  add column coin_balance integer not null default 0 check (coin_balance >= 0),
  add column ranking_enabled boolean not null default false,
  add column ranking_paid_until date,
  add column ranking_anchor_day smallint check (ranking_anchor_day between 1 and 31);
comment on column public.profiles.coin_balance is 'CORE coin balance. Changed only by public.coin_apply(); history in coin_transactions.';
comment on column public.profiles.ranking_paid_until is 'Scientist ranking is paid for days before this date. The next fee is charged on it.';

create table public.coin_transactions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount integer not null check (amount <> 0),
  reason text not null check (reason in ('profile_bonus', 'first_publication', 'ranking_fee', 'file_issue', 'adjustment')),
  dataset_id text references public.datasets(id) on delete set null,
  period date,
  balance_after integer not null check (balance_after >= 0),
  created_at timestamptz not null default now()
);
-- One bonus per profile, one publication bonus per product, one fee per paid period.
-- A publication bonus of a deleted product (dataset_id set to null) leaves the index, so deleting a second product works.
create unique index coin_transactions_once on public.coin_transactions
  (user_id, reason, coalesce(dataset_id, ''), coalesce(period, 'infinity'::date))
  where reason <> 'adjustment' and not (reason = 'first_publication' and dataset_id is null);
create index coin_transactions_user_idx on public.coin_transactions(user_id, created_at desc);
comment on table public.coin_transactions is 'Coin ledger. Repeats of the same reason, product and period are ignored.';

-- 3. Rating journal ---------------------------------------------------------------
create table public.rating_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  metric text not null check (metric in ('activity', 'productivity_doi', 'productivity_no_doi', 'demand', 'likes')),
  old_value integer not null,
  new_value integer not null,
  reason text not null check (reason in ('login', 'published', 'unpublished', 'doi_added', 'doi_removed', 'like_added', 'like_removed')),
  dataset_id text references public.datasets(id) on delete set null,
  created_at timestamptz not null default now()
);
create index rating_events_user_idx on public.rating_events(user_id, created_at desc);
comment on table public.rating_events is 'Journal of the owner''s rating figures: metric, old and new value, reason. Written by triggers only.';

-- 4. Likes -------------------------------------------------------------------------
create table public.product_likes (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  dataset_id text not null references public.datasets(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, dataset_id)
);
create index product_likes_dataset_idx on public.product_likes(dataset_id);
comment on table public.product_likes is 'One like per user and product. Independent of buyer favorites.';

-- 5. Teams: tables only, no screens or working group grants yet -------------------------
create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table public.team_members (
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index team_members_user_idx on public.team_members(user_id);
comment on table public.teams is 'Circle of people for access grants. Not an organization: a user may be in any number of teams.';

-- 6. Access requests and grants ------------------------------------------------------
create table public.access_requests (
  id uuid primary key default gen_random_uuid(),
  dataset_id text not null references public.datasets(id) on delete cascade,
  requester_id uuid default auth.uid() references auth.users(id) on delete set null,
  name text not null default '' check (char_length(name) <= 120),
  contact text not null check (char_length(btrim(contact)) between 1 and 500),
  message text not null default '' check (char_length(message) <= 5000),
  created_at timestamptz not null default now()
);
create index access_requests_dataset_idx on public.access_requests(dataset_id, created_at desc);
comment on table public.access_requests is 'Requests to a product owner. Name is optional (anonymous request), contact is required. No email is sent.';

create table public.access_grants (
  id uuid primary key default gen_random_uuid(),
  dataset_id text not null references public.datasets(id) on delete cascade,
  request_id uuid references public.access_requests(id) on delete set null,
  grantee_user_id uuid references auth.users(id) on delete cascade,
  grantee_team_id uuid references public.teams(id) on delete cascade,
  level text not null check (level in ('metadata', 'partial', 'full')),
  expires_at timestamptz,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (num_nonnulls(grantee_user_id, grantee_team_id) = 1)
);
create index access_grants_dataset_idx on public.access_grants(dataset_id);
create index access_grants_user_idx on public.access_grants(grantee_user_id);
comment on table public.access_grants is 'Owner grant to a user or a team with a level and an optional end date. Only personal grants are created now. A grant is a permission, not a file issue.';
comment on column public.access_grants.expires_at is 'Null means no end date. After this moment the grant does not work.';

-- 7. Browser privileges -----------------------------------------------------------------
alter table public.coin_transactions enable row level security;
alter table public.rating_events enable row level security;
alter table public.product_likes enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.access_requests enable row level security;
alter table public.access_grants enable row level security;

revoke all on public.coin_transactions, public.rating_events, public.product_likes, public.teams, public.team_members,
  public.access_requests, public.access_grants from anon, authenticated;
grant all on public.coin_transactions, public.rating_events, public.product_likes, public.teams, public.team_members,
  public.access_requests, public.access_grants to service_role;

grant select on public.coin_transactions, public.rating_events to authenticated;
create policy coin_transactions_read_own on public.coin_transactions for select to authenticated
  using (user_id = (select auth.uid()));
create policy rating_events_read_own on public.rating_events for select to authenticated
  using (user_id = (select auth.uid()));

grant select, delete on public.product_likes to authenticated;
grant insert (dataset_id) on public.product_likes to authenticated;
create policy product_likes_read_own on public.product_likes for select to authenticated
  using (user_id = (select auth.uid()));
create policy product_likes_create_own on public.product_likes for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.datasets d where d.id = dataset_id and d.publication_status = 'published'
      and d.owner_id is distinct from (select auth.uid())));
create policy product_likes_delete_own on public.product_likes for delete to authenticated
  using (user_id = (select auth.uid()));

-- 8. Helpers -----------------------------------------------------------------------------
create function public.has_doi(links jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_path_exists(links, '$[*].url ? (@ like_regex "^https?://(dx\\.)?doi\\.org/" flag "i")'), false);
$$;
comment on function public.has_doi(jsonb) is 'A product counts as "with DOI" when any material link points to doi.org.';

create function public.is_scientist(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p join public.organizations o on o.id = p.organization_id
    where p.user_id = p_user and o.type = 'university' and p.role = 'contributor');
$$;

-- Current figures of an owner: published products with and without DOI, likes of published products.
create function public.owner_rating_counts(p_owner uuid, out with_doi integer, out without_doi integer, out likes integer)
language sql stable security definer set search_path = '' as $$
  select
    (select count(*)::integer from public.datasets d where d.owner_id = p_owner and d.publication_status = 'published' and public.has_doi(d.links)),
    (select count(*)::integer from public.datasets d where d.owner_id = p_owner and d.publication_status = 'published' and not public.has_doi(d.links)),
    (select count(*)::integer from public.product_likes l join public.datasets d on d.id = l.dataset_id
      where d.owner_id = p_owner and d.publication_status = 'published');
$$;

-- Monthly date from an anchor day: 31 -> last day of a short month.
create function public.next_billing_date(p_from date, p_anchor integer) returns date
language sql immutable set search_path = '' as $$
  select (m + (least(p_anchor, extract(day from (m + interval '1 month' - interval '1 day'))::integer) - 1))::date
  from (select (date_trunc('month', p_from) + interval '1 month')::date as m) s;
$$;

-- The only way to change a balance. Returns false on a repeat or when the balance would go below zero.
create function public.coin_apply(p_user uuid, p_amount integer, p_reason text, p_dataset text default null, p_period date default null)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare current_balance integer;
begin
  select coin_balance into current_balance from public.profiles where user_id = p_user for update;
  if not found or current_balance + p_amount < 0 then return false; end if;
  insert into public.coin_transactions (user_id, amount, reason, dataset_id, period, balance_after)
  values (p_user, p_amount, p_reason, p_dataset, p_period, current_balance + p_amount)
  on conflict do nothing;
  if not found then return false; end if;
  update public.profiles set coin_balance = current_balance + p_amount where user_id = p_user;
  return true;
end;
$$;

-- 9. Coin triggers ----------------------------------------------------------------------
create function public.profiles_coin_bonus() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.coin_apply(new.user_id, 50, 'profile_bonus');
  return null;
end;
$$;
create trigger profiles_coin_bonus after insert on public.profiles
  for each row execute function public.profiles_coin_bonus();

-- Fires for owner and admin publication alike. Repeats, drafts and unpublishing change nothing.
create function public.datasets_publication_bonus() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.coin_apply(new.owner_id, 50, 'first_publication', new.id);
  return null;
end;
$$;
create trigger datasets_publication_bonus_insert after insert on public.datasets
  for each row when (new.publication_status = 'published' and new.owner_id is not null)
  execute function public.datasets_publication_bonus();
create trigger datasets_publication_bonus_update after update of publication_status on public.datasets
  for each row when (new.publication_status = 'published' and old.publication_status <> 'published' and new.owner_id is not null)
  execute function public.datasets_publication_bonus();

-- 10. Rating journal triggers ----------------------------------------------------------------
create function public.datasets_rating_journal() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  old_state text; new_state text; why text; c record; like_total integer;
begin
  if new.owner_id is null then return null; end if;
  if tg_op = 'UPDATE' and old.publication_status = 'published' then
    old_state := case when public.has_doi(old.links) then 'doi' else 'no_doi' end;
  end if;
  if new.publication_status = 'published' then
    new_state := case when public.has_doi(new.links) then 'doi' else 'no_doi' end;
  end if;
  if old_state is not distinct from new_state then return null; end if;
  why := case when old_state is null then 'published' when new_state is null then 'unpublished'
    when new_state = 'doi' then 'doi_added' else 'doi_removed' end;
  select * into c from public.owner_rating_counts(new.owner_id);
  if 'doi' in (old_state, new_state) then
    insert into public.rating_events (user_id, metric, old_value, new_value, reason, dataset_id)
    values (new.owner_id, 'productivity_doi',
      c.with_doi - (new_state is not distinct from 'doi')::integer + (old_state is not distinct from 'doi')::integer, c.with_doi, why, new.id);
  end if;
  if 'no_doi' in (old_state, new_state) then
    insert into public.rating_events (user_id, metric, old_value, new_value, reason, dataset_id)
    values (new.owner_id, 'productivity_no_doi',
      c.without_doi - (new_state is not distinct from 'no_doi')::integer + (old_state is not distinct from 'no_doi')::integer, c.without_doi, why, new.id);
  end if;
  -- Likes count only for published products, so publication moves them too.
  if why in ('published', 'unpublished') then
    select count(*)::integer into like_total from public.product_likes where dataset_id = new.id;
    if like_total > 0 then
      insert into public.rating_events (user_id, metric, old_value, new_value, reason, dataset_id)
      values (new.owner_id, 'likes', c.likes + case when why = 'published' then -like_total else like_total end, c.likes, why, new.id);
    end if;
  end if;
  return null;
end;
$$;
create trigger datasets_rating_journal after insert or update of publication_status, links on public.datasets
  for each row execute function public.datasets_rating_journal();

create function public.product_likes_journal() returns trigger
language plpgsql security definer set search_path = '' as $$
declare product_id text; owner uuid; status text; c record; liked boolean := tg_op = 'INSERT';
begin
  product_id := case when liked then new.dataset_id else old.dataset_id end;
  select d.owner_id, d.publication_status into owner, status from public.datasets d where d.id = product_id;
  if owner is null or status <> 'published' then return null; end if;
  select * into c from public.owner_rating_counts(owner);
  insert into public.rating_events (user_id, metric, old_value, new_value, reason, dataset_id)
  values (owner, 'likes', c.likes + case when liked then -1 else 1 end, c.likes,
    case when liked then 'like_added' else 'like_removed' end, product_id);
  return null;
end;
$$;
create trigger product_likes_journal after insert or delete on public.product_likes
  for each row execute function public.product_likes_journal();

-- 11. Ranking participation ---------------------------------------------------------------
create function public.set_ranking_participation(p_enabled boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid(); paid_until date; anchor integer := extract(day from current_date)::integer;
begin
  if uid is null or not public.is_scientist(uid) then
    raise exception 'Рейтинг учёных доступен преподавателям и сотрудникам университета' using errcode = '42501';
  end if;
  select p.ranking_paid_until into paid_until from public.profiles p where p.user_id = uid for update;
  if not p_enabled then
    update public.profiles set ranking_enabled = false where user_id = uid;
    return;
  end if;
  if not exists (select 1 from public.profiles p where p.user_id = uid and p.is_verified) then
    raise exception 'Участие в рейтинге откроется после подтверждения профиля командой CORE' using errcode = '42501';
  end if;
  -- An already paid period works again without a new fee.
  if paid_until is not null and paid_until > current_date then
    update public.profiles set ranking_enabled = true where user_id = uid;
    return;
  end if;
  if not public.coin_apply(uid, -10, 'ranking_fee', null, current_date) then
    raise exception 'Недостаточно коинов: для участия в рейтинге нужно 10' using errcode = 'P0001';
  end if;
  update public.profiles set ranking_enabled = true, ranking_anchor_day = anchor,
    ranking_paid_until = public.next_billing_date(current_date, anchor) where user_id = uid;
end;
$$;

-- Daily job: charges 10 coins on the paid-until date, or turns participation off.
-- One fee per run: days missed by the job are not charged, the next date is the first anchor date after today.
create function public.charge_ranking_fees() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare participant uuid; due date; anchor integer; enabled boolean; verified boolean; charged integer := 0;
begin
  for participant in select user_id from public.profiles where ranking_enabled and ranking_paid_until <= current_date loop
    -- Re-read under the lock: the user may have switched participation off after the list was taken.
    select p.ranking_paid_until, p.ranking_anchor_day, p.ranking_enabled, p.is_verified into due, anchor, enabled, verified
    from public.profiles p where p.user_id = participant for update;
    continue when not enabled or due > current_date;
    if verified and public.is_scientist(participant) and public.coin_apply(participant, -10, 'ranking_fee', null, due) then
      loop
        due := public.next_billing_date(due, anchor);
        exit when due > current_date;
      end loop;
      update public.profiles set ranking_paid_until = due where user_id = participant;
      charged := charged + 1;
    else
      update public.profiles set ranking_enabled = false where user_id = participant;
    end if;
  end loop;
  return charged;
end;
$$;

-- 12. Reading functions ------------------------------------------------------------------
-- Public scientist ranking: only opted-in, paid, CORE-verified participants and only public figures.
create function public.scientist_ranking() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(r) order by r.place), '[]'::jsonb) from (
    select row_number() over (order by c.with_doi desc, c.without_doi desc, c.likes desc, p.name, p.user_id) as place,
      p.name, o.id as organization_id, o.name as organization_name, o.name_ru, o.name_en, o.name_uz, o.country,
      c.with_doi, c.without_doi, c.likes, null::integer as activity, null::integer as demand
    from public.profiles p
    join public.organizations o on o.id = p.organization_id
    cross join lateral public.owner_rating_counts(p.user_id) c
    where p.ranking_enabled and p.ranking_paid_until > current_date and p.is_verified and o.type = 'university' and p.role = 'contributor'
  ) r;
$$;

-- Free cabinet summary of the signed-in user.
create function public.my_rating_summary() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'is_scientist', public.is_scientist(p.user_id), 'is_verified', p.is_verified, 'coin_balance', p.coin_balance,
    'ranking_enabled', p.ranking_enabled, 'ranking_paid_until', p.ranking_paid_until,
    'ranking_listed', p.ranking_enabled and p.ranking_paid_until > current_date and p.is_verified,
    'with_doi', c.with_doi, 'without_doi', c.without_doi, 'likes', c.likes, 'activity', null, 'demand', null)
  from public.profiles p cross join lateral public.owner_rating_counts(p.user_id) c
  where p.user_id = (select auth.uid());
$$;

create function public.product_like_count(p_dataset text) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.product_likes l join public.datasets d on d.id = l.dataset_id
  where l.dataset_id = p_dataset and d.publication_status = 'published';
$$;

-- Like toggle: a repeat removes the like. Row security of product_likes applies.
create function public.toggle_product_like(p_dataset text) returns boolean
language plpgsql volatile security invoker set search_path = '' as $$
begin
  delete from public.product_likes where user_id = (select auth.uid()) and dataset_id = p_dataset;
  if found then return false; end if;
  insert into public.product_likes (dataset_id) values (p_dataset);
  return true;
end;
$$;

-- A valid personal grant of the current user for a product.
create function public.has_product_grant(p_dataset text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.access_grants g where g.dataset_id = p_dataset
    and g.grantee_user_id = (select auth.uid()) and (g.expires_at is null or g.expires_at > now()));
$$;

-- A visitor may ask the owner when the product is in the catalog or granted to them, and not their own.
create function public.can_request_access(p_dataset text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.datasets d where d.id = p_dataset and d.owner_id is not null
    and d.owner_id is distinct from (select auth.uid())
    and (d.publication_status = 'published' or public.has_product_grant(d.id)));
$$;

-- Card by a grant link: metadata only, for the grantee only, while the grant is valid. No links, no content.
create function public.get_granted_product(p_grant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'grant_id', g.id, 'level', g.level, 'expires_at', g.expires_at, 'content_available', false,
    'id', d.id, 'product_type', d.product_type, 'title', d.title, 'description', d.description,
    'author', owner.name, 'organization', jsonb_build_object('id', o.id, 'name', o.name, 'name_ru', o.name_ru, 'name_en', o.name_en, 'name_uz', o.name_uz),
    'license_id', d.license_id, 'publication_status', d.publication_status,
    'likes', public.product_like_count(d.id), 'created_at', d.created_at, 'updated_at', d.updated_at)
  from public.access_grants g
  join public.datasets d on d.id = g.dataset_id
  left join public.organizations o on o.id = d.organization_id
  left join public.profiles owner on owner.user_id = d.owner_id
  where g.id = p_grant and g.grantee_user_id = (select auth.uid()) and (g.expires_at is null or g.expires_at > now());
$$;

-- Grants the current user has received, with product titles for the cabinet list.
create function public.my_access_grants() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('grant_id', g.id, 'level', g.level, 'expires_at', g.expires_at,
      'active', g.expires_at is null or g.expires_at > now(), 'dataset_id', d.id, 'product_type', d.product_type, 'title', d.title)
    order by g.created_at desc), '[]'::jsonb)
  from public.access_grants g join public.datasets d on d.id = g.dataset_id
  where g.grantee_user_id = (select auth.uid());
$$;

-- 13. Access request and grant privileges ---------------------------------------------------
grant insert (id, dataset_id, name, contact, message) on public.access_requests to anon, authenticated;
grant select on public.access_requests to authenticated;
create policy access_requests_create on public.access_requests for insert to anon, authenticated
  with check (requester_id is not distinct from (select auth.uid()) and public.can_request_access(dataset_id));
create policy access_requests_read_owner on public.access_requests for select to authenticated
  using (exists (select 1 from public.datasets d where d.id = dataset_id and d.owner_id = (select auth.uid())));
create policy access_requests_read_own on public.access_requests for select to authenticated
  using (requester_id = (select auth.uid()));

-- Personal grants only from a signed-in user's request to the owner's product.
grant select, delete on public.access_grants to authenticated;
grant insert (dataset_id, request_id, grantee_user_id, level, expires_at) on public.access_grants to authenticated;
grant update (level, expires_at) on public.access_grants to authenticated;
create policy access_grants_create_owner on public.access_grants for insert to authenticated
  with check (created_by = (select auth.uid()) and grantee_team_id is null
    and exists (select 1 from public.datasets d where d.id = dataset_id and d.owner_id = (select auth.uid()))
    and exists (select 1 from public.access_requests r where r.id = request_id and r.dataset_id = access_grants.dataset_id
      and r.requester_id is not null and r.requester_id = access_grants.grantee_user_id));
create policy access_grants_read on public.access_grants for select to authenticated
  using (grantee_user_id = (select auth.uid())
    or exists (select 1 from public.datasets d where d.id = dataset_id and d.owner_id = (select auth.uid())));
create policy access_grants_update_owner on public.access_grants for update to authenticated
  using (exists (select 1 from public.datasets d where d.id = dataset_id and d.owner_id = (select auth.uid())))
  with check (exists (select 1 from public.datasets d where d.id = dataset_id and d.owner_id = (select auth.uid())));
create policy access_grants_delete_owner on public.access_grants for delete to authenticated
  using (exists (select 1 from public.datasets d where d.id = dataset_id and d.owner_id = (select auth.uid())));

-- 13b. Admin panel: product type in the dataset list and editor. Same bodies as 20261125150000 plus product_type;
-- create or replace keeps the existing execute grants.
create or replace function public.admin_list(section text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  case section
  when 'requests' then
    select jsonb_agg(to_jsonb(r) order by r.created_at desc) into result from public.contact_requests r;
  when 'subscribers' then
    select jsonb_agg(to_jsonb(s) order by s.created_at desc) into result from public.newsletter_subscribers s;
  when 'users' then
    select jsonb_agg(coalesce(to_jsonb(p), '{}'::jsonb) || jsonb_build_object(
        'user_id', u.id, 'email', u.email, 'registered_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at,
        'has_profile', p.user_id is not null, 'organization_name', o.name,
        'is_admin', exists (select 1 from public.admins a where a.user_id = u.id))
      order by u.created_at desc) into result
    from auth.users u
    left join public.profiles p on p.user_id = u.id
    left join public.organizations o on o.id = p.organization_id;
  when 'organizations' then
    select jsonb_agg(to_jsonb(o) || jsonb_build_object(
        'users', (select count(*) from public.profiles p where p.organization_id = o.id),
        'datasets', (select count(*) from public.datasets d where d.organization_id = o.id))
      order by o.created_at desc, o.name) into result
    from public.organizations o;
  when 'datasets' then
    select jsonb_agg(jsonb_build_object(
        'id', d.id, 'title', d.title, 'description', d.description, 'category', d.category, 'kind', d.kind, 'product_type', d.product_type,
        'organization_id', d.organization_id, 'organization_name', o.name, 'owner_email', u.email,
        'publication_status', d.publication_status, 'access_type', d.access_type, 'license_id', d.license_id,
        'record_count', d.record_count, 'created_at', d.created_at, 'updated_at', d.updated_at)
      order by d.updated_at desc) into result
    from public.datasets d
    left join public.organizations o on o.id = d.organization_id
    left join auth.users u on u.id = d.owner_id;
  else
    raise exception 'Unknown section %', section using errcode = '22023';
  end case;
  return coalesce(result, '[]'::jsonb);
end;
$$;

create or replace function public.admin_update(section text, row_id text, patch jsonb) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  target text; pk text; allowed text[]; columns text; source_columns text;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select v.target, v.pk, v.allowed into target, pk, allowed from (values
    ('requests', 'contact_requests', 'id', array['status', 'admin_note']),
    ('users', 'profiles', 'user_id', array['name', 'role', 'organization_id', 'is_verified']),
    ('organizations', 'organizations', 'id', array['name', 'name_ru', 'name_en', 'name_uz', 'type', 'country', 'website', 'is_verified']),
    ('datasets', 'datasets', 'id', array['title', 'description', 'category', 'organization_id', 'publication_status', 'access_type', 'license_id', 'product_type'])
  ) as v(section, target, pk, allowed) where v.section = admin_update.section;
  if target is null then
    raise exception 'Unknown section %', section using errcode = '22023';
  end if;
  select string_agg(format('%I', key), ', '), string_agg(format('r.%I', key), ', ')
    into columns, source_columns
    from jsonb_object_keys(patch) as key where key = any(allowed);
  if columns is null then return; end if;
  execute format('update public.%I as t set (%s) = (select %s from jsonb_populate_record(t, $1) as r)%s where t.%I::text = $2',
    target, columns, source_columns, case when target = 'datasets' then ', updated_at = now()' else '' end, pk)
    using patch, row_id;
end;
$$;

-- 14. Function privileges -----------------------------------------------------------------
revoke all on function public.has_doi(jsonb), public.is_scientist(uuid), public.owner_rating_counts(uuid),
  public.next_billing_date(date, integer), public.coin_apply(uuid, integer, text, text, date),
  public.profiles_coin_bonus(), public.datasets_publication_bonus(), public.datasets_rating_journal(),
  public.product_likes_journal(), public.charge_ranking_fees(), public.set_ranking_participation(boolean),
  public.scientist_ranking(), public.my_rating_summary(), public.product_like_count(text),
  public.toggle_product_like(text), public.has_product_grant(text), public.can_request_access(text),
  public.get_granted_product(uuid), public.my_access_grants()
  from public, anon, authenticated;
grant execute on function public.has_doi(jsonb), public.scientist_ranking(), public.product_like_count(text),
  public.can_request_access(text), public.has_product_grant(text) to anon, authenticated;
grant execute on function public.set_ranking_participation(boolean), public.my_rating_summary(),
  public.toggle_product_like(text), public.get_granted_product(uuid), public.my_access_grants() to authenticated;

-- 15. Daily ranking fee ---------------------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('core-ranking-fees', '10 0 * * *', 'select public.charge_ranking_fees()');
