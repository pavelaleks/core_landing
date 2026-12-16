import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";

const source = fs.readFileSync(new URL("../assets/js/api/datasets.js", import.meta.url), "utf8");
const plain = value => JSON.parse(JSON.stringify(value));
const record = (id, license = "open-cc-by-4-0") => ({ id, license_id: license, kind: "dataset", title: { en: id }, countries: [], organization: {} });

async function environment(read) {
  const window = {}, calls = [];
  const context = vm.createContext({ window, URL });
  const hooks = {
    getSupabaseClient: async () => ({}), safeLink: value => value, LICENSE_COLUMNS: "id,name",
    allRows: async (table, columns, configure, options) => {
      const filters = [], orders = [];
      const query = { eq: (field, value) => { filters.push([field, value]); return query; }, in: (field, value) => { filters.push([field, plain(value)]); return query; }, order: field => { orders.push(field); return query; } };
      configure(query); const call = { table, columns, filters, orders, options }; calls.push(call);
      return read(call);
    },
  };
  const entry = new vm.SourceTextModule(source, { context, initializeImportMeta: meta => { meta.url = "https://example.test/assets/js/api/datasets.js"; } });
  const dependencies = new Map();
  for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*"([^"]+)";/g)) {
    const names = match[1].split(",").map(name => name.trim());
    dependencies.set(match[2], new vm.SyntheticModule(names, function () { for (const name of names) this.setExport(name, hooks[name]); }, { context }));
  }
  await entry.link(specifier => dependencies.get(specifier)); await entry.evaluate();
  return { api: entry.namespace, window, calls };
}

test("open file availability is batched, RLS-compatible and never reads file descriptors", async () => {
  const rows = [...Array.from({ length: 205 }, (_, i) => record("DS" + i)), record("private", "by-agreement"), record("metadata", "metadata-only")];
  const env = await environment(call => call.table === "datasets" ? rows : [{ dataset_id: call.filters.find(([key]) => key === "dataset_id")[1][0] }]);
  const result = await env.api.fetchCatalog(), reads = env.calls.filter(call => call.table === "dataset_files");
  assert.equal(reads.length, 2);
  assert.deepEqual(reads.map(call => call.filters.find(([field]) => field === "dataset_id")[1].length), [200, 5]);
  for (const call of reads) { assert.equal(call.columns, "dataset_id"); assert.deepEqual(call.orders, ["dataset_id", "id"]); assert.ok(call.filters.some(([field, value]) => field === "ready" && value === true)); }
  assert.equal(result.find(item => item.id === "DS0").hasFiles, true);
  assert.equal(result.find(item => item.id === "DS1").hasFiles, false);
  assert.equal(result.find(item => item.id === "DS200").hasFiles, true);
  assert.equal(result.find(item => item.id === "private").hasFiles, null);
  assert.equal(env.window.CORE_CATALOG, result);
});

test("failed availability remains unknown without hiding fresh catalog metadata", async () => {
  const env = await environment(call => {
    if (call.table === "dataset_files") throw new Error("offline");
    return [{ ...record("DS1"), updated_at: "2026-12-10T12:00:00Z", data_version: "2" }];
  });
  const result = await env.api.fetchCatalog();
  assert.equal(result[0].hasFiles, null); assert.equal(result[0].dataVersion, "2"); assert.equal(result[0].updatedAt, "2026-12-10T12:00:00Z");
  assert.equal(env.window.CORE_CATALOG, result);
});

test("a delayed earlier refresh cannot replace the shared catalog from a later request", async () => {
  const replies = [];
  const env = await environment(call => call.table === "datasets" ? new Promise(resolve => replies.push(resolve)) : []);
  const first = env.api.fetchCatalog(), second = env.api.fetchCatalog();
  replies[1]([{ ...record("newer"), data_version: "2" }]); await second;
  replies[0]([{ ...record("older"), data_version: "1" }]); await first;
  assert.equal(env.window.CORE_CATALOG[0].id, "newer"); assert.equal(env.window.CORE_CATALOG[0].dataVersion, "2");
});

test("011: the live catalog asks for named columns without an exact row count", async () => {
  const env = await environment(call => call.table === "datasets" ? [record("DS1")] : []);
  await env.api.fetchCatalog();
  const datasets = env.calls.find(call => call.table === "datasets");
  assert.doesNotMatch(datasets.columns, /^\*|,\*/);
  for (const column of ["id", "title", "license_id", "access_type", "organization:organizations(", "license_info:licenses("]) assert.ok(datasets.columns.includes(column), column);
  for (const call of env.calls) assert.equal(call.options?.exact, false);
});
