import { getRatingSummary, setRankingParticipation, listRatingEvents, listCoinTransactions, participationState, ratingErrorMessage, METRIC_NAMES, RATING_REASONS, COIN_REASONS, RANKING_FEE } from "../api/ratings.js";
import { databaseMessage } from "../api/query.js";
import { esc, nf } from "./format.js";
import { subscribeCoinBalance, readCoinBalance } from "../api/coin-balance.js";

/* Cabinet block: coin balance for everyone; free rating summary, journals and participation for scientists. */
const day = value => value ? new Date(value).toLocaleDateString("ru-RU") : "";
const title = product => product?.title?.ru || product?.title?.en || product?.title?.uz || "";
const coins = value => nf(value) + " " + coinWord(value);
subscribeCoinBalance(({ balance }) => {
  for (const node of document.querySelectorAll("[data-account-coin-balance]")) node.textContent = coins(balance);
});
function coinWord(value) {
  const n = Math.abs(Number(value)) % 100, last = n % 10;
  if (n > 10 && n < 20) return "коинов";
  return last === 1 ? "коин" : last >= 2 && last <= 4 ? "коина" : "коинов";
}

export function metricCards(summary) {
  const card = (label, value, note = "") => '<div class="rating-metric"><dt>' + esc(label) + '</dt><dd>' + value + '</dd>' + (note ? '<p class="small muted">' + esc(note) + '</p>' : '') + '</div>';
  return '<dl class="rating-metrics">' +
    card("Активность", "—", "Число входов в кабинет начнём считать позже.") +
    card("Продуктивность · с DOI", nf(summary.with_doi)) +
    card("Продуктивность · без DOI", nf(summary.without_doi)) +
    card("Востребованность", '<span class="muted">Нет данных</span>', "Показатель востребованности пока не рассчитывается.") +
    card("Лайки", nf(summary.likes)) +
    card("Коммуникативный", '<span class="muted">—</span>') +
    '</dl>';
}

function participationHtml(summary) {
  const state = participationState(summary);
  const status = state.enabled
    ? '<p class="profile-status is-verified">Вы в рейтинге учёных' + (state.paidUntil ? ' · следующая оплата ' + esc(day(state.paidUntil)) : '') + '</p>'
    : '<p class="profile-status">Участие выключено' + (state.paid ? ' · оплачено до ' + esc(day(state.paidUntil)) : '') + '</p>';
  const note = state.enabled ? '' : state.paid
    ? 'Оплаченный период ещё действует: включение бесплатно.'
    : 'При включении сразу списывается ' + RANKING_FEE + ' коинов, дальше — раз в месяц от этой даты. Если коинов не хватит, участие выключится, показатели в кабинете сохранятся.';
  return '<div class="rating-participation">' + status +
    '<p class="small">Имя, университет и показатели участников видны всем посетителям на странице <a href="' + new URL("../../../ru/scientists.html", import.meta.url).href + '">«Рейтинг учёных»</a>.</p>' +
    (note ? '<p class="small muted">' + note + '</p>' : '') +
    '<button type="button" class="btn ' + (state.enabled ? 'btn-ghost' : 'btn-primary') + ' btn-sm" id="rankingToggle"' + (state.canEnable ? '' : ' disabled') + '>' +
    (state.enabled ? 'Выключить участие' : state.needsFee ? 'Участвовать · ' + RANKING_FEE + ' коинов' : 'Включить участие') + '</button>' +
    (state.canEnable ? '' : !state.verified ? '<p class="small muted">Участие откроется после подтверждения профиля командой CORE.</p>'
      : '<p class="small muted">Недостаточно коинов: нужно ' + RANKING_FEE + '.</p>') +
    '<p id="rankingMessage" class="auth-message" role="status" aria-live="polite"></p></div>';
}

export function ratingEventsTable(events) {
  if (!events.length) return '<p class="small muted">Изменений пока нет.</p>';
  return '<table class="rating-journal"><thead><tr><th>Дата</th><th>Показатель</th><th>Было → стало</th><th>Обоснование</th></tr></thead><tbody>' +
    events.map(event => '<tr><td>' + esc(day(event.created_at)) + '</td><td>' + esc(METRIC_NAMES[event.metric] || event.metric) + '</td><td>' + nf(event.old_value) + ' → ' + nf(event.new_value) + '</td><td>' +
      esc(RATING_REASONS[event.reason] || event.reason) + (title(event.product) ? ' · ' + esc(title(event.product)) : '') + '</td></tr>').join("") + '</tbody></table>';
}

