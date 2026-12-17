import { searchAuthor, fetchAuthorWorks, fetchScopusMetrics, matchScopus, scopusAuthorId, getScientistProfile, saveScientistProfile, listScientistWorks, decideWorks, profileErrorMessage, worksCsv } from "../api/science.js";
import { databaseMessage } from "../api/query.js";
import { getProfile } from "../api/profiles.js";
import { hIndex, H_INDEX_NOTE } from "../lib/h-index.js";
import { esc, nf } from "../ui/format.js";
import { fetchAuthorTopics, effectiveInterests, addInterest, recommendDatasets, interestsCard } from "../ui/science-interests.js";

const SITE_ROOT = new URL("../../../", import.meta.url).href;
let catalogRows = null;
const loadCatalogRows = () => catalogRows ||= fetch(new URL("api/v0/public-catalog.json", SITE_ROOT)).then(r => r.ok ? r.json() : { datasets: [] }).then(d => d.datasets || []).catch(() => { catalogRows = null; return []; });

/* Cabinet screen #profile/science ("My science"): who you are and your numbers, what needs your action (at most
   two lines), then works on the left and interests with "For you" on the right. Settings are a separate view
   (#profile/science/settings, also from the menu under the name). */
const PAGE = 100;
const FUNCTION_ERRORS = new Set(["rate_limited", "query_too_short", "sign_in_required", "openalex_unavailable", "profile_unavailable", "no_authors",
  "scopus_not_configured", "scopus_needs_id", "scopus_not_found", "scopus_quota", "scopus_unauthorized", "scopus_unavailable"]);
const errorText = error => FUNCTION_ERRORS.has(error?.code) ? profileErrorMessage(error, "ru") : databaseMessage(error);

export function summaryOf(works, decisions) {
  const confirmed = works.filter(w => decisions.get(w.id)?.status === "confirmed");
  return {
    h: hIndex(confirmed.map(w => w.cited_by_count)),
    count: confirmed.length,
    citations: confirmed.reduce((sum, w) => sum + (w.cited_by_count || 0), 0),
    noOrg: confirmed.filter(w => w.has_my_org === false).length,
    undecided: works.filter(w => !decisions.has(w.id)).length,
  };
}

const NO_AFFILIATION = "Вуз не указан в OpenAlex";
const affiliationsOfWork = w => (w.institutions?.length ? w.institutions : []);

/* Where the scientist published: institutions named on their authorships, over works not marked "not mine".
   Publishing under several universities is normal; the list only shows how the works are credited. */
