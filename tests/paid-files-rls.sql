-- Task 004 stages 5/6. All Auth, ledger, requests and Storage metadata fixtures roll back.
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
select set_config('paid_test.owner_balance', (select coin_balance::text from public.profiles where user_id = current_setting('paid_test.owner')::uuid), true);

-- Signed requests use Auth/Profile identity; retried and simultaneous-equivalent sends reuse one row.
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$
declare request jsonb; repeated jsonb;
begin
  request := public.request_product_access(current_setting('paid_test.private'), 'Need the complete data', current_setting('paid_test.request')::uuid);
  if request->>'id' <> current_setting('paid_test.request') or request->>'status' <> 'pending'
      or request->>'name' <> 'Actual reader' or request->>'contact' <> 'paid-reader@example.invalid'
      or request->>'organization_name' <> 'Paid files test' then raise exception 'Request identity/status is wrong: %', request; end if;
  repeated := public.request_product_access(current_setting('paid_test.private'), 'Retry', current_setting('paid_test.request')::uuid);
  if repeated->>'id' <> request->>'id' then raise exception 'Idempotent request retry created a second request'; end if;
  repeated := public.request_product_access(current_setting('paid_test.private'), 'Double click', gen_random_uuid());
  if repeated->>'id' <> request->>'id' or jsonb_array_length(public.list_my_access_requests(current_setting('paid_test.private'))) <> 1 then
    raise exception 'Duplicate pending request was not reused';
  end if;
  begin
    update public.access_requests set status = 'approved' where id = current_setting('paid_test.request')::uuid;
    raise exception 'Requester could forge the decision';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.coin_transactions (user_id, amount, reason, file_id, balance_after)
      values (auth.uid(), -30, 'file_issue', current_setting('paid_test.partial')::uuid, 20);
    raise exception 'Browser could forge its payment receipt';
  exception when insufficient_privilege then null; end;
  if jsonb_array_length(public.list_incoming_access_requests()) <> 0 then raise exception 'Non-owner read incoming requests'; end if;
end $$;

-- Other accounts neither approve nor reuse somebody else's idempotency key.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.stranger'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.respond_access_request(current_setting('paid_test.request')::uuid, 'approve')->>'error' <> 'unavailable'
      or public.request_product_access(current_setting('paid_test.private'), '', current_setting('paid_test.request')::uuid)->>'error' <> 'unavailable' then
    raise exception 'Foreign request could be approved or reused';
  end if;
end $$;

-- Author approval grants permission and never debits either party.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
do $$
declare result jsonb;
begin
  if public.request_product_access(current_setting('paid_test.private'))->>'error' <> 'unavailable' then raise exception 'Owner requested own product'; end if;
  if jsonb_array_length(public.list_incoming_access_requests()) <> 1 then raise exception 'Owner inbox is wrong'; end if;
  if public.respond_access_request(current_setting('paid_test.request')::uuid, 'approve', 'bad')->>'error' <> 'invalid_level' then raise exception 'Invalid grant level accepted'; end if;
  if public.respond_access_request(current_setting('paid_test.request')::uuid, 'approve', 'full', now() - interval '1 second')->>'error' <> 'invalid_expiry' then raise exception 'Past expiry accepted'; end if;
  result := public.respond_access_request(current_setting('paid_test.request')::uuid, 'approve', 'partial', now() + interval '1 day');
  if result->>'effective_status' <> 'approved' or result->>'level' <> 'partial' or result->>'grant_id' is null
      or (result->>'paid_file_count')::integer <> 0 then raise exception 'Approval result is wrong: %', result; end if;
  perform set_config('paid_test.grant', result->>'grant_id', true);
  if (select coin_balance from public.profiles where user_id = auth.uid()) <> current_setting('paid_test.owner_balance')::integer then
    raise exception 'Author approval changed owner balance';
  end if;
end $$;

