-- CORE university onboarding: the catalog owns the university identity;
-- the reporting cabinet keeps its existing UUID and all report references.
begin;

alter table cab.orgs add column organization_id text unique references public.organizations(id);

-- Match the existing Samarkand State University cabinet by its known IDs.
update cab.orgs set organization_id = 'UNI-UZ-0138'
where id = '10000000-0000-0000-0000-000000000001'
  and exists (select 1 from public.organizations where id = 'UNI-UZ-0138' and type = 'university');

alter table cab.people
  alter column org_id drop not null,
  alter column full_name drop not null,
  add column auth_user_id uuid unique references auth.users(id) on delete set null,
  add constraint people_identity_required
    check (nullif(btrim(full_name), '') is not null or public.orcid_valid(orcid)) not valid;

create unique index people_shared_orcid_unique on cab.people(orcid)
  where org_id is null and orcid is not null;

alter table cab.members
  alter column user_id drop not null,
  alter column role drop not null,
  add column person_id uuid references cab.people(id),
  add column job_title text,
  add column invited_email text,
  add column invitation_pending boolean not null default false,
  add column invitation_sent_at timestamptz,
  add constraint members_access_or_person
    check (
      (role is null and user_id is null and person_id is not null and unit_id is null and not invitation_pending)
      or (role is not null and user_id is not null)
    ),
  add constraint members_pending_leadership
    check (not invitation_pending or (
      role is not distinct from 'leadership' and unit_id is null and person_id is not null
      and invited_email is not null and nullif(btrim(job_title), '') is not null
    ));

-- A roster entry can become the leadership assignment for the same person.
create unique index members_person_org_unique on cab.members(org_id, person_id)
  where person_id is not null;
create index members_person_idx on cab.members(person_id);
-- Memberships are issued by the checked RPCs, including pending invitations.
revoke insert, update, delete on cab.members from authenticated;

create or replace function cab.has_org_role(p_org uuid, p_roles text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from cab.members m
    where m.user_id = auth.uid() and m.org_id = p_org
      and not m.invitation_pending and m.role = any(p_roles)
  )
$$;

create or replace function cab.is_org_member(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from cab.members m
    where m.user_id = auth.uid() and m.org_id = p_org
      and not m.invitation_pending and m.role is not null
  )
$$;

create function cab.person_in_org(p_person uuid, p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from cab.people p where p.id = p_person and p.org_id = p_org)
      or exists (select 1 from cab.members m where m.person_id = p_person and m.org_id = p_org)
$$;

create function cab.can_read_person(p_person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from cab.people p where p.id = p_person and (
      cab.is_org_member(p.org_id) or (p.org_id is null and exists (
        select 1 from cab.members m where m.person_id = p.id and cab.is_org_member(m.org_id)
      ))
    )
  )
$$;

create function cab.person_shared_with_other_org(p_person uuid, p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from cab.members m where m.person_id = p_person and m.org_id <> p_org)
$$;

