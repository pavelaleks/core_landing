// Доступ к данным: только RPC-функции cab_* (supabase/migrations/0003_api.sql) и Supabase Auth.
import { createClient } from './vendor/supabase.js';

const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
export const CONFIG = window.CORE_CONFIG || (local ? { url: location.origin, key: 'dev-gateway', dev: true } : null);
if (!CONFIG) throw new Error('Не настроен адрес сервера: заполните env.js');

export const sb = createClient(CONFIG.url, CONFIG.key, {
  // тот же ключ сессии, что у сайта coredata.uz (assets/js/api/supabase-client.js): один вход на весь сайт
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'implicit',
          storageKey: CONFIG.dev ? 'core-cabinet-auth' : 'core-supabase-auth-v1' },
});

export class ApiError extends Error {}

// Сообщения базы → понятный текст. Ошибки функций cab_* (hint 'cab') уже написаны для человека.
const COLUMN = {
  title: 'название', organization: 'организация', full_name: 'ФИО', kind: 'вид', track: 'форма подготовки',
  degree: 'степень', company: 'компания', student_name: 'ФИО студента', result: 'результат', defense_date: 'дата защиты',
  person_id: 'человек', employment: 'занятость',
};
function humanize(err) {
  const m = err?.message || String(err);
  if (err?.hint === 'cab') return m;
  let x;
  if ((x = m.match(/null value in column "(\w+)"/))) return `Не заполнено обязательное поле «${COLUMN[x[1]] || x[1]}»`;
  if (/publications_doi_uq/.test(m)) return 'Публикация с таким DOI уже есть в базе вуза';
  if (/positions_person_id_unit_id_year_key/.test(m)) return 'Этот сотрудник уже есть в штате за этот год';
  if (/violates check constraint "(\w+)"/.test(m)) return 'Значение вне допустимых пределов — проверьте числа и даты';
  if (/row-level security|permission denied/.test(m)) return 'Нет права на это действие';
  if (/invalid input syntax for type (\w+)/.test(m)) return 'Неверный формат числа или даты';
  if (/JWT|token|Войдите/i.test(m)) return 'Сессия закончилась — войдите снова';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Нет связи с сервером. Проверьте интернет и повторите';
  if (/cannot (submit|endorse|return|accept|start) from (\w+)/.test(m)) return 'Статус отчёта уже изменился — обновите страницу';
  if ((x = m.match(/есть (\d+) блокирующих/))) return `Нельзя отправить: ${x[1]} ${x[1] === '1' ? 'ошибка' : 'ошибки'} в проверке`;
  return m;
}

export async function rpc(fn, args = {}) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new ApiError(humanize(error));
  return data;
}

export async function signIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new ApiError(/Invalid login/i.test(error.message) ? 'Неверная почта или пароль' : humanize(error));
  return data.session;
}
export const signOut = () => sb.auth.signOut();
export async function resetPassword(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) throw new ApiError(humanize(error));
}
export async function session() { return (await sb.auth.getSession()).data.session; }