-- Metadata is readable before payment, bytes are not; missing/pending/full files cannot charge.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
select set_config('storage.operation', 'storage.object.get_authenticated', true);
do $$
declare descriptor jsonb; card jsonb; result jsonb;
begin
  select f into descriptor from jsonb_array_elements(public.list_dataset_files(current_setting('paid_test.private'))) f
    where f->>'id' = current_setting('paid_test.partial');
  if descriptor is null or (descriptor->>'download_price')::integer <> 30 or (descriptor->>'paid')::boolean then raise exception 'Unpaid file quote is wrong: %', descriptor; end if;
  card := public.get_granted_product(current_setting('paid_test.grant')::uuid);
  if (card->>'balance')::integer <> 50 then raise exception 'Approval charged the reader'; end if;
  if card->>'user_id' <> current_setting('paid_test.reader')
      or jsonb_typeof(card->'balance_revision') <> 'string'
      or card->>'balance_revision' <> (select coalesce(max(c.id), 0)::text from public.coin_transactions c where c.user_id = auth.uid())
      or public.my_rating_summary()->>'balance_revision' <> card->>'balance_revision'
      or public.my_rating_summary()->>'user_id' <> current_setting('paid_test.reader') then
    raise exception 'Initial grant/summary balance identity or ledger revision is wrong';
  end if;
  perform set_config('paid_test.initial_revision', card->>'balance_revision', true);
  if exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.partial')) then
    raise exception 'Direct Storage download bypassed payment';
  end if;
  result := public.prepare_file_download(current_setting('paid_test.full')::uuid);
  if result->>'status' <> 'unavailable' or (result->>'charged')::boolean or result->'file' <> 'null'::jsonb then raise exception 'Partial grant opened full file'; end if;
  if result->>'user_id' <> current_setting('paid_test.reader') or result->>'balance_revision' <> card->>'balance_revision' then
    raise exception 'Unavailable outcome lost its current balance identity/revision';
  end if;
  result := public.prepare_file_download(current_setting('paid_test.missing')::uuid);
  if result->>'status' <> 'unavailable' or (result->>'charged')::boolean then raise exception 'Missing object was charged'; end if;
  result := public.prepare_file_download(current_setting('paid_test.pending')::uuid);
  if result->>'status' <> 'unavailable' or (result->>'charged')::boolean then raise exception 'Pending upload was charged'; end if;
  if (select coin_balance from public.profiles where user_id = auth.uid()) <> 50 then raise exception 'Unavailable files changed balance'; end if;
end $$;

-- First issue spends 30 exactly once. Further requests keep the receipt, including with balance zero.
do $$
declare result jsonb;
begin
  result := public.prepare_file_download(current_setting('paid_test.partial')::uuid);
  if result->>'status' <> 'ready' or not (result->>'charged')::boolean or not (result->>'paid')::boolean
      or (result->>'price')::integer <> 30 or (result->>'balance')::integer <> 20
      or (result->'file'->>'download_price')::integer <> 0 then raise exception 'First issue result is wrong: %', result; end if;
  if result->>'user_id' <> current_setting('paid_test.reader')
      or jsonb_typeof(result->'balance_revision') <> 'string'
      or (result->>'balance_revision')::bigint <= current_setting('paid_test.initial_revision')::bigint
      or result->>'balance_revision' <> (select coalesce(max(c.id), 0)::text from public.coin_transactions c where c.user_id = auth.uid())
      or public.my_rating_summary()->>'balance_revision' <> result->>'balance_revision'
      or (public.my_rating_summary()->>'coin_balance')::integer <> 20 then
    raise exception 'Paid outcome did not return the committed ledger revision/balance';
  end if;
  perform set_config('paid_test.paid_revision', result->>'balance_revision', true);
end $$;
do $$
declare result jsonb := public.prepare_file_download(current_setting('paid_test.partial')::uuid);
begin
  if result->>'status' <> 'ready' or (result->>'charged')::boolean or (result->>'price')::integer <> 0
      or (result->>'balance')::integer <> 20 then raise exception 'Retry spent coins again: %', result; end if;
  if result->>'balance_revision' <> current_setting('paid_test.paid_revision') then raise exception 'Free repeat changed ledger revision'; end if;
  if (select count(*) from public.coin_transactions where reason = 'file_issue' and file_id = current_setting('paid_test.partial')::uuid) <> 1
      or not exists (select 1 from public.coin_transactions where reason = 'file_issue' and file_id = current_setting('paid_test.partial')::uuid
        and amount = -30 and file_name = 'same-name.csv') then raise exception 'Receipt/filename snapshot is wrong'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.partial')) then
    raise exception 'Paid direct download is unavailable';
  end if;
end $$;
reset role;
select public.coin_apply(current_setting('paid_test.reader')::uuid, -20, 'adjustment');
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$
declare result jsonb := public.prepare_file_download(current_setting('paid_test.partial')::uuid);
begin
  if result->>'status' <> 'ready' or (result->>'charged')::boolean or (result->>'balance')::integer <> 0 then raise exception 'Paid retry requires new coins: %', result; end if;
end $$;

