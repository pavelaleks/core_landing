// CORE — вектор поискового запроса (BGE-M3 в Cloudflare Workers AI).
//
// GET /?q=текст запроса  →  {"model":"bge-m3","dim":1024,"vector":[...]}
//
// Ключей нет: модель вызывается через привязку Workers AI с именем AI
// (Settings → Bindings → Add → Workers AI → Variable name: AI).
// Векторы самих наборов считаются отдельно, раз в сутки, той же моделью.

const MODEL = "@cf/baai/bge-m3";
const MAX_CHARS = 300;
const ALLOWED_ORIGINS = [
  "https://coredata.uz",
  "https://www.coredata.uz",
  "http://localhost:8765",
];

function cors(origin) {
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin",
  };
}

function json(body, status, origin, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors(origin), ...extra },
  });
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
    if (request.method !== "GET") return json({ error: "use GET" }, 405, origin);

    const url = new URL(request.url);
    const q = (url.searchParams.get("q") || "").trim().replace(/\s+/g, " ").slice(0, MAX_CHARS);
    if (!q) return json({ ok: true, model: "bge-m3", hint: "add ?q=..." }, 200, origin);

    // Одинаковые запросы отдаём из кэша Cloudflare, не тратя лимит.
    const cacheKey = new Request("https://cache.core/embed?q=" + encodeURIComponent(q.toLowerCase()));
    const cache = caches.default;
    const hit = await cache.match(cacheKey);
    if (hit) {
      const body = await hit.text();
      return new Response(body, { headers: { "Content-Type": "application/json; charset=utf-8", ...cors(origin), "X-Cache": "hit" } });
    }

    let out;
    try {
      out = await env.AI.run(MODEL, { text: [q] });
    } catch (e) {
      return json({ error: "model unavailable" }, 503, origin);
    }
    const vector = (out && out.data && out.data[0]) || (out && out.response && out.response[0]);
    if (!Array.isArray(vector)) return json({ error: "unexpected model output" }, 502, origin);

    const body = JSON.stringify({ model: "bge-m3", dim: vector.length, vector });
    ctx.waitUntil(cache.put(cacheKey, new Response(body, {
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=604800" },
    })));
    return new Response(body, { headers: { "Content-Type": "application/json; charset=utf-8", ...cors(origin), "X-Cache": "miss" } });
  },
};
