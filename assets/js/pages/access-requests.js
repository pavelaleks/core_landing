import { listIncomingRequests, listIssuedGrants, createGrant, deleteGrant, listMyGrants, getGrantedProduct, grantActive, GRANT_LEVELS } from "../api/access.js";
import { PRODUCT_TYPES } from "../api/datasets.js";
import { organizationName, organizationUrl } from "../api/organizations.js";
import { databaseMessage } from "../api/query.js";
import { accessRequestForm, bindAccessRequestForms } from "../ui/access-request-form.js";
import { esc, nf, toast } from "../ui/format.js";

/* Cabinet: requests to my products, my grants, access granted to me, and a card opened by a grant link. */
const day = value => value ? new Date(value).toLocaleDateString("ru-RU") : "";
const title = value => value?.ru || value?.en || value?.uz || "Без названия";
const term = grant => grant.expires_at ? "до " + day(grant.expires_at) : "без срока";

export function grantUrl(store, grantId) { return store.cabinetUrl("#grant/" + encodeURIComponent(grantId)); }

export function grantSummary(grant, store) {
  const active = grantActive(grant);
  return '<li class="access-grant"><span class="dataset-status">' + esc(GRANT_LEVELS[grant.level] || grant.level) + ' · ' + esc(term(grant)) + (active ? '' : ' · срок истёк') + '</span>' +
    ' <a class="mvp-link" href="' + esc(grantUrl(store, grant.id)) + '">Ссылка выдачи</a>' +
    ' <button type="button" class="mvp-link" data-copy-grant="' + esc(grantUrl(store, grant.id)) + '">Скопировать</button>' +
    ' <button type="button" class="mvp-link" data-delete-grant="' + esc(grant.id) + '">Отозвать</button></li>';
}

export function requestCard(request, grants, store) {
  const who = request.name ? esc(request.name) : '<span class="muted">Анонимный запрос</span>';
  const own = grants.filter(grant => grant.request_id === request.id);
  const grantForm = request.requester_id
    ? '<form class="access-grant-form" data-grant-form="' + esc(request.id) + '"><label class="f"><span>Уровень</span><select name="level">' +
      Object.entries(GRANT_LEVELS).map(([value, label]) => '<option value="' + value + '">' + esc(label) + '</option>').join("") + '</select></label>' +
      '<label class="f"><span>Действует до (пусто — без срока)</span><input type="date" name="expires_on"></label>' +
      '<button class="btn btn-primary btn-sm" type="submit">Выдать доступ</button></form>'
    : '<p class="small muted">Запрос отправлен без входа в CORE: ответьте по контакту. Выдать доступ по ссылке можно только пользователю, который вошёл.</p>';
  return '<article class="card access-request"><p class="small muted">' + esc(day(request.created_at)) + ' · <a href="#dataset/' + encodeURIComponent(request.dataset_id) + '">' + esc(title(request.product?.title)) + '</a></p>' +
    '<h3>' + who + '</h3><p>Контакт: ' + esc(request.contact) + '</p>' + (request.message ? '<p class="dataset-description">' + esc(request.message) + '</p>' : '') +
    (own.length ? '<ul class="access-grants">' + own.map(grant => grantSummary(grant, store)).join("") + '</ul>' : '') + grantForm + '</article>';
}

export function receivedGrantRow(grant, store) {
  return '<li class="access-grant"><a href="' + esc(grantUrl(store, grant.grant_id)) + '">' + esc(title(grant.title)) + '</a> <span class="dataset-status">' +
    esc(PRODUCT_TYPES[grant.product_type] || "") + ' · ' + esc(GRANT_LEVELS[grant.level] || grant.level) + ' · ' + esc(term(grant)) + (grant.active ? '' : ' · срок истёк') + '</span></li>';
}

export function grantedCard(product) {
  const organization = product.organization || {};
  const orgName = organizationName(organization, "ru");
  const content = product.level === "metadata"
    ? "Уровень выдачи — только метаинформация: содержимое не входит в выдачу."
    : "Уровень выдачи — " + (GRANT_LEVELS[product.level] || product.level).toLowerCase() + ". Файлы в CORE пока не подключены, поэтому содержимое здесь не открывается; уровень выдачи сохранён.";
  return '<span class="kicker">' + esc(PRODUCT_TYPES[product.product_type] || "Продукт") + ' · доступ по выдаче</span><h1>' + esc(title(product.title)) + '</h1>' +
    '<p class="lead">' + esc(product.description?.ru || product.description?.en || product.description?.uz || "") + '</p>' +
    '<section class="card auth-profile"><dl>' +
    '<dt>Автор</dt><dd>' + esc(product.author || "Не указан") + '</dd>' +
    '<dt>Организация</dt><dd>' + (organization.id ? '<a href="' + esc(organizationUrl(organization.id, "ru")) + '">' + esc(orgName) + '</a>' : esc(orgName)) + '</dd>' +
    '<dt>Лайки</dt><dd>' + nf(product.likes || 0) + '</dd>' +
    '<dt>Создан</dt><dd>' + esc(day(product.created_at)) + '</dd><dt>Обновлён</dt><dd>' + esc(day(product.updated_at)) + '</dd>' +
    '<dt>Уровень выдачи</dt><dd>' + esc(GRANT_LEVELS[product.level] || product.level) + '</dd><dt>Срок</dt><dd>' + esc(term(product)) + '</dd></dl>' +
    '<p class="small muted">' + esc(content) + '</p></section>';
}

