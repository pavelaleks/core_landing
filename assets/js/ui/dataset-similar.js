/* "Similar datasets" under a public dataset page. The list is computed at build time
   (tools/similar.py -> api/v0/similar.json), so it needs no server and refreshes with the catalog. */
import { esc } from "./format.js";
import { countryName, datasetTopicName } from "./data-labels.js";
import { datasetUrl } from "../url.js";

const siteRoot = new URL("../../../", import.meta.url);
let cache = null;

function load() {
  if (!cache) cache = fetch(new URL("api/v0/similar.json", siteRoot)).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
  cache.catch(() => { cache = null; });
  return cache;
}

export function renderSimilarDatasets(data, id, lang = "ru") {
  const ids = (data && data.similar && data.similar[id]) || [];
  const tr = (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
  const cards = ids.map(key => {
    const item = data.items[key];
    if (!item) return "";
    const title = item.t[lang] || item.t.en || item.t.ru || item.t.uz || key;
    const where = (item.c || []).length >= 4 ? tr("Central Asia", "Центральная Азия", "Markaziy Osiyo") : (item.c || []).map(c => countryName(c, lang)).join(", ");
    const topic = item.f ? datasetTopicName(item.f, lang) : "";
    const meta = [where, topic].filter(Boolean).join(" · ");
    return '<a class="similar-card" href="' + esc(datasetUrl({ id: key }, lang)) + '" data-track="Similar dataset">' +
      (meta ? '<span class="similar-meta">' + esc(meta) + '</span>' : '') + '<span class="similar-title">' + esc(title) + '</span></a>';
  }).filter(Boolean);
  if (!cards.length) return "";
  return '<h2>' + tr("Similar datasets", "Похожие наборы", "Oʻxshash toʻplamlar") + '</h2><div class="similar-list">' + cards.join("") + '</div>';
}

export async function mountSimilarDatasets(el, id, lang = "ru") {
  if (!el) return;
  try {
    const html = renderSimilarDatasets(await load(), id, lang);
    if (!el.isConnected) return;
    el.innerHTML = html;
    el.hidden = !html;
  } catch {
    el.hidden = true;
  }
}
