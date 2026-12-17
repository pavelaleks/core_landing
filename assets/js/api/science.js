import { getSupabaseClient } from "./supabase-client.js";

/* Research profile (task 012): OpenAlex via the openalex-profile function, choices in scientist_profiles/works. */
const WORK_COLUMNS = "openalex_work_id,status,doi,title,year,source_title,issn,cited_by_count,has_my_org,decided_at";
const PROFILE_COLUMNS = "user_id,orcid,openalex_author_ids,is_public,updated_at,scopus_author_id,interests";

export async function callProfileFunction(body) {
  const client = await getSupabaseClient();
  const config = window.CORE_CONFIG.supabase;
  const { data } = await client.auth.getSession();
  const token = data?.session?.access_token || config.publishableKey;
  const response = await fetch(config.url.replace(/\/+$/, "") + "/functions/v1/openalex-profile", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, apikey: config.publishableKey },
    body: JSON.stringify(body),
  });
  let result = {};
  try { result = await response.json(); } catch { /* handled below */ }
  if (!response.ok) throw Object.assign(new Error(result.error || "profile_unavailable"), { code: result.error || "profile_unavailable", status: response.status });
  return result;
}

export const searchAuthor = ({ orcid, name }) => callProfileFunction({ action: "search_author", orcid: orcid || undefined, name: name || undefined });
export const fetchAuthorWorks = authorIds => callProfileFunction({ action: "author_works", author_ids: authorIds });
/* Scopus: the signed-in scientist's own metrics, by the ORCID or Scopus Author ID saved in their profile. */
export const fetchScopusMetrics = () => callProfileFunction({ action: "scopus_metrics" });

export const normalizeDoi = value => {
  const doi = String(value || "").trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "").replace(/^doi:/, "");
  return doi.startsWith("10.") ? doi : null;
};
export const scopusAuthorId = value => {
  const id = String(value || "").replace(/^.*authorId=/i, "").replace(/&.*$/, "").replace(/\D/g, "");
  return /^\d{6,14}$/.test(id) ? id : null;
};
/* Which OpenAlex works are in Scopus (matched by DOI), and Scopus documents not found among them. */
export function matchScopus(works, scopus) {
  const byDoi = new Map((scopus?.documents || []).filter(d => d.doi).map(d => [d.doi, d]));
  const matched = new Map(), used = new Set();
  for (const w of works) {
    const doc = byDoi.get(normalizeDoi(w.doi));
    if (doc) { matched.set(w.id, doc); used.add(doc.eid); }
  }
  return { matched, onlyInScopus: (scopus?.documents || []).filter(d => !used.has(d.eid)) };
}

export async function getScientistProfile(userId) {
  const client = await getSupabaseClient();
  const { data, error } = await client.from("scientist_profiles").select(PROFILE_COLUMNS).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function saveScientistProfile(userId, fields) {
  const client = await getSupabaseClient();
  const { data, error } = await client.from("scientist_profiles")
    .upsert({ user_id: userId, ...fields, updated_at: new Date().toISOString() }).select(PROFILE_COLUMNS).single();
  if (error) throw error;
  return data;
}

export async function listScientistWorks(userId) {
  const client = await getSupabaseClient();
  const { data, error } = await client.from("scientist_works").select(WORK_COLUMNS).eq("user_id", userId);
  if (error) throw error;
  return data || [];
}

/* Saves "mine / not mine" for one or many works. Stores bibliographic fields, never raw affiliations. */
export async function decideWorks(userId, works, status) {
  if (!works.length) return [];
  const client = await getSupabaseClient();
  const decidedAt = new Date().toISOString();
  const rows = works.map(w => ({ user_id: userId, openalex_work_id: w.id, status, doi: w.doi, title: w.title, year: w.year,
    source_title: w.source_title, issn: w.issn, cited_by_count: w.cited_by_count, has_my_org: w.has_my_org, decided_at: decidedAt }));
  const { data, error } = await client.from("scientist_works").upsert(rows).select(WORK_COLUMNS);
  if (error) throw error;
  return data || [];
}

export async function fetchPublicScientist(userId) {
  const client = await getSupabaseClient();
  const { data, error } = await client.rpc("public_scientist_profile", { p_user: userId });
  if (error) throw error;
  return data;
}

const MESSAGES = {
  rate_limited: ["Too many searches in an hour. Try again later.", "Слишком много поисков за час. Попробуйте позже.", "Bir soatda juda koʻp qidiruv. Keyinroq urinib koʻring."],
  query_too_short: ["Enter at least 3 letters of the name or an ORCID iD.", "Введите хотя бы 3 буквы ФИО или ORCID.", "Kamida 3 harf yoki ORCID kiriting."],
  sign_in_required: ["Sign in to see the list of works.", "Войдите, чтобы увидеть список работ.", "Ishlar roʻyxatini koʻrish uchun tizimga kiring."],
  scopus_not_configured: ["Scopus is not connected yet.", "Scopus пока не подключён.", "Scopus hali ulanmagan."],
  scopus_needs_id: ["Add your ORCID or Scopus Author ID to see Scopus data.", "Укажите ORCID или Scopus Author ID, чтобы увидеть данные Scopus.", "Scopus maʼlumotlari uchun ORCID yoki Scopus Author ID kiriting."],
  scopus_not_found: ["No Scopus profile is linked to this ORCID. Enter your Scopus Author ID.", "К этому ORCID не привязан профиль Scopus. Укажите Scopus Author ID.", "Bu ORCIDga Scopus profili bogʻlanmagan. Scopus Author ID kiriting."],
  scopus_quota: ["The Scopus request limit is reached. Try again later.", "Исчерпан лимит запросов к Scopus. Попробуйте позже.", "Scopus soʻrovlar limiti tugadi. Keyinroq urinib koʻring."],
  scopus_unauthorized: ["Scopus refused the request. We are checking the access.", "Scopus отклонил запрос. Проверяем доступ.", "Scopus soʻrovni rad etdi. Kirishni tekshiryapmiz."],
  scopus_unavailable: ["Scopus is not responding. Try again in a minute.", "Scopus не отвечает. Попробуйте через минуту.", "Scopus javob bermayapti. Bir daqiqadan keyin urinib koʻring."],
  openalex_unavailable: ["OpenAlex is not responding. Try again in a minute.", "OpenAlex не отвечает. Попробуйте через минуту.", "OpenAlex javob bermayapti. Bir daqiqadan keyin urinib koʻring."],
};
const FALLBACK = ["Could not load the profile. Try again.", "Не удалось загрузить профиль. Попробуйте ещё раз.", "Profilni yuklab boʻlmadi. Qayta urinib koʻring."];
export function profileErrorMessage(error, lang = "ru") {
  const t = MESSAGES[error?.code] || FALLBACK;
  return t[lang === "en" ? 0 : lang === "uz" ? 2 : 1];
}

const csvCell = value => { const s = value == null ? "" : String(value); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function worksCsv(works) {
  const head = ["title", "year", "source", "issn", "doi", "cited_by_count", "university_named", "openalex_id"];
  const rows = works.map(w => [w.title, w.year, w.source_title, w.issn, w.doi ? "https://doi.org/" + w.doi : "", w.cited_by_count,
    w.has_my_org == null ? "" : w.has_my_org ? "yes" : "no", w.openalex_work_id || w.id]);
  return "﻿" + [head, ...rows].map(r => r.map(csvCell).join(",")).join("\n") + "\n";
}
