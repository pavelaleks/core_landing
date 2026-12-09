import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
async function moduleAt(relative, client, globals = {}, cache = new Map()) {
  const context = vm.createContext({ URL, AbortController, setTimeout, clearTimeout, atob,
    window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } },
    supabase: { createClient: () => client }, ...globals,
  });
  function create(filename) {
    if (!cache.has(filename)) cache.set(filename, new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
      context, identifier: filename, initializeImportMeta: meta => { meta.url = pathToFileURL(filename).href; },
    }));
    return cache.get(filename);
  }
  const entry = create(path.join(root, relative));
  await entry.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
  await entry.evaluate();
  return entry.namespace;
}

function paidEnvironment(balance = 50) {
  const env = { balance, revision: 1, userId: "U1", token: "token-U1", receipts: new Set(), calls: [], headers: [], events: [], transfers: 0, saved: [], revoked: false, failTransfer: false };
  env.file = { id: "F1", dataset_id: "DS1", storage_path: "owner/F1", filename: "water.csv", ready: true, download_price: 30, paid: false };
  env.client = {
    auth: { getSession: async () => ({ data: { session: env.userId ? { user: { id: env.userId }, access_token: env.token } : null }, error: null }) },
    async rpc(name, args) {
      env.calls.push(name);
      if (name === "list_dataset_files") {
        assert.equal(args.p_dataset, "DS1");
        return { data: [{ ...env.file }], error: null };
      }
      assert.equal(name, "prepare_file_download"); assert.equal(args.p_file, "F1");
      const state = () => ({ user_id: env.userId, balance_revision: String(env.revision), balance: env.balance });
      if (env.revoked) return { data: { status: "unavailable", ...state() }, error: null };
      const paid = env.receipts.has("F1");
      if (!paid && env.balance < 30) return { data: { status: "insufficient_coins", price: 30, ...state() }, error: null };
      if (!paid) { env.balance -= 30; env.revision++; env.receipts.add("F1"); }
      if (env.losePrepareResponse) { env.losePrepareResponse = false; return { error: { message: "Lost payment response" } }; }
      return { data: { status: "ready", paid: true, charged: !paid, price: paid ? 0 : 30, ...state(), file: { ...env.file, download_price: 0, paid: true } }, error: null };
    },
    storage: { from: () => ({ download: async () => {
      env.transfers++;
      if (env.failTransfer) return { error: { message: "Network error" } };
      return { data: { csv: true }, error: null };
    } }) },
  };
  const rpc = env.client.rpc;
  env.client.rpc = (...args) => {
    const result = rpc(...args);
    result.setHeader = (name, value) => { env.headers.push({ name, value }); return result; };
    return result;
  };
  const listeners = new Map();
  const window = {
    CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } },
    CORE_ACCOUNT: { load: () => ({ user: env.userId ? { id: env.userId } : null }) },
    addEventListener(type, handler) { const list = listeners.get(type) || []; list.push(handler); listeners.set(type, list); },
    dispatchEvent(event) { env.events.push(event); for (const handler of listeners.get(event.type) || []) handler(event); },
  };
  let message = "";
  const status = { get textContent() { return message; }, set textContent(value) { message = value; }, get innerHTML() { return message; }, set innerHTML(value) { message = value; } };
  env.button = { dataset: { datasetFile: "F1" }, disabled: false, textContent: "" };
  env.root = {
    isConnected: true, contains: () => true, querySelector: () => status,
    addEventListener(type, handler) { assert.equal(type, "click"); env.click = handler; },
  };
  env.status = status;
  env.balanceNode = { textContent: String(balance) };
  env.accountBalanceNode = { textContent: "" };
  env.globals = {
    window, CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    URL: class extends URL { static createObjectURL() { return "blob:csv"; } static revokeObjectURL() {} },
    document: {
      querySelectorAll: selector => selector === "[data-coin-balance]" ? [env.balanceNode] : selector === "[data-account-coin-balance]" ? [env.accountBalanceNode] : [],
      body: { append() {} }, createElement: () => ({ click() { env.saved.push(this.download); }, remove() {} }),
    },
    setTimeout: callback => callback(),
  };
  env.event = { target: { closest: () => env.button }, preventDefault() {} };
  return env;
}

