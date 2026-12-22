// Архив отчётов до кабинета: Hisobot ilova 2021–2025 как их сдали кафедры (только чтение).
// Данные — cab_archive_board / cab_archive_unit (supabase/migrations/0004_archive.sql).
import { h, frag, fmtNum, nWord, busy } from '../ui.js';
import { rpc } from '../api.js';
import { S } from '../app.js';
import { FORM_LABELS } from '../archive_labels.js';

export const ARCHIVE_YEAR = 2025;
const FORMS = ['1', '2', '3', '3a', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', 'vaqtida'];
const formName = f => (f === 'vaqtida' ? 'Ўз вақтида ҳимоя' : `Форма ${f}`);
export const archivePath = (scope, year) => `#/archive/${scope}/${year}`;
export const archivePubsPath = (scope, year) => `#/archive-pubs/${scope}/${year}`;
export const archiveUnitPath = (unit, year, form) => `#/archive-u/${unit}/${year}${form ? `?form=${form}` : ''}`;

function yearSeg(years, year, href) {
  if (!years.length) return null;
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Год отчёта' },
    years.map(y => h('button', { class: y === year ? 'on' : '', 'aria-pressed': y === year, onclick: () => { location.hash = href(y); } }, String(y))));
}

// ---------------------------------------------------------------- вуз или факультет за год
export async function archiveBoardView({ scope, year }) {
  const [b, ext, byUnit] = await busy(Promise.all([rpc('cab_archive_board', { p_unit: scope, p_year: year }),
    rpc('cab_ext_works', { p_unit: scope, p_year: year, p_limit: 0 }).catch(() => null),
    rpc('cab_ext_works_by_unit', { p_unit: scope, p_year: year }).catch(() => null)]));
  const u = S.unitsById[scope];
  const rows = b.rows.filter(r => !r.closed || r.files);   // закрытая кафедра — только в годы, когда она сдавала
  const withFile = rows.filter(r => r.files > 0);
  const clean = withFile.filter(r => r.f11 && !r.f11.suspect);
  const sum = k => clean.reduce((a, r) => a + (Number(r.f11[k]) || 0), 0);
  const errors = rows.reduce((a, r) => a + r.errors, 0);
  const seeIssues = ['science', 'leadership', 'core_admin'].includes(S.role.role);

  const search = h('input', { class: 'search', type: 'search', placeholder: 'Поиск кафедры', 'aria-label': 'Поиск кафедры' });
  const tbody = h('tbody');
  const num = (r, k) => {
    if (!r.f11) return h('span', { class: 'faint' }, '—');
    const v = r.f11[k];
    return r.f11.suspect ? h('s', { class: 'faint', title: 'Цифрам формы 11 нельзя верить: копия другого файла, выброс или суммы не в тех единицах' }, fmtNum(v))
      : fmtNum(v);
  };
  const fill = () => {
    const q = search.value.trim().toLowerCase();
    const list = rows.filter(r => !q || r.name.toLowerCase().includes(q) || (r.parent || '').toLowerCase().includes(q));
    tbody.replaceChildren(...list.map(r => {
      const open = () => { location.hash = archiveUnitPath(r.unit_id, year); };
      return h('tr', r.files ? { tabindex: 0, onclick: open, onkeydown: e => { if (e.key === 'Enter') open(); } } : { class: 'ro' },
        h('td', { class: 'title' }, r.name, h('span', { class: 'sub' }, [r.parent, r.closed ? 'кафедры уже нет' : null].filter(Boolean).join(' · '))),
        h('td', null, r.files ? (r.files > 1 ? `есть, ${r.files} версии` : 'есть') : h('span', { class: 'faint' }, 'нет файла')),
        h('td', { class: 'r num' }, num(r, 'works')),
        h('td', { class: 'r num' }, num(r, 'intl')),
        byUnit ? h('td', { class: 'r num' }, byUnit[r.unit_id]
          ? h('a', { href: archivePubsPath(r.unit_id, year), onclick: e => e.stopPropagation(), title: 'Статьи в журналах, найденные в OpenAlex' }, fmtNum(byUnit[r.unit_id].journal))
          : h('span', { class: 'faint' }, '—')) : null,
        h('td', { class: 'r num' }, num(r, 'rep')),
        h('td', { class: 'r num' }, num(r, 'monographs')),
        h('td', { class: 'r num' }, r.f11 ? fmtNum((Number(r.f11.textbooks) || 0) + (Number(r.f11.guides) || 0)) : h('span', { class: 'faint' }, '—')),
        seeIssues ? h('td', { class: 'nowrap' }, r.errors ? h('span', { class: 'flag e' }, `${r.errors} ош.`) : r.warnings ? h('span', { class: 'flag w' }, `${r.warnings} пред.`) : r.files ? h('span', { class: 'faint small' }, 'чисто') : null) : null);
    }));
    if (!list.length) tbody.append(h('tr', { class: 'ro' }, h('td', { colspan: 8 }, h('div', { class: 'empty' }, 'Под эти условия кафедр нет'))));
  };
  search.addEventListener('input', fill);
  fill();

  return h('div', { class: 'page' },
    h('div', { class: 'head-row' },
      h('div', null, h('h1', null, `Архив отчётов ${year}`),
        h('div', { class: 'muted' }, `${u?.name || ''} · Hisobot ilova в том виде, как кафедры сдали его до кабинета`)),
      yearSeg(b.years, year, y => archivePath(scope, y))),
    h('div', { class: 'kpis' },
      h('div', { class: 'card kpi' }, h('div', { class: 'v' }, `${withFile.length} из ${rows.length}`), h('div', { class: 'l' }, 'кафедр сдали отчёт')),
      h('div', { class: 'card kpi' }, h('div', { class: 'v' }, fmtNum(sum('works'))), h('div', { class: 'l' }, 'научных работ (форма 11)')),
      h('div', { class: 'card kpi' }, h('div', { class: 'v' }, fmtNum(sum('intl'))), h('div', { class: 'l' }, 'статей в международных журналах')),
      seeIssues ? h('div', { class: 'card kpi' }, h('div', { class: 'v' }, fmtNum(errors)), h('div', { class: 'l' }, 'ошибок в файлах при проверке'))
        : h('div', { class: 'card kpi' }, h('div', { class: 'v' }, fmtNum(sum('rep'))), h('div', { class: 'l' }, 'статей в республиканских журналах'))),
    withFile.length > clean.length ? h('p', { class: 'small muted' }, `Итоги без ${nWord(withFile.length - clean.length, 'кафедры', 'кафедр', 'кафедр')}, у которых цифры формы 11 вызывают сомнение: в таблице они зачёркнуты.`) : null,
    ext && ext.summary.total ? h('div', { class: 'banner info' }, h('div', null,
      h('div', { class: 't' }, `OpenAlex: ${nWord(ext.summary.journal, 'статья', 'статьи', 'статей')} СамГУ в журналах за ${year} год`),
      h('p', null, `В форме 11 кафедры указали ${fmtNum(sum('intl'))} статей в международных журналах. В открытой базе OpenAlex за тот же год ${nWord(ext.summary.total, 'работа', 'работы', 'работ')} вуза: ${fmtNum(ext.summary.journal)} в журналах, ${fmtNum(ext.summary.conference)} на конференциях. Кафедра определена у ${fmtNum(ext.summary.with_unit)} — в колонке «OpenAlex». `
        + (ext.summary.foreign ? `Ещё ${fmtNum(ext.summary.foreign)} OpenAlex приписал СамГУ ошибочно: авторы указали другой вуз. ` : ''),
        h('a', { href: archivePubsPath(scope, year) }, 'Открыть список →')))) : null,
    b.unassigned ? h('p', { class: 'small muted' }, `Ещё ${nWord(b.unassigned, 'файл', 'файла', 'файлов')} за ${year} год не привязаны к кафедре: сводки факультетов, отчёт вуза или файлы, которые не удалось опознать.`) : null,
    h('div', { class: 'toolbar' }, h('span', { class: 'sp' }), search),
    h('div', { class: 'card' }, h('div', { class: 'tbl-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Кафедра'), h('th', null, 'Отчёт'),
        ['Всего работ', 'Межд. статьи'].map(t => h('th', { class: 'r' }, t)),
        byUnit ? h('th', { class: 'r', title: 'Статьи в журналах из OpenAlex, привязанные к кафедре' }, 'OpenAlex') : null,
        ['Респ. статьи', 'Монографии', 'Учебники и пособия'].map(t => h('th', { class: 'r' }, t)),
        seeIssues ? h('th', null, 'Проверка') : null)),
      tbody))));
}

