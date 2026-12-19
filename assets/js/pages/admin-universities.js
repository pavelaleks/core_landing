import { normalizeOrcid, orcidValid } from "../api/doi.js";
import { esc } from "../ui/format.js";

const universityList = "#universities";
const maxImport = 200;
const lookupBatchSize = 50;
const universityUrl = id => universityList + "/" + encodeURIComponent(id);
const backLink = '<a href="#universities" class="mvp-link">← Все вузы</a>';

function formValues(form) {
  return Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
}

function status(output, message, error = false) {
  output.textContent = message;
  output.classList.toggle("err", error);
}

async function callUniversityFunction(client, body) {
  const { data, error } = await client.functions.invoke("university-admin", { body });
  if (!error) return data;
  const details = await error.context?.json?.().catch(() => null);
  if (typeof details?.message === "string") {
    throw Object.assign(new Error(details.message), { code: details.error });
  }
  throw error;
}

export function readOrcidList(value) {
  const unique = new Set(), invalid = [];
  let duplicateCount = 0;
  for (const token of value.trim().split(/[\s,;]+/).filter(Boolean)) {
    let orcid = normalizeOrcid(token).replace(/\/$/, "");
    if (/^\d{15}[\dX]$/.test(orcid)) orcid = orcid.match(/.{4}/g).join("-");
    if (!orcidValid(orcid)) invalid.push(token);
    else if (unique.has(orcid)) duplicateCount++;
    else unique.add(orcid);
  }
  return { orcids: [...unique], invalid, duplicateCount };
}

async function showUniversities(root, rpc) {
  const rows = await rpc("core_admin_universities");
  root.innerHTML = '<div class="adm-university-toolbar"><h2>Вузы</h2>' +
    '<a class="btn btn-primary" href="#universities/new">Добавить вуз</a></div>' +
    '<label class="adm-university-search"><span>Поиск вузов</span><input class="adm-search" type="search" placeholder="Название, страна или ID"></label>' +
    '<p class="small muted" role="status"></p><div class="adm-university-results adm-wrap"></div>';
  const search = root.querySelector("input");
  const count = root.querySelector('[role="status"]');
  const results = root.querySelector(".adm-university-results");
  function filter() {
    const query = search.value.trim().toLowerCase();
    const shown = rows.filter(row => [row.name, row.country, row.id].some(value => String(value ?? "").toLowerCase().includes(query)));
    count.textContent = "Показано " + shown.length + " из " + rows.length;
    results.innerHTML = shown.length ? '<table class="adm-table adm-university-table"><thead><tr><th>Название</th><th>Страна</th><th>Личный кабинет</th></tr></thead><tbody>' +
      shown.map(row => '<tr><td><a class="mvp-link" href="' + esc(universityUrl(row.id)) + '">' + esc(row.name) + '</a></td><td>' + esc(row.country || "—") +
        '</td><td>' + (row.cabinet_id ? "Подключён" : "Ожидает подключения") + '</td></tr>').join("") + '</tbody></table>' :
      '<p class="muted">Вузы не найдены.</p>';
  }
  search.addEventListener("input", filter);
  filter();
}

function showUniversityForm(root, rpc, errorText) {
  root.innerHTML = backLink + '<h2>Добавить вуз</h2><form class="adm-university-form">' +
    '<label>Официальное название<input name="name" required maxlength="200"></label>' +
    '<label>Тип вуза<select name="kind" required><option value="state">Государственный</option><option value="private">Частный</option></select></label>' +
    '<label>Страна (код)<input name="country" maxlength="2" pattern="[A-Za-z]{2}" placeholder="UZ"></label>' +
    '<label>Краткое название<input name="short_name" maxlength="120"></label>' +
    '<label>Регион<input name="region" maxlength="120"></label><p class="small" role="status"></p>' +
    '<div><button class="btn btn-primary" type="submit">Создать вуз</button></div></form>';
  const form = root.querySelector("form");
  const output = form.querySelector('[role="status"]');
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const { name, kind, country, short_name, region } = formValues(form);
    if (!name) {
      status(output, "Укажите официальное название вуза.", true);
      return;
    }
    const button = form.querySelector("button");
    button.disabled = true;
    status(output, "Сохраняем вуз…");
    try {
      const id = await rpc("core_admin_university_create", {
        p_name: name, p_country: country.toUpperCase() || null, p_kind: kind,
        p_short_name: short_name || null, p_region: region || null,
      });
      if (root.isConnected) location.hash = universityUrl(id);
    } catch (error) {
      status(output, errorText(error), true);
    } finally {
      button.disabled = false;
    }
  });
}

