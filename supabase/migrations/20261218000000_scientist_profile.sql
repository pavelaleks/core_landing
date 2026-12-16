-- Task 012: a scientist's research profile from OpenAlex (CC0) and ORCID.
-- Nothing is stored in bulk: works are fetched on the scientist's request and cached for 24 hours.
-- A profile is public only when the scientist switches it on (is_public, off by default).

create schema if not exists core_science;
revoke all on schema core_science from public;
grant usage on schema core_science to anon, authenticated;

-- 1. The scientist's choices ------------------------------------------------------------------
create table public.scientist_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  orcid text check (orcid is null or orcid ~ '^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$'),
  openalex_author_ids text[] not null default '{}'
    check (cardinality(openalex_author_ids) <= 5 and array_to_string(openalex_author_ids, ',') ~ '^(A\d{4,12}(,A\d{4,12})*)?$'),
  is_public boolean not null default false,
  updated_at timestamptz not null default now()
);
comment on table public.scientist_profiles is 'OpenAlex author records a user chose as theirs. Public only with is_public.';

create table public.scientist_works (
  user_id uuid references auth.users(id) on delete cascade,
  openalex_work_id text not null check (openalex_work_id ~ '^W\d{4,14}$'),
  status text not null check (status in ('confirmed', 'rejected')),
  doi text, title text, year int, source_title text, issn text,
  cited_by_count int check (cited_by_count is null or cited_by_count >= 0),
  has_my_org boolean,
  decided_at timestamptz not null default now(),
  primary key (user_id, openalex_work_id)
);
comment on table public.scientist_works is 'A scientist''s decision on an OpenAlex work: mine (confirmed) or not mine (rejected). No raw affiliations.';
comment on column public.scientist_works.has_my_org is 'Whether this author''s affiliation on the work names the user''s organization; null when the organization has no OpenAlex/ROR id.';

alter table public.scientist_profiles enable row level security;
alter table public.scientist_works enable row level security;
create policy scientist_profiles_own on public.scientist_profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy scientist_works_own on public.scientist_works for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.scientist_profiles, public.scientist_works from anon, authenticated;
grant select, insert, update, delete on public.scientist_profiles, public.scientist_works to authenticated;

-- 2. Cache and rate limit: written only by the openalex-profile Edge Function (service role) ---
create table public.openalex_cache (
  key text primary key,
  payload jsonb not null,
  fetched_at timestamptz not null default now()
);
create table public.openalex_requests (
  id bigserial primary key,
  actor text not null,
  created_at timestamptz not null default now()
);
create index openalex_requests_actor_idx on public.openalex_requests(actor, created_at);
comment on table public.openalex_requests is 'One row per OpenAlex call that missed the cache. actor is a user id or a hash of the visitor address; rows older than a day are removed by the function.';
alter table public.openalex_cache enable row level security;
alter table public.openalex_requests enable row level security;
revoke all on public.openalex_cache, public.openalex_requests from anon, authenticated;

-- 3. h-index: the largest h such that h works have at least h citations ----------------------
create function core_science.h_index(p_citations int[]) returns int
language sql immutable set search_path = '' as $$
  select coalesce(max(ranked.h), 0)::int from (
    select row_number() over (order by c desc) as h, c from unnest(p_citations) c where c is not null
  ) ranked where ranked.c >= ranked.h;
$$;

-- 4. Public profile: only with consent, only confirmed works, no affiliations or e-mail --------
create function core_science.public_profile(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', sp.user_id, 'name', coalesce(p.name, ''), 'orcid', sp.orcid,
    'organization', case when o.id is null then null else jsonb_build_object('id', o.id, 'name', o.name,
      'name_ru', o.name_ru, 'name_en', o.name_en, 'name_uz', o.name_uz) end,
    'h_index', core_science.h_index(coalesce(array_agg(w.cited_by_count) filter (where w.openalex_work_id is not null), '{}')),
    'works_count', count(w.openalex_work_id),
    'citations', coalesce(sum(w.cited_by_count), 0),
    'works', coalesce(jsonb_agg(jsonb_build_object('id', w.openalex_work_id, 'doi', w.doi, 'title', w.title,
      'year', w.year, 'source_title', w.source_title, 'cited_by_count', w.cited_by_count)
      order by w.year desc nulls last, w.cited_by_count desc nulls last) filter (where w.openalex_work_id is not null), '[]'::jsonb))
  from public.scientist_profiles sp
  left join public.profiles p on p.user_id = sp.user_id
  left join public.organizations o on o.id = p.organization_id
  left join public.scientist_works w on w.user_id = sp.user_id and w.status = 'confirmed'
  where sp.user_id = p_user and sp.is_public
  group by sp.user_id, sp.orcid, p.name, o.id, o.name, o.name_ru, o.name_en, o.name_uz;
$$;
revoke all on function core_science.h_index(int[]), core_science.public_profile(uuid) from public;
grant execute on function core_science.h_index(int[]), core_science.public_profile(uuid) to anon, authenticated;

create function public.public_scientist_profile(p_user uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$ select core_science.public_profile(p_user); $$;
grant execute on function public.public_scientist_profile(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
