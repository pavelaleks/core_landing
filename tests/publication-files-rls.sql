-- Task 004: personal file access; every fixture and object row is rolled back.
begin;
select set_config('core_files_test.owner', gen_random_uuid()::text, true);
select set_config('core_files_test.recipient', gen_random_uuid()::text, true);
select set_config('core_files_test.stranger', gen_random_uuid()::text, true);
select set_config('core_files_test.org', 'ORG-FILES-TEST-' || gen_random_uuid()::text, true);
select set_config('core_files_test.private', 'DS-FILES-PRIVATE-' || gen_random_uuid()::text, true);
select set_config('core_files_test.open', 'DS-FILES-OPEN-' || gen_random_uuid()::text, true);
select set_config('core_files_test.metadata', 'DS-FILES-METADATA-' || gen_random_uuid()::text, true);
select set_config('core_files_test.draft', 'DS-FILES-DRAFT-' || gen_random_uuid()::text, true);
select set_config('core_files_test.partial_file', gen_random_uuid()::text, true);
select set_config('core_files_test.full_file', gen_random_uuid()::text, true);
select set_config('core_files_test.pending_file', gen_random_uuid()::text, true);
select set_config('core_files_test.open_file', gen_random_uuid()::text, true);
select set_config('core_files_test.metadata_file', gen_random_uuid()::text, true);
select set_config('core_files_test.draft_file', gen_random_uuid()::text, true);

insert into auth.users (id, email) values
  (current_setting('core_files_test.owner')::uuid, 'core-files-owner@example.invalid'),
  (current_setting('core_files_test.recipient')::uuid, 'core-files-recipient@example.invalid'),
  (current_setting('core_files_test.stranger')::uuid, 'core-files-stranger@example.invalid');
insert into public.organizations (id, type, name) values
  (current_setting('core_files_test.org'), 'company', 'Publication files test');
insert into public.profiles (user_id, name, organization_id, role, is_verified)
select current_setting('core_files_test.' || who)::uuid, 'Files test ' || who,
  current_setting('core_files_test.org'), 'contributor', true
from (values ('owner'), ('recipient'), ('stranger')) fixture(who);
-- Keep this access regression independent of the payment suite's insufficient-balance cases.
select public.coin_apply(current_setting('core_files_test.recipient')::uuid, 60, 'adjustment');

-- Fixed dataset identifiers are fixture setup; browsers cannot choose dataset ids.
insert into public.datasets (id, owner_id, organization_id, title, license_id)
select current_setting('core_files_test.' || kind), current_setting('core_files_test.owner')::uuid, current_setting('core_files_test.org'),
  jsonb_build_object('ru', 'File fixture ' || kind), license
from (values ('private', 'by-agreement'), ('open', 'open-cc-by-4-0'),
  ('metadata', 'metadata-only'), ('draft', 'open-cc-by-4-0')) fixture(kind, license);
-- Author reserves file metadata through browser privileges.
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.owner'), 'role', 'authenticated')::text, true);
insert into public.dataset_files (id, dataset_id, filename, size, content_type, access_level)
select current_setting('core_files_test.' || file)::uuid,
  current_setting('core_files_test.' || dataset), file || '.csv', 12, 'text/csv', level
from (values ('partial_file', 'private', 'partial'), ('full_file', 'private', 'full'),
  ('pending_file', 'private', 'full'), ('open_file', 'open', 'full'),
  ('metadata_file', 'metadata', 'full'), ('draft_file', 'draft', 'full')) fixture(file, dataset, level);
update public.dataset_files set ready = true
where dataset_id in (current_setting('core_files_test.private'), current_setting('core_files_test.open'),
  current_setting('core_files_test.metadata'), current_setting('core_files_test.draft'))
  and id <> current_setting('core_files_test.pending_file')::uuid;
update public.datasets set publication_status = 'published'
where id in (current_setting('core_files_test.private'), current_setting('core_files_test.open'), current_setting('core_files_test.metadata'));

