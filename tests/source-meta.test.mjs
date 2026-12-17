import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { sourceMetaUrl, loadSourceMeta, renderAuthors, renderAbstract, renderCitation, schemaFields } from "../assets/js/ui/source-meta.js";

const root = "https://coredata.uz/";
const meta = {
  doi: "10.15468/c27g3s",
  title: "Ephemeral plants in Fergana valleys",
  creators: [
    { name: "Khulkaroy Kadirova", affiliation: "Fergana medical institute" },
    { name: "Alieva, Kumush", orcid: "0000-0002-8795-3749" },
    { name: "<b>Karimov</b>" },
  ],
  abstract: "In 2020–2023, 160 species of ephemeral plants were identified.",
  citation: "Kadirova, K. (2024). Ephemeral plants [Data set]. https://doi.org/10.15468/c27g3s",
};

test("source file URL only for safe ids", () => {
  assert.equal(sourceMetaUrl(root, "W4395262849"), "https://coredata.uz/api/v0/sources/W4395262849.json");
  assert.equal(sourceMetaUrl(root, "../x"), null);
  assert.equal(sourceMetaUrl(root, ""), null);
});

test("loading: missing file, network error and malformed JSON all give null", async () => {
  assert.equal(await loadSourceMeta(root, "W1", async () => ({ ok: false })), null);
  assert.equal(await loadSourceMeta(root, "W1", async () => { throw new Error("offline"); }), null);
  assert.equal(await loadSourceMeta(root, "W1", async () => ({ ok: true, json: async () => ({ doi: 1 }) })), null);
  assert.deepEqual(await loadSourceMeta(root, "W1", async () => ({ ok: true, json: async () => meta })), meta);
});

test("authors: ORCID link, escaping, the rest counted", () => {
  const line = renderAuthors(meta, "ru");
  assert.match(line, /Авторы/);
  assert.match(line, /href="https:\/\/orcid\.org\/0000-0002-8795-3749"/);
  assert.match(line, /&lt;b&gt;Karimov/);
  assert.match(line, /title="Fergana medical institute"/);
  assert.match(renderAuthors(meta, "en", 2), /and 1 more/);
  assert.match(renderAuthors({ creators: [meta.creators[0]] }, "uz"), /Muallif</);
  assert.equal(renderAuthors({ creators: [] }, "ru"), "");
  assert.equal(renderAuthors(null, "ru"), "");
});

test("abstract: labelled as the authors' English text, long ones folded", () => {
  assert.match(renderAbstract(meta, "ru"), /Описание авторов, на английском/);
  assert.doesNotMatch(renderAbstract(meta, "en"), /source-note/);
  const long = renderAbstract({ ...meta, abstract: "word ".repeat(200) }, "uz");
  assert.match(long, /Toʻliq oʻqish/);
  assert.equal(renderAbstract({ ...meta, abstract: "" }, "ru"), "");
  const ru = renderAbstract({ ...meta, abstract: "Гербарные образцы растений Ферганской долины, собранные в 2020 году." }, "ru");
  assert.match(ru, /Описание авторов</);
  assert.doesNotMatch(ru, /на английском|lang="en"/);
});

test("citation block shows the reference, a copy button and the source", () => {
  const block = renderCitation(meta, "ru");
  assert.match(block, /Как сослаться/);
  assert.match(block, /https:\/\/doi\.org\/10\.15468\/c27g3s/);
  assert.match(block, /data-copy-citation/);
  assert.match(block, /DataCite/);
  assert.equal(renderCitation(null, "ru"), "");
});

test("schema.org: creators with ORCID, DOI as sameAs", () => {
  const fields = schemaFields(meta);
  assert.equal(fields.sameAs, "https://doi.org/10.15468/c27g3s");
  assert.equal(fields.creator[1].sameAs, "https://orcid.org/0000-0002-8795-3749");
  assert.deepEqual(schemaFields(null), {});
});

test("collected file: every record has a DOI, a citation with that DOI, and safe ids", () => {
  const path = new URL("../data-src/source-meta.json", import.meta.url);
  if (!fs.existsSync(path)) return;
  const data = JSON.parse(fs.readFileSync(path, "utf8"));
  assert.ok(data.checked && data.count === Object.keys(data.records).length);
  for (const [id, record] of Object.entries(data.records)) {
    assert.match(id, /^[A-Za-z0-9_-]+$/);
    assert.match(record.doi, /^10\.\d{4,9}\//);
    assert.ok(record.citation.endsWith("https://doi.org/" + record.doi), id);
    assert.ok(Array.isArray(record.creators));
  }
});

import { loaderCode, renderLoader } from "../assets/js/ui/source-meta.js";

test("loader: GBIF code pages through the occurrence API by the dataset key", () => {
  const gbif = { ...meta, load: { kind: "gbif", key: "1c04191f-08ff-4175-9bf5-eb6c27605afe", records: 4621 } };
  const code = loaderCode(gbif);
  assert.match(code.python, /key = "1c04191f-08ff-4175-9bf5-eb6c27605afe"/);
  assert.match(code.python, /range\(0, 4621, 300\)/);
  assert.match(code.r, /occ_search\(datasetKey = "1c04191f-08ff-4175-9bf5-eb6c27605afe", limit = 4621\)/);
  assert.equal(loaderCode({ ...meta, load: { kind: "gbif", key: "../x", records: 5 } }), null, "bad key gives no code");
  const html = renderLoader(gbif, "ru");
  assert.match(html, /4\s621 записей/);
  assert.match(html, /colab\.research\.google\.com/);
  assert.match(html, /data-copy-code="python"/);
});

test("loader: Zenodo code reads the pinned table with the checked separator and encoding", () => {
  const url = "https://zenodo.org/records/16937342/files/air%20data.csv?download=1";
  const zen = { ...meta, doi: "10.5281/zenodo.16937341", load: { kind: "zenodo", record: 16937342, file: "air data.csv", size: 2097152, format: "csv", url, files: 3, sep: ";", encoding: "cp1251", rows: 1200, columns: 9 } };
  const code = loaderCode(zen);
  assert.match(code.python, /pd\.read_csv\(url, sep=";", encoding="cp1251"\)/);
  assert.match(code.r, /read\.csv\(url, sep = ";", fileEncoding = "CP1251", check\.names = FALSE\)/);
  const tsv = loaderCode({ ...zen, load: { ...zen.load, sep: "\t", encoding: undefined } });
  assert.match(tsv.python, /sep="\\t"/);
  assert.match(tsv.r, /sep = "\\t"/);
  const excel = loaderCode({ ...zen, load: { ...zen.load, format: "xlsx", sep: undefined, encoding: undefined } });
  assert.match(excel.python, /pd\.read_excel\(url\)/);
  assert.match(excel.r, /readxl::read_excel/);
  const titled = loaderCode({ ...zen, load: { ...zen.load, format: "xlsx", sep: undefined, encoding: undefined, skiprows: 3 } });
  assert.match(titled.python, /pd\.read_excel\(url, skiprows=3\)/);
  assert.match(titled.r, /read_excel\(tmp, skip = 3\)/);
  assert.match(loaderCode({ ...zen, load: { ...zen.load, skiprows: 2 } }).r, /skip = 2, check\.names/);
  const html = renderLoader(zen, "ru");
  assert.match(html, /2\.0 MB/);
  assert.match(html, /1\s200 строк × 9 столбцов/);
  assert.match(html, /В записи 3 файлов/);
  assert.equal(loaderCode({ ...zen, load: { ...zen.load, url: "https://evil.example/x.csv" } }), null);
  assert.equal(renderLoader(meta, "ru"), "", "no loader, no block");
});
