import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const plain = value => JSON.parse(JSON.stringify(value));
async function moduleAt(relative, client, globals = {}) {
  const context = vm.createContext({
    URL, setTimeout, clearTimeout, AbortController, crypto: { randomUUID: () => "11111111-1111-4111-8111-111111111111" },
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

function fileClient() {
  const rows = new Map(), objects = new Map(), calls = [], failures = {};
  const client = {
    async rpc(name, args) {
      assert.equal(name, "list_dataset_files");
      return { data: [...rows.values()].filter(row => row.dataset_id === args.p_dataset), error: null };
    },
    from(table) {
      assert.equal(table, "dataset_files");
      let action = "select", values, id, dataset;
      const execute = async () => {
        calls.push(action);
        if (failures[action]) return { error: failures[action] };
        if (action === "insert") {
          const row = { ...plain(values), owner_id: "owner", storage_path: "owner/" + values.id, ready: false, created_at: "2026-12-08" };
          rows.set(row.id, row); return { data: row, error: null };
        }
        if (action === "update") { Object.assign(rows.get(id), values); return { data: rows.get(id), error: null }; }
        if (action === "delete") { rows.delete(id); return { error: null }; }
        const selected = [...rows.values()].filter(row => !dataset || row.dataset_id === dataset);
        return { data: selected, count: selected.length, error: null };
      };
      const query = {
        insert(row) { action = "insert"; values = row; return query; },
        update(row) { action = "update"; values = row; return query; },
        delete() { action = "delete"; return query; },
        select() { return query; },
        eq(key, value) { if (key === "id") id = value; if (key === "dataset_id") dataset = value; return query; },
        order() { return query; }, range: execute, single: execute,
        then(resolve, reject) { return execute().then(resolve, reject); },
      };
      return query;
    },
    storage: { from(bucket) {
      assert.equal(bucket, "dataset-files");
      return {
        async upload(storagePath, file, options) {
          calls.push("upload");
          assert.equal(options.upsert, false); assert.equal(options.cacheControl, "0");
          objects.set(storagePath, file);
          return { error: failures.upload || null };
        },
        async remove(paths) {
          calls.push("remove");
          if (failures.remove) return { error: failures.remove };
          paths.forEach(name => objects.delete(name)); return { error: null };
        },
        async download(storagePath) {
          calls.push("download");
          return { data: objects.get(storagePath), error: failures.download || null };
        },
      };
    } },
  };
  return { client, rows, objects, calls, failures };
}
const file = { name: "данные.csv", size: 12, type: "text/csv" };

test("file upload reserves metadata, uploads privately and only then makes the file ready", async () => {
  const env = fileClient(), api = await moduleAt("assets/js/api/dataset-files.js", env.client);
  const row = await api.uploadDatasetFile("DS-1", file, "partial");
  assert.deepEqual(env.calls, ["insert", "upload", "update"]);
  assert.equal(row.ready, true); assert.equal(row.access_level, "partial");
  assert.equal(row.filename, "данные.csv");
  assert.equal((await api.listDatasetFiles("DS-1")).length, 1);
  assert.equal(await api.downloadDatasetFile(row), file);
  await api.removeDatasetFile(row);
  assert.deepEqual(env.calls.slice(-2), ["remove", "delete"]);
  assert.equal(env.rows.size, 0); assert.equal(env.objects.size, 0);
});

test("invalid files never reserve metadata or upload an object", async () => {
  const env = fileClient(), api = await moduleAt("assets/js/api/dataset-files.js", env.client);
  await assert.rejects(api.uploadDatasetFile("DS-1", { ...file, size: api.MAX_DATASET_FILE_SIZE + 1 }), error => error.code === "file_size");
  await assert.rejects(api.uploadDatasetFile("DS-1", { ...file, name: "../private.csv" }), error => error.code === "file_name");
  await assert.rejects(api.uploadDatasetFile("DS-1", file, "metadata"), error => error.code === "file_level");
  assert.equal(env.calls.length, 0);
});

test("a failed or lost upload response removes the object before its reservation", async () => {
  const env = fileClient(), api = await moduleAt("assets/js/api/dataset-files.js", env.client);
  env.failures.upload = { message: "Lost upload response" };
  await assert.rejects(api.uploadDatasetFile("DS-1", file), error => error === env.failures.upload);
  assert.deepEqual(env.calls, ["insert", "upload", "remove", "delete"]);
  assert.equal(env.rows.size, 0); assert.equal(env.objects.size, 0);
});

test("failure to finish an upload is compensated; failed cleanup preserves an owner's reservation", async () => {
  const env = fileClient(), api = await moduleAt("assets/js/api/dataset-files.js", env.client);
  env.failures.update = { code: "42501" };
  env.failures.remove = { message: "offline" };
  await assert.rejects(api.uploadDatasetFile("DS-1", file), error => error === env.failures.update);
  assert.equal(env.rows.size, 1);
  assert.equal([...env.rows.values()][0].ready, false);
  assert.doesNotMatch(env.calls.join(","), /delete/);
});

test("downloads recheck Storage and propagate a revoked grant instead of returning a cached file", async () => {
  const env = fileClient(), api = await moduleAt("assets/js/api/dataset-files.js", env.client);
  const row = await api.uploadDatasetFile("DS-1", file);
  assert.equal(await api.downloadDatasetFile(row), file);
  env.failures.download = { statusCode: "403", message: "Access revoked" };
  await assert.rejects(api.downloadDatasetFile(row), error => error === env.failures.download);
  assert.equal(env.calls.filter(value => value === "download").length, 2);
});

test("file buttons escape names, omit storage addresses, and do not download incomplete uploads", async () => {
  const ui = await moduleAt("assets/js/ui/dataset-files.js", {});
  const html = ui.renderDatasetFiles([{ id: "file-id", filename: '<img src=x>.csv', storage_path: "private/hidden", ready: true, access_level: "partial" }, { id: "pending", filename: "pending.csv", ready: false }], "ru");
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /data-dataset-file="file-id"/);
  assert.doesNotMatch(html, /Частичный доступ/);
  assert.match(html, /Загрузка не завершена/);
  assert.doesNotMatch(html, /private\/hidden|data-dataset-file="pending"|href=/);
  assert.match(ui.renderDatasetFiles([{ id: "x", filename: "data.csv" }], "uz"), /Yuklab olish/);
});

function downloadView() {
  const state = { listeners: [], status: { textContent: "" }, saved: [], urls: [] };
  state.button = { dataset: { datasetFile: "F1" }, disabled: false };
  state.root = {
    isConnected: true, contains: () => true,
    querySelector: () => state.status,
    addEventListener(type, handler) { assert.equal(type, "click"); state.listeners.push(handler); },
  };
  state.event = { target: { closest: () => state.button }, preventDefault() {} };
  state.globals = {
    URL: class extends URL { static createObjectURL(blob) { state.urls.push(blob); return "blob:file"; } static revokeObjectURL() {} },
    document: { body: { append() {} }, createElement() { return { click() { state.saved.push(this.download); }, remove() {} }; } },
    setTimeout: callback => callback(),
  };
  return state;
}

test("double clicks start one download and rebindings never add a second listener", async () => {
  const view = downloadView();
  let resolve, attempts = 0, metricCalls = 0;
  const client = { storage: { from: () => ({ download: () => { attempts++; return new Promise(done => { resolve = done; }); } }) } };
  const ui = await moduleAt("assets/js/ui/dataset-files.js", client, view.globals);
  const rows = [{ id: "F1", storage_path: "owner/F1", filename: "data.csv", ready: true }];
  ui.bindDatasetFileDownloads(view.root, rows, "ru");
  ui.bindDatasetFileDownloads(view.root, rows, "ru", { onDownloaded: () => { metricCalls++; } });
  assert.equal(view.listeners.length, 1);
  const first = view.listeners[0](view.event);
  await new Promise(done => setImmediate(done));
  assert.equal(view.button.disabled, true);
  await view.listeners[0](view.event);
  assert.equal(attempts, 1);
  resolve({ data: { file: true }, error: null }); await first;
  assert.deepEqual(view.saved, ["data.csv"]);
  assert.equal(metricCalls, 1); assert.equal(view.button.disabled, false);
});

test("an expired download shows an access message and never creates a local file", async () => {
  const view = downloadView();
  const client = { storage: { from: () => ({ download: async () => ({ error: { statusCode: 404, message: "Object not found" } }) }) } };
  const ui = await moduleAt("assets/js/ui/dataset-files.js", client, view.globals);
  ui.bindDatasetFileDownloads(view.root, [{ id: "F1", storage_path: "owner/F1", filename: "data.csv" }], "ru");
  await view.listeners[0](view.event);
  assert.match(view.status.textContent, /срок доступа истёк|отозвали/);
  assert.equal(view.urls.length, 0); assert.equal(view.saved.length, 0);
  assert.equal(view.button.disabled, true);
});

test("leaving the file screen during a download does not save a file into the next screen", async () => {
  const view = downloadView();
  let resolve;
  const client = { storage: { from: () => ({ download: () => new Promise(done => { resolve = done; }) }) } };
  const ui = await moduleAt("assets/js/ui/dataset-files.js", client, view.globals);
  ui.bindDatasetFileDownloads(view.root, [{ id: "F1", storage_path: "owner/F1", filename: "data.csv" }], "ru");
  const downloading = view.listeners[0](view.event);
  await new Promise(done => setImmediate(done));
  view.root.contains = () => false;
  resolve({ data: { file: true }, error: null });
  await downloading;
  assert.equal(view.urls.length, 0);
  assert.deepEqual(view.saved, []);
});

test("owner edits only the grant level and expiry; impossible calendar dates are rejected", async () => {
  let patch, grantId;
  const client = { from(table) {
    assert.equal(table, "access_grants");
    const query = { update(value) { patch = plain(value); return query; }, eq(key, value) { assert.equal(key, "id"); grantId = value; return query; }, select: () => query, single: async () => ({ data: { id: grantId, ...patch }, error: null }) };
    return query;
  } };
  const api = await moduleAt("assets/js/api/access.js", client);
  const row = await api.updateGrant("G1", "partial", "2027-03-01");
  assert.equal(row.id, "G1");
  assert.deepEqual(Object.keys(patch).sort(), ["expires_at", "level"]);
  assert.equal(patch.level, "partial");
  assert.throws(() => api.grantExpiry("2027-02-31"), /date/);
  assert.throws(() => api.grantExpiry("2027-03-01T10:00"), /date/);
  await assert.rejects(api.updateGrant("G1", "all", ""), /level/);
});

test("grant cards display allowed files and handle a changed publication mode", async () => {
  const ui = await moduleAt("assets/js/pages/access-requests.js", {});
  const product = { id: "DS-1", level: "full", license_id: "by-agreement", title: { ru: "Данные" }, files: [{ id: "F1", filename: "данные.csv", ready: true }] };
  assert.match(ui.grantedCard(product), /data-dataset-file="F1"/);
  assert.doesNotMatch(ui.grantedCard({ ...product, level: "metadata" }), /data-dataset-file/);
  assert.doesNotMatch(ui.grantedCard({ ...product, license_id: "metadata-only" }), /data-dataset-file/);
  assert.match(ui.grantedCard({ ...product, license_id: "open-cc-by-4-0", files: [] }), /Открыть карточку и файлы/);
});
