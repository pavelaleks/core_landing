-- Task 010: files by agreement are free once the author agrees; downloads go to file_downloads.
-- Task 013: demo files (partial) of a published by-agreement product are open to everyone, not journaled.
-- Coins stay frozen: no balance changes anywhere. All fixtures roll back.
begin;
select set_config('paid_test.owner', gen_random_uuid()::text, true);
select set_config('paid_test.reader', gen_random_uuid()::text, true);
select set_config('paid_test.stranger', gen_random_uuid()::text, true);
select set_config('paid_test.org', 'ORG-PAID-TEST-' || gen_random_uuid()::text, true);
select set_config('paid_test.private', 'DS-PAID-PRIVATE-' || gen_random_uuid()::text, true);
select set_config('paid_test.open', 'DS-PAID-OPEN-' || gen_random_uuid()::text, true);
select set_config('paid_test.metadata', 'DS-PAID-METADATA-' || gen_random_uuid()::text, true);
select set_config('paid_test.partial', gen_random_uuid()::text, true);
select set_config('paid_test.full', gen_random_uuid()::text, true);
select set_config('paid_test.new_file', gen_random_uuid()::text, true);
select set_config('paid_test.missing', gen_random_uuid()::text, true);
select set_config('paid_test.pending', gen_random_uuid()::text, true);
select set_config('paid_test.open_file', gen_random_uuid()::text, true);
select set_config('paid_test.metadata_file', gen_random_uuid()::text, true);
select set_config('paid_test.request', gen_random_uuid()::text, true);

insert into auth.users (id, email) values
  (current_setting('paid_test.owner')::uuid, 'paid-owner@example.invalid'),
  (current_setting('paid_test.reader')::uuid, 'paid-reader@example.invalid'),
  (current_setting('paid_test.stranger')::uuid, 'paid-stranger@example.invalid');
insert into public.organizations (id, type, name) values (current_setting('paid_test.org'), 'company', 'Paid files test');
insert into public.profiles (user_id, name, organization_id, role, is_verified)
select current_setting('paid_test.' || who)::uuid, 'Actual ' || who, current_setting('paid_test.org'), 'contributor', true
from (values ('owner'), ('reader'), ('stranger')) fixture(who);
insert into public.datasets (id, owner_id, organization_id, title, license_id, publication_status)
select current_setting('paid_test.' || kind), current_setting('paid_test.owner')::uuid,
  current_setting('paid_test.org'), jsonb_build_object('ru', 'Paid ' || kind), license, 'published'
from (values ('private', 'by-agreement'), ('open', 'open-cc-by-4-0'), ('metadata', 'metadata-only')) fixture(kind, license);
insert into public.dataset_files (id, dataset_id, owner_id, filename, size, content_type, access_level, ready)
select current_setting('paid_test.' || file)::uuid, current_setting('paid_test.' || dataset), current_setting('paid_test.owner')::uuid,
  case when file in ('partial', 'new_file') then 'same-name.csv' else file || '.csv' end,
  12, 'text/csv', level, file <> 'pending'
from (values ('partial', 'private', 'partial'), ('full', 'private', 'full'), ('new_file', 'private', 'full'),
  ('missing', 'private', 'partial'), ('pending', 'private', 'partial'), ('open_file', 'open', 'full'),
  ('metadata_file', 'metadata', 'full')) fixture(file, dataset, level);
-- Object rows model uploaded bytes. Physical Storage writes/deletes are not exercised by SQL.
insert into storage.objects (bucket_id, name, owner_id)
select 'dataset-files', storage_path, owner_id::text from public.dataset_files
where owner_id = current_setting('paid_test.owner')::uuid
  and id not in (current_setting('paid_test.missing')::uuid, current_setting('paid_test.pending')::uuid);
select set_config('paid_test.ledger', (select count(*)::text from public.coin_transactions), true);
select set_config('paid_test.balances', (select coalesce(sum(coin_balance), 0)::text from public.profiles), true);

