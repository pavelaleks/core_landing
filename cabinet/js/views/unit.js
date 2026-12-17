// Экраны подразделения: обзор и статус, реестры, показатели, проверка и отправка.
import { h, frag, fmtNum, fmtDate, fmtDateTime, nWord, plural, daysLeft, pill, STATUS, toast, drawer, closeLayer, confirmDialog, busy } from '../ui.js';
import { rpc } from '../api.js';
import { ENTITIES, ENTITY_ORDER } from '../entities.js';
import { buildForm } from '../forms.js';
import { S, unitPath, reload, rerenderSidebar } from '../app.js';
import { downloadHisobot } from '../export.js';

const ENT_LABEL = { staff: 'Штат', publications: 'Публикации', candidates: 'Докторанты', implementations: 'Внедрения',
  projects: 'Проекты', metrics: 'Показатели', defenses: 'Защиты', ip_assets: 'Патенты', partners: 'Партнёры', student_awards: 'Награды' };

async function loadUnit(unit, year, withChecks = true) {
  const [ov, issues] = await busy(Promise.all([
    rpc('cab_unit_overview', { p_unit: unit, p_year: year }),
    withChecks ? rpc('cab_checks', { p_unit: unit, p_year: year }) : Promise.resolve(null),
  ]));
  if (issues) {
    const per = {};
    for (const i of issues) per[i.entity] = per[i.entity] === 'e' || i.severity === 'error' ? 'e' : 'w';
    S.counts = { unit, data: ov.counts, issues: per, errors: issues.filter(i => i.severity === 'error').length };
    ov.issues = { errors: S.counts.errors, warnings: issues.length - S.counts.errors, list: issues };
  }
  return ov;
}

const role = () => S.role.role;
const isSci = () => ['science', 'core_admin'].includes(role());

function crumbs(ov) {
  if (role() === 'kafedra') return null;
  const u = S.unitsById[ov.unit.id];
  return h('div', { class: 'crumbs' },
    h('a', { href: `#/board/${S.role.unit_id}/${ov.year}` }, 'Кампания отчётов'), '›',
    S.unitsById[u?.parent_id] ? [h('span', null, S.unitsById[u.parent_id].name), '›'] : null,
    h('span', null, ov.unit.name));
}

// ---------------------------------------------------------------- переходы статуса
async function transition(ov, to) {
  const sub = ov.submission;
  const cfg = {
    submitted: { title: 'Отправить отчёт?', text: `Отчёт уйдёт декану на визу. Пока его не вернут, кафедра не сможет вносить изменения за ${ov.year} год.`, ok: 'Отправить' },
    endorsed: { title: 'Завизировать отчёт?', text: 'Отчёт уйдёт в научный отдел на приём.', ok: 'Завизировать' },
    accepted: { title: 'Принять отчёт?', text: 'Формы кафедры будут зафиксированы снимком на сегодня. Вернуть отчёт можно и после приёма.', ok: 'Принять' },
    returned: { title: 'Вернуть на доработку', text: 'Кафедра увидит замечание на главной странице и сможет снова вносить изменения.', ok: 'Вернуть', danger: true, withText: 'Что нужно исправить', required: true },
  }[to];
  const res = await confirmDialog(cfg);
  if (!res) return;
  try {
    await busy(rpc('cab_transition', { p_submission: sub.id, p_to: to, p_comment: res.text || null }));
    toast({ submitted: 'Отчёт отправлен', endorsed: 'Отчёт завизирован', accepted: 'Отчёт принят', returned: 'Отчёт возвращён кафедре' }[to], 'good');
    const home = unitPath(ov.unit.id, ov.year);
    if (to === 'submitted' && location.hash !== home) location.hash = home;   // hashchange сам перерисует
    else reload();
  } catch (e) { toast(e.message, 'bad'); }
}

function workflowActions(ov) {
  const st = ov.submission?.status;
  const out = [];
  if (!ov.submission) return out;
  if (role() === 'head' && st === 'submitted') {
    out.push(h('button', { class: 'btn primary', onclick: () => transition(ov, 'endorsed') }, 'Завизировать'));
    out.push(h('button', { class: 'btn danger', onclick: () => transition(ov, 'returned') }, 'Вернуть с замечанием'));
  }
  if (isSci() && ['submitted', 'endorsed'].includes(st)) {
    out.push(h('button', { class: 'btn primary', onclick: () => transition(ov, 'accepted') }, 'Принять отчёт'));
    out.push(h('button', { class: 'btn danger', onclick: () => transition(ov, 'returned') }, 'Вернуть с замечанием'));
  }
  if (isSci() && st === 'accepted') out.push(h('button', { class: 'btn danger', onclick: () => transition(ov, 'returned') }, 'Вернуть на доработку'));
  return out;
}

