import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
async function moduleAt(relative, client, globals = {}, cache = new Map()) {
  const context = vm.createContext({ URL, AbortController, setTimeout, clearTimeout, atob,
    window: { CORE_CONFIG: { supabase: { url: "https://example.test", publishableKey: "sb_publishable_test" } } },
    supabase: { createClient: () => client }, ...globals,
  });
  function create(filename) {
    if (!cache.has(filename)) cache.set(filename, new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
      context, identifier: filename, initializeImportMeta: meta => { meta.url = pathToFileURL(filename).href; },
    }));
    return cache.get(filename);
  }
  const entry = create(path.join(root, relative));
  await entry.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
  await entry.evaluate();
  return entry.namespace;
}

const fn = "supabase/functions/openalex-profile/";

test("h-index: empty, zero citations and classic examples", async () => {
  const { hIndex } = await moduleAt("assets/js/lib/h-index.js");
  assert.equal(hIndex([]), 0);
  assert.equal(hIndex(undefined), 0);
  assert.equal(hIndex([0, 0, 0]), 0);
  assert.equal(hIndex([10, 8, 5, 4, 3]), 4);
  assert.equal(hIndex([25, 8, 5, 3, 3]), 3);
  assert.equal(hIndex([1, 1, 1]), 1);
  assert.equal(hIndex([100]), 1);
  assert.equal(hIndex([3, 0, 6, 1, 5]), 3);
  assert.equal(hIndex([null, "4", 4, 4, 4]), 4);
});

test("Uzbek in new Latin, old Latin and Cyrillic compares equal", async () => {
  const { uzNormalize, nameKey, searchLatin } = await moduleAt("assets/js/lib/uz-normalize.js");
  for (const group of [["Şukurov", "Shukurov", "Шукуров"], ["Özbekiston", "Oʻzbekiston", "Ўзбекистон", "O'zbekiston"], ["boğ", "bogʻ", "боғ"], ["Çorvoq", "Chorvoq", "Чорвоқ"]]) {
    assert.equal(new Set(group.map(uzNormalize)).size, 1, group.join(" / "));
  }
  assert.equal(nameKey("Khodjaev Bakhtiyor"), nameKey("Ходжаев Бахтиёр"));
  assert.equal(nameKey("Xodjayev Baxtiyor"), nameKey("Bakhtiyor Khodjaev"));
  assert.equal(searchLatin("Жураев Шухрат"), "Juraev Shukhrat");
});

test("the function bundles byte-identical copies of the shared modules", () => {
  for (const name of ["h-index.js", "uz-normalize.js"]) {
    assert.equal(fs.readFileSync(path.join(root, fn, name), "utf8"), fs.readFileSync(path.join(root, "assets/js/lib", name), "utf8"), name);
  }
});

