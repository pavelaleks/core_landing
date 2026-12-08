-- Public dataset counters: cumulative totals and a short, write-only deduplication journal.
create table public.dataset_stats (
  dataset_id text primary key references public.datasets(id) on delete cascade,
  views bigint not null default 0 check (views >= 0),
  downloads bigint not null default 0 check (downloads >= 0),
  sample_downloads bigint not null default 0 check (sample_downloads >= 0),
  source_opens bigint not null default 0 check (source_opens >= 0)
);

create table public.dataset_stat_visitors (
  dataset_id text not null references public.datasets(id) on delete cascade,
  event_type text not null check (event_type in ('view', 'download', 'sample_download', 'source_open')),
  visitor_id uuid not null,
  event_day date not null default ((statement_timestamp() at time zone 'UTC')::date),
  primary key (dataset_id, event_type, visitor_id, event_day)
);
create index dataset_stat_visitors_day_idx on public.dataset_stat_visitors(event_day);

alter table public.dataset_stats enable row level security;
alter table public.dataset_stat_visitors enable row level security;
revoke all on public.dataset_stats, public.dataset_stat_visitors from public, anon, authenticated;
grant all on public.dataset_stats, public.dataset_stat_visitors to service_role;
grant select on public.dataset_stats to anon, authenticated;
-- The browser cannot supply event_day, read visitors, or alter existing events/totals.
grant insert (dataset_id, event_type, visitor_id) on public.dataset_stat_visitors to anon, authenticated;

create policy dataset_stats_read_published on public.dataset_stats
  for select to anon, authenticated using (exists (
    select 1 from public.datasets d where d.id = dataset_stats.dataset_id and d.publication_status = 'published'
  ));
create policy dataset_stat_visitors_add_published on public.dataset_stat_visitors
  for insert to anon, authenticated with check (exists (
    select 1 from public.datasets d where d.id = dataset_stat_visitors.dataset_id and d.publication_status = 'published'
  ));

-- Only this trigger can increment totals. It is not exposed as a privileged public RPC.
create schema if not exists core_metrics;
revoke all on schema core_metrics from public, anon, authenticated;
create function core_metrics.increment_dataset_stats() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' or tg_table_schema <> 'public' or tg_table_name <> 'dataset_stat_visitors' then
    raise exception 'Invalid dataset metrics trigger' using errcode = '42501';
  end if;
  -- Signed-in callers still use the same published-only path as guests.
  if auth.uid() is not null and not exists (
    select 1 from public.datasets d where d.id = new.dataset_id and d.publication_status = 'published'
  ) then
    raise exception 'Dataset unavailable' using errcode = '42501';
  end if;
  insert into public.dataset_stats as s (dataset_id, views, downloads, sample_downloads, source_opens)
  values (new.dataset_id, (new.event_type = 'view')::integer,
    (new.event_type = 'download')::integer, (new.event_type = 'sample_download')::integer,
    (new.event_type = 'source_open')::integer)
  on conflict (dataset_id) do update set
    views = s.views + excluded.views,
    downloads = s.downloads + excluded.downloads,
    sample_downloads = s.sample_downloads + excluded.sample_downloads,
    source_opens = s.source_opens + excluded.source_opens;
  return new;
end;
$$;
revoke all on function core_metrics.increment_dataset_stats() from public, anon, authenticated, service_role;
create trigger dataset_stat_visitors_increment after insert on public.dataset_stat_visitors
  for each row execute function core_metrics.increment_dataset_stats();

create function public.dataset_metric_counts(p_datasets text[])
returns table (dataset_id text, views bigint, downloads bigint, sample_downloads bigint, source_opens bigint)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if coalesce(cardinality(p_datasets), 0) > 200 then
    raise exception 'At most 200 datasets per request' using errcode = '22023';
  end if;
  return query
    select d.id, coalesce(s.views, 0), coalesce(s.downloads, 0),
      coalesce(s.sample_downloads, 0), coalesce(s.source_opens, 0)
    from public.datasets d left join public.dataset_stats s on s.dataset_id = d.id
    where d.id = any(p_datasets) and d.publication_status = 'published';
end;
$$;

create function public.record_dataset_event(p_dataset text, p_event_type text, p_visitor uuid)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare result jsonb;
begin
  if p_dataset is null or length(p_dataset) > 200 or p_visitor is null
    or p_event_type is null or p_event_type not in ('view', 'download', 'sample_download', 'source_open') then
    raise exception 'Invalid dataset event' using errcode = '22023';
  end if;
  if not exists (select 1 from public.datasets d where d.id = p_dataset and d.publication_status = 'published') then
    return null;
  end if;
  begin
    insert into public.dataset_stat_visitors(dataset_id, event_type, visitor_id)
      values (p_dataset, p_event_type, p_visitor);
  exception when unique_violation then
    -- The AFTER INSERT trigger never runs for a duplicate, even with concurrent requests.
    null;
  end;
  select to_jsonb(c) into result from public.dataset_metric_counts(array[p_dataset]) c;
  return result;
end;
$$;

revoke all on function public.dataset_metric_counts(text[]), public.record_dataset_event(text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.dataset_metric_counts(text[]), public.record_dataset_event(text, text, uuid)
  to anon, authenticated, service_role;

-- Retain today and yesterday only. Lifetime totals survive journal cleanup.
select cron.schedule('core-dataset-metrics-cleanup', '25 0 * * *',
  $$delete from public.dataset_stat_visitors where event_day < ((now() at time zone 'UTC')::date - 1)$$);

comment on table public.dataset_stats is 'Lifetime dataset action totals; changed only by the event insert trigger.';
comment on table public.dataset_stat_visitors is 'Write-only browser/day deduplication keys, UTC; no confirmed human identity or completed transfer.';
