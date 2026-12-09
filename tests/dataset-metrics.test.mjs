import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const visitor = "9f4ed75b-053a-4db4-bf76-2c2d5336ddcf";
const counts = (id, views = 0) => ({ dataset_id: id, views, downloads: 0, sample_downloads: 0, source_opens: 0 });
const json = value => JSON.parse(JSON.stringify(value));

async function setup({ rpc, fetch: fetcher, localStorage, session = null, now = Date.parse("2026-12-08T12:00:00Z"), document } = {}) {
  let time = now;
  const saved = new Map(), reads = [], writes = [];
  const storage = localStorage || { getItem: key => saved.get(key) || null, setItem: (key, value) => saved.set(key, value) };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [time])); }
    static now() { return time; }
  }
  const client = {
    auth: { getSession: async () => ({ data: { session }, error: null }) },
    rpc: async (name, args) => {
      reads.push({ name, args: json(args) });
      return rpc ? rpc(name, args) : { data: args.p_datasets.map(id => counts(id, 4)), error: null };
    },
  };
  const context = vm.createContext({
    URL, setTimeout, clearTimeout, AbortController, Date: Clock,
    crypto: { randomUUID: () => visitor },
    window: { localStorage: storage, CORE_CONFIG: { supabase: { url: "https://example.test/", publishableKey: "sb_publishable_test" } } },
    supabase: { createClient: () => client },
    fetch: async (url, options) => {
      writes.push({ url, options });
      return fetcher ? fetcher(url, options) : { ok: true, json: async () => counts(JSON.parse(options.body).p_dataset, 5) };
    },
    ...(document ? { document } : {}),
  });
  const cache = new Map();
  function create(filename) {
    if (!cache.has(filename)) cache.set(filename, new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
      context, identifier: filename, initializeImportMeta(meta) { meta.url = pathToFileURL(filename).href; },
    }));
    return cache.get(filename);
  }
  async function load(relative) {
    const entry = create(path.join(root, relative));
    if (entry.status === "unlinked") await entry.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
    if (entry.status === "linked") await entry.evaluate();
    return entry.namespace;
  }
  return { api: await load("assets/js/api/dataset-metrics.js"), ui: () => load("assets/js/ui/dataset-metrics.js"), reads, writes, saved, setTime: value => { time = value; } };
}

test("metrics batch uncached IDs, share overlapping requests and expire after a minute", async () => {
  let finish;
  const first = new Promise(resolve => { finish = resolve; });
  const env = await setup({ rpc: async (name, args) => {
    if (args.p_datasets.includes("a")) return first;
    return { data: args.p_datasets.map(id => counts(id)), error: null };
  } });
  const a = env.api.fetchDatasetStats(["a", "b", "a"]);
  const b = env.api.fetchDatasetStats(["b", "c"]);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(env.reads.map(call => call.args.p_datasets), [["a", "b"], ["c"]]);
  finish({ data: [counts("a"), counts("b")], error: null });
  assert.equal((await a).a.views, 0);
  assert.equal((await b).c.views, 0);
  await env.api.fetchDatasetStats(["a", "c"]);
  assert.equal(env.reads.length, 2);
  env.setTime(Date.parse("2026-12-08T12:01:01Z"));
  await env.api.fetchDatasetStats(["c"]);
  assert.equal(env.reads.length, 3);
});

test("a record refresh cannot be overwritten by an older pending batch response", async () => {
  let finish;
  const env = await setup({ rpc: () => new Promise(resolve => { finish = resolve; }) });
  const read = env.api.fetchDatasetStats(["a"]);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal((await env.api.recordDatasetEvent("a", "view")).views, 5);
  finish({ data: [counts("a", 3)], error: null });
  assert.equal((await read).a.views, 5);
  assert.equal((await env.api.fetchDatasetStats(["a"])).a.views, 5);
});

test("forced reads refresh an unexpired cache", async () => {
  let total = 4;
  const env = await setup({ rpc: () => Promise.resolve({ data: [counts("a", total)], error: null }) });
  assert.equal((await env.api.fetchDatasetStats(["a"])).a.views, 4);
  total = 9;
  assert.equal((await env.api.fetchDatasetStats(["a"], { force: true })).a.views, 9);
  assert.equal(env.reads.length, 2);
});

test("return invalidation waits for an older read then shares one genuinely fresh follow-up", async () => {
  const replies = [];
  const env = await setup({ rpc: () => new Promise(resolve => replies.push(resolve)) });
  const original = env.api.fetchDatasetStats(["a"]);
  await new Promise(resolve => setTimeout(resolve, 0));
  const firstReturn = env.api.fetchDatasetStats(["a"], { force: true });
  const sameReturn = env.api.fetchDatasetStats(["a"], { force: true });
  replies[0]({ data: [counts("a", 3)], error: null });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(env.reads.length, 2);
  replies[1]({ data: [counts("a", 8)], error: null });
  for (const result of await Promise.all([original, firstReturn, sameReturn])) assert.equal(result.a.views, 8);
  assert.equal(env.reads.length, 2);
});

