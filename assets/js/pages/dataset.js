import { fetchDatasetUsage, getCatalog } from "../api/datasets.js";
import { organizationUrl } from "../api/organizations.js";
import { recordUnit } from "../ui/data-labels.js";
import { datasetUrl } from "../url.js";
import { renderDatasetUsage } from "../ui/dataset-usage.js";
import { datasetSheet, sheetFacts, sheetSection, wireSheetActions } from "../ui/dataset-sheet.js";
import { preparedData, preparedPassport } from "../ui/prepared-dataset.js";
import { esc, nf } from "../ui/format.js";
import { createDatasetApi } from "./dataset-api.js";

export function createDatasetPage({ store, view, ds, myReq, go, render, switchRole }) {
  var { apiSection, wireApi } = createDatasetApi();

  function accessBox(d) {
    var source = '<a href="https://doi.org/' + esc(d.doi) + '" target="_blank" rel="noopener">первоисточник на Zenodo ↗</a>';
    if (d.withheld) {
      return '<div class="card"><b>Только описание</b><p class="small muted" style="margin-top:6px">Это медицинские данные. CORE не публикует их строки и образец: здесь только описание подготовки. Данные и условия их использования — у авторов: ' + source + ".</p></div>";
    }
    return '<div class="card"><b>Открытые данные, подготовлены CORE</b><p class="small muted" style="margin-top:6px">CC BY 4.0: указывайте авторов набора и CORE как подготовившего данные. Здесь образец — ' + nf(d.sample_rows) + " из " + nf(d.rows) + " строк; полные данные опубликованы авторами: " + source + ".</p>" +
      files(d, "packages/" + d.slug + "/", true) + '<button class="btn btn-ghost btn-sm btn-block" id="toApi" style="margin-top:12px">API и SQL-запросы ↓</button></div>';
  }

  function files(d, base, live) {
    var f = [[d.zip, "Весь пакет (zip)", d.zip_kb + " КБ"], ["data/" + d.file, "Образец (CSV)", nf(d.sample_rows) + " строк"], ["codebook.csv", "Описание переменных, 3 языка", "CSV"],
      ["DATASHEET.md", "Паспорт набора и отчёт о качестве", "MD"], ["croissant.json", "Метаданные Croissant", "JSON"], ["LICENSE.txt", "Лицензия и как цитировать", "TXT"]];
    return '<div class="dl">' + f.map(function (x) {
      var href = x[0] === d.zip ? "packages/" + d.zip : base + x[0];
      return live ? '<a href="' + href + '" download data-dl>' + x[1] + "<span>" + x[2] + "</span></a>" : '<a aria-disabled="true" style="opacity:.55;pointer-events:none">' + x[1] + "<span>" + x[2] + "</span></a>";
    }).join("") + "</div>";
  }

  function vDataset(slug) {
    var S = store.s;
    var d = ds(slug); if (!d) { go("#catalog"); return; }
    const entry = (getCatalog() || []).find(item => item.id === slug);
    const organization = entry?.organizationId ? '<a href="' + esc(organizationUrl(entry.organizationId, "ru")) + '">' + esc(d.uni_ru) + '</a>' : esc(d.uni_ru);
    const descriptions = {
      terms: "Словарь узбекских географических терминов из школьных и вузовских учебников с переводами и частотами употребления.",
      insurance: "Ответы жителей Сырдарьинской области о страховании, доверии к страховщикам и намерении купить полис.",
      covid: "Данные о госпитализациях в Алматы за 2020–2021 годы. Можно сравнивать клинические исходы по календарным периодам.",
    };
    const api = apiSection(d);
    const buyer = S.user.role === "buyer";
    const accessLabel = d.withheld ? "Первоисточник" : "Файлы образца";
    const saved = store.favoriteIds().includes(slug);
    const actions = '<button class="sheet-primary" type="button" data-sheet-open="access">' + accessLabel + '</button>' +
      (api ? '<button class="sheet-text-action" type="button" data-sheet-open="api">Попробовать API</button>' : '') +
      (buyer ? '<button type="button" class="favorite-button" id="saveDataset" aria-pressed="' + saved + '">' + (saved ? "В избранном" : "В избранное") + '</button>' : '');
    const volume = d.key === "terms" ? nf(d.rows) + " терминов" : d.key === "insurance" ? nf(d.rows) + " респондента" : nf(d.rows) + " " + recordUnit(d.rows, "ru");
    view.innerHTML = '<div class="sheet-wrap"><a class="back" data-dataset-back href="' + esc(datasetUrl({ id: slug }, "ru")) + '">← К набору данных</a>' + datasetSheet({
      eyebrow: '<p class="sheet-kicker">Демонстрационный пример · ' + esc(d.field_ru) + ' · ' + esc(d.country) + '</p>',
      title: esc(d.title_ru), description: '<p class="sheet-intro">' + esc(descriptions[d.key]) + '</p>',
      source: '<p class="sheet-by">' + organization + ' · Подготовлено CORE</p>',
      facts: sheetFacts([volume, d.columns + " полей", "CC BY 4.0"]),
      actions: '<div class="sheet-actions">' + actions + '</div>',
      data: d.withheld ? "" : sheetSection("data", preparedData(d)),
      api: api ? sheetSection("api", api) : "",
      passport: sheetSection("passport", preparedPassport(d)),
      access: sheetSection("access", accessBox(d)),
      usage: '<div id="demoDatasetUsage" aria-live="polite"></div>',
    }) + '</div>';
    wireSheetActions(view);
    const usageBox = document.getElementById("demoDatasetUsage");
    async function loadUsage() {
      try {
        const rows = await fetchDatasetUsage(d.slug);
        if (usageBox.isConnected) usageBox.innerHTML = renderDatasetUsage(rows, "ru");
      } catch (error) {
        if (!usageBox.isConnected) return;
        usageBox.innerHTML = '<p class="err">Не удалось загрузить сведения об использовании.</p><button type="button" class="btn btn-ghost btn-sm">Повторить</button>';
        usageBox.querySelector("button").onclick = loadUsage;
      }
    }
    loadUsage();
    var favorite = document.getElementById("saveDataset");
    if (favorite) favorite.onclick = function () {
      if (!store.toggleFavorite(d.slug)) return;
      const active = store.favoriteIds().includes(d.slug);
      favorite.setAttribute("aria-pressed", String(active));
      favorite.textContent = active ? "В избранном" : "В избранное";
    };
    wireAccess(d);
  }

  function wireAccess(d) {
    var S = store.s;
    wireApi(d);
    const toApi = document.getElementById("toApi");
    if (toApi) toApi.onclick = () => view.querySelector('[data-sheet-open="api"]').click();
    Array.prototype.forEach.call(document.querySelectorAll("[data-dl]"), function (x) {
      x.addEventListener("click", function () { S.downloads++; var r = myReq(d.slug); if (r) r.downloads = (r.downloads || 0) + 1; store.save(); });
    });
  }

  return { vDataset };
}