do $$ begin
  if (select count(*) from public.dataset_files where owner_id = auth.uid()) <> 6 then
    raise exception 'Owner must see ready and pending files';
  end if;
  if exists (select 1 from public.dataset_files where owner_id = auth.uid()
      and storage_path <> auth.uid()::text || '/' || id::text) then
    raise exception 'Storage path must be generated from owner and file id';
  end if;
  begin
    update public.dataset_files set owner_id = current_setting('core_files_test.stranger')::uuid
      where id = current_setting('core_files_test.full_file')::uuid;
    raise exception 'File owner was writable';
  exception when insufficient_privilege then null; end;
  begin
    update public.dataset_files set dataset_id = current_setting('core_files_test.open')
      where id = current_setting('core_files_test.full_file')::uuid;
    raise exception 'File dataset was writable';
  exception when insufficient_privilege then null; end;
  begin
    update public.dataset_files set storage_path = 'foreign/path'
      where id = current_setting('core_files_test.full_file')::uuid;
    raise exception 'Storage path was writable';
  exception when insufficient_privilege or generated_always then null; end;
  begin
    insert into public.dataset_files (dataset_id, owner_id, filename, size, content_type, access_level)
      values (current_setting('core_files_test.private'), current_setting('core_files_test.stranger')::uuid,
        'forged.csv', 1, 'text/csv', 'full');
    raise exception 'Explicit foreign owner was allowed';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.dataset_files (dataset_id, filename, size, content_type, access_level)
      values (current_setting('core_files_test.private'), 'oversize.csv', 52428801, 'text/csv', 'full');
    raise exception 'Oversize metadata was accepted';
  exception when check_violation then null; end;
end $$;

-- These rows represent Storage uploads only inside the rollback transaction.
reset role;
insert into storage.objects (bucket_id, name, owner_id)
select 'dataset-files', storage_path, owner_id::text from public.dataset_files
where owner_id = current_setting('core_files_test.owner')::uuid
  and id <> current_setting('core_files_test.pending_file')::uuid;
select set_config('core_files_test.balance', (select coin_balance::text from public.profiles
  where user_id = current_setting('core_files_test.owner')::uuid), true);

-- Losing CORE verification cannot become a back door to publishing new file contents.
update public.profiles set is_verified = false where user_id = current_setting('core_files_test.owner')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.owner'), 'role', 'authenticated')::text, true);
select set_config('storage.operation', 'storage.object.upload', true);
do $$
declare draft_upload uuid;
begin
  begin
    insert into public.dataset_files (dataset_id, filename, size, content_type, access_level)
      values (current_setting('core_files_test.private'), 'unverified.csv', 12, 'text/csv', 'full');
    raise exception 'Unverified owner added contents to a published dataset';
  exception when insufficient_privilege then null; end;
  begin
    update public.dataset_files set ready = true where id = current_setting('core_files_test.pending_file')::uuid;
    if found then raise exception 'Unverified owner published a reserved file'; end if;
  exception when insufficient_privilege then null; end;
  begin
    insert into storage.objects (bucket_id, name) values ('dataset-files',
      current_setting('core_files_test.owner') || '/' || current_setting('core_files_test.pending_file'));
    raise exception 'Unverified owner uploaded into a published dataset';
  exception when insufficient_privilege then null; end;
  insert into public.dataset_files (dataset_id, filename, size, content_type, access_level)
    values (current_setting('core_files_test.draft'), 'draft-after-review.csv', 12, 'text/csv', 'full')
    returning id into draft_upload;
  insert into storage.objects (bucket_id, name, owner_id) values ('dataset-files', auth.uid()::text || '/' || draft_upload::text, auth.uid()::text);
  update public.dataset_files set ready = true where id = draft_upload;
  if not found then raise exception 'Unverified owner cannot prepare a draft'; end if;
  perform set_config('storage.operation', 'storage.object.delete_many', true);
  if not exists (select 1 from storage.objects where bucket_id = 'dataset-files'
      and name = auth.uid()::text || '/' || draft_upload::text) then
    raise exception 'Unverified owner cannot select own draft upload for Storage API cleanup';
  end if;
  -- The Storage API performs physical deletion; direct SQL deletion is prohibited.
  delete from public.dataset_files where id = draft_upload;
  if not found then raise exception 'Unverified owner cannot clean up own file metadata'; end if;
  if exists (select 1 from storage.objects where bucket_id = 'dataset-files'
      and name = auth.uid()::text || '/' || draft_upload::text) then
    raise exception 'Removed file metadata left a readable object path';
  end if;
