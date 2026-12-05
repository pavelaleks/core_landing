import { getSupabaseClient } from "./supabase-client.js";
import { allRows } from "./query.js";

/* Access requests to a product owner and the owner's personal grants. No email is sent. */
export const GRANT_LEVELS = { metadata: "Только метаинформация", partial: "Частичный", full: "Полный" };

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
  const client = await getSupabaseClient();
  // Guests cannot read the table back, so nothing is selected after the insert.
  const { error } = await client.from("access_requests").insert(accessRequestRecord(values, datasetId, id));
  if (error && error.code !== "23505") throw error;
}

export function listIncomingRequests(userId) {
  return allRows("access_requests", "id,dataset_id,requester_id,name,contact,message,created_at,product:datasets!inner(id,title,owner_id)",
    query => query.eq("product.owner_id", userId).order("created_at", { ascending: false }).order("id"));
}

export function listIssuedGrants(userId) {
  return allRows("access_grants", "id,dataset_id,request_id,grantee_user_id,level,expires_at,created_at",
    query => query.eq("created_by", userId).order("created_at", { ascending: false }).order("id"));
}

/* expiresOn: "YYYY-MM-DD" or "" for no end date; the grant works until the end of that day. */
export function grantExpiry(expiresOn) {
  if (!expiresOn) return null;
  const end = new Date(expiresOn + "T23:59:59");
  if (Number.isNaN(end.getTime())) throw new Error("date");
  return end.toISOString();
}

export async function createGrant(request, level, expiresOn) {
  if (!Object.hasOwn(GRANT_LEVELS, level)) throw new Error("level");
  const client = await getSupabaseClient();
  const { data, error } = await client.from("access_grants").insert({
    dataset_id: request.dataset_id, request_id: request.id, grantee_user_id: request.requester_id,
    level, expires_at: grantExpiry(expiresOn),
  }).select("id,dataset_id,request_id,grantee_user_id,level,expires_at,created_at").single();
  if (error) throw error;
  return data;
}

export async function deleteGrant(id) {
  const client = await getSupabaseClient();
  const { error } = await client.from("access_grants").delete().eq("id", id);
  if (error) throw error;
}

export function listMyGrants() { return rpc("my_access_grants"); }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/* A damaged link is not a grant id: answer "no grant" instead of a database error. */
export async function getGrantedProduct(grantId) { return UUID.test(grantId) ? rpc("get_granted_product", { p_grant: grantId }) : null; }

export function grantActive(grant, now = new Date()) {
  return !grant.expires_at || new Date(grant.expires_at) > now;
}
