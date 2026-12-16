import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const plain = value => JSON.parse(JSON.stringify(value));
async function moduleAt(relative, client = {}, globals = {}) {
  const context = vm.createContext({
    URL, setTimeout, clearTimeout, AbortController,
    crypto: { randomUUID: () => "11111111-1111-4111-8111-111111111111" },
    window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } },
    supabase: { createClient: () => client }, ...globals,
  });
  const cache = new Map();
  function create(filename) {
    if (!cache.has(filename)) cache.set(filename, new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
      context, identifier: filename, initializeImportMeta(meta) { meta.url = pathToFileURL(filename).href; },
    }));
    return cache.get(filename);
  }
  const entry = create(path.join(root, relative));
  await entry.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
  await entry.evaluate();
  return entry.namespace;
}
const store = { cabinetUrl: hash => "https://example.test/app/index.html" + hash };
const request = {
  id: "R1", dataset_id: "DS-1", requester_id: "U1", name: "Исследователь", contact: "person@example.test",
  organization_name: "Университет", message: "Для исследования", created_at: "2026-12-08T10:00:00Z",
  status: "pending", effective_status: "pending", product: { id: "DS-1", title: { ru: "Археология" }, owner_id: "A1" },
};

test("request API sends only the dataset, message and operation id; identity stays server-owned", async () => {
  const calls = [];
  const api = await moduleAt("assets/js/api/access.js", { rpc: async (name, args) => { calls.push({ name, args: plain(args) }); return { data: request, error: null }; } });
  await api.sendAccessRequest({ name: "Fake identity", contact: "spoof@example.test", message: "  Исследование  " }, "DS-1", "operation-id");
  assert.deepEqual(calls, [{ name: "request_product_access", args: { p_dataset: "DS-1", p_message: "Исследование", p_request: "operation-id" } }]);
  await api.listMyAccessRequests("DS-1");
  await api.listIncomingRequests("ignored-user-id");
  assert.deepEqual(calls.slice(1).map(call => call.name), ["list_my_access_requests", "list_incoming_access_requests"]);
  assert.deepEqual(calls[1].args, { p_dataset: "DS-1" });
  assert.deepEqual(calls[2].args, {});
});

test("server request errors are not mistaken for successful requests", async () => {
  let response = { error: "unavailable" };
  const api = await moduleAt("assets/js/api/access.js", { rpc: async () => ({ data: response, error: null }) });
  await assert.rejects(api.requestProductAccess("DS-1"), error => error.code === "unavailable");
  response = null;
  await assert.rejects(api.requestProductAccess("DS-1"), error => error.code === "unavailable");
});

test("a signed-in request has one optional comment and displays account identity as text", async () => {
  const ui = await moduleAt("assets/js/ui/access-request-form.js");
  const html = ui.accessRequestForm("ru", "DS-1", true, { identity: { name: '<img src=x>', contact: "person@example.test", organization_name: "Университет" } });
  assert.equal((html.match(/<textarea/g) || []).length, 1);
  assert.match(html, /textarea name="message"/);
  assert.doesNotMatch(html, /<input|textarea[^>]*required/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /person@example.test/);
  assert.match(html, /Доступ для исследований бесплатный/);
  assert.match(html, /Коммерческое использование — по договору с CORE, цена по запросу/);
  assert.doesNotMatch(html, /коин/);
});