end $$;
reset role;
update public.profiles set is_verified = true where user_id = current_setting('core_files_test.owner')::uuid;

-- A guest receives ready, published open files and (013) demo files of published by-agreement products.
-- Closed filenames and paths stay hidden.
set local role anon;
select set_config('request.jwt.claims', '', true);
select set_config('storage.operation', 'storage.object.get_authenticated', true);
do $$ begin
  if (select count(*) from public.dataset_files where dataset_id in
      (current_setting('core_files_test.private'), current_setting('core_files_test.open'),
       current_setting('core_files_test.metadata'), current_setting('core_files_test.draft'))) <> 2 then
    raise exception 'Guest file visibility must be exactly the open file and the demo file';
  end if;
  if (select count(*) from storage.objects where bucket_id = 'dataset-files'
      and name like current_setting('core_files_test.owner') || '/%') <> 2 then
    raise exception 'Guest direct Storage access must be exactly the open file and the demo file';
  end if;
end $$;

-- Recipient requests private and metadata-only records; author issues personal grants.
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.recipient'), 'role', 'authenticated')::text, true);
insert into public.access_requests (dataset_id, contact)
select current_setting('core_files_test.' || kind), 'recipient@example.invalid'
from (values ('private'), ('metadata')) fixture(kind);
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.owner'), 'role', 'authenticated')::text, true);
insert into public.access_grants (dataset_id, request_id, grantee_user_id, level, expires_at)
select dataset_id, id, requester_id, case when dataset_id = current_setting('core_files_test.private') then 'partial' else 'full' end,
  now() + interval '1 day'
from public.access_requests where dataset_id in (current_setting('core_files_test.private'), current_setting('core_files_test.metadata'));
select set_config('core_files_test.grant', (select id::text from public.access_grants
  where dataset_id = current_setting('core_files_test.private')), true);
select set_config('core_files_test.metadata_grant', (select id::text from public.access_grants
  where dataset_id = current_setting('core_files_test.metadata')), true);

-- Partial access exposes the designated metadata; downloading additionally requires payment.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.recipient'), 'role', 'authenticated')::text, true);
do $$
declare card jsonb := public.get_granted_product(current_setting('core_files_test.grant')::uuid); purchase jsonb;
begin
  if card is null or not (card->>'content_available')::boolean or jsonb_array_length(card->'files') <> 1
      or card->'files'->0->>'id' <> current_setting('core_files_test.partial_file') then
    raise exception 'Partial grant payload is wrong: %', card;
  end if;
  if (select count(*) from public.dataset_files where dataset_id = current_setting('core_files_test.private')) <> 1 then
    raise exception 'Partial grant leaked full/pending metadata';
  end if;
  -- Since 010/013 the partial file is readable without a receipt (and is a public demo while published).
  if (select count(*) from storage.objects where bucket_id = 'dataset-files'
      and name like current_setting('core_files_test.owner') || '/%') <> 2 then
    raise exception 'Partial grant direct Storage access is wrong';
  end if;
  purchase := public.prepare_file_download(current_setting('core_files_test.partial_file')::uuid);
  if purchase->>'status' <> 'ready' then raise exception 'Partial file preparation failed: %', purchase; end if;
  if (select count(*) from storage.objects where bucket_id = 'dataset-files'
      and name like current_setting('core_files_test.owner') || '/%') <> 2 then
    raise exception 'Partial grant direct download must allow partial and open files only';
  end if;
  card := public.get_granted_product(current_setting('core_files_test.metadata_grant')::uuid);
  if card is null or (card->>'content_available')::boolean or jsonb_array_length(card->'files') <> 0 then
    raise exception 'Metadata-only license leaked contents despite full grant: %', card;
  end if;
  begin
    insert into public.dataset_files (dataset_id, filename, size, content_type, access_level)
      values (current_setting('core_files_test.private'), 'foreign.csv', 12, 'text/csv', 'full');
    raise exception 'Recipient uploaded to someone else''s product';
  exception when insufficient_privilege then null; end;
  update public.dataset_files set access_level = 'partial' where id = current_setting('core_files_test.full_file')::uuid;
  if found then raise exception 'Recipient changed another owner''s file'; end if;
  delete from public.dataset_files where id = current_setting('core_files_test.partial_file')::uuid;
  if found then raise exception 'Recipient deleted another owner''s file'; end if;
