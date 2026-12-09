import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
async function environment(read) {
  const context = vm.createContext({ URL });
  const cache = new Map();
  const create = filename => {
    if (cache.has(filename)) return cache.get(filename);
    const module = filename.endsWith("/api/datasets.js")
      ? new vm.SyntheticModule(["listDatasetVersions"], function () { this.setExport("listDatasetVersions", read); }, { context, identifier: filename })
      : new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), { context, identifier: filename, initializeImportMeta: meta => { meta.url = pathToFileURL(filename).href; } });
    cache.set(filename, module); return module;
  };
  const entry = create(path.join(root, "assets/js/ui/dataset-versions.js"));
  await entry.link((specifier, referencing) => create(path.resolve(path.dirname(referencing.identifier), specifier)));
  await entry.evaluate();
  const focusListeners = new Set();
  const document = {
    body: {}, documentElement: {}, activeElement: null,
    addEventListener(name, callback) { assert.equal(name, "focusin"); focusListeners.add(callback); },
    removeEventListener(name, callback) { assert.equal(name, "focusin"); focusListeners.delete(callback); },
    focus(node) { this.activeElement = node; for (const listener of focusListeners) listener({ target: node }); },
  };
  document.activeElement = document.body;
  const button = { focus() { document.focus(this); } }, summary = {};
  const body = {
    get innerHTML() { return this.html || ""; },
    set innerHTML(html) { this.html = html; if (document.activeElement === button) document.activeElement = document.body; },
    querySelector: () => button, focus() { this.focused = true; document.focus(this); },
    getClientRects() { return panel.open && !this.hidden ? [{}] : []; },
  };
  const panel = { dataset: {}, open: false, isConnected: true, ownerDocument: document, contains: node => [body, button, summary].includes(node),
    querySelector: () => body, addEventListener(name, callback) { this[name] = callback; } };
  const host = { current: panel, contains(node) { return this.current === node; }, querySelectorAll: () => [panel] };
  return { ...entry.namespace, panel, body, button, summary, host, document, focusListeners };
}

test("version history stays collapsed and does not request data until opened, then caches the result", async () => {
  const calls = [];
  let release;
  const env = await environment(id => { calls.push(id); return new Promise(resolve => { release = resolve; }); });
  assert.doesNotMatch(env.renderDatasetVersions("ru"), /<details[^>]*\sopen/);
  env.bindDatasetVersions(env.host, "DS-1", "2.0", "ru");
  env.bindDatasetVersions(env.host, "DS-1", "2.0", "ru");
  assert.deepEqual(calls, []);
  env.panel.open = true;
  const pending = env.panel.toggle({});
  await env.panel.toggle({});
  assert.deepEqual(calls, ["DS-1"]);
  release([{ version: "2.0", published_at: "2026-12-09T23:00:00-03:00" }, { version: "<old>", published_at: null }]);
  await pending;
  assert.match(env.body.innerHTML, /2\.0 <small>\(текущая\)<\/small>/);
  assert.match(env.body.innerHTML, /datetime="2026-12-10">10\.12\.2026/);
  assert.match(env.body.innerHTML, /&lt;old&gt;/);
  assert.doesNotMatch(env.body.innerHTML, /<old>/);
  assert.match(env.body.innerHTML, /Дата публикации неизвестна/);
  env.panel.open = false; await env.panel.toggle({});
  env.panel.open = true; await env.panel.toggle({});
  assert.equal(calls.length, 1);
});

test("a failed history request retries locally and restores focus after the result", async () => {
  let attempts = 0;
  const env = await environment(async () => { if (!attempts++) throw new Error("offline"); return []; });
  env.bindDatasetVersions(env.host, "DS-1", "1", "en");
  env.panel.open = true; await env.panel.toggle({});
  assert.match(env.body.innerHTML, /Could not load versions/);
  env.button.focus();
  await env.button.onclick();
  assert.equal(attempts, 2);
  assert.match(env.body.innerHTML, /No published versions recorded yet/);
  assert.equal(env.body.focused, true);
  assert.equal(env.focusListeners.size, 0);
});