function stepper(ov) {
  const s = ov.submission || {};
  const st = s.status || 'not_started';
  const order = ['filling', 'submitted', 'endorsed', 'accepted'];
  const reached = st === 'returned' ? 0 : Math.max(0, order.indexOf(st === 'not_started' ? 'filling' : st));
  // после возврата и повторной отправки старые виза и приём не в счёт
  const after = t => t && s.submitted_at && t >= s.submitted_at && st !== 'returned';
  const steps = [
    ['Заполнение', st === 'returned' ? 'возвращён на доработку' : st === 'not_started' ? 'не начато' : 'кафедра вносит данные'],
    ['Отправлен', s.submitted_at && st !== 'returned' ? fmtDateTime(s.submitted_at) : 'кафедрой'],
    ['Виза декана', after(s.endorsed_at) ? fmtDateTime(s.endorsed_at) : 'можно принять и без визы'],
    ['Принят', after(s.accepted_at) ? fmtDateTime(s.accepted_at) : 'научным отделом'],
  ];
  return h('div', { class: 'stepper', role: 'list', 'aria-label': 'Этапы отчёта' }, steps.map(([n, d], i) => {
    const cls = st === 'returned' && i === 0 ? 'bad' : i < reached || (i === reached && st === 'accepted') ? 'done' : i === reached ? 'now' : '';
    return h('div', { class: `step ${cls}`, role: 'listitem', 'aria-current': i === reached ? 'step' : null }, h('div', { class: 'bar' }), h('div', { class: 'n' }, n), h('div', { class: 'd' }, d));
  }));
}

function nextStep(ov) {
  const st = ov.submission?.status || 'not_started';
  const e = ov.issues?.errors || 0;
  const mine = role() === 'kafedra';
  if (!ov.submission) return [h('h3', null, 'Кампания не открыта'), h('p', { class: 'muted' }, `Научный отдел ещё не открыл сбор отчётов за ${ov.year} год. Данные можно вносить заранее.`)];
  if (st === 'accepted') return [h('h3', null, 'Отчёт принят'), h('p', { class: 'muted' }, 'Формы зафиксированы. Скачайте «Hisobot ilova» для архива.')];
  if (st === 'submitted' || st === 'endorsed') return [h('h3', null, st === 'submitted' ? 'Ждёт визы декана' : 'Ждёт приёма научным отделом'),
    h('p', { class: 'muted' }, mine ? 'Правка закрыта, пока отчёт не вернут. Если нашли ошибку — попросите вернуть отчёт.' : 'Проверьте реестры кафедры и примите решение.')];
  if (!mine && !isSci()) return [h('h3', null, 'Кафедра заполняет отчёт'), h('p', { class: 'muted' }, e ? `В проверке ${nWord(e, 'ошибка', 'ошибки', 'ошибок')}.` : 'Ошибок в проверке нет.')];
  return [h('h3', null, e ? `Исправьте ${nWord(e, 'ошибку', 'ошибки', 'ошибок')}` : 'Можно отправлять'),
    h('p', { class: 'muted' }, e ? 'Отчёт с ошибками не отправится. Каждая ошибка ведёт к записи, которую нужно поправить.' : `Предупреждений: ${ov.issues?.warnings || 0}. Посмотрите их перед отправкой.`),
    h('a', { class: 'btn primary', href: unitPath(ov.unit.id, ov.year, 'checks') }, e ? 'К ошибкам' : 'Проверить и отправить')];
}