end $$;

-- A recipient cannot mint a bearer URL, enumerate the bucket, copy or delete files.
do $$
declare operation text;
begin
  foreach operation in array array['storage.object.sign', 'storage.object.sign_many', 'storage.object.list',
      'storage.object.list_v2', 'storage.object.copy', 'storage.object.move', 'storage.object.delete', 'storage.object.delete_many', ''] loop
    perform set_config('storage.operation', operation, true);
    if exists (select 1 from storage.objects where bucket_id = 'dataset-files'
        and name like current_setting('core_files_test.owner') || '/%') then
      raise exception 'Recipient used unauthorized Storage operation: %', operation;
    end if;
  end loop;
end $$;
select set_config('storage.operation', 'storage.object.get_authenticated', true);

-- Another account cannot open a copied personal link or guess a closed object path.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.stranger'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.get_granted_product(current_setting('core_files_test.grant')::uuid) is not null then
    raise exception 'Copied grant link opened for another account';
  end if;
  if exists (select 1 from public.dataset_files where dataset_id = current_setting('core_files_test.private') and access_level <> 'partial')
      or exists (select 1 from storage.objects where bucket_id = 'dataset-files'
        and name = current_setting('core_files_test.owner') || '/' || current_setting('core_files_test.full_file')) then
    raise exception 'Another account read a closed file';
  end if;
end $$;

-- Full access adds the full file; withdrawing public publication preserves personal grants.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.owner'), 'role', 'authenticated')::text, true);
update public.access_grants set level = 'full' where id = current_setting('core_files_test.grant')::uuid;
update public.datasets set publication_status = 'unpublished' where id = current_setting('core_files_test.private');
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.recipient'), 'role', 'authenticated')::text, true);
do $$
declare card jsonb := public.get_granted_product(current_setting('core_files_test.grant')::uuid);
begin
  if card is null or jsonb_array_length(card->'files') <> 2 then raise exception 'Full grant must expose exactly two ready files: %', card; end if;
  if exists (select 1 from public.datasets where id = current_setting('core_files_test.private')) then raise exception 'Grant leaked private dataset row'; end if;
  if public.prepare_file_download(current_setting('core_files_test.full_file')::uuid)->>'status' <> 'ready' then
    raise exception 'Full file preparation failed';
  end if;
  if (select count(*) from storage.objects where bucket_id = 'dataset-files'
      and name like current_setting('core_files_test.owner') || '/%') <> 3 then
    raise exception 'Full grant direct download is wrong';
  end if;
end $$;

