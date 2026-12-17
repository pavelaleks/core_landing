-- CORE · кабинет вуза · API интерфейса
--
-- Интерфейс читает и пишет только через функции cab_*: одна функция — один экран или одно
-- действие, ответ — jsonb. Все функции security invoker, кроме помечённых: права решает RLS
-- из 0001, поэтому кафедра физически не может прочитать или изменить чужое, даже вызвав
-- функцию с чужим id.
--
-- Реестры (p_entity): staff, publications, candidates, projects, implementations, ip_assets,
-- partners, student_awards, defenses. «Какие записи относятся к году» — те же правила,
-- что в forms_export (0002), чтобы экран и выгрузка показывали одно и то же.

-- Таблицы и служебные функции — в схеме cab (0001). Функции cab_* создаются в public: это
-- единственное, что видно через Data API.
set search_path = cab, public;

-- ---------------------------------------------------------------- помощники

-- текст ошибки для интерфейса: код CAB01 значит «показать пользователю как есть»
create or replace function public.cab_fail(p_message text)
returns void language plpgsql as $$
begin raise exception using message = p_message, errcode = 'P0001', hint = 'cab'; end $$;

-- почта пользователя: auth.users роли authenticated не видна
create or replace function public.cab_user_email(p_user uuid)
returns text language sql stable security definer set search_path = cab, public as $$
  select email from auth.users where id = p_user
$$;

create or replace function public.cab_unit_name(p_unit uuid)
returns text language sql stable security definer set search_path = cab, public as $$
  select name_uz from units where id = p_unit
$$;

-- кто уже внёс публикацию с этим DOI (кафедра может её не видеть по RLS)
create or replace function public.cab_doi_owner(p_org uuid, p_doi text, p_except uuid)
returns text language sql stable security definer set search_path = cab, public as $$
  select u.name_uz from publications p join units u on u.id = p.owner_unit_id
  where p.org_id = p_org and lower(p.doi) = lower(trim(p_doi)) and p.id is distinct from p_except
  limit 1
$$;

create or replace function public.cab_person_upsert(p_org uuid, p jsonb)
returns uuid language plpgsql set search_path = cab, public as $$
declare v_id uuid := nullif(p->>'person_id', '')::uuid;
begin
  if v_id is null then
    if coalesce(trim(p->>'full_name'), '') = '' then perform cab_fail('Укажите ФИО'); end if;
    insert into people(org_id, full_name, birth_year, sex, degree, academic_title, scopus_author_id, orcid, h_index, is_student)
    values (p_org, trim(p->>'full_name'), nullif(p->>'birth_year', '')::int, nullif(p->>'sex', ''),
            coalesce(nullif(p->>'degree', ''), 'none'), nullif(trim(p->>'academic_title'), ''),
            nullif(trim(p->>'scopus_author_id'), ''), nullif(trim(p->>'orcid'), ''),
            nullif(p->>'h_index', '')::int, coalesce((p->>'is_student')::boolean, false))
    returning id into v_id;
  elsif p ? 'full_name' then
    update people set
      full_name        = coalesce(nullif(trim(p->>'full_name'), ''), full_name),
      birth_year       = case when p ? 'birth_year' then nullif(p->>'birth_year', '')::int else birth_year end,
      sex              = case when p ? 'sex' then nullif(p->>'sex', '') else sex end,
      degree           = case when p ? 'degree' then coalesce(nullif(p->>'degree', ''), 'none') else degree end,
      academic_title   = case when p ? 'academic_title' then nullif(trim(p->>'academic_title'), '') else academic_title end,
      scopus_author_id = case when p ? 'scopus_author_id' then nullif(trim(p->>'scopus_author_id'), '') else scopus_author_id end,
      orcid            = case when p ? 'orcid' then nullif(trim(p->>'orcid'), '') else orcid end,
      h_index          = case when p ? 'h_index' then nullif(p->>'h_index', '')::int else h_index end
    where id = v_id;
  end if;
  return v_id;
end $$;

create or replace function public.cab_person_name(p_person uuid, p_text text)
returns text language sql stable set search_path = cab, public as $$
  select coalesce((select full_name from people where id = p_person), p_text)
$$;

-- блокировка правки после отправки — по последней открытой кампании вуза. В 0001 любая
-- открытая кампания блокировала кафедру, и принятый отчёт 2026 года закрывал ввод за 2027,
-- пока научный отдел не закроет старую кампанию.
create or replace function unit_locked(p_unit uuid)
returns boolean language sql stable security definer set search_path = cab, public as $$
  select exists (
    select 1 from submissions s
    where s.unit_id = p_unit and s.status in ('submitted','endorsed','accepted')
      and s.campaign_id = (select c.id from campaigns c
                           where c.org_id = unit_org(p_unit) and c.status = 'open'
                           order by c.year desc limit 1)
  )
$$;

-- ---------------------------------------------------------------- кто я

create or replace function public.cab_me()
returns jsonb language sql stable set search_path = cab, public as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'email', cab_user_email(auth.uid()),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
               'role', m.role, 'org_id', m.org_id, 'org_name', o.name, 'org_short', o.short_name,
               'unit_id', coalesce(m.unit_id, root.id),
               'unit_name', coalesce(u.name_uz, root.name_uz),
               'unit_kind', coalesce(u.kind, 'university'))
             order by array_position(array['core_admin','science','leadership','head','kafedra'], m.role), u.name_uz)
      from members m join orgs o on o.id = m.org_id
      left join units u on u.id = m.unit_id
      left join lateral (select r.id, r.name_uz from units r
                         where r.org_id = m.org_id and r.parent_id is null and r.kind = 'university'
                         limit 1) root on true
      where m.user_id = auth.uid()), '[]'))
$$;

-- ---------------------------------------------------------------- вуз: структура и кампании

