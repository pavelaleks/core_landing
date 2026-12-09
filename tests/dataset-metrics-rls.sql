-- Dataset metrics: all fixtures and counters roll back, including trigger side effects.
begin;
select set_config('core_metrics_test.published', 'DS-METRICS-' || gen_random_uuid()::text, true);
select set_config('core_metrics_test.draft', 'DS-METRICS-' || gen_random_uuid()::text, true);
select set_config('core_metrics_test.visitor', gen_random_uuid()::text, true);
select set_config('core_metrics_test.other_visitor', gen_random_uuid()::text, true);
select set_config('core_metrics_test.auth_visitor', gen_random_uuid()::text, true);
select set_config('core_metrics_test.auth_user', gen_random_uuid()::text, true);
insert into public.datasets (id, title, publication_status) values
  (current_setting('core_metrics_test.published'), '{"en":"Metrics test fixture"}', 'published'),
  (current_setting('core_metrics_test.draft'), '{"en":"Private metrics test fixture"}', 'draft');
insert into public.dataset_stats (dataset_id, views) values (current_setting('core_metrics_test.draft'), 123);

set local role anon;
select set_config('request.jwt.claims', '{}', true);
do $$
declare
  product text := current_setting('core_metrics_test.published');
  hidden text := current_setting('core_metrics_test.draft');
  visitor uuid := current_setting('core_metrics_test.visitor')::uuid;
  counts jsonb;
  kind text;
begin
  select to_jsonb(c) into counts from public.dataset_metric_counts(array[product]) c;
  if (counts->>'views')::bigint is distinct from 0 or (counts->>'downloads')::bigint is distinct from 0
    or (counts->>'sample_downloads')::bigint is distinct from 0 or (counts->>'source_opens')::bigint is distinct from 0 then
    raise exception 'An unvisited published dataset should return explicit zero counts: %', counts;
  end if;
  if exists (select 1 from public.dataset_metric_counts(array[hidden]))
    or exists (select 1 from public.dataset_stats where dataset_id = hidden) then
    raise exception 'Anonymous reader saw draft counters';
  end if;
  if exists (select 1 from public.dataset_metric_counts(null))
    or exists (select 1 from public.dataset_metric_counts(array[]::text[])) then
    raise exception 'An empty batch returned datasets';
  end if;
  if (select count(*) from public.dataset_metric_counts(array[product, product, hidden])) <> 1 then
    raise exception 'The batch should deduplicate IDs and omit unpublished records';
  end if;

  foreach kind in array array['view', 'download', 'sample_download', 'source_open'] loop
    counts := public.record_dataset_event(product, kind, visitor);
    counts := public.record_dataset_event(product, kind, visitor);
  end loop;
  if (counts->>'views')::bigint is distinct from 1 or (counts->>'downloads')::bigint is distinct from 1
    or (counts->>'sample_downloads')::bigint is distinct from 1 or (counts->>'source_opens')::bigint is distinct from 1 then
    raise exception 'Repeated events were counted twice or returned stale totals: %', counts;
  end if;
  counts := public.record_dataset_event(product, 'view', current_setting('core_metrics_test.other_visitor')::uuid);
  if (counts->>'views')::bigint is distinct from 2 or (counts->>'downloads')::bigint is distinct from 1 then
    raise exception 'A distinct browser should increment only the requested metric: %', counts;
  end if;
  if public.record_dataset_event(hidden, 'view', visitor) is not null
    or public.record_dataset_event('DS-METRICS-NOT-EXISTING', 'view', visitor) is not null then
    raise exception 'Unavailable datasets must not accept events or return counters';
  end if;

  begin
    perform public.record_dataset_event(product, 'arbitrary', visitor);
    raise exception 'An unknown event type was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.record_dataset_event(product, 'view', null);
    raise exception 'A missing browser ID was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.dataset_metric_counts(array_fill(product, array[201]));
    raise exception 'An oversized batch was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    insert into public.dataset_stat_visitors (dataset_id, event_type, visitor_id)
      values (hidden, 'view', visitor);
    raise exception 'Direct event insertion bypassed the publication check';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.dataset_stat_visitors (dataset_id, event_type, visitor_id, event_day)
      values (product, 'view', gen_random_uuid(), current_date - 10);
    raise exception 'The browser supplied its own event day';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.dataset_stat_visitors;
    raise exception 'Anonymous reader saw browser identifiers';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.dataset_stats (dataset_id, views) values (product, 1000000);
    raise exception 'Anonymous caller inserted arbitrary totals';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.dataset_stats set views = 1000000 where dataset_id = product;
    raise exception 'Anonymous caller changed totals';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.dataset_stats where dataset_id = product;
    raise exception 'Anonymous caller deleted totals';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.dataset_stat_visitors set event_type = 'download' where dataset_id = product;
    raise exception 'Anonymous caller changed the deduplication journal';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.dataset_stat_visitors where dataset_id = product;
    raise exception 'Anonymous caller deleted the deduplication journal';
  exception when insufficient_privilege then null;
  end;
  begin
    perform core_metrics.increment_dataset_stats();
    raise exception 'The privileged trigger function was exposed to anonymous callers';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- A signed-in caller has the same narrow event permissions, and no browser journal access.
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('core_metrics_test.auth_user'), 'role', 'authenticated')::text, true);
do $$
declare product text := current_setting('core_metrics_test.published'); counts jsonb;
begin
  counts := public.record_dataset_event(product, 'view', current_setting('core_metrics_test.auth_visitor')::uuid);
  if (counts->>'views')::bigint is distinct from 3 then raise exception 'Authenticated event was not counted: %', counts; end if;
  if public.record_dataset_event(current_setting('core_metrics_test.draft'), 'view', gen_random_uuid()) is not null
    or exists (select 1 from public.dataset_metric_counts(array[current_setting('core_metrics_test.draft')])) then
    raise exception 'Authenticated caller accessed unpublished metrics';
  end if;
  begin
    perform count(*) from public.dataset_stat_visitors;
    raise exception 'Authenticated caller read browser identifiers';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.dataset_stats set downloads = 1000000 where dataset_id = product;
    raise exception 'Authenticated caller changed totals';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.dataset_stat_visitors (dataset_id, event_type, visitor_id, event_day)
      values (product, 'view', gen_random_uuid(), current_date - 10);
    raise exception 'Authenticated caller supplied an event date';
  exception when insufficient_privilege then null;
  end;
  if has_table_privilege(current_user, 'public.dataset_stats', 'INSERT,UPDATE,DELETE')
    or has_table_privilege(current_user, 'public.dataset_stat_visitors', 'SELECT,UPDATE,DELETE') then
    raise exception 'Authenticated caller has broad metrics table grants';
  end if;
