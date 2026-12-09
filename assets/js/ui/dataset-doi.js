import { esc, toast } from "./format.js";
import { getDoiState, requestDoi, runDoi, doiUrl, DOI_BONUS, ZENODO_COMMUNITY_URL } from "../api/doi.js";
import { databaseMessage } from "../api/query.js";

const pick = lang => (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;

/* Public line under the product title: DOI and a copy button. */
export function renderDoiLine(record, lang = "ru") {
  if (!record?.doi) return "";
  const tr = pick(lang);
  return '<p class="dataset-doi"><span class="dataset-doi-label">DOI</span> <a href="' + esc(doiUrl(record.doi)) + '" target="_blank" rel="noopener">' + esc(record.doi) + '</a>' +
    ' <button type="button" class="mvp-link" data-copy-doi="' + esc(record.doi) + '">' + tr("Copy", "Скопировать", "Nusxalash") + '</button></p>';
}

export function bindDoiLine(root, lang = "ru") {
  const tr = pick(lang);
  for (const button of root.querySelectorAll("[data-copy-doi]")) button.onclick = async () => {
    try { await navigator.clipboard.writeText(doiUrl(button.dataset.copyDoi)); toast(tr("DOI link copied.", "Ссылка DOI скопирована.", "DOI havolasi nusxalandi.")); }
    catch { toast(doiUrl(button.dataset.copyDoi)); }
  };
}

function blockerText(code, tr, links) {
  const link = (href, text) => ' <a href="' + esc(href) + '">' + text + '</a>';
  return ({
    profile_not_verified: tr("CORE has not verified your profile yet.", "Профиль ещё не подтверждён командой CORE.", "Profilingiz hali CORE tomonidan tasdiqlanmagan."),
    name_missing: tr("Add your name in the profile: it becomes the author of the record.", "Укажите имя в профиле — оно станет автором записи.", "Profilda ismingizni kiriting — u yozuv muallifi boʻladi.") + link(links.profile, tr("Profile", "Профиль", "Profil")),
    orcid_missing: tr("Add your ORCID iD in the profile.", "Добавьте ORCID в профиле.", "Profilga ORCID qoʻshing.") + link(links.profile, tr("Add ORCID", "Добавить ORCID", "ORCID qoʻshish")),
    orcid_unconfirmed: tr("CORE is checking your ORCID iD.", "ORCID ждёт проверки командой CORE.", "ORCID CORE tomonidan tekshirilmoqda."),
    not_published: tr("Publish the product in CORE first.", "Сначала опубликуйте карточку в CORE.", "Avval mahsulotni COREʼda eʼlon qiling."),
    mode_unsupported: tr("A DOI is issued for open (CC BY 4.0) and by-agreement products. Choose one of these modes.", "DOI выдаётся для открытых (CC BY 4.0) продуктов и продуктов по соглашению. Выберите один из этих режимов.", "DOI ochiq (CC BY 4.0) va kelishuv boʻyicha mahsulotlarga beriladi. Shu rejimlardan birini tanlang.") + link(links.publication, tr("Publication mode", "Режим публикации", "Eʼlon qilish rejimi")),
    description_missing: tr("Add a description.", "Добавьте описание.", "Tavsif qoʻshing.") + link(links.edit, tr("Edit", "Редактировать", "Tahrirlash")),
    files_missing: tr("Add at least one file: all files of an open product go to Zenodo.", "Добавьте хотя бы один файл: все файлы открытого продукта уйдут на Zenodo.", "Kamida bitta fayl qoʻshing: ochiq mahsulotning barcha fayllari Zenodoʼga yuboriladi.") + link(links.edit, tr("Add files", "Добавить файлы", "Fayl qoʻshish")),
    demo_missing: tr("Add a demo file: upload it with access “Partial and full access”. Only demo files go to Zenodo.", "Добавьте демо-файл: при загрузке выберите доступ «При частичном и полном доступе». На Zenodo уходят только демо-файлы.", "Demo fayl qoʻshing: yuklashda «Qisman va toʻliq kirishda» ni tanlang. Zenodoʼga faqat demo fayllar yuboriladi.") + link(links.edit, tr("Add a demo file", "Добавить демо-файл", "Demo fayl qoʻshish")),
  })[code] || code;
}

/* What will happen, said plainly before the permanent step. */
export function consentHtml(mode, tr, bonus) {
  const demo = mode === "demo";
  return '<div class="doi-consent" data-doi-consent tabindex="-1"><h3>' + tr("What will happen", "Что произойдёт", "Nima boʻladi") + '</h3><ul>' +
    '<li>' + tr("The product gets a DOI — a permanent link for citation.", "Продукт получит DOI — постоянную ссылку для цитирования.", "Mahsulot DOI oladi — iqtibos uchun doimiy havola.") + '</li>' +
    '<li>' + (demo
      ? tr("The description and only the demo files will be open to everyone on Zenodo, in the CORE community, under your name and ORCID, licensed CC BY 4.0.", "Описание и только демо-файлы станут открыты всем на Zenodo, в сообществе CORE, под вашим именем и ORCID, по лицензии CC BY 4.0.", "Tavsif va faqat demo fayllar Zenodoʼda, CORE hamjamiyatida, ismingiz va ORCID bilan, CC BY 4.0 litsenziyasi ostida hammaga ochiq boʻladi.")
      : tr("The description and all files will be open to everyone on Zenodo, in the CORE community, under your name and ORCID.", "Описание и все файлы станут открыты всем на Zenodo, в сообществе CORE, под вашим именем и ORCID.", "Tavsif va barcha fayllar Zenodoʼda, CORE hamjamiyatida, ismingiz va ORCID bilan hammaga ochiq boʻladi.")) + '</li>' +
    (demo ? '<li>' + tr("The full data stay in CORE. The Zenodo record links to CORE, where colleagues request access from you.", "Полные данные останутся в CORE. В записи на Zenodo будет ссылка на CORE, где коллеги запросят у вас доступ.", "Toʻliq maʼlumotlar COREʼda qoladi. Zenodo yozuvida COREʼga havola boʻladi, hamkasblar sizdan kirish soʻraydi.") + '</li>' +
      '<li>' + tr("First the CORE team checks that the demo does not reveal the full data.", "Сначала команда CORE проверит, что демо не раскрывает полные данные.", "Avval CORE jamoasi demo toʻliq maʼlumotlarni ochmasligini tekshiradi.") + '</li>' : '') +
    (bonus ? '<li>' + tr("You receive " + DOI_BONUS + " coins for the first DOI of this product.", "За первый DOI продукта вы получите " + DOI_BONUS + " коинов.", "Mahsulotning birinchi DOIʼsi uchun " + DOI_BONUS + " koin olasiz.") + '</li>' : '') +
    '</ul><p class="doi-warning"><b>' + tr("Important: a DOI is permanent.", "Важно: DOI выдаётся навсегда.", "Muhim: DOI doimiy beriladi.") + '</b> ' +
    tr("The Zenodo record cannot be deleted, even if you unpublish or delete the product in CORE.", "Запись на Zenodo нельзя удалить, даже если вы снимете или удалите продукт в CORE.", "Mahsulotni COREʼda nashrdan olsangiz yoki oʻchirsangiz ham, Zenodo yozuvini oʻchirib boʻlmaydi.") + '</p>' +
    '<label class="check doi-agree"><input type="checkbox" data-doi-agree> ' + tr("I understand that the DOI and the Zenodo record stay forever", "Понимаю, что DOI и запись на Zenodo останутся навсегда", "DOI va Zenodo yozuvi abadiy qolishini tushunaman") + '</label>' +
    '<div class="saved-actions"><button type="button" class="btn btn-primary" data-doi-submit disabled>' + (demo ? tr("Send for review", "Отправить на проверку", "Tekshiruvga yuborish") : tr("Get DOI", "Получить DOI", "DOI olish")) + '</button>' +
    '<button type="button" class="btn btn-ghost" data-doi-cancel>' + tr("Cancel", "Отмена", "Bekor qilish") + '</button></div></div>';
}

/* Owner panel in the product card. links: { profile, edit, publication }. */
export function mountDoiPanel(slot, { datasetId, licenseId, lang = "ru", links, onPublished = () => {} }) {
  const tr = pick(lang);
  let state = null, autoRun = false, alive = () => slot.isConnected;
  const mode = licenseId === "by-agreement" ? "demo" : "open";
  const heading = '<h2>' + tr("DOI for this product", "DOI для продукта", "Mahsulot uchun DOI") + '</h2>';
  const message = '<p class="auth-message" role="status" aria-live="polite" data-doi-message></p>';
  const say = text => { const node = slot.querySelector("[data-doi-message]"); if (node) node.textContent = text; };
  const errorText = error => error?.code === "PGRST202" ? tr("DOI issuing is not connected yet.", "Выдача DOI ещё не подключена.", "DOI berish hali ulanmagan.") : ({ sign_in_required: tr("Sign in again.", "Войдите заново.", "Qayta kiring."), zenodo_not_configured: tr("Zenodo publishing is not configured yet. Try later.", "Публикация в Zenodo ещё не настроена. Попробуйте позже.", "Zenodoʼda eʼlon qilish hali sozlanmagan. Keyinroq urinib koʻring.") })[error?.code] ||
    (error?.hint === "daily_limit" ? tr("No more than 5 DOI requests a day.", "Не больше 5 запросов DOI в день.", "Kuniga 5 tadan ortiq DOI soʻrovi mumkin emas.") : error?.code ? databaseMessage(error) : error?.message);

  function publishedHtml(deposit) {
    return '<p class="dataset-doi"><span class="dataset-doi-label">DOI</span> <a href="' + esc(doiUrl(deposit.doi)) + '" target="_blank" rel="noopener">' + esc(deposit.doi) + '</a>' +
      (deposit.version ? ' <small class="muted">· ' + tr("version", "версия", "versiya") + ' ' + esc(deposit.version) + '</small>' : '') + '</p>' +
      '<p class="small muted">' + (deposit.mode === "demo" ? tr("Zenodo holds the demo; full data stay in CORE.", "На Zenodo — демо, полные данные — в CORE.", "Zenodoʼda demo, toʻliq maʼlumotlar COREʼda.") : tr("The product is open on Zenodo in the CORE community.", "Продукт открыт на Zenodo в сообществе CORE.", "Mahsulot Zenodoʼda CORE hamjamiyatida ochiq.")) +
      (deposit.concept_doi ? ' ' + tr("DOI of all versions:", "DOI всех версий:", "Barcha versiyalar DOIʼsi:") + ' <a href="' + esc(doiUrl(deposit.concept_doi)) + '" target="_blank" rel="noopener">' + esc(deposit.concept_doi) + '</a>.' : '') + '</p>' +
      '<p class="small">' + (deposit.record_url ? '<a href="' + esc(deposit.record_url) + '" target="_blank" rel="noopener">' + tr("Record on Zenodo", "Запись на Zenodo", "Zenodoʼdagi yozuv") + ' ↗</a> · ' : '') +
      '<a href="' + ZENODO_COMMUNITY_URL + '" target="_blank" rel="noopener">' + tr("CORE community", "Сообщество CORE", "CORE hamjamiyati") + ' ↗</a></p>';
  }

  function render() {
    if (!alive()) return;
    const { current, published, blockers = [], bonus_available: bonus } = state;
    const open = blockers.filter(code => code !== "version_unchanged");
    let body = "";
    if (current && ["queued", "processing"].includes(current.status)) {
      body = '<p class="profile-status">' + tr("Publishing on Zenodo…", "Публикуем на Zenodo…", "Zenodoʼda eʼlon qilinmoqda…") + '</p>' +
        (current.doi ? '<p class="small muted">' + tr("Reserved DOI:", "Зарезервированный DOI:", "Band qilingan DOI:") + ' ' + esc(current.doi) + '</p>' : '') +
        '<p class="small muted">' + tr("Usually it takes up to a minute. You can leave the page; the status stays here.", "Обычно это занимает до минуты. Можно уйти со страницы — статус сохранится здесь.", "Odatda bir daqiqagacha davom etadi. Sahifadan chiqishingiz mumkin — holat shu yerda saqlanadi.") + '</p>' +
        '<button type="button" class="mvp-link" data-doi-refresh>' + tr("Refresh status", "Обновить статус", "Holatni yangilash") + '</button>';
    } else if (current?.status === "moderation") {
      body = '<p class="profile-status">' + tr("The demo is under review by CORE", "Демо на проверке у команды CORE", "Demo CORE jamoasi tekshiruvida") + '</p>' +
        '<p class="small muted">' + tr("After approval the DOI is issued automatically.", "После одобрения DOI выдаётся автоматически.", "Tasdiqlangandan keyin DOI avtomatik beriladi.") + '</p>';
    } else if (current?.status === "failed") {
      body = '<p class="profile-status">' + tr("Publishing stopped", "Публикация остановилась", "Eʼlon qilish toʻxtadi") + '</p><p class="small err">' + esc(current.error || "") + '</p>' +
        (current.doi ? '<p class="small muted">' + tr("The reserved DOI is kept for the retry:", "Зарезервированный DOI сохранится при повторе:", "Band qilingan DOI takrorlashda saqlanadi:") + ' ' + esc(current.doi) + '</p>' : '') +
        '<button type="button" class="btn btn-primary btn-sm" data-doi-retry>' + tr("Retry", "Повторить", "Qayta urinish") + '</button>';
    }
    if (!body && published) body = publishedHtml(published);
    if (current?.status === "rejected" && (!published || current.requested_at > published.published_at)) {
      body += '<p class="profile-status">' + tr("CORE returned the request", "Команда CORE вернула запрос", "CORE jamoasi soʻrovni qaytardi") + '</p><p class="small">' + esc(current.moderator_note || "") + '</p>';
    }
    const busy = current && ["moderation", "queued", "processing", "failed"].includes(current.status);
    if (!busy) {
      if (!published) body = '<p class="small">' + tr("Researchers publish on Zenodo for the DOI. Here it is one click, under your name and ORCID, in the CORE community", "Учёные публикуются на Zenodo ради DOI. Здесь это один клик: под вашим именем и ORCID, в сообществе CORE", "Olimlar DOI uchun Zenodoʼda nashr qiladi. Bu yerda bir bosish bilan: ismingiz va ORCID bilan, CORE hamjamiyatida") +
        (bonus ? tr(" — and +" + DOI_BONUS + " coins.", " — и ещё +" + DOI_BONUS + " коинов.", " — va yana +" + DOI_BONUS + " koin.") : ".") + '</p>' + body;
      if (open.length) {
        body += '<p class="small"><b>' + tr("To get a DOI:", "Чтобы получить DOI:", "DOI olish uchun:") + '</b></p><ul class="doi-checklist">' + open.map(code => '<li>' + blockerText(code, tr, links) + '</li>').join("") + '</ul>';
      } else if (blockers.includes("version_unchanged")) {
        body += '<p class="small muted">' + tr("To publish a new version on Zenodo, set a new data version in the product.", "Чтобы выпустить новую версию на Zenodo, укажите новую версию данных в карточке.", "Zenodoʼda yangi versiya chiqarish uchun kartada yangi maʼlumotlar versiyasini kiriting.") + ' <a href="' + esc(links.edit) + '">' + tr("Edit", "Редактировать", "Tahrirlash") + '</a></p>';
      } else {
        body += '<div data-doi-start><button type="button" class="btn btn-primary" data-doi-open>' + (published ? tr("Publish the new version", "Выпустить новую версию", "Yangi versiyani chiqarish") : tr("Get DOI", "Получить DOI", "DOI olish")) + '</button></div>';
      }
    }
    slot.innerHTML = heading + body + message;
    bind();
    if (current?.status === "queued" && !autoRun) { autoRun = true; void run(current.id); }
  }

  function bind() {
    slot.querySelector("[data-doi-refresh]")?.addEventListener("click", load);
    slot.querySelector("[data-doi-retry]")?.addEventListener("click", () => run(state.current.id));
    slot.querySelector("[data-doi-open]")?.addEventListener("click", () => {
      const start = slot.querySelector("[data-doi-start]");
      start.innerHTML = consentHtml(mode, tr, state.bonus_available);
      const agree = start.querySelector("[data-doi-agree]"), submit = start.querySelector("[data-doi-submit]");
      agree.onchange = () => { submit.disabled = !agree.checked; };
      start.querySelector("[data-doi-cancel]").onclick = render;
      submit.onclick = async () => {
        submit.disabled = true;
        say("");
        try {
          const deposit = await requestDoi(datasetId);
          if (deposit.status === "moderation") toast(tr("Sent to CORE for review.", "Отправлено на проверку CORE.", "CORE tekshiruviga yuborildi."));
          await load();
        } catch (error) { say(errorText(error)); submit.disabled = !agree.checked; }
      };
      start.querySelector("[data-doi-consent]").focus();
    });
  }

  async function run(depositId) {
    say(tr("Publishing on Zenodo…", "Публикуем на Zenodo…", "Zenodoʼda eʼlon qilinmoqda…"));
    slot.querySelectorAll("button").forEach(button => { button.disabled = true; });
    try {
      const result = await runDoi(depositId);
      await load();
      if (result.status === "published") {
        toast(tr("DOI issued.", "DOI выдан.", "DOI berildi."));
        onPublished(result.deposit);
      }
    } catch (error) {
      await load();
      say(errorText(error));
    }
  }

  async function load() {
    try {
      state = await getDoiState(datasetId);
      render();
    } catch (error) {
      if (!alive()) return;
      slot.innerHTML = heading + '<p class="small muted">' + esc(errorText(error)) + ' <button type="button" class="mvp-link" data-doi-reload>' + tr("Retry", "Повторить", "Qayta urinish") + '</button></p>';
      slot.querySelector("[data-doi-reload]").onclick = load;
    }
  }

  slot.innerHTML = heading + '<p class="small muted" role="status">' + tr("Checking…", "Проверяем…", "Tekshirilmoqda…") + '</p>';
  void load();
  return { reload: load };
}
