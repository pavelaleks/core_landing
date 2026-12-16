/* Public research profile: only when the scientist switched it on. Name, university, h-index, confirmed works. */
import { initAuth } from "./js/api/auth.js";
import { fetchPublicScientist } from "./js/api/science.js";
import { H_INDEX_NOTE } from "./js/lib/h-index.js";

const lang = document.documentElement.dataset.staticLang || "en";
const tr = (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const nf = value => Number(value || 0).toLocaleString("ru-RU");
const root = document.getElementById("scientistProfile");
const id = new URLSearchParams(location.search).get("id") || "";

export function profileHtml(p) {
  const org = p.organization ? (lang === "ru" ? p.organization.name_ru : lang === "uz" ? p.organization.name_uz : p.organization.name_en) || p.organization.name : "";
  return '<span class="kicker">' + esc(tr("Research profile", "Научный профиль", "Ilmiy profil")) + '</span><h1>' + esc(p.name || tr("Researcher", "Учёный", "Olim")) + '</h1>' +
    (org ? '<p class="lead"><a href="organization.html?id=' + encodeURIComponent(p.organization.id) + '">' + esc(org) + '</a></p>' : '') +
    (p.orcid ? '<p class="small">ORCID <a href="https://orcid.org/' + esc(p.orcid) + '" target="_blank" rel="noopener">' + esc(p.orcid) + '</a></p>' : '') +
    '<dl class="scientist-public-figures"><div><dt>h-index</dt><dd>' + nf(p.h_index) + '</dd></div><div><dt>' + esc(tr("Works", "Работ", "Ishlar")) + '</dt><dd>' + nf(p.works_count) +
    '</dd></div><div><dt>' + esc(tr("Citations", "Цитирований", "Iqtiboslar")) + '</dt><dd>' + nf(p.citations) + '</dd></div></dl>' +
    '<p class="small muted">' + esc(H_INDEX_NOTE[lang] || H_INDEX_NOTE.en) + ' ' + esc(tr("Counted by the works the researcher confirmed.", "Считается по работам, которые учёный подтвердил сам.", "Olim oʻzi tasdiqlagan ishlar boʻyicha hisoblanadi.")) + '</p>' +
    '<ol class="scientist-public-works">' + (p.works || []).map(w => '<li><b>' + esc(w.title) + '</b><br><span class="small muted">' +
      [w.year, w.source_title].filter(Boolean).map(esc).join(" · ") + ' · ' + esc(tr("citations", "цитирований", "iqtiboslar")) + ': ' + nf(w.cited_by_count) +
      (w.doi ? ' · <a href="https://doi.org/' + esc(w.doi) + '" target="_blank" rel="noopener">DOI</a>' : '') + '</span></li>').join("") + '</ol>';
}

async function load() {
  const closed = '<h1>' + esc(tr("Profile not available", "Профиль недоступен", "Profil mavjud emas")) + '</h1><p class="lead">' +
    esc(tr("The researcher has not made this profile public.", "Учёный не открыл этот профиль для всех.", "Olim bu profilni hammaga ochmagan.")) + '</p>';
  if (!/^[0-9a-f-]{36}$/i.test(id)) { root.innerHTML = closed; return; }
  try {
    const profile = await fetchPublicScientist(id);
    root.innerHTML = profile ? profileHtml(profile) : closed;
    if (profile?.name) document.title = profile.name + " — CORE";
  } catch {
    root.innerHTML = '<p class="err" role="alert">' + esc(tr("Could not load the profile.", "Не удалось загрузить профиль.", "Profilni yuklab boʻlmadi.")) + '</p>';
  }
}
if (root) load();
initAuth().catch(() => {});