export function createAccessRequestPages({ view, store }) {
  let revision = 0;
  const failed = (error, retry) => {
    view.innerHTML = '<h1>Не удалось загрузить данные</h1><p class="err" role="alert">' + esc(databaseMessage(error)) + '</p><button class="btn btn-primary" id="retryAccess">Повторить</button>';
    document.getElementById("retryAccess").onclick = retry;
  };

  async function vAccess() {
    const ticket = ++revision, userId = store.load().user.id;
    view.innerHTML = '<p class="lead" role="status">Загружаем запросы…</p>';
    let requests, grants, received;
    try { [requests, grants, received] = await Promise.all([listIncomingRequests(userId), listIssuedGrants(userId), listMyGrants()]); }
    catch (error) { if (ticket === revision) failed(error, vAccess); return; }
    if (ticket !== revision) return;
    view.innerHTML = '<div class="cabinet-heading"><div><span class="kicker">Личный кабинет</span><h1>Доступ</h1><p class="lead">Запросы к вашим продуктам и доступ, выданный вам. Письма не отправляются: отвечайте по контакту из запроса.</p></div></div>' +
      '<h2>Запросы к моим продуктам</h2>' + (requests.length ? '<div class="university-list">' + requests.map(request => requestCard(request, grants, store)).join("") + '</div>' : '<p class="muted">Запросов пока нет.</p>') +
      '<h2>Мне выдан доступ</h2>' + (received?.length ? '<ul class="access-grants">' + received.map(grant => receivedGrantRow(grant, store)).join("") + '</ul>' : '<p class="muted">Выдач пока нет.</p>') +
      '<p id="accessMessage" class="auth-message" role="status" aria-live="polite"></p>';
    const message = text => { document.getElementById("accessMessage").textContent = text; };
    for (const form of view.querySelectorAll("[data-grant-form]")) {
      form.onsubmit = async event => {
        event.preventDefault();
        const request = requests.find(item => item.id === form.dataset.grantForm);
        const button = form.querySelector("button");
        button.disabled = true;
        try {
          await createGrant(request, form.elements.level.value, form.elements.expires_on.value);
          toast("Доступ выдан. Ссылка выдачи откроется только у получателя.");
          vAccess();
        } catch (error) { message(error.code ? databaseMessage(error) : "Проверьте уровень и дату."); button.disabled = false; }
      };
    }
    for (const button of view.querySelectorAll("[data-delete-grant]")) {
      button.onclick = async () => {
        if (!confirm("Отозвать выдачу? Получатель больше не сможет открыть карточку по ссылке.")) return;
        button.disabled = true;
        try { await deleteGrant(button.dataset.deleteGrant); toast("Выдача отозвана."); vAccess(); }
        catch (error) { message(databaseMessage(error)); button.disabled = false; }
      };
    }
    for (const button of view.querySelectorAll("[data-copy-grant]")) {
      button.onclick = async () => {
        try { await navigator.clipboard.writeText(button.dataset.copyGrant); toast("Ссылка скопирована."); }
        catch { message(button.dataset.copyGrant); }
      };
    }
  }

  async function vGrant(grantId) {
    const ticket = ++revision;
    view.innerHTML = '<p class="lead" role="status">Проверяем выдачу…</p>';
    let product;
    try { product = await getGrantedProduct(grantId); }
    catch (error) { if (ticket === revision) failed(error, () => vGrant(grantId)); return; }
    if (ticket !== revision) return;
    if (!product) {
      view.innerHTML = '<a class="back" href="#access">Доступ</a><h1>Выдача недоступна</h1><p class="lead">Срок выдачи истёк, её отозвали или ссылка предназначена другому пользователю.</p>';
      return;
    }
    view.innerHTML = '<a class="back" href="#access">Доступ</a>' + grantedCard(product) +
      '<details class="dataset-editor-section"><summary>Запросить доступ</summary>' + accessRequestForm("ru", product.id, true) + '</details>';
    bindAccessRequestForms(view, "ru");
  }

  return { vAccess, vGrant, cancel: () => { revision++; } };
}