test("the file list reads server payment descriptors through its RPC", async () => {
  const env = paidEnvironment(), api = await moduleAt("assets/js/api/dataset-files.js", env.client, env.globals);
  const rows = await api.listDatasetFiles("DS1");
  assert.equal(rows[0].download_price, 30); assert.equal(rows[0].paid, false);
  assert.deepEqual(env.calls, ["list_dataset_files"]);
});

test("a paid receipt survives a transfer failure and the retry does not charge again", async () => {
  const env = paidEnvironment(), api = await moduleAt("assets/js/api/dataset-files.js", env.client, env.globals);
  env.failTransfer = true;
  await assert.rejects(api.downloadDatasetFile(env.file), error => /Network/.test(error.message));
  assert.equal(env.balance, 20); assert.equal(env.receipts.size, 1);
  assert.equal(env.file.paid, true); assert.equal(env.file.download_price, 0);
  assert.equal(env.events[0].type, "core:coins"); assert.equal(env.events[0].detail.balance, 20);
  env.failTransfer = false;
  assert.deepEqual(await api.downloadDatasetFile(env.file), { csv: true });
  assert.equal(env.balance, 20); assert.equal(env.receipts.size, 1);
  assert.equal(env.calls.filter(name => name === "prepare_file_download").length, 2);
});

test("insufficient coins stop before Storage and return the required amount and balance", async () => {
  const env = paidEnvironment(20), api = await moduleAt("assets/js/api/dataset-files.js", env.client, env.globals);
  await assert.rejects(api.downloadDatasetFile(env.file), error => error.code === "insufficient_coins" && error.balance === 20 && error.required === 30);
  assert.equal(env.transfers, 0); assert.equal(env.receipts.size, 0); assert.equal(env.balance, 20);
});

test("a lost payment response shows a neutral retry and recovers the existing receipt", async () => {
  const env = paidEnvironment(), ui = await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals);
  env.losePrepareResponse = true;
  ui.bindDatasetFileDownloads(env.root, [env.file], "ru");
  await env.click(env.event);
  assert.equal(env.balance, 20); assert.equal(env.receipts.size, 1); assert.equal(env.transfers, 0);
  assert.match(env.button.textContent, /Повторить получение/);
  assert.match(env.status.textContent, /списание не повторится/);
  await env.click(env.event);
  assert.equal(env.balance, 20); assert.equal(env.transfers, 1);
  assert.match(env.button.textContent, /Скачать повторно/);
});

test("a previous payment does not bypass a revoked grant", async () => {
  const env = paidEnvironment(), api = await moduleAt("assets/js/api/dataset-files.js", env.client, env.globals);
  await api.downloadDatasetFile(env.file);
  env.revoked = true;
  await assert.rejects(api.downloadDatasetFile(env.file), error => error.code === "file_unavailable");
  assert.equal(env.transfers, 1); assert.equal(env.balance, 20);
});

test("paid download buttons show the tariff, switch to free repeats and update balance without rerendering", async () => {
  const env = paidEnvironment(), ui = await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals);
  assert.match(ui.renderDatasetFiles([env.file], "ru", { balance: 50 }), /Скачать за 30 коинов/);
  let completed = 0;
  ui.bindDatasetFileDownloads(env.root, [env.file], "ru", { balance: 50, onDownloaded: () => completed++ });
  await env.click(env.event);
  assert.match(env.button.textContent, /Скачать повторно/);
  assert.equal(env.balanceNode.textContent, "20"); assert.equal(completed, 1);
  assert.deepEqual(env.saved, ["water.csv"]);
  await env.click(env.event);
  assert.equal(env.balance, 20); assert.equal(completed, 2);
});

