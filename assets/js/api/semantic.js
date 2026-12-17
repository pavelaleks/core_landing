/* Search by meaning. Dataset vectors (BGE-M3, int8) are static files built daily by
   tools/embed_catalog.py; a query vector comes from the Cloudflare Worker in workers/query-embed.
   Everything here is optional: any failure returns null and the catalog keeps its word search. */
const DIM = 1024;
const QUERY_TIMEOUT = 4000;
let indexPromise = null;
const queryCache = new Map();

function endpoint() {
  const url = window.CORE_CONFIG && window.CORE_CONFIG.searchEmbedUrl;
  return typeof url === "string" && /^https:\/\//.test(url) ? url : "";
}

export function semanticAvailable() {
  return Boolean(endpoint());
}

function loadIndex(base) {
  if (!indexPromise) {
    indexPromise = (async () => {
      const [meta, raw] = await Promise.all([
        fetch(new URL("api/v0/embeddings/bge-m3.json", base)).then(r => { if (!r.ok) throw new Error("meta"); return r.json(); }),
        fetch(new URL("api/v0/embeddings/bge-m3.bin", base)).then(r => { if (!r.ok) throw new Error("bin"); return r.arrayBuffer(); }),
      ]);
      const values = new Int8Array(raw);
      if (meta.dim !== DIM || values.length !== meta.ids.length * DIM) throw new Error("embeddings size");
      return { ids: meta.ids, scales: meta.scales, values };
    })().catch(error => { indexPromise = null; throw error; });
  }
  return indexPromise;
}

async function queryVector(text) {
  const key = text.toLowerCase();
  if (queryCache.has(key)) return queryCache.get(key);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUERY_TIMEOUT);
  try {
    const response = await fetch(endpoint() + "?q=" + encodeURIComponent(text), { signal: controller.signal });
    if (!response.ok) throw new Error("query vector " + response.status);
    const body = await response.json();
    if (!Array.isArray(body.vector) || body.vector.length !== DIM) throw new Error("query vector shape");
    const vector = Float32Array.from(body.vector);
    let norm = 0;
    for (let i = 0; i < DIM; i++) norm += vector[i] * vector[i];
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < DIM; i++) vector[i] /= norm;
    if (queryCache.size > 100) queryCache.clear();
    queryCache.set(key, vector);
    return vector;
  } finally {
    clearTimeout(timer);
  }
}

/* Cosine similarity of the query with every dataset that has a vector: Map(id -> score). */
export async function semanticScores(text, base) {
  if (!semanticAvailable() || !text || text.trim().length < 2) return null;
  try {
    const [index, query] = await Promise.all([loadIndex(base), queryVector(text.trim().slice(0, 300))]);
    const scores = new Map();
    const { ids, scales, values } = index;
    for (let row = 0, offset = 0; row < ids.length; row++, offset += DIM) {
      let dot = 0;
      for (let i = 0; i < DIM; i++) dot += values[offset + i] * query[i];
      scores.set(ids[row], dot * scales[row]);
    }
    return scores;
  } catch {
    return null;
  }
}

/* Which datasets count as found by meaning: close enough in absolute terms and
   not far behind the best match, at most `limit` of them. The floor 0.5: made-up or
   unrelated words reach 0.43–0.47 on the nearest dataset (17.12 check), real topics 0.5–0.6. */
export const SEMANTIC_FLOOR = 0.5;
export function semanticCutoff(scores, limit = 60) {
  const sorted = [...scores.values()].sort((a, b) => b - a);
  if (!sorted.length) return Infinity;
  const floor = Math.max(SEMANTIC_FLOOR, sorted[0] - 0.15);
  return Math.max(floor, sorted[Math.min(limit, sorted.length) - 1]);
}
