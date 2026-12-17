/* Cabinet "My science": the scientist's interests and the "For you" datasets.
   Interests come from the OpenAlex topics of the chosen author records until the scientist edits them;
   then the scientist's own list (scientist_profiles.interests) is used as is.
   "For you" ranks the catalog by meaning (the same dataset vectors as the catalog search). */
import { semanticScores } from "../api/semantic.js";
import { expandQuery } from "../lib/search-terms.js";
import { datasetUrl } from "../url.js";
import { esc } from "./format.js";

export const AUTO_INTERESTS = 6;
export const RECOMMENDATIONS = 5;
/* Below this cosine score a dataset is not about the interest. Stricter than the catalog search (0.43):
   with ~400 datasets the nearest one is often unrelated (butterflies -> Brassicaceae at 0.50). */
export const MIN_SCORE = 0.52;
const MAX_INTEREST = 60;

/* OpenAlex topics of several author records -> the most frequent topic names. */
export function topicsToInterests(authors, limit = AUTO_INTERESTS) {
  const counts = new Map();
  for (const author of authors || []) {
    for (const topic of author?.topics || []) {
      const name = String(topic?.display_name || "").trim();
      if (name) counts.set(name, (counts.get(name) || 0) + (Number(topic.count) || 1));
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([name]) => name);
}

export async function fetchAuthorTopics(ids, fetchImpl = fetch) {
  const list = (ids || []).filter(id => /^A\d{4,12}$/.test(id)).slice(0, 5);
  if (!list.length) return [];
  const url = "https://api.openalex.org/authors?filter=openalex:" + list.join("|") + "&select=id,topics&per_page=5";
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error("openalex topics " + response.status);
  return topicsToInterests((await response.json()).results);
}

/* The list the cabinet uses: the scientist's own once edited, otherwise the automatic one. */
export function effectiveInterests(saved, auto) {
  return Array.isArray(saved) ? saved : auto || [];
}

export function cleanInterest(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, MAX_INTEREST);
}

export function addInterest(list, value) {
  const label = cleanInterest(value);
  if (!label || list.some(item => item.toLowerCase() === label.toLowerCase())) return list;
  return [...list, label].slice(0, 20);
}

/* Each interest is a separate query; a dataset keeps its best score and the interest that found it. */
export function rankByInterests(perInterest, limit = RECOMMENDATIONS, minScore = MIN_SCORE) {
  const best = new Map();
  for (const { interest, scores } of perInterest) {
    if (!scores) continue;
    for (const [id, score] of scores) {
      if (score < minScore) continue;
      const known = best.get(id);
      if (!known || score > known.score) best.set(id, { id, score, interest });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function recommendDatasets(interests, base, catalogRows) {
  const rows = new Map((catalogRows || []).map(row => [row.id, row]));
  const perInterest = await Promise.all(interests.slice(0, 8).map(async interest => ({
    interest,
    // Russian and Uzbek interests go to the model in English, as in the catalog search.
    scores: await semanticScores(expandQuery(interest).semantic || interest, base),
  })));
  if (perInterest.every(item => !item.scores)) return null;
  return rankByInterests(perInterest.map(item => ({ ...item, scores: item.scores && new Map([...item.scores].filter(([id]) => rows.has(id))) })))
    .map(hit => ({ ...hit, row: rows.get(hit.id) }));
}

const title = row => (row.title && (row.title.ru || row.title.en)) || row.id;

export function interestsCard(state) {
  const list = effectiveInterests(state.saved, state.auto);
  const chips = list.length
    ? '<ul class="science-interests">' + list.map((item, i) => '<li><span>' + esc(item) + '</span><button type="button" class="mvp-link" data-interest-remove="' + i + '" aria-label="Убрать «' + esc(item) + '»">×</button></li>').join("") + '</ul>'
    : '<p class="small muted">' + (state.auto === null && !Array.isArray(state.saved) ? 'Определяем темы по вашим работам…' : 'Добавьте темы, которые вам интересны.') + '</p>';
  const recs = state.recs === undefined ? '<p class="small muted" role="status">Подбираем…</p>'
    : state.recs === null ? '<p class="small muted">Подбор по смыслу сейчас недоступен. Попробуйте позже.</p>'
    : !state.recs.length ? '<p class="small muted">В каталоге пока нет наборов по вашим темам.</p>'
    : '<ol class="science-foryou">' + state.recs.map(hit => '<li><a href="' + esc(datasetUrl(hit.row, "ru")) + '">' + esc(title(hit.row)) + '</a> <span class="small muted">по теме «' + esc(hit.interest) + '»</span></li>').join("") + '</ol>';
  return '<section class="card auth-profile science-interests-card" id="scienceInterests"><h2>Мои интересы</h2>' +
    '<p class="small muted">' + (Array.isArray(state.saved) ? 'Ваш список.' : 'По темам ваших работ в OpenAlex. Уберите лишнее или добавьте своё — запомним.') + '</p>' + chips +
    '<form class="science-interest-add" id="scienceInterestAdd"><input name="interest" maxlength="' + MAX_INTEREST + '" placeholder="Добавить тему" aria-label="Добавить тему" autocomplete="off"><button class="btn btn-ghost btn-sm" type="submit">Добавить</button>' +
    (Array.isArray(state.saved) ? '<button type="button" class="mvp-link" id="scienceInterestReset">Вернуть темы из OpenAlex</button>' : '') + '</form>' +
    (list.length ? '<h3>Для вас в каталоге</h3>' + recs : '') + '</section>';
}
