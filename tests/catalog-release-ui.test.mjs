import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
async function moduleAt(relative, mocks = {}) {
  const context = vm.createContext({ URL, URLSearchParams, setTimeout, clearTimeout, window: {} });
  const cache = new Map();
  function create(filename) {
    if (cache.has(filename)) return cache.get(filename);
    const values = mocks[path.relative(root, filename)];
    const module = values
      ? new vm.SyntheticModule(Object.keys(values), function () { for (const [key, value] of Object.entries(values)) this.setExport(key, value); }, { context, identifier: filename })
      : new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
        context, identifier: filename, initializeImportMeta(meta) { meta.url = new URL(path.relative(root, filename), "https://example.test/").href; },
      });
    cache.set(filename, module); return module;
  }
  const module = create(path.join(root, relative));
  await module.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
  await module.evaluate(); return module.namespace;
}

const baseItem = { id: "DS-release", t: "dataset", org: { ru: "Университет", en: "University" }, title: { ru: "Набор", en: "Dataset" }, f: "Research" };
async function catalog(lang = "ru") {
  const { createCatalogCard } = await moduleAt("assets/js/ui/catalog-card.js");
  return createCatalogCard({ lang, L: value => value[lang] || value.en || value.ru, tr: (en, ru, uz) => ({ en, ru, uz })[lang], esc: value => String(value ?? ""), nf: String, fieldName: String });
}

test("release dates use the UTC calendar day consistently in all three languages", async () => {
  const ui = await moduleAt("assets/js/ui/dataset-release.js");
  const value = "2026-12-09T00:30:00+03:00";
  assert.equal(ui.releaseDateISO(value), "2026-12-08");
  assert.equal(ui.formatReleaseDate(value, "en"), "2026-12-08");
  for (const lang of ["ru", "uz"]) assert.equal(ui.formatReleaseDate(value, lang), "08.12.2026");
  assert.equal(ui.releaseDateISO("2026-12-08 23:30:00-03:00"), "2026-12-09");
  assert.equal(ui.releaseDateISO("2026-12-09 00:30"), "2026-12-09");
  assert.equal(ui.releaseDateISO("2024-02-29"), "2024-02-29");
});

test("unknown and invalid dates never manufacture release information", async () => {
  const ui = await moduleAt("assets/js/ui/dataset-release.js");
  for (const value of [undefined, null, "", "bad date", "2026", "2026-02-29", "2026-02-31", "2026-13-01", "0000-01-01", "2026-12-09T24:00:00Z", "2026-12-09T12:00:00+25:00"]) {
    assert.equal(ui.formatReleaseDate(value, "ru"), "");
    assert.equal(ui.releaseDateISO(value), "");
  }
  assert.equal(ui.renderDatasetRelease({ publishedAt: "2026-02-31", updatedAt: "not a date", dataVersion: " " }), "");
  assert.equal(ui.renderDatasetRelease({ publicationYear: false }), "");
});

test("source year stays distinct from a known CORE publication and update", async () => {
  const ui = await moduleAt("assets/js/ui/dataset-release.js");
  const source = ui.renderDatasetRelease({ publicationYear: 2024, updatedAt: "2026-12-09" }, "ru");
  assert.match(source, /Публикация источника <time datetime="2024">2024<\/time>/);
  assert.match(source, /Карточка обновлена <time datetime="2026-12-09">09.12.2026<\/time>/);
  assert.doesNotMatch(source, /Впервые в CORE/);
  const native = ui.renderDatasetRelease({ publishedAt: "2026-12-09", publicationYear: 2024 }, "ru");
  assert.match(native, /Впервые в CORE/);
  assert.doesNotMatch(native, /2024|Публикация источника/);
  assert.match(ui.renderDatasetRelease({ publicationYear: 2024 }, "en"), /Source publication/);
  assert.match(ui.renderDatasetRelease({ publishedAt: "2026-12-09", updatedAt: "2026-12-09" }, "uz"), /Karta eʼlon qilingan va yangilangan/);
});

test("the current version is escaped and retained in full, including a long Cyrillic name", async () => {
  const ui = await moduleAt("assets/js/ui/dataset-release.js");
  const version = '<img src=x onerror="bad()">' + "Ж".repeat(255);
  const html = ui.renderDatasetRelease({ dataVersion: version });
  assert.match(html, /Версия <span class="dataset-release-version">/);
  assert.match(html, /&lt;img src=x onerror=&quot;bad\(\)&quot;&gt;/);
  assert.ok(html.includes("Ж".repeat(255)));
  assert.doesNotMatch(html, /<img|undefined/);
});

test("equal UTC publication and update days share one date while different days keep both meanings", async () => {
  const ui = await moduleAt("assets/js/ui/dataset-release.js");
  for (const lang of ["en", "ru", "uz"]) {
    const same = ui.renderDatasetRelease({ publishedAt: "2026-12-09T01:00:00Z", updatedAt: "2026-12-09T23:59:00Z" }, lang);
    assert.equal((same.match(/<time /g) || []).length, 1);
    const different = ui.renderDatasetRelease({ publishedAt: "2026-12-09T01:00:00Z", updatedAt: "2026-12-09T23:59:00-03:00" }, lang);
    assert.equal((different.match(/<time /g) || []).length, 2);
    assert.match(different, /datetime="2026-12-10"/);
  }
});

