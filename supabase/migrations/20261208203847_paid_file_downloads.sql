-- Task 004, stages 5/6: one 30-coin receipt per immutable private file.
-- A receipt never substitutes for the author's current permission.
alter table public.coin_transactions
  add column file_id uuid references public.dataset_files(id) on delete set null,
  add column file_name text;
drop index public.coin_transactions_once;
create unique index coin_transactions_once on public.coin_transactions
  (user_id, reason, coalesce(dataset_id, ''), coalesce(period, 'infinity'::date))
  where reason not in ('adjustment', 'file_issue') and not (reason = 'first_publication' and dataset_id is null);
create unique index coin_transactions_file_once on public.coin_transactions(user_id, file_id)
  where reason = 'file_issue' and file_id is not null;
create index coin_transactions_file_idx on public.coin_transactions(file_id) where file_id is not null;
comment on column public.coin_transactions.file_id is 'Receipt for one immutable file; re-downloads still require current access. Null after file deletion.';
comment on column public.coin_transactions.file_name is 'Filename snapshot retained in the coin history after file deletion.';

alter table public.access_requests
  add column status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'revoked')),
  add column decided_at timestamptz;
create index access_requests_requester_dataset_idx on public.access_requests(requester_id, dataset_id, created_at desc, id desc);
update public.access_requests r set status = 'approved',
  decided_at = (select max(g.created_at) from public.access_grants g where g.request_id = r.id)
where exists (select 1 from public.access_grants g where g.request_id = r.id);

