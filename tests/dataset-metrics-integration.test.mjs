import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const template = fs.readFileSync(path.join(root, "src/dataset-card.html"), "utf8");
const packages = JSON.parse(fs.readFileSync(path.join(root, "app/packages/index.json"), "utf8"));

async function moduleAt(relative, globals = {}, mocks = {}) {
  const context = vm.createContext({ URL, URLSearchParams, setTimeout, clearTimeout, window: {}, ...globals });
  const cache = new Map();
  function create(filename) {
    if (cache.has(filename)) return cache.get(filename);
    const values = mocks[path.relative(root, filename)];
    const module = values
      ? new vm.SyntheticModule(Object.keys(values), function () { for (const [key, value] of Object.entries(values)) this.setExport(key, value); }, { context, identifier: filename })
      : new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
        context, identifier: filename,
        initializeImportMeta(meta) { meta.url = new URL(path.relative(root, filename), "https://example.test/").href; },
      });
    cache.set(filename, module);
    return module;
  }
  const module = create(path.join(root, relative));
  await module.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
  await module.evaluate();
  return module.namespace;
}

test("catalog counters and click events distinguish full files, samples and external sources", async () => {
  const { createCatalogCard } = await moduleAt("assets/js/ui/catalog-card.js");
  const render = createCatalogCard({ lang: "ru", L: text => text.ru || text.en, tr: (en, ru) => ru, esc: value => String(value ?? ""), nf: String, fieldName: String });
  const item = { id: "CORE-DS-0001", t: "base", org: {}, title: { ru: "Набор" } };
  for (const [id, mode, action] of [["CORE-DS-0001", "download", "download"], ["CORE-DS-0002", "sample", "sample_download"], ["CORE-DS-0003", "sample", "sample_download"], ["regions", "download", "download"]]) {
    const html = render({ ...item, id }, null, []);
    assert.match(html, new RegExp('data-stats-mode="' + mode + '"'));
    assert.match(html, new RegExp('download data-dataset-event="' + action + '"'));
    assert.doesNotMatch(html, /data-dataset-event="view"/);
  }
  const external = render({ ...item, id: "W-source", t: "open", href: "https://doi.org/10.example/data" }, null, []);
  assert.match(external, /data-stats-mode="source"/);
  assert.match(external, /data-dataset-event="source_open"/);
  assert.doesNotMatch(external, /data-dataset-event="download"/);
  const data = render({ ...item, id: "DS-own", t: "dataset", links: [{ type: "data", url: "https://example.test/data.csv" }] }, null, []);
  assert.match(data, /data-stats-mode="download"/);
  const restricted = render({ ...item, license: { id: "metadata-only", name: { ru: "Метаданные" } } }, null, []);
  assert.match(restricted, /data-stats-mode="none"/);
  assert.doesNotMatch(restricted, /data-dataset-event=/);
});

async function details(input, pathname = "/ru/dataset.html") {
  const record = { id: "DS-metrics", kind: "dataset", publication_status: "published", title: { ru: "Датасет" }, description: {}, links: [], ...input };
  const views = [], bindings = [], redirects = [];
  const view = { innerHTML: "", isConnected: true, querySelectorAll: () => [], querySelector: () => null };
  const usage = { isConnected: true, innerHTML: "" };
  const metrics = {
    renderDatasetStats: ({ id, mode }) => '<span data-dataset-stats data-dataset-id="' + id + '" data-stats-mode="' + mode + '"></span>',
    bindDatasetMetricEvents: node => bindings.push(node),
    recordDatasetView: async (_, id) => views.push(id),
    hydrateDatasetStats: async () => {},
  };
  const safeLink = value => { try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) ? url.href : ""; } catch { return ""; } };
  const page = await moduleAt("assets/js/pages/dataset-records.js", {
    location: { pathname, search: "", replace: url => redirects.push(url) },
    fetch: async () => ({ ok: true, json: async () => packages }),
    document: {
      getElementById: id => id === "dataset-card-template" ? { innerHTML: template } : id === "recordUsage" ? usage : null,
      querySelector: () => ({ href: "" }), createElement: () => ({}), head: { append() {} },
    },
  }, {
    "assets/js/api/datasets.js": { listOwnDatasets: async () => [], getDataset: async () => record, saveDataset() {}, setPublicationStatus() {}, datasetFields() {}, fetchDatasetUsage: async () => [], listDatasetVersions: async () => [], apiBase: () => "https://example.test/app/api/v1/", safeLink },
    "assets/js/ui/dataset-metrics.js": metrics,
    "assets/js/api/dataset-metrics.js": { recordDatasetEvent: async () => ({}) },
    "assets/js/api/dataset-files.js": { listDatasetFiles: async () => [], uploadDatasetFile() {}, removeDatasetFile() {}, MAX_DATASET_FILE_SIZE: 50 * 1024 * 1024 },
    "assets/js/ui/dataset-files.js": { renderDatasetFiles: () => "", bindDatasetFileDownloads() {} },
    "assets/js/ui/like-button.js": { mountLike() {} },
  });
  await page.createDatasetRecords({ view, store: { load: () => ({ user: null }), cabinetUrl: () => "/app/index.html", catalogUrl: () => "/ru/catalog.html" }, getProfileState: () => ({ data: null }), publicView: true }).vDetails(record.id);
  return { html: view.innerHTML, views, bindings, redirects };
}

test("public details count the successful page and distinguish external data links from own files", async () => {
  const external = await details({ links: [{ type: "data", url: "https://repository.example/files" }] });
  assert.deepEqual(external.views, ["DS-metrics"]);
  assert.equal(external.bindings.length, 1);
  assert.match(external.html, /data-stats-mode="source"/);
  assert.match(external.html, /data-dataset-event="source_open"/);
  const own = await details({ links: [{ type: "data", url: "https://example.test/data.csv" }] });
  assert.match(own.html, /data-stats-mode="download"/);
  assert.match(own.html, /data-dataset-event="download"/);
  const restricted = await details({ license_id: "metadata-only", links: [{ type: "data", url: "https://example.test/private.csv" }] });
  assert.match(restricted.html, /data-stats-mode="none"/);
  assert.doesNotMatch(restricted.html, /private.csv|data-dataset-event=/);
});

test("prepared pages track ZIP and data CSV while metadata documents stay outside download counts", async () => {
  const result = await details({ id: packages[0].slug, kind: "prep" });
  assert.match(result.html, /data-stats-mode="download"/);
  assert.equal((result.html.match(/data-dataset-event="download"/g) || []).length, 2);
  for (const document of ["codebook.csv", "DATASHEET.md", "LICENSE.txt"]) {
    assert.match(result.html, new RegExp(document.replaceAll(".", "\\.") + '" download>'));
  }
});

test("redirects and unpublished products do not record a public view", async () => {
  const redirect = await details({}, "/app/index.html");
  assert.equal(redirect.redirects.length, 1);
  assert.equal(redirect.views.length, 0);
  const unpublished = await details({ publication_status: "draft" });
  assert.equal(unpublished.views.length, 0);
  assert.doesNotMatch(unpublished.html, /data-dataset-stats|data-dataset-event=/);
});
