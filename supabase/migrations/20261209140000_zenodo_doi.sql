-- Task 005: DOI for CORE products through the CORE community on Zenodo.
-- The browser only requests a DOI; the Zenodo token lives in the zenodo-doi Edge Function.
-- Open products send all ready files; by-agreement products send only demo files (access_level = 'partial')
-- after CORE moderation. The first DOI of a product earns 20 coins.

-- 1. ORCID on the profile ---------------------------------------------------------------
-- ISO 7064 MOD 11-2 check digit, as ORCID defines it.
create function public.orcid_valid(p_orcid text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare digits text; total integer := 0; remainder integer; expected text;
begin
  if p_orcid is null or p_orcid !~ '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$' then return false; end if;
  digits := replace(p_orcid, '-', '');
  for i in 1..15 loop
    total := (total + substr(digits, i, 1)::integer) * 2;
  end loop;
  remainder := (12 - total % 11) % 11;
  expected := case when remainder = 10 then 'X' else remainder::text end;
  return expected = substr(digits, 16, 1);
end;
$$;
comment on function public.orcid_valid(text) is 'Format and ISO 7064 MOD 11-2 check digit of an ORCID iD such as 0000-0002-1825-0097.';

alter table public.profiles
  add column orcid text check (orcid is null or public.orcid_valid(orcid)),
  add column orcid_confirmed boolean not null default false;
create unique index profiles_orcid_unique on public.profiles(orcid) where orcid is not null;
comment on column public.profiles.orcid is 'ORCID iD of the person. Required for a DOI. Links works when the name is spelled differently.';
comment on column public.profiles.orcid_confirmed is 'CORE checked that the ORCID belongs to this person. Reset by any ORCID change outside the admin panel.';
grant update (orcid) on public.profiles to authenticated;

-- Accept a pasted https://orcid.org/ link, spaces and a lowercase x. A changed ORCID needs a new check.
create function public.profiles_normalize_orcid() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.orcid := nullif(upper(regexp_replace(btrim(coalesce(new.orcid, '')), '^(https?://)?(www\.)?orcid\.org/', '', 'i')), '');
  if new.orcid is null then
    new.orcid_confirmed := false;
  elsif tg_op = 'UPDATE' and new.orcid is distinct from old.orcid
      and new.orcid_confirmed is not distinct from old.orcid_confirmed then
    new.orcid_confirmed := false;
  elsif tg_op = 'INSERT' then
    new.orcid_confirmed := false;
  end if;
  return new;
end;
$$;
create trigger profiles_normalize_orcid before insert or update of orcid, orcid_confirmed on public.profiles
  for each row execute function public.profiles_normalize_orcid();

-- 2. DOI on the product -----------------------------------------------------------------
-- Written only by the server. doi is the latest published version, doi_concept resolves to all versions.
alter table public.datasets
  add column doi text unique check (doi is null or doi ~ '^10\.[0-9]{4,9}/\S+$'),
  add column doi_concept text check (doi_concept is null or doi_concept ~ '^10\.[0-9]{4,9}/\S+$');
comment on column public.datasets.doi is 'DOI of the latest version published through CORE on Zenodo. Never set from the browser.';
comment on column public.datasets.doi_concept is 'Zenodo concept DOI: always resolves to the newest version.';

-- The ranking counts a DOI from CORE and the earlier doi.org links of imported products alike.
create function public.dataset_has_doi(p_links jsonb, p_doi text) returns boolean
language sql immutable set search_path = '' as $$
  select p_doi is not null or public.has_doi(p_links);
$$;

create or replace function public.owner_rating_counts(p_owner uuid, out with_doi integer, out without_doi integer, out likes integer)
language sql stable security definer set search_path = '' as $$
  select
    (select count(*)::integer from public.datasets d where d.owner_id = p_owner and d.publication_status = 'published' and public.dataset_has_doi(d.links, d.doi)),
    (select count(*)::integer from public.datasets d where d.owner_id = p_owner and d.publication_status = 'published' and not public.dataset_has_doi(d.links, d.doi)),
    (select count(*)::integer from public.product_likes l join public.datasets d on d.id = l.dataset_id
      where d.owner_id = p_owner and d.publication_status = 'published');
$$;

-- Same body as 20261205120000 with dataset_has_doi(links, doi).
create or replace function public.datasets_rating_journal() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  old_state text; new_state text; why text; c record; like_total integer;
begin
  if new.owner_id is null then return null; end if;
  if tg_op = 'UPDATE' and old.publication_status = 'published' then
    old_state := case when public.dataset_has_doi(old.links, old.doi) then 'doi' else 'no_doi' end;
  end if;
  if new.publication_status = 'published' then
    new_state := case when public.dataset_has_doi(new.links, new.doi) then 'doi' else 'no_doi' end;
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
drop trigger datasets_rating_journal on public.datasets;
create trigger datasets_rating_journal after insert or update of publication_status, links, doi on public.datasets
  for each row execute function public.datasets_rating_journal();

-- 3. Coins: +20 for the first DOI of a product -------------------------------------------
alter table public.coin_transactions drop constraint coin_transactions_reason_check;
alter table public.coin_transactions add constraint coin_transactions_reason_check
  check (reason in ('profile_bonus', 'first_publication', 'ranking_fee', 'file_issue', 'adjustment', 'doi_bonus'));
-- A bonus of a deleted product (dataset_id set to null) leaves the index, as for first_publication.
drop index public.coin_transactions_once;
create unique index coin_transactions_once on public.coin_transactions
  (user_id, reason, coalesce(dataset_id, ''), coalesce(period, 'infinity'::date))
  where reason not in ('adjustment', 'file_issue') and not (reason in ('first_publication', 'doi_bonus') and dataset_id is null);

-- 4. Zenodo deposits ----------------------------------------------------------------------
create table public.dataset_doi_deposits (
  id uuid primary key default gen_random_uuid(),
  dataset_id text references public.datasets(id) on delete set null,
  dataset_title text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('open', 'demo')),
  version text,
  status text not null check (status in ('moderation', 'queued', 'processing', 'published', 'rejected', 'failed')),
  consent_version text not null check (char_length(consent_version) between 1 and 40),
  consent_at timestamptz not null default now(),
  zenodo_id bigint,
  doi text,
  concept_doi text,
  record_url text,
  file_ids uuid[],
  error text,
  moderator_note text check (char_length(moderator_note) <= 2000),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  attempts integer not null default 0,
  claimed_at timestamptz,
  requested_at timestamptz not null default now(),
  published_at timestamptz,
  updated_at timestamptz not null default now()
);
-- One unfinished request per product. A failed one is retried, not duplicated.
create unique index dataset_doi_deposits_active on public.dataset_doi_deposits(dataset_id)
  where status in ('moderation', 'queued', 'processing', 'failed');
