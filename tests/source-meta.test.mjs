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
