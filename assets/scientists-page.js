/* Scientist rankings page: live list from the database, rendered in the page language. */
import { initAuth } from "./js/api/auth.js";
import { fetchScientistRanking } from "./js/api/ratings.js";
import { scientistRows } from "./js/ui/scientist-ranking.js";

const lang = document.documentElement.dataset.staticLang || "en";
const tr = (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
const body = document.getElementById("scientistRows");

async function load() {
  try {
    body.innerHTML = scientistRows(await fetchScientistRanking(), lang);
  } catch {
    body.innerHTML = '<tr><td colspan="8" role="alert">' + tr("Could not load the ranking.", "Не удалось загрузить рейтинг.", "Reytingni yuklab boʻlmadi.") +
      ' <button type="button" class="mvp-link">' + tr("Retry", "Повторить", "Qayta urinish") + '</button></td></tr>';
    body.querySelector("button").onclick = load;
  }
}
if (body) load();
initAuth().catch(() => {});
