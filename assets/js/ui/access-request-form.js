import { sendAccessRequest } from "../api/access.js";
import { esc } from "./format.js";

/* "Request access" form addressed to the product owner. Name is optional (anonymous request), contact is required. */
const choose = (lang, en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;

export function accessRequestForm(lang, datasetId, signedIn) {
  const tr = (en, ru, uz) => choose(lang, en, ru, uz);
  const rootUrl = new URL("../../../", import.meta.url);
  return '<form class="form quick-contact-form" data-access-request data-dataset-id="' + esc(datasetId) + '">' +
    '<p>' + tr("Your request goes to the author of this product.", "Запрос получит автор продукта.", "Soʻrovni mahsulot muallifi oladi.") +
    (signedIn ? '' : ' ' + tr("Sign in so the author can grant you access by link.", "Войдите, чтобы автор мог выдать вам доступ по ссылке.", "Muallif sizga havola orqali kirish berishi uchun tizimga kiring.")) + '</p>' +
    '<label class="f"><span>' + tr("Name (optional)", "Имя (необязательно)", "Ism (ixtiyoriy)") + '</span><input name="name" maxlength="120" autocomplete="name"></label>' +
    '<label class="f"><span>' + tr("Email, phone or messenger", "Email, телефон или мессенджер", "Email, telefon yoki messenjer") + '</span><input name="contact" required maxlength="500"></label>' +
    '<label class="f"><span>' + tr("What do you need the data for (optional)", "Для чего нужны данные (необязательно)", "Maʼlumotlar nima uchun kerak (ixtiyoriy)") + '</span><textarea name="message" maxlength="5000"></textarea></label>' +
    '<label class="consent"><input type="checkbox" name="consent" required><span>' + tr("I agree to share these contacts with the author", "Согласен(на) передать эти контакты автору", "Ushbu kontaktlarni muallifga berishga roziman") +
    ' · <a href="' + new URL("documents/personal-data-consent.html", rootUrl).href + '" target="_blank" rel="noopener">' + tr("consent", "согласие", "rozilik") + '</a></span></label>' +
    '<button class="btn btn-primary" type="submit">' + tr("Request access", "Запросить доступ", "Kirish soʻrovi") + '</button><p class="form-status small" role="status" aria-live="polite"></p></form>';
}

export function bindAccessRequestForms(root, lang) {
  for (const form of root.querySelectorAll("[data-access-request]")) {
    if (form.dataset.bound) continue;
    form.dataset.bound = "true";
    let pending = null;
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const contact = form.elements.contact;
      contact.setCustomValidity(contact.value.trim() ? "" : choose(lang, "Please fill in this field.", "Заполните это поле.", "Bu maydonni toʻldiring."));
      if (form.getAttribute("aria-busy") === "true" || !form.reportValidity()) return;
      const status = form.querySelector("[role=status]"), button = form.querySelector('[type="submit"]');
      const values = Object.fromEntries(new FormData(form));
      const fingerprint = JSON.stringify(values);
      // The same UUID on a retry keeps one request when the first response was lost.
      if (!pending || pending.fingerprint !== fingerprint) pending = { id: crypto.randomUUID(), fingerprint };
      button.disabled = true;
      form.setAttribute("aria-busy", "true");
      status.classList.remove("err");
      status.textContent = choose(lang, "Sending…", "Отправляем…", "Yuborilmoqda…");
      try {
        await sendAccessRequest(values, form.dataset.datasetId, pending.id);
        status.textContent = choose(lang, "Request sent to the author.", "Запрос отправлен автору.", "Soʻrov muallifga yuborildi.");
        form.reset();
        pending = null;
      } catch {
        status.classList.add("err");
        status.textContent = choose(lang, "Could not send. Your text is saved here. Please try again.", "Не удалось отправить. Ваш текст сохранён в форме. Попробуйте ещё раз.", "Yuborib boʻlmadi. Matningiz shaklda saqlandi. Qayta urinib koʻring.");
      } finally {
        button.disabled = false;
        form.removeAttribute("aria-busy");
      }
    });
    form.elements.contact.addEventListener("input", () => form.elements.contact.setCustomValidity(""));
  }
}
