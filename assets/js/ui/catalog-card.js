import { renderDatasetUsage } from "./dataset-usage.js";
import { renderDatasetStats } from "./dataset-metrics.js";
import { renderDatasetRelease } from "./dataset-release.js";
import { datasetMetricMode } from "./dataset-metric-mode.js";
import { licenseName } from "../api/licenses.js";
import { organizationUrl } from "../api/organizations.js";
import { recordUnit } from "./data-labels.js";
import { datasetUrl, sourceLabel, isCoreDataset, safeLink } from "../url.js";

export function createCatalogCard({ lang, L, tr, esc, nf, fieldName, account, usageResource }) {
  const ART = new URL("../../illustrations/", import.meta.url);
  const TOPICS = [
    ["agro", /agric|biolog|food|veterin|plant|crop/],
    ["environment", /environment|earth|geograph|planet|climat|ecolog/],
    ["medicine", /medic|health|nurs|dent|pharmac|immun|neuro|genetic|biochem/],
    ["computing", /computer|mathemat|decision|informat/],
    ["engineering", /engineer|material|physic|energy|chemi/],
    ["economics", /econom|business|financ|account|manage/],
    ["education", /educat|pedagog/],
    ["language", /arts|humanit|linguist|language|literat/],
    ["social", /social|sociolog|psycholog/],
  ];
  function cardArt(it) {
    var topic = (it.f || "").toLowerCase(), theme = "dataset";
    if (it.id === "uzbek-geography-terms") theme = "language";
    else if (it.id === "insurance-literacy-syrdarya") theme = "social";
    else if (it.id === "covid-almaty-cohort") theme = "medicine";
    else for (const [name, test] of TOPICS) if (test.test(topic)) { theme = name; break; }
    return '<img class="cat-art" src="' + new URL("topic-" + theme + ".webp", ART).href + '" width="192" height="192" alt="" aria-hidden="true" loading="lazy" decoding="async">';
  }

  function card(it, currentUser, favoriteIds) {
    var ext = it.t === "open", demo = it.t === "prep" && it.st === "demo";
    var detailHref = datasetUrl(it, lang);
    var orgName = esc(it.org[lang] || it.org.ru || it.org.en || it.org.uz || "");
    var organization = it.organizationId ? '<a class="cat-org" href="' + esc(organizationUrl(it.organizationId, lang)) + '">' + orgName + '</a>' : orgName;
    var meta = [organization, esc((it.c || "").replace(/;\s*/g, " · ")), esc(fieldName(it.f))];
    if (it.t === "prep") meta.push(tr("Prepared by CORE", "Подготовлено CORE", "CORE tayyorlagan"));
    var facts = [];
    if (it.n != null) facts.push(nf(it.n) + " " + recordUnit(it.n, lang));
    if (it.tokens != null) facts.push(nf(it.tokens) + " " + tr("tokens", "токенов", "token"));
    var license = licenseName(it.license, lang) || it.lic;
    if (license) facts.push(esc(license));
    if (it.fm) facts.push(esc(it.fm));
    const root = new URL("../../../", import.meta.url);
    const licenseId = it.licenseId || it.license?.id;
    const restricted = ["metadata-only", "by-agreement"].includes(licenseId);
    const metricAction = type => ' data-dataset-event="' + type + '" data-dataset-id="' + esc(it.id) + '"';
    var actions = '<a class="btn btn-primary btn-sm" href="' + esc(detailHref) + '">' + tr("Dataset details", "О наборе", "Toʻplam haqida") + '</a>';
    if (ext && !restricted && safeLink(it.href)) actions += '<a class="sheet-text-action" href="' + esc(safeLink(it.href)) + '" target="_blank" rel="noopener"' + metricAction("source_open") + '>' + esc(sourceLabel(it.href, lang)) + ' ↗</a>';
    const downloads = { "CORE-DS-0001": "api/v0/datasets/universities/sample.csv", "CORE-DS-0002": "api/v0/datasets/uz_medical_facilities/sample.csv", "CORE-DS-0003": "api/v0/datasets/ca_publications/sample.csv", regions: "api/v0/regions.csv" };
    const fullDownload = ["CORE-DS-0001", "regions"].includes(it.id);
    if (downloads[it.id] && !restricted) actions += '<a class="sheet-text-action" href="' + esc(new URL(downloads[it.id], root).href) + '" download' + metricAction(fullDownload ? "download" : "sample_download") + '>' + (fullDownload ? tr("Download CSV", "Скачать CSV", "CSVʼni yuklab olish") : tr("Download sample", "Скачать образец", "Namunani yuklab olish")) + '</a>';
    const metricsMode = datasetMetricMode({ id: it.id, kind: it.t, licenseId, links: it.links, sourceUrl: it.href, hasFiles: it.hasFiles });
    if (account && (!currentUser || currentUser.role === "buyer")) {
      var saved = favoriteIds.indexOf(it.id) >= 0;
      actions += '<button type="button" class="favorite-button" data-favorite="' + esc(it.id) + '" aria-pressed="' + saved + '">' +
        (saved ? tr("Saved", "В избранном", "Saralanganlarda") : tr("Save dataset", "В избранное", "Saralanganlarga")) + '</button>';
    }
    var badge = demo ? '<div class="cat-tags"><span class="st st-api">' + tr("Demo example", "Демонстрационный пример", "Namoyish namunasi") + '</span></div>' : '';
    var description = it.desc ? L(it.desc) : "";
    var usageRows = usageResource?.rows?.[it.id] || [];
    return '<article class="cat-item card' + (isCoreDataset(it) ? " cat-core" : "") + '">' + badge +
      '<div class="cat-card-title">' + cardArt(it) + '<h3><a class="mvp-link-inline" href="' + esc(detailHref) + '">' + esc(L(it.title)) + '</a></h3></div><p class="cat-meta">' + meta.filter(Boolean).join(" · ") + "</p>" +
      renderDatasetRelease({ publishedAt: it.publishedAt, updatedAt: it.updatedAt, dataVersion: it.dataVersion, publicationYear: it.y }, lang) +
      (it.doi ? '<p class="dataset-doi cat-doi"><span class="dataset-doi-label">DOI</span> <a href="https://doi.org/' + esc(it.doi) + '" target="_blank" rel="noopener">' + esc(it.doi) + '</a></p>' : "") +
      (description ? '<p class="cat-desc">' + esc(description) + "</p>" : "") +
      renderDatasetStats({ id: it.id, lang, mode: metricsMode }) +
      (usageResource?.ready && usageRows.length ? renderDatasetUsage(usageRows, lang, true) : "") +
      '<div class="cat-foot"><span class="cat-facts">' + facts.join(" · ") + '</span><span class="cat-act">' + actions + "</span></div></article>";
  }

  return card;
}
