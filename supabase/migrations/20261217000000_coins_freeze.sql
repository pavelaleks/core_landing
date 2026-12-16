-- Task 010: freeze coins. File access depends only on the author's permission;
-- a download is recorded in file_downloads instead of being paid for.
-- Kept as they are: coin_transactions, profiles.coin_balance and the bonus triggers
-- (profiles_coin_bonus, datasets_publication_bonus, doi_bonus). Nothing is deleted.

-- 1. Download journal ---------------------------------------------------------------------
create table public.file_downloads (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  file_id uuid references public.dataset_files(id) on delete set null,
  dataset_id text not null references public.datasets(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index file_downloads_user_dataset_idx on public.file_downloads(user_id, dataset_id);
create index file_downloads_dataset_idx on public.file_downloads(dataset_id);
create index file_downloads_file_idx on public.file_downloads(file_id) where file_id is not null;
comment on table public.file_downloads is 'One row per prepared download of a file by agreement. Written only by core_files.prepare_file_download().';
alter table public.file_downloads enable row level security;
-- The downloader and the dataset owner read; nobody writes through the Data API.
create policy file_downloads_read on public.file_downloads for select to authenticated
  using (user_id = (select auth.uid()) or core_files.owns_dataset(dataset_id));
revoke all on public.file_downloads from anon, authenticated;
grant select on public.file_downloads to authenticated;
-- Past paid issues become journal rows, so authors keep their «скачано файлов» history.
insert into public.file_downloads (user_id, file_id, dataset_id, created_at)
select c.user_id, c.file_id, c.dataset_id, c.created_at
from public.coin_transactions c
where c.reason = 'file_issue' and c.amount < 0 and c.dataset_id is not null
  and exists (select 1 from public.datasets d where d.id = c.dataset_id)
  and (c.file_id is null or exists (select 1 from public.dataset_files f where f.id = c.file_id));

-- 2. Storage bytes: current permission only, no receipt -------------------------------------
-- can_read_file() already covers the owner, open published files and active grants.
create or replace function core_files.can_read_path(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.dataset_files f
    where f.storage_path = p_path and core_files.can_read_file(f.id)
  );
$$;

-- 3. Descriptors: no price. track_download tells the client to call prepare_file_download().
-- paid stays true for files by agreement so that cached older pages also take that path.
create or replace function core_files.file_descriptor(p_file uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(f) || jsonb_build_object(
    'download_price', 0,
    'paid', tracked.value,
    'track_download', tracked.value)
  from public.dataset_files f join public.datasets d on d.id = f.dataset_id
  cross join lateral (select d.license_id = 'by-agreement'
    and d.owner_id is distinct from (select auth.uid()) as value) tracked
  where f.id = p_file and core_files.can_read_file(f.id);
$$;

-- 4. Prepare a download: permission check and journal row, no coins ------------------------
create or replace function core_files.prepare_file_download(p_file uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid()); item record; free boolean := false; grant_id uuid; balance integer;
begin
  if uid is null then
    return jsonb_build_object('status', 'unavailable', 'charged', false, 'paid', false, 'balance', null, 'price', 0, 'file', null);
  end if;
  -- Older cached pages still read the balance; it is reported, never changed here.
  select p.coin_balance into balance from public.profiles p where p.user_id = uid;
  select f.*, d.owner_id dataset_owner, d.license_id, d.publication_status into item
  from public.dataset_files f join public.datasets d on d.id = f.dataset_id
  where f.id = p_file and f.ready;
  if not found then
    return jsonb_build_object('status', 'unavailable', 'charged', false, 'paid', false, 'balance', balance, 'price', 0, 'file', null);
  end if;
  free := item.dataset_owner = uid or (item.publication_status = 'published' and item.license_id = 'open-cc-by-4-0');
  if not coalesce(free, false) and item.license_id = 'by-agreement' then
    select g.id into grant_id from public.access_grants g
    where g.dataset_id = item.dataset_id and g.grantee_user_id = uid
      and (g.expires_at is null or g.expires_at > clock_timestamp())
      and (g.level = 'full' or (g.level = 'partial' and item.access_level = 'partial'))
    order by g.created_at desc, g.id desc limit 1;
  end if;
  if (not coalesce(free, false) and grant_id is null)
      or not exists (select 1 from storage.objects o where o.bucket_id = 'dataset-files' and o.name = item.storage_path) then
    return jsonb_build_object('status', 'unavailable', 'charged', false, 'paid', false, 'balance', balance, 'price', 0, 'file', null);
  end if;
  if item.dataset_owner is distinct from uid then
    insert into public.file_downloads (user_id, file_id, dataset_id) values (uid, p_file, item.dataset_id);
  end if;
  return jsonb_build_object('status', 'ready', 'charged', false, 'paid', true, 'balance', balance, 'price', 0,
    'file', (to_jsonb(item) - 'dataset_owner' - 'license_id' - 'publication_status')
      || jsonb_build_object('download_price', 0, 'paid', true, 'track_download', item.dataset_owner is distinct from uid));
end;
$$;

-- 5. Granted product: no balance in the payload -------------------------------------------
create or replace function core_files.granted_product(p_grant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', (select auth.uid()),
    'grant_id', g.id, 'level', g.level, 'expires_at', g.expires_at,
    'content_available', jsonb_array_length(materials.files) > 0, 'files', materials.files,
    'id', d.id, 'product_type', d.product_type, 'title', d.title, 'description', d.description,
    'author', owner.name, 'organization', jsonb_build_object('id', o.id, 'name', o.name,
      'name_ru', o.name_ru, 'name_en', o.name_en, 'name_uz', o.name_uz),
    'license_id', d.license_id, 'publication_status', d.publication_status,
    'likes', public.product_like_count(d.id), 'created_at', d.created_at, 'updated_at', d.updated_at)
  from public.access_grants g join public.datasets d on d.id = g.dataset_id
  left join public.organizations o on o.id = d.organization_id
  left join public.profiles owner on owner.user_id = d.owner_id
  cross join lateral (
    select coalesce(jsonb_agg(core_files.file_descriptor(f.id) order by f.created_at, f.id), '[]'::jsonb) files
    from public.dataset_files f where f.dataset_id = d.id and f.ready and d.license_id = 'by-agreement'
      and (g.level = 'full' or (g.level = 'partial' and f.access_level = 'partial'))
  ) materials
  where (select auth.uid()) is not null and g.id = p_grant
    and g.grantee_user_id = (select auth.uid()) and (g.expires_at is null or g.expires_at > now());
$$;

-- 6. Requests: «скачано файлов» from the journal (old key kept for cached pages) -------------
create or replace function core_files.access_request_payload(p_request uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'dataset_id', r.dataset_id, 'requester_id', r.requester_id,
    'product', jsonb_build_object('id', d.id, 'title', d.title, 'owner_id', d.owner_id),
    'name', case when r.requester_id is not null then coalesce(p.name, '') else r.name end,
    'contact', case when r.requester_id is not null then coalesce(u.email, '') else r.contact end,
    'organization_name', coalesce(o.name_ru, o.name, o.name_en, o.name_uz, ''),
    'message', r.message, 'created_at', r.created_at, 'status', r.status, 'decided_at', r.decided_at,
    'effective_status', case when r.status = 'approved' and grant_info.id is null then 'revoked'
      when r.status = 'approved' and grant_info.expires_at is not null and grant_info.expires_at <= now() then 'expired'
      else r.status end,
    'grant_id', grant_info.id, 'level', grant_info.level, 'expires_at', grant_info.expires_at,
    'downloaded_file_count', downloads.files, 'paid_file_count', downloads.files)
  from public.access_requests r join public.datasets d on d.id = r.dataset_id
  left join public.profiles p on p.user_id = r.requester_id
  left join auth.users u on u.id = r.requester_id
  left join public.organizations o on o.id = p.organization_id
  left join lateral (
    select g.id, g.level, g.expires_at from public.access_grants g where g.request_id = r.id
    order by (g.expires_at is null or g.expires_at > now()) desc, g.created_at desc, g.id desc limit 1
  ) grant_info on true
  cross join lateral (
    select count(distinct coalesce(fd.file_id::text, fd.id::text)) files from public.file_downloads fd
    where fd.user_id = r.requester_id and fd.dataset_id = r.dataset_id
  ) downloads
  where (select auth.uid()) is not null and r.id = p_request
    and (r.requester_id = (select auth.uid()) or d.owner_id = (select auth.uid()));
$$;

-- 7. Scientist ranking participation: free, no monthly fee ----------------------------------
create or replace function public.set_ranking_participation(p_enabled boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or not public.is_scientist(uid) then
    raise exception 'Рейтинг учёных доступен преподавателям и сотрудникам университета' using errcode = '42501';
  end if;
  if not p_enabled then
    update public.profiles set ranking_enabled = false where user_id = uid;
    return;
  end if;
  if not exists (select 1 from public.profiles p where p.user_id = uid and p.is_verified) then
    raise exception 'Участие в рейтинге откроется после подтверждения профиля командой CORE' using errcode = '42501';
  end if;
  update public.profiles set ranking_enabled = true, ranking_paid_until = 'infinity'::date where user_id = uid;
end;
$$;

-- Current participants stay listed after their paid period: there is no fee to renew it.
update public.profiles set ranking_paid_until = 'infinity'::date
where ranking_enabled and (ranking_paid_until is null or ranking_paid_until <> 'infinity'::date);

do $$
begin
  if exists (select 1 from cron.job where jobname = 'core-ranking-fees') then
    perform cron.unschedule('core-ranking-fees');
  end if;
end;
$$;

notify pgrst, 'reload schema';
