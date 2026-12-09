import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
async function moduleAt(relative, globals = {}) {
  const context = vm.createContext({ URL, setTimeout, clearTimeout, AbortController, window: {}, ...globals });
  const cache = new Map();
  function create(filename) {
    if (!cache.has(filename)) cache.set(filename, new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), { context, identifier: filename, initializeImportMeta(meta) { meta.url = pathToFileURL(filename).href; } }));
    return cache.get(filename);
  }
  const entry = create(path.join(root, relative));
  await entry.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
  await entry.evaluate();
  return entry.namespace;
}

test("catalog pagination follows actual rows returned when the server caps the page size", async () => {
  const source = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }], calls = [];
  const client = { from: () => ({ select: () => ({ range: async start => { calls.push(start); return { data: source.slice(start, start + 2), count: source.length, error: null }; } }) }) };
  const api = await moduleAt("assets/js/api/query.js", { window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } }, supabase: { createClient: () => client } });
  const result = await api.allRows("datasets");
  assert.deepEqual(Array.from(result, row => row.id), [1, 2, 3, 4, 5]);
  assert.deepEqual(calls, [0, 2, 4]);
});

test("contact requests retain arbitrary contacts and a lost-response retry creates one row", async () => {
  const saved = new Map();
  let failure;
  const client = { from: table => {
    assert.equal(table, "contact_requests");
    return { insert: async row => {
      if (failure) return { error: failure };
      if (saved.has(row.id)) return { error: { code: "23505" } };
      saved.set(row.id, JSON.parse(JSON.stringify(row)));
      return { error: null };
    } };
  } };
  const api = await moduleAt("assets/js/api/contact-requests.js", { window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } }, supabase: { createClient: () => client } });
  const values = { name: " Person ", contact: " @telegram-name ", consent: "on", page_url: "https://example.test/ru/", language: "ru" };
  await api.sendContactRequest(values, "same-retry-id");
  await api.sendContactRequest(values, "same-retry-id");
  assert.equal(saved.size, 1);
  assert.equal(saved.get("same-retry-id").contact, "@telegram-name");
  assert.equal(saved.get("same-retry-id").consent, true);
  await api.sendContactRequest({ ...values, contact: "", email: "person@example.test", form_variant: "detailed", org: "University", type: "university", dataset_id: "dataset-id" }, "detailed-id");
  assert.equal(saved.get("detailed-id").contact, "person@example.test");
  assert.equal(saved.get("detailed-id").dataset_id, "dataset-id");
  assert.equal(saved.get("detailed-id").details.org, "University");
  failure = { code: "42501" };
  await assert.rejects(api.sendContactRequest(values, "new-id"), error => error.code === "42501");
});

test("feedback uses the existing contact request type and keeps dataset context", async () => {
  const { quickContactForm } = await moduleAt("assets/js/ui/contact-form.js");
  const feedback = quickContactForm("ru", "result-123", "feedback");
  assert.match(feedback, /name="type" value="participation"/);
  assert.match(feedback, /data-dataset-id="result-123"/);
  assert.match(feedback, /Сообщение/);
  assert.match(feedback, /Отправить сообщение/);
  assert.match(feedback, /textarea name="comment"[^>]* required/);
  assert.doesNotMatch(quickContactForm("ru"), /textarea name="comment"[^>]* required/);
});

test("feedback rejects a whitespace-only message before sending a request", async () => {
  const { bindContactForms } = await moduleAt("assets/js/ui/contact-form.js");
  const input = (value, required = true) => ({ value, required, addEventListener() {}, setCustomValidity(message) { this.message = message; } });
  const elements = { name: input("Researcher"), contact: input("person@example.test"), comment: input("   ") };
  let submit;
  const form = {
    dataset: {}, elements, getAttribute: () => null,
    addEventListener: (type, handler) => { if (type === "submit") submit = handler; },
    reportValidity: () => Object.values(elements).every(element => !element.message),
    querySelector: () => { throw new Error("An invalid form must not prepare a request"); },
  };
  bindContactForms({ querySelectorAll: () => [form] }, "ru");
  await submit({ preventDefault() {} });
  assert.equal(elements.comment.message, "Заполните это поле.");
});