create or replace function public.cab_org(p_org uuid)
returns jsonb language sql stable set search_path = cab, public as $$
  select jsonb_build_object(
    'org', (select jsonb_build_object('id', id, 'name', name, 'short_name', short_name, 'region', region)
            from orgs where id = p_org),
    'units', coalesce((select jsonb_agg(jsonb_build_object(
               'id', id, 'parent_id', parent_id, 'kind', kind, 'name', name_uz, 'valid_to', valid_to)
             order by name_uz) from units where org_id = p_org), '[]'),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object(
               'id', id, 'year', year, 'deadline', deadline, 'status', status) order by year desc)
             from campaigns where org_id = p_org), '[]'))
$$;

-- ---------------------------------------------------------------- обзор кафедры

create or replace function public.cab_counts(p_unit uuid, p_year int)
returns jsonb language sql stable set search_path = cab, public as $$
  select jsonb_build_object(
    'staff',           (select count(*) from positions where unit_id = p_unit and year = p_year),
    'publications',    (select count(*) from publications p where p.year = p_year
                          and (p.owner_unit_id = p_unit or exists (select 1 from publication_authors a
                               where a.publication_id = p.id and a.unit_id = p_unit))),
    'candidates',      (select count(*) from candidates c where c.unit_id = p_unit
                          and (c.status in ('studying','extended','submitted')
                               or exists (select 1 from candidate_years y where y.candidate_id = c.id and y.year = p_year))),
    'projects',        (select count(*) from projects p where p.unit_id = p_unit and project_active(p.id, p_year)),
    'implementations', (select count(*) from implementations where unit_id = p_unit and year = p_year),
    'ip_assets',       (select count(*) from ip_assets i where i.unit_id = p_unit
                          and (coalesce(extract(year from i.issued_at)::int = p_year, true)
                               or (i.kind = 'license' and coalesce(extract(year from i.valid_until)::int >= p_year, false)))),
    'partners',        (select count(*) from partners pa where pa.unit_id = p_unit
                          and coalesce(pa.start_year <= p_year, true) and coalesce(pa.end_year >= p_year, true)),
    'student_awards',  (select count(*) from student_awards where unit_id = p_unit and year = p_year),
    'defenses',        (select count(*) from defenses where unit_id = p_unit and extract(year from defense_date)::int = p_year),
    'metrics',         (select count(*) from unit_metrics m join ref_metric_keys k on k.key = m.key
                          where m.unit_id = p_unit and m.year = p_year and k.level = 'department'),
    'metrics_total',   (select count(*) from ref_metric_keys where level = 'department' and col_no is not null))
$$;

create or replace function public.cab_unit_overview(p_unit uuid, p_year int)
returns jsonb language plpgsql stable set search_path = cab, public as $$
declare
  v_unit units; v_camp campaigns; v_sub submissions;
begin
  select * into v_unit from units where id = p_unit;
  if not found then perform cab_fail('Подразделение не найдено или нет доступа'); end if;
  select * into v_camp from campaigns where org_id = v_unit.org_id and year = p_year;
  if found then
    select * into v_sub from submissions where campaign_id = v_camp.id and unit_id = p_unit;
  end if;
  return jsonb_build_object(
    'unit', jsonb_build_object('id', v_unit.id, 'name', v_unit.name_uz, 'kind', v_unit.kind,
                               'parent', cab_unit_name(v_unit.parent_id)),
    'year', p_year,
    'campaign', case when v_camp.id is null then null else jsonb_build_object(
                  'id', v_camp.id, 'deadline', v_camp.deadline, 'status', v_camp.status) end,
    'submission', case when v_sub.id is null then null else jsonb_build_object(
                  'id', v_sub.id, 'status', v_sub.status, 'submitted_at', v_sub.submitted_at,
                  'endorsed_at', v_sub.endorsed_at, 'accepted_at', v_sub.accepted_at,
                  'comments', coalesce((select jsonb_agg(jsonb_build_object(
                                'id', c.id, 'body', c.body, 'at', c.created_at,
                                'author', cab_user_email(c.author),
                                'resolved_at', c.resolved_at) order by c.created_at desc)
                              from review_comments c where c.submission_id = v_sub.id), '[]')) end,
    'can_write', can_write_unit(p_unit),
    'counts', cab_counts(p_unit, p_year),
    'counts_prev', cab_counts(p_unit, p_year - 1),
    'issues', jsonb_build_object(
      'errors',   (select count(*) from issues where unit_id = p_unit and year = p_year and severity = 'error' and source is null),
      'warnings', (select count(*) from issues where unit_id = p_unit and year = p_year and severity = 'warning' and source is null),
      'checked',  exists (select 1 from issues where unit_id = p_unit and year = p_year and source is null)));
end $$;

-- ---------------------------------------------------------------- реестры: чтение