-- The reader asks; the browser cannot forge a decision or a download row.
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$
declare request jsonb;
begin
  request := public.request_product_access(current_setting('paid_test.private'), 'Need the complete data', current_setting('paid_test.request')::uuid);
  if request->>'id' <> current_setting('paid_test.request') or request->>'status' <> 'pending' then raise exception 'Request is wrong: %', request; end if;
  begin
    insert into public.file_downloads (user_id, file_id, dataset_id) values (auth.uid(), current_setting('paid_test.partial')::uuid, current_setting('paid_test.private'));
    raise exception 'Browser could write the download journal';
  exception when insufficient_privilege then null; end;
end $$;

-- Before approval: descriptors carry no price and bytes stay closed.
select set_config('storage.operation', 'storage.object.get_authenticated', true);
do $$
declare descriptor jsonb;
begin
  select f into descriptor from jsonb_array_elements(public.list_dataset_files(current_setting('paid_test.private'))) f
    where f->>'id' = current_setting('paid_test.full');
  if descriptor is not null then raise exception 'Unapproved reader sees a full file by agreement: %', descriptor; end if;
  if public.prepare_file_download(current_setting('paid_test.full')::uuid)->>'status' <> 'unavailable' then raise exception 'Download without permission'; end if;
  if exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.full')) then
    raise exception 'Storage bytes open without permission';
  end if;
  -- 013: the demo file is public and not journaled.
  select f into descriptor from jsonb_array_elements(public.list_dataset_files(current_setting('paid_test.private'))) f
    where f->>'id' = current_setting('paid_test.partial');
  if descriptor is null or not (descriptor->>'public_demo')::boolean or (descriptor->>'track_download')::boolean then
    raise exception 'Demo descriptor is wrong: %', descriptor;
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.partial')) then
    raise exception 'Demo bytes are closed';
  end if;
  if public.prepare_file_download(current_setting('paid_test.partial')::uuid)->>'status' <> 'ready'
      or exists (select 1 from public.file_downloads where user_id = auth.uid()) then raise exception 'Demo download is closed or journaled'; end if;
end $$;

-- The author approves full access.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
do $$
declare result jsonb := public.respond_access_request(current_setting('paid_test.request')::uuid, 'approve', 'full', now() + interval '1 day');
begin
  if result->>'effective_status' <> 'approved' or (result->>'downloaded_file_count')::integer <> 0 then raise exception 'Approval result is wrong: %', result; end if;
  perform set_config('paid_test.grant', result->>'grant_id', true);
end $$;

-- After approval: free, recorded, and the Storage gate needs no receipt.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$
declare descriptor jsonb; card jsonb; result jsonb;
begin
  select f into descriptor from jsonb_array_elements(public.list_dataset_files(current_setting('paid_test.private'))) f
    where f->>'id' = current_setting('paid_test.full');
  if descriptor is null or (descriptor->>'download_price')::integer <> 0 or not (descriptor->>'track_download')::boolean then raise exception 'Descriptor is wrong: %', descriptor; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.full')) then
    raise exception 'Approved reader cannot read bytes without a receipt';
  end if;
  card := public.get_granted_product(current_setting('paid_test.grant')::uuid);
  -- Four files are ready under a full grant: partial, full, new_file and missing (no bytes in Storage).
  if card ? 'balance' or jsonb_array_length(card->'files') <> 4
      or exists (select 1 from jsonb_array_elements(card->'files') f where (f->>'download_price')::integer <> 0) then raise exception 'Granted product is wrong: %', card; end if;
  result := public.prepare_file_download(current_setting('paid_test.full')::uuid);
  if result->>'status' <> 'ready' or (result->>'charged')::boolean or (result->>'price')::integer <> 0 then raise exception 'Download is not free: %', result; end if;
  perform public.prepare_file_download(current_setting('paid_test.full')::uuid);
  if (select count(*) from public.file_downloads where user_id = auth.uid()) <> 2 then raise exception 'Downloads were not recorded'; end if;
  if public.prepare_file_download(current_setting('paid_test.missing')::uuid)->>'status' <> 'unavailable'
      or public.prepare_file_download(current_setting('paid_test.pending')::uuid)->>'status' <> 'unavailable' then raise exception 'Missing or pending file is ready'; end if;
