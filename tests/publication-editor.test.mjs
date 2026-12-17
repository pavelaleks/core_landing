import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../assets/js/pages/dataset-records.js", import.meta.url), "utf8");
const noop = () => {};
const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

async function environment({ record, userId = "owner", lang = "ru", files = [], uploadFailure, profileState = { is_verified: true, organization_id: "UNI" }, requesterProfile, userInfo = {}, realRequestForm = false } = {}) {
  const calls = [], nodes = new Map(), downloads = [];
  const field = value => ({ value, focus: noop, selectedOptions: [] });
  const elements = {
    title: field("Название"), description: field("Описание"), language: field("ru"),
    countries: field(""), license_id: field("by-agreement"), product_type: field("dataset"),
    file_access_level: field("full"), dataset_files: { files: [], value: "" },
  };
  const attributes = new Map();
  const form = {
    elements, dataset: {}, isConnected: true,
    querySelectorAll: () => [], addEventListener: noop, reportValidity: () => true,
    setAttribute: (key, value) => attributes.set(key, value),
    getAttribute: key => attributes.get(key), removeAttribute: key => attributes.delete(key),
  };
  nodes.set("datasetForm", form);
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { innerHTML: "", textContent: "", isConnected: true, removeAttribute: noop, remove: noop });
    return nodes.get(id);
  };
  const requestSlot = { innerHTML: "", isConnected: true, querySelectorAll: () => [] };
  const view = { innerHTML: "", querySelector: selector => realRequestForm && selector === "[data-record-access-request]" ? requestSlot : null, querySelectorAll: () => [] };
  const location = { search: "", pathname: "/dataset.html", hash: "#datasets/new", replace: url => calls.push(["redirect", url]) };
  const document = { getElementById: node, querySelector: () => null, head: { append: noop }, createElement: () => ({}) };
  const hooks = {
    listOwnDatasets: async () => [], getDataset: async () => record,
    saveDataset: async (id, fields) => { calls.push(["save", id]); return { id: id || "DS-new", ...fields, owner_id: userId }; },
    setPublicationStatus: async (id, status) => { calls.push(["publish", id, status]); },
    datasetFields: values => ({ ...values }), fetchDatasetUsage: async () => [], safeLink: value => value || "",
    databaseMessage: error => error.message || error.code,
    organizationName: organization => organization?.name_ru || "University", organizationUrl: () => "organization.html",
    getProfile: async id => { calls.push(["profile", id]); return requesterProfile === undefined ? { is_verified: true } : requesterProfile; }, renderDatasetUsage: () => "",
    datasetSheet: slots => Object.values(slots).join(""), sheetFacts: () => "", sheetMeta: () => "", sheetSection: (key, content) => content,
    wireSheetActions: noop, preparedApiExample: () => "", preparedData: () => "", preparedPassport: () => "",
    listLicenses: async () => ["metadata-only", "by-agreement", "open-cc-by-4-0"].map(id => ({ id })),
    licenseName: license => license?.id || "", licenseDescription: license => license?.id || "", licenseUrl: () => "",
    publicationLicenseMessage: fields => fields.license_id ? "" : "Выберите лицензию",
    COUNTRY_CODES: ["UZ"], countryName: code => code, languageName: value => value, tokenMethodName: value => value, datasetTopicName: value => value || "", recordUnit: () => "записей",
    esc, nf: String, toast: text => calls.push(["toast", text]),
    datasetUrl: item => "https://example.test/dataset.html?id=" + item.id, sourceLabel: () => "Source", datasetBackLink: () => "",
    quickContactForm: () => "CORE contact", bindContactForms: noop, mountLike: noop,
    accessRequestForm: () => "Авторский запрос доступа", bindAccessRequestForms: noop, listMyAccessRequests: async () => [], requestProductAccess: noop, accessRequestStatus: request => request?.effective_status || request?.status || "pending",
    renderDatasetStats: () => "", bindDatasetMetricEvents: noop, recordDatasetView: async () => {}, hydrateDatasetStats: async () => {}, recordDatasetEvent: async (id, type) => { calls.push(["metric", id, type]); },
    renderDatasetRelease: () => "", renderDatasetVersions: () => "", bindDatasetVersions: noop,
    datasetMetricMode: () => "none",
    loadSourceMeta: async () => null, renderAuthors: () => "", renderAbstract: () => "", renderCitation: () => "", bindCitation: noop, schemaFields: () => ({}), renderLoader: () => "", bindLoader: noop,
    renderDoiLine: () => "", bindDoiLine: noop, mountDoiPanel: (slot, options) => calls.push(["doi", options.datasetId]), doiUrl: doi => "https://doi.org/" + doi,
    mountSimilarDatasets: noop,
    listDatasetFiles: async id => { calls.push(["files", id]); return files; },
    uploadDatasetFile: async (id, file, level) => {
      calls.push(["upload", id, file.name, level]);
      if (uploadFailure?.(file)) throw new Error("Ошибка загрузки");
      return { id: file.name, filename: file.name, access_level: level, ready: true };
    },
    removeDatasetFile: async file => calls.push(["remove", file.id]), MAX_DATASET_FILE_SIZE: 52428800,
    renderDatasetFiles: rows => rows.map(file => '<button data-test-file="' + esc(file.id) + '">' + esc(file.filename) + '</button>').join(""),
    bindDatasetFileDownloads: (root, rows, language, options) => downloads.push({ rows, language, options }),
  };
  const context = vm.createContext({
    URL, URLSearchParams, console, location, document, confirm: () => true,
    CSS: { escape: value => value },
    history: { replaceState: (state, title, url) => { location.hash = url.slice(url.indexOf("#")); } },
    FormData: class { constructor() { return Object.entries(elements).map(([name, value]) => [name, value.value]); } },
  });
  const entry = new vm.SourceTextModule(source, { context, initializeImportMeta: meta => { meta.url = "https://example.test/assets/js/pages/dataset-records.js"; } });
  const dependencies = new Map();
  for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*"([^"]+)";/g)) {
    const names = match[1].split(",").map(name => name.trim());
    dependencies.set(match[2], new vm.SyntheticModule(names, function () {
      for (const name of names) { assert(Object.hasOwn(hooks, name), "Missing mock " + name); this.setExport(name, hooks[name]); }
    }, { context }));
  }
  if (realRequestForm) {
    const formSource = fs.readFileSync(new URL("../assets/js/ui/access-request-form.js", import.meta.url), "utf8");
    const formModule = new vm.SourceTextModule(formSource, { context, initializeImportMeta: meta => { meta.url = "https://example.test/assets/js/ui/access-request-form.js"; } });
    const formDependencies = new Map();
    for (const match of formSource.matchAll(/import\s*\{([^}]+)\}\s*from\s*"([^"]+)";/g)) {
      const names = match[1].split(",").map(name => name.trim());
      formDependencies.set(match[2], new vm.SyntheticModule(names, function () { for (const name of names) this.setExport(name, hooks[name]); }, { context }));
    }
    await formModule.link(specifier => formDependencies.get(specifier));
    dependencies.set("../ui/access-request-form.js", formModule);
  }
  await entry.link(specifier => dependencies.get(specifier));
  await entry.evaluate();
  const pages = entry.namespace.createDatasetRecords({
    view, language: lang, publicView: true,
    store: { load: () => ({ user: userId ? { id: userId, ...userInfo } : null }), cabinetUrl: path => "/app/index.html" + path, catalogUrl: () => "catalog.html" },
    go: path => calls.push(["go", path]), getProfileState: () => ({ data: profileState }),
  });
  return { pages, calls, view, nodes, elements, form, downloads, requestSlot };
}