create index dataset_doi_deposits_dataset_idx on public.dataset_doi_deposits(dataset_id, requested_at desc);
create index dataset_doi_deposits_owner_idx on public.dataset_doi_deposits(owner_id, requested_at desc);
create index dataset_doi_deposits_status_idx on public.dataset_doi_deposits(status) where status in ('moderation', 'queued');
comment on column public.dataset_doi_deposits.file_ids is 'Demo files approved by the moderator. Files added after approval are not sent.';
comment on table public.dataset_doi_deposits is 'One row per Zenodo version requested through CORE. Survives product deletion: a DOI is permanent.';

alter table public.dataset_doi_deposits enable row level security;
revoke all on public.dataset_doi_deposits from public, anon, authenticated;
grant all on public.dataset_doi_deposits to service_role;
grant select on public.dataset_doi_deposits to authenticated;
create policy dataset_doi_deposits_read_own on public.dataset_doi_deposits for select to authenticated
  using (owner_id = (select auth.uid()));

-- 5. Private logic --------------------------------------------------------------------------
create schema core_doi;
revoke all on schema core_doi from public, anon, authenticated;
grant usage on schema core_doi to authenticated;

-- Why a product cannot get a DOI now. Empty array: it can.
create function core_doi.blockers(p_dataset text, p_user uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare d public.datasets; p public.profiles; result text[] := '{}'; last_version text; has_last boolean;
begin
  select * into d from public.datasets where id = p_dataset;
  if not found or d.owner_id is distinct from p_user then return array['not_owner']; end if;
  select * into p from public.profiles where user_id = p_user;
  if not found or not p.is_verified then result := array_append(result, 'profile_not_verified'); end if;
  if p.user_id is not null and nullif(btrim(p.name), '') is null then result := array_append(result, 'name_missing'); end if;
  if p.user_id is not null and p.orcid is null then result := array_append(result, 'orcid_missing');
  elsif p.user_id is not null and not p.orcid_confirmed then result := array_append(result, 'orcid_unconfirmed'); end if;
  if d.publication_status <> 'published' then result := array_append(result, 'not_published'); end if;
  if d.license_id is null or d.license_id not in ('open-cc-by-4-0', 'by-agreement') then result := array_append(result, 'mode_unsupported'); end if;
  if nullif(btrim(coalesce(d.description ->> 'en', d.description ->> 'ru', d.description ->> 'uz', '')), '') is null then
    result := array_append(result, 'description_missing');
  end if;
  if d.license_id = 'open-cc-by-4-0' and not exists (select 1 from public.dataset_files f where f.dataset_id = d.id and f.ready) then
    result := array_append(result, 'files_missing');
  elsif d.license_id = 'by-agreement' and not exists (select 1 from public.dataset_files f where f.dataset_id = d.id and f.ready and f.access_level = 'partial') then
    result := array_append(result, 'demo_missing');
  end if;
  select true, x.version into has_last, last_version from public.dataset_doi_deposits x
    where x.dataset_id = d.id and x.status = 'published' order by x.published_at desc limit 1;
  if has_last and d.data_version is not distinct from last_version then result := array_append(result, 'version_unchanged'); end if;
  return result;
end;
$$;

create function core_doi.deposit_json(x public.dataset_doi_deposits) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(x) - array['reviewed_by', 'claimed_at', 'attempts'];
$$;

-- What the owner sees in the product card: current request, latest DOI and what is missing.
create function core_doi.doi_state(p_dataset text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); current_deposit public.dataset_doi_deposits; last_published public.dataset_doi_deposits;
begin
  if uid is null or not exists (select 1 from public.datasets where id = p_dataset and owner_id = uid) then
    raise exception 'Only the product owner can request a DOI' using errcode = '42501';
  end if;
  select * into current_deposit from public.dataset_doi_deposits
    where dataset_id = p_dataset order by requested_at desc limit 1;
  select * into last_published from public.dataset_doi_deposits
    where dataset_id = p_dataset and status = 'published' order by published_at desc limit 1;
  return jsonb_build_object(
    'current', case when current_deposit.id is null then null else core_doi.deposit_json(current_deposit) end,
    'published', case when last_published.id is null then null else core_doi.deposit_json(last_published) end,
    'blockers', to_jsonb(core_doi.blockers(p_dataset, uid)),
    'bonus_available', last_published.id is null);
end;
$$;

create function core_doi.request_doi(p_dataset text, p_consent_version text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid(); d public.datasets; problems text[]; existing public.dataset_doi_deposits; created public.dataset_doi_deposits;
begin
  if uid is null then raise exception 'Sign in to request a DOI' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_consent_version, '')), '') is null then
    raise exception 'Confirm that the DOI is permanent' using errcode = '22023';
  end if;
  select * into d from public.datasets where id = p_dataset for update;
  if not found or d.owner_id is distinct from uid then
    raise exception 'Only the product owner can request a DOI' using errcode = '42501';
  end if;
  select * into existing from public.dataset_doi_deposits
    where dataset_id = p_dataset and status in ('moderation', 'queued', 'processing', 'failed');
  if found then return core_doi.deposit_json(existing); end if;
  problems := core_doi.blockers(p_dataset, uid);
  if cardinality(problems) > 0 then
    raise exception 'DOI is not available yet: %', array_to_string(problems, ', ') using errcode = 'P0001', hint = array_to_string(problems, ',');
  end if;
  if (select count(*) from public.dataset_doi_deposits where owner_id = uid and requested_at > now() - interval '1 day') >= 5 then
    raise exception 'No more than 5 DOI requests a day' using errcode = 'P0001', hint = 'daily_limit';
  end if;
  insert into public.dataset_doi_deposits (dataset_id, dataset_title, owner_id, mode, version, status, consent_version)
  values (d.id, coalesce(d.title ->> 'en', d.title ->> 'ru', d.title ->> 'uz', d.id), uid,
    case when d.license_id = 'by-agreement' then 'demo' else 'open' end, d.data_version,
    case when d.license_id = 'by-agreement' then 'moderation' else 'queued' end, btrim(p_consent_version))
  returning * into created;
  return core_doi.deposit_json(created);