-- Local reporting details may be added when a single university uses the card.
create function cab.claim_reporting_person(p_person uuid, p_org uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not cab.has_org_role(p_org, array['kafedra','science','core_admin']) then return false; end if;
  perform 1 from cab.people where id = p_person and org_id is null for update;
  if not found or not cab.person_in_org(p_person, p_org) or cab.person_shared_with_other_org(p_person, p_org) then
    return false;
  end if;
  update cab.people set org_id = p_org where id = p_person;
  return found;
end $$;

create or replace function public.cab_member_remove(p_member uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_member cab.members%rowtype;
begin
  select * into v_member from cab.members where id = p_member for update;
  if not found or v_member.role is null or not cab.has_org_role(v_member.org_id, array['science','core_admin']) then
    perform public.cab_fail('Нет права или назначение не найдено');
  end if;
  if v_member.role = 'core_admin' and not cab.has_org_role(v_member.org_id, array['core_admin']) then
    perform public.cab_fail('Доступ администратора CORE отзывает только CORE');
  end if;
  if v_member.person_id is null then
    delete from cab.members where id = p_member;
  else
    update cab.members set user_id = null, role = null, unit_id = null, invited_email = null,
      invitation_pending = false, invitation_sent_at = null where id = p_member;
  end if;
end $$;

-- Keep the roster before Auth cascades the account-only assignments.
create function cab.detach_account_from_roster()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update cab.members set user_id = null, role = null, unit_id = null, invited_email = null,
    invitation_pending = false, invitation_sent_at = null where user_id = old.id and person_id is not null;
  return old;
end $$;

create trigger cab_keep_roster_before_auth_delete before delete on auth.users
for each row execute function cab.detach_account_from_roster();

create function cab.prevent_linked_university_type_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.type <> 'university' and exists (select 1 from cab.orgs o where o.organization_id = old.id) then
    perform public.cab_fail('Тип подключённого вуза должен оставаться «Вуз»');
  end if;
  return new;
end $$;

create trigger cab_keep_linked_university_type before update of type on public.organizations
for each row when (old.type is distinct from new.type) execute function cab.prevent_linked_university_type_change();

drop policy people_read on cab.people;
create policy people_read on cab.people for select using (cab.can_read_person(id));

-- The registry may show an incomplete ORCID card. Reporting forms keep
-- searching for and accepting people with a name.
create or replace function public.cab_people(p_org uuid, p_q text default null, p_unit uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name, 'birth_year', birth_year, 'sex', sex,
           'degree', degree, 'orcid', orcid, 'academic_title', academic_title, 'scopus_author_id', scopus_author_id,
           'h_index', h_index, 'report_profile', report_profile,
           'unit_id', unit_id, 'unit_name', public.cab_unit_name(unit_id)) order by rk, full_name, birth_year), '[]')
  from (
    select pe.id, pe.full_name, pe.orcid,
           case when pe.org_id = p_org then pe.birth_year end as birth_year,
           case when pe.org_id = p_org then pe.sex end as sex,
           case when pe.org_id = p_org then pe.degree end as degree,
           case when pe.org_id = p_org then pe.academic_title end as academic_title,
           case when pe.org_id = p_org then pe.scopus_author_id end as scopus_author_id,
           case when pe.org_id = p_org then pe.h_index end as h_index,
           case when pe.org_id is not null and pe.org_id <> p_org then 'foreign'
                when pe.org_id is null and cab.person_shared_with_other_org(pe.id, p_org) then 'shared'
                else 'local' end as report_profile,
           cur.unit_id,
           case when p_unit is not null and cur.unit_id = p_unit then 0 else 1 end as rk
    from cab.people pe
    left join lateral (select ps.unit_id from cab.positions ps where ps.person_id = pe.id and ps.org_id = p_org
                         and cab.can_read_unit(ps.unit_id)
                       order by ps.year desc, ps.employment = 'main' desc limit 1) cur on true
    where cab.is_org_member(p_org) and cab.person_in_org(pe.id, p_org) and nullif(btrim(pe.full_name), '') is not null
      and (coalesce(p_q, '') = '' or pe.full_name ilike '%' || p_q || '%' or pe.orcid ilike '%' || p_q || '%')
    order by rk, pe.full_name, birth_year limit 30) q
$$;

create or replace function public.cab_person_name(p_person uuid, p_text text)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select p.full_name from cab.people p where p.id = p_person and (
    cab.is_org_member(p.org_id) or exists (
      select 1 from cab.members m where m.person_id = p.id and cab.is_org_member(m.org_id)
    )
  )), p_text)
$$;