// ---------------------------------------------------------------- обзор
export async function overviewView({ unit, year }) {
  const ov = await loadUnit(unit, year);
  rerenderSidebar({ unit, year, part: '' });
  const sub = ov.submission;
  const left = daysLeft(ov.campaign?.deadline);
  const open = (sub?.comments || []).filter(c => !c.resolved_at);
  const prev = ov.counts_prev;
  const cards = [...ENTITY_ORDER, 'metrics'].map(k => {
    const d = ENTITIES[k] || { title: 'Показатели', forms: 'формы 1, 14, 18' };
    const n = ov.counts[k];
    const flag = S.counts?.issues?.[k];
    const sub2 = k === 'metrics' ? `из ${ov.counts.metrics_total}` : (prev[k] ? `в ${year - 1}: ${fmtNum(prev[k])}` : '');
    return h('a', { class: 'card reg', href: unitPath(unit, year, k) },
      h('div', { class: 'top-line' }, h('span', { class: 'name' }, d.title), h('span', { class: 'forms' }, d.forms)),
      h('div', { class: 'cnt num' }, fmtNum(n), ' ', h('small', null, sub2)),
      h('div', { class: 'issues' },
        flag === 'e' ? h('span', { class: 'flag e' }, 'есть ошибки') : flag === 'w' ? h('span', { class: 'flag w' }, 'есть предупреждения') : null,
        k === 'staff' && !n && prev.staff && ov.can_write ? h('span', { class: 'small', style: { color: 'var(--accent-ink)' } }, `перенести ${prev.staff} из ${year - 1} →`) : null));
  });
  return h('div', { class: 'page' },
    crumbs(ov),
    h('div', { class: 'head-row' },
      h('div', null, h('h1', null, ov.unit.name), h('div', { class: 'muted' }, [ov.unit.parent, `научный отчёт за ${year} год`].filter(Boolean).join(' · '))),
      h('div', { class: 'actions' }, ...workflowActions(ov),
        h('button', { class: 'btn', onclick: () => downloadHisobot(unit, year) }, 'Скачать Hisobot ilova'))),
    open.length ? h('div', { class: 'banner ' + (['returned', 'filling'].includes(sub?.status) ? 'bad' : 'info'), role: 'alert' }, h('div', null,
      h('div', { class: 't' }, ['returned', 'filling'].includes(sub?.status)
        ? `Отчёт возвращён: ${nWord(open.length, 'замечание', 'замечания', 'замечаний')}`
        : `Открытые замечания: ${open.length}`),
      open.map(c => h('div', { class: 'comment' }, h('div', null, c.body), h('div', { class: 'meta' }, `${c.author || 'проверяющий'} · ${fmtDateTime(c.at)}`),
        ov.can_write ? h('button', { class: 'btn ghost sm', onclick: async () => { await rpc('cab_comment_resolve', { p_comment: c.id }); toast('Отмечено как исправленное'); reload(); } }, 'Исправлено') : null)))) : null,
    h('div', { class: 'two' },
      h('div', { class: 'card pad' },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', gap: '12px', flexWrap: 'wrap' } },
          sub ? pill(sub.status) : h('span', { class: 'pill' }, h('i'), 'Кампания не открыта'),
          ov.campaign?.deadline ? h('span', { class: 'small ' + (left !== null && left < 7 && !['submitted', 'endorsed', 'accepted'].includes(sub?.status) ? '' : 'muted'),
            style: left !== null && left < 7 && !['submitted', 'endorsed', 'accepted'].includes(sub?.status) ? { color: 'var(--bad-ink)', fontWeight: 600 } : null },
            `Срок сдачи — ${fmtDate(ov.campaign.deadline)}`, left !== null && left >= 0 ? ` · ${nWord(left, 'день', 'дня', 'дней')}` : left !== null ? ' · срок прошёл' : '') : null),
        stepper(ov)),
      h('div', { class: 'card pad' }, nextStep(ov))),
    h('h2', { style: { margin: '8px 0 10px' } }, 'Реестры кафедры'),
    h('div', { class: 'grid-reg' }, cards));
}

