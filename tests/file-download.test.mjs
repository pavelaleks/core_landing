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

function downloadEnvironment() {
  const env = { calls: [], transfers: 0, saved: [], revoked: false, failTransfer: false, downloads: 0 };
  env.file = { id: "F1", dataset_id: "DS1", storage_path: "owner/F1", filename: "water.csv", ready: true, download_price: 0, paid: true, track_download: true };
  env.client = {
    async rpc(name, args) {
      env.calls.push(name);
      if (name === "list_dataset_files") return { data: [{ ...env.file }], error: null };
      assert.equal(name, "prepare_file_download"); assert.equal(args.p_file, "F1");
      if (env.revoked) return { data: { status: "unavailable", charged: false, paid: false, price: 0, file: null }, error: null };
      env.downloads++;
      return { data: { status: "ready", charged: false, paid: true, price: 0, file: { ...env.file } }, error: null };
    },
    storage: { from: () => ({ download: async () => {
      env.transfers++;
      if (env.failTransfer) return { error: { message: "Network error" } };
      return { data: { csv: true }, error: null };
    } }) },
  };
  let message = "";
  const status = { get textContent() { return message; }, set textContent(value) { message = value; }, get innerHTML() { return message; }, set innerHTML(value) { message = value; } };
  env.status = status;
  env.button = { dataset: { datasetFile: "F1" }, disabled: false, textContent: "" };
  env.root = {
    isConnected: true, contains: () => true, querySelector: () => status,
    addEventListener(type, handler) { assert.equal(type, "click"); env.click = handler; },
  };
  env.globals = {
    URL: class extends URL { static createObjectURL() { return "blob:csv"; } static revokeObjectURL() {} },
    document: { querySelectorAll: () => [], body: { append() {} }, createElement: () => ({ click() { env.saved.push(this.download); }, remove() {} }) },
    setTimeout: callback => callback(),
  };
  env.event = { target: { closest: () => env.button }, preventDefault() {} };
  return env;
}

test("a file by agreement is recorded on the server before Storage, with no price or balance", async () => {
  const env = downloadEnvironment(), api = await moduleAt("assets/js/api/dataset-files.js", env.client, env.globals);
  const blob = await api.downloadDatasetFile(env.file);
  assert.deepEqual(blob, { csv: true });
  assert.deepEqual(env.calls, ["prepare_file_download"]);
  assert.equal(env.downloads, 1); assert.equal(env.transfers, 1);
});

test("an open file goes straight to Storage", async () => {
  const env = downloadEnvironment(), api = await moduleAt("assets/js/api/dataset-files.js", env.client, env.globals);
  await api.downloadDatasetFile({ ...env.file, paid: false, track_download: false });
  assert.deepEqual(env.calls, []); assert.equal(env.transfers, 1);
});

test("a revoked grant stops before Storage", async () => {
  const env = downloadEnvironment(), api = await moduleAt("assets/js/api/dataset-files.js", env.client, env.globals);
  env.revoked = true;
  await assert.rejects(api.downloadDatasetFile(env.file), error => error.code === "file_unavailable");
  assert.equal(env.transfers, 0);
});

test("download buttons never mention a price, coins or a balance in any language", async () => {
  const env = downloadEnvironment(), ui = await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals);
  for (const lang of ["en", "ru", "uz"]) {
    const html = ui.renderDatasetFiles([env.file, { ...env.file, id: "F2", paid: false, track_download: false }], lang);
    assert.doesNotMatch(html, /coin|коин|koin|balance|баланс|balans|30/i);
  }
  assert.match(ui.renderDatasetFiles([env.file], "ru"), /Скачать · water\.csv/);
});

test("a revoked download disables its stale button", async () => {
  const env = downloadEnvironment(), ui = await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals);
  env.revoked = true;
  ui.bindDatasetFileDownloads(env.root, [env.file], "ru");
  await env.click(env.event);
  assert.match(env.status.textContent, /Файл недоступен/);
  assert.equal(env.button.disabled, true); assert.equal(env.transfers, 0);
});

test("a transfer failure keeps the button and a retry downloads", async () => {
  const env = downloadEnvironment(), ui = await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals);
  let completed = 0;
  ui.bindDatasetFileDownloads(env.root, [env.file], "ru", { onDownloaded: () => completed++ });
  env.failTransfer = true;
  await env.click(env.event);
  assert.match(env.status.textContent, /Не удалось скачать файл/); assert.equal(env.button.disabled, false);
  env.failTransfer = false;
  await env.click(env.event);
  assert.equal(env.status.textContent, "Скачивание началось."); assert.deepEqual(env.saved, ["water.csv"]); assert.equal(completed, 1);
});

test("every file has its own nearby live status and describes that status to assistive technology", async () => {
  const env = downloadEnvironment(), ui = await moduleAt("assets/js/ui/dataset-files.js", env.client, env.globals);
  const files = Array.from({ length: 30 }, (_, index) => ({ ...env.file, id: "F" + index }));
  const html = ui.renderDatasetFiles(files, "ru");
  assert.equal((html.match(/data-file-download-status=/g) || []).length, 30);
  assert.match(html, /aria-describedby="dataset-file-status-F0"/);
  assert.match(html, /data-file-download-status="F0" role="status" aria-live="polite" aria-atomic="true"/);
  const firstStatus = { textContent: "", innerHTML: "" }, lastStatus = { textContent: "", innerHTML: "" };
  env.button.closest = () => ({ querySelector: () => firstStatus });
  env.root.querySelector = () => lastStatus;
  env.revoked = true;
  ui.bindDatasetFileDownloads(env.root, [env.file, ...files], "ru");
  await env.click(env.event);
  assert.match(firstStatus.textContent, /Файл недоступен/);
  assert.equal(lastStatus.textContent, "");
});

const tokenForSession = (sessionId, refresh) => "header." + Buffer.from(JSON.stringify({ session_id: sessionId, refresh })).toString("base64url") + ".signature";
test("the cabinet session survives a token refresh but not a new login", async () => {
  let token = tokenForSession("stable-U1", 1);
  const client = { auth: { getSession: async () => ({ data: { session: { user: { id: "U1" }, access_token: token } }, error: null }) } };
  const api = await moduleAt("assets/js/api/auth-session.js", client, { window: {
    CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } },
    CORE_ACCOUNT: { load: () => ({ user: { id: "U1" } }) } } });
  const session = await api.getAccountSession();
  token = tokenForSession("stable-U1", 2);
  assert.equal(await api.accountSessionIsCurrent(session), true);
  token = tokenForSession("new-login-U1", 1);
  assert.equal(await api.accountSessionIsCurrent(session), false);
});