create or replace function public.cab_person_upsert(p_org uuid, p jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare v_id uuid := nullif(p->>'person_id', '')::uuid;
        v_current cab.people%rowtype;
        v_next cab.people%rowtype;
begin
  if v_id is null then
    if coalesce(trim(p->>'full_name'), '') = '' then perform public.cab_fail('Укажите ФИО'); end if;
    insert into cab.people(org_id, full_name, birth_year, sex, degree, academic_title, scopus_author_id, orcid, h_index, is_student)
    values (p_org, trim(p->>'full_name'), nullif(p->>'birth_year', '')::int, nullif(p->>'sex', ''),
            coalesce(nullif(p->>'degree', ''), 'none'), nullif(trim(p->>'academic_title'), ''),
            nullif(trim(p->>'scopus_author_id'), ''), nullif(trim(p->>'orcid'), ''),
            nullif(p->>'h_index', '')::int, coalesce((p->>'is_student')::boolean, false))
    returning id into v_id;
  else
    if not cab.is_org_member(p_org) or not cab.person_in_org(v_id, p_org) then
      perform public.cab_fail('Выберите человека из своего вуза');
    end if;
    select * into v_current from cab.people where id = v_id;
    if not found or (v_current.org_id is not null and v_current.org_id <> p_org) then
      perform public.cab_fail('Учётные данные этой карточки ведёт другой вуз');
    end if;
    v_next := v_current;
    if p ? 'full_name' then
      v_next.full_name := coalesce(nullif(btrim(p->>'full_name'), ''), v_current.full_name);
      if p ? 'birth_year' then v_next.birth_year := nullif(p->>'birth_year', '')::int; end if;
      if p ? 'sex' then v_next.sex := nullif(p->>'sex', ''); end if;
      if p ? 'degree' then v_next.degree := coalesce(nullif(p->>'degree', ''), 'none'); end if;
      if p ? 'academic_title' then v_next.academic_title := nullif(btrim(p->>'academic_title'), ''); end if;
      if p ? 'scopus_author_id' then v_next.scopus_author_id := nullif(btrim(p->>'scopus_author_id'), ''); end if;
      if p ? 'orcid' then v_next.orcid := nullif(btrim(p->>'orcid'), ''); end if;
      if p ? 'h_index' then v_next.h_index := nullif(p->>'h_index', '')::int; end if;
    end if;
    if nullif(btrim(v_next.full_name), '') is null then perform public.cab_fail('Укажите ФИО для отчёта'); end if;
    if v_next is distinct from v_current then
      if (v_next.full_name, v_next.orcid) is distinct from (v_current.full_name, v_current.orcid)
          and cab.person_shared_with_other_org(v_id, p_org) then
        perform public.cab_fail('ФИО и ORCID общей карточки редактирует администратор CORE');
      end if;
      if v_current.org_id is null and not cab.claim_reporting_person(v_id, p_org) then
        perform public.cab_fail('Изменения не сохранены. Общую карточку учёного ведёт администратор CORE');
      end if;
      update cab.people set full_name = v_next.full_name, birth_year = v_next.birth_year, sex = v_next.sex,
        degree = v_next.degree, academic_title = v_next.academic_title, scopus_author_id = v_next.scopus_author_id,
        orcid = v_next.orcid, h_index = v_next.h_index where id = v_id;
      if not found then perform public.cab_fail('Нет права редактировать карточку учёного'); end if;
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.cab_me()
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'email', public.cab_user_email(auth.uid()),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
               'membership_id', m.id, 'role', m.role, 'org_id', m.org_id, 'org_name', o.name, 'org_short', o.short_name,
               'unit_id', coalesce(m.unit_id, root.id),
               'unit_name', coalesce(u.name_uz, root.name_uz),
               'unit_kind', coalesce(u.kind, 'university'))
             order by array_position(array['core_admin','science','leadership','head','kafedra'], m.role), u.name_uz, m.id)
      from cab.members m join cab.orgs o on o.id = m.org_id
      left join cab.units u on u.id = m.unit_id
      left join lateral (select r.id, r.name_uz from cab.units r
                         where r.org_id = m.org_id and r.parent_id is null and r.kind = 'university'
                         order by r.id limit 1) root on true
      where m.user_id = auth.uid() and m.role is not null and not m.invitation_pending), '[]'))
$$;

create or replace function public.cab_members(p_org uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'email', public.cab_user_email(m.user_id), 'role', m.role,
                                               'unit_id', m.unit_id, 'unit_name', public.cab_unit_name(m.unit_id))
                            order by m.role, public.cab_unit_name(m.unit_id), m.id), '[]')
  from cab.members m
  where m.org_id = p_org and m.role is not null and not m.invitation_pending
$$;

