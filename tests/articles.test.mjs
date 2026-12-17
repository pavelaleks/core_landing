import test from "node:test";
import assert from "node:assert/strict";
import { articlesUrl, articleRow, REGION_TERMS } from "../assets/js/api/articles.js";

const filterOf = url => new URL(url).searchParams.get("filter");

test("articles by Central Asian researchers: author country filter, words in title and abstract", () => {
  const filter = filterOf(articlesUrl({ q: "cotton" }));
  assert.match(filter, /^title_and_abstract\.search:cotton,authorships\.institutions\.country_code:UZ\|KZ\|KG\|TJ\|TM$/);
});

test("articles about Central Asia: anyone in the world, the region must be named in the text", () => {
  const filter = filterOf(articlesUrl({ q: "cotton", scope: "about", since: "2025" }));
  assert.doesNotMatch(filter, /country_code/);
  assert.match(filter, /^title_and_abstract\.search:\(cotton\) AND \(Uzbekistan OR /);
  assert.match(filter, /"Central Asia"/);
  assert.match(filter, /publication_year:>2024$/);
  for (const term of ["Узбекистана", "Oʻzbekiston", "Zentralasien", "乌兹别克斯坦"]) assert.ok(REGION_TERMS.includes(term), term);
  assert.ok(!REGION_TERMS.some(term => term.includes(",")), "a comma would break the OpenAlex filter");
});

test("about Central Asia without a query lists works naming the region, newest first", () => {
  const url = new URL(articlesUrl({ scope: "about" }));
  assert.match(url.searchParams.get("filter"), /^title_and_abstract\.search:\(Uzbekistan OR /);
  assert.equal(url.searchParams.get("sort"), "publication_date:desc");
});

test("a foreign work shows its first institution when no author is from Central Asia", () => {
  const row = articleRow({ id: "https://openalex.org/W1", authorships: [{ author: { display_name: "A. Smith" }, institutions: [{ display_name: "University of Bonn", country_code: "DE" }] }] });
  assert.equal(row.institution, "University of Bonn");
  assert.equal(row.authors[0].ca, false);
});

test("a short Cyrillic word is not searched in Latin: жопа is not the Finnish jopa", async () => {
  const { articleQuery } = await import("../assets/js/api/articles.js");
  assert.equal(articleQuery("жопа"), "жопа");
  assert.equal(articleQuery("самарканд"), "(самарканд OR samarkand)");
  assert.match(articleQuery("хлопок"), /^\(хлопок OR cotton\)$/);
  assert.equal(articleQuery("paxta"), "(paxta OR cotton)");
});