-- Full permission adds files, not payment receipts. Not enough coins leaves the ledger untouched.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
select public.respond_access_request(current_setting('paid_test.request')::uuid, 'approve', 'full');
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$
declare result jsonb := public.prepare_file_download(current_setting('paid_test.new_file')::uuid);
begin
  if result->>'status' <> 'insufficient_coins' or (result->>'charged')::boolean or (result->>'balance')::integer <> 0 then raise exception 'Insufficient funds result is wrong: %', result; end if;
  if result->>'user_id' <> current_setting('paid_test.reader')
      or result->>'balance_revision' <> (select coalesce(max(c.id), 0)::text from public.coin_transactions c where c.user_id = auth.uid()) then
    raise exception 'Insufficient outcome lost its current balance identity/revision';
  end if;
  if exists (select 1 from public.coin_transactions where file_id = current_setting('paid_test.new_file')::uuid) then raise exception 'Insufficient funds created a receipt'; end if;
  if exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.new_file')) then raise exception 'Full grant bypassed new-file payment'; end if;
end $$;
reset role;
select public.coin_apply(current_setting('paid_test.reader')::uuid, 60, 'adjustment');
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$
declare result jsonb := public.prepare_file_download(current_setting('paid_test.new_file')::uuid);
begin
  if result->>'status' <> 'ready' or not (result->>'charged')::boolean or (result->>'balance')::integer <> 30 then raise exception 'New immutable UUID was not charged: %', result; end if;
  if (select count(*) from public.coin_transactions where reason = 'file_issue' and dataset_id = current_setting('paid_test.private')) <> 2 then raise exception 'File receipts still collide by dataset'; end if;
end $$;

-- Free open and owner downloads do not change balances; outsiders cannot use someone else's receipt.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
do $$
declare result jsonb := public.prepare_file_download(current_setting('paid_test.full')::uuid);
begin
  if result->>'status' <> 'ready' or (result->>'charged')::boolean or (result->>'price')::integer <> 0
      or (result->>'balance')::integer <> current_setting('paid_test.owner_balance')::integer then raise exception 'Owner download charged coins'; end if;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.stranger'), 'role', 'authenticated')::text, true);
do $$
declare result jsonb := public.prepare_file_download(current_setting('paid_test.partial')::uuid);
begin
  if result->>'status' <> 'unavailable' or (result->>'charged')::boolean then raise exception 'Another account used a paid receipt'; end if;
  result := public.prepare_file_download(current_setting('paid_test.open_file')::uuid);
  if result->>'status' <> 'ready' or (result->>'charged')::boolean or (result->>'price')::integer <> 0 or (result->>'balance')::integer <> 50 then raise exception 'Open download is not free'; end if;
end $$;
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$
declare files jsonb := public.list_dataset_files(current_setting('paid_test.open'));
begin
  if jsonb_array_length(files) <> 1 or (files->0->>'download_price')::integer <> 0 then raise exception 'Anonymous open download metadata is wrong'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.open_file')) then raise exception 'Anonymous open download was closed by payment'; end if;
  begin
    perform public.prepare_file_download(current_setting('paid_test.partial')::uuid);
    raise exception 'Anonymous caller received an account payment endpoint';
  exception when insufficient_privilege then null; end;
end $$;

-- Expiry, level downgrade and revoke remain authoritative after payment.
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
update public.access_grants set level = 'metadata' where id = current_setting('paid_test.grant')::uuid;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.prepare_file_download(current_setting('paid_test.partial')::uuid)->>'status' <> 'unavailable'
      or exists (select 1 from storage.objects where bucket_id = 'dataset-files' and name = current_setting('paid_test.owner') || '/' || current_setting('paid_test.partial')) then
    raise exception 'Payment bypassed a metadata-only permission downgrade';
  end if;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
update public.access_grants set level = 'full', expires_at = now() - interval '1 second' where id = current_setting('paid_test.grant')::uuid;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$
declare state jsonb;
begin
  select r into state from jsonb_array_elements(public.list_my_access_requests()) r where r->>'id' = current_setting('paid_test.request');
  if state->>'effective_status' <> 'expired' or public.prepare_file_download(current_setting('paid_test.partial')::uuid)->>'status' <> 'unavailable' then raise exception 'Expired permission still works or status is wrong'; end if;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
