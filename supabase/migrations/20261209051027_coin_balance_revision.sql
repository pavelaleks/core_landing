-- Task 004 review: order balance updates by the existing ledger, across all UI entry points.
-- No wallet state is added. Decimal strings avoid JavaScript bigint precision loss.
create or replace function public.prepare_file_download(p_file uuid) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare result jsonb;
begin
  result := core_files.prepare_file_download(p_file);
  return result || jsonb_build_object(
    'user_id', (select auth.uid()),
    'balance_revision', (select coalesce(max(c.id), 0)::text from public.coin_transactions c
      where c.user_id = (select auth.uid())));
end;
$$;

create or replace function public.my_rating_summary() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', p.user_id,
    'balance_revision', (select coalesce(max(t.id), 0)::text from public.coin_transactions t where t.user_id = p.user_id),
    'is_scientist', public.is_scientist(p.user_id), 'is_verified', p.is_verified, 'coin_balance', p.coin_balance,
    'ranking_enabled', p.ranking_enabled, 'ranking_paid_until', p.ranking_paid_until,
    'ranking_listed', p.ranking_enabled and p.ranking_paid_until > current_date and p.is_verified,
    'with_doi', c.with_doi, 'without_doi', c.without_doi, 'likes', c.likes, 'activity', null, 'demand', null)
  from public.profiles p cross join lateral public.owner_rating_counts(p.user_id) c
  where p.user_id = (select auth.uid());
$$;

create or replace function core_files.granted_product(p_grant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', (select auth.uid()),
    'balance_revision', (select coalesce(max(c.id), 0)::text from public.coin_transactions c where c.user_id = (select auth.uid())),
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

notify pgrst, 'reload schema';