-- Private helpers are not Data API endpoints. Public wrappers remain SECURITY INVOKER.
create function core_files.file_descriptor(p_file uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(f) || jsonb_build_object(
    'paid', receipt.paid,
    'download_price', case when d.license_id = 'by-agreement'
      and d.owner_id is distinct from (select auth.uid()) and not receipt.paid then 30 else 0 end)
  from public.dataset_files f join public.datasets d on d.id = f.dataset_id
  cross join lateral (select exists (
    select 1 from public.coin_transactions c where c.user_id = (select auth.uid())
      and c.file_id = f.id and c.reason = 'file_issue' and c.amount < 0) paid) receipt
  where f.id = p_file and core_files.can_read_file(f.id);
$$;
revoke all on function core_files.file_descriptor(uuid) from public, anon, authenticated;

-- File metadata stays visible before payment; Storage bytes need a receipt as well.
create or replace function core_files.can_read_path(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.dataset_files f join public.datasets d on d.id = f.dataset_id
    where f.storage_path = p_path and core_files.can_read_file(f.id)
      and (d.owner_id = (select auth.uid())
        or (d.publication_status = 'published' and d.license_id = 'open-cc-by-4-0')
        or exists (select 1 from public.coin_transactions c
          where c.user_id = (select auth.uid()) and c.file_id = f.id and c.reason = 'file_issue' and c.amount < 0))
  );
$$;

create function core_files.list_dataset_files(p_dataset text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(core_files.file_descriptor(f.id) order by f.created_at, f.id), '[]'::jsonb)
  from public.dataset_files f where f.dataset_id = p_dataset and core_files.can_read_file(f.id);
$$;
revoke all on function core_files.list_dataset_files(text) from public, anon, authenticated;
grant execute on function core_files.list_dataset_files(text) to anon, authenticated;
create function public.list_dataset_files(p_dataset text) returns jsonb
language sql stable security invoker set search_path = '' as $$ select core_files.list_dataset_files(p_dataset); $$;
revoke all on function public.list_dataset_files(text) from public, anon, authenticated;
grant execute on function public.list_dataset_files(text) to anon, authenticated;

create function core_files.prepare_file_download(p_file uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid()); item record; balance integer; receipt boolean := false;
  free boolean := false; charged boolean := false; ledger_id bigint; grant_id uuid;
begin
  if uid is null then
    return jsonb_build_object('status', 'unavailable', 'charged', false, 'paid', false, 'balance', null, 'price', 0, 'file', null);
  end if;
  -- All spends of this user serialize on the same profile row, including coin_apply().
  select p.coin_balance into balance from public.profiles p where p.user_id = uid for update;
  balance := coalesce(balance, 0);
  select f.*, d.owner_id dataset_owner, d.license_id, d.publication_status into item
  from public.dataset_files f join public.datasets d on d.id = f.dataset_id
  where f.id = p_file and f.ready for share of f, d;
  if not found then
    return jsonb_build_object('status', 'unavailable', 'charged', false, 'paid', false, 'balance', balance, 'price', 0, 'file', null);
  end if;
  free := item.dataset_owner = uid or (item.publication_status = 'published' and item.license_id = 'open-cc-by-4-0');
  if not coalesce(free, false) and item.license_id = 'by-agreement' then
    select g.id into grant_id from public.access_grants g
    where g.dataset_id = item.dataset_id and g.grantee_user_id = uid
      and (g.expires_at is null or g.expires_at > clock_timestamp())
      and (g.level = 'full' or (g.level = 'partial' and item.access_level = 'partial'))
    order by g.created_at desc, g.id desc limit 1 for share;
  end if;
  if (not coalesce(free, false) and grant_id is null)
      or not exists (select 1 from storage.objects o where o.bucket_id = 'dataset-files' and o.name = item.storage_path) then
    return jsonb_build_object('status', 'unavailable', 'charged', false, 'paid', false, 'balance', balance, 'price', 0, 'file', null);
  end if;
  -- The grant could have expired while this request waited for a row lock.
  if not coalesce(free, false) and not exists (
      select 1 from public.access_grants g where g.id = grant_id
        and (g.expires_at is null or g.expires_at > clock_timestamp())) then
    return jsonb_build_object('status', 'unavailable', 'charged', false, 'paid', false, 'balance', balance, 'price', 0, 'file', null);
  end if;
  select exists (select 1 from public.coin_transactions c
    where c.user_id = uid and c.file_id = p_file and c.reason = 'file_issue' and c.amount < 0) into receipt;
  if not coalesce(free, false) and not receipt then
    if balance < 30 or not public.coin_apply(uid, -30, 'file_issue', item.dataset_id) then
      return jsonb_build_object('status', 'insufficient_coins', 'charged', false, 'paid', false,
        'balance', balance, 'price', 30, 'file', core_files.file_descriptor(p_file));
    end if;
    -- coin_apply remains the sole balance writer. Under the profile lock this is our new row.
    select c.id into ledger_id from public.coin_transactions c
    where c.user_id = uid and c.reason = 'file_issue' and c.file_id is null order by c.id desc limit 1 for update;
    update public.coin_transactions set file_id = p_file, file_name = item.filename where id = ledger_id;
    balance := balance - 30; receipt := true; charged := true;
  end if;
  return jsonb_build_object('status', 'ready', 'charged', charged, 'paid', receipt, 'balance', balance,
    'price', case when charged then 30 else 0 end,
    'file', (to_jsonb(item) - 'dataset_owner' - 'license_id' - 'publication_status')
      || jsonb_build_object('download_price', 0, 'paid', receipt));
end;
$$;
revoke all on function core_files.prepare_file_download(uuid) from public, anon, authenticated;
grant execute on function core_files.prepare_file_download(uuid) to authenticated;
create function public.prepare_file_download(p_file uuid) returns jsonb
language sql volatile security invoker set search_path = '' as $$ select core_files.prepare_file_download(p_file); $$;
revoke all on function public.prepare_file_download(uuid) from public, anon, authenticated;
grant execute on function public.prepare_file_download(uuid) to authenticated;

create or replace function core_files.granted_product(p_grant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'grant_id', g.id, 'level', g.level, 'expires_at', g.expires_at,
    'content_available', jsonb_array_length(materials.files) > 0, 'files', materials.files,
    'balance', coalesce((select p.coin_balance from public.profiles p where p.user_id = (select auth.uid())), 0),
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

-- Decisions also follow legacy grant insert/update/delete so both interfaces agree.
create function core_files.sync_request_decision() returns trigger
language plpgsql security definer set search_path = '' as $$
declare request_uuid uuid;
begin
  request_uuid := case when tg_op = 'DELETE' then old.request_id else new.request_id end;
  if request_uuid is not null then
    update public.access_requests r set
      status = case when exists (select 1 from public.access_grants g where g.request_id = r.id) then 'approved' else 'revoked' end,
      decided_at = now() where r.id = request_uuid;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function core_files.sync_request_decision() from public, anon, authenticated;
create trigger access_grants_sync_request after insert or update or delete on public.access_grants
  for each row execute function core_files.sync_request_decision();

create function core_files.access_request_payload(p_request uuid) returns jsonb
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
    'paid_file_count', (select count(*) from public.coin_transactions c where c.user_id = r.requester_id
      and c.dataset_id = r.dataset_id and c.reason = 'file_issue' and c.file_id is not null and c.amount < 0))
  from public.access_requests r join public.datasets d on d.id = r.dataset_id
  left join public.profiles p on p.user_id = r.requester_id
  left join auth.users u on u.id = r.requester_id
  left join public.organizations o on o.id = p.organization_id
  left join lateral (
    select g.id, g.level, g.expires_at from public.access_grants g where g.request_id = r.id
    order by (g.expires_at is null or g.expires_at > now()) desc, g.created_at desc, g.id desc limit 1
  ) grant_info on true
  where (select auth.uid()) is not null and r.id = p_request
    and (r.requester_id = (select auth.uid()) or d.owner_id = (select auth.uid()));
$$;
revoke all on function core_files.access_request_payload(uuid) from public, anon, authenticated;

create function core_files.list_my_access_requests(p_dataset text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(core_files.access_request_payload(r.id) order by r.created_at desc, r.id desc), '[]'::jsonb)
  from public.access_requests r where (select auth.uid()) is not null and r.requester_id = (select auth.uid())
    and (p_dataset is null or r.dataset_id = p_dataset);
$$;
create function core_files.list_incoming_access_requests() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(core_files.access_request_payload(r.id) order by r.created_at desc, r.id desc), '[]'::jsonb)
  from public.access_requests r join public.datasets d on d.id = r.dataset_id
  where (select auth.uid()) is not null and d.owner_id = (select auth.uid());