// ---------------------------------------------------------------- одна кафедра за год
export async function archiveUnitView({ unit, year, query }) {
  const a = await busy(rpc('cab_archive_unit', { p_unit: unit, p_year: year }));
  const u = S.unitsById[unit];
  const wide = S.role.role !== 'kafedra';
  const head = h('div', { class: 'head-row' },
    h('div', null,
      wide ? h('a', { class: 'small', href: archivePath(S.role.unit_id, year) }, '← Архив по всем кафедрам') : null,
      h('h1', null, `${u?.name || 'Кафедра'}: отчёт ${year}`),
      h('div', { class: 'muted' }, 'Архив: Hisobot ilova в том виде, как его сдала кафедра'),
      h('a', { class: 'small', href: archivePubsPath(unit, year) }, `Публикации кафедры за ${year} в OpenAlex →`)),
    yearSeg(a.years, year, y => archiveUnitPath(unit, y, query.get('form'))));
  if (!a.files.length) {
    return h('div', { class: 'page' }, head, h('div', { class: 'card' }, h('div', { class: 'empty' },
      h('h3', null, `За ${year} год файла отчёта нет`),
      h('p', null, a.years.length ? `В архиве есть отчёты этой кафедры за ${a.years.join(', ')}.` : 'В архиве нет отчётов этой кафедры.'))));
  }

  let fileIdx = 0, form = query.get('form');
  const body = h('div');
  const draw = () => {
    const f = a.files[fileIdx];
    const cells = new Map(), lists = new Map();
    for (const [fm, rk, col, raw, value] of f.cells) {
      if (!cells.has(fm)) cells.set(fm, []);
      cells.get(fm).push({ rk, col, raw, value });
    }
    for (const r of f.rows) {
      if (!lists.has(r.form)) lists.set(r.form, []);
      lists.get(r.form).push(r);
    }
    const count = fm => (lists.get(fm)?.length || 0) + (cells.has(fm) ? new Set(cells.get(fm).map(c => c.rk)).size : 0);
    const present = FORMS.filter(fm => count(fm));
    if (!present.includes(form)) form = present[0];
    const issues = f.issues.filter(i => !i.form || i.form === form);
    body.replaceChildren(frag(
      a.files.length > 1 ? h('div', { class: 'toolbar' }, h('span', { class: 'small muted' }, 'Файл:'),
        h('div', { class: 'seg', role: 'group' }, a.files.map((x, i) => h('button', { class: i === fileIdx ? 'on' : '', onclick: () => { fileIdx = i; draw(); } },
          x.is_primary ? 'основной' : `версия ${i + 1}`)))) : null,
      h('p', { class: 'small faint', style: { marginTop: 0 } }, f.path),
      f.issues.length ? h('p', { class: 'small' }, h('span', { class: f.issues.some(i => i.severity === 'error') ? 'flag e' : 'flag w' },
        `Проверка файла: ${nWord(f.issues.length, 'замечание', 'замечания', 'замечаний')}`)) : null,
      present.length ? h('div', { class: 'toolbar' }, h('div', { class: 'seg', role: 'tablist', style: { flexWrap: 'wrap' } },
        present.map(fm => h('button', { role: 'tab', class: fm === form ? 'on' : '', 'aria-selected': fm === form,
          onclick: () => { form = fm; history.replaceState(null, '', archiveUnitPath(unit, year, fm)); draw(); } }, formName(fm))))) : null,
      issues.map(i => h('div', { class: 'banner ' + (i.severity === 'error' ? 'bad' : 'warn') }, h('div', null, i.message))),
      form ? formTable(form, cells.get(form) || [], lists.get(form) || []) : h('div', { class: 'card' }, h('div', { class: 'empty' }, 'В файле не нашлось данных форм'))));
  };
  draw();
  return h('div', { class: 'page' }, head, body);
}

