-- CORE · кабинет вуза · формы 1–18 министерского шаблона «Hisobot ilova»
--
-- forms_export(unit, year) → jsonb со всеми ячейками форм 1–18 для кафедры, факультета
-- или вуза. Ячейки — по номеру колонки Excel (A = 1), как в import_archive.py.
-- Строки «итого» считаются заново по всему набору подразделений, а не суммой строк кафедр:
-- статья двух кафедр, совместитель двух кафедр и общий проект в итоге вуза — один раз.
-- Функции — security invoker: пользователь выгружает только то, что ему видно по RLS.
--
-- Что считается из реестров, а что вводится руками (unit_metrics) — см. ref_metric_keys
-- и README, раздел «Выгрузка форм».
-- Схема cab: таблицы и служебные функции кабинета живут отдельно от таблиц сайта (public).
-- Наружу (Data API) выходят только функции public.cab_* из 0003.
create schema if not exists cab;
set search_path = cab, public;

-- ---------------------------------------------------------------- дополнения схемы

alter table projects drop constraint if exists projects_kind_check;
alter table projects add constraint projects_kind_check check (kind in
  ('fundamental','applied','innovation','unique_objects','young_fundamental','young_applied',
   'contract','foreign_grant','startup','air','other'));

alter table candidates add column if not exists council_submitted_at date;  -- формы 6, 7: «кенгашга топширди»
alter table implementations add column if not exists summary text;         -- форма 12, кол. 9
alter table ip_assets add column if not exists valid_until date;            -- форма 16: срок лицензии
alter table ip_assets add column if not exists patent_ref text;             -- форма 16: проданный патент
alter table ip_assets add column if not exists summary text;                -- форма 16: краткое содержание

alter table orgs add column if not exists region text;                     -- «Вилоятлар» в формах: «Самарқанд вилояти»

-- защиты в совете за год (форма 10): «шу муассасадан / бошқа муассасадан» из реестра не вывести
create table if not exists council_years (
  council_id     uuid not null references councils(id) on delete cascade,
  year           int not null,
  defenses_total int not null default 0 check (defenses_total >= 0),
  defenses_women int not null default 0 check (defenses_women >= 0),
  own_total      int not null default 0 check (own_total >= 0),
  own_women      int not null default 0 check (own_women >= 0),
  other_total    int not null default 0 check (other_total >= 0),
  other_women    int not null default 0 check (other_women >= 0),
  primary key (council_id, year),
  check (own_total + other_total = defenses_total)
);
alter table council_years enable row level security;
create policy council_years_read on council_years for select
  using (exists (select 1 from councils c where c.id = council_id and can_read_unit(c.unit_id)));
create policy council_years_write on council_years for all
  using (exists (select 1 from councils c where c.id = council_id and can_write_unit(c.unit_id)))
  with check (exists (select 1 from councils c where c.id = council_id and can_write_unit(c.unit_id)));
grant select, insert, update, delete on council_years to authenticated;

-- где вводится показатель: у кафедры или один раз на вуз
alter table ref_metric_keys add column if not exists level text not null default 'department'
  check (level in ('department','university'));
alter table ref_metric_keys add column if not exists col_no int;

insert into ref_metric_keys(key, label, form, unit, level, col_no) values
  ('bachelor_programs',     'Направления бакалавриата',                       '1',  'шт',  'university', 9),
  ('master_specialties',    'Специальности магистратуры',                     '1',  'шт',  'university', 10),
  ('doctoral_specialties',  'Специальности докторантуры',                     '1',  'шт',  'university', 11),
  ('students_bachelor_f',   'Студенты бакалавриата, из них девушки',          '1',  'чел', 'department', 13),
  ('students_master_f',     'Студенты магистратуры, из них девушки',          '1',  'чел', 'department', 15),
  ('budget_thousand',       'Бюджет вуза за отчётный год, тыс. сум',          '3',  'тыс сум', 'university', 7),
  ('student_patents',       'Патенты студентов',                              '14', 'шт',  'department', 7),
  ('student_certificates',  'Авторские свидетельства студентов',              '14', 'шт',  'department', 8),
  ('young_specialists',     'Выпускники магистратуры, привлечённые к науке',  '14', 'чел', 'department', 19),
  ('iti_bachelor_theses',   'ИТИ по проблемам предприятий: выпускные работы', '18', 'шт',  'department', 13),
  ('iti_course_works',      'ИТИ по проблемам предприятий: курсовые',         '18', 'шт',  'department', 14),
  ('iti_master_theses',     'ИТИ по проблемам предприятий: магистерские',     '18', 'шт',  'department', 15),
  ('iti_phd_theses',        'ИТИ по проблемам предприятий: PhD',              '18', 'шт',  'department', 16),
  ('iti_dsc_theses',        'ИТИ по проблемам предприятий: DSc',              '18', 'шт',  'department', 17)
on conflict (key) do update set label = excluded.label, form = excluded.form, unit = excluded.unit,
  level = excluded.level, col_no = excluded.col_no;
update ref_metric_keys set col_no = 12 where key = 'students_bachelor';
update ref_metric_keys set col_no = 14 where key = 'students_master';
update ref_metric_keys set col_no = 26 where key = 'labs';
update ref_metric_keys set col_no = 27, form = '1' where key = 'student_circles';
update ref_metric_keys set col_no = 11 where key = 'companies_studied';
-- считаются из реестров (публикации со студентом-автором, члены ИТИ в проектах) — вручную не вводятся
delete from ref_metric_keys k where k.key in ('student_pubs_intl','student_pubs_rep','iti_members')
  and not exists (select 1 from unit_metrics m where m.key = k.key);

-- ---------------------------------------------------------------- помощники

