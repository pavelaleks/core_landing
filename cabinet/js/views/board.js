// Научный отдел и декан: кампания отчётов по всем кафедрам; доступ сотрудников.
import { h, fmtNum, fmtDate, fmtDateTime, nWord, daysLeft, pill, STATUS, STATUS_COLOR, ROLE, toast, confirmDialog, busy } from '../ui.js';
import { rpc } from '../api.js';
import { S, unitPath, reload } from '../app.js';
import { downloadHisobot } from '../export.js';

const ORDER = ['not_started', 'filling', 'returned', 'submitted', 'endorsed', 'accepted'];
// в таблице сверху то, что ждёт решения; принятые — в конце
const RANK = { endorsed: 0, submitted: 1, returned: 2, filling: 3, not_started: 4, accepted: 5 };

export async function boardView({ unit, year, query }) {
  const b = await busy(rpc('cab_board', { p_unit: unit, p_year: year }));
  const u = S.unitsById[unit];
  const rows = b.rows;
  const sci = ['science', 'core_admin'].includes(S.role.role);
  const by = Object.fromEntries(ORDER.map(s => [s, rows.filter(r => r.status === s).length]));
  const done = by.accepted;
  const waiting = by.submitted + by.endorsed;
  const left = daysLeft(b.campaign?.deadline);

  if (!b.campaign) {
    const dl = h('input', { class: 'inp', type: 'date', value: `${year + 1}-01-31`, style: { width: '180px' } });
    return h('div', { class: 'page' },
      h('h1', null, `Кампания ${year} года не открыта`),
      h('p', { class: 'lead' }, `Открыв кампанию, научный отдел создаёт отчёт для каждой из ${rows.length} действующих кафедр. Кафедры увидят срок и начнут заполнение.`),
      sci ? h('div', { class: 'card pad', style: { display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' } },
        h('div', { class: 'fld', style: { width: 'auto' } }, h('label', null, 'Срок сдачи'), dl),
        h('button', { class: 'btn primary', onclick: async () => {
          try { await busy(rpc('cab_open_campaign', { p_org: S.role.org_id, p_year: year, p_deadline: dl.value })); toast('Кампания открыта', 'good'); location.reload(); }
          catch (e) { toast(e.message, 'bad'); }
        } }, `Открыть кампанию ${year}`)) : h('p', { class: 'muted' }, 'Кампанию открывает научный отдел.'));
  }

  // фильтры
  let fStatus = query.get('status') || '';
  const fac = [...new Set(rows.map(r => r.parent))].sort((a, b) => a.localeCompare(b, 'ru'));
  const facSel = h('select', { class: 'inp', style: { width: 'auto', minWidth: '220px' }, 'aria-label': 'Факультет' },
    h('option', { value: '' }, 'Все факультеты и институты'), fac.map(f => h('option', { value: f }, f)));
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Поиск кафедры', 'aria-label': 'Поиск кафедры' });
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Статус' });
  const segs = [['', 'Все', rows.length], ['waiting', 'Ждут решения', waiting], ['returned', 'Возвращены', by.returned], ['open', 'Не сдали', by.not_started + by.filling + by.returned], ['accepted', 'Приняты', done]];
  const drawSeg = () => seg.replaceChildren(...segs.map(([k, l, n]) => h('button', { class: fStatus === k ? 'on' : '', 'aria-pressed': fStatus === k, onclick: () => { fStatus = k; drawSeg(); fill(); } }, `${l} · ${n}`)));
  drawSeg();
  const match = r => (!fStatus || (fStatus === 'waiting' ? ['submitted', 'endorsed'].includes(r.status)
      : fStatus === 'open' ? ['not_started', 'filling', 'returned'].includes(r.status) : r.status === fStatus))
    && (!facSel.value || r.parent === facSel.value)
    && (!search.value.trim() || r.name.toLowerCase().includes(search.value.trim().toLowerCase()));
  const tbody = h('tbody');
  const fill = () => {
    const list = rows.filter(match).sort((a, b) => RANK[a.status] - RANK[b.status] || a.name.localeCompare(b.name, 'ru'));
    tbody.replaceChildren(...list.map(r => h('tr', { tabindex: 0, onclick: () => { location.hash = unitPath(r.unit_id, year); }, onkeydown: e => { if (e.key === 'Enter') location.hash = unitPath(r.unit_id, year); } },
      h('td', { class: 'title' }, r.name, h('span', { class: 'sub' }, r.parent)),
      h('td', null, pill(r.status), r.open_comments ? h('span', { class: 'sub' }, `замечаний: ${r.open_comments}`) : null),
      h('td', { class: 'r num' }, r.staff || h('span', { class: 'faint' }, '0')),
      h('td', { class: 'r num' }, fmtNum(r.publications), r.indexed ? h('span', { class: 'sub' }, `Scopus/WoS: ${r.indexed}`) : null),
      h('td', { class: 'r num' }, fmtNum(r.candidates)),
      h('td', { class: 'nowrap' }, r.errors ? h('span', { class: 'flag e' }, `${r.errors} ош.`) : r.warnings ? h('span', { class: 'flag w' }, `${r.warnings} пред.`) : h('span', { class: 'faint small' }, r.status === 'not_started' ? '' : 'чисто')),
      h('td', { class: 'num small muted nowrap' }, r.accepted_at ? `принят ${fmtDate(r.accepted_at)}` : r.submitted_at ? `отправлен ${fmtDate(r.submitted_at)}` : '—'))));
    if (!list.length) tbody.append(h('tr', { class: 'ro' }, h('td', { colspan: 7 }, h('div', { class: 'empty' }, 'Под эти условия кафедр нет'))));
  };
  [facSel, search].forEach(x => x.addEventListener('input', fill));
  fill();

  // полоса статусов: доля кафедр в каждом статусе, подписи в легенде
  const bar = h('div', { class: 'statusbar', role: 'img', 'aria-label': ORDER.map(s => `${STATUS[s].label}: ${by[s]}`).join(', ') },
    ORDER.filter(s => by[s]).map(s => h('div', { style: { flex: by[s], background: STATUS_COLOR[s] }, title: `${STATUS[s].label}: ${by[s]}` })));
  const totals = rows.reduce((a, r) => ({ pubs: a.pubs + r.publications, idx: a.idx + r.indexed, staff: a.staff + r.staff }), { pubs: 0, idx: 0, staff: 0 });
  const downloadMenu = h('div', { class: 'actions' },
    h('button', { class: 'btn', onclick: () => downloadHisobot(unit, year, { detail: false }) }, `Hisobot ilova: ${u?.kind === 'university' ? 'итог вуза' : 'итог'}`),
    h('button', { class: 'btn', onclick: () => downloadHisobot(unit, year, { detail: true }) }, 'С разбивкой по кафедрам'));

  return h('div', { class: 'page' },
    h('div', { class: 'head-row' },
      h('div', null, h('h1', null, `Кампания отчётов ${year}`),
        h('div', { class: 'muted' }, u?.name, b.campaign.deadline ? ` · срок ${fmtDate(b.campaign.deadline)}${left !== null ? (left >= 0 ? `, осталось ${nWord(left, 'день', 'дня', 'дней')}` : ', срок прошёл') : ''}` : '')),
      downloadMenu),
    h('div', { class: 'kpis' },
      h('div', { class: 'card kpi' }, h('div', { class: 'v' }, `${done} из ${rows.length}`), h('div', { class: 'l' }, 'отчётов принято')),
      h('div', { class: 'card kpi' }, h('div', { class: 'v' }, String(waiting)), h('div', { class: 'l' }, sci ? 'ждут вашего решения' : 'ждут визы или приёма')),
      h('div', { class: 'card kpi' }, h('div', { class: 'v' }, String(by.not_started + by.filling + by.returned)), h('div', { class: 'l' }, `ещё не сдали${by.returned ? `, из них ${by.returned} возвращены` : ''}`)),
      h('div', { class: 'card kpi' }, h('div', { class: 'v' }, fmtNum(totals.pubs)), h('div', { class: 'l' }, `публикаций внесено, ${fmtNum(totals.idx)} в Scopus/WoS`))),
    h('div', { class: 'card pad', style: { marginBottom: '16px', paddingTop: '14px', paddingBottom: '14px' } },
      bar,
      h('div', { class: 'legend' }, ORDER.map(s => h('span', null, h('i', { style: { background: STATUS_COLOR[s] } }), `${STATUS[s].label} — ${by[s]}`)))),
    h('div', { class: 'toolbar' }, seg, h('span', { class: 'sp' }), fac.length > 1 ? facSel : null, search),
    h('div', { class: 'card' }, h('div', { class: 'tbl-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, ['Кафедра', 'Статус'].map(t => h('th', null, t)), ['ППС', 'Публикации', 'Докторанты'].map(t => h('th', { class: 'r' }, t)), h('th', null, 'Проверка'), h('th', null, 'Когда'))),
      tbody))));
}

// ---------------------------------------------------------------- доступ сотрудников
export async function membersView() {
  const list = await busy(rpc('cab_members', { p_org: S.role.org_id }));
  const email = h('input', { class: 'inp', type: 'email', placeholder: 'почта сотрудника', style: { minWidth: '240px' } });
  const role = h('select', { class: 'inp', style: { width: 'auto' } }, ['kafedra', 'head', 'science', 'leadership'].map(r => h('option', { value: r }, ROLE[r])));
  const units = S.units.filter(u => !u.valid_to && u.kind !== 'university').sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const unit = h('select', { class: 'inp', style: { width: 'auto', maxWidth: '360px' } });
  const fillUnits = () => {
    const want = role.value === 'kafedra' ? ['department'] : role.value === 'head' ? ['faculty', 'institute'] : [];
    unit.replaceChildren(...units.filter(u => want.includes(u.kind)).map(u => h('option', { value: u.id }, u.name)));
    unit.hidden = !want.length;
  };
  role.addEventListener('change', fillUnits); fillUnits();
  const add = h('button', { class: 'btn primary', onclick: async () => {
    if (!email.value.trim()) { email.focus(); return; }
    try { await busy(rpc('cab_member_add', { p_org: S.role.org_id, p_email: email.value.trim(), p_role: role.value, p_unit: unit.hidden ? null : unit.value })); toast('Доступ выдан', 'good'); reload(); }
    catch (e) { toast(e.message, 'bad'); }
  } }, 'Выдать доступ');
  return h('div', { class: 'page' },
    h('h1', null, 'Доступ сотрудников'),
    h('p', { class: 'lead' }, 'Кафедра видит и правит только свои реестры. Декан видит кафедры факультета и визирует. Научный отдел видит всё, принимает отчёты и выдаёт доступ. Руководство только смотрит.'),
    h('div', { class: 'card pad', style: { marginBottom: '16px' } },
      h('h3', null, 'Выдать доступ'),
      h('div', { class: 'toolbar', style: { margin: '10px 0 0' } }, email, role, unit, add),
      h('p', { class: 'small faint', style: { marginBottom: 0 } }, 'Сотрудник должен сначала зарегистрироваться по приглашению на свою рабочую почту.')),
    h('div', { class: 'card' }, h('div', { class: 'tbl-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Почта'), h('th', null, 'Роль'), h('th', null, 'Подразделение'), h('th'))),
      h('tbody', null, list.map(m => h('tr', { class: 'ro' },
        h('td', null, m.email), h('td', null, ROLE[m.role]), h('td', null, m.unit_name || 'весь вуз'),
        h('td', { class: 'r' }, h('button', { class: 'btn ghost sm', onclick: async () => {
          const ok = await confirmDialog({ title: 'Отозвать доступ?', text: `${m.email} потеряет роль «${ROLE[m.role]}»${m.unit_name ? ` (${m.unit_name})` : ''}.`, ok: 'Отозвать', danger: true });
          if (!ok) return;
          try { await busy(rpc('cab_member_remove', { p_member: m.id })); toast('Доступ отозван'); reload(); } catch (e) { toast(e.message, 'bad'); }
        } }, 'Отозвать')))))))));
}