function drawLeaders(root, leaders) {
  root.innerHTML = leaders.length ? '<div class="adm-wrap"><table class="adm-table adm-university-table"><thead><tr><th>ФИО</th><th>Рабочий email</th><th>Должность</th><th>Статус</th></tr></thead><tbody>' +
    leaders.map(leader => '<tr><td>' + esc(leader.full_name || "—") + '</td><td>' + esc(leader.email || "—") + '</td><td>' + esc(leader.job_title || "—") +
      '</td><td>' + (leader.pending ? (leader.sent_at ? "Приглашён" : "Ожидает отправки") : "Доступ открыт") + '</td></tr>').join("") + '</tbody></table></div>' : "";
}

function drawPeople(root, people) {
  root.innerHTML = people.length ? '<div class="adm-wrap"><table class="adm-table adm-university-table"><thead><tr><th>ФИО</th><th>ORCID</th><th>Действие</th></tr></thead><tbody>' +
    people.map(person => '<tr><td>' + esc(person.full_name || person.orcid || "—") + '</td><td>' + (person.orcid ?
      '<a class="mvp-link" href="https://orcid.org/' + esc(encodeURIComponent(person.orcid)) + '" target="_blank" rel="noopener">' + esc(person.orcid) + '</a>' : "—") +
      '</td><td><button class="btn btn-ghost btn-sm" type="button" data-edit-person="' + esc(person.id) + '">Изменить ФИО</button></td></tr>').join("") +
    '</tbody></table></div>' : '<p class="small muted">Учёные пока не добавлены.</p>';
}

function bindPersonEditor(list, editor, peopleById, { organizationId, rpc, errorText }, refresh) {
  const form = editor.querySelector("form");
  const input = form.elements.full_name;
  const save = form.querySelector('[type="submit"]');
  const cancel = form.querySelector('[type="button"]');
  const output = form.querySelector('[role="status"]');
  let editingId = null, saving = false;

  list.addEventListener("click", event => {
    const person = peopleById.get(event.target.closest("[data-edit-person]")?.dataset.editPerson);
    if (saving || !person) return;
    editingId = person.id;
    input.value = person.full_name || "";
    editor.querySelector("[data-person-orcid]").textContent = person.orcid || "";
    status(output, "");
    editor.hidden = false;
    input.focus();
  });
  cancel.addEventListener("click", () => {
    editor.hidden = true;
    editingId = null;
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (saving || !editingId) return;
    const name = input.value.trim();
    if (!name) {
      status(output, "Укажите ФИО учёного.", true);
      return;
    }
    saving = save.disabled = cancel.disabled = input.readOnly = true;
    status(output, "Сохраняем ФИО…");
    try {
      await rpc("core_admin_university_rename_person", {
        p_organization_id: organizationId, p_person_id: editingId, p_full_name: name,
      });
      status(output, "ФИО сохранено.");
      await refresh().catch(() => status(output, "ФИО сохранено. Обновите карточку, чтобы увидеть его в списке."));
    } catch (error) {
      status(output, errorText(error), true);
    } finally {
      saving = save.disabled = cancel.disabled = input.readOnly = false;
    }
  });
}

function bindLeaderForm(form, context, refresh) {
  const { organizationId, client, errorText } = context;
  const button = form.querySelector("button");
  const hint = form.querySelector("[data-invite-hint]");
  const output = form.querySelector('[role="status"]');
  let saving = false;
  const canSend = ({ full_name, email, job_title }) => full_name && job_title && form.elements.email.validity.valid && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);
  function updateButton() {
    const values = formValues(form);
    const ready = canSend(values);
    button.disabled = saving || !ready;
    hint.textContent = ready ? "" : "Укажите ФИО, корректный рабочий email и должность.";
  }
  form.addEventListener("input", updateButton);
  updateButton();
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const values = formValues(form);
    if (saving || !canSend(values)) return;
    saving = true;
    updateButton();
    status(output, "Отправляем приглашение…");
    try {
      await callUniversityFunction(client, { action: "invite", organization_id: organizationId, ...values });
      form.reset();
      status(output, "Приглашение отправлено на " + values.email + ".");
      await refresh().catch(() => status(output, "Приглашение отправлено. Обновите карточку, чтобы увидеть его статус."));
    } catch (error) {
      status(output, errorText(error), true);
    } finally {
      saving = false;
      updateButton();
    }
  });
}

