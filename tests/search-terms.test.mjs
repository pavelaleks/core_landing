import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
async function load(relative) {
  const context = vm.createContext({});
  const cache = new Map();
  const create = filename => {
    if (!cache.has(filename)) cache.set(filename, new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), { context, identifier: filename }));
    return cache.get(filename);
  };
  const entry = create(path.join(root, relative));
  await entry.link((specifier, ref) => create(fileURLToPath(new URL(specifier, pathToFileURL(ref.identifier)))));
  await entry.evaluate();
  return entry.namespace;
}

test("Uzbek in any spelling and Russian go to the meaning search in English", async () => {
  const { expandQuery } = await load("assets/js/lib/search-terms.js");
  for (const q of ["g'alla", "gʻalla", "ғалла", "GALLA"]) assert.equal(expandQuery(q).semantic, "grain cereal wheat", q);
  assert.equal(expandQuery("don").semantic, "grain cereal");
  assert.equal(expandQuery("зерно").semantic, "grain cereal wheat");
  for (const q of ["bug'doy", "bugʻdoy", "буғдой"]) assert.equal(expandQuery(q).semantic, "wheat", q);
  assert.equal(expandQuery("orol dengizi").semantic, "aral sea");
  assert.equal(expandQuery("ish haqi").semantic, "wage salary");
  assert.equal(expandQuery("speech corpus").semantic, "speech corpus");
  assert.equal(expandQuery("london").semantic, "london", "exact short keys do not catch longer words");
  assert.equal(expandQuery("климат").semantic, "climate", "stems stay out of the model text");
});

test("word search alternatives keep the typed word and add English stems", async () => {
  const { expandQuery } = await load("assets/js/lib/search-terms.js");
  const [group] = expandQuery("климат").groups;
  assert.ok(group.alts.includes("климат") && group.alts.includes("climat"));
  assert.equal(expandQuery("paxta hosili").groups.length, 2);
  assert.equal(expandQuery("").semantic, "");
});

test("the catalog uses the shared terms instead of its own list", () => {
  const catalog = fs.readFileSync(path.join(root, "assets/js/pages/catalog.js"), "utf8");
  assert.match(catalog, /expandQuery\(q\)\.semantic/);
  assert.doesNotMatch(catalog, /var SYN =/);
});