end;
$$;

-- 6. Moderation in the admin panel ------------------------------------------------------------
create function public.admin_list_doi() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_admin() then raise exception 'Admin access required' using errcode = '42501'; end if;
  select jsonb_agg(to_jsonb(x) || jsonb_build_object(
      'owner_email', u.email, 'owner_name', p.name, 'orcid', p.orcid, 'orcid_confirmed', p.orcid_confirmed,
      'license_id', d.license_id, 'title', d.title, 'description', d.description,
      'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'filename', f.filename, 'size', f.size, 'access_level', f.access_level) order by f.filename)
        from public.dataset_files f where f.dataset_id = x.dataset_id and f.ready
          and (x.mode = 'open' or f.access_level = 'partial')), '[]'::jsonb))
    order by (x.status = 'moderation') desc, x.requested_at desc) into result
  from public.dataset_doi_deposits x
  left join auth.users u on u.id = x.owner_id
  left join public.profiles p on p.user_id = x.owner_id
  left join public.datasets d on d.id = x.dataset_id;
  return coalesce(result, '[]'::jsonb);
end;
$$;

create function public.admin_review_doi(p_deposit uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare result public.dataset_doi_deposits;
begin
  if not public.is_admin() then raise exception 'Admin access required' using errcode = '42501'; end if;
  if not p_approve and nullif(btrim(coalesce(p_note, '')), '') is null then
    raise exception 'Explain to the author what to change' using errcode = '22023';
  end if;
  update public.dataset_doi_deposits set
    status = case when p_approve then 'queued' else 'rejected' end,
    moderator_note = nullif(btrim(coalesce(p_note, '')), ''),
    reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now(),
    file_ids = case when p_approve then (select array_agg(f.id order by f.filename) from public.dataset_files f
      where f.dataset_id = dataset_doi_deposits.dataset_id and f.ready and f.access_level = 'partial') else file_ids end
  where id = p_deposit and status = 'moderation'
  returning * into result;
  if not found then raise exception 'The request is not waiting for moderation' using errcode = 'P0001'; end if;
  return to_jsonb(result);
end;
$$;

-- Admin panel: ORCID in the user editor. Same body as 20261205120000 plus orcid fields.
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
    ('users', 'profiles', 'user_id', array['name', 'role', 'organization_id', 'is_verified', 'orcid', 'orcid_confirmed']),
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

-- 7. Server steps of the zenodo-doi Edge Function (service_role only) ---------------------------
-- Claims a request and returns everything needed for Zenodo. A stuck run can be taken over after 15 minutes.
create function public.doi_claim_deposit(p_deposit uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare x public.dataset_doi_deposits; d public.datasets; p public.profiles; o public.organizations; previous public.dataset_doi_deposits;
begin
  update public.dataset_doi_deposits set status = 'processing', claimed_at = now(), attempts = attempts + 1, error = null, updated_at = now()
  where id = p_deposit and dataset_id is not null
    and (status in ('queued', 'failed') or (status = 'processing' and claimed_at < now() - interval '15 minutes'))
  returning * into x;
  if not found then return null; end if;
  select * into d from public.datasets where id = x.dataset_id;
  select * into p from public.profiles where user_id = x.owner_id;
  select * into o from public.organizations where id = p.organization_id;
  select * into previous from public.dataset_doi_deposits
    where dataset_id = x.dataset_id and status = 'published' and zenodo_id is not null order by published_at desc limit 1;
  return jsonb_build_object(
    'deposit', to_jsonb(x),
    'dataset', jsonb_build_object('id', d.id, 'title', d.title, 'description', d.description, 'product_type', d.product_type,
      'category', d.category, 'languages', d.languages, 'countries', d.countries, 'license_id', d.license_id,
      'data_version', d.data_version, 'publication_status', d.publication_status),
    'author', jsonb_build_object('name', p.name, 'orcid', p.orcid, 'orcid_confirmed', p.orcid_confirmed,
      'affiliation', coalesce(o.name_en, o.name)),
    'previous_zenodo_id', previous.zenodo_id,
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'filename', f.filename, 'size', f.size,
        'content_type', f.content_type, 'storage_path', f.storage_path) order by f.filename)
      from public.dataset_files f where f.dataset_id = x.dataset_id and f.ready
        and (x.mode = 'open' or (f.access_level = 'partial' and f.id = any(x.file_ids)))), '[]'::jsonb));