create or replace function public.cab_list(p_entity text, p_unit uuid, p_year int)
returns jsonb language plpgsql stable set search_path = cab, public as $$
declare r jsonb;
begin
  case p_entity
  when 'staff' then
    select jsonb_agg(x order by x->>'full_name') into r from (
      select jsonb_build_object(
        'id', ps.id, 'person_id', pe.id, 'full_name', pe.full_name, 'birth_year', pe.birth_year,
        'sex', pe.sex, 'degree', pe.degree, 'academic_title', pe.academic_title,
        'scopus_author_id', pe.scopus_author_id, 'orcid', pe.orcid, 'h_index', pe.h_index,
        'employment', ps.employment, 'rate', ps.rate, 'title', ps.title) x
      from positions ps join people pe on pe.id = ps.person_id
      where ps.unit_id = p_unit and ps.year = p_year) q;

  when 'publications' then
    select jsonb_agg(x order by x->>'title') into r from (
      select jsonb_build_object(
        'id', p.id, 'year', p.year, 'kind', p.kind, 'level', p.level, 'title', p.title,
        'venue', p.venue, 'doi', p.doi, 'scopus', p.scopus, 'wos', p.wos, 'quartile', p.quartile,
        'own', p.owner_unit_id = p_unit, 'owner_unit', cab_unit_name(p.owner_unit_id),
        'authors', coalesce((select jsonb_agg(jsonb_build_object(
                       'person_id', a.person_id, 'unit_id', a.unit_id, 'unit_name', cab_unit_name(a.unit_id),
                       'name', cab_person_name(a.person_id, a.name_text), 'is_student', a.is_student) order by a.ord)
                     from publication_authors a where a.publication_id = p.id), '[]')) x
      from publications p
      where p.year = p_year
        and (p.owner_unit_id = p_unit or exists (select 1 from publication_authors a
             where a.publication_id = p.id and a.unit_id = p_unit))) q;

  when 'candidates' then
    select jsonb_agg(x order by x->>'full_name') into r from (
      select jsonb_build_object(
        'id', c.id, 'person_id', pe.id, 'full_name', pe.full_name, 'birth_year', pe.birth_year, 'sex', pe.sex,
        'track', c.track, 'degree', c.degree, 'admission_order', c.admission_order, 'admission_date', c.admission_date,
        'specialty_code', c.specialty_code, 'specialty_name', (select name_uz from ref_specialties s where s.code = c.specialty_code),
        'supervisor_person_id', c.supervisor_person_id, 'supervisor_text', c.supervisor_text,
        'supervisor', cab_person_name(c.supervisor_person_id, c.supervisor_text),
        'topic', c.topic, 'planned_defense_year', c.planned_defense_year, 'status', c.status,
        'council_submitted_at', c.council_submitted_at,
        'course', y.course, 'readiness', y.readiness, 'prev_course', py.course, 'prev_readiness', py.readiness) x
      from candidates c join people pe on pe.id = c.person_id
      left join candidate_years y on y.candidate_id = c.id and y.year = p_year
      left join candidate_years py on py.candidate_id = c.id and py.year = p_year - 1
      where c.unit_id = p_unit
        and (c.status in ('studying','extended','submitted') or y.candidate_id is not null)) q;

  when 'projects' then
    select jsonb_agg(x order by x->>'title') into r from (
      select jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'number', p.number, 'title', p.title, 'funder', p.funder,
        'funding_source', p.funding_source, 'currency', p.currency, 'total_amount', p.total_amount,
        'start_date', p.start_date, 'end_date', p.end_date,
        'leader_person_id', p.leader_person_id, 'leader_text', p.leader_text,
        'leader', cab_person_name(p.leader_person_id, p.leader_text), 'result_text', p.result_text,
        'amount', (select amount from project_years y where y.project_id = p.id and y.year = p_year),
        'years', coalesce((select jsonb_agg(jsonb_build_object('year', y.year, 'amount', y.amount) order by y.year)
                  from project_years y where y.project_id = p.id), '[]'),
        'members', coalesce((select jsonb_agg(jsonb_build_object(
                     'person_id', m.person_id, 'name', cab_person_name(m.person_id, m.name_text),
                     'category', m.category, 'is_iti', m.is_iti) order by m.ord)
                   from project_members m where m.project_id = p.id), '[]')) x
      from projects p where p.unit_id = p_unit and project_active(p.id, p_year)) q;

  when 'implementations' then
    select jsonb_agg(to_jsonb(i) - 'org_id' - 'source' order by i.title) into r
    from implementations i where i.unit_id = p_unit and i.year = p_year;

  when 'ip_assets' then
    select jsonb_agg(to_jsonb(i) - 'org_id' - 'source' order by i.issued_at nulls first, i.title) into r
    from ip_assets i where i.unit_id = p_unit
      and (coalesce(extract(year from i.issued_at)::int = p_year, true)
           or (i.kind = 'license' and coalesce(extract(year from i.valid_until)::int >= p_year, false)));

  when 'partners' then
    select jsonb_agg(to_jsonb(pa) - 'org_id' - 'source' order by pa.company) into r
    from partners pa where pa.unit_id = p_unit
      and coalesce(pa.start_year <= p_year, true) and coalesce(pa.end_year >= p_year, true);

  when 'student_awards' then
    select jsonb_agg(to_jsonb(a) - 'org_id' - 'source' order by a.student_name) into r
    from student_awards a where a.unit_id = p_unit and a.year = p_year;

  when 'defenses' then
    select jsonb_agg(x order by x->>'defense_date') into r from (
      select to_jsonb(d) - 'org_id' - 'source' || jsonb_build_object(
               'full_name', pe.full_name, 'birth_year', pe.birth_year, 'sex', pe.sex,
               'specialty_name', (select name_uz from ref_specialties s where s.code = d.specialty_code)) x
      from defenses d join people pe on pe.id = d.person_id
      where d.unit_id = p_unit and extract(year from d.defense_date)::int = p_year) q;

  when 'metrics' then
    select jsonb_agg(jsonb_build_object('key', k.key, 'label', k.label, 'form', k.form, 'col', k.col_no,
                                        'unit', k.unit, 'value', m.value, 'prev', pm.value)
                     order by k.form::int nulls last, k.col_no) into r
    from ref_metric_keys k
    left join unit_metrics m on m.key = k.key and m.unit_id = p_unit and m.year = p_year
    left join unit_metrics pm on pm.key = k.key and pm.unit_id = p_unit and pm.year = p_year - 1
    where k.level = case when (select kind from units where id = p_unit) = 'department' then 'department' else 'university' end
      and k.col_no is not null;

  else perform cab_fail('Неизвестный реестр ' || p_entity);
  end case;
  return coalesce(r, '[]');
end $$;

-- ---------------------------------------------------------------- реестры: запись

create or replace function public.cab_save(p_entity text, p_unit uuid, p_year int, p jsonb)
returns uuid language plpgsql set search_path = cab, public as $$
declare
  v_org uuid := unit_org(p_unit);
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_person uuid;
  v_owner text;
  a jsonb; i int;