delete from public.access_grants where id = current_setting('paid_test.grant')::uuid;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$
declare state jsonb; fresh jsonb;
begin
  select r into state from jsonb_array_elements(public.list_my_access_requests()) r where r->>'id' = current_setting('paid_test.request');
  if state->>'effective_status' <> 'revoked' or public.get_granted_product(current_setting('paid_test.grant')::uuid) is not null
      or public.prepare_file_download(current_setting('paid_test.partial')::uuid)->>'status' <> 'unavailable' then raise exception 'Revoked permission still works or status is wrong'; end if;
  fresh := public.request_product_access(current_setting('paid_test.private'), 'Ask again', gen_random_uuid());
  if fresh->>'id' = current_setting('paid_test.request') or fresh->>'status' <> 'pending' then raise exception 'New request after revoke reused a final decision'; end if;
  perform set_config('paid_test.fresh_request', fresh->>'id', true);
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
do $$
declare declined jsonb := public.respond_access_request(current_setting('paid_test.fresh_request')::uuid, 'decline');
begin
  if declined->>'effective_status' <> 'declined' or declined->>'grant_id' is not null then raise exception 'Decline result is wrong'; end if;
end $$;
-- Re-approval of the request restores permission, never a second fee for existing files.
select public.respond_access_request(current_setting('paid_test.fresh_request')::uuid, 'approve', 'full');
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$
declare result jsonb := public.prepare_file_download(current_setting('paid_test.partial')::uuid); request jsonb;
begin
  if result->>'status' <> 'ready' or (result->>'charged')::boolean or (result->>'balance')::integer <> 30 then raise exception 'Re-approval charged a previously paid file'; end if;
  select r into request from jsonb_array_elements(public.list_my_access_requests()) r where r->>'id' = current_setting('paid_test.fresh_request');
  if (request->>'paid_file_count')::integer <> 2 then raise exception 'Owner/request payment summary is wrong'; end if;
end $$;

-- First-party revocation uses the same serialized decision function as approval/update.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
do $$
declare revoked jsonb := public.respond_access_request(current_setting('paid_test.fresh_request')::uuid, 'revoke');
begin
  if revoked->>'effective_status' <> 'revoked' or revoked->>'grant_id' is not null then raise exception 'Revoke RPC result is wrong'; end if;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.prepare_file_download(current_setting('paid_test.partial')::uuid)->>'status' <> 'unavailable'
      or (select count(*) from public.coin_transactions where reason = 'file_issue' and dataset_id = current_setting('paid_test.private')) <> 2 then
    raise exception 'Revoke RPC did not block paid access or removed a receipt';
  end if;
end $$;

-- Metadata-only publication never becomes downloadable just because a grant was issued.
do $$
declare request jsonb := public.request_product_access(current_setting('paid_test.metadata'));
begin perform set_config('paid_test.metadata_request', request->>'id', true); end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
select public.respond_access_request(current_setting('paid_test.metadata_request')::uuid, 'approve', 'full');
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.prepare_file_download(current_setting('paid_test.metadata_file')::uuid)->>'status' <> 'unavailable'
      or (select coin_balance from public.profiles where user_id = auth.uid()) <> 30 then raise exception 'Metadata-only license was charged or opened'; end if;
end $$;

-- Removing a file preserves the historical filename and cannot make a replacement UUID free.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.owner'), 'role', 'authenticated')::text, true);
delete from public.dataset_files where id = current_setting('paid_test.partial')::uuid;
do $$
declare request jsonb;
begin
  select r into request from jsonb_array_elements(public.list_incoming_access_requests()) r
    where r->>'id' = current_setting('paid_test.fresh_request');
  if request is null or request->>'effective_status' is distinct from 'revoked'
      or (request->>'paid_file_count')::integer is distinct from 2 then
    raise exception 'Deleting a paid file erased payment history from the owner inbox: %', request;
  end if;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('paid_test.reader'), 'role', 'authenticated')::text, true);
do $$ begin
  if not exists (select 1 from public.coin_transactions where reason = 'file_issue' and file_id is null and file_name = 'same-name.csv') then raise exception 'Deleting a file lost its ledger filename'; end if;
  if public.prepare_file_download(current_setting('paid_test.partial')::uuid)->>'status' <> 'unavailable' then raise exception 'Deleted file could be charged again'; end if;
end $$;
reset role;
do $$ begin
  begin
    insert into public.coin_transactions (user_id, amount, reason, dataset_id, file_id, file_name, balance_after)
      values (current_setting('paid_test.reader')::uuid, -30, 'file_issue', current_setting('paid_test.private'), current_setting('paid_test.new_file')::uuid, 'duplicate.csv', 0);
    raise exception 'Unique user/file receipt constraint is missing';
  exception when unique_violation then null; end;
end $$;
select 'passed: paid files, free owner/open files, retries, identity, request decisions, direct Storage receipt gate, expiry/revoke, immutable receipts' as result;
rollback;