test("record labels agree with the count and dataset topics use the page language", async () => {
  const labels = await moduleAt("assets/js/ui/data-labels.js");
  for (const [count, word] of [[1, "запись"], [2, "записи"], [5, "записей"], [11, "записей"], [21, "запись"], [112, "записей"], [2982, "записи"]]) {
    assert.equal(labels.recordUnit(count, "ru"), word);
  }
  assert.equal(labels.recordUnit(1, "en"), "record");
  assert.equal(labels.recordUnit(21, "en"), "records");
  assert.equal(labels.recordUnit(3, "uz"), "yozuv");
  assert.equal(labels.datasetTopicName("Language and knowledge", "ru"), "Язык и знания");
  assert.equal(labels.datasetTopicName("Sociology and finance", "uz"), "Sotsiologiya va moliya");
});

test("an incomplete response cannot silently shorten the catalog", async () => {
  const client = { from: () => ({ select: () => ({ range: async () => ({ data: [], count: 3, error: null }) }) }) };
  const api = await moduleAt("assets/js/api/query.js", { window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } }, supabase: { createClient: () => client } });
  await assert.rejects(api.allRows("datasets"), /Incomplete database response/);
});

test("dataset edits retain other languages and distinguish unknown counts from zero", async () => {
  const api = await moduleAt("assets/js/api/datasets.js");
  const fields = api.datasetFields({ title: "Название", description: "Описание", countries: "uz, KZ", record_count: "0", token_count: "", links: [{ type: "source", title: "Источник", url: "https://example.org/data" }] }, "ru", { title: { en: "Existing title" }, description: { en: "Existing description" } });
  assert.equal(fields.title.en, "Existing title");
  assert.equal(fields.title.ru, "Название");
  assert.equal(fields.record_count, 0);
  assert.equal(fields.token_count, null);
  assert.deepEqual(Array.from(fields.countries), ["UZ", "KZ"]);
  assert.equal(fields.links[0].url, "https://example.org/data");
});

test("a short draft needs only a title and description and keeps omitted saved details", async () => {
  const api = await moduleAt("assets/js/api/datasets.js");
  const minimal = api.datasetFields({ title: "Название", description: "Описание" });
  assert.equal(minimal.license_id, null);
  assert.equal(minimal.token_count, null);

  const original = {
    title: { ru: "Прежнее название", en: "Existing title" }, description: { ru: "Описание", uz: "Tavsif" },
    category: "Research", countries: ["UZ", "KZ"], languages: ["uz", "ru"], record_count: 0,
    links: [{ type: "source", title: "Источник", url: "https://example.org/data" }], license_id: "metadata-only",
    token_count: 125, tokenizer: "example@1", token_method: "calculated", token_material: "text", data_version: "1"
  };
  const edited = api.datasetFields({ title: "Новое название", description: "Новое описание" }, "ru", original);
  assert.equal(edited.title.ru, "Новое название");
  assert.equal(edited.title.en, "Existing title");
  assert.equal(edited.description.uz, "Tavsif");
  for (const key of ["category", "countries", "languages", "record_count", "links", "license_id", "token_count", "tokenizer", "token_method", "token_material", "data_version"]) {
    assert.deepEqual(JSON.parse(JSON.stringify(edited[key])), original[key], key);
  }

  const cleared = api.datasetFields({ title: "Название", description: "Описание", category: "", countries: "", languages: "", record_count: "", links: [], license_id: "" }, "ru", original);
  assert.equal(cleared.category, "");
  assert.equal(cleared.countries.length, 0);
  assert.equal(cleared.languages.length, 0);
  assert.equal(cleared.record_count, null);
  assert.equal(cleared.links.length, 0);
  assert.equal(cleared.license_id, null);
  assert.equal(cleared.token_count, 125);
});