create or replace function public.cab_user_email(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select u.email from auth.users u where u.id = p_user and (
    p_user = auth.uid() or exists (
      select 1 from cab.members m where m.user_id = p_user and not m.invitation_pending
        and cab.has_org_role(m.org_id, array['science','core_admin'])
    )
  )
$$;

create function cab.require_core_admin()
returns void language plpgsql stable set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Требуются права администратора CORE' using errcode = '42501';
  end if;
end $$;

-- Runs under a CORE admin entry point and locks the catalog row to serialize
-- opening an existing cabinet for the first time.
create function cab.ensure_university(p_organization_id text, p_kind text default 'state',
  p_short_name text default null, p_region text default null)
returns uuid language plpgsql set search_path = '' as $$
declare v_catalog public.organizations%rowtype;
        v_org uuid;
begin
  select * into v_catalog from public.organizations where id = p_organization_id and type = 'university' for update;
  if not found then perform public.cab_fail('Вуз не найден в справочнике CORE'); end if;
  select id into v_org from cab.orgs where organization_id = v_catalog.id;
  if v_org is null then
    insert into cab.orgs(organization_id, name, short_name, kind, region)
    values (v_catalog.id, v_catalog.name, p_short_name, p_kind, p_region)
    returning id into v_org;
  end if;
  if not exists (select 1 from cab.units where org_id = v_org and parent_id is null and kind = 'university') then
    insert into cab.units(org_id, kind, name_uz, name_ru)
    values (v_org, 'university', coalesce(v_catalog.name_uz, v_catalog.name), v_catalog.name_ru);
  end if;
  return v_org;
end $$;

create function public.core_admin_universities()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform cab.require_core_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', o.id, 'name', coalesce(o.name_ru, o.name),
      'country', o.country, 'cabinet_id', c.id) order by coalesce(o.name_ru, o.name), o.id)
    from public.organizations o left join cab.orgs c on c.organization_id = o.id where o.type = 'university'
  ), '[]'::jsonb);
end $$;

create function public.core_admin_university(p_organization_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_org uuid;
        v_university jsonb;
begin
  perform cab.require_core_admin();
  select c.id, jsonb_build_object('id', o.id, 'name', coalesce(o.name_ru, o.name), 'country', o.country, 'cabinet_id', c.id)
  into v_org, v_university
  from public.organizations o left join cab.orgs c on c.organization_id = o.id
  where o.id = p_organization_id and o.type = 'university';
  if not found then perform public.cab_fail('Вуз не найден в справочнике CORE'); end if;
  return jsonb_build_object('university', v_university,
    'leaders', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'full_name', coalesce(p.full_name, pr.name),
        'email', u.email, 'job_title', m.job_title, 'pending', m.invitation_pending,
        'sent_at', m.invitation_sent_at) order by m.created_at desc, m.id)
      from cab.members m join auth.users u on u.id = m.user_id
      left join cab.people p on p.id = m.person_id left join public.profiles pr on pr.user_id = u.id
      where m.org_id = v_org and m.role = 'leadership'
    ), '[]'::jsonb),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'orcid', p.orcid)
        order by coalesce(p.full_name, p.orcid), p.id)
      from cab.people p
      where nullif(btrim(p.orcid), '') is not null and
        (p.org_id = v_org or exists (select 1 from cab.members m where m.org_id = v_org and m.person_id = p.id))
    ), '[]'::jsonb)
  );
end $$;

create function public.core_admin_university_create(p_name text, p_country text, p_kind text, p_short_name text, p_region text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_name text := nullif(regexp_replace(btrim(p_name), '[[:space:]]+', ' ', 'g'), '');
        v_country text := nullif(upper(btrim(p_country)), '');
        v_id text;
begin
  perform cab.require_core_admin();
  if v_name is null or char_length(v_name) > 200 then perform public.cab_fail('Укажите название вуза до 200 символов'); end if;
  if v_country is not null and v_country !~ '^[A-Z]{2}$' then perform public.cab_fail('Укажите двухбуквенный код страны'); end if;
  if p_kind is null or p_kind not in ('state','private') then perform public.cab_fail('Выберите тип вуза'); end if;
  if char_length(btrim(p_short_name)) > 120 or char_length(btrim(p_region)) > 120 then
    perform public.cab_fail('Краткое название и регион должны быть не длиннее 120 символов');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('core.university:' || lower(v_name), 0));
  if exists (select 1 from public.organizations o where o.type = 'university'
    and (v_country is null or o.country is null or upper(o.country) = v_country)
    and lower(v_name) in (lower(btrim(o.name)), lower(btrim(o.name_ru)), lower(btrim(o.name_en)), lower(btrim(o.name_uz)))) then
    perform public.cab_fail('Вуз с таким названием уже есть в справочнике');
  end if;

  insert into public.organizations(type, name, country) values ('university', v_name, v_country) returning id into v_id;
  perform cab.ensure_university(v_id, p_kind, nullif(btrim(p_short_name), ''), nullif(btrim(p_region), ''));
  return v_id;
