import { listIncomingRequests, listMyAccessRequests, createGrant, respondAccessRequest, updateGrant, deleteGrant, listMyGrants, getGrantedProduct, grantActive, accessRequestStatus, GRANT_LEVELS } from "../api/access.js";
import { PRODUCT_TYPES } from "../api/datasets.js";
import { organizationName, organizationUrl } from "../api/organizations.js";
import { databaseMessage } from "../api/query.js";
import { accessStatusLabel } from "../ui/access-request-form.js";
import { esc, nf } from "../ui/format.js";
import { renderDatasetFiles, bindDatasetFileDownloads } from "../ui/dataset-files.js";
import { datasetUrl } from "../url.js";
import { getCoinSession, publishCoinBalance } from "../api/coin-balance.js";
import { recordDatasetEvent } from "../api/dataset-metrics.js";

const day = value => value ? new Date(value).toLocaleDateString("ru-RU") : "";
const title = value => value?.ru || value?.en || value?.uz || "Без названия";
const term = grant => grant.expires_at ? "до " + day(grant.expires_at) : "без срока";
const expiryInput = value => {
  if (!value) return "";
  const date = new Date(value);
  return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
};
const grantFields = (level = "full", expiresAt = null) => '<label class="f"><span>Что открыть</span><select name="level">' +
  Object.entries(GRANT_LEVELS).map(([value, label]) => '<option value="' + value + '"' + (value === level ? ' selected' : '') + '>' + esc(label) + '</option>').join("") + '</select></label>' +
  '<label class="f"><span>Действует до (пусто — без срока)</span><input type="date" name="expires_on" value="' + esc(expiryInput(expiresAt)) + '"></label>';
const badge = request => '<span class="access-request-status is-' + accessRequestStatus(request) + '">' + esc(accessStatusLabel(request)) + '</span>';
const safeMessage = error => ["unavailable", "invalid_request"].includes(error?.code)
  ? "Запрос уже изменился или недоступен. Обновите список."
  : ["invalid_level", "invalid_expiry", "invalid_decision"].includes(error?.code) || ["level", "date"].includes(error?.message) ? "Проверьте уровень и дату доступа." : databaseMessage(error);

export function grantUrl(store, grantId) { return store.cabinetUrl("#grant/" + encodeURIComponent(grantId)); }

export function grantSummary(grant, store) {
  const active = grantActive(grant);
  return '<li class="access-grant"><span class="dataset-status">' + esc(GRANT_LEVELS[grant.level] || grant.level) + ' · ' + esc(term(grant)) + (active ? '' : ' · срок истёк') + '</span>' +
    '<div class="access-inbox-actions"><button type="button" class="mvp-link" data-copy-grant="' + esc(grantUrl(store, grant.id)) + '">Скопировать ссылку</button>' +
    '<button type="button" class="mvp-link" data-delete-grant="' + esc(grant.id) + '" data-request-id="' + esc(grant.request_id || "") + '">Отозвать</button></div>' +
    '<details class="access-inbox-settings"><summary>' + (active ? 'Изменить доступ' : 'Продлить доступ') + '</summary><form class="access-grant-form" data-update-grant="' + esc(grant.id) + '" data-request-id="' + esc(grant.request_id || "") + '">' +
    grantFields(grant.level, grant.expires_at) + '<button class="btn btn-primary btn-sm" type="submit">' + (active ? 'Сохранить' : 'Продлить') + '</button></form></details></li>';
}

