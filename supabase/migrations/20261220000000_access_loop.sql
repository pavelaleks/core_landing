-- 013: the access loop works end to end.
-- 1. Demo files (access_level = 'partial') of a published by-agreement product are open to everyone.
--    They are the same files that go to Zenodo under CC BY with the DOI (see docs/modules/doi.md).
-- 2. The author gets an email about every new access request (copy to the CORE team).
-- Mail uses the Vault secrets of notify_admin(): resend_api_key, mail_from; without them nothing is sent,
-- and a mail failure never blocks the request.

-- 1. Reading files ---------------------------------------------------------------------------
create or replace function core_files.can_read_file(p_file uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.dataset_files f join public.datasets d on d.id = f.dataset_id
    where f.id = p_file and (
      (f.owner_id = (select auth.uid()) and d.owner_id = (select auth.uid()))
      or (f.ready and (
        (d.publication_status = 'published' and d.license_id = 'open-cc-by-4-0')
        or (d.publication_status = 'published' and d.license_id = 'by-agreement' and f.access_level = 'partial')
        or (d.license_id = 'by-agreement' and exists (
          select 1 from public.access_grants g where g.dataset_id = d.id
            and g.grantee_user_id = (select auth.uid())
            and (g.expires_at is null or g.expires_at > now())
            and (g.level = 'full' or (g.level = 'partial' and f.access_level = 'partial'))
        ))
      ))
    )
  );
$$;

-- Public demo files need no download journal, so anonymous visitors download them directly.
create or replace function core_files.file_descriptor(p_file uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(f) || jsonb_build_object(
    'download_price', 0,
    'paid', tracked.value,
    'track_download', tracked.value,
    'public_demo', demo.value)
  from public.dataset_files f join public.datasets d on d.id = f.dataset_id
  cross join lateral (select d.publication_status = 'published' and d.license_id = 'by-agreement'
    and f.access_level = 'partial' as value) demo
  cross join lateral (select d.license_id = 'by-agreement' and not demo.value
    and d.owner_id is distinct from (select auth.uid()) as value) tracked
  where f.id = p_file and core_files.can_read_file(f.id);
$$;

create or replace function core_files.prepare_file_download(p_file uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid()); item record; free boolean := false; grant_id uuid; balance integer;
begin
  if uid is null then
    return jsonb_build_object('status', 'unavailable', 'charged', false, 'paid', false, 'balance', null, 'price', 0, 'file', null);
  end if;
  select p.coin_balance into balance from public.profiles p where p.user_id = uid;
  select f.*, d.owner_id dataset_owner, d.license_id, d.publication_status into item
  from public.dataset_files f join public.datasets d on d.id = f.dataset_id
  where f.id = p_file and f.ready;
  if not found then
    return jsonb_build_object('status', 'unavailable', 'charged', false, 'paid', false, 'balance', balance, 'price', 0, 'file', null);
  end if;
  free := item.dataset_owner = uid
    or (item.publication_status = 'published' and item.license_id = 'open-cc-by-4-0')
    or (item.publication_status = 'published' and item.license_id = 'by-agreement' and item.access_level = 'partial');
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
  if item.dataset_owner is distinct from uid and grant_id is not null then
    insert into public.file_downloads (user_id, file_id, dataset_id) values (uid, p_file, item.dataset_id);
  end if;
  return jsonb_build_object('status', 'ready', 'charged', false, 'paid', true, 'balance', balance, 'price', 0,
    'file', (to_jsonb(item) - 'dataset_owner' - 'license_id' - 'publication_status')
      || jsonb_build_object('download_price', 0, 'paid', true, 'track_download', grant_id is not null));
end;
$$;

-- 2. Email to the author -------------------------------------------------------------------------
create function public.notify_email(recipient text, subject text, body text) returns void
language plpgsql security definer set search_path = '' as $$
declare api_key text; sender text;
begin
  if recipient is null or btrim(recipient) = '' then return; end if;
  select decrypted_secret into api_key from vault.decrypted_secrets where name = 'resend_api_key';
  select decrypted_secret into sender from vault.decrypted_secrets where name = 'mail_from';
  if api_key is null then return; end if;
  perform net.http_post(
    url := 'https://api.resend.com/emails',
    body := jsonb_build_object('from', coalesce(sender, 'CORE <noreply@coredata.uz>'),
      'to', jsonb_build_array(btrim(recipient)), 'subject', subject, 'text', body),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || api_key));
exception when others then
  raise warning 'notify_email failed: %', sqlerrm;
end;
$$;
revoke all on function public.notify_email(text, text, text) from public, anon, authenticated;

create function public.notify_access_request() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  ds record; owner_email text; requester text; org text; body text;
begin
  select d.id, d.title, d.owner_id into ds from public.datasets d where d.id = new.dataset_id;
  select u.email into owner_email from auth.users u where u.id = ds.owner_id;
  select coalesce(nullif(p.name, ''), new.name), o.name into requester, org
  from (select 1) x
  left join public.profiles p on p.user_id = new.requester_id
  left join public.organizations o on o.id = p.organization_id;
  body := 'Запрос доступа к набору «' || coalesce(ds.title->>'ru', ds.title->>'en', ds.title->>'uz', new.dataset_id) || '»'
    || E'\n\nКто: ' || coalesce(nullif(requester, ''), new.name, '—')
    || E'\nОрганизация: ' || coalesce(org, '—')
    || E'\nКонтакт: ' || new.contact
    || case when btrim(new.message) <> '' then E'\nКомментарий: ' || new.message else '' end
    || E'\n\nОтветить: открыть доступ или отказать — https://coredata.uz/app/index.html#access'
    || E'\n\nВы получили это письмо, потому что опубликовали набор в CORE (coredata.uz).';
  if owner_email is not null then
    perform public.notify_email(owner_email, 'CORE: запрос доступа к вашему набору', body);
  end if;
  perform public.notify_admin('CORE: новый запрос доступа', body
    || E'\n\nАвтор набора: ' || coalesce(owner_email, 'нет владельца (импортированная карточка)'));
  return new;
exception when others then
  raise warning 'notify_access_request failed: %', sqlerrm;
  return new;
end;
$$;
revoke all on function public.notify_access_request() from public, anon, authenticated;

create trigger access_requests_notify_author
  after insert on public.access_requests
  for each row execute function public.notify_access_request();