-- узел и все подразделения под ним
create or replace function unit_subtree(p_unit uuid)
returns setof uuid language sql stable as $$
  with recursive d as (
    select id from units where id = p_unit
    union all
    select u.id from units u join d on u.parent_id = d.id
  )
  select id from d
$$;

create or replace function unit_active(p_unit uuid, p_year int)
returns boolean language sql stable as $$
  select coalesce(u.valid_to >= make_date(p_year, 1, 1), true)
     and coalesce(u.valid_from <= make_date(p_year, 12, 31), true)
  from units u where u.id = p_unit
$$;

-- ручной показатель по набору подразделений; null — не введён ни одним
create or replace function metric_sum(p_units uuid[], p_year int, p_key text)
returns numeric language sql stable as $$
  select sum(value) from unit_metrics where unit_id = any(p_units) and year = p_year and key = p_key
$$;

-- проект идёт в отчётном году: есть сумма на этот год или год внутри сроков
create or replace function project_active(p_project uuid, p_year int)
returns boolean language sql stable as $$
  select exists (select 1 from project_years y where y.project_id = p_project and y.year = p_year)
      or exists (select 1 from projects p where p.id = p_project
                 and coalesce(extract(year from p.start_date)::int <= p_year, false)
                 and coalesce(extract(year from p.end_date)::int >= p_year, true))
$$;

create or replace function pct(p_num numeric, p_den numeric)
returns numeric language sql immutable as $$
  select case when coalesce(p_den, 0) = 0 then null else round(100 * p_num / p_den, 1) end
$$;

-- названия типов проектов, как в строках шаблона (формы 3, 5, 15)
create or replace function project_kind_label(p_kind text, p_form text default '3')
returns text language sql immutable as $$
  select case p_kind
    when 'fundamental'       then 'Фундаментал'
    when 'applied'           then 'Амалий'
    when 'innovation'        then case when p_form = '3' then 'Инновация' else 'Инновацион' end
    when 'unique_objects'    then 'Ноёб объектлар'
    when 'young_fundamental' then case when p_form = '3' then 'Ёш олимларнинг фундаментал' else 'Ёш олимлар фундаментал' end
    when 'young_applied'     then case when p_form = '3' then 'Ёш олимларнинг амалий' else 'Ёш олимлар амалий' end
    when 'startup'           then case when p_form = '3' then 'Стартап лойихалар' else 'Стартап' end
    when 'contract'          then case when p_form = '3' then 'Хужалик шартномаси' else 'Хўжалик шартномалари' end
    when 'foreign_grant'     then 'Халқаро лойиҳа'
    else p_kind end
$$;

-- ---------------------------------------------------------------- формы-строки (одна строка на набор)

-- 1: общие сведения
create or replace function form1_cells(p_units uuid[], p_year int)
returns jsonb language sql stable as $$
  with staff as (
    select person_id, bool_or(employment = 'main') as main
    from positions where unit_id = any(p_units) and year = p_year group by person_id
  ),
  cand as (
    select c.track, c.degree, pe.sex
    from candidates c
    join candidate_years cy on cy.candidate_id = c.id and cy.year = p_year
    join people pe on pe.id = c.person_id
    where c.unit_id = any(p_units)
  ),
  u as (select kind from units where id = any(p_units) and unit_active(id, p_year))
  select jsonb_build_object(
    '4',  (select count(*) from staff),
    '5',  (select count(*) from staff where main),
    '6',  (select count(*) from staff where not main),
    '7',  (select count(*) from u where kind in ('faculty','institute')),
    '8',  (select count(*) from u where kind = 'department'),
    '9',  metric_sum(p_units, p_year, 'bachelor_programs'),
    '10', metric_sum(p_units, p_year, 'master_specialties'),
    '11', metric_sum(p_units, p_year, 'doctoral_specialties'),
    '12', metric_sum(p_units, p_year, 'students_bachelor'),
    '13', metric_sum(p_units, p_year, 'students_bachelor_f'),
    '14', metric_sum(p_units, p_year, 'students_master'),
    '15', metric_sum(p_units, p_year, 'students_master_f'),
    '16', (select count(*) from cand where track = 'doctoral'),
    '17', (select count(*) from cand where track = 'doctoral' and sex = 'f'),
    '18', (select count(*) from cand where track = 'basic_doctoral'),
    '19', (select count(*) from cand where track = 'basic_doctoral' and sex = 'f'),
    '20', (select count(*) from cand where track = 'independent' and degree = 'phd'),
    '21', (select count(*) from cand where track = 'independent' and degree = 'phd' and sex = 'f'),
    '22', (select count(*) from cand where track = 'independent' and degree = 'dsc'),
    '23', (select count(*) from cand where track = 'independent' and degree = 'dsc' and sex = 'f'),
    '24', (select count(*) from cand where track = 'intern'),
    '25', (select count(*) from cand where track = 'intern' and sex = 'f'),
    '26', metric_sum(p_units, p_year, 'labs'),
    '27', metric_sum(p_units, p_year, 'student_circles'))
$$;

