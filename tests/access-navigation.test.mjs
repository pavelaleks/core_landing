import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
async function environment(hash) {
  const listeners = [], focused = [], scrolled = [];
  const location = { hash };
  const context = vm.createContext({ location, window: { addEventListener(type, handler) { assert.equal(type, "hashchange"); listeners.push(handler); } } });
  const cache = new Map();
  function create(filename) {
    if (!cache.has(filename)) cache.set(filename, new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
      context, identifier: filename, initializeImportMeta: meta => { meta.url = pathToFileURL(filename).href; },
    }));
    return cache.get(filename);
  }
  const entry = create(path.join(root, "assets/js/ui/dataset-sheet.js"));
  await entry.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
  await entry.evaluate();
  const section = name => ({ open: false, querySelector: () => ({ focus() { focused.push(name); } }), scrollIntoView() { scrolled.push(name); } });
  let sections = { "#sheet-access": section("access"), "#sheet-data": section("data") };
  const button = { dataset: { sheetOpen: "access" } };
  const view = { isConnected: true, querySelectorAll: () => [button], querySelector: selector => sections[selector] || null };
  return { api: entry.namespace, view, location, listeners, focused, scrolled, button, get sections() { return sections; },
    replaceSections() { sections = { "#sheet-access": section("access"), "#sheet-data": section("data") }; },
  };
}

test("a request-again URL reveals the access form's section after async rendering", async () => {
  const env = await environment("#sheet-access");
  env.api.wireSheetActions(env.view);
  assert.equal(env.sections["#sheet-access"].open, true);
  assert.deepEqual(env.focused, ["access"]);
  assert.deepEqual(env.scrolled, ["access"]);
});

test("section links work after rerender and hash changes without duplicating listeners", async () => {
  const env = await environment("");
  env.api.wireSheetActions(env.view);
  assert.equal(env.sections["#sheet-access"].open, false);
  env.location.hash = "#sheet-access";
  env.listeners[0]();
  assert.equal(env.sections["#sheet-access"].open, true);
  env.replaceSections();
  env.api.wireSheetActions(env.view);
  assert.equal(env.listeners.length, 1);
  assert.equal(env.sections["#sheet-access"].open, true);
  env.location.hash = "#sheet-data";
  env.listeners[0]();
  assert.equal(env.sections["#sheet-data"].open, true);
  env.location.hash = "#sheet-unknown";
  const count = env.scrolled.length;
  env.listeners[0]();
  assert.equal(env.scrolled.length, count);
});
