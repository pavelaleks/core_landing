-- CORE · Кабинет вуза · работы вуза, найденные во внешних базах (OpenAlex), только чтение
-- Отдельно от реестра publications: это находки по аффилиации вуза, кафедры их не подтверждали.
-- Загрузка — import/openalex/fetch_works.py → load_sql.py. Видят все роли вуза; правки — только загрузкой.

set search_path = cab, public;

create table if not exists ext_works (
  org_id      uuid not null references orgs(id) on delete cascade,
  id          text not null,                   -- W… в OpenAlex
  source      text not null default 'openalex',
  year        int  not null,
  type        text,                            -- article, conference-paper, book-chapter …
  title       text,
  doi         text,
  venue       text,                            -- журнал, конференция, репозиторий
  venue_type  text,                            -- journal, conference, repository …
  issn        text,
  doaj        boolean,
  cited       int  not null default 0,
  oa          boolean,
  retracted   boolean,
  lang        text,
  authors     jsonb not null default '[]',     -- [{name, orcid, openalex, ours, raw}]
  affil       text not null default 'ok' check (affil in ('ok','other','unclear')),
                                               -- ok — автор указал СамГУ; other — другой вуз (ошибка OpenAlex); unclear — вуз не назван
  fetched_at  timestamptz not null default now(),
  primary key (org_id, id)
);
create index if not exists ext_works_org_year_idx on ext_works(org_id, year);

-- работа → кафедра или факультет: по аффилиации автора или по другим его работам (import/openalex/match_units.py)
create table if not exists ext_work_units (
  org_id   uuid not null,
  work_id  text not null,
  unit_id  uuid not null references units(id) on delete cascade,
  author   text not null,
  how      text,                                -- найденный кусок аффилиации или «по другим работам автора»
  primary key (org_id, work_id, unit_id, author),
  foreign key (org_id, work_id) references ext_works(org_id, id) on delete cascade
);
create index if not exists ext_work_units_unit_idx on ext_work_units(unit_id);

alter table ext_works enable row level security;
drop policy if exists ext_works_read on ext_works;
create policy ext_works_read on ext_works for select using (is_org_member(org_id));
alter table ext_work_units enable row level security;
drop policy if exists ext_work_units_read on ext_work_units;
create policy ext_work_units_read on ext_work_units for select using (is_org_member(org_id));
revoke insert, update, delete on ext_works, ext_work_units from authenticated;

-- работы в узле: весь вуз — все работы; кафедра или факультет — связанные с ним или с подразделениями внутри
create or replace function ext_works_in(p_unit uuid)
returns table (id text) language sql stable security definer set search_path = cab, public as $$
  select e.id from ext_works e
  where e.org_id = unit_org(p_unit)
    and ((select kind from units where id = p_unit) = 'university'
         or exists (select 1 from ext_work_units l where l.org_id = e.org_id and l.work_id = e.id
                    and p_unit in (select unit_ancestors(l.unit_id))))
$$;

-- список и сводка за год. p_kind: '' — всё наше, 'journal' — статьи в журналах, 'conference', 'other',
-- 'foreign' — работы другого вуза, которые OpenAlex приписал нашему
create or replace function public.cab_ext_works(p_unit uuid, p_year int, p_q text default '',
                                                p_kind text default '', p_limit int default 100, p_offset int default 0)
returns jsonb language sql stable security definer set search_path = cab, public as $$
  with w as (
    select e.*, case when e.affil = 'other' then 'foreign'
                     when e.type in ('article', 'review') and e.venue_type = 'journal' then 'journal'
                     when e.type = 'conference-paper' or e.venue_type = 'conference' then 'conference'
                     else 'other' end as kind
    from ext_works e
    where e.org_id = unit_org(p_unit) and e.year = p_year and is_org_member(e.org_id)
      and e.id in (select id from ext_works_in(p_unit))
  ), f as (
    select * from w
    where (case when coalesce(p_kind, '') = '' then kind <> 'foreign' else kind = p_kind end)
      and (coalesce(trim(p_q), '') = ''
           or w.title ilike '%' || trim(p_q) || '%' or w.venue ilike '%' || trim(p_q) || '%'
           or w.doi ilike '%' || trim(p_q) || '%'
           or exists (select 1 from jsonb_array_elements(w.authors) a where a->>'name' ilike '%' || trim(p_q) || '%'))
  )
  select jsonb_build_object(
    'years', coalesce((select jsonb_agg(distinct year order by year) from ext_works
                       where org_id = unit_org(p_unit) and is_org_member(org_id)), '[]'),
    'summary', jsonb_build_object(
       'total', (select count(*) from w where kind <> 'foreign'),
       'journal', (select count(*) from w where kind = 'journal'),
       'conference', (select count(*) from w where kind = 'conference'),
       'other', (select count(*) from w where kind = 'other'),
       'foreign', (select count(*) from w where kind = 'foreign'),
       'unclear', (select count(*) from w where affil = 'unclear'),
       'with_unit', (select count(*) from w where kind <> 'foreign' and exists
                       (select 1 from ext_work_units l where l.org_id = w.org_id and l.work_id = w.id)),
       'cited', (select coalesce(sum(cited), 0) from w where kind <> 'foreign'),
       'oa', (select count(*) filter (where oa) from w where kind <> 'foreign'),
       'fetched_at', (select max(fetched_at) from w)),
    'found', (select count(*) from f),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', x.id, 'title', x.title, 'doi', x.doi, 'venue', x.venue, 'type', x.type, 'kind', x.kind, 'cited', x.cited,
        'oa', x.oa, 'retracted', x.retracted, 'affil', x.affil, 'authors', x.authors,
        'units', (select coalesce(jsonb_agg(distinct jsonb_build_object('unit_id', l.unit_id, 'name', u.name_uz,
                                   'author', l.author, 'how', l.how)), '[]')
                  from ext_work_units l join units u on u.id = l.unit_id
                  where l.org_id = x.org_id and l.work_id = x.id)) order by x.cited desc, x.title)
      from (select * from f order by cited desc, title limit greatest(p_limit, 0) offset greatest(p_offset, 0)) x), '[]'))
$$;

-- по кафедрам узла за год: сколько работ (без чужих) и статей в журналах; для сводки архива
create or replace function public.cab_ext_works_by_unit(p_unit uuid, p_year int)
returns jsonb language sql stable security definer set search_path = cab, public as $$
  select coalesce(jsonb_object_agg(unit_id, jsonb_build_object('total', total, 'journal', journal)), '{}')
  from (
    select l.unit_id, count(distinct e.id) as total,
           count(distinct e.id) filter (where e.type in ('article', 'review') and e.venue_type = 'journal') as journal
    from ext_work_units l join ext_works e on e.org_id = l.org_id and e.id = l.work_id
    where e.org_id = unit_org(p_unit) and e.year = p_year and e.affil <> 'other' and is_org_member(e.org_id)
      and p_unit in (select unit_ancestors(l.unit_id))
    group by l.unit_id) t
$$;

revoke execute on function public.cab_ext_works(uuid, int, text, text, int, int), public.cab_ext_works_by_unit(uuid, int),
  ext_works_in(uuid) from public, anon;
grant execute on function public.cab_ext_works(uuid, int, text, text, int, int), public.cab_ext_works_by_unit(uuid, int),
  ext_works_in(uuid) to authenticated;