-- 2: научный потенциал штатных ППС (степень × возраст × пол)
create or replace function form2_cells(p_units uuid[], p_year int)
returns jsonb language sql stable as $$
  with st as (
    select distinct pe.id, pe.sex, pe.degree, p_year - pe.birth_year as age
    from positions p join people pe on pe.id = p.person_id
    where p.unit_id = any(p_units) and p.year = p_year and p.employment = 'main'
  ),
  deg(degree, c_tot, c_m, c_f, c_avg) as (values
    ('dsc', 8, 9, 10, 45), ('candidate', 19, 20, 21, 46), ('phd', 32, 33, 34, 47)),
  band(degree, c_tot, c_f, lo, hi) as (values
    ('dsc', 11, 12, 0, 40), ('dsc', 13, 14, 40, 50), ('dsc', 15, 16, 50, 60), ('dsc', 17, 18, 60, 200),
    ('candidate', 22, 23, 0, 30), ('candidate', 24, 25, 30, 40), ('candidate', 26, 27, 40, 50),
    ('candidate', 28, 29, 50, 60), ('candidate', 30, 31, 60, 200),
    ('phd', 35, 36, 0, 30), ('phd', 37, 38, 30, 40), ('phd', 39, 40, 40, 50),
    ('phd', 41, 42, 50, 60), ('phd', 43, 44, 60, 200)),
  cells(k, v) as (
    select '6', to_jsonb(count(*)) from st
    union all select '7', to_jsonb(count(*) filter (where sex = 'f')) from st
    union all select d.c_tot::text, to_jsonb(count(st.id)) from deg d left join st on st.degree = d.degree group by d.c_tot
    union all select d.c_m::text, to_jsonb(count(st.id) filter (where st.sex = 'm')) from deg d left join st on st.degree = d.degree group by d.c_m
    union all select d.c_f::text, to_jsonb(count(st.id) filter (where st.sex = 'f')) from deg d left join st on st.degree = d.degree group by d.c_f
    union all select d.c_avg::text, to_jsonb(round(avg(st.age), 1)) from deg d left join st on st.degree = d.degree group by d.c_avg
    union all select b.c_tot::text, to_jsonb(count(st.id)) from band b
      left join st on st.degree = b.degree and st.age >= b.lo and st.age < b.hi group by b.c_tot
    union all select b.c_f::text, to_jsonb(count(st.id) filter (where st.sex = 'f')) from band b
      left join st on st.degree = b.degree and st.age >= b.lo and st.age < b.hi group by b.c_f
    union all select '48', to_jsonb(pct(count(*) filter (where degree <> 'none'), count(*))) from st
  )
  select jsonb_object_agg(k, v) from cells
$$;

-- 11: результаты НИР. Публикация — один раз на набор, даже если соавторы с разных кафедр
create or replace function form11_cells(p_units uuid[], p_year int)
returns jsonb language sql stable as $$
  with pubs as (
    select distinct p.id, p.kind, p.level
    from publications p
    left join publication_authors a on a.publication_id = p.id
    where p.year = p_year and (a.unit_id = any(p_units) or p.owner_unit_id = any(p_units))
  ),
  ip as (
    select distinct i.id, i.kind from ip_assets i
    where i.unit_id = any(p_units) and extract(year from i.issued_at) = p_year
  ),
  impl as (select coalesce(sum(volume_mln), 0) v, coalesce(sum(effect_mln), 0) e
           from implementations where unit_id = any(p_units) and year = p_year),
  n as (select
    count(*) filter (where kind = 'monograph') mono,
    count(*) filter (where kind = 'article' and level = 'international') intl,
    count(*) filter (where kind = 'article' and coalesce(level, 'republic') <> 'international') rep,
    count(*) filter (where kind = 'textbook') tb,
    count(*) filter (where kind = 'study_guide') sg,
    count(*) filter (where kind = 'theses' and level = 'international') ti,
    count(*) filter (where kind = 'theses' and coalesce(level, 'republic') = 'republic') tr,
    count(*) filter (where kind = 'theses' and level = 'university') tu
    from pubs),
  m as (select count(*) filter (where kind in ('patent','utility_model','design','breeding')) pat,
               count(*) filter (where kind = 'certificate') cert from ip)
  select jsonb_build_object(
    '4', impl.v, '5', impl.e,
    '6', n.mono + n.intl + n.rep + n.tb + n.sg + m.pat + m.cert,
    '7', n.mono, '8', n.intl, '9', n.rep, '10', n.tb, '11', n.sg, '12', m.pat, '13', m.cert,
    '14', n.ti + n.tr + n.tu, '15', n.ti, '16', n.tr, '17', n.tu)
  from impl, n, m
$$;

-- 14: студенческая наука. Публикация студента — есть автор-студент с кафедры набора
create or replace function form14_cells(p_units uuid[], p_year int)
returns jsonb language sql stable as $$
  with pubs as (
    select distinct p.id, p.kind, p.level
    from publications p join publication_authors a on a.publication_id = p.id
    where p.year = p_year and a.is_student
      and coalesce(a.unit_id, p.owner_unit_id) = any(p_units)
  ),
  aw as (select * from student_awards where unit_id = any(p_units) and year = p_year),
  n as (select
    count(*) filter (where kind = 'article' and level = 'international') intl,
    count(*) filter (where kind = 'article' and coalesce(level, 'republic') <> 'international') rep,
    count(*) filter (where kind = 'theses' and level = 'international') ti,
    count(*) filter (where kind = 'theses' and coalesce(level, 'republic') = 'republic') tr,
    count(*) filter (where kind = 'theses' and level = 'university') tu
    from pubs),
  m as (select metric_sum(p_units, p_year, 'student_patents') pat,
               metric_sum(p_units, p_year, 'student_certificates') cert)
  select jsonb_build_object(
    '4',  n.intl + n.rep + coalesce(m.pat, 0) + coalesce(m.cert, 0),
    '5',  n.intl, '6', n.rep, '7', m.pat, '8', m.cert,
    '9',  n.ti, '10', n.tr, '11', n.tu,
    '12', (select count(*) from aw),
    '13', (select count(*) from aw where result = 'winner'),
    '14', (select count(*) from aw where kind = 'named_scholarship'),
    '15', (select count(*) from aw where kind = 'olympiad' and result = 'winner'),
    '16', (select count(*) from aw where kind in ('contest','exhibition') and result = 'winner'
                                         and coalesce(level, 'republic') <> 'international'),
    '17', (select count(*) from aw where kind in ('contest','exhibition') and result = 'winner'
                                         and level = 'international'),
    '18', (select count(*) from aw where kind = 'grant' and result = 'winner' and level = 'international'),
    '19', metric_sum(p_units, p_year, 'young_specialists'))
  from n, m