function isOrcidLookupUnavailable(error) {
  return error?.code === "openalex_unavailable" || ["FunctionsFetchError", "AbortError", "TimeoutError"].includes(error?.name);
}

function bindOrcidForm(form, context, known, refresh) {
  const { organizationId, rpc, client, errorText } = context;
  const input = form.elements.orcids;
  const checkButton = form.querySelector('[value="preview"]');
  const importButton = form.querySelector('[value="import"]');
  const preview = form.querySelector("[data-orcid-preview]");
  const output = form.querySelector('[role="status"]');
  let prepared = [], busy = false;
  function updateButtons() {
    checkButton.disabled = busy || !input.value.trim();
    importButton.disabled = busy || !prepared.length;
    importButton.hidden = !prepared.length;
    importButton.textContent = `Добавить в вуз (${prepared.length})`;
    input.readOnly = busy;
  }
  input.addEventListener("input", () => {
    prepared = [];
    preview.replaceChildren();
    status(output, "");
    updateButtons();
  });

  async function checkList() {
    prepared = [];
    preview.replaceChildren();
    const { orcids, invalid, duplicateCount } = readOrcidList(input.value);
    if (orcids.length > maxImport) throw new Error(`В одной загрузке может быть до ${maxImport} разных ORCID.`);
    const toImport = orcids.filter(orcid => !known.get(orcid));
    const names = new Map();
    let lookupFailed = false;
    for (let offset = 0; offset < toImport.length; offset += lookupBatchSize) {
      try {
        const { people } = await callUniversityFunction(client, { action: "lookup_orcids", orcids: toImport.slice(offset, offset + lookupBatchSize) });
        for (const { orcid, full_name } of people) names.set(orcid, full_name);
      } catch (error) {
        if (!isOrcidLookupUnavailable(error)) throw error;
        lookupFailed = true;
        break;
      }
    }
    prepared = toImport.map(orcid => ({ orcid, full_name: names.get(orcid) || null }));
    const indexByOrcid = new Map(prepared.map((person, index) => [person.orcid, index]));
    preview.innerHTML = '<ul class="adm-orcid-preview">' + orcids.map(orcid => '<li><code>' + esc(orcid) + '</code> — ' +
      (known.get(orcid) ? "Уже в списке вуза" : '<label>ФИО <input data-orcid-name="' + indexByOrcid.get(orcid) +
        '" maxlength="200" value="' + esc(names.get(orcid) || "") + '" placeholder="ФИО пока неизвестно"></label>') + '</li>').join("") +
      invalid.map(token => '<li class="err"><code>' + esc(token) + '</code> — Некорректный ORCID</li>').join("") + '</ul>';
    const summary = `К добавлению или заполнению ФИО — ${prepared.length}. Повторов — ${duplicateCount}. Некорректных — ${invalid.length}.`;
    status(output, summary + (lookupFailed ? " Поиск имён сейчас недоступен. Можно добавить номера и заполнить ФИО позже." : ""));
  }

  async function saveList() {
    for (const field of preview.querySelectorAll("[data-orcid-name]")) {
      prepared[Number(field.dataset.orcidName)].full_name = field.value.trim() || null;
    }
    const result = await rpc("core_admin_university_import", { p_organization_id: organizationId, p_people: prepared });
    for (const person of prepared) known.set(person.orcid, person.full_name);
    prepared = [];
    preview.replaceChildren();
    input.value = "";
    const summary = `Новых карточек — ${result.created}. Привязано существующих — ${result.linked}. Уже в списке — ${result.already_linked}.`;
    status(output, summary);
    await refresh().catch(() => status(output, summary + " Обновите карточку, чтобы увидеть новый список."));
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    const importing = event.submitter === importButton;
    if (importing ? !prepared.length : !input.value.trim()) return;
    busy = true;
    updateButtons();
    status(output, importing ? "Добавляем учёных в вуз…" : "Проверяем список ORCID…");
    try {
      if (importing) await saveList();
      else await checkList();
    } catch (error) {
      status(output, errorText(error), true);
    } finally {
      busy = false;
      updateButtons();
    }
  });
  updateButtons();
}