end;
$$;

-- Zenodo draft created: remember it so a retry continues the same draft and DOI.
create function public.doi_save_draft(p_deposit uuid, p_zenodo_id bigint, p_doi text, p_record_url text) returns void
language sql volatile security definer set search_path = '' as $$
  update public.dataset_doi_deposits set zenodo_id = p_zenodo_id, doi = coalesce(p_doi, doi),
    record_url = coalesce(p_record_url, record_url), updated_at = now()
  where id = p_deposit and status = 'processing';
$$;

create function public.doi_fail_deposit(p_deposit uuid, p_error text) returns void
language sql volatile security definer set search_path = '' as $$
  update public.dataset_doi_deposits set status = 'failed', error = left(coalesce(p_error, 'Unknown error'), 2000), updated_at = now()
  where id = p_deposit and status = 'processing';
$$;

-- Published on Zenodo: DOI on the product, bonus for the first DOI, one transaction.
create function public.doi_complete_deposit(p_deposit uuid, p_doi text, p_concept_doi text, p_record_url text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare x public.dataset_doi_deposits; first_doi boolean;
begin
  select * into x from public.dataset_doi_deposits where id = p_deposit for update;
  if not found then raise exception 'Unknown deposit' using errcode = 'P0002'; end if;
  if x.status = 'published' then return to_jsonb(x); end if;
  first_doi := not exists (select 1 from public.dataset_doi_deposits
    where dataset_id = x.dataset_id and status = 'published' and id <> x.id);
  update public.dataset_doi_deposits set status = 'published', doi = p_doi, concept_doi = p_concept_doi,
    record_url = p_record_url, error = null, published_at = now(), updated_at = now()
  where id = p_deposit returning * into x;
  if x.dataset_id is not null then
    update public.datasets set doi = p_doi, doi_concept = coalesce(p_concept_doi, doi_concept) where id = x.dataset_id;
    if first_doi then perform public.coin_apply(x.owner_id, 20, 'doi_bonus', x.dataset_id); end if;
  end if;
  return to_jsonb(x);
end;
$$;

-- 8. Public wrappers and privileges ------------------------------------------------------------
create function public.dataset_doi_state(p_dataset text) returns jsonb
language sql stable security invoker set search_path = '' as $$ select core_doi.doi_state(p_dataset); $$;
create function public.request_dataset_doi(p_dataset text, p_consent_version text) returns jsonb
language sql volatile security invoker set search_path = '' as $$ select core_doi.request_doi(p_dataset, p_consent_version); $$;

revoke all on function core_doi.blockers(text, uuid), core_doi.deposit_json(public.dataset_doi_deposits),
  core_doi.doi_state(text), core_doi.request_doi(text, text) from public, anon, authenticated;
grant execute on function core_doi.doi_state(text), core_doi.request_doi(text, text) to authenticated;

revoke all on function public.orcid_valid(text), public.profiles_normalize_orcid(), public.dataset_has_doi(jsonb, text),
  public.dataset_doi_state(text), public.request_dataset_doi(text, text), public.admin_list_doi(),
  public.admin_review_doi(uuid, boolean, text), public.doi_claim_deposit(uuid), public.doi_save_draft(uuid, bigint, text, text),
  public.doi_fail_deposit(uuid, text), public.doi_complete_deposit(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.orcid_valid(text), public.dataset_has_doi(jsonb, text) to anon, authenticated;
grant execute on function public.dataset_doi_state(text), public.request_dataset_doi(text, text),
  public.admin_list_doi(), public.admin_review_doi(uuid, boolean, text) to authenticated;
grant execute on function public.doi_claim_deposit(uuid), public.doi_save_draft(uuid, bigint, text, text),
  public.doi_fail_deposit(uuid, text), public.doi_complete_deposit(uuid, text, text, text) to service_role;

notify pgrst, 'reload schema';
