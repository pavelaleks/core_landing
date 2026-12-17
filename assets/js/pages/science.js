import { searchAuthor, fetchAuthorWorks, fetchScopusMetrics, matchScopus, scopusAuthorId, getScientistProfile, saveScientistProfile, listScientistWorks, decideWorks, profileErrorMessage, worksCsv } from "../api/science.js";
import { databaseMessage } from "../api/query.js";
import { getProfile } from "../api/profiles.js";
import { hIndex, H_INDEX_NOTE } from "../lib/h-index.js";
import { esc, nf } from "../ui/format.js";
import { fetchAuthorTopics, effectiveInterests, addInterest, recommendDatasets, interestsCard } from "../ui/science-interests.js";

const SITE_ROOT = new URL("../../../", import.meta.url).href;
let catalogRows = null;
const loadCatalogRows = () => catalogRows ||= fetch(new URL("api/v0/public-catalog.json", SITE_ROOT)).then(r => r.ok ? r.json() : { datasets: [] }).then(d => d.datasets || []).catch(() => { catalogRows = null; return []; });

/* Cabinet screen #profile/science: find yourself in OpenAlex, confirm works, see h-index and works without your university. */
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

export function filterWorks(works, decisions, filter, inScopus = new Map()) {
  if (filter === "scopus") return works.filter(w => inScopus.has(w.id) && decisions.get(w.id)?.status !== "rejected");
  if (filter === "undecided") return works.filter(w => !decisions.has(w.id));
  if (filter === "noorg") return works.filter(w => w.has_my_org === false && decisions.get(w.id)?.status !== "rejected");
  if (filter === "confirmed") return works.filter(w => decisions.get(w.id)?.status === "confirmed");
  if (filter === "rejected") return works.filter(w => decisions.get(w.id)?.status === "rejected");
  return works;
}

export function candidateCard(c) {
  return '<label class="science-candidate"><input type="checkbox" name="author" value="' + esc(c.id) + '">' +
    '<span><b>' + esc(c.name) + '</b>' + (c.institution ? ' · ' + esc(c.institution) : '') + '<br><span class="small muted">' +
    nf(c.works_count) + ' работ · h-index ' + (c.h_index ?? '—') + (c.orcid ? ' · ORCID ' + esc(c.orcid) : '') + '</span>' +
    (c.example_title ? '<br><span class="small">Например: «' + esc(c.example_title) + '»</span>' : '') + '</span></label>';
}

export function workItem(w, decision, orgName = "", scopusDoc = null) {
  const status = decision?.status;
  return '<li class="science-work' + (status ? ' is-' + status : '') + '" data-work="' + esc(w.id) + '">' +
    '<div><b>' + esc(w.title || "Без названия") + '</b><br><span class="small muted">' + [w.year, w.source_title, w.issn ? 'ISSN ' + w.issn : '']
      .filter(Boolean).map(esc).join(' · ') + ' · цитирований: ' + nf(w.cited_by_count || 0) +
    (w.doi ? ' · <a href="https://doi.org/' + esc(w.doi) + '" target="_blank" rel="noopener">DOI</a>' : '') + '</span>' +
    (scopusDoc ? '<br><span class="science-scopus">Scopus</span> <span class="small muted">цитирований в Scopus: ' + nf(scopusDoc.cited_by_count || 0) + '</span>' : '') +
    (w.has_my_org === false ? '<br><span class="science-noorg">' + esc(orgName ? "Не указан ваш вуз: " + orgName : "Вуз не указан") + '</span> <span class="small muted">' +
      (w.institutions?.length || w.affiliations?.length ? 'в статье: ' + esc((w.institutions?.length ? w.institutions : w.affiliations).join("; ")) : 'в статье аффилиация не указана') + '</span>' : '') + '</div>' +
    '<div class="science-work-actions"><button type="button" class="btn btn-sm ' + (status === "confirmed" ? 'btn-primary' : 'btn-ghost') + '" data-decide="confirmed" aria-pressed="' + (status === "confirmed") + '">Моя</button>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-decide="rejected" aria-pressed="' + (status === "rejected") + '">Не моя</button></div></li>';
}