test("a transfer failure after payment keeps the repeat button and gives a free retry", async () => {
  const env = paidEnvironment(), ui = await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals);
  env.failTransfer = true;
  ui.bindDatasetFileDownloads(env.root, [env.file], "ru");
  await env.click(env.event);
  assert.match(env.button.textContent, /Скачать повторно/);
  assert.match(env.status.textContent, /уже оплачен.*бесплатно/);
  assert.equal(env.saved.length, 0); assert.equal(env.button.disabled, false);
});

test("insufficient-balance UI explains the shortfall and links to earning coins", async () => {
  const env = paidEnvironment(20), ui = await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals);
  ui.bindDatasetFileDownloads(env.root, [env.file], "ru");
  await env.click(env.event);
  assert.match(env.status.innerHTML, /Нужно 30 коинов.*20/);
  assert.match(env.status.innerHTML, /app\/index.html#account.*Как заработать коины/);
  assert.match(env.button.textContent, /Скачать за 30 коинов/);
  assert.equal(env.button.disabled, false); assert.equal(env.transfers, 0);
});

test("a revoked paid download disables its stale button instead of claiming permanent access", async () => {
  const env = paidEnvironment(), ui = await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals);
  env.file.paid = true; env.file.download_price = 0; env.revoked = true;
  ui.bindDatasetFileDownloads(env.root, [env.file], "ru");
  await env.click(env.event);
  assert.match(env.status.textContent, /истёк|отозвали/);
  assert.equal(env.button.disabled, true); assert.equal(env.saved.length, 0);
});

test("the account ledger shows the escaped file name and its balance reacts without replacing forms", async () => {
  const env = paidEnvironment(), graph = new Map(), ui = await moduleAt("assets/js/ui/account-ratings.js", env.client, env.globals, graph);
  const html = ui.coinTable([{ reason: "file_issue", file_name: '<water>.csv', amount: -30, balance_after: 20, created_at: "2026-12-08" }]);
  assert.match(html, /Получение файла.*&lt;water&gt;.csv/);
  const balanceApi = graph.get(path.join(root, "assets/js/api/coin-balance.js")).namespace;
  // The account module listens to the shared coordinator, not untrusted DOM events.
  await balanceApi.publishCoinBalance({ userId: "U1", balance: 20, revision: "2" });
  assert.equal(env.accountBalanceNode.textContent, "20 коинов");
  env.globals.window.dispatchEvent(new env.globals.CustomEvent("core:coins", { detail: { userId: "U2", balance: 999, revision: "999" } }));
  assert.equal(env.accountBalanceNode.textContent, "20 коинов");
});

const nextTick = () => new Promise(resolve => setImmediate(resolve));
function deferredRpc(env) {
  const pending = new Map();
  env.client.rpc = (name, args) => {
    let resolve;
    const result = new Promise(done => { resolve = done; });
    result.setHeader = (header, value) => { env.headers.push({ name: header, value }); return result; };
    pending.set(args?.p_file || name, resolve);
    return result;
  };
  return pending;
}
const paidResponse = (file, balance, revision, userId = "U1") => ({ data: {
  status: "ready", paid: true, charged: true, price: 30, user_id: userId,
  balance, balance_revision: revision, file: { ...file, download_price: 0, paid: true },
}, error: null });

test("reversed responses from two different file payments keep the newest server balance", async () => {
  const env = paidEnvironment(100), pending = deferredRpc(env), graph = new Map();
  await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals, graph);
  const api = graph.get(path.join(root, "assets/js/api/dataset-files.js")).namespace;
  const secondFile = { ...env.file, id: "F2", filename: "second.csv" };
  const first = api.downloadDatasetFile(env.file), second = api.downloadDatasetFile(secondFile);
  await nextTick();
  pending.get("F2")(paidResponse(secondFile, 40, "12")); await second;
  pending.get("F1")(paidResponse(env.file, 70, "11")); await first;
  assert.equal(env.balanceNode.textContent, "40");
  assert.deepEqual(env.events.map(event => event.detail.balance), [40]);
  assert.ok(env.headers.every(header => header.value === "Bearer token-U1"));
});

