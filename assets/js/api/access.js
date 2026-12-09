import { getSupabaseClient } from "./supabase-client.js";
import { allRows } from "./query.js";

/* Authenticated requests and the owner's personal grants. Identity is filled by the server. */
export const GRANT_LEVELS = { metadata: "Только метаинформация", partial: "Частичный", full: "Полный" };
export const ACCESS_REQUEST_STATES = ["pending", "approved", "declined", "expired", "revoked"];

async function rpc(name, args) {
  const client = await getSupabaseClient();
  const { data, error } = await client.rpc(name, args);
  if (error) throw error;
  return data;
}

export function accessRequestRecord(values, datasetId, id) {
  const text = key => String(values[key] || "").trim();
  if (!text("contact")) throw new Error("contact");
  return { id, dataset_id: datasetId, name: text("name").slice(0, 120), contact: text("contact").slice(0, 500), message: text("message").slice(0, 5000) };
}

export async function sendAccessRequest(values, datasetId, id) {
  return requestProductAccess(datasetId, values.message || "", id);
}

async function requestRpc(name, args) {
  const result = await rpc(name, args);
  if (result?.error) throw Object.assign(new Error(result.error), { code: result.error });
  if (!result?.id) throw Object.assign(new Error("unavailable"), { code: "unavailable" });
  return result;
}

export function requestProductAccess(datasetId, message = "", requestId = null) {
  return requestRpc("request_product_access", { p_dataset: datasetId, p_message: String(message).trim().slice(0, 5000), p_request: requestId });
}

export function listIncomingRequests() { return rpc("list_incoming_access_requests", {}); }
export function listMyAccessRequests(datasetId = null) { return rpc("list_my_access_requests", { p_dataset: datasetId }); }

export function accessRequestStatus(request) {
  const status = request?.effective_status || request?.status || "pending";
  return ACCESS_REQUEST_STATES.includes(status) ? status : "pending";
}

export function listIssuedGrants(userId) {
  return allRows("access_grants", "id,dataset_id,request_id,grantee_user_id,level,expires_at,created_at",
    query => query.eq("created_by", userId).order("created_at", { ascending: false }).order("id"));
}

/* expiresOn: "YYYY-MM-DD" or "" for no end date; the grant works until the end of that day. */
export function grantExpiry(expiresOn) {
  if (!expiresOn) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) throw new Error("date");
  const end = new Date(expiresOn + "T23:59:59");
  const [year, month, day] = expiresOn.split("-").map(Number);
  if (Number.isNaN(end.getTime()) || end.getFullYear() !== year || end.getMonth() + 1 !== month || end.getDate() !== day) throw new Error("date");
  return end.toISOString();
}

export async function createGrant(request, level, expiresOn) {
  return respondAccessRequest(request.id, "approve", level, expiresOn);
}

export function respondAccessRequest(requestId, decision, level = "full", expiresOn = "") {
  if (!["approve", "decline", "revoke"].includes(decision)) throw new Error("decision");
  if (!Object.hasOwn(GRANT_LEVELS, level)) throw new Error("level");
  return requestRpc("respond_access_request", { p_request: requestId, p_decision: decision, p_level: level, p_expires_at: grantExpiry(expiresOn) });
}

export async function deleteGrant(id, requestId) {
  if (requestId) return respondAccessRequest(requestId, "revoke");
  const client = await getSupabaseClient();
  const { error } = await client.from("access_grants").delete().eq("id", id);
  if (error) throw error;
}

export async function updateGrant(id, level, expiresOn, requestId) {
  if (requestId) return respondAccessRequest(requestId, "approve", level, expiresOn);
  if (!Object.hasOwn(GRANT_LEVELS, level)) throw new Error("level");
  const client = await getSupabaseClient();
  const { data, error } = await client.from("access_grants").update({ level, expires_at: grantExpiry(expiresOn) })
    .eq("id", id).select("id,dataset_id,request_id,grantee_user_id,level,expires_at,created_at").single();
  if (error) throw error;
  return data;
}

export function listMyGrants() { return rpc("my_access_grants"); }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/* A damaged link is not a grant id: answer "no grant" instead of a database error. */
export async function getGrantedProduct(grantId) { return UUID.test(grantId) ? rpc("get_granted_product", { p_grant: grantId }) : null; }

export function grantActive(grant, now = new Date()) {
  return !grant.expires_at || new Date(grant.expires_at) > now;
}