-- Downgrade applies even when the recipient already knows the full object's path.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.owner'), 'role', 'authenticated')::text, true);
update public.access_grants set level = 'metadata' where id = current_setting('core_files_test.grant')::uuid;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.recipient'), 'role', 'authenticated')::text, true);
do $$
declare card jsonb := public.get_granted_product(current_setting('core_files_test.grant')::uuid);
begin
  if card is null or (card->>'content_available')::boolean or jsonb_array_length(card->'files') <> 0 then raise exception 'Metadata grant leaked files'; end if;
  if exists (select 1 from storage.objects where bucket_id = 'dataset-files'
      and name in (current_setting('core_files_test.owner') || '/' || current_setting('core_files_test.full_file'),
                   current_setting('core_files_test.owner') || '/' || current_setting('core_files_test.partial_file'))) then
    raise exception 'Downgrade did not block known file paths';
  end if;
end $$;

-- Expiration and revocation block both RPC and subsequent direct object downloads.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.owner'), 'role', 'authenticated')::text, true);
update public.access_grants set level = 'full', expires_at = now() - interval '1 second' where id = current_setting('core_files_test.grant')::uuid;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.recipient'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.get_granted_product(current_setting('core_files_test.grant')::uuid) is not null
      or exists (select 1 from public.dataset_files where dataset_id = current_setting('core_files_test.private'))
      or exists (select 1 from storage.objects where bucket_id = 'dataset-files'
        and name = current_setting('core_files_test.owner') || '/' || current_setting('core_files_test.full_file')) then
    raise exception 'Expired grant still provides file access';
  end if;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.owner'), 'role', 'authenticated')::text, true);
update public.access_grants set expires_at = null where id = current_setting('core_files_test.grant')::uuid;
delete from public.access_grants where id = current_setting('core_files_test.grant')::uuid;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.recipient'), 'role', 'authenticated')::text, true);
do $$ begin
  if public.get_granted_product(current_setting('core_files_test.grant')::uuid) is not null
      or exists (select 1 from public.dataset_files where dataset_id = current_setting('core_files_test.private'))
      or exists (select 1 from storage.objects where bucket_id = 'dataset-files'
        and name = current_setting('core_files_test.owner') || '/' || current_setting('core_files_test.full_file')) then
    raise exception 'Revoked grant still provides file access';
  end if;
end $$;

-- Owner can select objects for API cleanup and remove file metadata.
-- Physical Storage deletion is checked by HTTP tests; rollback removes object fixtures.
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_files_test.owner'), 'role', 'authenticated')::text, true);
select set_config('storage.operation', 'storage.object.delete_many', true);
do $$ begin
  if not exists (select 1 from storage.objects where bucket_id = 'dataset-files'
      and name = current_setting('core_files_test.owner') || '/' || current_setting('core_files_test.full_file')) then
    raise exception 'Owner cannot select own object for Storage API cleanup';
  end if;
end $$;
delete from public.dataset_files where id = current_setting('core_files_test.full_file')::uuid;
do $$ begin
  if exists (select 1 from public.dataset_files where id = current_setting('core_files_test.full_file')::uuid) then raise exception 'Owner could not remove upload metadata'; end if;
  if exists (select 1 from storage.objects where bucket_id = 'dataset-files'
      and name = current_setting('core_files_test.owner') || '/' || current_setting('core_files_test.full_file')) then
    raise exception 'Removed file metadata left a readable object path';
  end if;
  if (select coin_balance from public.profiles where user_id = auth.uid()) <> current_setting('core_files_test.balance')::integer then
    raise exception 'File access unexpectedly changed coin balance';
  end if;
end $$;
reset role;
do $$ begin
  if core_files.can_read_path(current_setting('core_files_test.owner') || '/' || current_setting('core_files_test.full_file')) then
    raise exception 'Removed file metadata still authorizes download';
  end if;
  if (select public from storage.buckets where id = 'dataset-files') is distinct from false then
    raise exception 'Files bucket must remain private';
  end if;
end $$;
select 'passed: three publication modes, file levels, private links, direct Storage RLS, expiry, revoke, immutable ownership' as result;
rollback;