function formTable(form, cells, list) {
  const L = FORM_LABELS[form] || { title: '', cols: {} };
  const title = h('div', { style: { marginBottom: '10px' } }, h('h3', { style: { margin: 0 } }, formName(form)), L.title ? h('div', { class: 'small muted' }, L.title) : null);
  const show = v => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : fmtNum(v)) : v === null || v === undefined ? '' : String(v));
  const parts = [title];
  if (cells.length) {
    const cols = [...new Set(cells.map(c => c.col))].sort((a, b) => a - b);
    const keys = [...new Set(cells.map(c => c.rk))].sort((a, b) => (a === 'total') - (b === 'total') || a.localeCompare(b, 'ru', { numeric: true }));
    const at = new Map(cells.map(c => [`${c.rk}|${c.col}`, c]));
    parts.push(h('div', { class: 'card', style: { marginBottom: '16px' } }, h('div', { class: 'tbl-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, ''), cols.map(c => h('th', { class: 'r', style: { minWidth: '90px', whiteSpace: 'normal' }, title: `колонка ${c}` }, L.cols[c] || `колонка ${c}`)))),
      h('tbody', null, keys.map(k => h('tr', { class: 'ro' },
        h('td', { class: 'title nowrap' }, k === 'total' ? 'Итого' : k),
        cols.map(c => { const x = at.get(`${k}|${c}`); return h('td', { class: 'r num' }, x ? (x.value !== null ? fmtNum(x.value) : x.raw) : ''); }))))))));
  }
  if (list.length) {
    const keys = [];
    for (const r of list) for (const k of Object.keys(r.data)) if (!keys.includes(k)) keys.push(k);
    parts.push(h('div', { class: 'card' }, h('div', { class: 'tbl-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, keys.map(k => h('th', { style: { whiteSpace: 'normal', minWidth: '80px' } }, /^c\d+$/.test(k) ? '' : k)))),
      h('tbody', null, list.map(r => h('tr', { class: 'ro' }, keys.map(k => h('td', null, show(r.data[k]))))))))));
  }
  return h('div', null, parts);
}

