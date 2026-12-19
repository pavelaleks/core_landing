import { h, toast } from '../ui.js';
import { signIn, resetPassword, CONFIG } from '../api.js';

const DEMO = [
  ['science@core.test', 'научный отдел'], ['dekan@core.test', 'декан факультета'],
  ['algebra@core.test', 'кафедра, отчёт в работе'], ['tahlil@core.test', 'кафедра, отчёт отправлен'], ['rektor@core.test', 'руководство'],
];

export function loginView({ onDone, invitationError = '' }) {
  const email = h('input', { class: 'inp', type: 'email', autocomplete: 'username', required: true, id: 'l-email' });
  const pass = h('input', { class: 'inp', type: 'password', autocomplete: 'current-password', required: true, id: 'l-pass' });
  const err = h('div', { class: 'err', role: 'alert' });
  const btn = h('button', { class: 'btn primary', type: 'submit', style: { height: '42px', justifyContent: 'center' } }, 'Войти');
  const form = h('form', { onsubmit: async e => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = 'Входим…';
      try { await signIn(email.value.trim(), pass.value); await onDone(); }
      catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'Войти'; }
    } },
    h('div', null, h('h1', null, 'Вход в кабинет'), h('p', { class: 'muted', style: { margin: 0 } }, 'Научная отчётность кафедр и вуза')),
    invitationError ? h('p', { class: 'err', role: 'alert' }, invitationError) : null,
    h('div', { class: 'fld' }, h('label', { for: 'l-email' }, 'Рабочая почта'), email),
    h('div', { class: 'fld' }, h('label', { for: 'l-pass' }, 'Пароль'), pass),
    err, btn,
    // на сайте пароль восстанавливают и аккаунт заводят в общем кабинете coredata.uz (тот же Auth)
    CONFIG.dev ? h('button', { type: 'button', class: 'btn ghost', style: { alignSelf: 'flex-start' }, onclick: async () => {
      if (!email.value.trim()) { err.textContent = 'Введите почту — пришлём ссылку для нового пароля'; email.focus(); return; }
      try { await resetPassword(email.value.trim()); toast('Если адрес есть в кабинете, на него придёт ссылка для нового пароля', 'good'); }
      catch (x) { err.textContent = x.message; }
    } }, 'Забыли пароль?')
    : h('div', { class: 'muted', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
        h('a', { href: '../app/index.html#reset-password' }, 'Забыли пароль?'),
        h('span', null, 'Вход — аккаунтом coredata.uz. Нет аккаунта? ', h('a', { href: '../app/index.html#register' }, 'Зарегистрируйтесь'),
          ', затем попросите научный отдел вуза открыть доступ.')),
    CONFIG.dev ? h('div', { class: 'devbox' },
      h('b', null, 'Локальная демо-база. '), 'Пароль у всех — из dev/gateway.py. Войти как: ',
      DEMO.map(([e, l], i) => [i ? ', ' : '', h('button', { type: 'button', onclick: () => { email.value = e; pass.focus(); } }, l)])) : null);
  return h('div', { class: 'login' },
    h('section', { class: 'art' },
      h('div', { class: 'brand' }, h('b', null, 'CORE'), h('span', { style: { color: '#9fb3d3' } }, 'Central Asia Data Studio')),
      h('div', null,
        h('h1', null, 'Научный отчёт кафедры — без Excel-папок и ручного сведения'),
        h('p', null, 'Кафедра вносит факты один раз. Кабинет проверяет их при вводе, собирает формы 1–18 министерства и показывает научному отделу, кто сдал, а кто нет.')),
      h('div', { class: 'facts' },
        h('div', null, h('b', null, '18 форм'), h('span', null, 'шаблона «Hisobot ilova» — кнопкой')),
        h('div', null, h('b', null, '1 запись'), h('span', null, 'на статью соавторов разных кафедр')),
        h('div', null, h('b', null, '4 шага'), h('span', null, 'кафедра → декан → научный отдел')))),
    h('section', { class: 'form' }, form));
}