async function showUniversityCard(root, context) {
  const { organizationId, rpc } = context;
  const load = () => rpc("core_admin_university", { p_organization_id: organizationId });
  const { university, leaders, people } = await load();
  root.innerHTML = backLink + '<h2>' + esc(university.name) + '</h2><p class="small muted">' + esc(university.id) +
    (university.country ? ' · ' + esc(university.country) : "") + ' · <span data-cabinet-state></span></p>' +
    '<section class="adm-university-section"><h3>Руководители</h3><div data-leaders></div>' +
    '<form class="adm-university-form" data-leader-form><label>ФИО<input name="full_name" maxlength="200" autocomplete="name" required></label>' +
    '<label>Рабочий email<input name="email" type="email" maxlength="254" autocomplete="email" required></label>' +
    '<label>Должность<input name="job_title" maxlength="200" autocomplete="organization-title" required></label>' +
    '<p class="small muted">Роль в личном кабинете — «Руководство».</p><div><button class="btn btn-primary" type="submit" disabled>Отправить приглашение</button></div>' +
    '<p class="small muted" data-invite-hint></p><p class="small" role="status"></p></form></section>' +
    '<section class="adm-university-section"><h3>Учёные</h3><div data-people></div>' +
    '<div data-person-editor hidden><form class="adm-university-form"><p class="small muted">ORCID <span data-person-orcid></span></p>' +
    '<label>ФИО<input name="full_name" maxlength="200" required></label><p class="small muted">ФИО обновится во всех вузах, к которым привязана карточка.</p>' +
    '<div class="adm-university-actions"><button class="btn btn-primary" type="submit">Сохранить ФИО</button>' +
    '<button class="btn btn-ghost" type="button">Закрыть</button></div><p class="small" role="status"></p></form></div>' +
    '<form class="adm-university-form" data-orcid-form><label>Список ORCID<textarea name="orcids" rows="5" maxlength="20000" placeholder="0000-0002-1825-0097"></textarea></label>' +
    '<p class="small muted">Можно вставить номера или ссылки ORCID. За один раз — до ' + maxImport + ' разных номеров.</p>' +
    '<div data-orcid-preview></div><p class="small" role="status"></p><div class="adm-university-actions">' +
    '<button class="btn btn-ghost" type="submit" value="preview">Проверить список</button>' +
    '<button class="btn btn-primary" type="submit" value="import" hidden>Добавить в вуз</button></div></form></section>';
  const leadersList = root.querySelector("[data-leaders]");
  const peopleList = root.querySelector("[data-people]");
  const peopleById = new Map(), known = new Map();
  const setCabinetState = id => { root.querySelector("[data-cabinet-state]").textContent = id ? "Кабинет подключён" : "Кабинет ожидает подключения"; };
  const render = card => {
    peopleById.clear();
    known.clear();
    for (const person of card.people) {
      peopleById.set(person.id, person);
      known.set(person.orcid, person.full_name);
    }
    drawLeaders(leadersList, card.leaders);
    drawPeople(peopleList, card.people);
    setCabinetState(card.university.cabinet_id);
  };
  render({ university, leaders, people });
  const refresh = async () => render(await load());
  bindPersonEditor(peopleList, root.querySelector("[data-person-editor]"), peopleById, context, refresh);
  bindLeaderForm(root.querySelector("[data-leader-form]"), context, refresh);
  bindOrcidForm(root.querySelector("[data-orcid-form]"), context, known, refresh);
}

export async function mountUniversityAdmin({ root, route, ...context }) {
  root.innerHTML = '<p class="muted" role="status">Загрузка…</p>';
  try {
    if (!route) await showUniversities(root, context.rpc);
    else if (route === "new") showUniversityForm(root, context.rpc, context.errorText);
    else await showUniversityCard(root, { ...context, organizationId: decodeURIComponent(route) });
  } catch (error) {
    root.innerHTML = (route ? backLink : "") + '<p class="err" role="alert">' + esc(context.errorText(error)) + '</p>';
  }
}