function fakeOpenAlex() {
  const calls = [];
  const author = (id, name, extra = {}) => ({ id: "https://openalex.org/" + id, display_name: name, orcid: "https://orcid.org/0000-0002-1825-0097",
    works_count: 12, cited_by_count: 40, summary_stats: { h_index: 3 }, last_known_institutions: [{ id: "https://openalex.org/I10001", display_name: "SamSU", country_code: "UZ" }], ...extra });
  const work = (id, cites, inst) => ({ id: "https://openalex.org/" + id, doi: "https://doi.org/10.1/" + id, title: "Work " + id, publication_year: 2024,
    cited_by_count: cites, primary_location: { source: { display_name: "Journal", issn_l: "1234-5678" } },
    authorships: [{ author: { id: "https://openalex.org/A11111" }, author_position: "first", institutions: inst ? [{ id: "https://openalex.org/" + inst, display_name: "Uni", ror: "https://ror.org/abc" }] : [], raw_affiliation_strings: ["Some institute"] },
      { author: { id: "https://openalex.org/A99999" }, institutions: [{ id: "https://openalex.org/I10001" }], raw_affiliation_strings: ["Co-author lab"] }] });
  async function get(pathName, params) {
    calls.push({ pathName, params });
    if (pathName.startsWith("authors/orcid:")) return author("A11111", "Bakhtiyor Khodjaev");
    if (pathName === "authors" && params.filter?.startsWith("affiliations")) return { results: [] };
    if (pathName === "authors" && params.filter?.startsWith("openalex:")) return { results: [author("A11111", "Bakhtiyor Khodjaev")] };
    if (pathName === "authors") return { results: [author("A22222", "Other Person", { works_count: 99 }), author("A11111", "Bakhtiyor Khodjaev")] };
    if (pathName === "works" && params.cursor === "*") return { results: [work("W10001", 5, "I10001"), work("W10002", 3, "I10002")], meta: { next_cursor: "next" } };
    if (pathName === "works" && params.cursor === "next") return { results: [work("W10003", 0, null)], meta: { next_cursor: null } };
    if (pathName === "works") return { results: [work("W10001", 5, "I10001")] };
    throw new Error("unexpected " + pathName);
  }
  return { get, calls };
}
function memoryStore() {
  const cache = new Map(), requests = [];
  return { cache, requests,
    readCache: async key => cache.get(key) || null,
    writeCache: async (key, payload) => { cache.set(key, { payload, fetched_at: new Date().toISOString() }); },
    countRequests: async (actor, since) => requests.filter(r => r.actor === actor && r.at >= since).length,
    recordRequest: async actor => { requests.push({ actor, at: new Date().toISOString() }); } };
}

test("anonymous ORCID search returns only name, university, works count and OpenAlex h-index", async () => {
  const { createProfileService } = await moduleAt(fn + "profile.js");
  const api = fakeOpenAlex(), store = memoryStore(), service = createProfileService({ get: api.get, store });
  const [found] = await service.searchPublic("ip:x", { orcid: "https://orcid.org/0000000218250097" });
  assert.deepEqual(Object.keys(found).sort(), ["h_index", "id", "institution", "name", "works_count"]);
  assert.equal(found.h_index, 3); assert.equal(api.calls[0].pathName, "authors/orcid:0000-0002-1825-0097");
  await service.searchPublic("ip:x", { orcid: "0000-0002-1825-0097" });
  assert.equal(api.calls.length, 1, "the second search comes from the 24-hour cache");
});

test("name search transliterates Cyrillic, falls back from the institution filter and ranks the closest name first", async () => {
  const { createProfileService } = await moduleAt(fn + "profile.js");
  const api = fakeOpenAlex(), service = createProfileService({ get: api.get, store: memoryStore() });
  const found = await service.search("U1", { name: "Ходжаев Бахтиёр", institution: "I10001" });
  assert.equal(api.calls[0].params.search, "Khodjaev Bakhtiyor");
  assert.equal(api.calls[0].params.filter, "affiliations.institution.id:I10001");
  assert.equal(api.calls[1].params.filter, undefined);
  assert.equal(found[0].id, "A11111"); assert.equal(found[0].example_title, "Work W10001");
  await assert.rejects(service.search("U1", { name: "ab" }), error => error.code === "query_too_short");
});

test("works follow the cursor, mark a missing university and keep only the chosen authors' authorships in the cache", async () => {
  const { createProfileService } = await moduleAt(fn + "profile.js");
  const api = fakeOpenAlex(), store = memoryStore(), service = createProfileService({ get: api.get, store });
  const result = await service.works("U1", { author_ids: ["A11111", "bad", "A11111"] }, { openalex: "I10001" });
  assert.equal(JSON.stringify(result.works.map(w => [w.id, w.has_my_org])), JSON.stringify([["W10001", true], ["W10002", false], ["W10003", false]]));
  assert.equal(result.works[0].doi, "10.1/W10001"); assert.equal(result.works[0].issn, "1234-5678");
  assert.equal(result.organization_known, true); assert.equal(result.truncated, false);
  const cached = [...store.cache.values()].find(v => v.payload.works).payload;
  assert.ok(cached.works.every(w => w.authorships.every(a => a.author.id.endsWith("A11111"))));
  const unknown = await service.works("U1", { author_ids: ["A11111"] }, {});
  assert.ok(unknown.works.every(w => w.has_my_org === null));
  await assert.rejects(service.works("U1", { author_ids: ["nope"] }), error => error.code === "no_authors");
});

