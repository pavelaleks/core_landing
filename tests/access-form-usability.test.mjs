import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";

const sourceUrl = new URL("../assets/js/ui/access-request-form.js", import.meta.url);
const request = { id: "R1", dataset_id: "DS-1", status: "pending" };

async function loadForm(send = async () => request) {
  const context = vm.createContext({ URL, crypto: { randomUUID: () => "operation-1" } });
  const entry = new vm.SourceTextModule(fs.readFileSync(sourceUrl, "utf8"), {
    context, initializeImportMeta(meta) { meta.url = sourceUrl.href; },
  });
  await entry.link(specifier => specifier.endsWith("access.js")
    ? new vm.SyntheticModule(["requestProductAccess", "accessRequestStatus"], function () {
      this.setExport("requestProductAccess", send);
      this.setExport("accessRequestStatus", row => row.effective_status || row.status);
    }, { context })
    : new vm.SyntheticModule(["esc"], function () {
      this.setExport("esc", value => String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]));
    }, { context }));
  await entry.evaluate();
  return entry.namespace;
}

function fixture() {
  const state = { busy: null, replacements: [], focused: 0 };
  const replacement = { dataset: { datasetId: "DS-1" }, focus() { state.focused++; } };
  const panel = {
    parentElement: { querySelectorAll: () => [replacement] },
    set outerHTML(html) { state.replacements.push(html); state.form.isConnected = false; },
  };
  const button = { disabled: false };
  const status = { textContent: "", classList: { add() {}, remove() {} } };
  state.form = {
    dataset: { datasetId: "DS-1" }, elements: { message: { value: "Для исследования" } }, isConnected: true,
    getAttribute: () => state.busy, setAttribute: (_, value) => { state.busy = value; }, removeAttribute: () => { state.busy = null; },
    reportValidity: () => true,
    querySelector: selector => selector === "[role=status]" ? status : button,
    closest: () => panel,
    addEventListener: (_, handler) => { state.submit = () => handler({ preventDefault() {} }); },
  };
  state.root = { querySelectorAll: () => [state.form] };
  return state;
}

test("the request destination retains the public page language", async () => {
  const ui = await loadForm();
  for (const lang of ["en", "ru", "uz"]) {
    const html = ui.accessRequestForm(lang, "DS / 1", false);
    assert.ok(html.includes("#login/request/DS%20%2F%201/" + lang));
  }
  assert.ok(ui.accessRequestForm("ru", "DS-1", false, { loginUrl: "/custom-login" }).includes('href="/custom-login"'));
});

test("a successful request exposes a focus destination and an announced status", async () => {
  const ui = await loadForm();
  for (const lang of ["en", "ru", "uz"]) {
    const html = ui.accessRequestForm(lang, "DS-1", true, { request });
    assert.match(html, /<section[^>]*tabindex="-1"[^>]*aria-label="[^"]+"[^>]*data-access-panel/);
    assert.match(html, /data-access-request-status role="status" aria-live="polite" aria-atomic="true"/);
    assert.doesNotMatch(html, /<form/);
  }
});

test("submission waits for the page refresh and leaves its restored focus intact", async () => {
  const ui = await loadForm(), state = fixture();
  let release, callbackStarted;
  const started = new Promise(resolve => { callbackStarted = resolve; });
  ui.bindAccessRequestForms(state.root, "ru", { onChanged: async (row, options) => {
    assert.equal(row.id, request.id);
    assert.equal(options.focus, true);
    callbackStarted();
    await new Promise(resolve => { release = resolve; });
    state.form.isConnected = false;
    state.focused++;
  } });
  const submitted = state.submit();
  await started;
  assert.equal(state.replacements.length, 0);
  assert.equal(state.busy, "true");
  release(); await submitted;
  assert.equal(state.replacements.length, 0);
  assert.equal(state.focused, 1);
});

test("without a page refresh the binder renders and focuses the successful panel once", async () => {
  const ui = await loadForm(), state = fixture();
  ui.bindAccessRequestForms(state.root, "ru");
  await state.submit();
  assert.equal(state.replacements.length, 1);
  assert.match(state.replacements[0], /Запрос уже у автора/);
  assert.equal(state.focused, 1);
});

test("a failed state refresh does not turn a saved request into a submission error", async () => {
  let sent = 0;
  const ui = await loadForm(async () => { sent++; return request; }), state = fixture();
  ui.bindAccessRequestForms(state.root, "ru", { onChanged: async () => { throw new Error("refresh failed"); } });
  await state.submit();
  assert.equal(sent, 1);
  assert.equal(state.replacements.length, 1);
  assert.match(state.replacements[0], /Запрос уже у автора/);
  assert.equal(state.focused, 1);
});