// ---------------------------------------------------------------- работы вуза из OpenAlex за год
const KIND = { journal: 'Статьи в журналах', conference: 'Конференции', other: 'Другое', foreign: 'Другой вуз' };
export async function archivePubsView({ scope, year, query }) {
  const PAGE = 100;
  curYear = year;
  let kind = query.get('kind') || 'journal', q = '', shown = [];
  const first = await busy(rpc('cab_ext_works', { p_unit: scope, p_year: year, p_kind: kind, p_limit: PAGE }));
  const sm = first.summary;
  const tbody = h('tbody'), more = h('div', { class: 'actions', style: { justifyContent: 'center', margin: '12px 0' } });
  const count = h('span', { class: 'small muted' });
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Вид работ' });
  const u = S.unitsById[scope];
  const wholeOrg = u?.kind === 'university';
  const drawSeg = () => seg.replaceChildren(...[['journal', sm.journal], ['conference', sm.conference], ['other', sm.other], ['', sm.total],
    ...(sm.foreign ? [['foreign', sm.foreign]] : [])].map(([k, n]) =>
    h('button', { class: kind === k ? 'on' : '', 'aria-pressed': kind === k, onclick: () => { kind = k; drawSeg(); load(); } }, `${k ? KIND[k] : 'Все'} · ${fmtNum(n)}`)));
  const row = w => h('tr', { class: 'ro' },
    h('td', { class: 'title', style: { whiteSpace: 'normal', minWidth: '320px' } },
      w.retracted ? h('span', { class: 'flag e', style: { marginRight: '6px' } }, 'отозвана') : null,
      w.doi ? h('a', { href: `https://doi.org/${w.doi}`, target: '_blank', rel: 'noopener' }, w.title || '(без названия)') : (w.title || '(без названия)'),
      h('span', { class: 'sub' }, [w.venue, w.doi ? `DOI ${w.doi}` : null].filter(Boolean).join(' · '))),
    h('td', { style: { whiteSpace: 'normal', minWidth: '220px' } }, authors(w.authors),
      w.affil === 'other' ? h('span', { class: 'sub' }, 'Авторы указали другой вуз, OpenAlex приписал работу СамГУ по ошибке')
      : w.affil === 'unclear' ? h('span', { class: 'sub' }, 'Вуз в аффилиации не назван') : null),
    h('td', { style: { whiteSpace: 'normal', minWidth: '160px' } }, unitsCell(w.units)),
    h('td', { class: 'r num' }, fmtNum(w.cited)),
    h('td', { class: 'small' }, w.oa ? 'открытый' : h('span', { class: 'faint' }, 'нет')));
  const draw = d => {
    tbody.replaceChildren(...shown.map(row));
    if (!shown.length) tbody.append(h('tr', { class: 'ro' }, h('td', { colspan: 5 }, h('div', { class: 'empty' }, 'Ничего не нашлось'))));
    count.textContent = `Показано ${fmtNum(shown.length)} из ${fmtNum(d.found)} · сначала самые цитируемые`;
    more.replaceChildren(shown.length < d.found ? h('button', { class: 'btn', onclick: () => load(true) }, 'Показать ещё') : '');
  };
  const load = async append => {
    const d = await busy(rpc('cab_ext_works', { p_unit: scope, p_year: year, p_q: q, p_kind: kind, p_limit: PAGE, p_offset: append ? shown.length : 0 }));
    shown = append ? shown.concat(d.rows) : d.rows;
    draw(d);
  };
  let t;
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Название, автор, журнал или DOI', 'aria-label': 'Поиск работ',
    style: { minWidth: '280px' }, oninput: e => { clearTimeout(t); t = setTimeout(() => { q = e.target.value; load(); }, 300); } });
  drawSeg();
  shown = first.rows;
  draw(first);
  return h('div', { class: 'page' },
    h('div', { class: 'head-row' },
      h('div', null,
        h('a', { class: 'small', href: wholeOrg ? archivePath(scope, year) : (u?.kind === 'department' ? archiveUnitPath(scope, year) : archivePath(scope, year)) },
          wholeOrg ? '← Архив отчётов' : `← ${u?.name || 'Архив'}`),
        h('h1', null, `Публикации ${year}: ${wholeOrg ? 'найдено в OpenAlex' : u?.name || ''}`),
        h('div', { class: 'muted' }, wholeOrg ? 'Работы, где хотя бы один автор указал СамГУ. Кафедры их ещё не подтверждали.'
          : 'Работы из OpenAlex, где автор указал это подразделение или указывал его в других работах. Кафедра их ещё не подтверждала.')),
      yearSeg(first.years, year, y => archivePubsPath(scope, y))),
    h('div', { class: 'kpis' },
      h('div', { class: 'card kpi' }, h('div', { class: 'v' }, fmtNum(sm.total)), h('div', { class: 'l' }, 'работ с аффилиацией вуза')),
      h('div', { class: 'card kpi' }, h('div', { class: 'v' }, fmtNum(sm.journal)), h('div', { class: 'l' }, 'статей в журналах')),
      wholeOrg ? h('div', { class: 'card kpi' }, h('div', { class: 'v' }, sm.total ? `${Math.round(sm.with_unit / sm.total * 100)} %` : '—'), h('div', { class: 'l' }, 'с определённой кафедрой')) : null,
      h('div', { class: 'card kpi' }, h('div', { class: 'v' }, fmtNum(sm.cited)), h('div', { class: 'l' }, 'цитирований на сегодня')),
      wholeOrg ? null : h('div', { class: 'card kpi' }, h('div', { class: 'v' }, sm.total ? `${Math.round(sm.oa / sm.total * 100)} %` : '—'), h('div', { class: 'l' }, 'в открытом доступе'))),
    h('div', { class: 'toolbar' }, seg, h('span', { class: 'sp' }), search),
    h('div', { class: 'toolbar' }, count),
    h('div', { class: 'card' }, h('div', { class: 'tbl-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Работа'), h('th', null, 'Авторы (жирным — из СамГУ)'), h('th', null, 'Кафедра'), h('th', { class: 'r' }, 'Цитир.'), h('th', null, 'Доступ'))),
      tbody))),
    more,
    h('p', { class: 'small faint' }, `Источник: OpenAlex (CC0), выгрузка ${sm.fetched_at ? new Date(sm.fetched_at).toLocaleDateString('ru-RU') : ''}. Индексацию в Scopus и WoS и квартиль журнала OpenAlex не даёт.`));
}

function unitsCell(list) {
  if (!list?.length) return h('span', { class: 'faint small' }, 'не указана');
  const by = new Map();
  for (const x of list) {
    if (!by.has(x.unit_id)) by.set(x.unit_id, { name: x.name, who: [], guess: true });
    const e = by.get(x.unit_id);
    e.who.push(x.author);
    if (x.how !== 'по другим работам автора') e.guess = false;
  }
  return [...by.entries()].map(([id, e]) => h('div', { class: 'small' },
    h('a', { href: archivePubsPath(id, ARCHIVE_YEAR_OF()), title: `${e.guess ? 'По другим работам автора' : 'Из аффилиации'}: ${e.who.join(', ')}` }, e.name),
    e.guess ? h('span', { class: 'faint' }, ' (по автору)') : null));
}
let curYear = ARCHIVE_YEAR;
const ARCHIVE_YEAR_OF = () => curYear;

function authors(list) {
  const MAX = 8;
  const show = list.slice(0, MAX).map((a, i) => [i ? ', ' : '', a.ours ? h('b', { title: a.raw || '' }, a.name) : a.name]);
  return [show, list.length > MAX ? h('span', { class: 'faint' }, ` и ещё ${list.length - MAX}`) : null];
}