/* Scopus card: only the scientist sees it; Scopus data never goes to the public page. */
export function scopusCard(state, confirmedInScopus = null) {
  const head = '<section class="card auth-profile science-scopus-card" id="scienceScopus"><h2>Scopus</h2>';
  const idForm = (value = "") => '<form class="auth-form" id="scopusIdForm" novalidate><label class="f"><span>Scopus Author ID</span>' +
    '<input name="scopus" inputmode="numeric" spellcheck="false" placeholder="57190000000" value="' + esc(value) + '">' +
    '<small>Число из адреса вашей страницы в Scopus (…authorId=<b>57190000000</b>). Можно вставить ссылку целиком.</small></label>' +
    '<button class="btn btn-ghost btn-sm" type="submit">Сохранить</button></form>';
  if (!state || state.status === "loading") return head + '<p class="small muted" role="status">Загружаем данные Scopus…</p></section>';
  if (state.status === "error") {
    const needId = ["scopus_needs_id", "scopus_not_found"].includes(state.error?.code);
    return head + '<p class="small muted">' + esc(profileErrorMessage(state.error, "ru")) + '</p>' + (needId ? idForm(state.authorId || "") : '') + '</section>';
  }
  const d = state.data;
  return head + '<dl class="rating-metrics">' +
    '<div class="rating-metric"><dt>h-index в Scopus</dt><dd>' + (d.h_index ?? '—') + '</dd>' +
      (d.h_index_computed ? '<p class="small muted">Посчитан по цитированиям ваших документов в Scopus; в профиле Scopus может отличаться на 1–2.</p>' : '') + '</div>' +
    '<div class="rating-metric"><dt>Документов в Scopus</dt><dd>' + nf(d.documents_count) + '</dd>' +
      (confirmedInScopus != null ? '<p class="small muted">Из ваших подтверждённых работ в Scopus: ' + nf(confirmedInScopus) + '</p>' : '') + '</div>' +
    '<div class="rating-metric"><dt>Цитирований в Scopus</dt><dd>' + nf(d.citations) + '</dd></div></dl>' +
    '<p class="small muted">По данным Scopus (Elsevier), ' + (d.author_id ? 'профиль <a href="https://www.scopus.com/authid/detail.uri?authorId=' + encodeURIComponent(d.author_id) + '" target="_blank" rel="noopener">' + esc(d.author_id) + ' ↗</a>. '
      : 'документы, где у автора указан ваш ORCID ' + esc(d.orcid || '') + '. Если в Scopus к ORCID привязаны не все статьи, впишите Scopus Author ID ниже. ') +
      'Эти данные видите только вы: на публичной странице и в выгрузке их нет. Работы в Scopus отмечены в списке ниже по DOI.</p>' +
    (state.onlyInScopus?.length ? '<details class="dataset-editor-section"><summary>В Scopus, но не найдены в OpenAlex: ' + nf(state.onlyInScopus.length) + '</summary><div class="rating-details-body"><ul>' +
      state.onlyInScopus.slice(0, 100).map(x => '<li>' + esc(x.title || "Без названия") + ' <span class="small muted">' + [x.year, x.source_title].filter(Boolean).map(esc).join(' · ') + '</span></li>').join("") + '</ul></div></details>' : '') +
    '<details class="dataset-editor-section"><summary>' + (d.author_id ? 'Не тот профиль Scopus?' : 'Указать Scopus Author ID') + '</summary><div class="rating-details-body">' + idForm(d.author_id || '') + '</div></details></section>';
}