export function requestCard(request, grants = [], store) {
  const own = grants.filter(grant => grant.request_id === request.id);
  if (request.grant_id && !own.some(grant => grant.id === request.grant_id)) own.unshift({ id: request.grant_id, request_id: request.id, level: request.level, expires_at: request.expires_at });
  const status = request.effective_status || request.status || (own.length ? grantActive(own[0]) ? "approved" : "expired" : "pending");
  const effective = { ...request, effective_status: status };
  const who = request.name || (request.requester_id ? request.contact || "Пользователь" : "Анонимный запрос");
  const initials = who.split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase();
  const grantForm = status === "pending" && request.requester_id
    ? '<form class="access-inbox-approval" data-grant-form="' + esc(request.id) + '"><button class="btn btn-primary btn-sm" type="submit">Открыть доступ</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-decline-request="' + esc(request.id) + '">Отклонить</button>' +
      '<details class="access-inbox-settings"><summary>Срок и объём доступа</summary><div class="access-inbox-fields">' + grantFields() + '</div></details></form>'
    : status === "pending" && !request.requester_id ? '<p class="small muted">Ответьте по контакту. Персональный доступ доступен после входа получателя.</p><button class="btn btn-ghost btn-sm" type="button" data-decline-request="' + esc(request.id) + '">Закрыть обращение</button>' : '';
  const productTitle = title(request.product?.title || request.title);
  return '<article class="access-inbox-card" data-incoming-request data-request-id="' + esc(request.id) + '" tabindex="-1" aria-labelledby="access-request-name-' + esc(request.id) + '" aria-describedby="access-feedback-' + esc(request.id) + '"><div class="access-inbox-heading"><span class="access-inbox-avatar" aria-hidden="true">' + esc(initials) + '</span><div><h3 id="access-request-name-' + esc(request.id) + '">' + esc(who) + '</h3>' +
    (request.organization_name ? '<p class="small muted">' + esc(request.organization_name) + '</p>' : '') +
    '<p class="small access-inbox-contact">' + esc(request.contact || "") + '</p></div>' + badge(effective) + '</div>' +
    '<p class="access-inbox-product"><a href="' + esc(datasetUrl({ id: request.dataset_id }, "ru")) + '">' + esc(productTitle) + '</a><span class="small muted">' + esc(day(request.created_at)) + '</span></p>' +
    (request.message ? '<details class="access-inbox-message"><summary>Комментарий</summary><p class="dataset-description">' + esc(request.message) + '</p></details>' : '') +
    (request.paid_file_count > 0 ? '<p class="small muted">Получено файлов: ' + nf(request.paid_file_count) + '</p>' : '') +
    (["approved", "expired"].includes(status) && own.length ? '<ul class="access-grants">' + own.map(grant => grantSummary(grant, store)).join("") + '</ul>' : '') + grantForm +
    '<p class="access-inbox-feedback" id="access-feedback-' + esc(request.id) + '" data-access-feedback role="status" aria-live="polite" aria-atomic="true" tabindex="-1"></p></article>';
}

export function receivedGrantRow(grant, store) {
  return '<li class="access-grant"><a href="' + esc(grantUrl(store, grant.grant_id)) + '">' + esc(title(grant.title)) + '</a> <span class="dataset-status">' +
    esc(PRODUCT_TYPES[grant.product_type] || "") + ' · ' + esc(GRANT_LEVELS[grant.level] || grant.level) + ' · ' + esc(term(grant)) + (grant.active ? '' : ' · срок истёк') + '</span></li>';
}

export function myRequestCard(request, store) {
  const status = accessRequestStatus(request);
  return '<article class="access-inbox-card access-my-request"><div class="access-inbox-product"><h3><a href="' + esc(datasetUrl({ id: request.dataset_id }, "ru")) + '">' + esc(title(request.product?.title || request.title)) + '</a></h3>' + badge(request) + '</div>' +
    '<p class="small muted">' + esc(day(request.created_at)) + (status === "approved" ? ' · ' + esc(term(request)) : '') + '</p>' +
    (status === "pending" ? '<p class="small">Автор получил ваш запрос. Ответ появится здесь.</p>' : status === "approved" && request.grant_id
      ? '<a class="btn btn-primary btn-sm" href="' + esc(grantUrl(store, request.grant_id)) + '">Открыть файлы</a>'
      : '<a class="mvp-link" href="' + esc(datasetUrl({ id: request.dataset_id }, "ru")) + '#sheet-access">Запросить снова</a>') + '</article>';
}

