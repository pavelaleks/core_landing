import { getRatingSummary, listRatingEvents, METRIC_NAMES, RATING_REASONS } from "../api/ratings.js";
import { databaseMessage } from "../api/query.js";
import { esc, nf } from "./format.js";

/* Cabinet block: the free summary of a scientist's published products and its journal. */
const day = value => value ? new Date(value).toLocaleDateString("ru-RU") : "";
const title = product => product?.title?.ru || product?.title?.en || product?.title?.uz || "";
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

export function ratingEventsTable(events) {
  if (!events.length) return '<p class="small muted">Изменений пока нет.</p>';
  return '<table class="rating-journal"><thead><tr><th>Дата</th><th>Показатель</th><th>Было → стало</th><th>Обоснование</th></tr></thead><tbody>' +
    events.map(event => '<tr><td>' + esc(day(event.created_at)) + '</td><td>' + esc(METRIC_NAMES[event.metric] || event.metric) + '</td><td>' + nf(event.old_value) + ' → ' + nf(event.new_value) + '</td><td>' +
      esc(RATING_REASONS[event.reason] || event.reason) + (title(event.product) ? ' · ' + esc(title(event.product)) : '') + '</td></tr>').join("") + '</tbody></table>';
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
  container.innerHTML = '<p class="small muted" role="status">Загружаем показатели…</p>';
  let summary;
  try { summary = await getRatingSummary(); }
  catch (error) {
    if (!container.isConnected) return;
    container.innerHTML = '<p class="err" role="alert">' + esc(databaseMessage(error)) + '</p><button type="button" class="mvp-link" id="retryRatings">Повторить</button>';
    container.querySelector("#retryRatings").onclick = () => renderAccountRatings(container, userId);
    return;
  }
  if (!container.isConnected) return;
  // Coins are frozen (task 010): no balance or ledger. Scientists keep the free summary.
  if (!summary || summary.user_id !== userId || !summary.is_scientist) { container.innerHTML = ""; return; }
  container.innerHTML = '<section class="card auth-profile account-ratings">' +
    '<h2>Показатели</h2><p class="small muted">Считаются опубликованные продукты: датасеты, статьи и программы.</p>' + metricCards(summary) +
    '<details class="dataset-editor-section" id="ratingJournal"><summary>Журнал показателей</summary><div class="rating-details-body"></div></details>' +
    '</section>';
  lazyDetails(container, "ratingJournal", () => listRatingEvents(userId), ratingEventsTable);
}