$$;

-- 18: инновационная кооперация вуза и производства
create or replace function form18_cells(p_units uuid[], p_year int)
returns jsonb language sql stable as $$
  with pr as (select id, kind from projects where unit_id = any(p_units) and project_active(id, p_year)),
  iti as (
    select distinct coalesce(m.person_id::text, m.name_text) as who,
           case m.category when 'independent' then 'doctoral' when 'bachelor' then 'gifted_student'
                else m.category end as cat
    from project_members m join pr on pr.id = m.project_id where m.is_iti
  ),
  partners_n as (select count(*) n from partners
                 where unit_id = any(p_units) and agreement is not null
                   and coalesce(start_year <= p_year, true) and coalesce(end_year >= p_year, true)),
  t as (select metric_sum(p_units, p_year, 'iti_bachelor_theses') bmi,
               metric_sum(p_units, p_year, 'iti_course_works') kurs,
               metric_sum(p_units, p_year, 'iti_master_theses') mag,
               metric_sum(p_units, p_year, 'iti_phd_theses') phd,
               metric_sum(p_units, p_year, 'iti_dsc_theses') dsc,
               (select count(*) from pr where kind = 'contract') hs)
  select jsonb_build_object(
    '4',  (select count(*) from iti),
    '5',  (select count(*) from iti where cat = 'staff'),
    '6',  (select count(*) from iti where cat = 'doctoral'),
    '7',  (select count(*) from iti where cat = 'master'),
    '8',  (select count(*) from iti where cat = 'gifted_student'),
    '9',  (select count(*) from iti where cat = 'company'),
    '10', (select n from partners_n),
    '11', metric_sum(p_units, p_year, 'companies_studied'),
    '12', coalesce(t.bmi,0) + coalesce(t.kurs,0) + coalesce(t.mag,0) + coalesce(t.phd,0) + coalesce(t.dsc,0) + t.hs,
    '13', t.bmi, '14', t.kurs, '15', t.mag, '16', t.phd, '17', t.dsc, '18', t.hs)
  from t
$$;

-- ---------------------------------------------------------------- формы с группировкой

-- 3: НИР по видам программ (+ ЖАМИ). 3a — хоздоговоры
create or replace function form3_rows(p_units uuid[], p_year int)
returns table(ord int, row_key text, cells jsonb) language sql stable as $$
  with t(ord, kind) as (values (1,'fundamental'),(2,'applied'),(3,'innovation'),(4,'unique_objects'),
                               (5,'young_fundamental'),(6,'young_applied'),(7,'startup'),(8,'contract')),
  pr as (select p.id, p.kind, p.total_amount, coalesce(y.amount, 0) as yr
         from projects p left join project_years y on y.project_id = p.id and y.year = p_year
         where p.unit_id = any(p_units) and p.currency = 'UZS' and project_active(p.id, p_year)),
  b as (select metric_sum(p_units, p_year, 'budget_thousand') as budget),
  g as (select t.ord, t.kind, count(pr.id) n, coalesce(sum(pr.total_amount), 0) tot, coalesce(sum(pr.yr), 0) yr
        from t left join pr on pr.kind = t.kind group by t.ord, t.kind
        union all
        select 99, 'total', count(*), coalesce(sum(total_amount), 0), coalesce(sum(yr), 0)
        from pr where kind in (select kind from t))
  select g.ord, g.kind, jsonb_build_object(
    '3', case when g.kind = 'total' then 'ЖАМИ' else project_kind_label(g.kind, '3') end,
    '4', g.n, '5', g.tot, '6', g.yr, '7', b.budget, '8', pct(g.yr * 1000, b.budget))
  from g, b
$$;

create or replace function form3a_cells(p_units uuid[], p_year int)
returns jsonb language sql stable as $$
  select jsonb_build_object('5', cells->>'3', '6', cells->'4', '7', cells->'5', '8', cells->'6',
                            '9', cells->'7', '10', cells->'8')
  from form3_rows(p_units, p_year) where row_key = 'contract'
$$;

-- 5: участники проектов по видам (+ ЖАМИ)
create or replace function form5_rows(p_units uuid[], p_year int)
returns table(ord int, row_key text, cells jsonb) language sql stable as $$
  with t(ord, kind) as (values (1,'fundamental'),(2,'applied'),(3,'innovation'),(4,'young_fundamental'),
                               (5,'young_applied'),(6,'unique_objects'),(7,'contract'),(8,'foreign_grant')),
  mem as (
    select distinct p.kind, coalesce(m.person_id::text, m.name_text) who, m.is_iti,
           case m.category when 'gifted_student' then 'bachelor' else m.category end cat
    from projects p join project_members m on m.project_id = p.id
    where p.unit_id = any(p_units) and project_active(p.id, p_year)
  ),
  cats(cat, c_tot, c_iti) as (values ('staff',4,5),('doctoral',6,7),('independent',8,9),('master',10,11),('bachelor',12,13)),
  grp as (select ord, kind from t union all select 99, 'total'),
  cnt as (
    select g.ord, g.kind, c.c_tot, c.c_iti,
           count(distinct mem.who) n, count(distinct mem.who) filter (where mem.is_iti) n_iti
    from grp g cross join cats c
    left join mem on mem.cat = c.cat and (mem.kind = g.kind or (g.kind = 'total' and mem.kind in (select kind from t)))
    group by g.ord, g.kind, c.c_tot, c.c_iti
  )
  select ord, kind,
    jsonb_build_object('3', case when kind = 'total' then 'ЖАМИ' else project_kind_label(kind, '5') end)
    || jsonb_object_agg(c_tot::text, n) || jsonb_object_agg(c_iti::text, n_iti)
  from cnt group by ord, kind
