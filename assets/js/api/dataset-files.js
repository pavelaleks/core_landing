import { getSupabaseClient } from "./supabase-client.js";
import { getCoinSession, coinSessionIsCurrent, publishCoinBalance } from "./coin-balance.js";

export const MAX_DATASET_FILE_SIZE = 50 * 1024 * 1024;
const bucket = "dataset-files";
const columns = "id,dataset_id,owner_id,storage_path,filename,size,content_type,access_level,ready,created_at";
const invalid = code => Object.assign(new Error(code), { code });

export async function listDatasetFiles(datasetId) {
  const client = await getSupabaseClient();
  const { data, error } = await client.rpc("list_dataset_files", { p_dataset: datasetId });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Invalid file list");
  return data;
}

export async function uploadDatasetFile(datasetId, file, accessLevel = "full") {
  if (!file || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_DATASET_FILE_SIZE) throw invalid("file_size");
  const filename = String(file.name || "").trim();
  if (!filename || filename.length > 255 || /[\x00-\x1f\x7f/\\]/.test(filename)) throw invalid("file_name");
  if (!["partial", "full"].includes(accessLevel)) throw invalid("file_level");
  const contentType = String(file.type || "application/octet-stream").slice(0, 120);
  const client = await getSupabaseClient();
  const { data: reserved, error: reserveError } = await client.from("dataset_files").insert({
    id: crypto.randomUUID(), dataset_id: datasetId, filename, size: file.size,
    content_type: contentType, access_level: accessLevel,
  }).select(columns).single();
  if (reserveError) throw reserveError;
  try {
    const { error: uploadError } = await client.storage.from(bucket).upload(reserved.storage_path, file, {
      upsert: false, cacheControl: "0", contentType,
    });
    if (uploadError) throw uploadError;
    const { data, error } = await client.from("dataset_files").update({ ready: true }).eq("id", reserved.id).select(columns).single();
    if (error) throw error;
    return data;
  } catch (error) {
    // A lost upload response may still have stored the object. Remove it before
    // its reservation; otherwise Storage can no longer check the owner's rights.
    try { await removeDatasetFile(reserved); } catch { /* An incomplete upload stays visible to its owner for removal. */ }
    throw error;
  }
}

export async function removeDatasetFile(file) {
  const client = await getSupabaseClient();
  const { error: removeError } = await client.storage.from(bucket).remove([file.storage_path]);
  if (removeError) throw removeError;
  const { error } = await client.from("dataset_files").delete().eq("id", file.id);
  if (error) throw error;
}

export async function downloadDatasetFile(file, { session } = {}) {
  const client = await getSupabaseClient();
  if (Number(file.download_price) > 0 || file.paid === true) {
    const expectedSession = session;
    session = await getCoinSession();
    if (!session || !await coinSessionIsCurrent(expectedSession || session)) throw invalid("session_changed");
    let prepared;
    try {
      // Pin the spend to the account that clicked, even if another tab changes Auth.
      const { data, error } = await client.rpc("prepare_file_download", { p_file: file.id })
        .setHeader("Authorization", "Bearer " + session.token);
      if (error) throw error;
      prepared = data;
    } catch (error) {
      // The server may have committed the receipt before the response was lost.
      file.payment_unknown = true;
      throw error;
    }
    const snapshot = await publishCoinBalance({ userId: prepared?.user_id, balance: prepared?.balance, revision: prepared?.balance_revision }, { session });
    if (!snapshot) throw invalid("session_changed");
    delete file.payment_unknown;
    if (prepared?.status === "insufficient_coins") throw Object.assign(new Error("insufficient_coins"), {
      code: "insufficient_coins", balance: snapshot.balance, required: prepared.price,
      userId: snapshot.userId, revision: snapshot.revision,
    });
    if (prepared?.status !== "ready" || !prepared.file) throw Object.assign(new Error("File access is unavailable"), { code: "file_unavailable", status: 403 });
    Object.assign(file, prepared.file, { paid: prepared.paid === true, download_price: prepared.paid ? 0 : prepared.price });
    // Keep the paid receipt in the UI even if the following transfer fails.
    if (!await coinSessionIsCurrent(session)) throw invalid("session_changed");
  }
  // Authenticated Storage download rechecks the grant on every request.
  // Never create a reusable signed URL that could outlive a revoked grant.
  const { data, error } = await client.storage.from(bucket).download(file.storage_path);
  if (error) throw error;
  return data;
}
