import { expandQuery } from "../lib/search-terms.js";

/* Articles by Central Asian scientists, searched live in OpenAlex (CC0, no key, nothing stored on our side).
   "By CA scientists": at least one author from a university of UZ, KZ, KG, TJ or TM; the topic can be anything.
   The words must be in the title or abstract; Russian and Uzbek words are searched together with their English
   equivalents (search-terms.js), so a made-up word honestly finds nothing.
   scope "about": works by anyone in the world whose title or abstract names the region (REGION_TERMS),
   in English, Russian, Uzbek, German, French and Chinese. */
export const OPENALEX_WORKS = "https://api.openalex.org/works";
export const CA_COUNTRIES = "UZ|KZ|KG|TJ|TM";
export const ARTICLES_PAGE = 20;
/* Checked in OpenAlex on 17.12.2026: quoted phrases work; Russian has no stemming, so the common case forms are listed. */
export const REGION_TERMS = [
  "Uzbekistan", "Kazakhstan", "Kyrgyzstan", "Kyrgyz", "Tajikistan", "Turkmenistan", '"Central Asia"', '"Central Asian"', "Karakalpakstan", "Fergana",
  "Узбекистан", "Узбекистана", "Узбекистане", "Казахстан", "Казахстана", "Казахстане", "Кыргызстан", "Кыргызстана", "Кыргызстане", "Киргизии",
  "Таджикистан", "Таджикистана", "Таджикистане", "Туркменистан", "Туркменистана", "Туркменистане", '"Центральной Азии"', '"Средней Азии"',
  "Oʻzbekiston", "O'zbekiston", "Ozbekiston", "Qozogʻiston", "Qozog'iston", "Qirgʻiziston", "Qirg'iziston", "Tojikiston", "Turkmaniston", '"Markaziy Osiyo"',
  "Usbekistan", "Kasachstan", "Kirgisistan", "Tadschikistan", "Zentralasien", "Ouzbékistan", '"Asie centrale"',
  "乌兹别克斯坦", "哈萨克斯坦", "吉尔吉斯斯坦", "塔吉克斯坦", "土库曼斯坦",
];
const REGION = "(" + REGION_TERMS.join(" OR ") + ")";
const FIELDS = "id,doi,display_name,publication_year,publication_date,primary_location,authorships,cited_by_count,open_access";

// Only letters, digits and inner hyphens reach OpenAlex: a comma or a colon would break the filter syntax.
const clean = word => String(word || "").replace(/[^\p{L}\p{N}-]+/gu, " ").replace(/(^|\s)-+|-+(\s|$)/g, " ").trim();

/* "засоление почв" → засоление AND (почв OR soil); "самарканд" → (самарканд OR samarkand).
   A Latin spelling of a Cyrillic word is kept only for a long word with no dictionary translation (a place name):
   short ones are real words in other languages of world science — жопа → "jopa" is Finnish for "even". */
const LATIN_MIN = 6;
const keepAlt = (group, alt) => alt === group.word || group.en.includes(alt) || !/[а-яёўқғҳ]/i.test(group.word) || !group.en.length && alt.length >= LATIN_MIN;
export function articleQuery(q) {
  const groups = expandQuery(String(q || "")).groups
    .map(group => [...new Set(group.alts.filter(alt => keepAlt(group, alt)).map(clean).filter(alt => alt.length > 1))])
    .filter(alts => alts.length);
  return groups.map(alts => alts.length > 1 ? "(" + alts.join(" OR ") + ")" : alts[0]).join(" AND ");
}

export function articlesUrl({ q = "", scope = "ca", sort = "rel", since = "", page = 1, perPage = ARTICLES_PAGE } = {}) {
  const query = articleQuery(q), filters = [];
  if (scope === "about") filters.push("title_and_abstract.search:" + (query ? "(" + query + ") AND " : "") + REGION);
  else {
    if (query) filters.push("title_and_abstract.search:" + query);
    filters.push("authorships.institutions.country_code:" + CA_COUNTRIES);
  }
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

/* What a result card needs; the institution shown is a Central Asian one when there is one, else the first author's. */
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
    institution: authors.find(a => a.institution)?.institution || firstInstitution(w),
  };
}

const firstInstitution = w => (w.authorships || []).flatMap(a => a.institutions || []).find(i => i.display_name)?.display_name || "";