export function grantedCard(product) {
  const organization = product.organization || {};
  const orgName = organizationName(organization, "ru");
  const content = product.level === "metadata" ? "Уровень выдачи — только метаинформация: содержимое не входит в выдачу."
    : product.license_id === "metadata-only" ? "Автор опубликовал только описание. Файлы в этом режиме не предоставляются."
      : product.license_id === "open-cc-by-4-0" ? "Автор открыл данные для всех. Файлы доступны в публичной карточке."
        : product.files?.length ? "Доступ привязан к вашему аккаунту и действует до указанного срока или отзыва автором."
          : "Автор пока не добавил файлы для этого уровня доступа.";
  const files = product.level === "metadata" || product.license_id === "metadata-only" ? [] : product.files || [];
  return '<span class="kicker">' + esc(PRODUCT_TYPES[product.product_type] || "Продукт") + ' · доступ по выдаче</span><h1>' + esc(title(product.title)) + '</h1>' +
    '<p class="lead">' + esc(product.description?.ru || product.description?.en || product.description?.uz || "") + '</p>' +
    '<section class="card auth-profile access-granted"><div class="access-inbox-product"><p>' + esc(GRANT_LEVELS[product.level] || product.level) + ' · ' + esc(term(product)) + '</p>' +
    (product.balance != null ? '<p class="access-inbox-balance">Баланс <strong data-coin-balance>' + nf(product.balance) + '</strong> коинов</p>' : '') + '</div>' +
    (orgName ? '<p class="small muted">' + esc(product.author || "Автор") + ' · ' + (organization.id ? '<a href="' + esc(organizationUrl(organization.id, "ru")) + '">' + esc(orgName) + '</a>' : esc(orgName)) + '</p>' : '') +
    '<p class="small muted">' + esc(content) + '</p>' +
    (product.license_id === "open-cc-by-4-0" ? '<p><a class="mvp-link" href="' + esc(datasetUrl({ id: product.id }, "ru")) + '">Открыть карточку и файлы</a></p>' : '') +
    renderDatasetFiles(files, "ru") + '</section>';
}

