import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";

async function loadStats(fetchDatasetStats = async () => ({})) {
  const context = vm.createContext({});
  const entry = new vm.SourceTextModule(fs.readFileSync(new URL("../assets/js/ui/dataset-metrics.js", import.meta.url), "utf8"), { context });
  await entry.link(specifier => specifier.endsWith("dataset-metrics.js")
    ? new vm.SyntheticModule(["fetchDatasetStats", "recordDatasetEvent"], function () {
      this.setExport("fetchDatasetStats", fetchDatasetStats); this.setExport("recordDatasetEvent", async () => null);
    }, { context })
    : new vm.SourceTextModule(fs.readFileSync(new URL("../assets/js/ui/format.js", import.meta.url), "utf8"), { context }));
  await entry.evaluate(); return entry.namespace;
}

test("counter explanations are native collapsed disclosures in each language rather than hover-only titles", async () => {
  const ui = await loadStats();
  for (const [lang, label] of [["en", "How we count"], ["ru", "Как считаем"], ["uz", "Qanday hisoblaymiz"]]) {
    const html = ui.renderDatasetStats({ id: '"><img src=x>', lang, mode: "files" });
    assert.match(html, /^<div class="dataset-stats"/);
    assert.ok(html.includes('<details class="dataset-stats-help"><summary>' + label + '</summary><p>'));
    assert.doesNotMatch(html, /<details[^>]*\sopen|\stitle=|<img/);
    assert.match(html, /&quot;&gt;&lt;img/);
    assert.match(html, /data-metric="file_downloads">—</);
    assert.equal((html.match(/<details/g) || []).length, 1);
    assert.ok(html.endsWith("</p></details></div>"));
  }
});

test("refresh can force fresh totals without replacing the disclosure or its counter elements", async () => {
  const calls = [];
  const ui = await loadStats(async (ids, options) => { calls.push({ ids: [...ids], force: options.force }); return { DS: { views: 3, downloads: 4, sample_downloads: 2 } }; });
  const counter = { dataset: { metric: "file_downloads" }, textContent: "—" };
  const slot = { dataset: { datasetId: "DS" }, querySelectorAll: () => [counter] };
  const root = { querySelectorAll: () => [slot] };
  await ui.hydrateDatasetStats(root, "ru");
  await ui.hydrateDatasetStats(root, "ru", { force: true });
  assert.deepEqual(calls, [{ ids: ["DS"], force: false }, { ids: ["DS"], force: true }]);
  assert.equal(counter.textContent, "6");
});