begin
  if v_org is null then perform cab_fail('Подразделение не найдено'); end if;
  if not can_write_unit(p_unit) then
    perform cab_fail(case when unit_locked(p_unit) then 'Отчёт уже отправлен — правка закрыта, пока его не вернут'
                          else 'Нет права вносить данные этого подразделения' end);
  end if;

  case p_entity
  when 'staff' then
    v_person := cab_person_upsert(v_org, p);
    if v_id is null then
      if exists (select 1 from positions where person_id = v_person and unit_id = p_unit and year = p_year) then
        perform cab_fail('Этот сотрудник уже есть в штате за ' || p_year || ' год');
      end if;
      insert into positions(org_id, person_id, unit_id, year, employment, rate, title)
      values (v_org, v_person, p_unit, p_year, coalesce(nullif(p->>'employment', ''), 'main'),
              nullif(p->>'rate', '')::numeric, nullif(trim(p->>'title'), ''))
      returning id into v_id;
    else
      update positions set person_id = v_person, employment = coalesce(nullif(p->>'employment', ''), 'main'),
             rate = nullif(p->>'rate', '')::numeric, title = nullif(trim(p->>'title'), '')
      where id = v_id and unit_id = p_unit;
    end if;

  when 'publications' then
    if nullif(trim(p->>'doi'), '') is not null then
      v_owner := cab_doi_owner(v_org, p->>'doi', v_id);
      if v_owner is not null then
        perform cab_fail('Публикация с этим DOI уже внесена кафедрой «' || v_owner
                         || '». Попросите их указать вашу кафедру у соавтора — тогда она появится и у вас.');
      end if;
    end if;
    if v_id is null then
      insert into publications(org_id, owner_unit_id, year, kind, level, title, venue, doi, scopus, wos, quartile)
      values (v_org, p_unit, p_year, p->>'kind', nullif(p->>'level', ''), trim(p->>'title'), nullif(trim(p->>'venue'), ''),
              nullif(lower(trim(p->>'doi')), ''), coalesce((p->>'scopus')::boolean, false),
              coalesce((p->>'wos')::boolean, false), nullif(p->>'quartile', ''))
      returning id into v_id;
    else
      if not exists (select 1 from publications where id = v_id and owner_unit_id = p_unit) then
        perform cab_fail('Эту публикацию внесла другая кафедра — правит она');
      end if;
      update publications set kind = p->>'kind', level = nullif(p->>'level', ''), title = trim(p->>'title'),
             venue = nullif(trim(p->>'venue'), ''), doi = nullif(lower(trim(p->>'doi')), ''),
             scopus = coalesce((p->>'scopus')::boolean, false), wos = coalesce((p->>'wos')::boolean, false),
             quartile = nullif(p->>'quartile', '')
      where id = v_id;
    end if;
    if p ? 'authors' then
      delete from publication_authors where publication_id = v_id;
      i := 0;
      for a in select * from jsonb_array_elements(p->'authors') loop
        i := i + 1;
        insert into publication_authors(publication_id, ord, person_id, unit_id, name_text, is_student)
        values (v_id, i, nullif(a->>'person_id', '')::uuid, nullif(a->>'unit_id', '')::uuid,
                nullif(trim(a->>'name'), ''), coalesce((a->>'is_student')::boolean, false));
      end loop;
    end if;

  when 'candidates' then
    v_person := cab_person_upsert(v_org, p);
    if v_id is null then
      insert into candidates(org_id, unit_id, person_id, track, degree, admission_order, admission_date,
                             specialty_code, supervisor_person_id, supervisor_text, topic,
                             planned_defense_year, status, council_submitted_at)
      values (v_org, p_unit, v_person, p->>'track', p->>'degree', nullif(trim(p->>'admission_order'), ''),
              nullif(p->>'admission_date', '')::date, nullif(p->>'specialty_code', ''),
              nullif(p->>'supervisor_person_id', '')::uuid, nullif(trim(p->>'supervisor_text'), ''),
              nullif(trim(p->>'topic'), ''), nullif(p->>'planned_defense_year', '')::int,
              coalesce(nullif(p->>'status', ''), 'studying'), nullif(p->>'council_submitted_at', '')::date)
      returning id into v_id;
    else
      update candidates set person_id = v_person, track = p->>'track', degree = p->>'degree',
             admission_order = nullif(trim(p->>'admission_order'), ''), admission_date = nullif(p->>'admission_date', '')::date,
             specialty_code = nullif(p->>'specialty_code', ''), supervisor_person_id = nullif(p->>'supervisor_person_id', '')::uuid,
             supervisor_text = nullif(trim(p->>'supervisor_text'), ''), topic = nullif(trim(p->>'topic'), ''),
             planned_defense_year = nullif(p->>'planned_defense_year', '')::int,
             status = coalesce(nullif(p->>'status', ''), 'studying'),
             council_submitted_at = nullif(p->>'council_submitted_at', '')::date
      where id = v_id and unit_id = p_unit;
    end if;
    if nullif(p->>'course', '') is not null or nullif(p->>'readiness', '') is not null then
      insert into candidate_years(candidate_id, year, course, readiness)
      values (v_id, p_year, nullif(p->>'course', '')::int, nullif(p->>'readiness', '')::int)
      on conflict (candidate_id, year) do update set course = excluded.course, readiness = excluded.readiness;
    else
      delete from candidate_years where candidate_id = v_id and year = p_year;
    end if;

  when 'projects' then
    if v_id is null then
      insert into projects(org_id, unit_id, kind, number, title, funder, funding_source, currency, total_amount,
                           start_date, end_date, leader_person_id, leader_text, result_text)
      values (v_org, p_unit, p->>'kind', nullif(trim(p->>'number'), ''), trim(p->>'title'), nullif(trim(p->>'funder'), ''),
              nullif(p->>'funding_source', ''), coalesce(nullif(p->>'currency', ''), 'UZS'),
              nullif(p->>'total_amount', '')::numeric, nullif(p->>'start_date', '')::date, nullif(p->>'end_date', '')::date,
              nullif(p->>'leader_person_id', '')::uuid, nullif(trim(p->>'leader_text'), ''), nullif(trim(p->>'result_text'), ''))
      returning id into v_id;
    else
      update projects set kind = p->>'kind', number = nullif(trim(p->>'number'), ''), title = trim(p->>'title'),
             funder = nullif(trim(p->>'funder'), ''), funding_source = nullif(p->>'funding_source', ''),
             currency = coalesce(nullif(p->>'currency', ''), 'UZS'), total_amount = nullif(p->>'total_amount', '')::numeric,
             start_date = nullif(p->>'start_date', '')::date, end_date = nullif(p->>'end_date', '')::date,
             leader_person_id = nullif(p->>'leader_person_id', '')::uuid, leader_text = nullif(trim(p->>'leader_text'), ''),
             result_text = nullif(trim(p->>'result_text'), '')
      where id = v_id and unit_id = p_unit;
    end if;
    -- сумма за отчётный год — отдельным полем; суммы других лет не трогаем
    if p ? 'amount' then
      if nullif(p->>'amount', '') is null then
        delete from project_years where project_id = v_id and year = p_year;
      else
        insert into project_years(project_id, year, amount) values (v_id, p_year, (p->>'amount')::numeric)
        on conflict (project_id, year) do update set amount = excluded.amount;
      end if;
    end if;
    if p ? 'members' then
      delete from project_members where project_id = v_id;
      i := 0;
      for a in select * from jsonb_array_elements(p->'members') loop
        i := i + 1;
        insert into project_members(project_id, ord, person_id, name_text, category, is_iti)
        values (v_id, i, nullif(a->>'person_id', '')::uuid, nullif(trim(a->>'name'), ''),
                coalesce(nullif(a->>'category', ''), 'staff'), coalesce((a->>'is_iti')::boolean, false));
      end loop;
    end if;

  when 'implementations' then
    if v_id is null then
      insert into implementations(org_id, unit_id, year, title, organization, act_number, act_date, volume_mln, effect_mln, summary)
      values (v_org, p_unit, p_year, trim(p->>'title'), trim(p->>'organization'), nullif(trim(p->>'act_number'), ''),
              nullif(p->>'act_date', '')::date, nullif(p->>'volume_mln', '')::numeric, nullif(p->>'effect_mln', '')::numeric,
              nullif(trim(p->>'summary'), ''))
      returning id into v_id;
    else
      update implementations set title = trim(p->>'title'), organization = trim(p->>'organization'),
             act_number = nullif(trim(p->>'act_number'), ''), act_date = nullif(p->>'act_date', '')::date,
             volume_mln = nullif(p->>'volume_mln', '')::numeric, effect_mln = nullif(p->>'effect_mln', '')::numeric,
             summary = nullif(trim(p->>'summary'), '')
      where id = v_id and unit_id = p_unit;
    end if;

  when 'ip_assets' then
    if v_id is null then
      insert into ip_assets(org_id, unit_id, kind, title, number, issued_at, in_scopus, licensee, amount_mln,
                            valid_until, patent_ref, summary)
      values (v_org, p_unit, p->>'kind', trim(p->>'title'), nullif(trim(p->>'number'), ''), nullif(p->>'issued_at', '')::date,
              coalesce((p->>'in_scopus')::boolean, false), nullif(trim(p->>'licensee'), ''), nullif(p->>'amount_mln', '')::numeric,
              nullif(p->>'valid_until', '')::date, nullif(trim(p->>'patent_ref'), ''), nullif(trim(p->>'summary'), ''))
      returning id into v_id;
    else
      update ip_assets set kind = p->>'kind', title = trim(p->>'title'), number = nullif(trim(p->>'number'), ''),
             issued_at = nullif(p->>'issued_at', '')::date, in_scopus = coalesce((p->>'in_scopus')::boolean, false),
             licensee = nullif(trim(p->>'licensee'), ''), amount_mln = nullif(p->>'amount_mln', '')::numeric,
             valid_until = nullif(p->>'valid_until', '')::date, patent_ref = nullif(trim(p->>'patent_ref'), ''),
             summary = nullif(trim(p->>'summary'), '')
      where id = v_id and unit_id = p_unit;
    end if;

  when 'partners' then
    if v_id is null then
      insert into partners(org_id, unit_id, company, agreement, start_year, end_year, forms, obstacles)
      values (v_org, p_unit, trim(p->>'company'), nullif(trim(p->>'agreement'), ''), nullif(p->>'start_year', '')::int,
              nullif(p->>'end_year', '')::int, nullif(trim(p->>'forms'), ''), nullif(trim(p->>'obstacles'), ''))
      returning id into v_id;
    else
      update partners set company = trim(p->>'company'), agreement = nullif(trim(p->>'agreement'), ''),
             start_year = nullif(p->>'start_year', '')::int, end_year = nullif(p->>'end_year', '')::int,
             forms = nullif(trim(p->>'forms'), ''), obstacles = nullif(trim(p->>'obstacles'), '')
      where id = v_id and unit_id = p_unit;
    end if;

  when 'student_awards' then
    if v_id is null then
      insert into student_awards(org_id, unit_id, year, student_name, kind, level, result)
      values (v_org, p_unit, p_year, trim(p->>'student_name'), p->>'kind', nullif(p->>'level', ''), p->>'result')
      returning id into v_id;
    else
      update student_awards set student_name = trim(p->>'student_name'), kind = p->>'kind',
             level = nullif(p->>'level', ''), result = p->>'result'
      where id = v_id and unit_id = p_unit;
    end if;

  when 'defenses' then
    v_person := cab_person_upsert(v_org, p);
    if v_id is null then
      insert into defenses(org_id, unit_id, person_id, candidate_id, degree, specialty_code, defense_date, council_code)
      values (v_org, p_unit, v_person, nullif(p->>'candidate_id', '')::uuid, p->>'degree', nullif(p->>'specialty_code', ''),
              (p->>'defense_date')::date, nullif(trim(p->>'council_code'), ''))
      returning id into v_id;
    else
      update defenses set person_id = v_person, candidate_id = nullif(p->>'candidate_id', '')::uuid, degree = p->>'degree',
             specialty_code = nullif(p->>'specialty_code', ''), defense_date = (p->>'defense_date')::date,
             council_code = nullif(trim(p->>'council_code'), '')
      where id = v_id and unit_id = p_unit;
    end if;
    -- защитившийся докторант этой кафедры больше не «обучается»
    update candidates set status = 'defended'
      where id = nullif(p->>'candidate_id', '')::uuid and unit_id = p_unit and status <> 'defended';

  else perform cab_fail('Неизвестный реестр ' || p_entity);
  end case;

  if v_id is null then perform cab_fail('Запись не найдена или нет доступа'); end if;
  return v_id;
