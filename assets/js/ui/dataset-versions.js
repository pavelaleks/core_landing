import { listDatasetVersions } from "../api/datasets.js";
import { formatReleaseDate, releaseDateISO } from "./dataset-release.js";
import { esc } from "./format.js";

const text = lang => ({
  en: { title: "Version history", hint: "Published version labels and dates. Files belong to the current dataset; older files are not archived here.", loading: "Loading versions…", empty: "No published versions recorded yet.", unknown: "Publication date unknown", current: "current", failed: "Could not load versions.", retry: "Retry" },
  ru: { title: "История версий", hint: "Номера версий и даты публикации. Здесь доступны файлы текущего набора; архив старых файлов не хранится.", loading: "Загружаем версии…", empty: "Опубликованных версий пока нет.", unknown: "Дата публикации неизвестна", current: "текущая", failed: "Не удалось загрузить версии.", retry: "Повторить" },
  uz: { title: "Versiyalar tarixi", hint: "Eʼlon qilingan versiyalar va sanalar. Bu yerda joriy toʻplam fayllari mavjud; eski fayllar arxivi saqlanmaydi.", loading: "Versiyalar yuklanmoqda…", empty: "Hali eʼlon qilingan versiyalar qayd etilmagan.", unknown: "Nashr sanasi nomaʼlum", current: "joriy", failed: "Versiyalarni yuklab boʻlmadi.", retry: "Qayta urinish" },
})[lang] || text("ru");

export function renderDatasetVersions(lang = "ru") {
  const labels = text(lang);
  return '<details class="dataset-version-history" data-dataset-versions><summary>' + labels.title + '</summary>' +
    '<p class="small muted">' + labels.hint + '</p><div data-version-list tabindex="-1" aria-label="' + labels.title + '" aria-live="polite"></div></details>';
}

export function bindDatasetVersions(root, datasetId, currentVersion, lang = "ru") {
  for (const panel of root.querySelectorAll("[data-dataset-versions]")) {
    if (panel.dataset.bound) continue;
    panel.dataset.bound = "true";
    const body = panel.querySelector("[data-version-list]"), labels = text(lang);
    let loaded = false, loading = false;
    const load = async ({ focus = false } = {}) => {
      if (loaded || loading || !panel.open) return;
      loading = true;
      const doc = panel.ownerDocument, initialFocus = doc.activeElement;
      let restoreFocus = focus && (panel.contains(initialFocus) || initialFocus === doc.body || initialFocus === doc.documentElement);
      const followFocus = event => {
        if (event.target !== initialFocus && event.target !== doc.body && event.target !== doc.documentElement) restoreFocus = false;
      };
      if (focus) doc.addEventListener("focusin", followFocus, true);
      body.innerHTML = '<p class="small muted" role="status">' + labels.loading + '</p>';
      try {
        const rows = await listDatasetVersions(datasetId);
        if (panel.isConnected === false) return;
        body.innerHTML = rows.length ? '<ul class="dataset-version-list">' + rows.map(row => {
          const date = formatReleaseDate(row.published_at, lang), iso = releaseDateISO(row.published_at);
          return '<li><span>' + esc(row.version) + (row.version === currentVersion ? ' <small>(' + labels.current + ')</small>' : '') + '</span><span class="small muted">' + (date ? '<time datetime="' + iso + '">' + esc(date) + '</time>' : labels.unknown) + '</span></li>';
        }).join("") + '</ul>' : '<p class="small muted">' + labels.empty + '</p>';
        loaded = true;
      } catch {
        if (panel.isConnected === false) return;
        body.innerHTML = '<p class="small err" role="alert">' + labels.failed + ' <button type="button" class="mvp-link">' + labels.retry + '</button></p>';
        body.querySelector("button").onclick = () => load({ focus: true });
      } finally {
        loading = false;
        if (focus) doc.removeEventListener("focusin", followFocus, true);
        if (restoreFocus && panel.isConnected !== false && root.contains(panel) && panel.open && body.getClientRects().length) body.focus();
      }
    };
    panel.addEventListener("toggle", load);
    if (panel.open) void load();
  }
}