$$;

-- 6: докторанты (DSc — 'doctoral') и базовые докторанты (PhD — 'basic_doctoral') по шифрам
-- Самарадорлик = (защитились + сдали в совет) / обучающиеся на III курсе × 100 — трактовка
-- CORE; кафедры в архиве считают по-разному, уточнить у министерства.
create or replace function form6_rows(p_units uuid[], p_year int)
returns table(ord int, row_key text, cells jsonb) language sql stable as $$
  with c as (
    select c.id, c.track, coalesce(c.specialty_code, '') code, least(cy.course, 3) course, pe.sex,
           c.supervisor_person_id, c.council_submitted_at
    from candidates c join candidate_years cy on cy.candidate_id = c.id and cy.year = p_year
    join people pe on pe.id = c.person_id
    where c.unit_id = any(p_units) and c.track in ('doctoral','basic_doctoral')
  ),
  d as (
    select coalesce(df.specialty_code, cc.specialty_code, '') code, cc.track, pe.sex
    from defenses df join people pe on pe.id = df.person_id
    join candidates cc on cc.id = df.candidate_id
    where df.unit_id = any(p_units) and extract(year from df.defense_date) = p_year
      and cc.track in ('doctoral','basic_doctoral')
  ),
  s as (select code, track, sex from c where extract(year from council_submitted_at) = p_year),
  sup as (select distinct c.code, p.id, p.sex from c join people p on p.id = c.supervisor_person_id where p.degree = 'dsc'),
  codes as (select code from c union select code from d),
  grp as (select code from codes union all select null where exists (select 1 from codes)),
  tr(track, base, c_def, c_sub, c_eff) as (values ('doctoral', 7, 23, 25, 27), ('basic_doctoral', 15, 28, 30, 32)),
  cells(code, k, v) as (
    select g.code, '3', to_jsonb(coalesce(g.code, 'ЖАМИ')) from grp g
    union all select g.code, '4', to_jsonb(coalesce((select name_uz from ref_specialties where code = g.code), '')) from grp g where g.code is not null
    union all select g.code, '5', to_jsonb((select count(distinct id) from sup where g.code is null or sup.code = g.code)) from grp g
    union all select g.code, '6', to_jsonb((select count(distinct id) from sup where (g.code is null or sup.code = g.code) and sex = 'f')) from grp g
    union all
    select g.code, (tr.base + 2 * (k.course - 1) + w.f)::text,
           to_jsonb((select count(*) from c where (g.code is null or c.code = g.code) and c.track = tr.track
                     and (k.course = 4 or c.course = k.course) and (w.f = 0 or c.sex = 'f')))
    from grp g cross join tr cross join (values (1),(2),(3),(4)) k(course) cross join (values (0),(1)) w(f)
    union all
    select g.code, (tr.c_def + w.f)::text,
           to_jsonb((select count(*) from d where (g.code is null or d.code = g.code) and d.track = tr.track and (w.f = 0 or d.sex = 'f')))
    from grp g cross join tr cross join (values (0),(1)) w(f)
    union all
    select g.code, (tr.c_sub + w.f)::text,
           to_jsonb((select count(*) from s where (g.code is null or s.code = g.code) and s.track = tr.track and (w.f = 0 or s.sex = 'f')))
    from grp g cross join tr cross join (values (0),(1)) w(f)
    union all
    select g.code, tr.c_eff::text,
           to_jsonb(pct((select count(*) from d where (g.code is null or d.code = g.code) and d.track = tr.track)
                      + (select count(*) from s where (g.code is null or s.code = g.code) and s.track = tr.track),
                        (select count(*) from c where (g.code is null or c.code = g.code) and c.track = tr.track and c.course = 3)))
    from grp g cross join tr
  )
  select case when code is null then 99 else 1 end, coalesce(code, 'total'), jsonb_object_agg(k, v)
  from cells group by code
$$;

