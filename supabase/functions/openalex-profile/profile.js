// openalex-profile logic without Deno or network: the caller passes `get` (OpenAlex GET) and `store` (cache + limits).
// Data come only from OpenAlex (CC0) and ORCID ids. No Scopus, SciVal or Web of Science.
import { nameKey, searchLatin } from "./uz-normalize.js";

export const CACHE_HOURS = 24;
export const HOURLY_LIMIT = 20;
export const MAX_AUTHORS = 5;
export const MAX_WORK_PAGES = 10; // 200 works per page → at most 2000 works per profile
const AUTHOR_FIELDS = "id,display_name,orcid,works_count,cited_by_count,summary_stats,last_known_institutions";
const WORK_FIELDS = "id,doi,title,publication_year,primary_location,cited_by_count,authorships";

export const shortId = id => (id ? String(id).replace(/^https?:\/\/(?:openalex\.org|orcid\.org)\//, "") : null);
export const normalizeOrcid = value => {
  const digits = String(value || "").toUpperCase().replace(/^HTTPS?:\/\/ORCID\.ORG\//, "").replace(/[^0-9X]/g, "");
  return /^\d{15}[\dX]$/.test(digits) ? digits.replace(/(.{4})(?=.)/g, "$1-") : null;
};
export const authorId = value => /^A\d{4,12}$/.test(String(value || "")) ? String(value) : null;
export const institutionId = value => { const id = shortId(value); return /^I\d{4,12}$/.test(id || "") ? id : null; };

function institutionOf(author) {
  const inst = (author.last_known_institutions || [])[0];
  return inst ? { id: shortId(inst.id), name: inst.display_name || "", country: inst.country_code || null } : null;
}

/* What an anonymous visitor sees: who, how many works, the OpenAlex h-index. Nothing else. */
export function publicCandidate(author) {
  const inst = institutionOf(author);
  return { id: shortId(author.id), name: author.display_name || "", institution: inst?.name || "",
    works_count: author.works_count || 0, h_index: author.summary_stats?.h_index ?? null };
}

export function candidate(author, exampleTitle = "") {
  return { ...publicCandidate(author), orcid: shortId(author.orcid), cited_by_count: author.cited_by_count || 0,
    institution_id: institutionOf(author)?.id || null, example_title: exampleTitle };
}

/* Names typed in Cyrillic or another spelling rank the closest candidates first. */
export function rankCandidates(authors, query) {
  const key = nameKey(query);
  const score = author => {
    const name = nameKey(author.display_name || "");
    if (name === key) return 3;
    const words = new Set(name.split(" "));
    return key.split(" ").filter(w => words.has(w)).length / Math.max(1, key.split(" ").length);
  };
  return [...authors].map((a, i) => ({ a, i, s: score(a) }))
    .sort((x, y) => y.s - x.s || (y.a.works_count || 0) - (x.a.works_count || 0) || x.i - y.i).map(x => x.a);
}

/* One work, from the point of view of the chosen author records. Raw affiliation strings stay out of storage. */
export function workRow(work, authorIds, org = {}) {
  const ids = new Set(authorIds);
  const mine = (work.authorships || []).filter(a => ids.has(shortId(a.author?.id)));
  const institutions = mine.flatMap(a => a.institutions || []);
  const known = Boolean(org.openalex || org.ror);
  const hasOrg = !known ? null : institutions.some(i => (org.openalex && shortId(i.id) === org.openalex)
    || (org.ror && String(i.ror || "").replace(/^https?:\/\/ror\.org\//, "") === org.ror));
  const source = work.primary_location?.source || {};
  return {
    id: shortId(work.id), doi: work.doi ? String(work.doi).replace(/^https?:\/\/doi\.org\//i, "") : null,
    title: work.title || "", year: work.publication_year || null,
    source_title: source.display_name || null, issn: source.issn_l || (source.issn || [])[0] || null,
    cited_by_count: work.cited_by_count || 0, has_my_org: hasOrg,
    position: mine[0]?.author_position || null,
    affiliations: [...new Set(mine.flatMap(a => a.raw_affiliation_strings || []))].slice(0, 3),
    institutions: [...new Map(institutions.map(i => [shortId(i.id), i.display_name || ""])).values()].filter(Boolean),
  };
}

export function createProfileService({ get, store, now = () => Date.now() }) {
  async function cached(key) {
    const hit = await store.readCache(key);
    if (hit && now() - new Date(hit.fetched_at).getTime() < CACHE_HOURS * 3600e3) return hit.payload;
    return null;
  }
  async function fetchFresh(actor, key, load) {
    const hit = await cached(key);
    if (hit) return hit;
    if (await store.countRequests(actor, new Date(now() - 3600e3).toISOString()) >= HOURLY_LIMIT) {
      throw Object.assign(new Error("rate_limited"), { code: "rate_limited", status: 429 });
    }
    await store.recordRequest(actor);
    const payload = await load();
    await store.writeCache(key, payload);
    return payload;
  }

  async function searchAuthors(actor, { orcid, name, institution }) {
    const id = normalizeOrcid(orcid);
    if (id) {
      return fetchFresh(actor, "orcid:" + id, async () => {
        const author = await get("authors/orcid:" + id, { select: AUTHOR_FIELDS });
        return author ? [author] : [];
      });
    }
    const query = searchLatin(name || "").slice(0, 120);
    if (query.replace(/[^\p{L}]/gu, "").length < 3) throw Object.assign(new Error("query_too_short"), { code: "query_too_short", status: 400 });
    const inst = institutionId(institution);
    return fetchFresh(actor, "name:" + nameKey(query) + (inst ? "@" + inst : ""), async () => {
      const params = { search: query, per_page: 10, select: AUTHOR_FIELDS };
      let found = inst ? (await get("authors", { ...params, filter: "affiliations.institution.id:" + inst }))?.results || [] : [];
      if (!found.length) found = (await get("authors", params))?.results || [];
      return rankCandidates(found, query);
    });
  }

  return {
    /* Shared cache and hourly limit, also for the Scopus calls. */
    fetchFresh,
    /* Anonymous visitors: only the count of works and h-index. */
    async searchPublic(actor, input) {
      return (await searchAuthors(actor, input)).slice(0, 5).map(publicCandidate);
    },
    /* Signed-in scientists: candidates with one example title each (one extra list request). */
    async search(actor, input) {
      const authors = (await searchAuthors(actor, input)).slice(0, 10);
      const ids = authors.map(a => shortId(a.id)).filter(Boolean);
      const examples = !ids.length ? {} : await fetchFresh(actor, "examples:" + ids.join("|"), async () => {
        const works = (await get("works", { filter: "author.id:" + ids.join("|"), sort: "cited_by_count:desc", per_page: 50, select: "id,title,authorships" }))?.results || [];
        const out = {};
        for (const work of works) for (const a of work.authorships || []) {
          const aid = shortId(a.author?.id);
          if (ids.includes(aid) && !out[aid]) out[aid] = work.title || "";
        }
        return out;
      });
      return authors.map(a => candidate(a, examples[shortId(a.id)] || ""));
    },
    /* Works of the chosen author records with the "university not named" mark for the user's organization. */
    async works(actor, input, org = {}) {
      const ids = [...new Set((input.author_ids || []).map(authorId).filter(Boolean))].sort().slice(0, MAX_AUTHORS);
      if (!ids.length) throw Object.assign(new Error("no_authors"), { code: "no_authors", status: 400 });
      const raw = await fetchFresh(actor, "works:" + ids.join("|"), async () => {
        const results = [];
        let cursor = "*", pages = 0;
        while (cursor && pages < MAX_WORK_PAGES) {
          const page = await get("works", { filter: "author.id:" + ids.join("|"), per_page: 200, cursor, select: WORK_FIELDS });
          // Keep only what the profile needs: the chosen authors' authorships, not every co-author.
          for (const w of page?.results || []) results.push({ id: w.id, doi: w.doi, title: w.title, publication_year: w.publication_year,
            cited_by_count: w.cited_by_count, primary_location: { source: w.primary_location?.source ? {
              display_name: w.primary_location.source.display_name, issn_l: w.primary_location.source.issn_l, issn: w.primary_location.source.issn } : null },
            authorships: (w.authorships || []).filter(a => ids.includes(shortId(a.author?.id))) });
          cursor = page?.meta?.next_cursor || null; pages++;
        }
        const authors = (await get("authors", { filter: "openalex:" + ids.join("|"), select: AUTHOR_FIELDS, per_page: MAX_AUTHORS }))?.results || [];
        return { works: results, authors, truncated: Boolean(cursor) };
      });
      return {
        authors: (raw.authors || []).map(a => candidate(a)),
        works: (raw.works || []).map(w => workRow(w, ids, org)),
        truncated: raw.truncated,
        organization_known: Boolean(org.openalex || org.ror),
      };
    },
  };
}
