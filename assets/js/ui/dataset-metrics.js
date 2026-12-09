import { fetchDatasetStats, recordDatasetEvent } from "../api/dataset-metrics.js";
import { esc } from "./format.js";

const roots = new WeakMap();
const metricForMode = { download: "downloads", sample: "sample_downloads", source: "source_opens", files: "file_downloads" };
const language = lang => ["en", "ru", "uz"].includes(lang) ? lang : "ru";

function labels(lang) {
  return {
    en: { views: "Views", downloads: "Downloads", sample_downloads: "Sample downloads", source_opens: "Source opens", group: "Dataset statistics", hint: "At most one action of each type per browser and dataset per UTC day. Counts include data-link clicks and successful CORE file deliveries; combined downloads include samples. Source opens are tracked separately." },
    ru: { views: "Просмотры", downloads: "Скачивания", sample_downloads: "Скачивания образца", source_opens: "Переходы к источнику", group: "Статистика датасета", hint: "Не более одного действия каждого типа на браузер и набор за сутки UTC. Учитываются нажатия на ссылки данных и успешное получение файлов CORE; общий счётчик включает образцы. Переходы к источникам считаются отдельно." },
    uz: { views: "Koʻrishlar", downloads: "Yuklab olishlar", sample_downloads: "Namuna yuklab olishlar", source_opens: "Manbaga oʻtishlar", group: "Toʻplam statistikasi", hint: "Har bir brauzer va toʻplam uchun har bir harakat turi UTC boʻyicha kuniga bir marta hisoblanadi. Maʼlumot havolasini bosish va CORE faylini muvaffaqiyatli olish hisoblanadi; jami yuklab olishlarga namunalar ham kiradi. Manbaga oʻtishlar alohida hisoblanadi." },
  }[language(lang)];
}

export function renderDatasetStats({ id, lang = "ru", mode = "none" }) {
  const text = labels(lang), secondary = metricForMode[mode];
  const about = { en: "How we count", ru: "Как считаем", uz: "Qanday hisoblaymiz" }[language(lang)];
  const fields = ["views", ...(secondary ? [secondary] : [])];
  return '<div class="dataset-stats" data-dataset-stats data-dataset-id="' + esc(id) + '" data-stats-mode="' + (secondary ? mode : "none") + '" role="group" aria-label="' + esc(text.group) + '">' +
    fields.map(field => '<span class="dataset-stat">' + esc(text[field === "file_downloads" ? "downloads" : field]) + ': <span data-metric="' + field + '">—</span></span>').join(' <span aria-hidden="true">·</span> ') +
    '<details class="dataset-stats-help"><summary>' + esc(about) + '</summary><p>' + esc(text.hint) + '</p></details></div>';
}

function slots(root) {
  const result = [...(root?.querySelectorAll?.("[data-dataset-stats]") || [])];
  if (root?.matches?.("[data-dataset-stats]")) result.unshift(root);
  return result;
}

function fill(slot, stats, lang) {
  if (slot.isConnected === false) return;
  for (const item of slot.querySelectorAll("[data-metric]")) {
    const full = stats?.downloads, sample = stats?.sample_downloads;
    const count = item.dataset.metric === "file_downloads"
      ? Number.isSafeInteger(full) && full >= 0 && Number.isSafeInteger(sample) && sample >= 0 ? full + sample : null
      : stats?.[item.dataset.metric];
    item.textContent = Number.isSafeInteger(count) && count >= 0 ? count.toLocaleString(language(lang) === "en" ? "en-US" : language(lang) === "uz" ? "uz-UZ" : "ru-RU") : "—";
  }
}

function update(root, id, stats, lang) {
  for (const slot of slots(root)) if (slot.dataset.datasetId === id) fill(slot, stats, lang);
}

export async function hydrateDatasetStats(root, lang = "ru", { force = false } = {}) {
  const current = slots(root);
  if (!current.length) return;
  try {
    const rows = await fetchDatasetStats(current.map(slot => slot.dataset.datasetId), { force });
    for (const slot of current) fill(slot, rows[slot.dataset.datasetId], lang);
  } catch { /* Unknown statistics stay as dashes and never block the catalog. */ }
}

export function bindDatasetMetricEvents(root, lang = "ru") {
  if (!root?.addEventListener) return;
  if (roots.has(root)) { roots.get(root).lang = lang; return; }
  const state = { lang };
  roots.set(root, state);
  const clicked = event => {
    if (event.defaultPrevented || (event.type === "auxclick" ? event.button !== 1 : (event.button || 0) !== 0)) return;
    const target = event.target?.closest ? event.target : event.target?.parentElement;
    const action = target?.closest?.("[data-dataset-event]");
    if (!action || (root.contains && !root.contains(action))) return;
    const id = action.closest("[data-dataset-id]")?.dataset.datasetId;
    if (!id) return;
    // Navigation and file download continue immediately; this promise is independent.
    recordDatasetEvent(id, action.dataset.datasetEvent).then(stats => update(root, id, stats, state.lang)).catch(() => {});
  };
  root.addEventListener("click", clicked);
  root.addEventListener("auxclick", clicked);
}

export async function recordDatasetView(root, id, lang = "ru") {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    await new Promise(resolve => {
      const visible = () => {
        if (document.visibilityState === "hidden") return;
        document.removeEventListener("visibilitychange", visible);
        resolve();
      };
      document.addEventListener("visibilitychange", visible);
    });
  }
  if (root?.isConnected === false || !slots(root).some(slot => slot.isConnected !== false && slot.dataset.datasetId === id)) return;
  try { update(root, id, await recordDatasetEvent(id, "view"), lang); }
  catch { await hydrateDatasetStats(root, lang); }
}