test("guests sign in with dataset return context and cannot submit an anonymous paid request", async () => {
  const ui = await moduleAt("assets/js/ui/access-request-form.js");
  const html = ui.accessRequestForm("ru", "DS / 1", false);
  assert.match(html, /#login\/request\/DS%20%2F%201/);
  assert.match(html, /Войти и запросить/);
  assert.doesNotMatch(html, /<form|<input|<textarea/);
});

test("waiting and approved states never show another request form", async () => {
  const ui = await moduleAt("assets/js/ui/access-request-form.js");
  const waiting = ui.accessRequestForm("ru", "DS-1", true, { request });
  assert.match(waiting, /Запрос уже у автора/);
  assert.doesNotMatch(waiting, /<form|<textarea/);
  const approved = ui.accessRequestForm("ru", "DS-1", true, { request: { ...request, effective_status: "approved", grant_id: "G1" } });
  assert.match(approved, /#grant\/G1/);
  assert.match(approved, /Открыть доступные материалы/);
  assert.doesNotMatch(approved, /<form|<textarea/);
  const loading = ui.accessRequestForm("ru", "DS-1", true, { loading: true });
  assert.match(loading, /Проверяем ваш запрос/);
  assert.doesNotMatch(loading, /<form/);
});

test("declined, expired and revoked requests explain the state and allow a fresh request", async () => {
  const ui = await moduleAt("assets/js/ui/access-request-form.js");
  for (const [status, label] of [["declined", "Автор отклонил запрос"], ["expired", "Срок доступа истёк"], ["revoked", "Доступ отозван"]]) {
    const html = ui.accessRequestForm("ru", "DS-1", true, { request: { ...request, effective_status: status } });
    assert.ok(html.includes(label));
    assert.match(html, /Запросить снова/);
    assert.match(html, /<form/);
  }
  assert.match(ui.accessRequestForm("en", "DS-1", true), /price on request/);
  assert.doesNotMatch(ui.accessRequestForm("uz", "DS-1", true), /koin/);
});

function formFixture() {
  const values = { busy: null, replacements: [], status: { textContent: "", classList: { add() {}, remove() {} } }, button: { disabled: false }, handlers: [] };
  const panel = { set outerHTML(html) { values.replacements.push(html); } };
  values.form = {
    dataset: { datasetId: "DS-1" }, elements: { message: { value: "Для исследования" } }, isConnected: true,
    reportValidity: () => true,
    getAttribute: name => name === "aria-busy" ? values.busy : null,
    setAttribute: (name, value) => { if (name === "aria-busy") values.busy = value; },
    removeAttribute: name => { if (name === "aria-busy") values.busy = null; },
    querySelector: selector => selector === "[role=status]" ? values.status : values.button,
    closest: () => panel,
    addEventListener(type, handler) { assert.equal(type, "submit"); values.handlers.push(handler); },
  };
  values.root = { querySelectorAll: () => [values.form] };
  values.event = { preventDefault() {} };
  return values;
}

test("a lost-response retry keeps one operation id even after the message is edited", async () => {
  const fixture = formFixture(), calls = [];
  let first = true, changed;
  const client = { rpc: async (name, args) => {
    calls.push(plain(args));
    if (first) { first = false; throw new Error("lost response"); }
    return { data: request, error: null };
  } };
  const ui = await moduleAt("assets/js/ui/access-request-form.js", client);
  ui.bindAccessRequestForms(fixture.root, "ru", { onChanged: row => { changed = row; } });
  ui.bindAccessRequestForms(fixture.root, "ru");
  assert.equal(fixture.handlers.length, 1);
  await fixture.handlers[0](fixture.event);
  assert.match(fixture.status.textContent, /Текст сохранён/);
  assert.equal(fixture.form.elements.message.value, "Для исследования");
  fixture.form.elements.message.value = "Уточнение";
  await fixture.handlers[0](fixture.event);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].p_request, calls[1].p_request);
  assert.equal(calls[1].p_message, "Уточнение");
  assert.match(fixture.replacements[0], /Запрос уже у автора/);
  assert.equal(changed.id, request.id);
});

test("submitting twice while a request is pending starts one server operation", async () => {
  const fixture = formFixture();
  let resolve, attempts = 0;
  const ui = await moduleAt("assets/js/ui/access-request-form.js", { rpc: () => { attempts++; return new Promise(done => { resolve = done; }); } });
  ui.bindAccessRequestForms(fixture.root, "ru");
  const first = fixture.handlers[0](fixture.event);
  await new Promise(done => setImmediate(done));
  await fixture.handlers[0](fixture.event);
  assert.equal(attempts, 1); assert.equal(fixture.button.disabled, true);
  resolve({ data: request, error: null }); await first;
  assert.equal(fixture.button.disabled, false);
});

test("a response to a replaced request screen does not overwrite the next screen", async () => {
  const fixture = formFixture();
  let resolve;
  const ui = await moduleAt("assets/js/ui/access-request-form.js", { rpc: () => new Promise(done => { resolve = done; }) });
  ui.bindAccessRequestForms(fixture.root, "ru");
  const first = fixture.handlers[0](fixture.event);
  await new Promise(done => setImmediate(done));
  fixture.form.isConnected = false;
  resolve({ data: request, error: null }); await first;
  assert.equal(fixture.replacements.length, 0);
});

test("author inbox shows the account, organization and contact with a compact decision form", async () => {
  const pages = await moduleAt("assets/js/pages/access-requests.js");
  const html = pages.requestCard({ ...request, name: '<img src=x>', message: '<script>bad</script>' }, [], store);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /person@example.test/);
  assert.match(html, /Университет/);
  assert.match(html, /Открыть доступ/);
  assert.match(html, /Отклонить/);
  assert.match(html, /<details class="access-inbox-settings"><summary>Срок и объём доступа/);
  assert.match(html, /option value="full" selected/);
  assert.match(html, /<details class="access-inbox-message"/);
  assert.match(html, /&lt;script&gt;bad/);
  assert.doesNotMatch(html, /name="price"|name="contact"|name="name"/);
});