end $$;

create or replace function public.cab_delete(p_entity text, p_unit uuid, p_id uuid)
returns void language plpgsql set search_path = cab, public as $$
declare n int;
begin
  if not can_write_unit(p_unit) then
    perform cab_fail(case when unit_locked(p_unit) then 'Отчёт уже отправлен — правка закрыта, пока его не вернут'
                          else 'Нет права вносить данные этого подразделения' end);
  end if;
  case p_entity
  when 'staff'           then delete from positions where id = p_id and unit_id = p_unit;
  when 'publications'    then delete from publications where id = p_id and owner_unit_id = p_unit;
  when 'candidates'      then delete from candidates where id = p_id and unit_id = p_unit;
  when 'projects'        then delete from projects where id = p_id and unit_id = p_unit;
  when 'implementations' then delete from implementations where id = p_id and unit_id = p_unit;
  when 'ip_assets'       then delete from ip_assets where id = p_id and unit_id = p_unit;
  when 'partners'        then delete from partners where id = p_id and unit_id = p_unit;
  when 'student_awards'  then delete from student_awards where id = p_id and unit_id = p_unit;
  when 'defenses'        then delete from defenses where id = p_id and unit_id = p_unit;
  else perform cab_fail('Неизвестный реестр ' || p_entity);
  end case;
  get diagnostics n = row_count;
  if n = 0 then perform cab_fail('Запись не найдена или её внесла другая кафедра'); end if;