test("each user gets 20 uncached OpenAlex requests an hour", async () => {
  const { createProfileService, HOURLY_LIMIT } = await moduleAt(fn + "profile.js");
  const api = fakeOpenAlex(), store = memoryStore(), service = createProfileService({ get: api.get, store });
  for (let i = 0; i < HOURLY_LIMIT; i++) await service.searchPublic("ip:y", { name: "Person Number" + String.fromCharCode(97 + i) });
  await assert.rejects(service.searchPublic("ip:y", { name: "Another Person" }), error => error.code === "rate_limited" && error.status === 429);
  await service.searchPublic("ip:z", { name: "Another Person" });
});

test("cabinet summary counts only confirmed works and filters works without the university", async () => {
  const page = await moduleAt("assets/js/pages/science.js");
  const works = [{ id: "W1", cited_by_count: 10, has_my_org: true }, { id: "W2", cited_by_count: 4, has_my_org: false },
    { id: "W3", cited_by_count: 50, has_my_org: false }, { id: "W4", cited_by_count: 1, has_my_org: null }];
  const decisions = new Map([["W1", { status: "confirmed" }], ["W2", { status: "confirmed" }], ["W3", { status: "rejected" }]]);
  assert.equal(JSON.stringify(page.summaryOf(works, decisions)), JSON.stringify({ h: 2, count: 2, citations: 14, noOrg: 1, undecided: 1 }));
  assert.equal(page.filterWorks(works, decisions, "noorg").map(w => w.id).join(), "W2");
  assert.equal(page.filterWorks(works, decisions, "undecided").map(w => w.id).join(), "W4");
  const html = page.workItem({ id: "W9", title: "<b>x</b>", has_my_org: false, affiliations: ["<i>lab</i>"] }, { status: "confirmed" });
  assert.match(html, /&lt;b&gt;x/); assert.match(html, /&lt;i&gt;lab/);
  assert.match(html, /data-decide="rejected">Не моя/); assert.doesNotMatch(html, /data-decide="confirmed"/, "a decided work offers only the undo");
  assert.match(page.workItem({ id: "W6", title: "t" }, null), /data-decide="confirmed">Моя.*data-decide="rejected">Не моя/);
  assert.match(page.candidateCard({ id: "A1", name: "<s>", works_count: 3, h_index: 2 }), /&lt;s&gt;/);
  assert.match(page.workItem({ id: "W8", title: "t", institutions: ["Gorno-Altaisk State University"] }, null), /science-work-aff">Gorno-Altaisk State University/);
  assert.match(page.workItem({ id: "W7", title: "t" }, null), /Вуз не указан в OpenAlex/);
});

test("where the works are affiliated: several universities are normal, rejected works do not count", async () => {
  const page = await moduleAt("assets/js/pages/science.js");
  const works = [{ id: "W1", institutions: ["Gorno-Altaisk State University"] }, { id: "W2", institutions: ["Gorno-Altaisk State University", "Samarkand State University"] },
    { id: "W3", institutions: [] }, { id: "W4", institutions: ["Other"] }];
  const decisions = new Map([["W4", { status: "rejected" }]]);
  assert.equal(JSON.stringify(page.affiliationsOf(works, decisions)), JSON.stringify([["Gorno-Altaisk State University", 2], ["Samarkand State University", 1], ["Вуз не указан в OpenAlex", 1]]));
  assert.equal(page.filterWorks(works, decisions, "all", new Map(), "Samarkand State University").map(w => w.id).join(), "W2");
  assert.equal(page.filterWorks(works, decisions, "all", new Map(), "Вуз не указан в OpenAlex").map(w => w.id).join(), "W3");
  assert.match(page.scopusLine({ status: "ready", data: { h_index: 4, documents_count: 20, citations: 50 } }), /<b>4<\/b> h-index · <b>20<\/b> документов/);
  assert.match(page.scopusLine({ status: "error", error: { code: "scopus_needs_id" } }), /data-open-settings/);
});

test("the works CSV quotes fields and links DOIs", async () => {
  const api = await moduleAt("assets/js/api/science.js");
  const csv = api.worksCsv([{ openalex_work_id: "W1", title: 'A "quoted", title', year: 2025, doi: "10.1/x", cited_by_count: 2, has_my_org: false }]);
  assert.match(csv, /^﻿title,year,source,issn,doi,cited_by_count,university_named,openalex_id\n/);
  assert.match(csv, /"A ""quoted"", title",2025,,,https:\/\/doi.org\/10.1\/x,2,no,W1/);
  assert.equal(api.profileErrorMessage({ code: "rate_limited" }, "en"), "Too many searches in an hour. Try again later.");
});

test("public surfaces carry the OpenAlex note and the profile is private by default", () => {
  for (const file of ["assets/scientist-page.js", "assets/hindex-widget.js", "assets/js/pages/science.js"]) {
    assert.match(fs.readFileSync(path.join(root, file), "utf8"), /H_INDEX_NOTE/, file);
  }
  const widget = fs.readFileSync(path.join(root, "assets/hindex-widget.js"), "utf8");
  assert.doesNotMatch(widget, /example_title|fetchAuthorWorks/);
  const sql = fs.readFileSync(path.join(root, "supabase/migrations/20261218000000_scientist_profile.sql"), "utf8");
  assert.match(sql, /is_public boolean not null default false/);
  assert.doesNotMatch(sql, /raw_affiliation strings|affiliations text/);
});

test("signing in from the research profile or the h-index block returns to the profile", () => {
  const cabinet = fs.readFileSync(path.join(root, "assets/js/pages/cabinet.js"), "utf8");
  assert.match(cabinet, /hash === "#profile\/science" \|\| hash === "#register\/science"/);
  assert.match(cabinet, /pendingGrant === "#profile\/science"/);
  assert.match(fs.readFileSync(path.join(root, "assets/hindex-widget.js"), "utf8"), /#register\/science/);
  // A new tab (an e-mail link) loses sessionStorage: the way to the profile and the ORCID live in localStorage.
  assert.match(cabinet, /localStorage\.setItem\("core-science-after-login"/);
  assert.match(cabinet, /localStorage\.getItem\("core-science-after-login"\)/);
  assert.match(fs.readFileSync(path.join(root, "assets/hindex-widget.js"), "utf8"), /localStorage\.setItem\("core-science-orcid"/);
  const science = fs.readFileSync(path.join(root, "assets/js/pages/science.js"), "utf8");
  assert.match(science, /localStorage\.getItem\("core-science-orcid"\)/);
  assert.match(science, /if \(orcid\) form\.requestSubmit\(\)/, "a known ORCID is searched at once");
  // After login a scientist (university account) lands on «Моя наука»; the menu has three places.
  assert.match(cabinet, /hash === "#home"[^\n]*organization\?\.type === "university" \? "#profile\/science"/);
  assert.match(cabinet, /"Моя наука"[\s\S]*"Мои данные"[\s\S]*>Каталог</);
  // The header names the scientist, not the login e-mail.
  assert.match(cabinet, /label = fullName \|\| user\.org \|\| user\.email/);
});

test("Scopus: documents by ORCID (no name or author search), by Author ID with metrics, keys never in the URL", async () => {
  const { createScopusService, scopusAuthorId } = await moduleAt(fn + "scopus.js");
  assert.equal(scopusAuthorId("AUTHOR_ID:57190000001"), "57190000001");
  assert.equal(scopusAuthorId("12"), null);
  const calls = [];
  const docs = Array.from({ length: 30 }, (_, i) => ({ eid: "2-s2.0-" + i, "prism:doi": i % 2 ? "10.1/D" + i : undefined, "dc:title": "T" + i, "prism:coverDate": "2024-01-01", "citedby-count": String(i) }));
  const get = async (p, params) => {
    calls.push(p + " " + JSON.stringify(params));
    if (p.startsWith("content/author/")) return { "author-retrieval-response": [{ "h-index": "6", coredata: { "document-count": "30", "citation-count": "435" } }] };
    const start = params.start; return { "search-results": { "opensearch:totalResults": "30", entry: docs.slice(start, start + params.count) } };
  };
  const cached = (who, key, load) => load();
  const service = createScopusService({ get, cached });
  const byOrcid = await service.profile("u1", { orcid: "0000-0003-3680-1785" });
  assert.equal(JSON.stringify([byOrcid.by, byOrcid.author_id, byOrcid.h_index, byOrcid.h_index_computed, byOrcid.documents.length, byOrcid.citations]), JSON.stringify(["orcid", null, 15, true, 30, 435]));
  assert.equal(byOrcid.documents[1].doi, "10.1/d1");
  assert.ok(calls.every(c => c.startsWith("content/search/scopus") && /ORCID\(0000-0003-3680-1785\)/.test(c)), "only document search by ORCID");
  calls.length = 0;
  const byId = await service.profile("u1", { orcid: "0000-0003-3680-1785", authorId: "57190000001" });
  assert.equal(JSON.stringify([byId.by, byId.h_index, byId.h_index_computed]), JSON.stringify(["author_id", 6, false]));
  assert.match(calls[1], /AU-ID\(57190000001\)/);
  assert.ok(calls.every(c => !/apikey|insttoken|content\/search\/author/i.test(c)));
  await assert.rejects(service.profile("u1", {}), e => e.code === "scopus_needs_id");
  const capped = createScopusService({ get: async (p, params) => ({ "search-results": { "opensearch:totalResults": "13", entry: docs.slice(params.start, Math.min(params.start + 10, 13)) } }), cached });
  assert.equal((await capped.profile("u3", { orcid: "0000-0003-3680-1785" })).documents.length, 13, "pages of 10 when the key caps count");
  const empty = createScopusService({ get: async () => ({ "search-results": { "opensearch:totalResults": "0", entry: [{ error: "Result set was empty" }] } }), cached });
  await assert.rejects(empty.profile("u2", { orcid: "0000-0003-3680-1785" }), e => e.code === "scopus_not_found");
});

test("Scopus marks works by DOI, stays in the cabinet and off the public page", async () => {
  const api = await moduleAt("assets/js/api/science.js");
  const page = await moduleAt("assets/js/pages/science.js");
  assert.equal(api.scopusAuthorId("https://www.scopus.com/authid/detail.uri?authorId=57190000001&origin=x"), "57190000001");
  const works = [{ id: "W1", doi: "10.1/ABC" }, { id: "W2", doi: null }, { id: "W3", doi: "10.1/zzz" }];
  const m = api.matchScopus(works, { documents: [{ eid: "e1", doi: "10.1/abc", cited_by_count: 9 }, { eid: "e2", doi: null, title: "Only in Scopus" }] });
  assert.equal([...m.matched.keys()].join(), "W1");
  assert.equal(m.onlyInScopus.map(d => d.eid).join(), "e2");
  assert.equal(page.filterWorks(works, new Map(), "scopus", m.matched).map(w => w.id).join(), "W1");
  assert.match(page.workItem(works[0], null, m.matched.get("W1")), /Scopus · 9 цит\./);
  const card = page.scopusCard({ status: "ready", data: { author_id: "57190000001", h_index: 6, documents_count: 30, citations: 435 }, onlyInScopus: m.onlyInScopus }, 12);
  assert.match(card, /Видите только вы/); assert.match(card, /Из ваших работ в Scopus: 12/); assert.match(card, /Only in Scopus/);
  assert.match(page.scopusCard({ status: "error", error: { code: "scopus_not_found" } }), /scopusIdForm/);
  assert.match(page.scopusCard({ status: "ready", data: { author_id: "1", h_index: 3, h_index_computed: true, documents_count: 3, citations: 9 } }), /h-index посчитан по цитированиям/);
  const publicSql = fs.readFileSync(path.join(root, "supabase/migrations/20261218000000_scientist_profile.sql"), "utf8");
  for (const file of ["assets/scientist-page.js", "assets/hindex-widget.js"]) assert.doesNotMatch(fs.readFileSync(path.join(root, file), "utf8"), /scopus/i, file);
  assert.doesNotMatch(publicSql.slice(publicSql.indexOf("core_science.public_profile")), /scopus/i);
  const index = fs.readFileSync(path.join(root, fn + "index.ts"), "utf8");
  assert.match(index, /scopus_metrics[\s\S]*if \(!user\) return json\(request, 401/);
  assert.match(index, /"X-ELS-APIKey": env\("SCOPUS_API_KEY"\)/);
});

test("interests: OpenAlex topics until edited, then the scientist's own list", async () => {
  const m = await moduleAt("assets/js/ui/science-interests.js", {});
  const authors = [
    { topics: [{ display_name: "Russian Literature and Bakhtin Studies", count: 11 }, { display_name: "Travel Writing and Literature", count: 10 }] },
    { topics: [{ display_name: "Travel Writing and Literature", count: 3 }, { display_name: "Cultural Studies", count: 2 }] },
  ];
  assert.deepEqual([...m.topicsToInterests(authors, 2)], ["Travel Writing and Literature", "Russian Literature and Bakhtin Studies"], "counts add up across records");
  assert.deepEqual([...m.effectiveInterests(null, ["a"])], ["a"], "not edited: automatic topics");
  assert.deepEqual([...m.effectiveInterests([], ["a"])], [], "an emptied list stays empty");
  assert.deepEqual([...m.addInterest(["Бабочки"], "  бабочки ")], ["Бабочки"], "no case-insensitive duplicates");
  assert.deepEqual([...m.addInterest([], "  Бабочки   Финляндии ")], ["Бабочки Финляндии"]);
  let asked = "";
  await m.fetchAuthorTopics(["A123456", "bad"], async url => { asked = url; return { ok: true, json: async () => ({ results: authors }) }; });
  assert.match(asked, /filter=openalex:A123456&select=id,topics/);
});

test("For you: each interest finds its own datasets, weak matches are dropped", async () => {
  const m = await moduleAt("assets/js/ui/science-interests.js", {});
  const ranked = m.rankByInterests([
    { interest: "soil", scores: new Map([["d1", 0.7], ["d2", 0.55], ["d3", 0.5]]) },
    { interest: "water", scores: new Map([["d2", 0.6], ["d4", 0.53]]) },
    { interest: "offline", scores: null },
  ]);
  assert.equal(JSON.stringify(ranked.map(r => [r.id, r.interest])), JSON.stringify([["d1", "soil"], ["d2", "water"], ["d4", "water"]]));
  const html = m.interestsCard({ saved: ["Почва"], auto: ["Soil"], recs: [{ id: "x", interest: "Почва", row: { id: "x", title: { en: "Soil <b>", ru: "Почвы" } } }] });
  assert.match(html, /Почвы<\/a> <span class="small muted">по теме «Почва»/);
  assert.match(html, /Вернуть темы из OpenAlex/);
  assert.doesNotMatch(m.interestsCard({ saved: null, auto: ["<i>"], recs: [] }), /<i>/, "labels are escaped");
});