test("approved author requests edit the existing grant; ended requests do not create a second grant", async () => {
  const pages = await moduleAt("assets/js/pages/access-requests.js");
  const html = pages.requestCard({ ...request, status: "approved", effective_status: "approved", grant_id: "G1", level: "full", expires_at: null }, [], store);
  assert.match(html, /data-update-grant="G1"/);
  assert.match(html, /data-delete-grant="G1"/);
  assert.doesNotMatch(html, /data-grant-form|data-decline-request/);
  const ended = pages.requestCard({ ...request, effective_status: "revoked" }, [], store);
  assert.match(ended, /Доступ отозван/);
  assert.doesNotMatch(ended, /data-grant-form|data-decline-request/);
});

test("an expired grant can be extended without creating a new request or a second grant", async () => {
  const pages = await moduleAt("assets/js/pages/access-requests.js");
  const html = pages.requestCard({ ...request, effective_status: "expired", grant_id: "G1", level: "partial", expires_at: "2020-01-01T10:00:00Z" }, [], store);
  assert.match(html, /Продлить доступ/);
  assert.match(html, /data-update-grant="G1" data-request-id="R1"/);
  assert.match(html, /option value="partial" selected/);
  assert.doesNotMatch(html, /data-grant-form|data-decline-request/);
});

test("a legacy anonymous request can be closed without adding an approval form", async () => {
  const pages = await moduleAt("assets/js/pages/access-requests.js");
  const html = pages.requestCard({ ...request, requester_id: null }, [], store);
  assert.match(html, /data-decline-request="R1">Закрыть обращение/);
  assert.doesNotMatch(html, /<form|<input|<select|data-grant-form/);
  assert.match(html, /data-access-feedback role="status" aria-live="polite" aria-atomic="true"/);
});

test("responding to a request sends the decision and optional scope without charging the recipient", async () => {
  const calls = [];
  const api = await moduleAt("assets/js/api/access.js", { rpc: async (name, args) => { calls.push({ name, args: plain(args) }); return { data: request, error: null }; } });
  await api.createGrant(request, "full", "");
  await api.respondAccessRequest("R1", "decline");
  assert.deepEqual(calls.map(call => call.name), ["respond_access_request", "respond_access_request"]);
  assert.deepEqual(calls[0].args, { p_request: "R1", p_decision: "approve", p_level: "full", p_expires_at: null });
  assert.equal(calls[1].args.p_decision, "decline");
  assert.throws(() => api.respondAccessRequest("R1", "paid"), /decision/);
  assert.throws(() => api.respondAccessRequest("R1", "approve", "invalid"), /level/);
});