test("a failed obsolete read does not consume the return refresh or discard known totals", async () => {
  const replies = [];
  const env = await setup({ rpc: () => new Promise(resolve => replies.push(resolve)) });
  const older = env.api.fetchDatasetStats(["a"]);
  await new Promise(resolve => setTimeout(resolve, 0));
  const returned = env.api.fetchDatasetStats(["a"], { force: true });
  replies[0]({ error: new Error("old request failed") });
  await assert.rejects(older, /old request failed/);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(env.reads.length, 2);
  replies[1]({ data: [counts("a", 6)], error: null });
  assert.equal((await returned).a.views, 6);
});

test("another return after a refresh read began requires a newer snapshot", async () => {
  const replies = [];
  const env = await setup({ rpc: () => new Promise(resolve => replies.push(resolve)) });
  const firstReturn = env.api.fetchDatasetStats(["a"], { force: true });
  await new Promise(resolve => setTimeout(resolve, 0));
  const laterReturn = env.api.fetchDatasetStats(["a"], { force: true });
  replies[0]({ data: [counts("a", 3)], error: null });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(env.reads.length, 2);
  replies[1]({ data: [counts("a", 9)], error: null });
  assert.equal((await firstReturn).a.views, 9); assert.equal((await laterReturn).a.views, 9);
});

test("a newer event during a forced read remains authoritative and preserves daily deduplication", async () => {
  let finish;
  const env = await setup({ rpc: () => new Promise(resolve => { finish = resolve; }) });
  const forced = env.api.fetchDatasetStats(["a"], { force: true });
  await new Promise(resolve => setTimeout(resolve, 0));
  await env.api.recordDatasetEvent("a", "download");
  finish({ data: [counts("a", 2)], error: null });
  assert.equal((await forced).a.views, 5);
  await env.api.recordDatasetEvent("a", "download");
  assert.equal(env.writes.length, 1);
  assert.equal(env.reads.length, 1);
});

test("event failures remain retryable and successful duplicates use one keepalive request", async () => {
  let fails = true;
  const env = await setup({ session: { access_token: "user-token" }, fetch: async (url, options) => {
    if (fails) throw new Error("offline");
    return { ok: true, json: async () => counts(JSON.parse(options.body).p_dataset, 8) };
  } });
  await assert.rejects(env.api.recordDatasetEvent("a", "download"), /offline/);
  fails = false;
  const [first, repeated] = await Promise.all([env.api.recordDatasetEvent("a", "download"), env.api.recordDatasetEvent("a", "download")]);
  assert.equal(first.views, 8);
  assert.equal(repeated.views, 8);
  assert.equal(env.writes.length, 2);
  const { url, options } = env.writes[1];
  assert.equal(url, "https://example.test/rest/v1/rpc/record_dataset_event");
  assert.equal(options.keepalive, true);
  assert.equal(options.headers.Authorization, "Bearer user-token");
  assert.deepEqual(JSON.parse(options.body), { p_dataset: "a", p_event_type: "download", p_visitor: visitor });
  await env.api.recordDatasetEvent("a", "download");
  assert.equal(env.writes.length, 2);
  env.setTime(Date.parse("2026-12-09T00:00:00Z"));
  await env.api.recordDatasetEvent("a", "download");
  assert.equal(env.writes.length, 3);
});

test("out-of-order event responses cannot decrease totals in the client cache", async () => {
  const replies = new Map();
  const env = await setup({ fetch: (url, options) => new Promise(resolve => {
    replies.set(JSON.parse(options.body).p_event_type, value => resolve({ ok: true, json: async () => value }));
  }) });
  const view = env.api.recordDatasetEvent("a", "view");
  const download = env.api.recordDatasetEvent("a", "download");
  await new Promise(resolve => setTimeout(resolve, 0));
  replies.get("download")({ ...counts("a", 8), downloads: 2 });
  await download;
  replies.get("view")(counts("a", 7));
  assert.equal((await view).downloads, 2);
  const cached = (await env.api.fetchDatasetStats(["a"])).a;
  assert.equal(cached.views, 8);
  assert.equal(cached.downloads, 2);
});

test("guest requests use a persistent browser ID without a fabricated user bearer token", async () => {
  const env = await setup();
  await env.api.recordDatasetEvent("a", "view");
  assert.equal(env.saved.get("core-dataset-visitor-v1"), visitor);
  assert.equal(env.writes[0].options.headers.apikey, "sb_publishable_test");
  assert.equal(env.writes[0].options.headers.Authorization, undefined);
  assert.equal(await env.api.recordDatasetEvent("a", "invalid"), null);
  assert.equal(env.writes.length, 1);
  assert.equal(await env.api.recordDatasetEvent("x".repeat(201), "view"), null);
  assert.equal(env.writes.length, 1);
});