end $$;

create function public.core_admin_university_rename_person(p_organization_id text, p_person_id uuid, p_full_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
        v_name text := nullif(regexp_replace(btrim(p_full_name), '[[:space:]]+', ' ', 'g'), '');
begin
  perform cab.require_core_admin();
  if v_name is null or char_length(v_name) > 200 then perform public.cab_fail('Укажите ФИО учёного до 200 символов'); end if;
  select c.id into v_org from cab.orgs c join public.organizations o on o.id = c.organization_id
  where o.id = p_organization_id and o.type = 'university';
  if not found or not cab.person_in_org(p_person_id, v_org) then
    perform public.cab_fail('Учёный не найден в списке этого вуза');
  end if;
  update cab.people p set full_name = v_name where p.id = p_person_id and nullif(btrim(p.orcid), '') is not null;
  if not found then perform public.cab_fail('Учёный не найден в списке этого вуза'); end if;
end $$;

-- A confirmed profile is the proof that an account and an ORCID refer to one person.
-- Retire only a provisional invitation card that no report references.
create function cab.resolve_orcid_person(p_orcid text, p_name text)
returns table(person_id uuid, created boolean) language plpgsql set search_path = '' as $$
declare v_matches uuid[];
        v_card cab.people%rowtype;
        v_account cab.people%rowtype;
        v_user uuid;
        v_name text;
        v_auth_user uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('core.orcid:' || p_orcid, 0));
  select p.user_id into v_user from public.profiles p where p.orcid = p_orcid and p.orcid_confirmed for share;
  if v_user is not null then
    perform pg_advisory_xact_lock(hashtextextended('core.person:' || v_user::text, 0));
    select * into v_account from cab.people p where p.auth_user_id = v_user for update;
  end if;

  select array_agg(p.id order by p.id) into v_matches from cab.people p where upper(btrim(p.orcid)) = p_orcid;
  if cardinality(v_matches) > 1 then
    perform public.cab_fail('ORCID ' || p_orcid || ' уже указан у нескольких людей. Сначала проверьте эти карточки.');
  end if;
  select * into v_card from cab.people p where p.id = v_matches[1] for update;
  if v_card.auth_user_id is not null and v_user is not null and v_card.auth_user_id <> v_user then
    perform public.cab_fail('Этот ORCID уже связан с другим аккаунтом');
  end if;
  if v_account.orcid is not null and upper(btrim(v_account.orcid)) <> p_orcid then
    perform public.cab_fail('У аккаунта уже есть карточка с другим ORCID. Сначала проверьте карточки.');
  end if;

  if v_card.id is null and v_account.id is null then
    insert into cab.people(full_name, orcid, auth_user_id) values (p_name, p_orcid, v_user)
    returning id into person_id;
    created := true;
    return next;
    return;
  end if;

  if v_card.id is not null and v_account.id is not null and v_card.id <> v_account.id then
    if v_account.org_id is not null or v_account.orcid is not null
      or exists (select 1 from cab.positions p where p.person_id = v_account.id)
      or exists (select 1 from cab.publication_authors a where a.person_id = v_account.id)
      or exists (select 1 from cab.projects p where p.leader_person_id = v_account.id)
      or exists (select 1 from cab.project_members m where m.person_id = v_account.id)
      or exists (select 1 from cab.candidates c where v_account.id in (c.person_id, c.supervisor_person_id))
      or exists (select 1 from cab.councils c where c.chair_person_id = v_account.id)
      or exists (select 1 from cab.defenses d where d.person_id = v_account.id)
      or exists (
        select 1 from cab.members src join cab.members dst on src.org_id = dst.org_id
        where src.person_id = v_account.id and dst.person_id = v_card.id and src.role is not null and dst.role is not null
      ) then
      perform public.cab_fail('У обеих карточек уже есть данные отчётности или права. Сначала проверьте карточки.');
    end if;

    -- If both cards belong to one university, keep the assignment UUID and
    -- discard only a duplicate roster link, never a role or an invitation.
    delete from cab.members src using cab.members dst
    where src.person_id = v_account.id and dst.person_id = v_card.id and src.org_id = dst.org_id and src.role is null;
    delete from cab.members dst using cab.members src
    where src.person_id = v_account.id and dst.person_id = v_card.id and src.org_id = dst.org_id and dst.role is null;
    update cab.members m set person_id = v_card.id where m.person_id = v_account.id;
    delete from cab.people p where p.id = v_account.id;
  end if;

  person_id := coalesce(v_card.id, v_account.id);
  v_name := coalesce(nullif(btrim(v_card.full_name), ''), nullif(btrim(v_account.full_name), ''), p_name);
  v_auth_user := coalesce(v_card.auth_user_id, v_user);
  update cab.people p set orcid = p_orcid, full_name = v_name, auth_user_id = v_auth_user
  where p.id = person_id and (p.orcid, p.full_name, p.auth_user_id) is distinct from (p_orcid, v_name, v_auth_user);
  created := false;
  return next;