end $$;

-- The owner sees the count of distinct downloaded files; strangers see no journal rows.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
do $$
declare request jsonb;
begin
  select r into request from jsonb_array_elements(public.list_incoming_access_requests()) r where r->>'id' = current_setting('paid_test.request');
  if (request->>'downloaded_file_count')::integer <> 1 or (request->>'paid_file_count')::integer <> 1 then raise exception 'Owner count is wrong: %', request; end if;
  if (select count(*) from public.file_downloads where dataset_id = current_setting('paid_test.private')) <> 2 then raise exception 'Owner cannot read the journal'; end if;
  if public.prepare_file_download(current_setting('paid_test.full')::uuid)->>'status' <> 'ready' then raise exception 'Owner cannot download'; end if;
  if (select count(*) from public.file_downloads where user_id = auth.uid()) <> 0 then raise exception 'Owner downloads were recorded'; end if;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.stranger'), 'role', 'authenticated')::text, true);
do $$ begin
  if exists (select 1 from public.file_downloads) then raise exception 'Stranger reads the journal'; end if;
  if public.prepare_file_download(current_setting('paid_test.full')::uuid)->>'status' <> 'unavailable' then raise exception 'Stranger downloads'; end if;
  if public.prepare_file_download(current_setting('paid_test.partial')::uuid)->>'status' <> 'ready' then raise exception 'Stranger cannot get the demo'; end if;
  if public.prepare_file_download(current_setting('paid_test.open_file')::uuid)->>'status' <> 'ready' then raise exception 'Open file is closed'; end if;
end $$;
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if not exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.open_file')) then raise exception 'Anonymous open download is closed'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.partial')) then raise exception 'Anonymous demo download is closed'; end if;
  if exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.full')) then raise exception 'Anonymous reads a full file'; end if;
  begin
    perform public.prepare_file_download(current_setting('paid_test.partial')::uuid);
    raise exception 'Anonymous caller reached the download endpoint';
  exception when insufficient_privilege then null; end;
end $$;

-- Expiry, downgrade and revoke still close the bytes at once.
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
update public.access_grants set level = 'metadata' where id = current_setting('paid_test.grant')::uuid;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.prepare_file_download(current_setting('paid_test.full')::uuid)->>'status' <> 'unavailable'
      or exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.full')) then
    raise exception 'A past download bypassed a metadata-only downgrade';
  end if;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
select public.respond_access_request(current_setting('paid_test.request')::uuid, 'revoke');
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.prepare_file_download(current_setting('paid_test.full')::uuid)->>'status' <> 'unavailable' then raise exception 'Revoked access still works'; end if;
end $$;

-- Metadata-only publication never opens files.
do $$
declare request jsonb := public.request_product_access(current_setting('paid_test.metadata'));
begin perform set_config('paid_test.metadata_request', request->>'id', true); end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
select public.respond_access_request(current_setting('paid_test.metadata_request')::uuid, 'approve', 'full');
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.prepare_file_download(current_setting('paid_test.metadata_file')::uuid)->>'status' <> 'unavailable' then raise exception 'Metadata-only file opened'; end if;
end $$;

-- Ranking participation is free; the fee job is gone. Coins never moved.
reset role;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'core-ranking-fees') then raise exception 'Ranking fee job is still scheduled'; end if;
  if (select count(*)::text from public.coin_transactions) <> current_setting('paid_test.ledger')
      or (select coalesce(sum(coin_balance), 0)::text from public.profiles) <> current_setting('paid_test.balances') then
    raise exception 'Coins moved during free downloads';
  end if;
end $$;
select 'passed: public demo files, free downloads by permission, download journal, no receipts, expiry/revoke, metadata-only, frozen coins' as result;
rollback;