test("a token count for an earlier data version is cleared when the version changes", async () => {
  const api = await moduleAt("assets/js/api/datasets.js");
  const fields = api.datasetFields({ title: "Dataset", description: "Description", data_version: "2" }, "en", {
    token_count: 0, tokenizer: "example@1", token_method: "calculated", token_material: "text", data_version: "1"
  });
  assert.equal(fields.data_version, "2");
  for (const key of ["token_count", "tokenizer", "token_method", "token_material"]) assert.equal(fields[key], null);
});

test("a delayed dataset usage response leaves a replaced screen alone", async () => {
  let finishUsage;
  const usageResponse = new Promise(resolve => { finishUsage = resolve; });
  const usageBox = { isConnected: true, innerHTML: "" };
  const view = { innerHTML: "", querySelectorAll: () => [] };
  const record = { id: "DS-test", kind: "dataset", title: { ru: "Название" }, description: { ru: "Описание" }, links: [] };
  const client = { from: () => ({
    select() { return this; }, eq() { return this; }, order() { return this; },
    maybeSingle: async () => ({ data: record, error: null }),
    range: () => usageResponse
  }) };
  const page = await moduleAt("assets/js/pages/dataset-records.js", {
    URLSearchParams, location: { search: "" },
    window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } },
    supabase: { createClient: () => client },
    document: { getElementById: id => id === "dataset-card-template"
      ? { innerHTML: "{{title}}{{usage}}" }
      : usageBox.isConnected ? usageBox : null }
  });
  const records = page.createDatasetRecords({
    view, store: { load: () => ({ user: null }), catalogUrl: () => "catalog.html" },
    go: () => {}, getProfileState: () => ({ data: null })
  });
  await records.vDetails(record.id);
  usageBox.isConnected = false;
  view.innerHTML = "Another screen";
  finishUsage({ data: [], error: null, count: 0 });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(view.innerHTML, "Another screen");
  assert.equal(usageBox.innerHTML, "");
});

test("token claims require a method, tokenizer, material and version; executable links are rejected", async () => {
  const api = await moduleAt("assets/js/api/datasets.js");
  const base = { title: "Dataset", description: "Description", token_count: "0" };
  assert.throws(() => api.datasetFields(base), /токенизатор/);
  const fields = api.datasetFields({ ...base, tokenizer: "example@1", token_method: "calculated", token_material: "Text column", data_version: "1" });
  assert.equal(fields.token_count, 0);
  assert.throws(() => api.datasetFields({ title: "Dataset", description: "Description", links: [{ url: "javascript:alert(1)" }] }), /https/);
  assert.throws(() => api.datasetFields({ title: "Dataset", description: "Description", record_count: "-1" }), /неотрицательное/);
});

test("one consumer using metadata and data is counted once and demo evidence stays marked", async () => {
  const api = await moduleAt("assets/js/ui/dataset-usage.js");
  const consumer = { id: "one", type: "agent", name: { ru: "<Помощник>" }, url: "javascript:alert(1)", is_demo: true };
  const rows = ["metadata", "data"].map(usage_scope => ({ consumer_id: "one", consumer, usage_scope, purpose: { ru: "Проверка" }, is_demo: true }));
  assert.equal(api.groupUsage(rows).length, 1);
  const html = api.renderDatasetUsage(rows, "ru", true);
  assert.match(html, /Примеры применения · 1 · включая демо/);
  assert.match(html, /Метаданные/);
  assert.match(html, /Содержимое/);
  assert.match(html, /Демо/);
  assert.match(html, /&lt;Помощник&gt;/);
  assert(!html.includes("javascript:"));
});