// ---------------------------------------------------------------- реестр
export async function registryView(entity, { unit, year, query }) {
  const def = ENTITIES[entity];
  const [rows, ov, cands] = await busy(Promise.all([
    rpc('cab_list', { p_entity: entity, p_unit: unit, p_year: year }),
    loadUnit(unit, year),
    entity === 'defenses' ? rpc('cab_list', { p_entity: 'candidates', p_unit: unit, p_year: year }) : Promise.resolve([]),
  ]));
  rerenderSidebar({ unit, year, part: entity });
  const issuesById = {};
  for (const i of ov.issues?.list || []) if (i.entity === entity && i.entity_id) (issuesById[i.entity_id] ||= []).push(i);
  const general = (ov.issues?.list || []).filter(i => i.entity === entity && !i.entity_id);
  const ctx = { unit, year, orgId: S.role.org_id, unitName: ov.unit.name, units: S.units, unitsById: S.unitsById, candidates: cands };
  const canWrite = ov.can_write;

  const open = row => {
    const ro = !canWrite || !!(row && def.readonly && def.readonly(row));   // новая запись всегда своя
    const form = buildForm(def, row || def.blank(), { ...ctx, readOnly: ro });
    const save = h('button', { class: 'btn primary', onclick: async () => {
      const v = form.validate();
      if (v.errors) { toast(`Исправьте ${nWord(v.errors, 'поле', 'поля', 'полей')}`, 'bad'); return; }
      save.disabled = true;
      try {
        await busy(rpc('cab_save', { p_entity: entity, p_unit: unit, p_year: year, p: form.collect() }));
        toast(v.warnings ? `Сохранено. Предупреждений: ${v.warnings}` : 'Сохранено', 'good');
        closeLayer(); reload();
      } catch (e) { toast(e.message, 'bad'); save.disabled = false; }
    } }, row ? 'Сохранить' : 'Добавить');
    const del = row && !ro ? h('button', { class: 'btn danger', onclick: async () => {
      const ok = await confirmDialog({ title: `Удалить запись?`, text: entity === 'staff' ? 'Сотрудник уйдёт из штата этого года. Его публикации и карточка в базе вуза останутся.' : 'Запись удалится из реестра кафедры.', ok: 'Удалить', danger: true });
      if (!ok) return;
      try { await busy(rpc('cab_delete', { p_entity: entity, p_unit: unit, p_id: row.id })); toast('Удалено'); closeLayer(); reload(); }
      catch (e) { toast(e.message, 'bad'); }
    } }, 'Удалить') : null;
    const rowIssues = row ? issuesById[row.id] || [] : [];
    drawer({
      title: row ? (ro ? def.title : `Изменить: ${def.one}`) : `Новая запись: ${def.one}`,
      subtitle: ro && row && def.readonly && def.readonly(row) ? `Внесла кафедра «${row.owner_unit}» — правит она` : ro ? 'Только просмотр' : `${ov.unit.name} · ${year}`,
      body: frag(rowIssues.length ? h('div', { class: 'banner ' + (rowIssues.some(i => i.severity === 'error') ? 'bad' : 'warn') },
        h('div', null, rowIssues.map(i => h('p', null, i.message)))) : null, form.node),
      footer: ro ? h('button', { class: 'btn', onclick: closeLayer }, 'Закрыть') : frag(save, h('button', { class: 'btn', onclick: closeLayer }, 'Отмена'), h('span', { class: 'sp' }), del),
    });
  };

  const search = h('input', { class: 'search', type: 'search', placeholder: `Поиск: ${def.title.toLowerCase()}`, 'aria-label': 'Поиск' });
  const tbody = h('tbody');
  const fill = () => {
    const q = search.value.trim().toLowerCase();
    tbody.replaceChildren(...rows.filter(r => !q || def.search(r).toLowerCase().includes(q)).map(r => {
      const iss = issuesById[r.id] || [];
      const tr = h('tr', { tabindex: 0, onclick: () => open(r), onkeydown: e => { if (e.key === 'Enter') open(r); } },
        def.columns.map(c => h('td', { class: c.cls || '' }, c.v(r))),
        h('td', { class: 'nowrap' }, iss.some(i => i.severity === 'error') ? h('span', { class: 'flag e', title: iss.map(i => i.message).join('\n') }, 'ошибка')
          : iss.length ? h('span', { class: 'flag w', title: iss.map(i => i.message).join('\n') }, 'проверить') : ''));
      return tr;
    }));
  };
  search.addEventListener('input', fill);
  fill();

  const prevStaff = ov.counts_prev.staff;
  const carry = entity === 'staff' && canWrite && prevStaff && !rows.length
    ? h('button', { class: 'btn primary', onclick: async () => {
        try { const n = await busy(rpc('cab_carry_staff', { p_unit: unit, p_year: year })); toast(`Перенесено: ${nWord(n, 'сотрудник', 'сотрудника', 'сотрудников')}. Уберите уволившихся и добавьте новых`, 'good'); reload(); }
        catch (e) { toast(e.message, 'bad'); }
      } }, `Перенести штат ${year - 1} года (${prevStaff})`) : null;
  const addBtn = canWrite ? h('button', { class: carry ? 'btn' : 'btn primary', onclick: () => open(null) }, '+ Добавить') : null;

  const body = rows.length
    ? h('div', { class: 'card' }, h('div', { class: 'tbl-wrap' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, def.columns.map(c => h('th', { class: c.cls?.includes('r') ? 'r' : '' }, c.l)), h('th', null, h('span', { class: 'sr' }, 'Проверка')))),
        tbody)))
    : h('div', { class: 'card' }, h('div', { class: 'empty' },
        h('h3', null, `Записей за ${year} год пока нет`),
        h('p', null, entity === 'staff' && prevStaff ? `В ${year - 1} году в штате было ${nWord(prevStaff, 'человек', 'человека', 'человек')}. Перенесите штат и поправьте изменения — это быстрее, чем вводить заново.` : 'Если за год таких результатов не было, оставьте реестр пустым — в форме будет «мавжуд эмас».'),
        h('div', { class: 'actions' }, carry, addBtn)));

  const page = h('div', { class: 'page' },
    crumbs(ov),
    h('div', { class: 'head-row' },
      h('div', null, h('h1', null, def.title, ' ', h('span', { class: 'muted num', style: { fontWeight: 500 } }, rows.length || '')), h('p', { class: 'lead', style: { marginBottom: 0 } }, def.about)),
      h('div', { class: 'actions' }, h('span', { class: 'tag' }, def.forms), rows.length ? carry : null, rows.length ? addBtn : null)),
    !canWrite && ov.submission && ['submitted', 'endorsed', 'accepted'].includes(ov.submission.status) && role() === 'kafedra'
      ? h('div', { class: 'banner info' }, h('div', null, h('div', { class: 't' }, 'Отчёт отправлен — правка закрыта'), h('p', null, 'Если нужно что-то исправить, попросите научный отдел вернуть отчёт.'))) : null,
    general.map(i => h('div', { class: 'banner ' + (i.severity === 'error' ? 'bad' : 'warn') }, h('div', null, i.message))),
    rows.length ? h('div', { class: 'toolbar' }, search) : null,
    body);
  const target = query.get('open');
  if (target) {
    history.replaceState(null, '', location.hash.split('?')[0]);   // после сохранения карточка не должна открываться снова
    const r = rows.find(x => x.id === target);
    if (r) setTimeout(() => open(r), 60);
  }
  return page;
}

