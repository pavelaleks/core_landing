import { requestProductAccess, accessRequestStatus } from "../api/access.js";
import { esc } from "./format.js";

const choose = (lang, en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
const states = {
  pending: ["Waiting for the author", "Ожидает автора", "Muallif javobi kutilmoqda"],
  approved: ["Access granted", "Доступ открыт", "Kirish ochiq"],
  declined: ["Request declined", "Автор отклонил запрос", "Soʻrov rad etildi"],
  expired: ["Access expired", "Срок доступа истёк", "Kirish muddati tugagan"],
  revoked: ["Access revoked", "Доступ отозван", "Kirish bekor qilingan"],
};

export function accessStatusLabel(request, lang = "ru") {
  return choose(lang, ...states[accessRequestStatus(request)]);
}

export function accessRequestForm(lang, datasetId, signedIn, options = {}) {
  const { identity = {}, request = null, loading = false } = options;
  const tr = (en, ru, uz) => choose(lang, en, ru, uz);
  const rootUrl = new URL("../../../", import.meta.url);
  const returnLang = ["en", "ru", "uz"].includes(lang) ? lang : "ru";
  const loginUrl = options.loginUrl || new URL("app/index.html", rootUrl).href + "#login/request/" + encodeURIComponent(datasetId) + "/" + returnLang;
  const wrap = html => '<section class="access-request-panel" tabindex="-1" aria-label="' + tr("Access request", "Запрос доступа", "Kirish soʻrovi") + '" data-access-panel data-dataset-id="' + esc(datasetId) + '">' + html + '</section>';
  const tariff = '<p class="access-request-tariff">' + tr("Access for research is free once the author agrees. Commercial use — by contract with CORE, price on request.", "Доступ для исследований бесплатный, после согласия автора. Коммерческое использование — по договору с CORE, цена по запросу.", "Tadqiqot uchun kirish muallif roziligidan keyin bepul. Tijoriy foydalanish — CORE bilan shartnoma asosida, narx soʻrov boʻyicha.") + '</p>';
  if (!signedIn) return wrap('<h3>' + tr("Get the full version", "Получить полную версию", "Toʻliq versiyani olish") + '</h3><p>' + tr("Sign in to ask the author for access. We will bring you back to this dataset.", "Войдите, чтобы запросить доступ у автора. После входа вы вернётесь к этому набору.", "Muallifdan kirish soʻrash uchun tizimga kiring. Keyin ushbu toʻplamga qaytasiz.") + '</p>' + tariff + '<a class="btn btn-primary" href="' + esc(loginUrl) + '">' + tr("Sign in and request", "Войти и запросить", "Kirish va soʻrash") + '</a>');
  if (loading) return wrap('<p role="status">' + tr("Checking your request…", "Проверяем ваш запрос…", "Soʻrovingiz tekshirilmoqda…") + '</p>');
  const status = request ? accessRequestStatus(request) : null;
  const statusHtml = status ? '<p class="access-request-status is-' + status + '" data-access-request-status role="status" aria-live="polite" aria-atomic="true">' + esc(accessStatusLabel(request, lang)) + '</p>' : '';
  if (status === "pending") return wrap(statusHtml + '<h3>' + tr("The author has your request", "Запрос уже у автора", "Soʻrovingiz muallifga yuborilgan") + '</h3><p>' + tr("You can follow the response in your account under Access.", "Ответ появится в разделе «Доступ» вашего кабинета.", "Javob hisobingizning «Kirish» boʻlimida paydo boʻladi.") + '</p><a class="mvp-link" href="' + new URL("app/index.html", rootUrl).href + '#access">' + tr("My requests", "Мои запросы", "Mening soʻrovlarim") + '</a>');
  if (status === "approved") {
    const href = request.grant_id ? new URL("app/index.html", rootUrl).href + '#grant/' + encodeURIComponent(request.grant_id) : new URL("app/index.html", rootUrl).href + '#access';
    return wrap(statusHtml + '<h3>' + tr("The author has granted access", "Автор открыл доступ", "Muallif kirishni ochdi") + '</h3>' + tariff + '<a class="btn btn-primary" href="' + esc(href) + '">' + tr("Open available materials", "Открыть доступные материалы", "Mavjud materiallarni ochish") + '</a>');
  }
  const account = [identity.name, identity.organization_name, identity.contact || identity.email].filter(Boolean).map(esc);
  return wrap(statusHtml + '<h3>' + tr(status ? "Request access again" : "Ask the author for the full version", status ? "Запросить доступ снова" : "Запросить полную версию у автора", status ? "Qayta kirish soʻrash" : "Muallifdan toʻliq versiyani soʻrash") + '</h3>' +
    (account.length ? '<p class="access-request-identity">' + account.join(' <span aria-hidden="true">·</span> ') + '</p>' : '<p class="small muted">' + tr("Your account name and contact will be sent to the author.", "Автор получит имя и контакт из вашего аккаунта.", "Muallifga hisobingizdagi ism va kontakt yuboriladi.") + '</p>') + tariff +
    '<form class="access-request-form" data-access-request data-dataset-id="' + esc(datasetId) + '">' +
    '<label class="f"><span>' + tr("A few words for the author (optional)", "Пара слов автору (необязательно)", "Muallifga bir necha soʻz (ixtiyoriy)") + '</span><textarea name="message" rows="3" maxlength="5000" placeholder="' + tr("What would you like to study?", "Что вы хотите исследовать?", "Nimani tadqiq qilmoqchisiz?") + '"></textarea></label>' +
    '<p class="small muted">' + tr("By sending a request, you share your account name and contact with the author.", "Отправляя запрос, вы передаёте автору имя и контакт из аккаунта.", "Soʻrov yuborib, hisobingizdagi ism va kontaktni muallifga berasiz.") + ' <a href="' + new URL("documents/personal-data-consent.html", rootUrl).href + '" target="_blank" rel="noopener">' + tr("Details", "Подробнее", "Batafsil") + '</a></p>' +
    '<button class="btn btn-primary" type="submit">' + tr(status ? "Request again" : "Send request", status ? "Запросить снова" : "Отправить запрос", status ? "Qayta soʻrash" : "Soʻrov yuborish") + '</button><p class="form-status small" role="status" aria-live="polite"></p></form>');
}

export function bindAccessRequestForms(root, lang, { onChanged } = {}) {
  for (const form of root.querySelectorAll("[data-access-request]")) {
    if (form.dataset.bound) continue;
    form.dataset.bound = "true";
    let pending = null;
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (form.getAttribute("aria-busy") === "true" || !form.reportValidity()) return;
      const status = form.querySelector("[role=status]"), button = form.querySelector('[type="submit"]');
      // A retry reuses the operation id even if the response was lost and the text was edited.
      if (!pending) pending = crypto.randomUUID();
      button.disabled = true; form.setAttribute("aria-busy", "true");
      status.classList.remove("err"); status.textContent = choose(lang, "Sending…", "Отправляем…", "Yuborilmoqda…");
      try {
        const request = await requestProductAccess(form.dataset.datasetId, form.elements.message.value, pending);
        if (form.isConnected === false) return;
        // Let the page refresh its state once before restoring focus. Replacing
        // the panel here first would announce the same successful request twice.
        try { await onChanged?.(request, { focus: true }); } catch { /* The submitted request is already saved. */ }
        if (form.isConnected === false) return;
        const panel = form.closest("[data-access-panel]");
        if (panel) {
          const parent = panel.parentElement;
          panel.outerHTML = accessRequestForm(lang, form.dataset.datasetId, true, { request });
          const replacement = [...(parent?.querySelectorAll?.("[data-access-panel]") || [])].find(node => node.dataset.datasetId === form.dataset.datasetId);
          replacement?.focus();
        } else status.textContent = choose(lang, "Request sent to the author.", "Запрос отправлен автору.", "Soʻrov muallifga yuborildi.");
      } catch {
        if (form.isConnected === false) return;
        status.classList.add("err");
        status.textContent = choose(lang, "Could not send. Your text is saved here. Please try again.", "Не удалось отправить. Текст сохранён в форме — попробуйте ещё раз.", "Yuborib boʻlmadi. Matn saqlandi — qayta urinib koʻring.");
      } finally { button.disabled = false; form.removeAttribute("aria-busy"); }
    });
  }
}