test("a delayed retry updates its result without stealing focus from a comment being typed", async () => {
  let attempts = 0, release;
  const env = await environment(() => ++attempts === 1 ? Promise.reject(new Error("offline")) : new Promise(resolve => { release = resolve; }));
  env.bindDatasetVersions(env.host, "DS-1", "2.0", "ru");
  env.panel.open = true; await env.panel.toggle({});
  env.button.focus(); const pending = env.button.onclick();
  assert.equal(env.body.focused, undefined, "an incomplete retry does not move focus");
  const textarea = { value: "Пишу комментарий" };
  env.document.focus(textarea);
  release([{ version: "2.0", published_at: null }]); await pending;
  assert.equal(env.document.activeElement, textarea);
  assert.equal(env.body.focused, undefined);
  assert.match(env.body.innerHTML, /2\.0 <small>\(текущая\)/);
  assert.equal(env.focusListeners.size, 0);
});

test("returning focus to the document after using another control does not re-enable retry focus", async () => {
  let attempts = 0, release;
  const env = await environment(() => ++attempts === 1 ? Promise.reject(new Error("offline")) : new Promise(resolve => { release = resolve; }));
  env.bindDatasetVersions(env.host, "DS-1", "2", "en");
  env.panel.open = true; await env.panel.toggle({});
  env.button.focus(); const pending = env.button.onclick();
  env.document.focus({ tagName: "INPUT" }); env.document.focus(env.document.body);
  release([]); await pending;
  assert.equal(env.document.activeElement, env.document.body);
  assert.equal(env.body.focused, undefined);
});

test("closing or hiding the history while retrying prevents a later focus jump", async () => {
  for (const hide of [env => { env.panel.open = false; }, env => { env.body.hidden = true; }]) {
    let attempts = 0, release;
    const env = await environment(() => ++attempts === 1 ? Promise.reject(new Error("offline")) : new Promise(resolve => { release = resolve; }));
    env.bindDatasetVersions(env.host, "DS-1", "2", "en");
    env.panel.open = true; await env.panel.toggle({});
    env.button.focus(); const pending = env.button.onclick(); hide(env);
    release([]); await pending;
    assert.equal(env.body.focused, undefined);
    assert.equal(env.focusListeners.size, 0);
  }
});

test("a replaced or detached history cannot take focus when its retry settles", async () => {
  for (const leave of [env => { env.panel.isConnected = false; }, env => { env.host.current = null; }]) {
    let attempts = 0, release;
    const env = await environment(() => ++attempts === 1 ? Promise.reject(new Error("offline")) : new Promise(resolve => { release = resolve; }));
    env.bindDatasetVersions(env.host, "DS-1", "2", "en");
    env.panel.open = true; await env.panel.toggle({});
    env.button.focus(); const pending = env.button.onclick(); leave(env);
    release([]); await pending;
    assert.equal(env.body.focused, undefined);
    assert.equal(env.focusListeners.size, 0);
  }
});

test("a failed retry also leaves a newer input focus alone", async () => {
  let attempts = 0, rejectRetry;
  const env = await environment(() => ++attempts === 1 ? Promise.reject(new Error("offline")) : new Promise((resolve, reject) => { rejectRetry = reject; }));
  env.bindDatasetVersions(env.host, "DS-1", "2", "en");
  env.panel.open = true; await env.panel.toggle({});
  env.button.focus(); const pending = env.button.onclick();
  const input = {}; env.document.focus(input); rejectRetry(new Error("still offline")); await pending;
  assert.equal(env.document.activeElement, input);
  assert.equal(env.body.focused, undefined);
  assert.match(env.body.innerHTML, /Could not load versions/);
  assert.equal(env.focusListeners.size, 0);
});

test("late history responses cannot replace a page that has been left", async () => {
  let release;
  const env = await environment(() => new Promise(resolve => { release = resolve; }));
  env.bindDatasetVersions(env.host, "DS-1", "1", "uz");
  env.panel.open = true; const pending = env.panel.toggle({});
  const loading = env.body.innerHTML;
  env.panel.isConnected = false;
  release([{ version: "1", published_at: "2026-12-09T00:00:00Z" }]);
  await pending;
  assert.equal(env.body.innerHTML, loading);
});