test("dataset writes use the selected license ID without copying editable license terms", async () => {
  const api = await moduleAt("assets/js/api/datasets.js");
  const fields = api.datasetFields({ title: "Dataset", description: "Description", license_id: "by-agreement", license: "Uncontrolled text", license_url: "https://example.org/other", usage_terms: "Different terms" });
  assert.equal(fields.license_id, "by-agreement");
  for (const key of ["license", "license_url", "usage_terms"]) assert.equal(Object.hasOwn(fields, key), false);
});

test("license publication rules distinguish data files from examples of application", async () => {
  const api = await moduleAt("assets/js/api/licenses.js");
  assert.match(api.publicationLicenseMessage({}), /Выберите лицензию/);
  for (const license_id of ["metadata-only", "by-agreement"]) {
    assert.equal(api.publicationLicenseMessage({ license_id, links: [{ type: "example", url: "https://example.org/research" }] }), "");
    assert.match(api.publicationLicenseMessage({ license_id, links: [{ type: "data", url: "https://example.org/data.csv" }] }), /файлы данных/);
  }
  assert.equal(api.publicationLicenseMessage({ license_id: "open-cc-by-4-0", links: [{ type: "data" }] }), "");
});

test("license labels are localized and full texts resolve only to installed documents", async () => {
  const api = await moduleAt("assets/js/api/licenses.js");
  const license = { name: { ru: "Только метаданные", en: "Metadata only", uz: "Faqat metamaʼlumotlar" }, document_path: "documents/metadata-only.html" };
  assert.equal(api.licenseName(license, "en"), "Metadata only");
  assert.equal(api.licenseName(license, "ru"), "Только метаданные");
  assert.match(api.licenseUrl(license), /\/documents\/metadata-only\.html$/);
  assert.equal(api.licenseUrl({ document_path: "https://example.org/other" }), "");
  assert.equal(api.licenseUrl({ document_path: "documents/../private.html" }), "");
});

test("product type defaults to dataset, survives edits and rejects unknown values", async () => {
  const api = await moduleAt("assets/js/api/datasets.js");
  assert.equal(api.datasetFields({ title: "Название", description: "Описание" }).product_type, "dataset");
  assert.equal(api.datasetFields({ title: "Название", description: "Описание" }, "ru", { product_type: "software" }).product_type, "software");
  assert.equal(api.datasetFields({ title: "Название", description: "Описание", product_type: "article" }, "ru", { product_type: "software" }).product_type, "article");
  assert.throws(() => api.datasetFields({ title: "Название", description: "Описание", product_type: "video" }), /тип продукта/);
});

test("ranking participation: fee only without a paid period, paid period survives a zero balance", async () => {
  const api = await moduleAt("assets/js/api/ratings.js");
  const today = "2027-01-15";
  const off = api.participationState({ coin_balance: 50, ranking_enabled: false }, today);
  assert.equal(off.needsFee, true);
  assert.equal(off.canEnable, true);
  const poor = api.participationState({ coin_balance: 9, ranking_enabled: false, ranking_paid_until: "2027-01-15" }, today);
  assert.equal(poor.needsFee, true);
  assert.equal(poor.canEnable, false);
  const paid = api.participationState({ coin_balance: 0, ranking_enabled: false, ranking_paid_until: "2027-02-01" }, today);
  assert.equal(paid.needsFee, false);
  assert.equal(paid.canEnable, true);
  const on = api.participationState({ coin_balance: 0, ranking_enabled: true, ranking_paid_until: "2027-02-01" }, today);
  assert.equal(on.enabled, true);
  assert.equal(on.canEnable, true);
  const unverified = api.participationState({ coin_balance: 50, ranking_enabled: false, is_verified: false }, today);
  assert.equal(unverified.verified, false);
  assert.equal(unverified.canEnable, false);
  assert.equal(api.participationState({ coin_balance: 0, ranking_enabled: true, is_verified: false }, today).canEnable, true);
  assert.equal(api.ratingErrorMessage({ code: "P0001", message: "Недостаточно коинов" }), "Недостаточно коинов");
  assert.equal(api.ratingErrorMessage({ code: "23514", message: "internal" }), null);
});

