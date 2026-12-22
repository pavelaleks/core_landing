-- CORE · Кабинет вуза · архив отчётов до кабинета (Hisobot ilova 2021–2025), только чтение
-- Две функции для экрана «Архив». Права те же, что в политиках legacy_files / issues из 0001:
-- научный отдел, руководство и админ видят весь вуз, декан — свой факультет, кафедра — себя;
-- замечания проверки архива (issues без unit_id) — только роли уровня вуза. Функции security
-- definer и проверяют это сами один раз: через RLS политика считалась бы на каждой ячейке (секунды).

set search_path = cab, public;

-- сводка: кафедры внутри узла p_unit (вуз или факультет) за год
create or replace function public.cab_archive_board(p_unit uuid, p_year int)
returns jsonb language sql stable security definer set search_path = cab, public as $$
  with scope as (
    select u.id, u.name_uz, u.valid_to, p.name_uz as parent
    from units u left join units p on p.id = u.parent_id
    where u.org_id = unit_org(p_unit) and u.kind = 'department'
      and p_unit in (select unit_ancestors(u.id))
      and can_read_unit(u.id)
  ), f as (
    select lf.* from legacy_files lf where lf.org_id = unit_org(p_unit) and lf.year = p_year
  ), iss as (
    select (i.source->>'file_id')::uuid as file_id,
           count(*) filter (where i.severity = 'error')   as errors,
           count(*) filter (where i.severity = 'warning') as warnings
    from issues i
    where i.org_id = unit_org(p_unit) and i.year = p_year and i.source ? 'legacy'
      and i.source->>'file_id' is not null
      and has_org_role(unit_org(p_unit), array['science','leadership','core_admin'])
    group by 1
  )
  select jsonb_build_object(
    'years', coalesce((select jsonb_agg(distinct year order by year) from legacy_files
                       where org_id = unit_org(p_unit) and is_org_member(org_id)), '[]'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'unit_id', s.id, 'name', s.name_uz, 'parent', s.parent, 'closed', s.valid_to is not null,
        'files', (select count(*) from f where f.unit_id = s.id),
        'f11', (select jsonb_build_object('works', v.works_total, 'intl', v.intl_articles, 'rep', v.rep_articles,
                                          'monographs', v.monographs, 'textbooks', v.textbooks,
                                          'guides', v.study_guides, 'patents', v.patents, 'theses', v.theses_total,
                                          'suspect', v.suspect)
                from v_legacy_form11 v where v.unit_id = s.id and v.year = p_year limit 1),
        'errors',   (select coalesce(sum(i.errors), 0)   from iss i join f on f.id = i.file_id where f.unit_id = s.id),
        'warnings', (select coalesce(sum(i.warnings), 0) from iss i join f on f.id = i.file_id where f.unit_id = s.id))
      order by s.parent nulls last, s.name_uz)
      from scope s
      where s.valid_to is null or exists (select 1 from legacy_files x where x.unit_id = s.id)), '[]'),
    -- файлы года без кафедры: сводки факультетов, отчёт вуза, неопознанные
    'unassigned', (select count(*) from f where f.unit_id is null
                   and has_org_role(unit_org(p_unit), array['science','leadership','core_admin']))
  )
$$;

-- одна кафедра за год: файлы (основной первым), числа форм, строки форм-списков, замечания
create or replace function public.cab_archive_unit(p_unit uuid, p_year int)
returns jsonb language sql stable security definer set search_path = cab, public as $$
  select case when not can_read_unit(p_unit) then jsonb_build_object('years', '[]'::jsonb, 'files', '[]'::jsonb) else
  jsonb_build_object(
    'years', coalesce((select jsonb_agg(distinct year order by year) from legacy_files where unit_id = p_unit), '[]'),
    'files', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.id, 'path', f.path, 'is_primary', f.is_primary, 'match_note', f.match_note,
        'header_unit', f.header_unit, 'header_year', f.header_year,
        'cells', coalesce((select jsonb_agg(jsonb_build_array(c.form, c.row_key, c.col_no, c.raw, c.value)
                                            order by c.form, c.row_key, c.col_no)
                           from legacy_cells c where c.file_id = f.id), '[]'),
        'rows', coalesce((select jsonb_agg(jsonb_build_object('form', r.form, 'row_no', r.row_no, 'data', r.data)
                                           order by r.form, r.row_no)
                          from legacy_rows r where r.file_id = f.id), '[]'),
        'issues', coalesce((select jsonb_agg(jsonb_build_object('severity', i.severity, 'rule', i.rule,
                                                                'form', i.source->>'form', 'message', i.message)
                                             order by i.severity, i.source->>'form', i.id)
                            from issues i where i.source ? 'legacy' and i.source->>'file_id' = f.id::text
                              and has_org_role(f.org_id, array['science','leadership','core_admin'])), '[]'))
      order by f.is_primary desc, f.path)
      from legacy_files f where f.unit_id = p_unit and f.year = p_year), '[]')
  ) end
$$;

revoke execute on function public.cab_archive_board(uuid, int), public.cab_archive_unit(uuid, int) from public, anon;
grant execute on function public.cab_archive_board(uuid, int), public.cab_archive_unit(uuid, int) to authenticated;
