import { getSupabaseClient } from "./supabase-client.js";

/* DOI through the CORE community on Zenodo. The browser asks for a DOI and starts
   the zenodo-doi Edge Function; the Zenodo token and every write stay on the server. */
export const DOI_BONUS = 20;
export const DOI_CONSENT_VERSION = "2026-12-09";
export const ZENODO_COMMUNITY_URL = "https://zenodo.org/communities/coredata";

/* ORCID: digits in four groups, ISO 7064 MOD 11-2 check digit; a pasted orcid.org link is accepted. */
export function normalizeOrcid(value) {
  return String(value ?? "").trim().replace(/^(https?:\/\/)?(www\.)?orcid\.org\//i, "").toUpperCase();
}
export function orcidValid(value) {
  const orcid = normalizeOrcid(value);
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(orcid)) return false;
  const digits = orcid.replace(/-/g, "");
  let total = 0;
  for (let i = 0; i < 15; i++) total = (total + Number(digits[i])) * 2;
  const remainder = (12 - total % 11) % 11;
  return (remainder === 10 ? "X" : String(remainder)) === digits[15];
}
export const doiUrl = doi => "https://doi.org/" + String(doi || "").replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");

/* Name and ORCID are the author of every Zenodo record. */
export async function saveDoiIdentity(userId, { name, orcid: value }) {
  const orcid = normalizeOrcid(value);
  if (orcid && !orcidValid(orcid)) throw Object.assign(new Error("orcid_invalid"), { code: "orcid_invalid" });
  const client = await getSupabaseClient();
  const { data, error } = await client.from("profiles").update({ name: String(name ?? "").trim(), orcid: orcid || null })
    .eq("user_id", userId).select("name,orcid,orcid_confirmed").single();
  if (error) throw error;
  return data;
}

async function rpc(name, args) {
  const client = await getSupabaseClient();
  const { data, error } = await client.rpc(name, args);
  if (error) throw error;
  return data;
}

export const getDoiState = datasetId => rpc("dataset_doi_state", { p_dataset: datasetId });
export const requestDoi = datasetId => rpc("request_dataset_doi", { p_dataset: datasetId, p_consent_version: DOI_CONSENT_VERSION });
export const adminListDoi = () => rpc("admin_list_doi");
export const adminReviewDoi = (depositId, approve, note = "") => rpc("admin_review_doi", { p_deposit: depositId, p_approve: approve, p_note: note || null });

async function callFunction(body) {
  const client = await getSupabaseClient();
  const config = window.CORE_CONFIG.supabase;
  const { data } = await client.auth.getSession();
  if (!data.session) throw Object.assign(new Error("sign_in_required"), { code: "sign_in_required" });
  return fetch(config.url.replace(/\/+$/, "") + "/functions/v1/zenodo-doi", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token, apikey: config.publishableKey },
    body: JSON.stringify(body),
  });
}

/* Publishing takes from seconds to a few minutes; the request has no short timeout. */
export async function runDoi(depositId) {
  const response = await callFunction({ action: "process", deposit_id: depositId });
  let result = {};
  try { result = await response.json(); } catch { /* An interrupted response is checked by reloading the state. */ }
  if (!response.ok && !result.status) throw Object.assign(new Error(result.error || "doi_unavailable"), { code: result.error || "doi_unavailable" });
  return result;
}

export async function adminCheckZenodo() {
  const response = await callFunction({ action: "selftest" });
  let result = {};
  try { result = await response.json(); } catch { /* Shown as unavailable below. */ }
  return { status: response.status, ...result };
}

export async function adminDownloadFile(fileId, filename) {
  const response = await callFunction({ action: "admin_file", file_id: fileId });
  if (!response.ok) throw new Error("Файл не удалось получить");
  const url = URL.createObjectURL(await response.blob());
  const link = Object.assign(document.createElement("a"), { href: url, download: filename || "file" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