test("cabinet journals name the metric, the change and the product, and escape titles", async () => {
  const ui = await moduleAt("assets/js/ui/account-ratings.js", { window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } } });
  const events = ui.ratingEventsTable([{ metric: "productivity_doi", old_value: 0, new_value: 1, reason: "doi_added", created_at: "2027-01-15T10:00:00Z", product: { title: { ru: "<b>Статья</b>" } } }]);
  assert.match(events, /Продуктивность · с DOI/);
  assert.match(events, /0 → 1/);
  assert.match(events, /Появление DOI · &lt;b&gt;Статья&lt;\/b&gt;/);
  assert.match(ui.ratingEventsTable([]), /Изменений пока нет/);
  const coins = ui.coinTable([{ amount: -10, reason: "ranking_fee", balance_after: 90, created_at: "2027-01-15T10:00:00Z" }, { amount: 50, reason: "profile_bonus", balance_after: 100, created_at: "2027-01-14T10:00:00Z" }]);
  assert.match(coins, /Участие в рейтинге учёных<\/td><td>−10<\/td><td>90/);
  assert.match(coins, /\+50/);
  const cards = ui.metricCards({ with_doi: 2, without_doi: 3, likes: 4 });
  assert.match(cards, /Нет данных/);
  assert.match(cards, /Коммуникативный<\/dt><dd><span class="muted">—/);
});

test("like button: pressed state, owner sees the count only, labels in three languages", async () => {
  const ui = await moduleAt("assets/js/ui/like-button.js", { window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } } });
  const liked = ui.likeButtonHtml({ liked: true, count: 1200, owner: false }, "ru");
  assert.match(liked, /aria-pressed="true"/);
  assert.match(liked, /♥/);
  assert.match(liked, /Вам нравится/);
  assert.doesNotMatch(liked, /disabled/);
  const own = ui.likeButtonHtml({ liked: false, count: 3, owner: true }, "en");
  assert.match(own, / disabled/);
  assert.match(own, /Likes of your product/);
  assert.match(ui.likeButtonHtml({ liked: false, count: 0, owner: false }, "uz"), /Yoqdi/);
});

test("likes call the server toggle and count, and read only the user's own like", async () => {
  const calls = [];
  const client = {
    rpc: async (name, args) => { calls.push([name, args.p_dataset]); return { data: name === "toggle_product_like" ? true : 7, error: null }; },
    from: table => { const query = { select: () => query, eq: (column, value) => { calls.push([table, column, value]); return query; }, maybeSingle: async () => ({ data: { dataset_id: "DS-1" }, error: null }) }; return query; },
  };
  const api = await moduleAt("assets/js/api/ratings.js", { window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } }, supabase: { createClient: () => client } });
  assert.equal(await api.toggleLike("DS-1"), true);
  assert.equal(await api.likeCount("DS-1"), 7);
  assert.equal(await api.hasMyLike("DS-1"), true);
  assert.deepEqual(calls, [["toggle_product_like", "DS-1"], ["product_like_count", "DS-1"], ["product_likes", "dataset_id", "DS-1"]]);
});

