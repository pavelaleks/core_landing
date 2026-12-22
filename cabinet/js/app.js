// Каркас кабинета: сессия, роль, маршруты, боковое меню.
import { h, ROLE, toast, closeLayer, busy } from './ui.js';
import { rpc, sb, session, signOut, CONFIG } from './api.js';
import { ENTITIES, ENTITY_ORDER } from './entities.js';
import { loginView } from './views/login.js';
import { overviewView, registryView, metricsView, checksView } from './views/unit.js';
import { boardView, membersView } from './views/board.js';
import { archiveBoardView, archiveUnitView, archivePubsView, archivePath, archivePubsPath, archiveUnitPath, ARCHIVE_YEAR } from './views/archive.js';

export const S = {
  me: null, role: null, org: null, units: [], unitsById: {}, year: null,
  counts: null,            // счётчики текущей кафедры для меню
};
const app = document.getElementById('app');
const roleKey = 'core-cabinet-role';
// Архив в меню — только в локальной базе показа. На сайте включить (true), когда данные архива
// загружены в рабочую базу: пустой архив читается как «кафедры ничего не сдали».
const SHOW_ARCHIVE = Boolean(CONFIG.dev);

// ---------------------------------------------------------------- маршруты
// #/u/<unit>/<year>[/<раздел>][?open=<id>]  #/board/<unit>/<year>  #/members  #/login
// #/archive/<вуз или факультет>/<year>  #/archive-u/<кафедра>/<year>[?form=<форма>]  #/archive-pubs/<вуз>/<year>[?kind=]
export const go = path => { location.hash = path; };
export const unitPath = (unit, year, part) => `#/u/${unit}/${year}${part ? '/' + part : ''}`;