end;
$$;

reset role;
select set_config('request.jwt.claims', '{}', true);
do $$
declare product text := current_setting('core_metrics_test.published'); utc_day date := (statement_timestamp() at time zone 'UTC')::date;
begin
  if (select count(*) from public.dataset_stat_visitors where dataset_id = product) <> 6
    or exists (select 1 from public.dataset_stat_visitors where dataset_id = product and event_day <> utc_day) then
    raise exception 'Journal rows or server UTC date are wrong';
  end if;
  insert into public.dataset_stat_visitors (dataset_id, event_type, visitor_id, event_day)
    values (product, 'view', gen_random_uuid(), utc_day - 2);
  delete from public.dataset_stat_visitors where dataset_id = product and event_day < utc_day - 1;
  if (select views from public.dataset_stats where dataset_id = product) <> 4
    or (select count(*) from public.dataset_stat_visitors where dataset_id = product) <> 6 then
    raise exception 'Cleanup changed lifetime totals or retained expired deduplication keys';
  end if;
end;
$$;
update public.datasets set publication_status = 'unpublished' where id = current_setting('core_metrics_test.published');

set local role anon;
do $$
declare product text := current_setting('core_metrics_test.published');
begin
  if exists (select 1 from public.dataset_metric_counts(array[product]))
    or exists (select 1 from public.dataset_stats where dataset_id = product)
    or public.record_dataset_event(product, 'view', gen_random_uuid()) is not null then
    raise exception 'Unpublication did not hide counters and stop event collection';
  end if;
end;
$$;
reset role;
select 'passed: zero totals, typed events, deduplication, caller permissions, UTC day, private datasets, cleanup and unpublication' as result;
rollback;