const event = { preventDefault: noop, submitter: { value: "publish" } };
const file = name => ({ name, size: 10, lastModified: 1 });

test("new product uploads its selected files after draft creation and before publication", async () => {
  const env = await environment();
  await env.pages.vEditor();
  env.elements.file_access_level.value = "partial";
  env.elements.dataset_files.files = [file("sample.csv")];
  env.elements.dataset_files.onchange();
  await env.form.onsubmit(event);
  assert.deepEqual(env.calls.filter(([kind]) => ["save", "upload", "publish", "go"].includes(kind)), [
    ["save", undefined], ["upload", "DS-new", "sample.csv", "partial"],
    ["publish", "DS-new", "published"], ["go", "#dataset/DS-new"],
  ]);
});

test("a failed upload keeps only unfinished files queued and does not publish", async () => {
  let failed = false;
  const env = await environment({ uploadFailure: file => file.name === "full.csv" && !failed && (failed = true) });
  await env.pages.vEditor();
  env.elements.dataset_files.files = [file("sample.csv"), file("full.csv")];
  env.elements.dataset_files.onchange();
  await env.form.onsubmit(event);
  assert.equal(env.calls.some(([kind]) => kind === "publish"), false);
  assert.match(env.nodes.get("datasetMessage").textContent, /Черновик сохранён.*Ошибка загрузки/);
  assert.match(env.nodes.get("datasetPendingFiles").innerHTML, /full.csv/);
  assert.doesNotMatch(env.nodes.get("datasetPendingFiles").innerHTML, /sample.csv/);
  await env.form.onsubmit(event);
  assert.equal(env.calls.filter(([kind, , name]) => kind === "upload" && name === "sample.csv").length, 1);
  assert.equal(env.calls.filter(([kind]) => kind === "publish").length, 1);
  assert.equal(env.calls.filter(([kind, id]) => kind === "save" && id === "DS-new").length, 1);
});

test("agreement cards show the public demo files (RLS returns only those) and route requests to the author", async () => {
  // 013: the database returns only ready `partial` files of a published by-agreement product to non-owners.
  const record = { id: "DS-closed", owner_id: "owner", kind: "dataset", publication_status: "published", license_id: "by-agreement", title: { ru: "Закрытый набор" }, description: {}, links: [] };
  const env = await environment({ record, userId: "recipient", files: [{ id: "demo", filename: "demo.csv", ready: true, access_level: "partial" }] });
  await env.pages.vDetails(record.id);
  assert.deepEqual(env.calls.filter(([kind]) => kind === "files"), [["files", "DS-closed"]]);
  assert.match(env.view.innerHTML, /demo.csv/);
  assert.match(env.view.innerHTML, /Демо-часть открыта всем/);
  assert.match(env.view.innerHTML, /Авторский запрос доступа/);
  assert.match(env.view.innerHTML, /class="sheet-primary" data-sheet-open="access">Запросить доступ/);
  assert.match(env.view.innerHTML, /Коммерческое использование — по договору с CORE/);
});

