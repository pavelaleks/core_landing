-- CORE · Кабинет вуза · схема MVP
-- Живёт в схеме cab общего проекта Supabase сайта: схему public не трогает. Таблицы auth.* и
-- функция auth.uid() — стандартные для Supabase.
--
-- Слои:
--   1. структура вуза и права (orgs, units, members, справочники)
--   2. реестры фактов (people … student_awards, attachments)
--   3. ручные показатели (unit_metrics)
--   4. отчётный процесс (campaigns, submissions, review_comments, issues, audit_log)
--   5. архив до кабинета (legacy_files, legacy_cells, legacy_rows)
--   6. представления: формы Минвуза и научный блок НАОКО

-- Схема cab: таблицы и служебные функции кабинета живут отдельно от таблиц сайта (public).
-- Наружу (Data API) выходят только функции public.cab_* из 0003.
create schema if not exists cab;
set search_path = cab, public;

-- ---------------------------------------------------------------- 1. структура

create table orgs (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  short_name      text,
  kind            text not null default 'state' check (kind in ('state','private')),
  naoko_category  text,                         -- колонка весов рейтинга (категория вуза)
  created_at      timestamptz not null default now()
);

create table units (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references orgs(id) on delete cascade,
  parent_id   uuid references units(id),
  kind        text not null check (kind in ('university','institute','faculty','department')),
  name_uz     text not null,
  name_ru     text,
  aliases     text[] not null default '{}',     -- написания из архивных файлов, для сопоставления
  valid_from  date,
  valid_to    date,                             -- кафедру закрыли или слили: история остаётся
  created_at  timestamptz not null default now()
);
create index units_org_idx on units(org_id);
create index units_parent_idx on units(parent_id);