test("my requests show each state and offer files or a new request in the same access section", async () => {
  const pages = await moduleAt("assets/js/pages/access-requests.js");
  assert.match(pages.myRequestCard(request, store), /Автор получил ваш запрос/);
  assert.match(pages.myRequestCard({ ...request, effective_status: "approved", grant_id: "G1" }, store), /#grant\/G1/);
  for (const status of ["declined", "expired", "revoked"]) assert.match(pages.myRequestCard({ ...request, effective_status: status }, store), /Запросить снова/);
});

test("editing and revoking a request grant use the same decision RPC rather than direct grant writes", async () => {
  const calls = [];
  const api = await moduleAt("assets/js/api/access.js", {
    from() { throw new Error("A request grant must use the decision RPC"); },
    rpc: async (name, args) => { calls.push({ name, args: plain(args) }); return { data: request, error: null }; },
  });
  await api.updateGrant("G1", "partial", "2027-03-01", "R1");
  await api.deleteGrant("G1", "R1");
  assert.deepEqual(calls.map(call => call.name), ["respond_access_request", "respond_access_request"]);
  assert.equal(calls[0].args.p_request, "R1");
  assert.equal(calls[0].args.p_decision, "approve");
  assert.equal(calls[0].args.p_level, "partial");
  assert.ok(calls[0].args.p_expires_at);
  assert.equal(calls[1].args.p_request, "R1");
  assert.equal(calls[1].args.p_decision, "revoke");
});

test("the author grant controls carry the request id into both edit and revoke actions", async () => {
  const pages = await moduleAt("assets/js/pages/access-requests.js");
  const html = pages.requestCard({ ...request, effective_status: "approved", grant_id: "G1", level: "full" }, [], store);
  assert.match(html, /data-delete-grant="G1" data-request-id="R1"/);
  assert.match(html, /data-update-grant="G1" data-request-id="R1"/);
});

test("access inbox groups pending first and puts history behind one disclosure", async () => {
  const incoming = [request, { ...request, id: "R2", dataset_id: "DS-2", name: "Уже одобрено", status: "approved", effective_status: "approved", grant_id: "G2", level: "full" }];
  const client = { rpc: async name => ({ data: name === "list_incoming_access_requests" ? incoming : [], error: null }) };
  const view = { innerHTML: "", querySelectorAll: () => [] };
  const pages = await moduleAt("assets/js/pages/access-requests.js", client);
  await pages.createAccessRequestPages({ view, store }).vAccess();
  assert.match(view.innerHTML, /К вам обратились/);
  assert.match(view.innerHTML, /Мои запросы/);
  assert.match(view.innerHTML, /<details class="access-inbox-history"><summary>История обращений/);
  assert.ok(view.innerHTML.indexOf('data-request-id="R1"') < view.innerHTML.indexOf('class="access-inbox-history"'));
  assert.ok(view.innerHTML.indexOf('data-request-id="R2"') > view.innerHTML.indexOf('class="access-inbox-history"'));
});

function authorInboxFixture(initialRows) {
  const state = { rows: plain(initialRows), cards: new Map(), calls: [], focus: null, error: null, history: null };
  const feedbackNode = id => ({
    textContent: "", classList: { toggle() {} },
    focus() { state.focus = { id, type: "feedback" }; }, scrollIntoView() {},
  });
  function makeCard(row) {
    const attributes = new Map(), controls = {}, feedback = feedbackNode(row.id);
    const history = row.effective_status !== "pending" ? state.history : null;
    const card = {
      dataset: { requestId: row.id }, feedback, controls, isConnected: true,
      getAttribute: name => attributes.get(name) || null,
      setAttribute: (name, value) => attributes.set(name, value), removeAttribute: name => attributes.delete(name),
      querySelector: selector => selector === "[data-access-feedback]" ? feedback : null,
      querySelectorAll: selector => selector === "button" ? Object.values(controls).filter(node => node.kind === "button") : [],
      closest: selector => selector === ".access-inbox-history" ? history : null,
      focus() { state.focus = { id: row.id, type: "card" }; }, scrollIntoView() {},
    };
    const control = (key, dataset, kind = "button") => controls[key] = {
      dataset, kind, disabled: false, reportValidity: () => true,
      elements: { level: { value: row.level || "full" }, expires_on: { value: "" } },
      closest: selector => selector === "[data-incoming-request]" ? card : null,
    };
    if (row.effective_status === "pending") {
      if (row.requester_id) { control("approve", { grantForm: row.id }, "form"); control("submit", {}); }
      control("decline", { declineRequest: row.id });
    } else if (["approved", "expired"].includes(row.effective_status) && row.grant_id) {
      control("update", { updateGrant: row.grant_id, requestId: row.id }, "form"); control("submit", {});
      control("revoke", { deleteGrant: row.grant_id, requestId: row.id });
    }
    return card;
  }
  const selectors = { "[data-grant-form]": "approve", "[data-decline-request]": "decline", "[data-update-grant]": "update", "[data-delete-grant]": "revoke" };
  state.view = {
    get innerHTML() { return this.html || ""; },
    set innerHTML(html) {
      for (const card of state.cards.values()) card.isConnected = false;
      this.html = html; state.cards = new Map();
      if (!html.includes("access-inbox-section-heading")) return;
      state.history = state.rows.some(row => row.effective_status !== "pending") ? { open: false } : null;
      for (const row of state.rows) state.cards.set(row.id, makeCard(row));
    },
    querySelector: selector => selector === ".access-inbox-history" ? state.history : null,
    querySelectorAll(selector) {
      const cards = [...state.cards.values()];
      return selector === "[data-incoming-request]" ? cards : cards.map(card => card.controls[selectors[selector]]).filter(Boolean);
    },
  };
  state.client = { rpc: async (name, args) => {
    state.calls.push({ name, args: args === undefined ? null : plain(args) });
    if (name === "list_incoming_access_requests") return { data: plain(state.rows), error: null };
    if (name !== "respond_access_request") return { data: [], error: null };
    if (state.error) return { error: state.error };
    const row = state.rows.find(row => row.id === args.p_request);
    row.status = row.effective_status = { approve: "approved", decline: "declined", revoke: "revoked" }[args.p_decision];
    if (args.p_decision === "approve") { row.grant_id ||= "G1"; row.level = args.p_level; row.expires_at = args.p_expires_at; }
    return { data: plain(row), error: null };
  } };
  return state;
}

test("decision errors stay at the affected card in a long inbox and preserve entered conditions", async () => {
  const fixture = authorInboxFixture(Array.from({ length: 30 }, (_, index) => ({ ...request, id: "R" + index })));
  fixture.error = { message: "network failed" };
  const pages = await moduleAt("assets/js/pages/access-requests.js", fixture.client);
  await pages.createAccessRequestPages({ view: fixture.view, store }).vAccess();
  const card = fixture.cards.get("R0"), form = card.controls.approve;
  form.elements.level.value = "partial"; form.elements.expires_on.value = "2028-05-01";
  await form.onsubmit({ preventDefault() {} });
  assert.match(card.feedback.textContent, /Не удалось связаться/);
  assert.deepEqual(fixture.focus, { id: "R0", type: "feedback" });
  assert.equal(fixture.cards.get("R29").feedback.textContent, "");
  assert.equal(form.elements.level.value, "partial");
  assert.equal(form.elements.expires_on.value, "2028-05-01");
  assert.equal(card.controls.submit.disabled, false);
  assert.doesNotMatch(fixture.view.innerHTML, /id="accessMessage"/);
});

test("closing an anonymous request moves it to history and focuses its announced result", async () => {
  const fixture = authorInboxFixture([{ ...request, requester_id: null }]);
  const pages = await moduleAt("assets/js/pages/access-requests.js", fixture.client);
  await pages.createAccessRequestPages({ view: fixture.view, store }).vAccess();
  await fixture.cards.get("R1").controls.decline.onclick();
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(fixture.rows[0].effective_status, "declined");
  assert.equal(fixture.history.open, true);
  assert.deepEqual(fixture.focus, { id: "R1", type: "card" });
  assert.match(fixture.cards.get("R1").feedback.textContent, /Обращение закрыто/);
  const decisions = fixture.calls.filter(call => call.name === "respond_access_request");
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].args.p_request, "R1");
  assert.equal(decisions[0].args.p_decision, "decline");
});