-- 7: самостоятельные соискатели по шифрам
create or replace function form7_rows(p_units uuid[], p_year int)
returns table(ord int, row_key text, cells jsonb) language sql stable as $$
  with c as (
    select c.id, coalesce(c.specialty_code, '') code, least(cy.course, 3) course, pe.sex,
           c.supervisor_person_id, c.council_submitted_at
    from candidates c join candidate_years cy on cy.candidate_id = c.id and cy.year = p_year
    join people pe on pe.id = c.person_id
    where c.unit_id = any(p_units) and c.track = 'independent'
  ),
  d as (
    select coalesce(df.specialty_code, cc.specialty_code, '') code, pe.sex
    from defenses df join people pe on pe.id = df.person_id
    join candidates cc on cc.id = df.candidate_id
    where df.unit_id = any(p_units) and extract(year from df.defense_date) = p_year and cc.track = 'independent'
  ),
  s as (select code, sex from c where extract(year from council_submitted_at) = p_year),
  sup as (select distinct c.code, p.id, p.sex from c join people p on p.id = c.supervisor_person_id where p.degree = 'dsc'),
  codes as (select code from c union select code from d),
  grp as (select code from codes union all select null where exists (select 1 from codes)),
  cells(code, k, v) as (
    select g.code, '3', to_jsonb(coalesce(g.code, 'ЖАМИ')) from grp g
    union all select g.code, '4', to_jsonb(coalesce((select name_uz from ref_specialties where code = g.code), '')) from grp g where g.code is not null
    union all select g.code, '5', to_jsonb((select count(distinct id) from sup where g.code is null or sup.code = g.code)) from grp g
    union all select g.code, '6', to_jsonb((select count(distinct id) from sup where (g.code is null or sup.code = g.code) and sex = 'f')) from grp g
    union all
    select g.code, (7 + 2 * (k.course - 1) + w.f)::text,
           to_jsonb((select count(*) from c where (g.code is null or c.code = g.code)
                     and (k.course = 4 or c.course = k.course) and (w.f = 0 or c.sex = 'f')))
    from grp g cross join (values (1),(2),(3),(4)) k(course) cross join (values (0),(1)) w(f)
    union all
    select g.code, (15 + w.f)::text, to_jsonb((select count(*) from d where (g.code is null or d.code = g.code) and (w.f = 0 or d.sex = 'f')))
    from grp g cross join (values (0),(1)) w(f)
    union all
    select g.code, (17 + w.f)::text, to_jsonb((select count(*) from s where (g.code is null or s.code = g.code) and (w.f = 0 or s.sex = 'f')))
    from grp g cross join (values (0),(1)) w(f)
    union all
    select g.code, '19', to_jsonb(pct((select count(*) from d where g.code is null or d.code = g.code)
                                    + (select count(*) from s where g.code is null or s.code = g.code),
                                      (select count(*) from c where (g.code is null or c.code = g.code) and c.course = 3)))
    from grp g
  )
  select case when code is null then 99 else 1 end, coalesce(code, 'total'), jsonb_object_agg(k, v)
  from cells group by code
$$;

-- 13: защиты по шифрам: DSc докторантов, PhD базовых докторантов, DSc и PhD соискателей
create or replace function form13_rows(p_units uuid[], p_year int)
returns table(ord int, row_key text, cells jsonb) language sql stable as $$
  with d as (
    select coalesce(df.specialty_code, cc.specialty_code, '') code, df.degree, pe.sex,
           case when df.degree = 'dsc' and cc.track = 'doctoral' then 8
                when df.degree = 'phd' and cc.track = 'basic_doctoral' then 10
                when df.degree = 'dsc' then 12 else 14 end as col
    from defenses df join people pe on pe.id = df.person_id
    left join candidates cc on cc.id = df.candidate_id
    where df.unit_id = any(p_units) and extract(year from df.defense_date) = p_year
  ),
  grp as (select distinct code from d union all select null where exists (select 1 from d)),
  cells(code, k, v) as (
    select g.code, '4', to_jsonb(coalesce(g.code, 'ЖАМИ')) from grp g
    union all select g.code, '5', to_jsonb(coalesce((select name_uz from ref_specialties where code = g.code), '')) from grp g where g.code is not null
    union all select g.code, (6 + w.f)::text, to_jsonb((select count(*) from d where (g.code is null or d.code = g.code) and (w.f = 0 or d.sex = 'f')))
    from grp g cross join (values (0),(1)) w(f)
    union all
    select g.code, (k.col + w.f)::text,
           to_jsonb((select count(*) from d where (g.code is null or d.code = g.code) and d.col = k.col and (w.f = 0 or d.sex = 'f')))
    from grp g cross join (values (8),(10),(12),(14)) k(col) cross join (values (0),(1)) w(f)
  )
  select case when code is null then 99 else 1 end, coalesce(code, 'total'), jsonb_object_agg(k, v)
  from cells group by code
$$;

-- ---------------------------------------------------------------- формы-списки

