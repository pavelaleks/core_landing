// Scopus (Elsevier) for the signed-in scientist only: their Scopus h-index and which of their works are in Scopus.
// Team decision of 16.12.2026 (changes ТЗ part 2, item 1). To stay within the Elsevier API terms as far as we can:
// shown only to the scientist about themselves, never to visitors, never on the public profile, not stored beyond a 24-hour cache.
import { hIndex } from "./h-index.js";
// Secrets: SCOPUS_API_KEY (X-ELS-APIKey), optional SCOPUS_INSTTOKEN (X-ELS-Insttoken). Never in a URL or log.

export const SCOPUS_PAGE = 25;
export const SCOPUS_MAX_DOCS = 500;

export const scopusAuthorId = value => {
  const id = String(value || "").replace(/^AUTHOR_ID:/i, "").replace(/\D/g, "");
  return /^\d{6,14}$/.test(id) ? id : null;
};
export const normalizeDoi = value => {
  const doi = String(value || "").trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "").replace(/^doi:/, "");
  return doi.startsWith("10.") ? doi : null;
};

export function scopusError(status) {
  if (status === 401 || status === 403) return Object.assign(new Error("scopus_unauthorized"), { code: "scopus_unauthorized", status: 502 });
  if (status === 429) return Object.assign(new Error("scopus_quota"), { code: "scopus_quota", status: 429 });
  return Object.assign(new Error("scopus_unavailable"), { code: "scopus_unavailable", status: 502 });
}

/* Documents of one Scopus author: DOI, title, year, source, Scopus citations. */
export function scopusDocument(entry) {
  return {
    eid: entry.eid || null,
    doi: normalizeDoi(entry["prism:doi"]),
    title: entry["dc:title"] || "",
    year: Number(String(entry["prism:coverDate"] || "").slice(0, 4)) || null,
    source_title: entry["prism:publicationName"] || null,
    cited_by_count: Number(entry["citedby-count"] || 0),
  };
}

export function createScopusService({ get, cached }) {
  async function findAuthor({ orcid, authorId }) {
    const direct = scopusAuthorId(authorId);
    if (direct) return direct;
    if (!orcid) throw Object.assign(new Error("scopus_needs_id"), { code: "scopus_needs_id", status: 400 });
    let found;
    // Author search needs an entitlement many keys lack; then the scientist enters their Scopus Author ID.
    try { found = await get("content/search/author", { query: "ORCID(" + orcid + ")", field: "dc:identifier" }); }
    catch (error) { if (error.code === "scopus_unauthorized") throw Object.assign(new Error("scopus_needs_id"), { code: "scopus_needs_id", status: 400 }); throw error; }
    const entry = found?.["search-results"]?.entry?.find(e => e["dc:identifier"]);
    const id = scopusAuthorId(entry?.["dc:identifier"]);
    if (!id) throw Object.assign(new Error("scopus_not_found"), { code: "scopus_not_found", status: 404 });
    return id;
  }

  return {
    async profile(actor, { orcid, authorId }) {
      const id = await cached(actor, "scopus-author:" + (scopusAuthorId(authorId) || orcid || ""), () => findAuthor({ orcid, authorId }));
      return cached(actor, "scopus:" + id, async () => {
        // Author metrics need an entitlement; without it h-index is counted from the Scopus citations of the documents.
        let metrics = null;
        try { metrics = await get("content/author/author_id/" + id, { view: "METRICS" }); }
        catch (error) { if (error.code !== "scopus_unauthorized") throw error; }
        const record = metrics?.["author-retrieval-response"]?.[0] || {};
        const core = record.coredata || {};
        const documents = [];
        let total = Infinity;
        for (let start = 0; start < Math.min(total, SCOPUS_MAX_DOCS); start += SCOPUS_PAGE) {
          const page = await get("content/search/scopus", { query: "AU-ID(" + id + ")", field: "eid,prism:doi,dc:title,prism:coverDate,prism:publicationName,citedby-count", count: SCOPUS_PAGE, start });
          const results = page?.["search-results"] || {};
          total = Number(results["opensearch:totalResults"] || 0);
          const entries = (results.entry || []).filter(e => e.eid);
          documents.push(...entries.map(scopusDocument));
          if (entries.length < SCOPUS_PAGE) break;
        }
        return {
          author_id: id,
          h_index: record["h-index"] != null ? Number(record["h-index"]) : hIndex(documents.map(d => d.cited_by_count)),
          h_index_computed: record["h-index"] == null,
          documents_count: Number(core["document-count"] ?? documents.length),
          citations: Number(core["citation-count"] ?? documents.reduce((s, d) => s + d.cited_by_count, 0)),
          documents, truncated: total > documents.length,
        };
      });
    },
  };
}