$$;
revoke all on function core_files.list_my_access_requests(text), core_files.list_incoming_access_requests() from public, anon, authenticated;
grant execute on function core_files.list_my_access_requests(text), core_files.list_incoming_access_requests() to authenticated;
create function public.list_my_access_requests(p_dataset text default null) returns jsonb
language sql stable security invoker set search_path = '' as $$ select core_files.list_my_access_requests(p_dataset); $$;
create function public.list_incoming_access_requests() returns jsonb
language sql stable security invoker set search_path = '' as $$ select core_files.list_incoming_access_requests(); $$;
revoke all on function public.list_my_access_requests(text), public.list_incoming_access_requests() from public, anon, authenticated;
grant execute on function public.list_my_access_requests(text), public.list_incoming_access_requests() to authenticated;

create function core_files.request_product_access(p_dataset text, p_message text, p_request uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); existing uuid; identity record; request_uuid uuid := coalesce(p_request, gen_random_uuid());
begin
  if uid is null then return jsonb_build_object('error', 'unavailable'); end if;
  if char_length(coalesce(p_message, '')) > 5000 then return jsonb_build_object('error', 'invalid_request'); end if;
  perform pg_advisory_xact_lock(hashtextextended('core_access:' || uid::text || ':' || coalesce(p_dataset, ''), 0));
  if p_request is not null then
    select r.id into existing from public.access_requests r where r.id = p_request and r.requester_id = uid and r.dataset_id = p_dataset;
    if found then return core_files.access_request_payload(existing); end if;
    if exists (select 1 from public.access_requests r where r.id = p_request) then return jsonb_build_object('error', 'unavailable'); end if;
  end if;
  select r.id into existing from public.access_requests r where r.requester_id = uid and r.dataset_id = p_dataset
    and (r.status = 'pending' or (r.status = 'approved' and exists (
      select 1 from public.access_grants g where g.request_id = r.id and (g.expires_at is null or g.expires_at > now()))))
    order by r.created_at desc, r.id desc limit 1;
  if found then return core_files.access_request_payload(existing); end if;
  if not public.can_request_access(p_dataset) then return jsonb_build_object('error', 'unavailable'); end if;
  select u.email, p.name into identity from auth.users u left join public.profiles p on p.user_id = u.id where u.id = uid;
  if not found or nullif(btrim(identity.email), '') is null then return jsonb_build_object('error', 'invalid_request'); end if;
  insert into public.access_requests (id, dataset_id, requester_id, name, contact, message)
  values (request_uuid, p_dataset, uid, left(coalesce(identity.name, ''), 120), left(identity.email, 500), btrim(coalesce(p_message, '')));
  return core_files.access_request_payload(request_uuid);