end $$;

create or replace function public.cab_metrics_save(p_unit uuid, p_year int, p_values jsonb)
returns int language plpgsql set search_path = cab, public as $$
declare v_org uuid := unit_org(p_unit); k text; v text; n int := 0;
begin
  if not can_write_unit(p_unit) then
    perform cab_fail(case when unit_locked(p_unit) then 'Отчёт уже отправлен — правка закрыта, пока его не вернут'
                          else 'Нет права вносить данные этого подразделения' end);
  end if;
  for k, v in select * from jsonb_each_text(p_values) loop
    if not exists (select 1 from ref_metric_keys where key = k) then perform cab_fail('Неизвестный показатель ' || k); end if;
    if nullif(trim(v), '') is null then
      delete from unit_metrics where unit_id = p_unit and year = p_year and key = k;
    else
      insert into unit_metrics(org_id, unit_id, year, key, value) values (v_org, p_unit, p_year, k, v::numeric)
      on conflict (unit_id, year, key) do update set value = excluded.value, updated_at = now();
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- перенести штат прошлого года: строки, которых ещё нет в отчётном году
create or replace function public.cab_carry_staff(p_unit uuid, p_year int)
returns int language plpgsql set search_path = cab, public as $$
declare n int;
begin
  if not can_write_unit(p_unit) then perform cab_fail('Нет права вносить данные этого подразделения'); end if;
  insert into positions(org_id, person_id, unit_id, year, employment, rate, title)
  select org_id, person_id, unit_id, p_year, employment, rate, title from positions p
  where p.unit_id = p_unit and p.year = p_year - 1
    and not exists (select 1 from positions q where q.person_id = p.person_id and q.unit_id = p_unit and q.year = p_year);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------- справочники для форм

-- p_unit — кафедра, из которой ищут: её люди идут первыми (однофамильцев в вузе десятки)
drop function if exists public.cab_people(uuid, text);
create or replace function public.cab_people(p_org uuid, p_q text default null, p_unit uuid default null)
returns jsonb language sql stable set search_path = cab, public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name, 'birth_year', birth_year, 'sex', sex,
           'degree', degree, 'unit_id', unit_id, 'unit_name', cab_unit_name(unit_id)) order by rk, full_name, birth_year), '[]')
  from (
    select pe.id, pe.full_name, pe.birth_year, pe.sex, pe.degree, cur.unit_id,
           case when p_unit is not null and cur.unit_id = p_unit then 0 else 1 end as rk
    from people pe
    left join lateral (select ps.unit_id from positions ps where ps.person_id = pe.id
                       order by ps.year desc, ps.employment = 'main' desc limit 1) cur on true
    where pe.org_id = p_org and (coalesce(p_q, '') = '' or pe.full_name ilike '%' || p_q || '%')
    order by rk, pe.full_name, pe.birth_year limit 30) q
$$;

create or replace function public.cab_specialties(p_q text default null)
returns jsonb language sql stable set search_path = cab, public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name_uz, 'name_ru', name_ru, 'priority', priority) order by code), '[]')
  from (select * from ref_specialties
        where valid_to is null and (coalesce(p_q, '') = '' or code like p_q || '%' or name_uz ilike '%' || p_q || '%'
                                    or name_ru ilike '%' || p_q || '%')
        order by code limit 40) s
$$;

-- ---------------------------------------------------------------- проверки