create or replace function forms_lists(p_units uuid[], p_year int)
returns table(form text, unit_id uuid, sort text, cells jsonb) language sql stable as $$
  -- 4: зарубежные гранты
  select '4', p.unit_id, p.title, jsonb_build_object(
    '4', p.funder, '5', p.number, '6', p.title,
    '7', coalesce(l.full_name, p.leader_text),
    '8', concat_ws('–', extract(year from p.start_date)::int, extract(year from p.end_date)::int),
    '9',  (select count(*) from project_members m where m.project_id = p.id),
    '10', (select count(*) from project_members m join people x on x.id = m.person_id where m.project_id = p.id and x.sex = 'm'),
    '11', (select count(*) from project_members m join people x on x.id = m.person_id where m.project_id = p.id and x.sex = 'f'),
    '12', (select count(*) from project_members m where m.project_id = p.id and m.category = 'staff'),
    '13', (select count(*) from project_members m join people x on x.id = m.person_id where m.project_id = p.id and m.category = 'staff' and x.sex = 'f'),
    '14', (select count(*) from project_members m where m.project_id = p.id and m.category = 'doctoral'),
    '15', (select count(*) from project_members m join people x on x.id = m.person_id where m.project_id = p.id and m.category = 'doctoral' and x.sex = 'f'),
    '16', (select count(*) from project_members m where m.project_id = p.id and m.category = 'independent'),
    '17', (select count(*) from project_members m join people x on x.id = m.person_id where m.project_id = p.id and m.category = 'independent' and x.sex = 'f'),
    '18', (select count(*) from project_members m where m.project_id = p.id and m.category in ('gifted_student','bachelor','master')),
    '19', (select count(*) from project_members m join people x on x.id = m.person_id where m.project_id = p.id and m.category in ('gifted_student','bachelor','master') and x.sex = 'f'),
    '20', concat_ws(' ', p.total_amount, p.currency),
    '21', concat_ws(' ', (select amount from project_years y where y.project_id = p.id and y.year = p_year), p.currency),
    '22', p.result_text)
  from projects p left join people l on l.id = p.leader_person_id
  where p.unit_id = any(p_units) and p.kind = 'foreign_grant' and project_active(p.id, p_year)

  -- 8: докторанты; 9: соискатели
  union all
  select case when c.track = 'independent' then '9' else '8' end, c.unit_id, pe.full_name,
    case when c.track = 'independent' then jsonb_build_object(
      '4', pe.full_name, '5', c.admission_order, '6', upper(c.degree) , '7', cy.course, '8', pe.birth_year,
      '9', c.specialty_code, '10', s.name_uz, '11', coalesce(sup.full_name, c.supervisor_text),
      '12', concat_ws(' ', c.topic, '(' || to_char(c.topic_approved_at, 'DD.MM.YYYY') || ')'),
      '13', cy.readiness, '14', c.planned_defense_year)
    else jsonb_build_object(
      '5', pe.full_name, '6', c.admission_order, '7', case c.degree when 'dsc' then 'DSc' else 'PhD' end,
      '8', cy.course, '9', pe.birth_year, '10', c.specialty_code, '11', s.name_uz,
      '12', coalesce(sup.full_name, c.supervisor_text),
      '13', concat_ws(' ', c.topic, '(' || to_char(c.topic_approved_at, 'DD.MM.YYYY') || ')'),
      '14', cy.readiness, '15', c.planned_defense_year) end
  from candidates c
  join candidate_years cy on cy.candidate_id = c.id and cy.year = p_year
  join people pe on pe.id = c.person_id
  left join people sup on sup.id = c.supervisor_person_id
  left join ref_specialties s on s.code = c.specialty_code
  where c.unit_id = any(p_units) and c.track in ('doctoral','basic_doctoral','independent')

  -- 10: научные советы
  union all
  select '10', k.unit_id, k.code, jsonb_build_object(
    '3', k.code, '4', concat_ws(', ', to_char(k.opened_at, 'DD.MM.YYYY'), k.vak_order), '5', k.specialties,
    '6', coalesce(ch.full_name, k.chair_text),
    '7', coalesce(y.defenses_total, 0), '8', coalesce(y.defenses_women, 0),
    '9', coalesce(y.own_total, 0), '10', coalesce(y.own_women, 0),
    '11', coalesce(y.other_total, 0), '12', coalesce(y.other_women, 0))
  from councils k left join people ch on ch.id = k.chair_person_id
  left join council_years y on y.council_id = k.id and y.year = p_year
  where k.unit_id = any(p_units)

  -- 12: акты внедрения
  union all
  select '12', i.unit_id, coalesce(to_char(i.act_date, 'YYYY-MM-DD'), '') || i.title, jsonb_build_object(
    '4', i.title, '5', i.organization,
    '6', concat_ws(', ', i.act_number, to_char(i.act_date, 'DD.MM.YYYY')),
    '7', i.volume_mln, '8', i.effect_mln, '9', i.summary)
  from implementations i where i.unit_id = any(p_units) and i.year = p_year

  -- «Вақтида»: защитились в срок (не позже 3 лет после приёма)
  union all
  select 'vaqtida', df.unit_id, pe.full_name,
    case when cc.track = 'independent' then jsonb_build_object(
      case df.degree when 'dsc' then '8' else '7' end, pe.full_name, '9', df.specialty_code, '10', s.name_uz)
    else jsonb_build_object(
      case df.degree when 'dsc' then '4' else '3' end, pe.full_name, '5', df.specialty_code, '6', s.name_uz) end
  from defenses df join people pe on pe.id = df.person_id
  join candidates cc on cc.id = df.candidate_id
  left join ref_specialties s on s.code = coalesce(df.specialty_code, cc.specialty_code)
  where df.unit_id = any(p_units) and extract(year from df.defense_date) = p_year
    and cc.admission_date is not null
    and extract(year from df.defense_date) - extract(year from cc.admission_date) <= 3

  -- 15: проекты и хоздоговоры (кроме зарубежных грантов — они в форме 4)
  union all
  select '15', p.unit_id, p.kind || p.title, jsonb_build_object(
    '4', project_kind_label(p.kind, '15'), '5', p.number, '6', p.title,
    '7', case when p.currency = 'UZS' then p.total_amount * 1000000 end,   -- в форме — сумы, в базе — млн
    '8', p.result_text)
  from projects p
  where p.unit_id = any(p_units) and p.kind <> 'foreign_grant' and project_active(p.id, p_year)

  -- 16: лицензионные договоры
  union all
  select '16', i.unit_id, i.title, jsonb_build_object(
    '2', concat_ws(', ', i.title, i.number), '3', i.licensee,
    '4', concat_ws(' – ', to_char(i.issued_at, 'DD.MM.YYYY'), to_char(i.valid_until, 'DD.MM.YYYY')),
    '5', i.amount_mln, '6', i.patent_ref, '7', i.summary)
  from ip_assets i
  where i.unit_id = any(p_units) and i.kind = 'license'
    and coalesce(extract(year from i.issued_at) <= p_year, true)
    and coalesce(extract(year from i.valid_until) >= p_year, extract(year from i.issued_at) = p_year, true)

  -- 17: предприятия-партнёры
  union all
  select '17', pa.unit_id, pa.company, jsonb_build_object(
    '3', pa.company,
    '4', concat_ws(', ', pa.agreement, nullif(concat_ws('–', pa.start_year, pa.end_year), '')),
    '5', pa.forms, '6', coalesce(pa.obstacles, 'мавжуд эмас'))
  from partners pa
  where pa.unit_id = any(p_units)
    and coalesce(pa.start_year <= p_year, true) and coalesce(pa.end_year >= p_year, true)
$$;

-- ---------------------------------------------------------------- сборка