test("scientist ranking rows: localized organization, numbers, escaped names, empty state", async () => {
  const ui = await moduleAt("assets/js/ui/scientist-ranking.js");
  const row = { place: 1, name: "<i>Иванова</i>", organization_id: "UNI-UZ-0001", organization_name: "Base", name_ru: "Университет", name_en: "University", name_uz: "Universiteti", with_doi: 1200, without_doi: 2, likes: 3 };
  const ru = ui.scientistRows([row], "ru");
  assert.match(ru, /&lt;i&gt;Иванова&lt;\/i&gt;/);
  assert.match(ru, /ru\/organization\.html\?id=UNI-UZ-0001">Университет</);
  assert.match(ru, /<td>1\s200<\/td>/);
  assert.match(ru, /Нет данных/);
  assert.match(ui.scientistRows([row], "en"), /organization\.html\?id=UNI-UZ-0001">University<.*1,200/);
  assert.match(ui.scientistRows([{ ...row, name_uz: null }], "uz"), />Base</);
  assert.match(ui.scientistRows([], "uz"), /ishtirokchilar yoʻq/);
});

test("access requests use trusted account identity and reuse the RPC operation id", async () => {
  const saved = new Map();
  const client = { rpc: async (name, args) => {
    assert.equal(name, "request_product_access");
    if (!saved.has(args.p_request)) saved.set(args.p_request, { id: args.p_request, dataset_id: args.p_dataset, message: args.p_message, name: "Account name", contact: "account@example.test" });
    return { data: saved.get(args.p_request), error: null };
  } };
  const api = await moduleAt("assets/js/api/access.js", { window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } }, supabase: { createClient: () => client } });
  assert.throws(() => api.accessRequestRecord({ contact: "  " }, "DS-1", "id"), /contact/);
  await api.sendAccessRequest({ contact: " @person ", message: " Для исследования " }, "DS-1", "retry-id");
  await api.sendAccessRequest({ contact: " @person ", message: " Для исследования " }, "DS-1", "retry-id");
  assert.equal(saved.size, 1);
  assert.deepEqual({ ...saved.get("retry-id") }, { id: "retry-id", dataset_id: "DS-1", name: "Account name", contact: "account@example.test", message: "Для исследования" });
  assert.equal(api.grantExpiry(""), null);
  assert.equal(new Date(api.grantExpiry("2027-03-01")).getDate(), 1);
  assert.equal(api.grantActive({ expires_at: null }), true);
  assert.equal(api.grantActive({ expires_at: "2020-01-01T00:00:00Z" }), false);
  assert.equal(await api.getGrantedProduct("not-a-grant"), null);
});

test("owner creates or updates a personal grant; metadata grants never display files", async () => {
  const pages = await moduleAt("assets/js/pages/access-requests.js", { window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } } });
  const store = { cabinetUrl: hash => "https://example.test/app/index.html" + hash };
  const base = { id: "R1", dataset_id: "DS-1", contact: "<b>@x</b>", message: "", created_at: "2027-01-15T10:00:00Z", product: { title: { ru: "Статья" } } };
  const anonymous = pages.requestCard({ ...base, name: "", requester_id: null }, [], store);
  assert.match(anonymous, /Анонимный запрос/);
  assert.match(anonymous, /&lt;b&gt;@x/);
  assert.doesNotMatch(anonymous, /data-grant-form/);
  const signedIn = pages.requestCard({ ...base, name: "Аня", requester_id: "U2" }, [{ id: "G1", request_id: "R1", level: "partial", expires_at: null }], store);
  assert.match(pages.requestCard({ ...base, requester_id: "U2" }, [], store), /data-grant-form="R1"/);
  assert.doesNotMatch(signedIn, /data-grant-form="R1"/);
  assert.match(signedIn, /data-update-grant="G1"/);
  assert.match(signedIn, /Частичный · без срока/);
  assert.match(signedIn, /#grant\/G1/);
  const card = pages.grantedCard({ id: "DS-1", product_type: "software", level: "full", expires_at: null, title: { ru: "Программа" }, description: { ru: "Описание" }, author: "Аня", organization: { id: "UNI-1", name: "Вуз" }, likes: 2, created_at: "2027-01-01", updated_at: "2027-01-02" });
  assert.match(card, /Программа · доступ по выдаче/);
  assert.match(card, /пока не добавил файлы/);
  assert.doesNotMatch(card, /<a [^>]*href="https:\/\/example\.org/);
  assert.match(pages.grantedCard({ ...{ level: "metadata", title: {}, organization: {} } }), /только метаинформация/);
});
