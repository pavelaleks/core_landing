// zenodo-doi: publishes a CORE product on Zenodo with the CORE account and returns the DOI.
// Required secret: ZENODO_TOKEN (scopes deposit:write, deposit:actions).
// Optional overrides: ZENODO_URL (default https://zenodo.org), ZENODO_COMMUNITY (default coredata),
// CORE_SITE (default https://coredata.uz), ALLOWED_ORIGINS (comma-separated).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
import { createClient } from "npm:@supabase/supabase-js@2";
import { processDeposit, selfTest, zenodoClient, CORE_SITE } from "./zenodo.js";

const env = (name: string, fallback = "") => Deno.env.get(name) || fallback;
const origins = env("ALLOWED_ORIGINS", "https://coredata.uz,https://www.coredata.uz,http://localhost:8765").split(",").map(s => s.trim()).filter(Boolean);

function cors(request: Request) {
  const origin = request.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": origins.includes(origin) || origins.includes("*") ? origin || "*" : origins[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(request: Request, status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(request), "Content-Type": "application/json" } });
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors(request) });
  if (request.method !== "POST") return json(request, 405, { error: "method_not_allowed" });

  const service = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const jwt = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await service.auth.getUser(jwt);
  const user = auth?.user;
  if (!user) return json(request, 401, { error: "sign_in_required" });
  const { data: adminRow } = await service.from("admins").select("user_id").eq("user_id", user.id).maybeSingle();
  const isAdmin = Boolean(adminRow);

  let input: { action?: string; deposit_id?: string; file_id?: string } = {};
  try { input = await request.json(); } catch { return json(request, 400, { error: "invalid_json" }); }

  // Moderators look at demo files of by-agreement products without a signed URL.
  if (input.action === "admin_file") {
    if (!isAdmin) return json(request, 403, { error: "admin_required" });
    const { data: file } = await service.from("dataset_files").select("filename,content_type,storage_path,ready").eq("id", input.file_id || "").maybeSingle();
    if (!file?.ready) return json(request, 404, { error: "file_not_found" });
    const { data: blob, error } = await service.storage.from("dataset-files").download(file.storage_path);
    if (error || !blob) return json(request, 502, { error: "storage_unavailable" });
    return new Response(blob.stream(), { headers: { ...cors(request), "Content-Type": file.content_type || "application/octet-stream",
      "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(file.filename), "Cache-Control": "no-store" } });
  }

  if (input.action === "selftest") {
    if (!isAdmin) return json(request, 403, { error: "admin_required" });
    if (!env("ZENODO_TOKEN")) return json(request, 503, { error: "zenodo_not_configured" });
    const zenodo = zenodoClient({ baseUrl: env("ZENODO_URL", "https://zenodo.org"), token: env("ZENODO_TOKEN") });
    return json(request, 200, { zenodo: env("ZENODO_URL", "https://zenodo.org"), community: env("ZENODO_COMMUNITY", "coredata"), ...(await selfTest({ zenodo, community: env("ZENODO_COMMUNITY", "coredata") })) });
  }
  if (input.action !== "process" || !input.deposit_id) return json(request, 400, { error: "unknown_action" });
  const { data: deposit } = await service.from("dataset_doi_deposits").select("id,owner_id,status").eq("id", input.deposit_id).maybeSingle();
  if (!deposit || (deposit.owner_id !== user.id && !isAdmin)) return json(request, 404, { error: "deposit_not_found" });
  if (!env("ZENODO_TOKEN")) return json(request, 503, { error: "zenodo_not_configured" });

  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await service.rpc(name, args);
    if (error) throw new Error(error.message);
    return data;
  };
  const result = await processDeposit({
    depositId: deposit.id,
    site: env("CORE_SITE", CORE_SITE),
    community: env("ZENODO_COMMUNITY", "coredata"),
    zenodo: zenodoClient({ baseUrl: env("ZENODO_URL", "https://zenodo.org"), token: env("ZENODO_TOKEN") }),
    db: {
      claim: (id: string) => rpc("doi_claim_deposit", { p_deposit: id }),
      saveDraft: (id: string, zenodoId: number, doi: string | null, url: string | null) =>
        rpc("doi_save_draft", { p_deposit: id, p_zenodo_id: zenodoId, p_doi: doi, p_record_url: url }),
      fail: (id: string, message: string) => rpc("doi_fail_deposit", { p_deposit: id, p_error: message }),
      complete: (id: string, doi: string, concept: string | null, url: string | null) =>
        rpc("doi_complete_deposit", { p_deposit: id, p_doi: doi, p_concept_doi: concept, p_record_url: url }),
    },
    storage: {
      open: async (path: string) => {
        const { data, error } = await service.storage.from("dataset-files").download(path);
        if (error || !data) throw new Error("A file could not be read from CORE storage.");
        return data;
      },
    },
    log: (...parts: unknown[]) => console.log("zenodo-doi", deposit.id, ...parts),
  });
  return json(request, result.status === "failed" ? 502 : 200, result);
});