test("unpublished agreement cards still hide files from other accounts", async () => {
  const record = { id: "DS-draft", owner_id: "owner", kind: "dataset", publication_status: "unpublished", license_id: "by-agreement", title: { ru: "Черновик" }, description: {}, links: [] };
  const env = await environment({ record, userId: "recipient", files: [{ id: "demo", filename: "demo.csv", ready: true, access_level: "partial" }] });
  await env.pages.vDetails(record.id);
  assert.equal(env.calls.some(([kind]) => kind === "files"), false);
  assert.doesNotMatch(env.view.innerHTML, /demo.csv/);
});

test("open public cards show ready files to guests and do not ask author permission", async () => {
  const record = { id: "DS-open", owner_id: "owner", kind: "dataset", publication_status: "published", license_id: "open-cc-by-4-0", title: { en: "Open data" }, description: {}, links: [] };
  const env = await environment({ record, userId: null, lang: "en", files: [{ id: "ready", filename: "open.csv", ready: true }, { id: "unfinished", filename: "unfinished.csv", ready: false }] });
  await env.pages.vDetails(record.id);
  assert.deepEqual(env.calls.filter(([kind]) => kind === "files"), [["files", "DS-open"]]);
  assert.match(env.view.innerHTML, /open.csv/);
  assert.doesNotMatch(env.view.innerHTML, /unfinished.csv|Авторский запрос доступа/);
  assert.match(env.view.innerHTML, /Download files/);
  assert.deepEqual(Array.from(env.downloads.at(-1).rows, row => row.id), ["ready"]);
});

test("a public requester loads their profile without blocking the card and displays identity as text", async () => {
  let resolveProfile;
  const profile = new Promise(resolve => { resolveProfile = resolve; });
  const record = { id: "DS-closed", owner_id: "owner", kind: "dataset", publication_status: "published", license_id: "by-agreement", title: { ru: "Закрытый набор" }, description: {}, links: [] };
  const env = await environment({ record, userId: "recipient", userInfo: { email: "scientist@example.test" }, profileState: null, requesterProfile: profile, realRequestForm: true });
  await env.pages.vDetails(record.id);
  assert.match(env.view.innerHTML, /Закрытый набор/);
  assert.match(env.requestSlot.innerHTML, /Проверяем ваш запрос/);
  assert.deepEqual(env.calls.filter(([kind]) => kind === "profile"), [["profile", "recipient"]]);
  resolveProfile({ name: "Мария Петрова", organization: { name_ru: "Университет Самарканда" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(env.requestSlot.innerHTML, /Мария Петрова.*Университет Самарканда.*scientist@example.test/);
  assert.match(env.requestSlot.innerHTML, /textarea name="message"/);
  assert.doesNotMatch(env.requestSlot.innerHTML, /<input/);
});

test("a failed requester profile lookup keeps the card and uses the signed-in email", async () => {
  const record = { id: "DS-closed", owner_id: "owner", kind: "dataset", publication_status: "published", license_id: "by-agreement", title: { ru: "Закрытый набор" }, description: {}, links: [] };
  const profile = Promise.reject(new Error("Profile unavailable"));
  // The rejection is consumed by the page after the test environment is linked.
  profile.catch(() => {});
  const env = await environment({ record, userId: "recipient", userInfo: { email: "scientist@example.test" }, profileState: null, requesterProfile: profile, realRequestForm: true });
  await env.pages.vDetails(record.id);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(env.view.innerHTML, /Закрытый набор/);
  assert.match(env.requestSlot.innerHTML, /scientist@example.test/);
  assert.match(env.requestSlot.innerHTML, /Отправить запрос/);
  assert.doesNotMatch(env.requestSlot.innerHTML, /<input/);
});

test("successful native file deliveries count full files and samples, including agreement files, but drafts do not count", async () => {
  for (const status of ["published", "draft"]) {
    const record = { id: "DS-owned", owner_id: "owner", kind: "dataset", publication_status: status, license_id: "by-agreement", title: { ru: "Набор" }, description: {}, links: [] };
    const env = await environment({ record, files: [{ id: "sample", ready: true, filename: "sample.csv", access_level: "partial" }, { id: "full", ready: true, filename: "full.csv", access_level: "full" }] });
    await env.pages.vDetails(record.id);
    const binding = env.downloads.at(-1);
    for (const file of binding.rows) await binding.options.onDownloaded(file);
    assert.deepEqual(env.calls.filter(([kind]) => kind === "metric"), status === "published" ? [["metric", "DS-owned", "sample_download"], ["metric", "DS-owned", "download"]] : []);
  }
});