-- 0001 run_checks + правила, которые видит кафедра до отправки
create or replace function run_checks(p_unit uuid, p_year int)
returns int language plpgsql security definer set search_path = cab, public as $$
declare v_org uuid := unit_org(p_unit); n int;
begin
  if not can_read_unit(p_unit) then raise exception 'no access'; end if;
  -- две параллельные проверки одной кафедры иначе обе удалят «старое» и обе вставят: замечания задвоятся
  perform pg_advisory_xact_lock(hashtextextended('run_checks:' || p_unit || ':' || p_year, 0));
  delete from issues where unit_id = p_unit and year = p_year and source is null;

  -- штат: без него не посчитать формы 1–2 и «на одного ППС»
  insert into issues(org_id, unit_id, year, rule, severity, entity, message)
  select v_org, p_unit, p_year, 'staff_empty', 'error', 'staff',
         'Штат за ' || p_year || ' год не заполнен — без него не считаются формы 1 и 2'
  where not exists (select 1 from positions where unit_id = p_unit and year = p_year);

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'staff_no_birth_year', 'warning', 'staff', ps.id,
         pe.full_name || ': нет года рождения — не попадёт в возрастные группы формы 2'
  from positions ps join people pe on pe.id = ps.person_id
  where ps.unit_id = p_unit and ps.year = p_year and pe.birth_year is null;

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'no_scopus_id', 'warning', 'staff', ps.id,
         pe.full_name || ': нет Scopus Author ID'
  from positions ps join people pe on pe.id = ps.person_id
  where ps.unit_id = p_unit and ps.year = p_year and ps.employment = 'main'
    and pe.scopus_author_id is null and pe.degree <> 'none';

  -- докторанты
  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'candidate_required', 'error', 'candidates', c.id,
         pe.full_name || ': не заполнено — ' ||
         concat_ws(', ', case when c.admission_order is null then 'приказ о приёме' end,
                         case when c.specialty_code is null then 'шифр специальности' end,
                         case when c.supervisor_person_id is null and c.supervisor_text is null then 'руководитель' end,
                         case when c.topic is null then 'тема' end)
  from candidates c join people pe on pe.id = c.person_id
  where c.unit_id = p_unit and c.status = 'studying'
    and (c.admission_order is null or c.specialty_code is null
         or (c.supervisor_person_id is null and c.supervisor_text is null) or c.topic is null);

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'candidate_no_year', 'error', 'candidates', c.id,
         pe.full_name || ': не указаны курс и готовность за ' || p_year || ' год'
  from candidates c join people pe on pe.id = c.person_id
  where c.unit_id = p_unit and c.status in ('studying','extended')
    and not exists (select 1 from candidate_years y where y.candidate_id = c.id and y.year = p_year);

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'candidate_unchanged', 'warning', 'candidates', c.id,
         pe.full_name || ': курс и готовность те же, что в ' || (p_year - 1) || ' году'
  from candidates c join people pe on pe.id = c.person_id
  join candidate_years a on a.candidate_id = c.id and a.year = p_year
  join candidate_years b on b.candidate_id = c.id and b.year = p_year - 1
  where c.unit_id = p_unit and a.course is not distinct from b.course
    and a.readiness is not distinct from b.readiness;

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'readiness_dropped', 'warning', 'candidates', c.id,
         pe.full_name || ': готовность снизилась с ' || b.readiness || ' % до ' || a.readiness || ' %'
  from candidates c join people pe on pe.id = c.person_id
  join candidate_years a on a.candidate_id = c.id and a.year = p_year
  join candidate_years b on b.candidate_id = c.id and b.year = p_year - 1
  where c.unit_id = p_unit and a.readiness < b.readiness;

  -- публикации
  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'pub_no_unit_author', 'error', 'publications', p.id,
         '«' || left(p.title, 70) || '»: среди авторов нет сотрудника кафедры'
  from publications p
  where p.owner_unit_id = p_unit and p.year = p_year
    and not exists (select 1 from publication_authors a where a.publication_id = p.id and a.unit_id = p_unit);

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'intl_not_indexed', 'warning', 'publications', p.id,
         '«' || left(p.title, 70) || '»: международный журнал без отметки Scopus/WoS — в рейтинг НАОКО не пойдёт'
  from publications p
  where p.owner_unit_id = p_unit and p.year = p_year and p.kind = 'article'
    and p.level = 'international' and not p.scopus and not p.wos;

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'indexed_no_doi', 'warning', 'publications', p.id,
         '«' || left(p.title, 70) || '»: статья в Scopus/WoS без DOI — её не сверить с базой'
  from publications p
  where p.owner_unit_id = p_unit and p.year = p_year and p.kind = 'article' and (p.scopus or p.wos) and p.doi is null;

  -- внедрения
  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'act_out_of_year', 'error', 'implementations', i.id,
         '«' || left(i.title, 60) || '»: акт датирован ' || to_char(i.act_date, 'DD.MM.YYYY') || ', а отчёт за ' || p_year
  from implementations i
  where i.unit_id = p_unit and i.year = p_year and i.act_date is not null
    and extract(year from i.act_date)::int <> p_year;

  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'act_missing', 'error', 'implementations', i.id,
         '«' || left(i.title, 60) || '»: нет номера или даты акта внедрения'
  from implementations i
  where i.unit_id = p_unit and i.year = p_year and (i.act_number is null or i.act_date is null);

  -- проекты
  insert into issues(org_id, unit_id, year, rule, severity, entity, entity_id, message)
  select v_org, p_unit, p_year, 'project_no_amount', 'warning', 'projects', p.id,
         '«' || left(p.title, 60) || '»: нет суммы финансирования за ' || p_year || ' год'
  from projects p
  where p.unit_id = p_unit and project_active(p.id, p_year)
    and not exists (select 1 from project_years y where y.project_id = p.id and y.year = p_year);

  -- ручные показатели кафедры
  insert into issues(org_id, unit_id, year, rule, severity, entity, message)
  select v_org, p_unit, p_year, 'metric_missing', 'warning', 'metrics',
         'Не введён показатель: ' || k.label || ' (форма ' || k.form || ')'
  from ref_metric_keys k
  where k.level = 'department' and k.col_no is not null
    and (select kind from units where id = p_unit) = 'department'
    and not exists (select 1 from unit_metrics m where m.unit_id = p_unit and m.year = p_year and m.key = k.key);

  select count(*) into n from issues where unit_id = p_unit and year = p_year and source is null;
  return n;
end $$;

create or replace function public.cab_checks(p_unit uuid, p_year int)
returns jsonb language plpgsql set search_path = cab, public as $$
begin
  perform run_checks(p_unit, p_year);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'rule', rule, 'severity', severity,
                                                       'entity', entity, 'entity_id', entity_id, 'message', message)
                                    order by severity, entity, message)
                   from issues where unit_id = p_unit and year = p_year and source is null), '[]');
end $$;

-- ---------------------------------------------------------------- сводная доска (научный отдел, декан)