export function affiliationsOf(works, decisions) {
  const counts = new Map();
  for (const w of works) {
    if (decisions.get(w.id)?.status === "rejected") continue;
    const names = affiliationsOfWork(w);
    for (const name of names.length ? names : [NO_AFFILIATION]) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts].sort((a, b) => (a[0] === NO_AFFILIATION) - (b[0] === NO_AFFILIATION) || b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function filterWorks(works, decisions, filter, inScopus = new Map(), affiliation = "") {
  const notRejected = w => decisions.get(w.id)?.status !== "rejected";
  let list = works;
  if (filter === "scopus") list = works.filter(w => inScopus.has(w.id) && notRejected(w));
  else if (filter === "undecided") list = works.filter(w => !decisions.has(w.id));
  else if (filter === "noorg") list = works.filter(w => w.has_my_org === false && notRejected(w));
  else if (filter === "confirmed") list = works.filter(w => decisions.get(w.id)?.status === "confirmed");
  else if (filter === "rejected") list = works.filter(w => decisions.get(w.id)?.status === "rejected");
  if (affiliation) list = list.filter(w => affiliation === NO_AFFILIATION ? !affiliationsOfWork(w).length : affiliationsOfWork(w).includes(affiliation));
  return list;
}

export function candidateCard(c) {
  return '<label class="science-candidate"><input type="checkbox" name="author" value="' + esc(c.id) + '">' +
    '<span><b>' + esc(c.name) + '</b>' + (c.institution ? ' · ' + esc(c.institution) : '') + '<br><span class="small muted">' +
    nf(c.works_count) + ' работ · h-index ' + (c.h_index ?? '—') + (c.orcid ? ' · ORCID ' + esc(c.orcid) : '') + '</span>' +
    (c.example_title ? '<br><span class="small">Например: «' + esc(c.example_title) + '»</span>' : '') + '</span></label>';
}

/* One compact row: title (to the DOI), one line of facts, the affiliation, and the decision. */
export function workItem(w, decision, scopusDoc = null) {
  const status = decision?.status;
  const names = affiliationsOfWork(w);
  const title = esc(w.title || "Без названия");
  const facts = [w.year, w.source_title].filter(Boolean).map(esc)
    .concat(nf(w.cited_by_count || 0) + ' цит.')
    .concat(scopusDoc ? '<span class="science-scopus">Scopus · ' + nf(scopusDoc.cited_by_count || 0) + ' цит.</span>' : []);
  const actions = status === "confirmed" ? '<button type="button" class="mvp-link science-undo" data-decide="rejected">Не моя</button>'
    : status === "rejected" ? '<button type="button" class="mvp-link science-undo" data-decide="confirmed">Моя</button>'
    : '<button type="button" class="btn btn-sm btn-primary" data-decide="confirmed">Моя</button><button type="button" class="btn btn-sm btn-ghost" data-decide="rejected">Не моя</button>';
  return '<li class="science-work' + (status ? ' is-' + status : '') + '" data-work="' + esc(w.id) + '"><div>' +
    (w.doi ? '<a class="science-work-title" href="https://doi.org/' + esc(w.doi) + '" target="_blank" rel="noopener">' + title + '</a>' : '<span class="science-work-title">' + title + '</span>') +
    '<span class="science-work-meta">' + facts.join(' · ') + '</span>' +
    '<span class="science-work-aff">' + (names.length ? esc(names.join("; ")) : w.affiliations?.length ? esc(w.affiliations.join("; ")) : NO_AFFILIATION) + '</span>' +
    '</div><div class="science-work-actions">' + actions + '</div></li>';
}

/* Scopus in one line of the summary; only the scientist sees it, never the public page. */
export function scopusLine(state) {
  if (!state || state.status === "loading") return '<span class="science-stat muted">Scopus: загружаем…</span>';
  if (state.status === "error") {
    const needId = ["scopus_needs_id", "scopus_not_found"].includes(state.error?.code);
    return '<span class="science-stat muted">Scopus: ' + (needId ? '<button type="button" class="mvp-link" data-open-settings>укажите Author ID</button>' : 'недоступен') + '</span>';
  }
  const d = state.data;
  return '<span class="science-stat"><b>' + (d.h_index ?? '—') + '</b> h-index · <b>' + nf(d.documents_count) + '</b> документов · <b>' + nf(d.citations) + '</b> цит. <span class="science-source">Scopus</span></span>';
}

/* Scopus details for the settings block: the Author ID form and works found only in Scopus. */
export function scopusCard(state, confirmedInScopus = null) {
  const idForm = (value = "") => '<form class="auth-form" id="scopusIdForm" novalidate><label class="f"><span>Scopus Author ID</span>' +
    '<input name="scopus" inputmode="numeric" spellcheck="false" placeholder="57190000000" value="' + esc(value) + '">' +
    '<small>Число из адреса вашей страницы в Scopus (…authorId=<b>57190000000</b>). Можно вставить ссылку целиком.</small></label>' +
    '<button class="btn btn-ghost btn-sm" type="submit">Сохранить</button></form>';
  if (!state || state.status === "loading") return '<p class="small muted" role="status">Загружаем данные Scopus…</p>';
  if (state.status === "error") {
    const needId = ["scopus_needs_id", "scopus_not_found"].includes(state.error?.code);
    return '<p class="small muted">' + esc(profileErrorMessage(state.error, "ru")) + '</p>' + (needId ? idForm(state.authorId || "") : '');
  }
  const d = state.data;
  return '<p class="small muted">Scopus (Elsevier): ' + (d.author_id ? 'профиль <a href="https://www.scopus.com/authid/detail.uri?authorId=' + encodeURIComponent(d.author_id) + '" target="_blank" rel="noopener">' + esc(d.author_id) + ' ↗</a>. '
      : 'документы, где у автора указан ваш ORCID ' + esc(d.orcid || '') + '. ') +
    (d.h_index_computed ? 'h-index посчитан по цитированиям ваших документов; в профиле Scopus может отличаться на 1–2. ' : '') +
    (confirmedInScopus != null ? 'Из ваших работ в Scopus: ' + nf(confirmedInScopus) + '. ' : '') +
    'Видите только вы, на публичной странице и в выгрузке этого нет.</p>' +
    (state.onlyInScopus?.length ? '<details><summary>В Scopus, но не найдены в OpenAlex: ' + nf(state.onlyInScopus.length) + '</summary><ul class="science-plain">' +
      state.onlyInScopus.slice(0, 100).map(x => '<li>' + esc(x.title || "Без названия") + ' <span class="small muted">' + [x.year, x.source_title].filter(Boolean).map(esc).join(' · ') + '</span></li>').join("") + '</ul></details>' : '') +
    '<details><summary>' + (d.author_id ? 'Не тот профиль Scopus?' : 'Указать Scopus Author ID') + '</summary>' + idForm(d.author_id || '') + '</details>';
}

export function createSciencePage({ view, store }) {
  let revision = 0;
  const userId = () => store.load().user?.id;

  let startInSettings = false;
  async function vScience({ settings = false } = {}) {
    startInSettings = settings;
    const ticket = ++revision, uid = userId();
    view.innerHTML = '<p class="lead" role="status">Загружаем научный профиль…</p>';
    let profile;
    try { profile = await getScientistProfile(uid); }
    catch (error) { if (ticket === revision) failed(error); return; }
    if (ticket !== revision) return;
    if (!profile?.openalex_author_ids?.length) vFind(profile); else vWorks(profile);
  }

  function failed(error) {
    view.innerHTML = '<h1>Моя наука</h1><p class="err" role="alert">' + esc(errorText(error)) + '</p><button class="btn btn-ghost" id="scienceRetry">Повторить</button>';
    view.querySelector("#scienceRetry").onclick = vScience;
  }

  async function vFind(profile) {
    let orcid = profile?.orcid || "";
    if (!orcid) { try { orcid = (await getProfile(userId()))?.orcid || ""; } catch { /* the field just stays empty */ } }
    // The ORCID typed in the h-index block on the public page, before sign-up.
    if (!orcid) { try { orcid = localStorage.getItem("core-science-orcid") || ""; } catch { /* stays empty */ } }
    view.innerHTML = '<span class="kicker">Моя наука</span><h1>Найдите себя в OpenAlex</h1>' +
      '<p class="lead">По ORCID — точно. По ФИО покажем похожих авторов: отметьте все записи, которые ваши.</p>' +
      '<form class="card auth-profile science-search" id="scienceSearch"><label class="f"><span>ORCID</span><input name="orcid" placeholder="0000-0000-0000-0000" value="' + esc(orcid) + '" autocomplete="off"></label>' +
      '<label class="f"><span>или ФИО, как в публикациях</span><input name="name" placeholder="Shukurov Bakhtiyor" autocomplete="name"></label>' +
      '<button class="btn btn-primary" type="submit">Найти</button><p class="auth-message" role="status" aria-live="polite" id="scienceSearchMessage"></p></form>' +
      '<div id="scienceCandidates"></div>';
    const form = view.querySelector("#scienceSearch"), message = view.querySelector("#scienceSearchMessage");
    form.onsubmit = async event => {
      event.preventDefault();
      const orcid = form.orcid.value.trim(), name = form.name.value.trim(), ticket = revision;
      message.textContent = "Ищем в OpenAlex…"; form.querySelector("button").disabled = true;
      try {
        const { candidates } = await searchAuthor({ orcid, name: orcid ? "" : name });
        if (ticket !== revision) return;
        message.textContent = candidates.length ? "" : "Никого не нашли. Проверьте ORCID или напишите ФИО латиницей, как в статьях.";
        renderCandidates(candidates, orcid);
      } catch (error) { message.textContent = profileErrorMessage(error, "ru"); }
      finally { form.querySelector("button").disabled = false; }
    };
    // With a known ORCID there is nothing to type: search at once.
    if (orcid) form.requestSubmit();
  }

  function renderCandidates(candidates, orcid) {
    const box = view.querySelector("#scienceCandidates");
    if (!candidates.length) { box.innerHTML = ""; return; }
    box.innerHTML = '<section class="card auth-profile"><h2>Это вы?</h2><p class="small muted">У одного человека в OpenAlex бывает несколько записей — отметьте все свои.</p>' +
      '<div class="science-candidates">' + candidates.map(candidateCard).join("") + '</div>' +
      '<button type="button" class="btn btn-primary" id="scienceChoose" disabled>Это я — показать работы</button><p class="auth-message" role="status" id="scienceChooseMessage"></p></section>';
    const button = box.querySelector("#scienceChoose");
    const chosen = () => [...box.querySelectorAll('input[name="author"]:checked')].map(i => i.value);
    if (candidates.length === 1) { box.querySelector('input[name="author"]').checked = true; }
    button.disabled = !chosen().length;
    box.onchange = () => { button.disabled = !chosen().length; };
    button.onclick = async () => {
      button.disabled = true;
      const ids = chosen().slice(0, 5);
      const orcidValue = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/i.test(orcid) ? orcid.toUpperCase() : candidates.find(c => ids.includes(c.id) && c.orcid)?.orcid || null;
      try { const profile = await saveScientistProfile(userId(), { openalex_author_ids: ids, orcid: orcidValue }); vWorks(profile); }
      catch (error) { box.querySelector("#scienceChooseMessage").textContent = errorText(error); button.disabled = false; }
    };
  }

  async function vWorks(profile) {
    const ticket = ++revision, uid = userId();
    view.innerHTML = '<div class="science-head"><h1>' + esc(store.load().user?.name || "Моя наука") + '</h1></div><p class="lead" role="status">Загружаем работы из OpenAlex…</p>';
    let live, saved;
    try { [live, saved] = await Promise.all([fetchAuthorWorks(profile.openalex_author_ids), listScientistWorks(uid)]); }
    catch (error) { if (ticket === revision) failed(error); return; }
    if (ticket !== revision) return;
    const decisions = new Map(saved.map(row => [row.openalex_work_id, row]));
    const works = live.works.sort((a, b) => (b.year || 0) - (a.year || 0) || (b.cited_by_count || 0) - (a.cited_by_count || 0));
    let filter = decisions.size ? "all" : "undecided", shown = PAGE;
    let scopus = { status: "loading" }, inScopus = new Map();
    // Interests: saved list (profile.interests) or OpenAlex topics; "For you" is recomputed when they change.
    const interests = { saved: profile.interests ?? null, auto: null, recs: undefined };
    let recsTicket = 0;
    const loadRecs = async () => {
      const list = effectiveInterests(interests.saved, interests.auto), mine = ++recsTicket;
      interests.recs = undefined;
      if (!list.length) return;
      const [rows] = await Promise.all([loadCatalogRows()]);
      const recs = await recommendDatasets(list, SITE_ROOT, rows).catch(() => null);
      if (ticket !== revision || mine !== recsTicket) return;
      interests.recs = recs; draw();
    };
    const saveInterests = async list => {
      try { profile = await saveScientistProfile(uid, { interests: list }); interests.saved = profile.interests ?? null; draw(); loadRecs(); }
      catch (error) { message(errorText(error)); }
    };
    fetchAuthorTopics(profile.openalex_author_ids).then(auto => { interests.auto = auto; }, () => { interests.auto = []; })
      .then(() => { if (ticket !== revision) return; draw(); loadRecs(); });
    const loadScopus = () => {
      scopus = { status: "loading", authorId: profile.scopus_author_id || "" };
      fetchScopusMetrics().then(data => {
        if (ticket !== revision) return;
        const m = matchScopus(works, data);
        inScopus = m.matched; scopus = { status: "ready", data, onlyInScopus: m.onlyInScopus };
        draw();
      }).catch(error => { if (ticket !== revision) return; scopus = { status: "error", error, authorId: profile.scopus_author_id || "" }; draw(); });
    };

    let affiliation = "", mode = startInSettings ? "settings" : "works";
    const orgName = store.load().user?.org || "";
    const setMode = next => {
      mode = next;
      // Same screen, no reload: only the address changes, so the menu link and a page refresh land here.
      try { history.replaceState(null, "", "#profile/science" + (mode === "settings" ? "/settings" : "")); } catch { /* address stays */ }
      draw(); window.scrollTo?.(0, 0);
    };
    const draw = () => {
      const s = summaryOf(works, decisions), list = filterWorks(works, decisions, filter, inScopus, affiliation);
      const confirmedInScopus = scopus.status === "ready" ? works.filter(w => inScopus.has(w.id) && decisions.get(w.id)?.status === "confirmed").length : null;
      const affs = affiliationsOf(works, decisions);
      const count = key => filterWorks(works, decisions, key, inScopus).length;
      const tabs = [["all", "Все", works.length], ["undecided", "Не разобраны", s.undecided], ["confirmed", "Мои", s.count], ["rejected", "Не мои", count("rejected")], ...(inScopus.size ? [["scopus", "В Scopus", count("scopus")]] : [])]
        .filter(([key, , n]) => n || key === "all" || key === filter);
      const name = store.load().user?.name || "";
      const who = [orgName, profile.orcid ? 'ORCID ' + profile.orcid : ''].filter(Boolean).map(esc).join(' · ');
      const head = '<div class="science-head"><div><h1>' + esc(name || "Моя наука") + '</h1>' + (who ? '<p class="science-who">' + who + '</p>' : '') + '</div>' +
        (mode === "works" ? '<button type="button" class="btn btn-ghost btn-sm" data-open-settings>Настройки</button>' : '<button type="button" class="btn btn-ghost btn-sm" data-close-settings>← К работам</button>') + '</div>' +
        '<div class="science-stats"><span class="science-stat"><b>' + (s.count ? s.h : '—') + '</b> h-index · <b>' + nf(s.count) + '</b> работ · <b>' + nf(s.citations) + '</b> цит. <span class="science-source">OpenAlex</span></span>' + scopusLine(scopus) + '</div>' +
        '<p class="small muted science-note">' + (s.count ? 'По работам, отмеченным «Моя». ' : '') + esc(H_INDEX_NOTE.ru) + '</p>' +
        '<p class="auth-message" role="status" aria-live="polite" id="scienceMessage"></p>';
      if (mode === "settings") {
        view.innerHTML = head + '<div class="science-settings">' +
          '<section class="science-block"><h2>Публичный профиль</h2><label class="check"><input type="checkbox" id="sciencePublic"' + (profile.is_public ? ' checked' : '') + '> Показывать мой профиль публично</label>' +
          '<p class="small muted">По умолчанию профиль виден только вам. Публично — имя, вуз, h-index по OpenAlex и подтверждённые работы, без e-mail.' +
            (profile.is_public ? ' <a href="' + new URL("../../../scientist.html?id=" + encodeURIComponent(profile.user_id), import.meta.url).href + '" target="_blank" rel="noopener">Открыть публичную страницу ↗</a>' : '') + '</p></section>' +
          '<section class="science-block"><h2>Scopus</h2>' + scopusCard(scopus, confirmedInScopus) + '</section>' +
          '<section class="science-block" id="scienceAffFix"><h2>Если вуза нет в статье</h2><ol class="small"><li>Добавьте вуз в ORCID (раздел Employment) — новые публикации свяжутся с ним.</li><li>Попросите издателя исправить аффилиацию в статье.</li><li>Сообщите об ошибке в OpenAlex через форму на openalex.org.</li></ol></section>' +
          '<section class="science-block"><h2>Данные</h2><div class="saved-actions"><button type="button" class="btn btn-ghost btn-sm" id="scienceCsv"' + (s.count ? '' : ' disabled') + '>Скачать мои работы (CSV)</button><button type="button" class="mvp-link" id="scienceChange">Сменить записи OpenAlex</button></div></section>' +
          '</div>';
        bind(list); return;
      }
      // What needs the scientist's action: at most two lines, none when all is done.
      const todo = [];
      if (s.undecided) todo.push('<li><span>' + (decisions.size ? 'Новых работ не разобрано: ' : 'Отметьте свои работы — по ним считается h-index. Не разобрано: ') + '<b>' + nf(s.undecided) + '</b></span>' +
        '<span class="science-todo-actions"><button type="button" class="btn btn-sm btn-primary" id="scienceAll">Все мои</button><button type="button" class="mvp-link" data-filter="undecided">Разобрать по одной</button></span></li>');
      if (orgName && live.organization_known && s.count && !works.some(w => w.has_my_org === true && decisions.get(w.id)?.status !== "rejected"))
        todo.push('<li><span>Вашего вуза (' + esc(orgName) + ') нет ни в одной работе в OpenAlex</span><span class="science-todo-actions"><button type="button" class="mvp-link" data-open-settings="scienceAffFix">Как исправить</button></span></li>');
      const affSelect = affs.length > 1 ? '<select class="science-aff" id="scienceAff" aria-label="Вуз в статье"><option value="">Все вузы</option>' +
        affs.map(([n, c]) => '<option value="' + esc(n) + '"' + (affiliation === n ? ' selected' : '') + '>' + esc(n) + ' · ' + nf(c) + '</option>').join("") + '</select>' : '';
      view.innerHTML = head + (todo.length ? '<ul class="science-todo">' + todo.join("") + '</ul>' : '') +
        '<div class="science-layout"><section class="science-main"><div class="science-works-head"><div class="science-tabs" role="group" aria-label="Фильтр работ">' +
          tabs.map(([key, label, n]) => '<button type="button" class="science-tab' + (filter === key ? ' is-on' : '') + '" data-filter="' + key + '" aria-pressed="' + (filter === key) + '">' + label + ' <span>' + nf(n) + '</span></button>').join("") + '</div>' + affSelect + '</div>' +
          (live.truncated ? '<p class="small muted">Показаны первые 2000 работ.</p>' : '') +
          (list.length ? '<ul class="science-works">' + list.slice(0, shown).map(w => workItem(w, decisions.get(w.id), inScopus.get(w.id))).join("") + '</ul>' : '<p class="small muted">В этом списке пусто.</p>') +
          (list.length > shown ? '<button type="button" class="btn btn-ghost btn-sm" id="scienceMore">Показать ещё ' + nf(Math.min(PAGE, list.length - shown)) + '</button>' : '') + '</section>' +
        '<aside class="science-aside">' + interestsCard(interests) + '</aside></div>';
      bind(list);
    };

    const message = text => { const node = view.querySelector("#scienceMessage"); if (node) node.textContent = text; };
    const decide = async (items, status) => {
      try { for (const row of await decideWorks(uid, items, status)) decisions.set(row.openalex_work_id, row); draw(); }
      catch (error) { message(errorText(error)); }
    };
    function bind(list) {
      view.querySelectorAll("[data-filter]").forEach(b => { b.onclick = () => { filter = b.dataset.filter; shown = PAGE; draw(); }; });
      const aff = view.querySelector("#scienceAff");
      if (aff) aff.onchange = () => { affiliation = aff.value; shown = PAGE; draw(); };
      view.querySelectorAll("[data-open-settings]").forEach(b => { b.onclick = () => { setMode("settings"); if (b.dataset.openSettings) view.querySelector("#" + b.dataset.openSettings)?.scrollIntoView({ block: "start" }); }; });
      view.querySelector("[data-close-settings]")?.addEventListener("click", () => setMode("works"));
      view.querySelector("#scienceMore")?.addEventListener("click", () => { shown += PAGE; draw(); });
      view.querySelector("#scienceAll")?.addEventListener("click", async () => {
        await decide(works.filter(w => !decisions.has(w.id)), "confirmed");
        if (filter === "undecided" && !filterWorks(works, decisions, filter).length) { filter = "confirmed"; draw(); }
      });
      view.querySelector("#scienceChange")?.addEventListener("click", () => vFind(profile));
      const current = () => effectiveInterests(interests.saved, interests.auto);
      view.querySelectorAll("[data-interest-remove]").forEach(button => {
        button.onclick = () => saveInterests(current().filter((_, i) => i !== Number(button.dataset.interestRemove)));
      });
      view.querySelector("#scienceInterestAdd")?.addEventListener("submit", event => {
        event.preventDefault();
        const next = addInterest(current(), event.currentTarget.interest.value);
        if (next !== current()) saveInterests(next);
      });
      view.querySelector("#scienceInterestReset")?.addEventListener("click", () => saveInterests(null));
      view.querySelector("#scopusIdForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        const id = scopusAuthorId(event.currentTarget.scopus.value);
        if (!id) { message("Scopus Author ID — это число из 6–14 цифр."); return; }
        try { profile = await saveScientistProfile(uid, { scopus_author_id: id }); loadScopus(); draw(); }
        catch (error) { message(errorText(error)); }
      });
      const csv = view.querySelector("#scienceCsv");
      if (csv) csv.onclick = () => {
        const rows = works.filter(w => decisions.get(w.id)?.status === "confirmed");
        const url = URL.createObjectURL(new Blob([worksCsv(rows)], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a"); a.href = url; a.download = "core-works.csv"; document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
      const pub = view.querySelector("#sciencePublic");
      if (pub) pub.onchange = async event => {
        const box = event.currentTarget; box.disabled = true;
        try { profile = await saveScientistProfile(uid, { is_public: box.checked }); draw(); }
        catch (error) { box.checked = !box.checked; box.disabled = false; message(errorText(error)); }
      };
      view.querySelectorAll(".science-works [data-decide]").forEach(button => {
        button.onclick = () => {
          const work = works.find(w => w.id === button.closest("[data-work]").dataset.work);
          if (work) decide([work], button.dataset.decide);
        };
      });
    }
    loadScopus();
    draw();
  }

  return { vScience, cancel: () => { revision++; } };
}