export function coinTable(rows) {
  if (!rows.length) return '<p class="small muted">Операций пока нет.</p>';
  return '<table class="rating-journal"><thead><tr><th>Дата</th><th>Операция</th><th>Сумма</th><th>Баланс</th></tr></thead><tbody>' +
    rows.map(row => '<tr><td>' + esc(day(row.created_at)) + '</td><td>' + esc(COIN_REASONS[row.reason] || row.reason) + (row.file_name ? ' · ' + esc(row.file_name) : title(row.product) ? ' · ' + esc(title(row.product)) : '') + '</td><td>' +
      (row.amount > 0 ? '+' : '−') + nf(Math.abs(row.amount)) + '</td><td>' + nf(row.balance_after) + '</td></tr>').join("") + '</tbody></table>';
}

function lazyDetails(container, id, load, render) {
  const details = container.querySelector("#" + id);
  details.addEventListener("toggle", async () => {
    if (!details.open || details.dataset.loaded) return;
    const body = details.querySelector(".rating-details-body");
    body.innerHTML = '<p class="small muted" role="status">Загружаем…</p>';
    try { body.innerHTML = render(await load()); details.dataset.loaded = "1"; }
    catch (error) { body.innerHTML = '<p class="err" role="alert">' + esc(databaseMessage(error)) + '</p>'; }
  });
}

export async function renderAccountRatings(container, userId) {
  if (!container) return;
  container.innerHTML = '<p class="small muted" role="status">Загружаем баланс…</p>';
  let summary;
  try { summary = await getRatingSummary(); }
  catch (error) {
    if (!container.isConnected) return;
    container.innerHTML = '<p class="err" role="alert">' + esc(databaseMessage(error)) + '</p><button type="button" class="mvp-link" id="retryRatings">Повторить</button>';
    container.querySelector("#retryRatings").onclick = () => renderAccountRatings(container, userId);
    return;
  }
  if (!container.isConnected || !summary) return;
  const snapshot = readCoinBalance(userId);
  if (!snapshot || summary.user_id !== userId) return;
  summary.coin_balance = snapshot.balance;
  container.innerHTML = '<section class="card auth-profile account-ratings">' +
    '<div class="coin-balance"><span class="kicker">Баланс</span><strong data-account-coin-balance>' + coins(summary.coin_balance) + '</strong></div>' +
    '<p class="small muted" id="earnCoins">Коины начисляются за полезные действия: +50 за анкету со связью с организацией, +50 за первую публикацию каждого продукта. Получение файла по соглашению — 30 коинов; повторное скачивание бесплатно.</p>' +
    (summary.is_scientist ? '<h2>Рейтинги</h2><p class="small muted">Сводка бесплатна. Считаются опубликованные продукты: датасеты, статьи и программы.</p>' + metricCards(summary) + participationHtml(summary) +
      '<details class="dataset-editor-section" id="ratingJournal"><summary>Журнал рейтингов</summary><div class="rating-details-body"></div></details>' : '') +
    '<details class="dataset-editor-section" id="coinJournal"><summary>Последние операции с коинами</summary><div class="rating-details-body"></div></details>' +
    '</section>';
  if (summary.is_scientist) {
    lazyDetails(container, "ratingJournal", () => listRatingEvents(userId), ratingEventsTable);
    const toggle = container.querySelector("#rankingToggle");
    toggle.onclick = async () => {
      const message = container.querySelector("#rankingMessage");
      toggle.disabled = true; message.textContent = "";
      try {
        await setRankingParticipation(!summary.ranking_enabled);
        await renderAccountRatings(container, userId);
      } catch (error) {
        message.textContent = ratingErrorMessage(error) || databaseMessage(error);
        toggle.disabled = false;
      }
    };
  }
  lazyDetails(container, "coinJournal", () => listCoinTransactions(userId), coinTable);
}