end $$;

create function public.core_admin_university_import(p_organization_id text, p_people jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
        v_row jsonb;
        v_orcid text;
        v_name text;
        v_person uuid;
        v_is_new boolean;
        v_created int := 0;
        v_linked int := 0;
        v_already int := 0;
begin
  perform cab.require_core_admin();
  if jsonb_typeof(p_people) is distinct from 'array' then perform public.cab_fail('Передайте список ORCID'); end if;
  if jsonb_array_length(p_people) not between 1 and 200 then perform public.cab_fail('Укажите от 1 до 200 ORCID'); end if;
  v_org := cab.ensure_university(p_organization_id);

  -- Consistent lock order also covers simultaneous imports into different universities.
  for v_row in select value from jsonb_array_elements(p_people) order by upper(btrim(value->>'orcid'))
  loop
    v_orcid := upper(btrim(v_row->>'orcid'));
    v_name := nullif(btrim(v_row->>'full_name'), '');
    if not public.orcid_valid(v_orcid) then perform public.cab_fail('Некорректный ORCID: ' || coalesce(v_orcid, 'пусто')); end if;
    if char_length(v_name) > 200 then perform public.cab_fail('ФИО должно быть не длиннее 200 символов'); end if;

    select r.person_id, r.created into v_person, v_is_new from cab.resolve_orcid_person(v_orcid, v_name) r;
    if cab.person_in_org(v_person, v_org) then
      v_already := v_already + 1;
    else
      insert into cab.members(org_id, person_id) values (v_org, v_person);
      if v_is_new then v_created := v_created + 1; else v_linked := v_linked + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('created', v_created, 'linked', v_linked, 'already_linked', v_already);
end $$;

create function public.core_admin_university_invite(p_organization_id text, p_user_id uuid, p_full_name text,
  p_email text, p_job_title text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
        v_name text := nullif(btrim(p_full_name), '');
        v_email text := nullif(lower(btrim(p_email)), '');
        v_title text := nullif(btrim(p_job_title), '');
        v_person uuid;
        v_orcid text;
        v_member cab.members%rowtype;
begin
  perform cab.require_core_admin();
  if v_name is null or char_length(v_name) > 200 then perform public.cab_fail('Укажите ФИО руководителя до 200 символов'); end if;
  if v_title is null or char_length(v_title) > 200 then perform public.cab_fail('Укажите должность руководителя до 200 символов'); end if;
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    perform public.cab_fail('Укажите корректный рабочий email');
  end if;
  if not exists (select 1 from auth.users where id = p_user_id and lower(email) = v_email) then
    perform public.cab_fail('Аккаунт приглашения не совпадает с указанной почтой');
  end if;
  v_org := cab.ensure_university(p_organization_id);

  select p.orcid into v_orcid from public.profiles p where p.user_id = p_user_id and p.orcid_confirmed for share;
  if v_orcid is not null then
    select r.person_id into v_person from cab.resolve_orcid_person(v_orcid, v_name) r;
  else
    perform pg_advisory_xact_lock(hashtextextended('core.person:' || p_user_id::text, 0));
    select id into v_person from cab.people where auth_user_id = p_user_id;
    if v_person is null then
      insert into cab.people(full_name, auth_user_id) values (v_name, p_user_id) returning id into v_person;
    else
      update cab.people set full_name = v_name where id = v_person and nullif(btrim(full_name), '') is null;
    end if;
  end if;

  select * into v_member from cab.members
    where org_id = v_org and user_id = p_user_id and role = 'leadership' and unit_id is null
    order by invitation_pending, created_at, id limit 1;
  if v_member.id is null then
    update cab.members set user_id = p_user_id, role = 'leadership', job_title = v_title,
           invited_email = v_email, invitation_pending = true
    where org_id = v_org and person_id = v_person and role is null
    returning * into v_member;
    if not found then
      insert into cab.members(org_id, user_id, person_id, role, job_title, invited_email, invitation_pending)
      values (v_org, p_user_id, v_person, 'leadership', v_title, v_email, true)
      returning * into v_member;
    end if;
  else
    -- Keep the existing assignment UUID when adding its roster association.
    delete from cab.members
    where org_id = v_org and person_id = v_person and role is null and id <> v_member.id;
    update cab.members set job_title = v_title, invited_email = v_email,
      person_id = case when exists (select 1 from cab.members m
        where m.org_id = v_org and m.person_id = v_person and m.id <> v_member.id)
        then person_id else v_person end
    where id = v_member.id;
  end if;
  return v_member.id;
end $$;

create function public.core_admin_university_invitation_sent(p_member_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform cab.require_core_admin();
  update cab.members set invitation_sent_at = now()
    where id = p_member_id and role = 'leadership' and invited_email is not null;
  if not found then perform public.cab_fail('Приглашение не найдено'); end if;
end $$;

create function public.cab_accept_invitation(p_member uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  update cab.members m set invitation_pending = false
  from auth.users u
  where m.id = p_member and m.user_id = auth.uid() and m.user_id = u.id and m.role = 'leadership'
    and m.invited_email = lower(u.email) and u.email_confirmed_at is not null
  returning m.id into v_id;
  if v_id is null then perform public.cab_fail('Приглашение больше не действует для этого аккаунта'); end if;
  return v_id;
end $$;

-- Available only to the backend mail client. Returns the same sender
-- configuration that CORE already uses for notifications.
create function public.core_university_mail_settings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'api_key', (select decrypted_secret from vault.decrypted_secrets where name = 'resend_api_key' limit 1),
    'from', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'mail_from' limit 1),
      'CORE <noreply@coredata.uz>')
  )
$$;

revoke all on function cab.person_in_org(uuid, uuid), cab.can_read_person(uuid),
  cab.person_shared_with_other_org(uuid, uuid), cab.claim_reporting_person(uuid, uuid) from public, anon;
grant execute on function cab.person_in_org(uuid, uuid), cab.can_read_person(uuid),
  cab.person_shared_with_other_org(uuid, uuid), cab.claim_reporting_person(uuid, uuid) to authenticated;
revoke all on function cab.require_core_admin(), cab.ensure_university(text, text, text, text),
  cab.detach_account_from_roster(), cab.prevent_linked_university_type_change(), cab.resolve_orcid_person(text, text)
  from public, anon, authenticated;

revoke all on function public.core_admin_universities(), public.core_admin_university(text),
  public.core_admin_university_create(text, text, text, text, text), public.core_admin_university_import(text, jsonb),
  public.core_admin_university_rename_person(text, uuid, text),
  public.core_admin_university_invite(text, uuid, text, text, text),
  public.core_admin_university_invitation_sent(uuid), public.cab_accept_invitation(uuid) from public, anon;
grant execute on function public.core_admin_universities(), public.core_admin_university(text),
  public.core_admin_university_create(text, text, text, text, text), public.core_admin_university_import(text, jsonb),
  public.core_admin_university_rename_person(text, uuid, text),
  public.core_admin_university_invite(text, uuid, text, text, text),
  public.core_admin_university_invitation_sent(uuid), public.cab_accept_invitation(uuid) to authenticated;
revoke all on function public.core_university_mail_settings() from public, anon, authenticated;
grant execute on function public.core_university_mail_settings() to service_role;

commit;