export function createSciencePage({ view, store }) {
  let revision = 0;
  const userId = () => store.load().user?.id;

  async function vScience() {
    const ticket = ++revision, uid = userId();
    view.innerHTML = '<p class="lead" role="status">Загружаем научный профиль…</p>';
    let profile;
    try { profile = await getScientistProfile(uid); }
    catch (error) { if (ticket === revision) failed(error); return; }
    if (ticket !== revision) return;
    if (!profile?.openalex_author_ids?.length) vFind(profile); else vWorks(profile);
  }

  function failed(error) {
    view.innerHTML = '<h1>Научный профиль</h1><p class="err" role="alert">' + esc(errorText(error)) + '</p><button class="btn btn-ghost" id="scienceRetry">Повторить</button>';
    view.querySelector("#scienceRetry").onclick = vScience;
  }

  async function vFind(profile) {
    let orcid = profile?.orcid || "";
    if (!orcid) { try { orcid = (await getProfile(userId()))?.orcid || ""; } catch { /* the field just stays empty */ } }
    // The ORCID typed in the h-index block on the public page, before sign-up.
    if (!orcid) { try { orcid = localStorage.getItem("core-science-orcid") || ""; } catch { /* stays empty */ } }
    view.innerHTML = '<span class="kicker">Научный профиль</span><h1>Ваш научный профиль: работы, h-index и статьи, где не указан ваш вуз</h1>' +
      '<p class="lead">Найдите себя в OpenAlex — открытой базе научных работ. Поиск по ORCID точнее; по ФИО покажем похожих авторов, отметьте все записи, которые ваши.</p>' +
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
    view.innerHTML = '<span class="kicker">Научный профиль</span><h1>Мои работы</h1><p class="lead" role="status">Загружаем работы из OpenAlex…</p>';
    let live, saved;
    try { [live, saved] = await Promise.all([fetchAuthorWorks(profile.openalex_author_ids), listScientistWorks(uid)]); }
    catch (error) { if (ticket === revision) failed(error); return; }
    if (ticket !== revision) return;
    const decisions = new Map(saved.map(row => [row.openalex_work_id, row]));
    const works = live.works.sort((a, b) => (b.year || 0) - (a.year || 0) || (b.cited_by_count || 0) - (a.cited_by_count || 0));
    let filter = decisions.size ? "all" : "undecided", shown = PAGE;
    const orgName = store.load().user?.org || "";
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

    const draw = () => {
      const s = summaryOf(works, decisions), list = filterWorks(works, decisions, filter, inScopus);
      const confirmedInScopus = scopus.status === "ready" ? works.filter(w => inScopus.has(w.id) && decisions.get(w.id)?.status === "confirmed").length : null;
      const openalexH = live.authors.map(a => a.h_index).filter(v => v != null);
      view.innerHTML = '<span class="kicker">Научный профиль</span><h1>Мои работы</h1>' +
        '<section class="card auth-profile science-summary"><dl class="rating-metrics">' +
        '<div class="rating-metric"><dt>h-index по OpenAlex</dt><dd>' + (s.count ? s.h : '—') + '</dd><p class="small muted">' + (s.count ? '' : '<b>Отметьте свои работы в списке ниже</b> — h-index посчитается по ним. ') + esc(H_INDEX_NOTE.ru) + ' Считается по работам, которые вы отметили «Моя».' +
          (openalexH.length ? ' В OpenAlex для ваших записей: ' + openalexH.join(", ") + '.' : '') + '</p></div>' +
        '<div class="rating-metric"><dt>Работ</dt><dd>' + nf(s.count) + '</dd>' + (s.undecided ? '<p class="small muted">Ещё не разобрано: ' + nf(s.undecided) + '</p>' : '') + '</div>' +
        '<div class="rating-metric"><dt>Цитирований</dt><dd>' + nf(s.citations) + '</dd></div>' +
        '<div class="rating-metric"><dt>Вуз не указан</dt><dd>' + (live.organization_known ? nf(s.noOrg) : '—') + '</dd>' +
          (live.organization_known ? '<p class="small muted">Сравниваем с вузом из вашего профиля CORE' + (orgName ? ': ' + esc(orgName) : '') + '.</p>'
            : '<p class="small muted">У вашей организации в CORE нет идентификатора OpenAlex — проверить вуз в статьях пока нельзя.</p>') + '</div></dl>' +
        '<div class="saved-actions"><button type="button" class="btn btn-ghost btn-sm" id="scienceCsv"' + (s.count ? '' : ' disabled') + '>Скачать список работ (CSV)</button>' +
        '<button type="button" class="mvp-link" id="scienceChange">Сменить записи OpenAlex</button></div>' +
        '<label class="check science-public"><input type="checkbox" id="sciencePublic"' + (profile.is_public ? ' checked' : '') + '> Показывать мой профиль публично</label>' +
        '<p class="small muted">По умолчанию профиль виден только вам. Публично — имя, вуз, h-index и подтверждённые работы, без e-mail.' +
          (profile.is_public ? ' <a href="' + new URL("../../../scientist.html?id=" + encodeURIComponent(profile.user_id), import.meta.url).href + '" target="_blank" rel="noopener">Открыть публичную страницу ↗</a>' : '') + '</p>' +
        '<p class="auth-message" role="status" aria-live="polite" id="scienceMessage"></p></section>' + interestsCard(interests) + scopusCard(scopus, confirmedInScopus) +
        (s.noOrg ? '<details class="dataset-editor-section science-howto"><summary>Как вернуть вуз в статьи</summary><div class="rating-details-body"><ol>' +
          '<li>Добавьте вуз в ORCID: раздел Employment — так новые публикации будут связаны с ним.</li>' +
          '<li>Сообщите издателю журнала: аффилиацию можно исправить в опубликованной статье.</li>' +
          '<li>Попросите исправить аффилиацию в OpenAlex через их форму обратной связи на openalex.org.</li></ol></div></details>' : '') +
        '<div class="science-filters" role="group" aria-label="Фильтр">' + [["undecided", "Не разобраны"], ["all", "Все"], ["confirmed", "Мои"], ["noorg", "Вуз не указан"], ...(inScopus.size ? [["scopus", "В Scopus"]] : []), ["rejected", "Не мои"]]
          .map(([key, label]) => '<button type="button" class="btn btn-sm ' + (filter === key ? 'btn-primary' : 'btn-ghost') + '" data-filter="' + key + '" aria-pressed="' + (filter === key) + '">' + label + '</button>').join("") +
        (filter !== "rejected" && filter !== "confirmed" && filter !== "scopus" && list.some(w => !decisions.has(w.id)) ? '<button type="button" class="btn btn-sm btn-ghost" id="scienceAll">Все показанные без решения — мои</button>' : '') + '</div>' +
        (live.truncated ? '<p class="small muted">Показаны первые 2000 работ.</p>' : '') +
        (list.length ? '<ul class="science-works">' + list.slice(0, shown).map(w => workItem(w, decisions.get(w.id), orgName, inScopus.get(w.id))).join("") + '</ul>' : '<p class="small muted">В этом списке пусто.</p>') +
        (list.length > shown ? '<button type="button" class="btn btn-ghost" id="scienceMore">Показать ещё</button>' : '');
      bind(list);
    };

    const message = text => { const node = view.querySelector("#scienceMessage"); if (node) node.textContent = text; };
    const decide = async (items, status) => {
      try { for (const row of await decideWorks(uid, items, status)) decisions.set(row.openalex_work_id, row); draw(); }
      catch (error) { message(errorText(error)); }
    };
    function bind(list) {
      view.querySelectorAll("[data-filter]").forEach(b => { b.onclick = () => { filter = b.dataset.filter; shown = PAGE; draw(); }; });
      view.querySelector("#scienceMore")?.addEventListener("click", () => { shown += PAGE; draw(); });
      view.querySelector("#scienceAll")?.addEventListener("click", async () => {
        await decide(list.filter(w => !decisions.has(w.id)), "confirmed");
        if (filter === "undecided" && !filterWorks(works, decisions, filter).length) { filter = "confirmed"; draw(); }
      });
      view.querySelector("#scienceChange").onclick = () => vFind(profile);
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
      view.querySelector("#scienceCsv").onclick = () => {
        const rows = works.filter(w => decisions.get(w.id)?.status === "confirmed");
        const url = URL.createObjectURL(new Blob([worksCsv(rows)], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a"); a.href = url; a.download = "core-works.csv"; document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
      view.querySelector("#sciencePublic").onchange = async event => {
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