create or replace function public.cab_board(p_unit uuid, p_year int)
returns jsonb language sql stable set search_path = cab, public as $$
  with deps as (
    select u.id, u.name_uz, u.parent_id from units u
    where u.id in (select unit_subtree(p_unit)) and u.kind = 'department' and unit_active(u.id, p_year)
  ), camp as (
    select c.* from campaigns c where c.org_id = unit_org(p_unit) and c.year = p_year
  )
  select jsonb_build_object(
    'campaign', (select jsonb_build_object('id', id, 'deadline', deadline, 'status', status) from camp),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'unit_id', d.id, 'name', d.name_uz, 'parent', cab_unit_name(d.parent_id),
        'submission_id', s.id, 'status', coalesce(s.status, 'not_started'),
        'submitted_at', s.submitted_at, 'endorsed_at', s.endorsed_at, 'accepted_at', s.accepted_at,
        'staff',        (select count(*) from positions where unit_id = d.id and year = p_year),
        'publications', (select count(*) from publications where owner_unit_id = d.id and year = p_year),
        'indexed',      (select count(*) from publications where owner_unit_id = d.id and year = p_year and (scopus or wos)),
        'candidates',   (select count(*) from candidates where unit_id = d.id and status in ('studying','extended','submitted')),
        'errors',       (select count(*) from issues i where i.unit_id = d.id and i.year = p_year and i.severity = 'error' and i.source is null),
        'warnings',     (select count(*) from issues i where i.unit_id = d.id and i.year = p_year and i.severity = 'warning' and i.source is null),
        'open_comments',(select count(*) from review_comments rc where rc.submission_id = s.id and rc.resolved_at is null))
      order by cab_unit_name(d.parent_id), d.name_uz)
      from deps d left join submissions s on s.unit_id = d.id and s.campaign_id = (select id from camp)), '[]'))
$$;

-- ---------------------------------------------------------------- замечания проверяющего

create or replace function public.cab_comment(p_submission uuid, p_body text)
returns uuid language plpgsql set search_path = cab, public as $$
declare v uuid;
begin
  if coalesce(trim(p_body), '') = '' then perform cab_fail('Пустое замечание'); end if;
  insert into review_comments(submission_id, body) values (p_submission, trim(p_body)) returning id into v;
  return v;
end $$;

create or replace function public.cab_comment_resolve(p_comment uuid)
returns void language sql set search_path = cab, public as $$
  update review_comments set resolved_at = coalesce(resolved_at, now()) where id = p_comment
$$;

-- ---------------------------------------------------------------- участники (научный отдел)

create or replace function public.cab_members(p_org uuid)
returns jsonb language sql stable set search_path = cab, public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'email', cab_user_email(m.user_id), 'role', m.role,
                                               'unit_id', m.unit_id, 'unit_name', cab_unit_name(m.unit_id))
                            order by m.role, cab_unit_name(m.unit_id), cab_user_email(m.user_id)), '[]')
  from members m
  where m.org_id = p_org
$$;

-- добавляет роль уже зарегистрированному пользователю (приглашение по почте — отдельной функцией Edge)
create or replace function public.cab_member_add(p_org uuid, p_email text, p_role text, p_unit uuid)
returns uuid language plpgsql security definer set search_path = cab, public as $$
declare v_user uuid; v uuid;
begin
  if not has_org_role(p_org, array['science','core_admin']) then perform cab_fail('Назначать роли может только научный отдел'); end if;
  if p_role = 'core_admin' and not has_org_role(p_org, array['core_admin']) then perform cab_fail('Эту роль назначает CORE'); end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then perform cab_fail('Пользователь ' || p_email || ' ещё не зарегистрирован. Отправьте приглашение'); end if;
  if p_unit is not null and unit_org(p_unit) is distinct from p_org then perform cab_fail('Подразделение другого вуза'); end if;
  insert into members(org_id, user_id, role, unit_id) values (p_org, v_user, p_role, p_unit)
  on conflict (user_id, role, unit_id) do update set role = excluded.role
  returning id into v;
  return v;
end $$;

create or replace function public.cab_member_remove(p_member uuid)
returns void language plpgsql set search_path = cab, public as $$
begin
  delete from members where id = p_member;
  if not found then perform cab_fail('Нет права или запись не найдена'); end if;
end $$;

-- ---------------------------------------------------------------- выгрузка форм

-- forms_export (0002) под RLS проверяет доступ на каждой строке: по вузу — секунды на каждую из
-- 50+ кафедр. Доступ здесь проверяется один раз: кто видит узел, тот по модели прав видит всё под ним
-- (can_read_unit идёт вверх по дереву), поэтому дальше считаем от владельца — быстро и одинаково
-- для кафедры, декана и научного отдела.
create or replace function public.cab_export(p_unit uuid, p_year int)
returns jsonb language plpgsql stable security definer set search_path = cab, public as $$
begin
  if not can_read_unit(p_unit) then perform cab_fail('Нет доступа к этому подразделению'); end if;
  return forms_export(p_unit, p_year);
end $$;

-- ---------------------------------------------------------------- переходы отчёта и кампании

-- Data API видит только public: обёртки над cab.submission_transition и cab.open_campaign
create or replace function public.cab_transition(p_submission uuid, p_to text, p_comment text default null)
returns jsonb language sql set search_path = cab, public as $$
  select to_jsonb(cab.submission_transition(p_submission, p_to, p_comment))
$$;

create or replace function public.cab_open_campaign(p_org uuid, p_year int, p_deadline date)
returns jsonb language sql set search_path = cab, public as $$
  select to_jsonb(cab.open_campaign(p_org, p_year, p_deadline))
$$;

-- ---------------------------------------------------------------- права на вызов

-- анонимам — ничего; вошедшим — все функции: права на данные решает RLS и проверки внутри функций
revoke execute on all functions in schema cab from public, anon;
grant execute on all functions in schema cab to authenticated;
-- в public — только свои cab_*: функции сайта в той же схеме не трогаем
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname like 'cab\_%' loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
-- выгрузка — только через cab_export: напрямую forms_export шла бы под RLS построчно
revoke execute on function forms_export(uuid, int) from authenticated;
