// Общие элементы интерфейса. Весь текст из данных вставляется через textContent — никогда через innerHTML.

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (['value', 'checked', 'disabled', 'selected', 'readOnly', 'hidden'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false || k === '') continue;
    el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export const frag = (...kids) => { const f = document.createDocumentFragment(); append(f, kids); return f; };

// ---------------------------------------------------------------- форматирование
const nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
export const fmtNum = v => (v === null || v === undefined || v === '' ? '—' : nf.format(Number(v)));
export function fmtDate(v) {
  if (!v) return '—';
  const d = new Date(String(v).length <= 10 ? v + 'T00:00:00' : v);
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
export function fmtDateTime(v) {
  if (!v) return '—';
  return new Date(v).toLocaleString('ru-RU', { day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' });
}
export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many;
}
export const nWord = (n, one, few, many) => `${fmtNum(n)} ${plural(n, one, few, many)}`;
export function daysLeft(date) {
  if (!date) return null;
  const d = new Date(date + 'T23:59:59');
  return Math.ceil((d - new Date()) / 864e5);
}

// ---------------------------------------------------------------- статусы и роли
export const STATUS = {
  not_started: { label: 'Не начат', tone: '' },
  filling:     { label: 'Заполняется', tone: 'info' },
  submitted:   { label: 'Отправлен, ждёт визы', tone: 'warn' },
  endorsed:    { label: 'Завизирован деканом', tone: 'info2' },
  returned:    { label: 'Возвращён на доработку', tone: 'bad' },
  accepted:    { label: 'Принят', tone: 'good' },
};
export const STATUS_COLOR = { not_started: 'var(--line-2)', filling: 'var(--accent)', submitted: 'var(--warn)',
  endorsed: 'var(--info2)', returned: 'var(--bad)', accepted: 'var(--good)' };
export const pill = status => {
  const s = STATUS[status] || STATUS.not_started;
  return h('span', { class: `pill ${s.tone}` }, h('i'), s.label);
};
export const ROLE = { kafedra: 'Кафедра', head: 'Декан', science: 'Научный отдел', leadership: 'Руководство', core_admin: 'Администратор CORE' };

// ---------------------------------------------------------------- уведомления
let toasts;
export function toast(text, tone = '') {
  if (!toasts) { toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.appendChild(toasts); }
  const t = h('div', { class: `toast ${tone}` }, text);
  toasts.appendChild(t);
  setTimeout(() => t.remove(), tone === 'bad' ? 7000 : 3500);
}

// ---------------------------------------------------------------- шторка и диалог
let openLayer = null;
export function closeLayer() { if (openLayer) { openLayer(); openLayer = null; } }
addEventListener('keydown', e => { if (e.key === 'Escape') closeLayer(); });

export function drawer({ title, subtitle, body, footer, onClose }) {
  closeLayer();
  const scrim = h('div', { class: 'scrim', onclick: () => closeLayer() });
  const prevFocus = document.activeElement;
  const box = h('aside', { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', null,
      h('div', null, h('h2', null, title), subtitle ? h('div', { class: 'muted small' }, subtitle) : null),
      h('button', { class: 'x', 'aria-label': 'Закрыть', onclick: () => closeLayer() }, '×')),
    h('div', { class: 'body' }, body),
    footer ? h('footer', null, footer) : null);
  document.body.append(scrim, box);
  openLayer = () => { scrim.remove(); box.remove(); onClose && onClose(); prevFocus && prevFocus.focus && prevFocus.focus(); };
  setTimeout(() => { const f = box.querySelector('.body input:not([type=checkbox]), .body textarea, .body select'); (f || box).focus(); }, 30);
  return box;
}

/** Диалог подтверждения. withText — поле для комментария; возвращает false или {text} */
export function confirmDialog({ title, text, ok = 'Подтвердить', danger = false, withText = null, required = false }) {
  return new Promise(resolve => {
    closeLayer();
    const scrim = h('div', { class: 'scrim', style: { zIndex: 60 } });
    const ta = withText ? h('textarea', { class: 'inp', placeholder: withText, rows: 4 }) : null;
    const done = v => { scrim.remove(); box.remove(); openLayer = null; resolve(v); };
    const okBtn = h('button', { class: `btn ${danger ? 'danger solid' : 'primary'}`, onclick: () => {
      if (required && ta && !ta.value.trim()) { ta.focus(); ta.style.borderColor = 'var(--bad)'; return; }
      done({ text: ta ? ta.value.trim() : null });
    } }, ok);
    const box = h('div', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true' },
      h('h2', null, title), text ? h('p', null, text) : null, ta,
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => done(false) }, 'Отмена'), okBtn));
    scrim.addEventListener('click', () => done(false));
    document.body.append(scrim, box);
    openLayer = () => done(false);
    setTimeout(() => (ta || okBtn).focus(), 30);
  });
}

// ---------------------------------------------------------------- подсказка с поиском
/** input с выпадающим списком. search(q) → [{label, sub, value}] */
export function typeahead({ input, search, onPick, minLen = 2 }) {
  const wrap = input.parentElement;
  let list = null, items = [], act = -1, timer = null, seq = 0;
  const close = () => { list && list.remove(); list = null; act = -1; };
  const render = () => {
    close();
    if (!items.length) return;
    list = h('div', { class: 'ta', role: 'listbox' }, items.map((it, i) =>
      h('button', { type: 'button', class: i === act ? 'act' : '', role: 'option',
        onmousedown: e => { e.preventDefault(); pick(i); } }, it.label, it.sub ? h('span', { class: 'sub' }, it.sub) : null)));
    wrap.appendChild(list);
    list.scrollIntoView({ block: 'nearest' });   // внизу ящика подсказки иначе уходят под край
  };
  const pick = i => { const it = items[i]; close(); if (it) onPick(it); };
  input.setAttribute('autocomplete', 'off');
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < minLen) { items = []; close(); return; }
    timer = setTimeout(async () => { const my = ++seq; const r = await search(q); if (my === seq) { items = r; act = -1; render(); } }, 180);
  });
  input.addEventListener('keydown', e => {
    if (!list) return;
    if (e.key === 'ArrowDown') { act = Math.min(items.length - 1, act + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { act = Math.max(0, act - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter' && act >= 0) { pick(act); e.preventDefault(); }
    else if (e.key === 'Escape') { close(); e.stopPropagation(); }
  });
  input.addEventListener('blur', () => setTimeout(close, 120));
}

export function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = h('a', { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

let loadCount = 0;
export async function busy(promise) {
  const bar = document.querySelector('.loading-bar') || document.body.appendChild(h('div', { class: 'loading-bar' }));
  loadCount++; bar.style.opacity = 1; bar.style.width = '70%';
  try { return await promise; } finally {
    if (--loadCount === 0) { bar.style.width = '100%'; setTimeout(() => { bar.style.opacity = 0; bar.style.width = '0'; }, 250); }
  }
}