test("approval, extension and revocation keep focus on the result instead of losing it on redraw", async () => {
  for (const action of ["approve", "update", "revoke"]) {
    const pending = action === "approve";
    const fixture = authorInboxFixture([{ ...request, effective_status: pending ? "pending" : "expired", grant_id: pending ? null : "G1", level: "partial" }]);
    const pages = await moduleAt("assets/js/pages/access-requests.js", fixture.client, { confirm: () => true });
    await pages.createAccessRequestPages({ view: fixture.view, store }).vAccess();
    const control = fixture.cards.get("R1").controls[action];
    if (action === "revoke") await control.onclick();
    else {
      control.elements.expires_on.value = "2028-05-01";
      await control.onsubmit({ preventDefault() {} });
    }
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(fixture.focus, { id: "R1", type: "card" }, action);
    assert.equal(fixture.history.open, true, action);
    assert.match(fixture.cards.get("R1").feedback.textContent, /Доступ открыт|Условия доступа обновлены|Доступ отозван/, action);
    assert.equal(fixture.calls.filter(call => call.name === "respond_access_request").length, 1, action);
    if (action === "update") assert.equal(fixture.rows[0].grant_id, "G1");
  }
});

test("finishing one decision keeps another in-flight request busy and eventually refreshes both results", async () => {
  const fixture = authorInboxFixture([request, { ...request, id: "R2" }]);
  const originalRpc = fixture.client.rpc;
  let releaseSecond;
  const secondPending = new Promise(resolve => { releaseSecond = resolve; });
  fixture.client.rpc = async (name, args) => {
    if (name === "respond_access_request" && args.p_request === "R2") await secondPending;
    return originalRpc(name, args);
  };
  const pages = await moduleAt("assets/js/pages/access-requests.js", fixture.client);
  await pages.createAccessRequestPages({ view: fixture.view, store }).vAccess();
  const second = fixture.cards.get("R2").controls.decline.onclick();
  await new Promise(resolve => setImmediate(resolve));
  await fixture.cards.get("R1").controls.approve.onsubmit({ preventDefault() {} });
  assert.equal(fixture.cards.get("R2").controls.decline.disabled, true);
  assert.equal(fixture.cards.get("R2").getAttribute("aria-busy"), "true");
  releaseSecond(); await second;
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(fixture.rows.map(row => row.effective_status), ["approved", "declined"]);
  assert.deepEqual(fixture.focus, { id: "R2", type: "card" });
  assert.match(fixture.cards.get("R2").feedback.textContent, /Запрос отклонён/);
  assert.equal(fixture.cards.get("R2").getAttribute("aria-busy"), null);
});
