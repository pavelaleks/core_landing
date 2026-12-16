// openalex-profile: finds a scientist in OpenAlex (CC0) by ORCID or name and returns their works.
// Actions: search_author (anyone; anonymous visitors get only works count and h-index), author_works (signed in).
// Secrets: OPENALEX_API_KEY (Authorization header); SCOPUS_API_KEY and optional SCOPUS_INSTTOKEN for scopus_metrics
// (signed-in scientist, own data only; see scopus.js). Never in a URL or log.
// Deploy with --no-verify-jwt: anonymous visitors call it with the publishable key; the user is checked here.
import { createClient } from "npm:@supabase/supabase-js@2";
import { createProfileService } from "./profile.js";
import { createScopusService, scopusError } from "./scopus.js";

const env = (name: string, fallback = "") => Deno.env.get(name) || fallback;
const origins = env("ALLOWED_ORIGINS", "https://coredata.uz,https://www.coredata.uz,http://localhost:8765").split(",").map(s => s.trim()).filter(Boolean);
const BASE = "https://api.openalex.org/";

function cors(request: Request) {
  const origin = request.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": origins.includes(origin) || origins.includes("*") ? origin || "*" : origins[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (request: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(request), "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function openAlex(path: string, params: Record<string, unknown> = {}) {
  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "core-profile/0.1 (+https://coredata.uz)" };
  if (env("OPENALEX_API_KEY")) headers.Authorization = "Bearer " + env("OPENALEX_API_KEY");
  // OpenAlex sometimes answers 5xx or times out once; one retry after a short pause.
  let response: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try { response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) }); }
    catch { response = null; }
    if (response && response.status < 500) break;
    if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 800));
  }
  if (!response) throw Object.assign(new Error("openalex_unavailable"), { code: "openalex_unavailable", status: 502 });
  if (response.status === 404) return null;
  if (!response.ok) throw Object.assign(new Error("openalex_unavailable"), { code: "openalex_unavailable", status: 502 });
  return response.json();
}

// Scopus (Elsevier): only for the signed-in scientist about themselves. Keys only in headers.
async function scopus(path: string, params: Record<string, unknown> = {}) {
  if (!env("SCOPUS_API_KEY")) throw Object.assign(new Error("scopus_not_configured"), { code: "scopus_not_configured", status: 503 });
  const url = new URL(path, "https://api.elsevier.com/");
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  const headers: Record<string, string> = { Accept: "application/json", "X-ELS-APIKey": env("SCOPUS_API_KEY") };
  if (env("SCOPUS_INSTTOKEN")) headers["X-ELS-Insttoken"] = env("SCOPUS_INSTTOKEN");
  let response: Response | null = null;
  try { response = await fetch(url, { headers, signal: AbortSignal.timeout(20000) }); } catch { response = null; }
  if (!response) throw scopusError(0);
  if (response.status === 404) return null;
  if (!response.ok) {
    // Path and Elsevier's own status text only; the key is in a header and never logged.
    const detail = await response.text().then(t => t.slice(0, 300)).catch(() => "");
    console.log("scopus", path, response.status, response.headers.get("X-ELS-Status") || "", detail);
    throw Object.assign(scopusError(response.status), { detail: (path.split("/").slice(0, 3).join("/") + " " + response.status + " " + (response.headers.get("X-ELS-Status") || "") + " " + detail).slice(0, 300) });
  }
  return response.json();
}

async function sha256(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors(request) });
  if (request.method !== "POST") return json(request, 405, { error: "method_not_allowed" });
  let input: { action?: string; orcid?: string; name?: string; author_ids?: string[] } = {};
  try { input = await request.json(); } catch { return json(request, 400, { error: "invalid_json" }); }

  const service = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const jwt = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const user = jwt.split(".").length === 3 ? (await service.auth.getUser(jwt)).data?.user : null;
  // Visitors are limited per day-salted address hash; the address itself is not stored.
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  const actor = user ? user.id : "ip:" + (await sha256(ip + ":" + new Date().toISOString().slice(0, 10))).slice(0, 32);

  const store = {
    async readCache(key: string) {
      const { data } = await service.from("openalex_cache").select("payload,fetched_at").eq("key", key).maybeSingle();
      return data;
    },
    async writeCache(key: string, payload: unknown) {
      await service.from("openalex_cache").upsert({ key, payload, fetched_at: new Date().toISOString() });
    },
    async countRequests(who: string, since: string) {
      const { count } = await service.from("openalex_requests").select("id", { count: "exact", head: true }).eq("actor", who).gte("created_at", since);
      return count || 0;
    },
    async recordRequest(who: string) {
      await service.from("openalex_requests").insert({ actor: who });
      await service.from("openalex_requests").delete().lt("created_at", new Date(Date.now() - 86400e3).toISOString());
    },
  };
  const profile = createProfileService({ get: openAlex, store });

  // The user's organization, for the institution filter and the "university not named" mark.
  let org: { openalex?: string; ror?: string } = {};
  if (user) {
    const { data } = await service.from("profiles").select("organization:organizations(external_ids)").eq("user_id", user.id).maybeSingle();
    const ids = (data?.organization as { external_ids?: Record<string, string> } | null)?.external_ids || {};
    org = { openalex: ids.openalex || undefined, ror: ids.ror || undefined };
  }

  try {
    if (input.action === "search_author") {
      const query = { orcid: input.orcid, name: input.name, institution: org.openalex };
      return json(request, 200, { candidates: user ? await profile.search(actor, query) : await profile.searchPublic(actor, query), signed_in: Boolean(user) });
    }
    if (input.action === "author_works") {
      if (!user) return json(request, 401, { error: "sign_in_required" });
      return json(request, 200, await profile.works(actor, input, org));
    }
    if (input.action === "scopus_metrics") {
      if (!user) return json(request, 401, { error: "sign_in_required" });
      // Only the scientist's own identifiers, read here, never ones sent by the page.
      const { data: own } = await service.from("scientist_profiles").select("orcid,scopus_author_id").eq("user_id", user.id).maybeSingle();
      const { data: account } = await service.from("profiles").select("orcid").eq("user_id", user.id).maybeSingle();
      const scopusService = createScopusService({ get: scopus, cached: (who: string, key: string, load: () => Promise<unknown>) => profile.fetchFresh(who, key, load) });
      return json(request, 200, await scopusService.profile(actor, { orcid: own?.orcid || account?.orcid || null, authorId: own?.scopus_author_id || null }));
    }
    return json(request, 400, { error: "unknown_action" });
  } catch (error) {
    const e = error as { code?: string; status?: number; detail?: string };
    console.log("openalex-profile", input.action, e.code || "error");
    // Elsevier's refusal text (no key in it) goes back only for the signed-in scientist's own Scopus call.
    return json(request, e.status || 500, { error: e.code || "profile_unavailable", ...(user && e.detail ? { detail: e.detail } : {}) });
  }
});