export function createAccessRequestPages({ view, store }) {
  let revision = 0, screenRevision = 0;
  const runningActions = new Set();
  const failed = (error, retry) => {
    view.innerHTML = '<h1>Не удалось загрузить данные</h1><p class="err" role="alert">' + esc(databaseMessage(error)) + '</p><button class="btn btn-primary" id="retryAccess">Повторить</button>';
    document.getElementById("retryAccess").onclick = retry;
  };

  const requestCardById = id => [...view.querySelectorAll("[data-incoming-request]")].find(card => card.dataset.requestId === id);
  const feedback = (card, text, isError = false) => {
    const node = card?.querySelector("[data-access-feedback]");
    if (!node) return;
    node.classList.toggle("err", isError);
    node.textContent = text;
    if (isError) { node.focus({ preventScroll: true }); node.scrollIntoView({ block: "nearest" }); }
  };

  async function vAccess({ focusRequestId = "", announcement = "", historyOpen = false } = {}) {
    const ticket = ++revision;
    if (!focusRequestId) view.innerHTML = '<p class="lead" role="status">Загружаем запросы…</p>';
    let requests, mine, received;
    try { [requests, mine, received] = await Promise.all([listIncomingRequests(), listMyAccessRequests(), listMyGrants()]); }
    catch (error) {
      if (ticket !== revision) return;
      const card = focusRequestId && requestCardById(focusRequestId);
      if (card) feedback(card, announcement + " Не удалось обновить список. Обновите страницу.", true);
      else failed(error, vAccess);
      return;
    }
    if (ticket !== revision) return;
    requests ||= []; mine ||= []; received ||= [];
    const pending = requests.filter(request => accessRequestStatus(request) === "pending");
    const history = requests.filter(request => accessRequestStatus(request) !== "pending");
    const latestMine = [...new Map([...mine].reverse().map(request => [request.dataset_id, request])).values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const grantedByRequest = new Set(latestMine.filter(request => request.grant_id).map(request => request.grant_id));
    const otherGrants = received.filter(grant => grant.active && !grantedByRequest.has(grant.grant_id));
    view.innerHTML = '<div class="cabinet-heading"><div><span class="kicker">Личный кабинет</span><h1>Доступ</h1><p class="lead">Запрашивайте данные и решайте, кому открыть ваши.</p></div></div>' +
      '<section class="access-inbox"><div class="access-inbox-section-heading"><h2>К вам обратились</h2>' + (pending.length ? '<span class="access-inbox-count">Новые · ' + nf(pending.length) + '</span>' : '') + '</div>' +
      (pending.length ? '<div class="access-inbox-list">' + pending.map(request => requestCard(request, [], store)).join("") + '</div>' : '<p class="muted">Новых запросов пока нет.</p>') +
      (history.length ? '<details class="access-inbox-history"><summary>История обращений · ' + nf(history.length) + '</summary><div class="access-inbox-list">' + history.map(request => requestCard(request, [], store)).join("") + '</div></details>' : '') + '</section>' +
      '<section class="access-inbox"><h2>Мои запросы</h2>' + (latestMine.length ? '<div class="access-inbox-list">' + latestMine.map(request => myRequestCard(request, store)).join("") + '</div>' : '<p class="muted">Когда запросите полную версию набора, здесь появится ответ автора.</p>') +
      (otherGrants.length ? '<h3>Мне также открыт доступ</h3><ul class="access-grants">' + otherGrants.map(grant => receivedGrantRow(grant, store)).join("") + '</ul>' : '') + '</section>';
    const historyPanel = view.querySelector?.(".access-inbox-history");
    if (historyPanel && historyOpen) historyPanel.open = true;
    if (focusRequestId) {
      const card = requestCardById(focusRequestId);
      if (card) {
        const history = card.closest(".access-inbox-history");
        if (history) history.open = true;
        card.focus({ preventScroll: true }); card.scrollIntoView({ block: "nearest" });
        // The live region must exist before its text changes after the redraw.
        setTimeout(() => { if (ticket === revision && card.isConnected !== false) feedback(card, announcement); }, 0);
      }
    }
    const performAction = async (trigger, operation, success) => {
      const card = trigger.closest("[data-incoming-request]");
      const requestId = card?.dataset.requestId, screen = screenRevision;
      if (!card || runningActions.has(requestId)) return;
      runningActions.add(requestId);
      const buttons = [...card.querySelectorAll("button")];
      const previousDisabled = buttons.map(button => button.disabled);
      buttons.forEach(button => { button.disabled = true; }); card.setAttribute("aria-busy", "true");
      feedback(card, "Сохраняем…");
      try {
        await operation();
        if (screen !== screenRevision) return;
        await vAccess({ focusRequestId: requestId, announcement: success, historyOpen: Boolean(view.querySelector?.(".access-inbox-history")?.open) });
      } catch (error) { if (screen === screenRevision) feedback(requestCardById(requestId) || card, safeMessage(error), true); }
      finally {
        if (screen === screenRevision) runningActions.delete(requestId);
        buttons.forEach((button, index) => { button.disabled = previousDisabled[index]; });
        card.removeAttribute("aria-busy");
        if (screen === screenRevision) {
          const currentCard = requestCardById(requestId);
          if (currentCard && currentCard !== card) {
            for (const button of currentCard.querySelectorAll("button")) button.disabled = false;
            currentCard.removeAttribute("aria-busy");
          }
        }
      }
    };
    for (const form of view.querySelectorAll("[data-grant-form]")) {
      form.onsubmit = async event => {
        event.preventDefault();
        if (!form.reportValidity()) return;
        const request = requests.find(item => item.id === form.dataset.grantForm);
        await performAction(form, () => createGrant(request, form.elements.level.value, form.elements.expires_on.value), "Доступ открыт. Получатель увидит доступные материалы в своём кабинете.");
      };
    }
    for (const button of view.querySelectorAll("[data-decline-request]")) {
      button.onclick = async () => {
        if (button.disabled) return;
        const anonymous = !requests.find(request => request.id === button.dataset.declineRequest)?.requester_id;
        await performAction(button, () => respondAccessRequest(button.dataset.declineRequest, "decline"), anonymous ? "Обращение закрыто." : "Запрос отклонён.");
      };
    }
    for (const form of view.querySelectorAll("[data-update-grant]")) {
      form.onsubmit = async event => {
        event.preventDefault();
        if (!form.reportValidity()) return;
        await performAction(form, () => updateGrant(form.dataset.updateGrant, form.elements.level.value, form.elements.expires_on.value, form.dataset.requestId), "Условия доступа обновлены.");
      };
    }
    for (const button of view.querySelectorAll("[data-delete-grant]")) {
      button.onclick = async () => {
        if (button.disabled) return;
        if (!confirm("Отозвать доступ? Ссылка перестанет открывать карточку и файлы.")) return;
        await performAction(button, () => deleteGrant(button.dataset.deleteGrant, button.dataset.requestId), "Доступ отозван.");
      };
    }
    for (const button of view.querySelectorAll("[data-copy-grant]")) {
      button.onclick = async () => {
        const card = button.closest("[data-incoming-request]");
        try { await navigator.clipboard.writeText(button.dataset.copyGrant); if (ticket === revision) feedback(card, "Ссылка скопирована."); }
        catch { if (ticket === revision) feedback(card, "Скопируйте ссылку: " + button.dataset.copyGrant, true); }
      };
    }
    for (const card of view.querySelectorAll("[data-incoming-request]")) {
      if (!runningActions.has(card.dataset.requestId)) continue;
      for (const button of card.querySelectorAll("button")) button.disabled = true;
      card.setAttribute("aria-busy", "true");
    }
  }

  async function vGrant(grantId) {
    const ticket = ++revision;
    view.innerHTML = '<p class="lead" role="status">Проверяем доступ…</p>';
    let product, session;
    try { session = await getCoinSession(); product = await getGrantedProduct(grantId); }
    catch (error) { if (ticket === revision) failed(error, () => vGrant(grantId)); return; }
    if (ticket !== revision) return;
    if (!product) {
      view.innerHTML = '<a class="back" href="#access">Мои запросы</a><h1>Доступ закончился</h1><p class="lead">Срок истёк, автор отозвал доступ или ссылка предназначена другому аккаунту.</p><a class="btn btn-ghost" href="#access">Посмотреть мои запросы</a>';
      return;
    }
    let snapshot;
    try { snapshot = await publishCoinBalance({ userId: product.user_id, balance: product.balance, revision: product.balance_revision }, { session }); }
    catch (error) { if (ticket === revision) failed(error, () => vGrant(grantId)); return; }
    if (ticket !== revision) return;
    if (!snapshot) {
      view.innerHTML = '<h1>Проверьте аккаунт</h1><p class="lead">Сессия изменилась. Откройте раздел «Доступ» в текущем аккаунте.</p><a class="btn btn-ghost" href="#access">Открыть доступ</a>';
      return;
    }
    product.balance = snapshot.balance; product.balance_revision = snapshot.revision;
    view.innerHTML = '<a class="back" href="#access">Мои запросы</a>' + grantedCard(product);
    bindDatasetFileDownloads(view, product.level === "metadata" || product.license_id === "metadata-only" ? [] : product.files || [], "ru", {
      balance: product.balance, userId: product.user_id, revision: product.balance_revision, session,
      onDownloaded: file => product.publication_status === "published" ? recordDatasetEvent(product.id, file.access_level === "partial" ? "sample_download" : "download") : undefined,
    });
  }

  return { vAccess, vGrant, cancel: () => { revision++; screenRevision++; runningActions.clear(); } };
}
