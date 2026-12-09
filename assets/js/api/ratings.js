import { getSupabaseClient } from "./supabase-client.js";
import { allRows } from "./query.js";
import { getCoinSession, publishCoinBalance } from "./coin-balance.js";

/* Coins and scientist ratings. Balances and journals change only on the server. */
export const RANKING_FEE = 10;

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

export const COIN_REASONS = {
  profile_bonus: "Анкета со связью с организацией",
  first_publication: "Первая публикация продукта",
  ranking_fee: "Участие в рейтинге учёных",
  file_issue: "Получение файла",
  doi_bonus: "DOI для продукта на Zenodo",
  adjustment: "Корректировка CORE",
};

async function rpc(name, args) {
  const client = await getSupabaseClient();
  const { data, error } = await client.rpc(name, args);
  if (error) throw error;
  return data;
}

export async function getRatingSummary() {
  const session = await getCoinSession();
  if (!session) return null;
  const client = await getSupabaseClient();
  const { data, error } = await client.rpc("my_rating_summary").setHeader("Authorization", "Bearer " + session.token);
  if (error) throw error;
  if (!data) return null;
  const snapshot = await publishCoinBalance({ userId: data.user_id, balance: data.coin_balance, revision: data.balance_revision }, { session });
  return snapshot ? { ...data, coin_balance: snapshot.balance, balance_revision: snapshot.revision } : null;
}
export function setRankingParticipation(enabled) { return rpc("set_ranking_participation", { p_enabled: Boolean(enabled) }); }

const byNewest = userId => query => query.eq("user_id", userId).order("created_at", { ascending: false }).order("id", { ascending: false });
export function listRatingEvents(userId) {
  return allRows("rating_events", "id,metric,old_value,new_value,reason,dataset_id,created_at,product:datasets(id,title)", byNewest(userId));
}
export async function listCoinTransactions(userId) {
  const client = await getSupabaseClient();
  const { data, error } = await byNewest(userId)(client.from("coin_transactions")
    .select("id,amount,reason,dataset_id,file_id,file_name,period,balance_after,created_at,product:datasets(id,title)")).limit(10);
  if (error) throw error;
  return data || [];
}

/* Participation state for the cabinet: what the switch does now. */
export function participationState(summary, today = new Date().toISOString().slice(0, 10)) {
  const paidUntil = summary?.ranking_paid_until || null;
  const paid = Boolean(paidUntil && paidUntil > today);
  const enabled = Boolean(summary?.ranking_enabled);
  const balance = Number(summary?.coin_balance || 0);
  // Only profiles verified by CORE join the public ranking; switching off is always allowed.
  const verified = summary?.is_verified !== false;
  return { enabled, paid, paidUntil, balance, verified, needsFee: !enabled && !paid,
    canEnable: enabled || (verified && (paid || balance >= RANKING_FEE)) };
}

export function ratingErrorMessage(error) {
  if (error?.code === "P0001" || error?.code === "42501") return error.message;
  return null;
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
