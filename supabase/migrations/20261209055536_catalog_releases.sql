-- Task 004: first publication time and declared version history.
-- Database/import timestamps are not evidence of an older source publication.
alter table public.datasets add column published_at timestamptz;
comment on column public.datasets.published_at is 'First observed publication in CORE. Null when the historical publication time is unknown; never the external source publication date.';
comment on column public.datasets.updated_at is 'Server time of the last actual dataset-card change. No-op saves and supplied client timestamps do not change it.';

-- Normalize existing labels without changing their existing update timestamps.
update public.datasets set data_version = nullif(btrim(data_version), '')
where data_version is distinct from nullif(btrim(data_version), '');

-- Only a server-written publication event is reliable evidence. Current version
-- labels may have changed since that event, so their historical dates remain null.
update public.datasets d set published_at = event.first_published_at
from (
  select dataset_id, min(created_at) as first_published_at
  from public.rating_events
  where reason = 'published' and metric in ('productivity_doi', 'productivity_no_doi')
    and new_value = old_value + 1 and dataset_id is not null
  group by dataset_id
) event where d.id = event.dataset_id;

create table public.dataset_versions (
  dataset_id text not null references public.datasets(id) on delete cascade,
  version text not null check (version = btrim(version) and char_length(version) > 0),
  published_at timestamptz,
  primary key (dataset_id, version)
);
comment on table public.dataset_versions is 'First publication of each explicit dataset version label. No file snapshots, paths, private metadata or invented historical dates.';
alter table public.dataset_versions enable row level security;
revoke all on public.dataset_versions from public, anon, authenticated;
grant select on public.dataset_versions to anon, authenticated;
grant all on public.dataset_versions to service_role;
create policy dataset_versions_read on public.dataset_versions for select to anon, authenticated
  using (exists (
    select 1 from public.datasets d where d.id = dataset_id
      and (d.publication_status = 'published' or d.owner_id = (select auth.uid()))
  ));

insert into public.dataset_versions (dataset_id, version, published_at)
select id, data_version, null from public.datasets
where publication_status = 'published' and data_version is not null;

-- Helpers are called only by triggers, outside exposed API schemas.
create schema core_catalog;
revoke all on schema core_catalog from public, anon, authenticated;

create function core_catalog.stamp_dataset_dates() returns trigger
language plpgsql security definer set search_path = '' as $$
declare moment timestamptz := clock_timestamp();
begin
  new.data_version := nullif(btrim(new.data_version), '');
  -- Existing long labels remain readable/editable. New/changed labels are bounded.
  if new.data_version is not null and char_length(new.data_version) > 100
      and (tg_op = 'INSERT' or new.data_version is distinct from old.data_version) then
    raise exception 'Data version must contain at most 100 characters' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    new.updated_at := moment;
    new.published_at := case when new.publication_status = 'published' then moment else null end;
  else
    new.published_at := old.published_at;
    if new.publication_status = 'published' and old.publication_status <> 'published' and old.published_at is null then
      new.published_at := moment;
    end if;
    if (to_jsonb(new) - array['created_at', 'updated_at', 'published_at'])
        is distinct from (to_jsonb(old) - array['created_at', 'updated_at', 'published_at']) then
      new.updated_at := moment;
    elsif pg_trigger_depth() > 1 and new.updated_at is distinct from old.updated_at then
      -- A trusted file trigger touches the parent after a material change.
      -- Even here the supplied value is discarded in favour of server time.
      new.updated_at := moment;
    else
      new.updated_at := old.updated_at;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function core_catalog.stamp_dataset_dates() from public, anon, authenticated;
create trigger datasets_stamp_dates before insert or update on public.datasets
  for each row execute function core_catalog.stamp_dataset_dates();

create function core_catalog.record_dataset_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.publication_status <> 'published' or new.data_version is null then return null; end if;
  if tg_op = 'UPDATE' and old.publication_status = 'published' and old.data_version is not distinct from new.data_version then return null; end if;
  insert into public.dataset_versions (dataset_id, version, published_at)
  values (new.id, new.data_version, new.updated_at)
  on conflict (dataset_id, version) do nothing;
  return null;
end;
$$;
revoke all on function core_catalog.record_dataset_version() from public, anon, authenticated;
create trigger datasets_record_version after insert or update on public.datasets
  for each row execute function core_catalog.record_dataset_version();

create function core_catalog.touch_dataset_for_file() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if not new.ready then return null; end if;
  elsif tg_op = 'DELETE' then
    if not old.ready then return null; end if;
  else
    if (not old.ready and not new.ready)
        or (to_jsonb(new) - 'created_at') is not distinct from (to_jsonb(old) - 'created_at') then return null; end if;
  end if;
  update public.datasets set updated_at = clock_timestamp()
  where id = case when tg_op = 'DELETE' then old.dataset_id else new.dataset_id end;
  return null;
end;
$$;
revoke all on function core_catalog.touch_dataset_for_file() from public, anon, authenticated;
create trigger dataset_files_touch_dataset after insert or update or delete on public.dataset_files
  for each row execute function core_catalog.touch_dataset_for_file();

notify pgrst, 'reload schema';