test("ledger revisions accept earned bonuses and retain precision above the JS integer limit", async () => {
  const env = paidEnvironment(), graph = new Map();
  await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals, graph);
  const api = graph.get(path.join(root, "assets/js/api/coin-balance.js")).namespace;
  await api.publishCoinBalance({ userId: "U1", balance: 40, revision: "9007199254740993" });
  await api.publishCoinBalance({ userId: "U1", balance: 90, revision: "9007199254740994" });
  const stale = await api.publishCoinBalance({ userId: "U1", balance: 40, revision: "9007199254740993" });
  assert.equal(stale.balance, 90); assert.equal(env.balanceNode.textContent, "90");
  assert.equal(api.readCoinBalance("U1").revision, "9007199254740994");
});

test("a delayed payment response from a signed-out session cannot update the next account or fetch Storage", async () => {
  const env = paidEnvironment(), pending = deferredRpc(env), graph = new Map();
  await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals, graph);
  const api = graph.get(path.join(root, "assets/js/api/dataset-files.js")).namespace;
  const attempt = api.downloadDatasetFile(env.file);
  await nextTick();
  env.userId = "U2"; env.token = "token-U2"; env.balanceNode.textContent = "150";
  pending.get("F1")(paidResponse(env.file, 20, "2"));
  await assert.rejects(attempt, error => error.code === "session_changed");
  assert.equal(env.balanceNode.textContent, "150"); assert.equal(env.events.length, 0);
  assert.equal(env.transfers, 0); assert.equal(env.file.paid, false);
  assert.deepEqual(env.headers, [{ name: "Authorization", value: "Bearer token-U1" }]);
});

test("signing back into the same user does not revive a result from the old session", async () => {
  const env = paidEnvironment(), api = await moduleAt("assets/js/api/coin-balance.js", env.client, env.globals);
  const session = await api.getCoinSession();
  env.token = "new-session-U1";
  assert.equal(await api.publishCoinBalance({ userId: "U1", balance: 20, revision: "2" }, { session }), null);
  assert.equal(env.events.length, 0);
});

const tokenForSession = (sessionId, refresh) => 'header.' + Buffer.from(JSON.stringify({ session_id: sessionId, refresh })).toString('base64url') + '.signature';
test("automatic JWT refresh preserves a download but a new login session is rejected", async () => {
  const env = paidEnvironment(), pending = deferredRpc(env), graph = new Map();
  env.token = tokenForSession("stable-session-U1", 1);
  await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals, graph);
  const api = graph.get(path.join(root, "assets/js/api/dataset-files.js")).namespace;
  const balances = graph.get(path.join(root, "assets/js/api/coin-balance.js")).namespace;
  const session = await balances.getCoinSession();
  const attempt = api.downloadDatasetFile(env.file, { session }); await nextTick();
  env.token = tokenForSession("stable-session-U1", 2);
  pending.get("F1")(paidResponse(env.file, 20, "2"));
  await attempt;
  assert.equal(env.transfers, 1); assert.equal(env.balanceNode.textContent, "20");
  assert.equal(env.headers[0].value, "Bearer " + tokenForSession("stable-session-U1", 1));
  env.token = tokenForSession("new-login-U1", 1);
  assert.equal(await balances.coinSessionIsCurrent(session), false);
  assert.equal(await balances.publishCoinBalance({ userId: "U1", balance: 99, revision: "3" }, { session }), null);
  assert.equal(env.balanceNode.textContent, "20");
});

test("a page opened before token refresh pins the current token of the same session", async () => {
  const env = paidEnvironment(), graph = new Map();
  env.token = tokenForSession("stable-session-U1", 1);
  const api = await moduleAt("assets/js/api/dataset-files.js", env.client, env.globals, graph);
  const balances = graph.get(path.join(root, "assets/js/api/coin-balance.js")).namespace;
  const pageSession = await balances.getCoinSession();
  env.token = tokenForSession("stable-session-U1", 2);
  await api.downloadDatasetFile(env.file, { session: pageSession });
  assert.equal(env.headers[0].value, "Bearer " + env.token);
  assert.equal(env.transfers, 1);
});

