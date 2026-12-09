-- Task 004: keep the three existing licenses and personal grants; add file delivery.
-- Every download checks the current user, level, expiry and revocation. No signed URLs.
create schema core_files;
revoke all on schema core_files from public;
grant usage on schema core_files to anon, authenticated;

create table public.dataset_files (
  id uuid primary key default gen_random_uuid(),
  dataset_id text not null references public.datasets(id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  storage_path text generated always as (owner_id::text || '/' || id::text) stored unique,
  filename text not null check (char_length(btrim(filename)) between 1 and 255 and filename !~ '[[:cntrl:]]'),
  size bigint not null check (size between 0 and 52428800),
  content_type text not null default 'application/octet-stream' check (char_length(content_type) between 1 and 200),
  access_level text not null default 'full' check (access_level in ('partial', 'full')),
  ready boolean not null default false,
  created_at timestamptz not null default now()
);
create index dataset_files_dataset_idx on public.dataset_files(dataset_id, created_at, id);
create index dataset_files_owner_idx on public.dataset_files(owner_id);
alter table public.dataset_files enable row level security;
revoke all on public.dataset_files from public, anon, authenticated;
grant select on public.dataset_files to anon, authenticated;
grant insert (id, dataset_id, filename, size, content_type, access_level) on public.dataset_files to authenticated;
grant update (ready, access_level), delete on public.dataset_files to authenticated;
comment on table public.dataset_files is 'Files in the private dataset-files bucket. Public data stays separate from personal grants. No coin operations in this stage.';

-- Small policy helpers live in an unexposed schema, avoiding RLS recursion for unpublished grants.
create function core_files.owns_dataset(p_dataset text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.datasets d where d.id = p_dataset and d.owner_id = (select auth.uid()));
$$;

create function core_files.can_edit_dataset(p_dataset text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.datasets d join public.profiles p on p.user_id = d.owner_id
    where d.id = p_dataset and d.owner_id = (select auth.uid())
      and p.organization_id = d.organization_id and (d.publication_status <> 'published' or p.is_verified));
$$;

create function core_files.can_read_file(p_file uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.dataset_files f join public.datasets d on d.id = f.dataset_id
    where f.id = p_file and (
      (f.owner_id = (select auth.uid()) and d.owner_id = (select auth.uid()))
      or (f.ready and (
        (d.publication_status = 'published' and d.license_id = 'open-cc-by-4-0')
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

create function core_files.owns_path(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.dataset_files f join public.datasets d on d.id = f.dataset_id
    where f.storage_path = p_path and f.owner_id = (select auth.uid()) and d.owner_id = (select auth.uid()));
$$;

create function core_files.can_read_path(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.dataset_files f where f.storage_path = p_path and core_files.can_read_file(f.id));
$$;

create function core_files.can_upload_path(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.dataset_files f where f.storage_path = p_path
      and f.owner_id = (select auth.uid()) and core_files.can_edit_dataset(f.dataset_id));
$$;

revoke all on function core_files.owns_dataset(text), core_files.can_read_file(uuid),
  core_files.owns_path(text), core_files.can_read_path(text), core_files.can_edit_dataset(text),
  core_files.can_upload_path(text) from public, anon, authenticated;
grant execute on function core_files.owns_dataset(text), core_files.owns_path(text),
  core_files.can_edit_dataset(text), core_files.can_upload_path(text) to authenticated;
grant execute on function core_files.can_read_file(uuid), core_files.can_read_path(text) to anon, authenticated;

create policy dataset_files_read on public.dataset_files for select to anon, authenticated
  using (core_files.can_read_file(id));
create policy dataset_files_create_owner on public.dataset_files for insert to authenticated
  with check (owner_id = (select auth.uid()) and core_files.can_edit_dataset(dataset_id));
create policy dataset_files_update_owner on public.dataset_files for update to authenticated
  using (owner_id = (select auth.uid()) and core_files.can_edit_dataset(dataset_id))
  with check (owner_id = (select auth.uid()) and core_files.can_edit_dataset(dataset_id));
create policy dataset_files_delete_owner on public.dataset_files for delete to authenticated
  using (owner_id = (select auth.uid()) and core_files.owns_dataset(dataset_id));

insert into storage.buckets (id, name, public, file_size_limit)
values ('dataset-files', 'dataset-files', false, 52428800);

-- Operation-specific SELECT blocks sign/sign_many/copy, whose tokens could bypass later revocation.
create policy core_files_download on storage.objects for select to anon, authenticated
  using (bucket_id = 'dataset-files'
    and storage.allow_only_operation('object.get_authenticated')
    and core_files.can_read_path(name));
create policy core_files_owner_delete_read on storage.objects for select to authenticated
  using (bucket_id = 'dataset-files'
    and storage.allow_any_operation(array['object.delete', 'object.delete_many'])
    and core_files.owns_path(name));
create policy core_files_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'dataset-files' and storage.allow_only_operation('object.upload')
    and core_files.can_upload_path(name));
create policy core_files_remove on storage.objects for delete to authenticated
  using (bucket_id = 'dataset-files' and core_files.owns_path(name));

-- Preserve the existing grant URL and metadata contract, adding only permitted file descriptors.
create function core_files.granted_product(p_grant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'grant_id', g.id, 'level', g.level, 'expires_at', g.expires_at,
    'content_available', jsonb_array_length(materials.files) > 0, 'files', materials.files,
    'id', d.id, 'product_type', d.product_type, 'title', d.title, 'description', d.description,
    'author', owner.name, 'organization', jsonb_build_object('id', o.id, 'name', o.name,
      'name_ru', o.name_ru, 'name_en', o.name_en, 'name_uz', o.name_uz),
    'license_id', d.license_id, 'publication_status', d.publication_status,
    'likes', public.product_like_count(d.id), 'created_at', d.created_at, 'updated_at', d.updated_at)
  from public.access_grants g
  join public.datasets d on d.id = g.dataset_id
  left join public.organizations o on o.id = d.organization_id
  left join public.profiles owner on owner.user_id = d.owner_id
  cross join lateral (
    select coalesce(jsonb_agg(to_jsonb(f) order by f.created_at, f.id), '[]'::jsonb) files
    from public.dataset_files f where f.dataset_id = d.id and f.ready
      and d.license_id = 'by-agreement'
      and (g.level = 'full' or (g.level = 'partial' and f.access_level = 'partial'))
  ) materials
  where (select auth.uid()) is not null and g.id = p_grant
    and g.grantee_user_id = (select auth.uid()) and (g.expires_at is null or g.expires_at > now());
$$;
revoke all on function core_files.granted_product(uuid) from public, anon, authenticated;
grant execute on function core_files.granted_product(uuid) to authenticated;

create or replace function public.get_granted_product(p_grant uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select core_files.granted_product(p_grant);
$$;
revoke all on function public.get_granted_product(uuid) from public, anon;
grant execute on function public.get_granted_product(uuid) to authenticated;

notify pgrst, 'reload schema';
