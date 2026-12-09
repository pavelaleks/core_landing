-- Preserve the payment history after a paid file is removed and its FK becomes null.
create or replace function core_files.access_request_payload(p_request uuid) returns jsonb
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
      and c.dataset_id = r.dataset_id and c.reason = 'file_issue' and c.amount < 0))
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