function parse() {
  const [path, q] = location.hash.replace(/^#/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  return { parts, query: new URLSearchParams(q || '') };
}

async function boot() {
  const hash = location.hash;
  if (/^#\/?invite(?:\/|\?|$)/i.test(hash)) {
    // Keep the one-time token out of the address bar and history before the first request.
    history.replaceState(history.state, '', '#/login');
    try { await acceptInvitation(hash); }
    catch { showLogin('Не удалось принять приглашение. Проверьте ссылку из письма или попросите CORE отправить новую.'); }
    return;
  }
  const s = await session();
  if (s) await loadMe();
  return route();
}

async function acceptInvitation(hash) {
  const match = /^#\/?invite\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/(invite|signup|magiclink|email)\/([\w-]{32,256})$/i.exec(hash);
  if (!match) throw new Error('Invalid invitation');
  const [, memberId, type, tokenHash] = match;
  const { data, error } = await sb.auth.verifyOtp({ type: type.toLowerCase(), token_hash: tokenHash });
  if (error || !data?.session) throw new Error('Invalid invitation session');
  const membershipId = await rpc('cab_accept_invitation', { p_member: memberId });
  if (typeof membershipId !== 'string' || membershipId !== memberId.toLowerCase()) throw new Error('Invalid membership');
  await loadMe(membershipId);
  localStorage.setItem(roleKey, membershipId);
  location.replace(homePath());
}

async function loadMe(preferredMembership) {
  S.me = await busy(rpc('cab_me'));
  const ms = S.me.memberships;
  const saved = localStorage.getItem(roleKey);
  const selected = ms.find(m => m.membership_id && m.membership_id === (preferredMembership || saved));
  if (preferredMembership && !selected) throw new Error('Membership not found');
  if (!ms.length) { S.role = null; return; }
  const legacyIndex = /^\d+$/.test(saved || '') ? Number(saved) : 0;
  const next = selected || ms[legacyIndex] || ms[0];
  if (S.role?.org_id !== next.org_id) { S.year = null; S.counts = null; }
  S.role = next;
  const ctx = await busy(rpc('cab_org', { p_org: S.role.org_id }));
  S.org = ctx.org;
  S.units = ctx.units;
  S.unitsById = Object.fromEntries(ctx.units.map(u => [u.id, u]));
  S.campaigns = ctx.campaigns;
  const open = ctx.campaigns.find(c => c.status === 'open');
  S.year = S.year || (open ? open.year : (ctx.campaigns[0]?.year ?? new Date().getFullYear()));
}

export function homePath() {
  if (!S.role) return '#/none';
  if (S.role.role === 'kafedra') return unitPath(S.role.unit_id, S.year);
  return `#/board/${S.role.unit_id}/${S.year}`;
}

function showLogin(invitationError = '') {
  S.me = null;
  render(loginView({ invitationError, onDone: async () => {
    await loadMe();
    const to = homePath();
    if (location.hash !== to) location.hash = to;
    else await route();
  } }), { bare: true });
}

async function route() {
  closeLayer();
  const { parts, query } = parse();
  const s = await session();
  if (!s) return showLogin();
  if (!S.me) await loadMe();
  if (!S.role) return render(noRole(), { bare: true });
  if (!parts.length || parts[0] === 'login') { location.replace(homePath()); return; }
  try {
    if (parts[0] === 'u' && parts[1]) {
      const unit = parts[1], year = Number(parts[2]) || S.year, part = parts[3] || '';
      S.year = year;
      const ctx = { unit, year, part, query };
      const view = !part ? overviewView(ctx)
        : part === 'metrics' ? metricsView(ctx)
        : part === 'checks' ? checksView(ctx)
        : ENTITIES[part] ? registryView(part, ctx) : null;
      if (!view) return render(notFound(), {});
      return render(await view, { unit, year, part });
    }
    if (parts[0] === 'board' && parts[1]) {
      S.year = Number(parts[2]) || S.year;
      return render(await boardView({ unit: parts[1], year: S.year, query }), { board: parts[1], year: S.year });
    }
    if (parts[0] === 'members') return render(await membersView(), { members: true });
    if (parts[0] === 'archive' && parts[1]) {
      const year = Number(parts[2]) || ARCHIVE_YEAR;
      return render(await archiveBoardView({ scope: parts[1], year }), { archive: true });
    }
    if (parts[0] === 'archive-pubs' && parts[1]) {
      const year = Number(parts[2]) || ARCHIVE_YEAR;
      return render(await archivePubsView({ scope: parts[1], year, query }), { pubs: true });
    }
    if (parts[0] === 'archive-u' && parts[1]) {
      const year = Number(parts[2]) || ARCHIVE_YEAR;
      return render(await archiveUnitView({ unit: parts[1], year, query }), { archive: true });
    }
    render(notFound(), {});
  } catch (e) {
    render(h('div', { class: 'page' }, h('div', { class: 'banner bad' }, h('div', null, h('div', { class: 't' }, 'Не удалось открыть страницу'), h('p', null, e.message)))), {});
  }
}

// ---------------------------------------------------------------- каркас страницы
function topbar() {
  const ms = S.me?.memberships || [];
  const initials = (S.me?.email || '?').slice(0, 2).toUpperCase();
  const pop = h('div', { class: 'pop', hidden: true },
    h('div', { class: 'who' }, S.me?.email),
    ms.length > 1 ? [h('div', { class: 'sep' }), ...ms.map((m, i) => h('button', {
      class: m === S.role ? 'on' : '', onclick: async () => { localStorage.setItem(roleKey, m.membership_id || i); S.me = null; await loadMe(); location.hash = homePath(); route(); },
    }, `${ROLE[m.role]} · ${m.unit_name}`))] : null,
    h('div', { class: 'sep' }),
    h('button', { onclick: async () => { await signOut(); S.me = null; localStorage.removeItem(roleKey); location.hash = '#/login'; route(); } }, 'Выйти'));
  const btn = h('button', { class: 'userbtn', 'aria-haspopup': 'menu', onclick: e => { e.stopPropagation(); pop.hidden = !pop.hidden; } },
    h('span', { class: 'avatar' }, initials), h('span', { class: 'small' }, ROLE[S.role?.role] || ''));
  document.addEventListener('click', () => { pop.hidden = true; });
  const years = [...new Set([...(S.campaigns || []).map(c => c.year), S.year])].sort((a, b) => b - a);
  const ysel = h('select', { class: 'year', 'aria-label': 'Отчётный год', onchange: e => {
    const y = Number(e.target.value);
    const { parts } = parse();
    if (parts[0] === 'u' || parts[0] === 'board') { parts[2] = y; location.hash = '#/' + parts.join('/'); }
    else { S.year = y; route(); }
  } }, years.map(y => h('option', { value: y }, `Отчёт за ${y}`)));
  ysel.value = S.year;
  return h('header', { class: 'top' },
    h('a', { class: 'brand', href: homePath() }, h('b', null, 'CORE'), h('span', null, 'Кабинет вуза')),
    h('span', { class: 'org' }, S.org?.name || ''),
    h('span', { class: 'sp' }),
    CONFIG.dev ? h('span', { class: 'dev-badge', title: 'База на этом компьютере, не на сервере coredata.uz' }, 'локальная база') : null,
    ysel,
    h('div', { class: 'menu' }, btn, pop));
}

function sidebar(where) {
  const nav = [];
  const role = S.role.role;
  const wide = ['science', 'leadership', 'core_admin', 'head'].includes(role);
  if (wide) {
    nav.push(h('div', { class: 'nav-h' }, role === 'head' ? 'Факультет' : 'Вуз'));
    nav.push(link(`#/board/${S.role.unit_id}/${S.year}`, 'Кампания отчётов', where.board === S.role.unit_id));
    if (SHOW_ARCHIVE) {
      nav.push(link(archivePath(S.role.unit_id, ARCHIVE_YEAR), 'Архив 2021–2025', where.archive));
      nav.push(link(archivePubsPath(S.role.unit_id, ARCHIVE_YEAR), 'Публикации (OpenAlex)', where.pubs));
    }
    if (['science', 'core_admin'].includes(role)) nav.push(link('#/members', 'Доступ сотрудников', where.members));
  }
  if (where.unit) {
    const u = S.unitsById[where.unit];
    const c = S.counts && S.counts.unit === where.unit ? S.counts : null;
    nav.unshift(h('div', { class: 'ctx' },
      h('div', { class: 'k' }, u?.kind === 'department' ? 'Кафедра' : 'Подразделение'),
      h('div', { class: 'v' }, u?.name || ''),
      h('div', { class: 'p' }, S.unitsById[u?.parent_id]?.name || '')));
    nav.push(h('div', { class: 'nav-h' }, `Отчёт за ${where.year}`));
    nav.push(link(unitPath(where.unit, where.year), 'Обзор и статус', !where.part));
    nav.push(h('div', { class: 'nav-h' }, 'Реестры'));
    for (const k of ENTITY_ORDER) nav.push(link(unitPath(where.unit, where.year, k), ENTITIES[k].title, where.part === k, c ? c.data[k] : null, c?.issues?.[k]));
    nav.push(link(unitPath(where.unit, where.year, 'metrics'), 'Показатели', where.part === 'metrics', c ? `${c.data.metrics}/${c.data.metrics_total}` : null));
    nav.push(h('div', { class: 'nav-h' }, 'Сдача'));
    nav.push(link(unitPath(where.unit, where.year, 'checks'), 'Проверка и отправка', where.part === 'checks', null, c?.errors ? 'e' : null));
  }
  if (SHOW_ARCHIVE && role === 'kafedra') {
    nav.push(h('div', { class: 'nav-h' }, 'Архив'));
    nav.push(link(archiveUnitPath(S.role.unit_id, ARCHIVE_YEAR), 'Отчёты 2021–2025', where.archive));
  }
  return h('nav', { class: 'side nav', 'aria-label': 'Разделы' }, nav);
}
function link(href, text, on, count, flag) {
  return h('a', { href, class: on ? 'on' : '', 'aria-current': on ? 'page' : null },
    h('span', null, text),
    h('span', { style: { display: 'flex', gap: '6px', alignItems: 'center' } },
      flag ? h('i', { class: 'dot', style: { background: flag === 'e' ? 'var(--bad)' : 'var(--warn)' }, title: flag === 'e' ? 'есть ошибки' : 'есть предупреждения' }) : null,
      count !== null && count !== undefined ? h('span', { class: 'c num' }, count) : null));
}

function render(view, where) {
  if (where.bare) { app.replaceChildren(view); return; }
  app.replaceChildren(topbar(), h('div', { class: 'shell' }, sidebar(where), h('main', { id: 'main' }, view)));
  document.getElementById('main').focus?.();
  window.scrollTo(0, 0);
}
export const rerenderSidebar = where => {
  const old = document.querySelector('.side');
  if (old) old.replaceWith(sidebar(where));
};

function noRole() {
  return h('div', { class: 'page' }, h('div', { class: 'empty' },
    h('h3', null, 'Доступ ещё не назначен'),
    h('p', null, `Вы вошли как ${S.me?.email}. Попросите научный отдел вуза добавить вас к кафедре или факультету.`),
    h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: async () => { await signOut(); location.hash = '#/login'; route(); } }, 'Выйти'))));
}
const notFound = () => h('div', { class: 'page' }, h('div', { class: 'empty' }, h('h3', null, 'Страница не найдена'),
  h('div', { class: 'actions' }, h('a', { class: 'btn', href: homePath() }, 'На главную'))));

addEventListener('hashchange', route);
sb.auth.onAuthStateChange(evt => { if (evt === 'SIGNED_OUT') { S.me = null; } });
export const reload = route;
boot().catch(e => toast(e.message, 'bad'));