end;
$$;
revoke all on function core_files.request_product_access(text, text, uuid) from public, anon, authenticated;
grant execute on function core_files.request_product_access(text, text, uuid) to authenticated;
create function public.request_product_access(p_dataset text, p_message text default '', p_request uuid default null) returns jsonb
language sql volatile security invoker set search_path = '' as $$ select core_files.request_product_access(p_dataset, p_message, p_request); $$;
revoke all on function public.request_product_access(text, text, uuid) from public, anon, authenticated;
grant execute on function public.request_product_access(text, text, uuid) to authenticated;

create function core_files.respond_access_request(p_request uuid, p_decision text, p_level text, p_expires_at timestamptz) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); item record; grant_uuid uuid;
begin
  if uid is null then return jsonb_build_object('error', 'unavailable'); end if;
  select r.* into item from public.access_requests r join public.datasets d on d.id = r.dataset_id
    where r.id = p_request and d.owner_id = uid for update of r for share of d;
  if not found then return jsonb_build_object('error', 'unavailable'); end if;
  if p_decision is null or p_decision not in ('approve', 'decline', 'revoke') then return jsonb_build_object('error', 'invalid_decision'); end if;
  if p_decision in ('decline', 'revoke') then
    delete from public.access_grants where request_id = p_request;
    update public.access_requests set status = case when p_decision = 'decline' then 'declined' else 'revoked' end,
      decided_at = now() where id = p_request;
  else
    if item.requester_id is null then return jsonb_build_object('error', 'invalid_request'); end if;
    if p_level is null or p_level not in ('metadata', 'partial', 'full') then return jsonb_build_object('error', 'invalid_level'); end if;
    if p_expires_at is not null and p_expires_at <= now() then return jsonb_build_object('error', 'invalid_expiry'); end if;
    update public.access_grants set level = p_level, expires_at = p_expires_at where request_id = p_request;
    if not found then
      insert into public.access_grants (dataset_id, request_id, grantee_user_id, created_by, level, expires_at)
      values (item.dataset_id, item.id, item.requester_id, uid, p_level, p_expires_at) returning id into grant_uuid;
    end if;
    update public.access_requests set status = 'approved', decided_at = now() where id = p_request;
  end if;
  return core_files.access_request_payload(p_request);
end;
$$;
revoke all on function core_files.respond_access_request(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function core_files.respond_access_request(uuid, text, text, timestamptz) to authenticated;
create function public.respond_access_request(p_request uuid, p_decision text, p_level text default 'full', p_expires_at timestamptz default null) returns jsonb
language sql volatile security invoker set search_path = '' as $$ select core_files.respond_access_request(p_request, p_decision, p_level, p_expires_at); $$;
revoke all on function public.respond_access_request(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.respond_access_request(uuid, text, text, timestamptz) to authenticated;

notify pgrst, 'reload schema';