-- Все формы для узла: кафедра → её строки; факультет / вуз → строки каждой кафедры и итог.
create or replace function forms_export(p_unit uuid, p_year int)
returns jsonb language plpgsql stable as $$
declare
  v_unit   units;
  v_org    orgs;
  v_all    uuid[];          -- узел и всё под ним (ручные показатели вуза и факультетов тоже)
  v_deps   uuid[];          -- действующие кафедры
  d        record;
  v_forms  jsonb := '{}';
  v_rows   jsonb;
  f        text;
begin
  select * into v_unit from units where id = p_unit;
  if v_unit.id is null then raise exception 'нет подразделения % (или нет доступа)', p_unit; end if;
  select * into v_org from orgs where id = v_unit.org_id;
  select array_agg(id) into v_all from unit_subtree(p_unit) id;
  select array_agg(u.id order by u.name_uz) into v_deps
  from units u where u.id = any(v_all) and u.kind = 'department' and unit_active(u.id, p_year);
  v_deps := coalesce(v_deps, '{}');

  -- одна строка на набор
  foreach f in array array['1','2','3a','11','14','18'] loop
    v_rows := '[]';
    if v_unit.kind <> 'department' then
      for d in select u.id, u.name_uz from units u where u.id = any(v_deps) order by u.name_uz loop
        v_rows := v_rows || jsonb_build_array(jsonb_build_object('kind', 'unit', 'unit_id', d.id, 'unit_name', d.name_uz,
          'cells', case f when '1' then form1_cells(array[d.id], p_year) when '2' then form2_cells(array[d.id], p_year)
                          when '3a' then form3a_cells(array[d.id], p_year) when '11' then form11_cells(array[d.id], p_year)
                          when '14' then form14_cells(array[d.id], p_year) else form18_cells(array[d.id], p_year) end));
      end loop;
    end if;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object('kind', 'total', 'unit_id', p_unit, 'unit_name', v_unit.name_uz,
      'cells', case f when '1' then form1_cells(v_all, p_year) when '2' then form2_cells(v_all, p_year)
                      when '3a' then form3a_cells(v_all, p_year) when '11' then form11_cells(v_all, p_year)
                      when '14' then form14_cells(v_all, p_year) else form18_cells(v_all, p_year) end));
    v_forms := v_forms || jsonb_build_object(f, v_rows);
  end loop;

  -- группы строк (по видам проектов, по шифрам)
  foreach f in array array['3','5','6','7','13'] loop
    v_rows := '[]';
    if v_unit.kind <> 'department' then
      for d in select u.id, u.name_uz from units u where u.id = any(v_deps) order by u.name_uz loop
        v_rows := v_rows || coalesce((select jsonb_agg(jsonb_build_object('kind', 'unit', 'unit_id', d.id, 'unit_name', d.name_uz,
                                         'key', r.row_key, 'cells', r.cells) order by r.ord, r.row_key)
          from (select * from form3_rows(array[d.id], p_year) where f = '3'
                union all select * from form5_rows(array[d.id], p_year) where f = '5'
                union all select * from form6_rows(array[d.id], p_year) where f = '6'
                union all select * from form7_rows(array[d.id], p_year) where f = '7'
                union all select * from form13_rows(array[d.id], p_year) where f = '13') r), '[]');
      end loop;
    end if;
    v_rows := v_rows || coalesce((select jsonb_agg(jsonb_build_object('kind', 'total', 'unit_id', p_unit, 'unit_name', v_unit.name_uz,
                                     'key', r.row_key, 'cells', r.cells) order by r.ord, r.row_key)
      from (select * from form3_rows(v_all, p_year) where f = '3'
            union all select * from form5_rows(v_all, p_year) where f = '5'
            union all select * from form6_rows(v_all, p_year) where f = '6'
            union all select * from form7_rows(v_all, p_year) where f = '7'
            union all select * from form13_rows(v_all, p_year) where f = '13') r), '[]');
    v_forms := v_forms || jsonb_build_object(f, v_rows);
  end loop;

  -- списки
  for f in select unnest(array['4','8','9','10','12','vaqtida','15','16','17']) loop
    v_forms := v_forms || jsonb_build_object(f, coalesce((
      select jsonb_agg(jsonb_build_object('kind', 'item', 'unit_id', l.unit_id, 'unit_name', u.name_uz, 'cells', l.cells)
                       order by u.name_uz, l.sort)
      from forms_lists(v_all, p_year) l join units u on u.id = l.unit_id where l.form = f), '[]'));
  end loop;

  return jsonb_build_object(
    'year', p_year,
    'unit', jsonb_build_object('id', v_unit.id, 'name', v_unit.name_uz, 'kind', v_unit.kind),
    'org',  jsonb_build_object('id', v_org.id, 'name', v_org.name, 'region', v_org.region,
                               'university', (select u.name_uz from units u
                                              where u.id in (select unit_ancestors(p_unit)) and u.parent_id is null)),
    'generated_at', now(),
    'forms', v_forms,
    -- ручные показатели, которые никто не ввёл: выгрузка их оставит пустыми
    'missing', coalesce((
      select jsonb_agg(jsonb_build_object('unit_name', u.name_uz, 'form', k.form, 'col', k.col_no,
                                          'key', k.key, 'label', k.label) order by k.form, k.col_no, u.name_uz)
      from ref_metric_keys k
      join units u on (k.level = 'department' and u.id = any(v_deps))
                   or (k.level = 'university' and u.id = p_unit and v_unit.kind <> 'department')
      where k.col_no is not null
        and not exists (select 1 from unit_metrics m where m.key = k.key and m.year = p_year
                        and m.unit_id = any(case when k.level = 'university' then v_all else array[u.id] end))), '[]'));
end $$;

grant execute on function forms_export(uuid, int) to authenticated;