// ---------------------------------------------------------------- показатели
export async function metricsView({ unit, year }) {
  const [list, ov] = await busy(Promise.all([rpc('cab_list', { p_entity: 'metrics', p_unit: unit, p_year: year }), loadUnit(unit, year)]));
  rerenderSidebar({ unit, year, part: 'metrics' });
  const inputs = {};
  const save = h('button', { class: 'btn primary', disabled: !ov.can_write, onclick: async () => {
    const values = {};
    for (const m of list) {
      const v = inputs[m.key].value.trim().replace(',', '.').replace(/\s/g, '');
      if (v !== '' && (Number.isNaN(Number(v)) || Number(v) < 0)) { toast(`«${m.label}»: нужно неотрицательное число`, 'bad'); inputs[m.key].focus(); return; }
      if (String(m.value ?? '') !== v && !(m.value !== null && Number(m.value) === Number(v) && v !== '')) values[m.key] = v;
    }
    if (!Object.keys(values).length) { toast('Изменений нет'); return; }
    try { await busy(rpc('cab_metrics_save', { p_unit: unit, p_year: year, p_values: values })); toast('Показатели сохранены', 'good'); reload(); }
    catch (e) { toast(e.message, 'bad'); }
  } }, 'Сохранить');
  const tbody = h('tbody', null, list.map(m => {
    const inp = h('input', { class: 'inp num', style: { width: '140px', textAlign: 'right' }, inputmode: 'decimal', value: m.value != null ? Number(m.value) : '', disabled: !ov.can_write, 'aria-label': m.label });
    inputs[m.key] = inp;
    return h('tr', { class: 'ro' },
      h('td', null, m.label, h('span', { class: 'sub' }, `форма ${m.form}, колонка ${m.col}`)),
      h('td', { class: 'r' }, inp),
      h('td', { class: 'r num muted' }, m.unit),
      h('td', { class: 'r num muted' }, m.prev != null ? fmtNum(m.prev) : '—'));
  }));
  return h('div', { class: 'page' },
    crumbs(ov),
    h('div', { class: 'head-row' },
      h('div', null, h('h1', null, 'Показатели'), h('p', { class: 'lead', style: { marginBottom: 0 } },
        'Числа, которых нет в реестрах: контингент студентов, лаборатории, кружки. Остальное в формах кабинет считает сам. Пустой показатель в выгрузке будет отмечен жёлтым.')),
      h('div', { class: 'actions' }, save)),
    h('div', { class: 'card' }, h('div', { class: 'tbl-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Показатель'), h('th', { class: 'r' }, `${year}`), h('th', { class: 'r' }, 'ед.'), h('th', { class: 'r' }, `${year - 1}`))), tbody))));
}