test("an unavailable dataset does not suppress a later event retry", async () => {
  const env = await setup({ fetch: async () => ({ ok: true, json: async () => null }) });
  assert.equal(await env.api.recordDatasetEvent("a", "view"), null);
  assert.equal(await env.api.recordDatasetEvent("a", "view"), null);
  assert.equal(env.writes.length, 2);
  assert.equal(env.saved.has("core-dataset-events-v1"), false);
});

test("metrics stay usable when browser storage is disabled", async () => {
  const localStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  const env = await setup({ localStorage });
  await env.api.recordDatasetEvent("a", "view");
  await env.api.recordDatasetEvent("a", "view");
  await env.api.recordDatasetEvent("b", "view");
  assert.equal(env.writes.length, 2);
  assert.equal(JSON.parse(env.writes[0].options.body).p_visitor, JSON.parse(env.writes[1].options.body).p_visitor);
});

test("batch responses distinguish unavailable datasets from actual zero counts", async () => {
  const env = await setup({ rpc: async () => ({ data: [counts("zero")], error: null }) });
  const result = await env.api.fetchDatasetStats(["zero", "unavailable"]);
  assert.equal(result.zero.views, 0);
  assert.equal(result.unavailable, null);
  const ui = await env.ui();
  const html = ui.renderDatasetStats({ id: '\"><img src=x onerror=alert(1)>', lang: "ru", mode: "sample" });
  assert.match(html, /Скачивания образца/);
  assert.match(html, /data-metric="views">—</);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&quot;&gt;&lt;img/);
});

function slot(id, fields = ["views", "downloads"]) {
  const items = fields.map(metric => ({ dataset: { metric }, textContent: "—" }));
  return { dataset: { datasetId: id }, isConnected: true, items, querySelectorAll: () => items };
}

test("UI updates counts without replacing cards and ignores disconnected slots", async () => {
  let finish;
  const env = await setup({ rpc: () => new Promise(resolve => { finish = resolve; }) });
  const ui = await env.ui(), visible = slot("a"), removed = slot("b");
  const host = { querySelectorAll: () => [visible, removed] };
  const loaded = ui.hydrateDatasetStats(host, "en");
  await new Promise(resolve => setTimeout(resolve, 0));
  removed.isConnected = false;
  finish({ data: [counts("a", 12), counts("b", 14)], error: null });
  await loaded;
  assert.deepEqual(visible.items.map(item => item.textContent), ["12", "0"]);
  assert.deepEqual(removed.items.map(item => item.textContent), ["—", "—"]);
});

test("delegated download handling binds once, accepts middle clicks, and never prevents navigation", async () => {
  const env = await setup(), ui = await env.ui(), listeners = new Map(), current = slot("a");
  const action = { dataset: { datasetId: "a", datasetEvent: "download" }, closest: () => action };
  const host = { addEventListener(type, handler) { assert.equal(listeners.has(type), false); listeners.set(type, handler); }, contains: () => true, querySelectorAll: () => [current] };
  ui.bindDatasetMetricEvents(host, "ru");
  ui.bindDatasetMetricEvents(host, "en");
  const event = { type: "click", button: 0, target: action, preventDefault() { throw new Error("navigation was blocked"); } };
  listeners.get("click")(event);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(env.writes.length, 1);
  listeners.get("auxclick")({ ...event, type: "auxclick", button: 2 });
  assert.equal(env.writes.length, 1);
  action.dataset.datasetId = "b";
  listeners.get("auxclick")({ ...event, type: "auxclick", button: 1 });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(env.writes.length, 2);
});

test("hidden pages record a view only when visible and a failed event can still display totals", async () => {
  const listeners = new Map();
  const document = { visibilityState: "hidden", addEventListener: (type, handler) => listeners.set(type, handler), removeEventListener: type => listeners.delete(type) };
  const env = await setup({ document, fetch: async () => { throw new Error("event unavailable"); } });
  const ui = await env.ui(), current = slot("a"), host = { querySelectorAll: () => [current] };
  const loaded = ui.recordDatasetView(host, "a", "en");
  assert.equal(env.writes.length, 0);
  document.visibilityState = "visible";
  listeners.get("visibilitychange")();
  await loaded;
  assert.equal(env.writes.length, 1);
  assert.deepEqual(current.items.map(item => item.textContent), ["4", "0"]);
});

test("a hidden SPA view replaced before becoming visible is never counted", async () => {
  const listeners = new Map();
  const document = { visibilityState: "hidden", addEventListener: (type, handler) => listeners.set(type, handler), removeEventListener: type => listeners.delete(type) };
  const env = await setup({ document }), ui = await env.ui();
  let current = slot("a");
  const host = { isConnected: true, querySelectorAll: () => [current] };
  const loaded = ui.recordDatasetView(host, "a", "en");
  current = slot("b");
  document.visibilityState = "visible";
  listeners.get("visibilitychange")();
  await loaded;
  assert.equal(env.writes.length, 0);
  assert.equal(env.reads.length, 0);
});