test("an older initial account summary cannot replace a balance already updated by payment", async () => {
  const env = paidEnvironment(), pending = deferredRpc(env), graph = new Map();
  const ratings = await moduleAt("assets/js/api/ratings.js", env.client, env.globals, graph);
  const balances = graph.get(path.join(root, "assets/js/api/coin-balance.js")).namespace;
  const summary = ratings.getRatingSummary(); await nextTick();
  await balances.publishCoinBalance({ userId: "U1", balance: 20, revision: "12" });
  pending.get("my_rating_summary")({ data: { user_id: "U1", coin_balance: 50, balance_revision: "11" }, error: null });
  assert.equal((await summary).coin_balance, 20);
  assert.equal(balances.readCoinBalance("U1").revision, "12");
});

test("an account summary delayed across an account change is discarded", async () => {
  const env = paidEnvironment(), pending = deferredRpc(env);
  const ratings = await moduleAt("assets/js/api/ratings.js", env.client, env.globals);
  const summary = ratings.getRatingSummary(); await nextTick();
  env.userId = "U2"; env.token = "token-U2";
  pending.get("my_rating_summary")({ data: { user_id: "U1", coin_balance: 50, balance_revision: "11" }, error: null });
  assert.equal(await summary, null); assert.equal(env.events.length, 0);
});

test("another tab receives newer revisions only for its currently signed-in user", async () => {
  const channels = new Set();
  class Channel {
    constructor(name) { this.name = name; channels.add(this); }
    addEventListener(type, handler) { assert.equal(type, "message"); this.receive = handler; }
    postMessage(data) { for (const other of channels) if (other !== this && other.name === this.name) other.receive({ data }); }
  }
  const first = paidEnvironment(), second = paidEnvironment(), stranger = paidEnvironment();
  stranger.userId = "U2"; stranger.token = "token-U2";
  const firstApi = await moduleAt("assets/js/api/coin-balance.js", first.client, { ...first.globals, BroadcastChannel: Channel });
  const secondApi = await moduleAt("assets/js/api/coin-balance.js", second.client, { ...second.globals, BroadcastChannel: Channel });
  const strangerApi = await moduleAt("assets/js/api/coin-balance.js", stranger.client, { ...stranger.globals, BroadcastChannel: Channel });
  await firstApi.publishCoinBalance({ userId: "U1", balance: 20, revision: "12" }); await nextTick();
  assert.equal(secondApi.readCoinBalance("U1").balance, 20);
  assert.equal(strangerApi.readCoinBalance("U2"), null);
  await secondApi.publishCoinBalance({ userId: "U1", balance: 70, revision: "13" }); await nextTick();
  assert.equal(firstApi.readCoinBalance("U1").balance, 70);
  await firstApi.publishCoinBalance({ userId: "U1", balance: 20, revision: "12" }); await nextTick();
  assert.equal(secondApi.readCoinBalance("U1").balance, 70);
});

test("every file has its own nearby live status and describes that status to assistive technology", async () => {
  const env = paidEnvironment(20), ui = await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals);
  const files = Array.from({ length: 30 }, (_, index) => ({ ...env.file, id: "F" + index }));
  const html = ui.renderDatasetFiles(files, "ru");
  assert.equal((html.match(/data-file-download-status=/g) || []).length, 30);
  assert.match(html, /aria-describedby="dataset-file-status-F0"/);
  assert.match(html, /data-file-download-status="F0" role="status" aria-live="polite" aria-atomic="true"/);
  const firstStatus = { textContent: "", innerHTML: "" }, lastStatus = { textContent: "", innerHTML: "" };
  env.button.closest = () => ({ querySelector: () => firstStatus });
  env.root.querySelector = () => lastStatus;
  ui.bindDatasetFileDownloads(env.root, [env.file, ...files], "ru");
  await env.click(env.event);
  assert.match(firstStatus.innerHTML, /Нужно 30 коинов/);
  assert.equal(lastStatus.innerHTML, "");
});
