import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";

const source = fs.readFileSync(new URL("../assets/js/lib/journal-check.js", import.meta.url), "utf8");
async function load() {
  const module = new vm.SourceTextModule(source, { context: vm.createContext({ URLSearchParams, Map }) });
  await module.link(() => { throw new Error("no imports expected"); }); await module.evaluate();
  return module.namespace;
}

test("015: ISSN parsing and check digit", async () => {
  const j = await load();
  assert.equal(j.parseIssn("ISSN 0028-0836"), "0028-0836");
  assert.equal(j.parseIssn("2049369x"), "2049-369X");
  assert.equal(j.parseIssn("Nature"), null);
  assert.equal(j.issnChecksumOk("0028-0836"), true);
  assert.equal(j.issnChecksumOk("2049-3630"), true);
  assert.equal(j.issnChecksumOk("0028-0837"), false);
});

test("015: an ISSN filters, a title searches", async () => {
  const j = await load();
  assert.match(j.sourcesUrl("0028-0836"), /filter=issn%3A0028-0836/);
  assert.match(j.sourcesUrl("Uzbek Mathematical Journal"), /search=Uzbek\+Mathematical\+Journal/);
});

test("015: a DOAJ journal and a fast-growing clone give different answers", async () => {
  const j = await load();
  const steady = j.summarize({ display_name: "Steady", is_in_doaj: true, is_oa: true, apc_usd: 0,
    counts_by_year: [2021, 2022, 2023, 2024, 2025].map(year => ({ year, works_count: 120 })) }, 2026);
  assert.equal(steady.warnings.length, 0);
  assert.equal(steady.years.length, 5);
  const clone = j.summarize({ display_name: "Clone", is_in_doaj: false, is_oa: true, apc_usd: 150,
    counts_by_year: [{ year: 2023, works_count: 40 }, { year: 2024, works_count: 300 }, { year: 2025, works_count: 3500 }] }, 2026);
  assert.deepEqual(Array.from(clone.warnings, w => w.code).sort(), ["apc_not_doaj", "growth", "growth"]);
});

test("015: a large subscription journal (Nature-like) gets no warnings", async () => {
  const j = await load();
  const nature = j.summarize({ display_name: "Nature", is_in_doaj: false, is_oa: false, apc_usd: 12850,
    counts_by_year: [{ year: 2023, works_count: 4319 }, { year: 2024, works_count: 4387 }, { year: 2025, works_count: 4550 }] }, 2026);
  assert.equal(nature.warnings.length, 0);
});