test("the metric follows offered material rather than native product type, with internal files taking precedence", async () => {
  const { datasetMetricMode: mode } = await moduleAt("assets/js/ui/dataset-metric-mode.js");
  const base = { kind: "dataset", licenseId: "open-cc-by-4-0", links: [{ type: "data", url: "https://elsewhere.test/data.csv" }] };
  assert.equal(mode({ ...base, hasFiles: false }), "source");
  assert.equal(mode({ ...base, hasFiles: null }), "source");
  assert.equal(mode({ ...base, hasFiles: true }), "files");
  assert.equal(mode({ ...base, licenseId: "by-agreement" }), "files");
  assert.equal(mode({ ...base, licenseId: "metadata-only", hasFiles: true }), "none");
  assert.equal(mode({ kind: "dataset", hasFiles: false }), "none");
  assert.equal(mode({ kind: "dataset", links: null }), "none");
  assert.equal(mode({ ...base, links: [{ type: "data", url: "https://example.test/data.csv" }] }), "download");
  assert.equal(mode({ id: "CORE-DS-0002" }), "sample");
});

test("catalog shows the source year once in release metadata rather than the old organization line", async () => {
  const render = await catalog();
  const html = render({ ...baseItem, y: 2024, dataVersion: "1.2" }, null, []);
  const oldMeta = /<p class="cat-meta">(.*?)<\/p>/.exec(html)[1];
  assert.doesNotMatch(oldMeta, /2024/);
  assert.equal((html.match(/>2024<\/time>/g) || []).length, 1);
  assert.match(html, /dataset-release-version">1.2/);
});

test("native files and agreement files use combined downloads while external and CORE previews keep their meaning", async () => {
  const render = await catalog();
  const native = render({ ...baseItem, licenseId: "open-cc-by-4-0", hasFiles: true }, null, []);
  assert.match(native, /data-stats-mode="files"/);
  assert.match(native, /Скачивания: <span data-metric="file_downloads">—/);
  assert.match(render({ ...baseItem, licenseId: "by-agreement", href: "https://example.test/private.csv" }, null, []), /data-stats-mode="files"/);
  const metadata = render({ ...baseItem, licenseId: "metadata-only", href: "https://example.test/private.csv" }, null, []);
  assert.match(metadata, /data-stats-mode="none"/);
  assert.doesNotMatch(metadata, /data-metric="file_downloads"|data-dataset-event=/);
  const external = render({ ...baseItem, t: "open", href: "https://doi.org/10.example/source" }, null, []);
  assert.match(external, /data-stats-mode="source"/);
  assert.doesNotMatch(external, /data-metric="file_downloads"|data-metric="downloads"/);
  const preview = render({ ...baseItem, id: "CORE-DS-0002", t: "base" }, null, []);
  assert.match(preview, /data-stats-mode="sample"/);
  assert.match(preview, /Скачивания образца/);
});

test("combined file downloads sum full and sample counts without treating missing or unsafe totals as zero", async () => {
  let counts = { views: 10, downloads: 5, sample_downloads: 2, source_opens: 100 };
  const ui = await moduleAt("assets/js/ui/dataset-metrics.js", {
    "assets/js/api/dataset-metrics.js": { fetchDatasetStats: async () => ({ DS: counts }), recordDatasetEvent: async () => counts },
  });
  const metric = { dataset: { metric: "file_downloads" }, textContent: "—" };
  const slot = { dataset: { datasetId: "DS" }, querySelectorAll: () => [metric] };
  const host = { querySelectorAll: () => [slot] };
  await ui.hydrateDatasetStats(host, "ru"); assert.equal(metric.textContent, "7");
  for (const next of [null, { downloads: 5 }, { downloads: -1, sample_downloads: 2 }, { downloads: Number.MAX_SAFE_INTEGER, sample_downloads: 1 }]) {
    counts = next; await ui.hydrateDatasetStats(host, "ru"); assert.equal(metric.textContent, "—");
  }
  counts = { downloads: 0, sample_downloads: 0 }; await ui.hydrateDatasetStats(host, "ru"); assert.equal(metric.textContent, "0");
});

test("newest sorting prefers the actual publication timestamp, falls back to source year and keeps ties stable", async () => {
  const { catalogPublishedOrder } = await moduleAt("assets/js/pages/catalog.js");
  const items = [
    { id: "unknown" }, { id: "source", y: 2025 }, { id: "published", publishedAt: "2026-12-09T12:00:00Z", y: 2020 },
    { id: "earlier", publishedAt: "2026-12-09T11:00:00Z" }, { id: "tie-1", y: 2024 }, { id: "tie-2", y: 2024 },
    { id: "invalid-falls-back", publishedAt: "2026-02-31", y: 2023 },
  ];
  assert.deepEqual(items.sort(catalogPublishedOrder).map(item => item.id), ["published", "earlier", "source", "tie-1", "tie-2", "invalid-falls-back", "unknown"]);
  assert.equal(catalogPublishedOrder({}, {}), 0);
});
