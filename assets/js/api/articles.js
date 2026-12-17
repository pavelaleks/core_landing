import { expandQuery } from "../lib/search-terms.js";

/* Articles by Central Asian scientists, searched live in OpenAlex (CC0, no key, nothing stored on our side).
   "By CA scientists": at least one author from a university of UZ, KZ, KG, TJ or TM; the topic can be anything.
   The words must be in the title or abstract; Russian and Uzbek words are searched together with their English
   equivalents (search-terms.js), so a made-up word honestly finds nothing. */
export const OPENALEX_WORKS = "https://api.openalex.org/works";
export const CA_COUNTRIES = "UZ|KZ|KG|TJ|TM";
export const ARTICLES_PAGE = 20;
const FIELDS = "id,doi,display_name,publication_year,publication_date,primary_location,authorships,cited_by_count,open_access";

// Only letters, digits and inner hyphens reach OpenAlex: a comma or a colon would break the filter syntax.
const clean = word => String(word || "").replace(/[^\p{L}\p{N}-]+/gu, " ").replace(/(^|\s)-+|-+(\s|$)/g, " ").trim();

/* "засоление почв" → (засоление OR zasolenie) AND (почв OR pochv OR soil). */
export function articleQuery(q) {
  const groups = expandQuery(String(q || "")).groups
    .map(group => [...new Set(group.alts.map(clean).filter(alt => alt.length > 1))])
    .filter(alts => alts.length);
  return groups.map(alts => alts.length > 1 ? "(" + alts.join(" OR ") + ")" : alts[0]).join(" AND ");
}

export function articlesUrl({ q = "", sort = "rel", since = "", page = 1, perPage = ARTICLES_PAGE } = {}) {
  const query = articleQuery(q), filters = ["authorships.institutions.country_code:" + CA_COUNTRIES];
  if (query) filters.unshift("title_and_abstract.search:" + query);
  if (/^\d{4}$/.test(String(since))) filters.push("publication_year:>" + (Number(since) - 1));
  const params = new URLSearchParams({ filter: filters.join(","), per_page: String(perPage), page: String(page), select: perPage > 1 ? FIELDS : "id" });
  // "Newest" stays among relevant works: every result already has the words in its title or abstract.
  params.set("sort", query && sort !== "new" ? "relevance_score:desc" : "publication_date:desc");
  return OPENALEX_WORKS + "?" + params;
}

export async function searchArticles(options = {}, fetchImpl = fetch) {
  const response = await fetchImpl(articlesUrl(options), { headers: { Accept: "application/json" } });
  if (!response.ok) throw Object.assign(new Error("openalex_unavailable"), { status: response.status });
  const body = await response.json();
  return { count: Number(body.meta?.count || 0), results: (body.results || []).map(articleRow) };
}

export const countArticles = (options, fetchImpl) => searchArticles({ ...options, page: 1, perPage: 1 }, fetchImpl).then(r => r.count);

/* What a result card needs; Central Asian authors and their universities first. */
export function articleRow(w) {
  const caCountries = CA_COUNTRIES.split("|");
  const authors = (w.authorships || []).map(a => ({
    name: a.author?.display_name || "",
    ca: (a.institutions || []).some(i => caCountries.includes(i.country_code)),
    institution: (a.institutions || []).find(i => caCountries.includes(i.country_code))?.display_name || "",
  })).filter(a => a.name);
  const location = w.primary_location || {};
  return {
    id: String(w.id || "").split("/").pop(),
    doi: w.doi ? String(w.doi).replace(/^https?:\/\/doi\.org\//, "") : null,
    title: w.display_name || "",
    year: w.publication_year || null,
    source: location.source?.display_name || "",
    cited: Number(w.cited_by_count || 0),
    oaUrl: w.open_access?.is_oa ? w.open_access.oa_url || location.landing_page_url || null : null,
    authors,
    institution: authors.find(a => a.institution)?.institution || "",
  };
}