// ---------------------------------------------------------------- проверка и отправка
export async function checksView({ unit, year }) {
  const ov = await loadUnit(unit, year);
  rerenderSidebar({ unit, year, part: 'checks' });
  const list = ov.issues.list;
  const errs = list.filter(i => i.severity === 'error');
  const warns = list.filter(i => i.severity !== 'error');
  const st = ov.submission?.status;
  const canSubmit = ov.submission && ['not_started', 'filling', 'returned'].includes(st) && (role() === 'kafedra' || isSci());
  const linkFor = i => i.entity === 'metrics' ? unitPath(unit, year, 'metrics')
    : ENTITIES[i.entity] ? unitPath(unit, year, i.entity) + (i.entity_id ? `?open=${i.entity_id}` : '') : null;
  const item = i => h('div', { class: 'issue' },
    h('span', { class: `flag ${i.severity === 'error' ? 'e' : 'w'}` }, i.severity === 'error' ? 'ошибка' : 'проверить'),
    h('div', null, i.message, h('div', { class: 'ent' }, ENT_LABEL[i.entity] || '')),
    linkFor(i) ? h('a', { class: 'btn sm', href: linkFor(i) }, 'Открыть') : h('span'));
  const submitBox = h('div', { class: 'card pad', style: { marginBottom: '18px' } },
    !ov.submission ? h('p', { class: 'muted' }, 'Кампания за этот год ещё не открыта.')
    : !canSubmit ? h('div', null, h('div', { style: { marginBottom: '8px' } }, pill(st)), h('p', { class: 'muted', style: { margin: 0 } },
        st === 'accepted' ? 'Отчёт принят.' : ['submitted', 'endorsed'].includes(st) ? 'Отчёт отправлен и ждёт решения.' : 'Отправляет кафедра или научный отдел.'))
    : errs.length ? h('div', { class: 'ok-big' }, h('div', { class: 'mark', style: { background: 'var(--bad-soft)', color: 'var(--bad-ink)' } }, '!'),
        h('div', null, h('h3', null, `Отправить нельзя: ${nWord(errs.length, 'ошибка', 'ошибки', 'ошибок')}`), h('div', { class: 'muted' }, 'Исправьте ошибки ниже — проверка перезапускается при каждом открытии страницы.')))
    : h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', flexWrap: 'wrap' } },
        h('div', { class: 'ok-big' }, h('div', { class: 'mark' }, '✓'),
          h('div', null, h('h3', null, 'Ошибок нет — отчёт можно отправлять'), h('div', { class: 'muted' }, warns.length ? `Предупреждений: ${warns.length}. Они не мешают отправке, но научный отдел их увидит.` : 'Предупреждений тоже нет.'))),
        h('button', { class: 'btn primary', onclick: () => transition(ov, 'submitted') }, 'Отправить отчёт')));
  return h('div', { class: 'page' },
    crumbs(ov),
    h('div', { class: 'head-row' }, h('div', null, h('h1', null, 'Проверка и отправка'),
      h('p', { class: 'lead', style: { marginBottom: 0 } }, 'Кабинет проверяет полноту и согласованность данных теми же правилами, что нашли 2 010 замечаний в архиве отчётов 2021–2025 годов.'))),
    submitBox,
    errs.length ? h('div', { class: 'card pad', style: { marginBottom: '16px' } }, h('h2', null, `Ошибки · ${errs.length}`), h('p', { class: 'muted small', style: { marginTop: 0 } }, 'Без исправления отчёт не отправится'), errs.map(item)) : null,
    warns.length ? h('div', { class: 'card pad' }, h('h2', null, `Предупреждения · ${warns.length}`), h('p', { class: 'muted small', style: { marginTop: 0 } }, 'Проверьте: возможно, всё верно'), warns.map(item)) : null,
    !list.length ? h('div', { class: 'card' }, h('div', { class: 'empty' }, h('h3', null, 'Замечаний нет'))) : null);
}
