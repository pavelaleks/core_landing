import { getSupabaseClient } from "./supabase-client.js";
import { allRows } from "./query.js";

/* Scientist metrics and likes. Journals change only on the server. Coins are frozen (task 010). */

export const METRIC_NAMES = {
  activity: "Активность",
  productivity_doi: "Продуктивность · с DOI",
  productivity_no_doi: "Продуктивность · без DOI",
  demand: "Востребованность",
  likes: "Лайки",
};

export const RATING_REASONS = {
  login: "Вход в кабинет",
  published: "Публикация",
  unpublished: "Снятие с публикации",
  doi_added: "Появление DOI",
  doi_removed: "Удаление DOI",
  like_added: "Поставлен лайк",
  like_removed: "Лайк снят",
};

async function rpc(name, args) {
  const client = await getSupabaseClient();
  const { data, error } = await client.rpc(name, args);
  if (error) throw error;
  return data;
}

export async function getRatingSummary() {
  return await rpc("my_rating_summary") || null;
}

const byNewest = userId => query => query.eq("user_id", userId).order("created_at", { ascending: false }).order("id", { ascending: false });
export function listRatingEvents(userId) {
  return allRows("rating_events", "id,metric,old_value,new_value,reason,dataset_id,created_at,product:datasets(id,title)", byNewest(userId));
}
/* Likes: one per signed-in user and product; a repeat removes it. Counted only on published products. */
export function likeCount(datasetId) { return rpc("product_like_count", { p_dataset: datasetId }); }
export function toggleLike(datasetId) { return rpc("toggle_product_like", { p_dataset: datasetId }); }
export async function hasMyLike(datasetId) {
  const client = await getSupabaseClient();
  const { data, error } = await client.from("product_likes").select("dataset_id").eq("dataset_id", datasetId).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/* Public scientist ranking: participants only, public figures only. */
export function fetchScientistRanking() { return rpc("scientist_ranking"); }
