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

test("short keys do not catch unrelated words (Kazakh, Russian, Uzbek)", async () => {
  const { expandQuery } = await load("assets/js/lib/search-terms.js");
  const same = ["картоп", "аралар", "водитель", "рекомендации", "морфология", "детектор", "фермент", "rasmiy", "қоры"];
  for (const q of same) assert.equal(expandQuery(q).semantic, q, q);
  assert.equal(expandQuery("картофель").semantic, "potato", "the longest key wins");
  for (const [q, en] of [["карта", "map"], ["картах", "map"], ["вода", "water"], ["водные", "water"], ["река", "river"], ["море", "sea"],
    ["Аральское море", "aral sea"], ["дети", "children"], ["фермеры", "farm"], ["rasmlar", "image"], ["qorli", "snow"]]) {
    assert.equal(expandQuery(q).semantic, en, q);
  }
});

test("phrases are translated as a whole", async () => {
  const { expandQuery } = await load("assets/js/lib/search-terms.js");
  for (const q of ["yomg'ir chuvalchanglari", "дождевые черви"]) assert.equal(expandQuery(q).semantic, "earthworm", q);
  assert.equal(expandQuery("havo ifloslanishi").semantic, "air pollution");
  assert.equal(expandQuery("havo sifati").semantic, "air quality");
  assert.equal(expandQuery("ob-havo").semantic, "weather");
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

test("the word search matches from the start of a word", async () => {
  const { hasWordStart } = await load("assets/js/lib/search-terms.js");
  assert.ok(hasWordStart("the aral sea basin", "aral"));
  assert.ok(hasWordStart("aral sea", "aral"));
  assert.ok(hasWordStart("(soil) samples", "soil"));
  assert.ok(!hasWordStart("karkaraly district", "aral"));
  assert.ok(!hasWordStart("parallel corpus", "aral"));
  assert.ok(hasWordStart("parallel corpus, aral", "aral"), "a later match at a word start still counts");
});