create table members (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references orgs(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null check (role in ('kafedra','head','science','leadership','core_admin')),
  unit_id     uuid references units(id),        -- для kafedra/head обязателен
  created_at  timestamptz not null default now(),
  unique (user_id, role, unit_id),
  check (role not in ('kafedra','head') or unit_id is not null)
);
create index members_user_idx on members(user_id);

-- справочники общие для всех вузов
create table ref_specialties (
  code        text primary key,                 -- шифр ВАК, напр. 13.00.06
  name_uz     text not null,
  name_ru     text,
  priority    boolean not null default false,   -- УП-98: приоритетная специальность
  valid_to    date
);

create table ref_journals (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  issn        text,
  eissn       text,
  scopus      boolean not null default false,
  wos         boolean not null default false,
  quartile    text check (quartile in ('Q1','Q2','Q3','Q4')),
  quartile_year int,
  country     text
);
create index ref_journals_issn_idx on ref_journals(issn);

create table ref_metric_keys (
  key         text primary key,
  label       text not null,
  form        text,                             -- в какую форму Минвуза идёт
  unit        text                              -- 'шт', 'чел', 'млн сум'
);

-- ---------------------------------------------------------------- 2. реестры

create table people (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references orgs(id) on delete cascade,
  full_name         text not null,
  birth_year        int check (birth_year between 1930 and 2015),
  sex               text check (sex in ('m','f')),
  degree            text not null default 'none' check (degree in ('dsc','candidate','phd','none')),
  academic_title    text,                       -- профессор, доцент, с.н.с.
  scopus_author_id  text,
  orcid             text,
  h_index           int check (h_index >= 0),
  h_index_at        date,
  h_index_source    text,                       -- 'scopus', 'manual'
  is_student        boolean not null default false,
  source            jsonb,                      -- {"file":…, "form":…, "row":…} при импорте
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index people_org_idx on people(org_id);
create index people_name_idx on people(org_id, lower(full_name));

-- штат кафедры по годам (знаменатель TP рейтинга, формы 1–2)
create table positions (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references orgs(id) on delete cascade,
  person_id   uuid not null references people(id) on delete cascade,
  unit_id     uuid not null references units(id),
  year        int not null,
  employment  text not null check (employment in ('main','internal_part','external_part')),
  rate        numeric(3,2) check (rate > 0 and rate <= 1.5),
  title       text,                             -- должность
  unique (person_id, unit_id, year)
);
create index positions_unit_year_idx on positions(unit_id, year);

create table publications (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references orgs(id) on delete cascade,
  owner_unit_id  uuid not null references units(id),   -- кто внёс; авторы с кафедрами — ниже
  year           int not null,
  kind           text not null check (kind in ('article','monograph','textbook','study_guide','theses')),
  level          text check (level in ('international','republic','university')),
  title          text not null,
  journal_id     uuid references ref_journals(id),
  venue          text,                          -- журнал/сборник текстом, если нет в справочнике
  doi            text,
  scopus         boolean not null default false,
  wos            boolean not null default false,
  quartile       text check (quartile in ('Q1','Q2','Q3','Q4')),
  top_percent    int check (top_percent in (1,10)),     -- K2.1: T1 = топ-1 %, T2 = топ-10 %
  source         jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (quartile is null or scopus or wos)
);
create index publications_org_year_idx on publications(org_id, year);
create unique index publications_doi_uq on publications(org_id, lower(doi)) where doi is not null;

create table publication_authors (
  publication_id  uuid not null references publications(id) on delete cascade,
  ord             int not null,
  person_id       uuid references people(id),
  unit_id         uuid references units(id),    -- кафедра автора; null — внешний соавтор
  name_text       text,                         -- для внешних соавторов
  is_student      boolean not null default false,
  primary key (publication_id, ord),
  check (person_id is not null or name_text is not null)
);
create index publication_authors_unit_idx on publication_authors(unit_id);

create table projects (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references orgs(id) on delete cascade,
  unit_id       uuid not null references units(id),
  kind          text not null check (kind in
                 ('fundamental','applied','innovation','contract','foreign_grant','startup','air','other')),
  number        text,
  title         text not null,
  funder        text,                           -- для зарубежного гранта — организация
  funding_source text check (funding_source in ('foreign','state_program','business','own','other')), -- K2.8: T1/T2/T3
  currency      text not null default 'UZS',
  total_amount  numeric(16,2),                  -- в валюте проекта; для UZS — млн сум
  start_date    date,
  end_date      date,
  leader_person_id uuid references people(id),
  leader_text   text,
  result_text   text,                           -- до 30 слов, форма 15
  source        jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index projects_unit_idx on projects(unit_id);

create table project_years (
  project_id  uuid not null references projects(id) on delete cascade,
  year        int not null,
  amount      numeric(16,2) not null check (amount >= 0),
  primary key (project_id, year)
);

create table project_members (
  project_id  uuid not null references projects(id) on delete cascade,
  ord         int not null,
  person_id   uuid references people(id),
  name_text   text,
  category    text not null check (category in ('staff','doctoral','independent','master','bachelor','gifted_student','company')),
  is_iti      boolean not null default false,   -- участник инновационной группы (форма 5, 18)
  primary key (project_id, ord),
  check (person_id is not null or name_text is not null)
);

-- докторанты и соискатели (формы 6–9)
create table candidates (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references orgs(id) on delete cascade,
  unit_id            uuid not null references units(id),
  person_id          uuid not null references people(id),
  track              text not null check (track in ('basic_doctoral','doctoral','independent','intern','project','applied')),
  degree             text not null check (degree in ('phd','dsc')),
  admission_order    text,                      -- текст приказа, как в форме 8
  admission_date     date,
  specialty_code     text references ref_specialties(code),
  supervisor_person_id uuid references people(id),
  supervisor_text    text,                      -- внешний руководитель
  topic              text,
  topic_approved_at  date,
  planned_defense_year int,
  status             text not null default 'studying' check (status in ('studying','submitted','defended','expelled','extended','transferred')),
  source             jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index candidates_unit_idx on candidates(unit_id);

create table candidate_years (
  candidate_id  uuid not null references candidates(id) on delete cascade,
  year          int not null,
  course        int check (course between 1 and 5),
  readiness     int check (readiness between 0 and 100),   -- всегда проценты, не доли
  primary key (candidate_id, year)
);

create table councils (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references orgs(id) on delete cascade,
  unit_id       uuid references units(id),
  code          text not null,                 -- PhD.03/29.12.2023.T.02.12
  vak_order     text,
  opened_at     date,
  specialties   text,
  chair_person_id uuid references people(id),
  chair_text    text,
  members_total int,
  members_women int,
  members_own   int
);

create table defenses (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references orgs(id) on delete cascade,
  unit_id         uuid not null references units(id),
  person_id       uuid not null references people(id),
  candidate_id    uuid references candidates(id),
  degree          text not null check (degree in ('phd','dsc')),
  specialty_code  text references ref_specialties(code),
  defense_date    date not null,
  council_code    text,
  source          jsonb
);
create index defenses_unit_idx on defenses(unit_id);

create table implementations (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references orgs(id) on delete cascade,
  unit_id       uuid not null references units(id),
  year          int not null,
  title         text not null,
  organization  text not null,
  act_number    text,
  act_date      date,
  volume_mln    numeric(14,3) check (volume_mln >= 0),
  effect_mln    numeric(14,3) check (effect_mln >= 0),
  source        jsonb
);
create index implementations_unit_year_idx on implementations(unit_id, year);

create table ip_assets (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references orgs(id) on delete cascade,
  unit_id       uuid not null references units(id),
  kind          text not null check (kind in ('patent','utility_model','design','breeding','certificate','license')),
  title         text not null,
  number        text,
  issued_at     date,
  in_scopus     boolean not null default false,  -- K2.5
  licensee      text,
  amount_mln    numeric(14,3),
  source        jsonb
);

create table partners (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references orgs(id) on delete cascade,
  unit_id       uuid not null references units(id),
  company       text not null,
  agreement     text,
  start_year    int,
  end_year      int,
  forms         text,
  obstacles     text,
  source        jsonb
);

create table student_awards (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references orgs(id) on delete cascade,
  unit_id       uuid not null references units(id),
  year          int not null,
  student_name  text not null,
  kind          text not null check (kind in ('named_scholarship','olympiad','contest','exhibition','grant')),
  level         text check (level in ('international','republic','university')),
  result        text not null check (result in ('participant','winner')),
  source        jsonb
);

create table attachments (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references orgs(id) on delete cascade,
  unit_id       uuid not null references units(id),
  entity        text not null,                 -- 'implementations', 'partners', …
  entity_id     uuid not null,
  storage_path  text not null,                 -- бакет 'evidence'
  file_name     text not null,
  uploaded_by   uuid references auth.users(id) default auth.uid(),
  created_at    timestamptz not null default now()
);
create index attachments_entity_idx on attachments(entity, entity_id);

-- ---------------------------------------------------------------- 3. ручные показатели

create table unit_metrics (
  org_id    uuid not null references orgs(id) on delete cascade,
  unit_id   uuid not null references units(id),
  year      int not null,
  key       text not null references ref_metric_keys(key),
  value     numeric(16,3) not null check (value >= 0),
  updated_at timestamptz not null default now(),
  primary key (unit_id, year, key)
);

-- ---------------------------------------------------------------- 4. отчётный процесс

create table campaigns (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references orgs(id) on delete cascade,
  year        int not null,
  deadline    date,
  status      text not null default 'open' check (status in ('open','closed')),
  opened_by   uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (org_id, year)
);

create table submissions (
  id            uuid primary key default gen_random_uuid(),
  campaign_id   uuid not null references campaigns(id) on delete cascade,
  unit_id       uuid not null references units(id),
  status        text not null default 'not_started'
                check (status in ('not_started','filling','submitted','endorsed','returned','accepted')),
  submitted_by  uuid references auth.users(id),
  submitted_at  timestamptz,
  endorsed_by   uuid references auth.users(id),
  endorsed_at   timestamptz,
  accepted_by   uuid references auth.users(id),
  accepted_at   timestamptz,
  snapshot      jsonb,                          -- формы кафедры на момент принятия
  unique (campaign_id, unit_id)
);

create table review_comments (
  id            uuid primary key default gen_random_uuid(),
  submission_id uuid not null references submissions(id) on delete cascade,
  entity        text,
  entity_id     uuid,
  body          text not null,
  author        uuid references auth.users(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  resolved_at   timestamptz
);

-- результат проверок; пересчитывается функцией проверок или импортом
create table issues (
  id          bigserial primary key,
  org_id      uuid not null references orgs(id) on delete cascade,
  unit_id     uuid references units(id),
  year        int,
  rule        text not null,
  severity    text not null check (severity in ('error','warning')),
  entity      text,
  entity_id   uuid,
  message     text not null,
  source      jsonb,
  created_at  timestamptz not null default now()
);
create index issues_unit_year_idx on issues(unit_id, year);

create table audit_log (
  id          bigserial primary key,
  org_id      uuid,
  at          timestamptz not null default now(),
  actor       uuid default auth.uid(),
  table_name  text not null,
  row_id      text,
  action      text not null,
  old_row     jsonb,
  new_row     jsonb
);
create index audit_log_org_at_idx on audit_log(org_id, at desc);

-- ---------------------------------------------------------------- 5. архив

create table legacy_files (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references orgs(id) on delete cascade,
  unit_id       uuid references units(id),      -- после ручного подтверждения сопоставления
  year          int not null,                   -- год по папке
  path          text not null,                  -- путь внутри архива
  md5           text not null,
  header_year   int,                            -- год из шапки формы
  header_unit   text,                           -- кафедра из шапки формы
  folder_unit   text,                           -- кафедра по имени папки
  kind          text not null default 'department' check (kind in ('department','faculty_summary','university','unknown')),
  is_primary    boolean not null default true,  -- false: вторая версия отчёта той же кафедры за год
  match_note    text,                           -- как файл привязан к кафедре (авто/вручную/почему)
  sheets        text[] not null default '{}',
  imported_at   timestamptz not null default now(),
  unique (org_id, path)
);

-- числовые ячейки форм-таблиц (1, 2, 3, 3a, 6, 7, 11, 13, 14, 18)
create table legacy_cells (
  file_id   uuid not null references legacy_files(id) on delete cascade,
  form      text not null,                      -- '11', '3a', 'vaqtida'
  row_key   text not null,                      -- 'total' или шифр специальности/вид программы
  col_no    int  not null,                      -- номер колонки из нумерованной строки шаблона
  raw       text,
  value     numeric,
  primary key (file_id, form, row_key, col_no)
);

-- строки форм-списков (4, 8, 9, 10, 12, 15, 16, 17, vaqtida)
create table legacy_rows (
  id        bigserial primary key,
  file_id   uuid not null references legacy_files(id) on delete cascade,
  form      text not null,
  row_no    int not null,
  data      jsonb not null                      -- {"заголовок колонки": значение}
);
create index legacy_rows_file_form_idx on legacy_rows(file_id, form);

-- ---------------------------------------------------------------- права

-- предки узла (включая сам узел)
create or replace function unit_ancestors(p_unit uuid)
returns setof uuid language sql stable as $$
  with recursive up as (
    select id, parent_id from units where id = p_unit
    union all
    select u.id, u.parent_id from units u join up on u.id = up.parent_id
  )
  select id from up
$$;

create or replace function unit_org(p_unit uuid)
returns uuid language sql stable security definer set search_path = cab, public as $$
  select org_id from units where id = p_unit
$$;

-- роль на уровне всего вуза
create or replace function has_org_role(p_org uuid, p_roles text[])
returns boolean language sql stable security definer set search_path = cab, public as $$
  select exists (
    select 1 from members m
    where m.user_id = auth.uid() and m.org_id = p_org and m.role = any(p_roles)
  )
$$;

create or replace function is_org_member(p_org uuid)
returns boolean language sql stable security definer set search_path = cab, public as $$
  select exists (select 1 from members m where m.user_id = auth.uid() and m.org_id = p_org)
$$;

-- видит узел: научный отдел, руководство, админ CORE — весь вуз;
-- кафедра и декан — свой узел и всё под ним
create or replace function can_read_unit(p_unit uuid)
returns boolean language sql stable security definer set search_path = cab, public as $$
  select has_org_role(unit_org(p_unit), array['science','leadership','core_admin'])
      or exists (
        select 1 from members m
        where m.user_id = auth.uid()
          and m.role in ('kafedra','head')
          and m.unit_id in (select unit_ancestors(p_unit))
      )
$$;

-- отчёт кафедры за открытую кампанию уже отправлен или принят → кафедра не правит
create or replace function unit_locked(p_unit uuid)
returns boolean language sql stable security definer set search_path = cab, public as $$
  select exists (
    select 1 from submissions s join campaigns c on c.id = s.campaign_id
    where s.unit_id = p_unit and c.status = 'open'
      and s.status in ('submitted','endorsed','accepted')
  )
$$;

create or replace function can_write_unit(p_unit uuid)
returns boolean language sql stable security definer set search_path = cab, public as $$
  select has_org_role(unit_org(p_unit), array['science','core_admin'])
      or (
        not unit_locked(p_unit)
        and exists (
          select 1 from members m
          where m.user_id = auth.uid() and m.role = 'kafedra'
            and m.unit_id in (select unit_ancestors(p_unit))
        )
      )
$$;

-- ---------------------------------------------------------------- RLS

alter table orgs              enable row level security;
alter table units             enable row level security;
alter table members           enable row level security;
alter table ref_specialties   enable row level security;
alter table ref_journals      enable row level security;
alter table ref_metric_keys   enable row level security;
alter table people            enable row level security;
alter table positions         enable row level security;
alter table publications      enable row level security;
alter table publication_authors enable row level security;
alter table projects          enable row level security;
alter table project_years     enable row level security;
alter table project_members   enable row level security;
alter table candidates        enable row level security;
alter table candidate_years   enable row level security;
alter table councils          enable row level security;
alter table defenses          enable row level security;
alter table implementations   enable row level security;
alter table ip_assets         enable row level security;
alter table partners          enable row level security;
alter table student_awards    enable row level security;
alter table attachments       enable row level security;
alter table unit_metrics      enable row level security;
alter table campaigns         enable row level security;
alter table submissions       enable row level security;
alter table review_comments   enable row level security;
alter table issues            enable row level security;
alter table audit_log         enable row level security;
alter table legacy_files      enable row level security;
alter table legacy_cells      enable row level security;
alter table legacy_rows       enable row level security;

create policy orgs_read on orgs for select using (is_org_member(id));
create policy units_read on units for select using (is_org_member(org_id));
create policy units_write on units for all
  using (has_org_role(org_id, array['science','core_admin']))
  with check (has_org_role(org_id, array['science','core_admin']));
create policy members_read on members for select
  using (user_id = auth.uid() or has_org_role(org_id, array['science','core_admin']));
create policy members_write on members for all
  using (has_org_role(org_id, array['science','core_admin']))
  with check (has_org_role(org_id, array['science','core_admin']));

create policy ref_specialties_read on ref_specialties for select to authenticated using (true);
create policy ref_journals_read    on ref_journals    for select to authenticated using (true);
create policy ref_metric_keys_read on ref_metric_keys for select to authenticated using (true);

-- люди: видны всему вузу (ФИО сотрудников не тайна внутри вуза),
-- добавляет кафедра или научный отдел
create policy people_read on people for select using (is_org_member(org_id));
create policy people_insert on people for insert
  with check (has_org_role(org_id, array['kafedra','science','core_admin']));
create policy people_update on people for update
  using (has_org_role(org_id, array['kafedra','science','core_admin']))
  with check (has_org_role(org_id, array['kafedra','science','core_admin']));
create policy people_delete on people for delete
  using (has_org_role(org_id, array['science','core_admin']));

-- таблицы с unit_id: читать по can_read_unit, писать по can_write_unit
do $$
declare t text;
begin
  foreach t in array array['positions','projects','candidates','councils','defenses',
                           'implementations','ip_assets','partners','student_awards',
                           'attachments','unit_metrics']
  loop
    execute format('create policy %1$s_read on %1$I for select using (can_read_unit(unit_id))', t);
    execute format('create policy %1$s_write on %1$I for all using (can_write_unit(unit_id)) with check (can_write_unit(unit_id))', t);
  end loop;
end $$;

-- публикацию видит кафедра-владелец и кафедры соавторов; проверка без RLS,
-- иначе политики publications и publication_authors ссылаются друг на друга
create or replace function publication_visible(p_pub uuid)
returns boolean language sql stable security definer set search_path = cab, public as $$
  select exists (select 1 from publications p where p.id = p_pub and can_read_unit(p.owner_unit_id))
      or exists (select 1 from publication_authors a
                 where a.publication_id = p_pub and a.unit_id is not null and can_read_unit(a.unit_id))
$$;

create or replace function publication_writable(p_pub uuid)
returns boolean language sql stable security definer set search_path = cab, public as $$
  select exists (select 1 from publications p where p.id = p_pub and can_write_unit(p.owner_unit_id))
$$;

create policy publications_read on publications for select using (publication_visible(id));
create policy publications_write on publications for all
  using (can_write_unit(owner_unit_id)) with check (can_write_unit(owner_unit_id));

create policy publication_authors_read on publication_authors for select
  using (publication_visible(publication_id));
create policy publication_authors_write on publication_authors for all
  using (publication_writable(publication_id)) with check (publication_writable(publication_id));

create policy project_years_read on project_years for select
  using (exists (select 1 from projects p where p.id = project_id and can_read_unit(p.unit_id)));
create policy project_years_write on project_years for all
  using (exists (select 1 from projects p where p.id = project_id and can_write_unit(p.unit_id)))
  with check (exists (select 1 from projects p where p.id = project_id and can_write_unit(p.unit_id)));
create policy project_members_read on project_members for select
  using (exists (select 1 from projects p where p.id = project_id and can_read_unit(p.unit_id)));
create policy project_members_write on project_members for all
  using (exists (select 1 from projects p where p.id = project_id and can_write_unit(p.unit_id)))
  with check (exists (select 1 from projects p where p.id = project_id and can_write_unit(p.unit_id)));
create policy candidate_years_read on candidate_years for select
  using (exists (select 1 from candidates c where c.id = candidate_id and can_read_unit(c.unit_id)));
create policy candidate_years_write on candidate_years for all
  using (exists (select 1 from candidates c where c.id = candidate_id and can_write_unit(c.unit_id)))
  with check (exists (select 1 from candidates c where c.id = candidate_id and can_write_unit(c.unit_id)));

-- кампании: открывает научный отдел, видят все в вузе
create policy campaigns_read on campaigns for select using (is_org_member(org_id));
create policy campaigns_write on campaigns for all
  using (has_org_role(org_id, array['science','core_admin']))
  with check (has_org_role(org_id, array['science','core_admin']));

-- статусы отчётов меняются только через submission_transition()
create policy submissions_read on submissions for select using (can_read_unit(unit_id));

create policy review_comments_read on review_comments for select
  using (exists (select 1 from submissions s where s.id = submission_id and can_read_unit(s.unit_id)));
create policy review_comments_write on review_comments for insert
  with check (exists (select 1 from submissions s join campaigns c on c.id = s.campaign_id
                      where s.id = submission_id
                        and (has_org_role(c.org_id, array['science','core_admin'])
                             or exists (select 1 from members m where m.user_id = auth.uid()
                                        and m.role = 'head' and m.unit_id in (select unit_ancestors(s.unit_id))))));
create policy review_comments_resolve on review_comments for update
  using (exists (select 1 from submissions s where s.id = submission_id and can_read_unit(s.unit_id)))
  with check (exists (select 1 from submissions s where s.id = submission_id and can_read_unit(s.unit_id)));

create policy issues_read on issues for select
  using (case when unit_id is null then has_org_role(org_id, array['science','leadership','core_admin'])
              else can_read_unit(unit_id) end);

-- журнал: только читать, и только научный отдел и админ; пишут триггеры
create policy audit_log_read on audit_log for select
  using (has_org_role(org_id, array['science','core_admin']));

create policy legacy_files_read on legacy_files for select
  using (has_org_role(org_id, array['science','leadership','core_admin'])
         or (unit_id is not null and can_read_unit(unit_id)));
create policy legacy_cells_read on legacy_cells for select
  using (exists (select 1 from legacy_files f where f.id = file_id));
create policy legacy_rows_read on legacy_rows for select
  using (exists (select 1 from legacy_files f where f.id = file_id));

-- ---------------------------------------------------------------- переходы статусов

create or replace function submission_transition(p_submission uuid, p_to text, p_comment text default null)
returns submissions language plpgsql security definer set search_path = cab, public as $$
declare
  s submissions;
  v_org uuid;
  v_year int;
  v_errors int;
  is_kaf boolean; is_head boolean; is_sci boolean;
begin
  select * into s from submissions where id = p_submission for update;
  if not found then raise exception 'submission not found'; end if;
  select c.org_id, c.year into v_org, v_year from campaigns c where c.id = s.campaign_id;

  is_sci  := has_org_role(v_org, array['science','core_admin']);
  is_kaf  := exists (select 1 from members m where m.user_id = auth.uid() and m.role = 'kafedra'
                     and m.unit_id in (select unit_ancestors(s.unit_id)));
  is_head := exists (select 1 from members m where m.user_id = auth.uid() and m.role = 'head'
                     and m.unit_id in (select unit_ancestors(s.unit_id)));

  if p_to = 'submitted' then
    if not (is_kaf or is_sci) or s.status not in ('not_started','filling','returned') then
      raise exception 'cannot submit from %', s.status;
    end if;
    select count(*) into v_errors from issues
      where unit_id = s.unit_id and year = v_year and severity = 'error';
    if v_errors > 0 then raise exception 'есть % блокирующих ошибок', v_errors; end if;
    update submissions set status = 'submitted', submitted_by = auth.uid(), submitted_at = now()
      where id = s.id returning * into s;

  elsif p_to = 'endorsed' then
    if not (is_head or is_sci) or s.status <> 'submitted' then
      raise exception 'cannot endorse from %', s.status;
    end if;
    update submissions set status = 'endorsed', endorsed_by = auth.uid(), endorsed_at = now()
      where id = s.id returning * into s;

  elsif p_to = 'returned' then
    if not ((is_head and s.status = 'submitted') or (is_sci and s.status in ('submitted','endorsed','accepted'))) then
      raise exception 'cannot return from %', s.status;
    end if;
    update submissions set status = 'returned', snapshot = null, accepted_by = null, accepted_at = null
      where id = s.id returning * into s;
    if p_comment is not null then
      insert into review_comments(submission_id, body) values (s.id, p_comment);
    end if;

  elsif p_to = 'accepted' then
    if not is_sci or s.status not in ('submitted','endorsed') then
      raise exception 'cannot accept from %', s.status;
    end if;
    update submissions set status = 'accepted', accepted_by = auth.uid(), accepted_at = now(),
           snapshot = unit_forms_snapshot(s.unit_id, v_year)
      where id = s.id returning * into s;

  elsif p_to = 'filling' then
    if not (is_kaf or is_sci) or s.status <> 'not_started' then
      raise exception 'cannot start from %', s.status;
    end if;
    update submissions set status = 'filling' where id = s.id returning * into s;

  else
    raise exception 'unknown status %', p_to;
  end if;

  insert into audit_log(org_id, table_name, row_id, action, new_row)
    values (v_org, 'submissions', s.id::text, 'transition:' || p_to,
            jsonb_build_object('status', s.status, 'comment', p_comment));
  return s;
end $$;

-- открыть кампанию: создаёт пустые отчёты всех действующих кафедр
create or replace function open_campaign(p_org uuid, p_year int, p_deadline date)
returns campaigns language plpgsql security definer set search_path = cab, public as $$
declare c campaigns;
begin
  if not has_org_role(p_org, array['science','core_admin']) then
    raise exception 'only science department can open a campaign';
  end if;
  insert into campaigns(org_id, year, deadline) values (p_org, p_year, p_deadline) returning * into c;
  insert into submissions(campaign_id, unit_id)
    select c.id, u.id from units u
    where u.org_id = p_org and u.kind = 'department'
      and (u.valid_to is null or u.valid_to >= make_date(p_year, 1, 1));
  return c;
end $$;

-- ---------------------------------------------------------------- журнал изменений

create or replace function audit_trigger()
returns trigger language plpgsql security definer set search_path = cab, public as $$
declare
  r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  insert into audit_log(org_id, table_name, row_id, action, old_row, new_row)
  values ((r->>'org_id')::uuid, tg_table_name, coalesce(r->>'id', r->>'project_id', r->>'candidate_id', r->>'publication_id'),
          lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

create or replace function touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['people','positions','publications','projects','candidates','candidate_years',
                           'councils','defenses','implementations','ip_assets','partners',
                           'student_awards','unit_metrics','units','members']
  loop
    execute format('create trigger %1$s_audit after insert or update or delete on %1$I
                    for each row execute function audit_trigger()', t);
  end loop;
  foreach t in array array['people','publications','projects','candidates']
  loop
    execute format('create trigger %1$s_touch before update on %1$I
                    for each row execute function touch_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- представления

-- форма 11 по кафедре и году. Публикация засчитывается каждой кафедре соавторов
-- один раз; итог по вузу — в v_org_publications (без двойного счёта).
create or replace view v_form11 with (security_invoker = true) as
with pub_units as (
  select distinct p.id, p.org_id, p.year, p.kind, p.level, coalesce(a.unit_id, p.owner_unit_id) as unit_id
  from publications p
  left join publication_authors a on a.publication_id = p.id and a.unit_id is not null
),
impl as (
  select unit_id, year, sum(volume_mln) as volume_mln, sum(effect_mln) as effect_mln
  from implementations group by unit_id, year
),
ip as (
  select unit_id, extract(year from issued_at)::int as year,
         count(*) filter (where kind in ('patent','utility_model','design','breeding')) as patents,
         count(*) filter (where kind = 'certificate') as certificates
  from ip_assets group by 1, 2
),
pubs as (
  select unit_id, year,
    count(*) filter (where kind = 'monograph')                         as monographs,
    count(*) filter (where kind = 'article' and level = 'international') as intl_articles,
    count(*) filter (where kind = 'article' and level <> 'international') as rep_articles,
    count(*) filter (where kind = 'textbook')                          as textbooks,
    count(*) filter (where kind = 'study_guide')                       as study_guides,
    count(*) filter (where kind = 'theses' and level = 'international') as theses_intl,
    count(*) filter (where kind = 'theses' and level = 'republic')      as theses_rep,
    count(*) filter (where kind = 'theses' and level = 'university')    as theses_univ
  from pub_units group by unit_id, year
),
keys as (
  select unit_id, year from pubs
  union select unit_id, year from impl
  union select unit_id, year from ip
)
select k.unit_id, k.year,
  coalesce(i.volume_mln, 0) as impl_volume_mln,
  coalesce(i.effect_mln, 0) as impl_effect_mln,
  coalesce(p.monographs,0) + coalesce(p.intl_articles,0) + coalesce(p.rep_articles,0)
    + coalesce(p.textbooks,0) + coalesce(p.study_guides,0)
    + coalesce(ip.patents,0) + coalesce(ip.certificates,0)            as works_total,
  coalesce(p.monographs,0)    as monographs,
  coalesce(p.intl_articles,0) as intl_articles,
  coalesce(p.rep_articles,0)  as rep_articles,
  coalesce(p.textbooks,0)     as textbooks,
  coalesce(p.study_guides,0)  as study_guides,
  coalesce(ip.patents,0)      as patents,
  coalesce(ip.certificates,0) as certificates,
  coalesce(p.theses_intl,0) + coalesce(p.theses_rep,0) + coalesce(p.theses_univ,0) as theses_total,
  coalesce(p.theses_intl,0)   as theses_intl,
  coalesce(p.theses_rep,0)    as theses_rep,
  coalesce(p.theses_univ,0)   as theses_univ
from keys k
left join pubs p  on p.unit_id = k.unit_id and p.year = k.year
left join impl i  on i.unit_id = k.unit_id and i.year = k.year
left join ip      on ip.unit_id = k.unit_id and ip.year = k.year;

-- форма 8: докторанты кафедры на год
create or replace view v_form8 with (security_invoker = true) as
select c.unit_id, cy.year, pe.full_name, c.admission_order, c.degree, cy.course,
       pe.birth_year, c.specialty_code, s.name_uz as specialty_name,
       coalesce(sup.full_name, c.supervisor_text) as supervisor,
       c.topic, cy.readiness, c.planned_defense_year, c.id as candidate_id
from candidates c
join candidate_years cy on cy.candidate_id = c.id
join people pe on pe.id = c.person_id
left join people sup on sup.id = c.supervisor_person_id
left join ref_specialties s on s.code = c.specialty_code
where c.track in ('basic_doctoral','doctoral');

-- научный блок НАОКО (показатели 9, 11, 12, 13, 14, 15) по вузу и году.
-- Показатель 10 (цитирования по аффилиации) берётся из Scopus, в кабинете не считается.
create or replace view v_naoko_science with (security_invoker = true) as
with staff as (    -- штатные и внутренние совместители, каждый человек один раз
  select distinct org_id, year, person_id from positions
  where employment in ('main','internal_part')
),
tp as (
  select s.org_id, s.year, count(*) as tp,
         count(*) filter (where pe.degree = 'none') as td,
         sum(pe.h_index) filter (where pe.scopus_author_id is not null) as h_sum
  from staff s join people pe on pe.id = s.person_id
  group by s.org_id, s.year
),
art as (
  select org_id, year,
    count(*) filter (where top_percent = 1) as t1,
    count(*) filter (where top_percent = 10) as t2,
    count(*) filter (where top_percent is null and quartile = 'Q1') as t3,
    count(*) filter (where top_percent is null and quartile = 'Q2') as t4,
    count(*) filter (where top_percent is null and quartile = 'Q3') as t5,
    count(*) filter (where top_percent is null and quartile = 'Q4') as t6
  from publications where kind = 'article' and scopus
  group by org_id, year
),
ipr as (
  select org_id, extract(year from issued_at)::int as year,
    count(*) filter (where kind in ('patent','utility_model','design','breeding')) as patents,
    count(*) filter (where kind = 'license') as licensed,
    count(*) filter (where in_scopus) as scopus_patents
  from ip_assets group by 1, 2
),
money as (
  select p.org_id, y.year,
    sum(y.amount) filter (where p.funding_source = 'foreign')       as foreign_mln,
    sum(y.amount) filter (where p.funding_source = 'state_program') as state_mln,
    sum(y.amount) filter (where p.funding_source = 'business')      as business_mln
  from projects p join project_years y on y.project_id = p.id
  where p.currency = 'UZS'
  group by 1, 2
),
def as (
  select org_id, extract(year from defense_date)::int as year, count(*) as defended
  from defenses group by 1, 2
),
tt as (
  select org_id, year, sum(value) as students
  from unit_metrics where key in ('students_bachelor','students_master')
  group by 1, 2
)
select tp.org_id, tp.year, tp.tp, tp.td,
  a.t1, a.t2, a.t3, a.t4, a.t5, a.t6,
  round((12*coalesce(a.t1,0) + 10*coalesce(a.t2,0) + 8*coalesce(a.t3,0) + 6*coalesce(a.t4,0)
         + 4*coalesce(a.t5,0) + coalesce(a.t6,0))::numeric / nullif(tp.tp,0), 4)        as k2_1,
  round(coalesce(tp.h_sum,0)::numeric / nullif(tp.tp,0), 4)                            as k2_3,
  round((3*coalesce(i.patents,0) + coalesce(i.licensed,0))::numeric / nullif(tp.tp,0), 4) as k2_4,
  round(coalesce(i.scopus_patents,0)::numeric / nullif(tp.tp,0), 4)                    as k2_5,
  round((6*coalesce(m.foreign_mln,0) + 3*coalesce(m.state_mln,0) + coalesce(m.business_mln,0))
        / nullif(t.students,0), 4)                                                     as k2_8,
  round(coalesce(d.defended,0)::numeric / nullif(tp.td,0), 4)                          as k2_9
from tp
left join art a   on a.org_id = tp.org_id and a.year = tp.year
left join ipr i   on i.org_id = tp.org_id and i.year = tp.year
left join money m on m.org_id = tp.org_id and m.year = tp.year
left join def d   on d.org_id = tp.org_id and d.year = tp.year
left join tt t    on t.org_id = tp.org_id and t.year = tp.year;

-- форма 11 из архива по кафедре и году (только основная версия файла) — для динамики
create or replace view v_legacy_form11 with (security_invoker = true) as
select f.org_id, f.unit_id, f.year,
  max(c.value) filter (where c.col_no = 4)  as impl_volume_mln,
  max(c.value) filter (where c.col_no = 6)  as works_total,
  max(c.value) filter (where c.col_no = 7)  as monographs,
  max(c.value) filter (where c.col_no = 8)  as intl_articles,
  max(c.value) filter (where c.col_no = 9)  as rep_articles,
  max(c.value) filter (where c.col_no = 10) as textbooks,
  max(c.value) filter (where c.col_no = 11) as study_guides,
  max(c.value) filter (where c.col_no = 12) as patents,
  max(c.value) filter (where c.col_no = 14) as theses_total,
  exists (select 1 from issues i where i.source->>'file_id' = f.id::text
          and i.source->>'form' = '11' and i.severity = 'error')                    as has_errors,
  -- цифрам нельзя верить: копия другого файла, выброс, суммы в сумах вместо млн
  exists (select 1 from issues i where i.source->>'file_id' = f.id::text
          and i.rule in ('same_numbers_as_other_file','f11_outlier','f11_units_suspect'))   as suspect
from legacy_files f
join legacy_cells c on c.file_id = f.id and c.form = '11' and c.row_key = 'total'
where f.unit_id is not null and f.is_primary
group by f.org_id, f.unit_id, f.year, f.id;

-- снимок форм кафедры при принятии отчёта
create or replace function unit_forms_snapshot(p_unit uuid, p_year int)
returns jsonb language sql stable security definer set search_path = cab, public as $$
  select jsonb_build_object(
    'taken_at', now(),
    'form11', (select to_jsonb(f) from v_form11 f where f.unit_id = p_unit and f.year = p_year),
    'form8',  (select coalesce(jsonb_agg(to_jsonb(f) order by f.full_name), '[]') from v_form8 f
               where f.unit_id = p_unit and f.year = p_year),
    'implementations', (select coalesce(jsonb_agg(to_jsonb(i)), '[]') from implementations i
                        where i.unit_id = p_unit and i.year = p_year),
    'metrics', (select coalesce(jsonb_object_agg(key, value), '{}') from unit_metrics
                where unit_id = p_unit and year = p_year)
  )
$$;

-- ---------------------------------------------------------------- проверки

-- пересчитать проверки кафедры за год (часть правил; остальные — в импорте и UI)
create or replace function run_checks(p_unit uuid, p_year int)
returns int language plpgsql security definer set search_path = cab, public as $$
declare v_org uuid := unit_org(p_unit); n int;
begin
  if not can_read_unit(p_unit) then raise exception 'no access'; end if;
  delete from issues where unit_id = p_unit and year = p_year and source is null;

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'candidate_required', 'error', 'candidates', c.id,
         'Докторант ' || pe.full_name || ': не заполнены ' ||
         concat_ws(', ', case when c.admission_order is null then 'приказ' end,
                         case when c.specialty_code is null then 'шифр' end,
                         case when c.supervisor_person_id is null and c.supervisor_text is null then 'руководитель' end,
                         case when c.topic is null then 'тема' end)
  from candidates c join people pe on pe.id = c.person_id
  where c.unit_id = p_unit and c.status = 'studying'
    and (c.admission_order is null or c.specialty_code is null
         or (c.supervisor_person_id is null and c.supervisor_text is null) or c.topic is null);

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'candidate_unchanged', 'warning', 'candidates', c.id,
         'Докторант ' || pe.full_name || ': курс и готовность те же, что в ' || (p_year - 1)
  from candidates c join people pe on pe.id = c.person_id
  join candidate_years a on a.candidate_id = c.id and a.year = p_year
  join candidate_years b on b.candidate_id = c.id and b.year = p_year - 1
  where c.unit_id = p_unit and a.course is not distinct from b.course
    and a.readiness is not distinct from b.readiness;

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'act_out_of_year', 'error', 'implementations', i.id,
         'Акт внедрения «' || left(i.title, 60) || '» датирован ' || i.act_date
  from implementations i
  where i.unit_id = p_unit and i.year = p_year and i.act_date is not null
    and extract(year from i.act_date)::int <> p_year;

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'no_scopus_id', 'warning', 'people', pe.id,
         pe.full_name || ': нет Scopus Author ID'
  from positions ps join people pe on pe.id = ps.person_id
  where ps.unit_id = p_unit and ps.year = p_year and ps.employment = 'main'
    and pe.scopus_author_id is null;

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'intl_not_indexed', 'warning', 'publications', p.id,
         'Статья «' || left(p.title, 60) || '» в международном журнале без Scopus/WoS — в рейтинг не идёт'
  from publications p
  where p.owner_unit_id = p_unit and p.year = p_year and p.kind = 'article'
    and p.level = 'international' and not p.scopus and not p.wos;

  select count(*) into n from issues where unit_id = p_unit and year = p_year;
  return n;
end $$;

-- ---------------------------------------------------------------- гранты

revoke all on schema cab from public, anon;
grant usage on schema cab to authenticated;
revoke all on all tables in schema cab from anon;
grant select, insert, update, delete on all tables in schema cab to authenticated;
grant usage, select on all sequences in schema cab to authenticated;
revoke insert, update, delete on audit_log, issues, submissions, legacy_files, legacy_cells, legacy_rows from authenticated;
grant execute on function submission_transition(uuid, text, text), open_campaign(uuid, int, date),
                          run_checks(uuid, int) to authenticated;

-- ---------------------------------------------------------------- стартовые справочники

insert into ref_metric_keys(key, label, form, unit) values
  ('students_bachelor',  'Студенты бакалавриата', '1', 'чел'),
  ('students_master',    'Студенты магистратуры', '1', 'чел'),
  ('labs',               'Научные лаборатории',   '1', 'шт'),
  ('student_circles',    'Научные кружки',        '14', 'шт'),
  ('student_pubs_intl',  'Публикации студентов в международных журналах', '14', 'шт'),
  ('student_pubs_rep',   'Публикации студентов в республиканских журналах', '14', 'шт'),
  ('iti_members',        'Члены инновационной группы', '18', 'чел'),
  ('companies_studied',  'Изученные проблемы предприятий', '18', 'шт');
