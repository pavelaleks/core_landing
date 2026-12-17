import { listOwnDatasets, getDataset, saveDataset, setPublicationStatus, datasetFields, fetchDatasetUsage, safeLink } from "../api/datasets.js";
import { databaseMessage } from "../api/query.js";
import { organizationName, organizationUrl } from "../api/organizations.js";
import { getProfile } from "../api/profiles.js";
import { renderDatasetUsage } from "../ui/dataset-usage.js";
import { datasetSheet, sheetFacts, sheetMeta, sheetSection, wireSheetActions } from "../ui/dataset-sheet.js";
import { preparedApiExample, preparedData, preparedPassport } from "../ui/prepared-dataset.js";
import { listLicenses, licenseName, licenseDescription, licenseUrl, publicationLicenseMessage } from "../api/licenses.js";
import { COUNTRY_CODES, countryName, languageName, tokenMethodName, datasetTopicName, recordUnit } from "../ui/data-labels.js";
import { esc, nf, toast } from "../ui/format.js";
import { datasetUrl, sourceLabel } from "../url.js";
import { datasetBackLink } from "../ui/navigation.js";
import { quickContactForm, bindContactForms } from "../ui/contact-form.js";
import { mountLike } from "../ui/like-button.js";
import { accessRequestForm, bindAccessRequestForms } from "../ui/access-request-form.js";
import { listMyAccessRequests } from "../api/access.js";
import { renderDatasetStats, bindDatasetMetricEvents, recordDatasetView, hydrateDatasetStats } from "../ui/dataset-metrics.js";
import { recordDatasetEvent } from "../api/dataset-metrics.js";
import { listDatasetFiles, uploadDatasetFile, removeDatasetFile, MAX_DATASET_FILE_SIZE } from "../api/dataset-files.js";
import { renderDatasetFiles, bindDatasetFileDownloads } from "../ui/dataset-files.js";
import { renderDatasetRelease } from "../ui/dataset-release.js";
import { renderDatasetVersions, bindDatasetVersions } from "../ui/dataset-versions.js";
import { datasetMetricMode } from "../ui/dataset-metric-mode.js";
import { renderDoiLine, bindDoiLine, mountDoiPanel } from "../ui/dataset-doi.js";
import { mountSimilarDatasets } from "../ui/dataset-similar.js";
import { doiUrl } from "../api/doi.js";
import { loadSourceMeta, renderAuthors, renderAbstract, renderCitation, bindCitation, schemaFields, renderLoader, bindLoader } from "../ui/source-meta.js";

export function createDatasetRecords({ view, store, go, getProfileState, language, publicView = false }) {
  let revision = 0;
  const requestedLanguage = language || new URLSearchParams(location.search).get("lang");
  const lang = ["en", "ru", "uz"].includes(requestedLanguage) ? requestedLanguage : "ru";
  const tr = (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
  const local = value => value?.[lang] || value?.ru || value?.en || value?.uz || "";
  const statusName = value => ({
    draft: tr("Draft", "Черновик", "Qoralama"),
    published: tr("Published", "Опубликован", "Eʼlon qilingan"),
    unpublished: tr("Unpublished", "Снят с публикации", "Nashrdan olingan")
  })[value];
  const productTypeName = value => ({
    dataset: tr("Dataset", "Датасет", "Maʼlumotlar toʻplami"),
    article: tr("Article", "Статья", "Maqola"),
    software: tr("Software", "Программа", "Dastur")
  })[value || "dataset"] || value;
  const detailHash = id => "#dataset/" + encodeURIComponent(id);
  const loading = () => { view.innerHTML = '<p class="lead" role="status">' + tr("Loading data…", "Загружаем данные…", "Maʼlumotlar yuklanmoqda…") + '</p>'; };
  function failed(error, retry) {
    view.innerHTML = '<h1>' + tr("Could not load data", "Не удалось загрузить данные", "Maʼlumotlarni yuklab boʻlmadi") + '</h1><p class="err" role="alert">' + esc(databaseMessage(error)) + '</p><button class="btn btn-primary" id="retryDataset">' + tr("Retry", "Повторить", "Qayta urinish") + '</button>';
    document.getElementById("retryDataset").onclick = retry;
  }

  async function vList() {
    const ticket = ++revision;
    loading();
    try {
      const records = await listOwnDatasets(store.load().user.id);
      if (ticket !== revision) return;
      view.innerHTML = '<div class="cabinet-heading"><div><span class="kicker">' + tr("Account", "Личный кабинет", "Shaxsiy kabinet") + '</span><h1>' + tr("My products", "Мои продукты", "Mening mahsulotlarim") + '</h1><p class="lead">' + tr("Your drafts and published datasets, articles and software.", "Ваши черновики и опубликованные датасеты, статьи и программы.", "Qoralamalaringiz va eʼlon qilingan toʻplamlar, maqolalar va dasturlar.") + '</p></div><a class="btn btn-primary" href="#datasets/new">' + tr("Add product", "Добавить продукт", "Mahsulot qoʻshish") + '</a></div>' +
        (!getProfileState().data.is_verified ? '<p class="account-verification-note">' + tr("CORE is reviewing your account. You can prepare drafts.", "Аккаунт ожидает подтверждения CORE. Пока можно готовить черновики.", "CORE hisobingizni tasdiqlamoqda. Hozircha qoralamalar tayyorlashingiz mumkin.") + '</p>' : '') +
        (records.length ? '<div class="university-list">' + records.map(record => '<article class="card university-dataset"><div><span class="dataset-status">' + esc(productTypeName(record.product_type)) + ' · ' + statusName(record.publication_status) + '</span><h2>' + esc(local(record.title)) + '</h2><p>' + esc(local(record.description)) + '</p></div><div class="saved-actions"><a class="btn btn-ghost btn-sm" href="' + detailHash(record.id) + '">' + tr("Open", "Открыть", "Ochish") + '</a><a class="btn btn-ghost btn-sm" href="#datasets/edit/' + encodeURIComponent(record.id) + '">' + tr("Edit", "Редактировать", "Tahrirlash") + '</a></div></article>').join("") + '</div>' :
          '<section class="card cabinet-empty"><h2>' + tr("Add your first product", "Добавьте первый продукт", "Birinchi mahsulotingizni qoʻshing") + '</h2><p>' + tr("A title and description are enough to save a draft.", "Для сохранения черновика достаточно названия и описания.", "Qoralamani saqlash uchun nom va tavsif yetarli.") + '</p><a class="btn btn-primary" href="#datasets/new">' + tr("Create draft", "Создать черновик", "Qoralama yaratish") + '</a></section>');
    } catch (error) { if (ticket === revision) failed(error, vList); }
  }

  const input = (name, label, value = "", attrs = "") => '<label class="f"><span>' + label + '</span><input name="' + name + '" value="' + esc(value ?? "") + '" ' + attrs + '></label>';
  function linkFields(link = {}) {
    const types = {
      source: tr("Source", "Источник", "Manba"), publication: tr("Publication", "Статья или публикация", "Maqola yoki nashr"),
      code: tr("Code", "Код", "Kod"), documentation: tr("Documentation", "Документация", "Hujjatlar"),
      example: tr("Example", "Пример применения", "Qoʻllash misoli"), data: tr("Data files", "Файлы данных", "Maʼlumot fayllari")
    };
    const options = Object.entries(types);
    if (link.type && !Object.hasOwn(types, link.type)) options.push([link.type, link.type]);
    return '<div class="dataset-link-row"><select name="linkType" aria-label="' + tr("Link type", "Тип ссылки", "Havola turi") + '">' + options.map(([id, label]) => '<option value="' + esc(id) + '"' + (link.type === id ? ' selected' : '') + '>' + esc(label) + '</option>').join("") + '</select>' +
      '<input name="linkTitle" aria-label="' + tr("Link title", "Название ссылки", "Havola nomi") + '" placeholder="' + tr("Title (optional)", "Название (необязательно)", "Nomi (ixtiyoriy)") + '" value="' + esc(link.title || "") + '"><input name="linkUrl" type="url" aria-label="' + tr("Link address", "Адрес ссылки", "Havola manzili") + '" placeholder="https://…" value="' + esc(link.url || "") + '"><button class="mvp-link remove-link" type="button" aria-label="' + tr("Remove link", "Удалить ссылку", "Havolani olib tashlash") + '">' + tr("Remove", "Убрать", "Olib tashlash") + '</button></div>';
  }

  async function vEditor(id, section = "") {
    const editorId = id || "new";
    if (view.querySelector('form[data-editor-id="' + CSS.escape(editorId) + '"]')) return;
    const ticket = ++revision;
    loading();
    try {
      const [record, licenses, storedFiles] = await Promise.all([id ? getDataset(id) : {}, listLicenses(), id ? listDatasetFiles(id) : []]);
      if (ticket !== revision) return;
      if (!record || (id && record.owner_id !== store.load().user.id)) { view.innerHTML = '<h1>' + tr("Dataset unavailable", "Карточка недоступна", "Toʻplam mavjud emas") + '</h1><a href="#datasets">' + tr("My products", "Мои продукты", "Mening mahsulotlarim") + '</a>'; return; }
      const translations = { title: { ...(record.title || {}) }, description: { ...(record.description || {}) } };
      let language = record.title?.[lang] ? lang : ["ru", "en", "uz"].find(value => record.title?.[value]) || lang;
      const published = record.publication_status === "published";
      const countries = [...new Set([...COUNTRY_CODES, ...(record.countries || [])])].sort((a, b) => countryName(a, lang).localeCompare(countryName(b, lang), lang));
      view.innerHTML = `
        <a class="back" href="#datasets">${tr("My products", "Мои продукты", "Mening mahsulotlarim")}</a>
        <h1>${id ? tr("Edit product", "Редактировать продукт", "Mahsulotni tahrirlash") : tr("New product", "Новый продукт", "Yangi mahsulot")}</h1>
        <p class="lead">${published ? tr("Update the description or add more information about the data.", "Обновите описание или добавьте сведения о данных.", "Tavsifni yangilang yoki maʼlumotlar haqida qoʻshimcha axborot kiriting.") : tr("A title and description are enough to save a draft.", "Для сохранения черновика достаточно названия и описания.", "Qoralamani saqlash uchun nom va tavsif yetarli.")}</p>
        <form id="datasetForm" data-editor-id="${esc(editorId)}" class="card dataset-editor">
          <label class="f"><span>${tr("Product type", "Тип продукта", "Mahsulot turi")}</span>
            <select name="product_type" required>${["dataset", "article", "software"].map(value => '<option value="' + value + '"' + (value === (record.product_type || "dataset") ? ' selected' : '') + '>' + esc(productTypeName(value)) + '</option>').join("")}</select>
          </label>
          ${input("title", tr("Title", "Название", "Nomi"), translations.title[language] || "", 'required maxlength="500"')}
          <label class="f"><span>${tr("Description", "Описание", "Tavsif")}</span>
            <textarea name="description" required maxlength="20000" aria-describedby="descriptionHint">${esc(translations.description[language] || "")}</textarea>
            <small id="descriptionHint">${tr("What do the data contain, and what tasks can they help with?", "Что содержится в данных и для каких задач они подходят.", "Maʼlumotlar nimani oʻz ichiga oladi va qaysi vazifalarga mos keladi.")}</small>
          </label>
          <div class="dataset-editor-tools">
            <button type="button" class="mvp-link" id="openDatasetLinks" aria-controls="datasetMaterials">${tr("Add a link", "Добавить ссылку", "Havola qoʻshish")}</button>
            <button type="button" class="mvp-link" id="showDatasetTranslations" aria-controls="datasetTranslations" aria-expanded="false">${tr("Add a translation", "Добавить перевод", "Tarjima qoʻshish")}</button>
          </div>
          <label class="f" id="datasetTranslations" hidden><span>${tr("Description language", "Язык описания", "Tavsif tili")}</span>
            <select name="language">${[["ru", "Русский"], ["en", "English"], ["uz", "Oʻzbekcha"]].map(([value, label]) => '<option value="' + value + '"' + (value === language ? ' selected' : '') + '>' + label + '</option>').join("")}</select>
          </label>
          <details class="dataset-editor-section" id="datasetInformation">
            <summary>${tr("About the data · optional", "Сведения о данных · необязательно", "Maʼlumotlar haqida · ixtiyoriy")}</summary>
            <div class="dataset-form-grid">
              ${input("category", tr("Topic", "Тематика", "Mavzu"), record.category, 'maxlength="120"')}
              <label class="f"><span>${tr("Countries covered", "Страны данных", "Maʼlumotlar mamlakatlari")}</span>
                <select name="countries" multiple size="5" aria-describedby="countriesHint">${countries.map(code => '<option value="' + esc(code) + '"' + (record.countries?.includes(code) ? ' selected' : '') + '>' + esc(countryName(code, lang)) + '</option>').join("")}</select>
                <small id="countriesHint"></small>
              </label>
              ${input("languages", tr("Data languages", "Языки данных", "Maʼlumotlar tillari"), (record.languages || []).join(", "), 'placeholder="uz, ru, en"')}
              ${input("record_count", tr("Record count, if known", "Количество записей, если известно", "Yozuvlar soni, agar maʼlum boʻlsa"), record.record_count, 'type="number" min="0" step="1"')}
              ${input("data_version", tr("Data version", "Версия данных", "Maʼlumotlar versiyasi"), record.data_version, 'maxlength="100" placeholder="1.0"')}
            </div>
          </details>
          <details class="dataset-editor-section" id="datasetFiles"${storedFiles.length ? " open" : ""}>
            <summary>${tr("Files", "Файлы", "Fayllar")}</summary>
            <p class="small muted" id="datasetFilesHint"></p>
            <div id="datasetStoredFiles"></div>
            <label class="f" id="fileAccessLevel"><span>${tr("File access", "Доступ к добавляемым файлам", "Qoʻshiladigan fayllarga kirish")}</span>
              <select name="file_access_level"><option value="full">${tr("Full access", "При полном доступе", "Toʻliq kirishda")}</option><option value="partial">${tr("Demo: open to everyone (goes to Zenodo with the DOI)", "Демо: открыто всем (уходит в Zenodo с DOI)", "Namoyish: hammaga ochiq (DOI bilan Zenodoʻga yuboriladi)")}</option></select>
            </label>
            <label class="f"><span>${tr("Add files · up to 50 MB each", "Добавить файлы · до 50 МБ каждый", "Fayl qoʻshish · har biri 50 MB gacha")}</span><input name="dataset_files" type="file" multiple></label>
            <div id="datasetPendingFiles" aria-live="polite"></div>
            <p class="small muted">${tr("Files are uploaded when you save or publish.", "Файлы загрузятся при сохранении или публикации.", "Fayllar saqlash yoki eʼlon qilish vaqtida yuklanadi.")}</p>
          </details>
          <details class="dataset-editor-section" id="datasetMaterials">
            <summary>${tr("Links and materials · optional", "Ссылки и материалы · необязательно", "Havolalar va materiallar · ixtiyoriy")}</summary>
            <p class="small muted">${tr("Add links to the source, publications, code or data files.", "Добавьте ссылки на источник, публикации, код или файлы данных.", "Manba, nashrlar, kod yoki maʼlumot fayllariga havolalar qoʻshing.")}</p>
            <div id="datasetLinks">${(record.links || []).map(linkFields).join("")}</div>
            <button type="button" class="btn btn-ghost btn-sm" id="addDatasetLink">${tr("Add a link", "Добавить ссылку", "Havola qoʻshish")}</button>
          </details>
          <details class="dataset-editor-section" id="datasetPublication"${section === "publication" ? " open" : ""}>
            <summary>${tr("Publication and access", "Публикация и доступ", "Eʼlon qilish va kirish")}</summary>
            <p class="small muted">${tr("Choose what visitors can receive.", "Выберите, что смогут получить посетители.", "Tashrif buyuruvchilar nimalarni olishini tanlang.")}</p>
            <label class="f"><span>${tr("Publication mode", "Режим публикации", "Eʼlon qilish rejimi")}</span>
              <select name="license_id"${published ? " required" : ""} aria-describedby="licenseDescription">
                <option value="">${tr("Choose a license", "Выберите лицензию", "Litsenziyani tanlang")}</option>
                ${licenses.map(license => '<option value="' + esc(license.id) + '"' + (license.id === record.license_id ? ' selected' : '') + '>' + esc(licenseName(license, lang)) + '</option>').join("")}
              </select>
            </label>
            <p class="small muted" id="licenseDescription" role="status"></p>
            <p class="small"><a id="selectedLicenseDocument" target="_blank" rel="noopener" hidden>${tr("Read the license", "Посмотреть выбранную лицензию", "Tanlangan litsenziyani koʻrish")}</a></p>
          </details>
          <div class="saved-actions">
            <button class="btn btn-primary" type="submit">${published ? tr("Save changes", "Сохранить изменения", "Oʻzgarishlarni saqlash") : tr("Save draft", "Сохранить черновик", "Qoralamani saqlash")}</button>
            ${!published ? '<button class="btn btn-primary" type="submit" name="action" value="publish"' + (!getProfileState().data.is_verified ? ' disabled' : '') + '>' + tr("Publish", "Опубликовать", "Eʼlon qilish") + '</button>' : ''}
            <a class="btn btn-ghost" href="${id ? detailHash(id) : '#datasets'}">${tr("Cancel", "Отмена", "Bekor qilish")}</a>
          </div>
          ${published ? '<p class="small muted">' + tr("Saved changes update the published dataset.", "Сохранённые изменения сразу обновят опубликованную карточку.", "Saqlangan oʻzgarishlar eʼlon qilingan toʻplamni yangilaydi.") + '</p>' : ""}
          ${!published && !getProfileState().data.is_verified ? '<p class="small muted">' + tr("You can save a draft. Publishing becomes available after CORE verifies your account.", "Пока можно сохранить черновик. Публикация станет доступна после подтверждения аккаунта CORE.", "Qoralamani saqlashingiz mumkin. CORE hisobingizni tasdiqlagandan keyin eʼlon qilish mumkin boʻladi.") + '</p>' : ''}
          <p id="datasetMessage" class="auth-message" role="status" aria-live="polite"></p>
        </form>`;
      const form = document.getElementById("datasetForm");
      const pendingFiles = [];
      const fileLevelName = level => level === "partial" ? tr("Partial and full access", "Частичный и полный доступ", "Qisman va toʻliq kirish") : tr("Full access", "Полный доступ", "Toʻliq kirish");
      const fileMessage = error => error.code === "file_size" ? tr("Each file must be no larger than 50 MB.", "Каждый файл должен быть не больше 50 МБ.", "Har bir fayl 50 MB dan katta boʻlmasligi kerak.") : error.code ? databaseMessage(error) : error.message;
      const renderStoredFiles = () => {
        document.getElementById("datasetStoredFiles").innerHTML = storedFiles.length ? '<ul class="dataset-editor-files">' + storedFiles.map(file => '<li><span>' + esc(file.filename) + ' <small class="muted">· ' + esc(file.ready ? fileLevelName(file.access_level) : tr("Upload incomplete", "Загрузка не завершена", "Yuklash tugallanmagan")) + '</small></span><button type="button" class="mvp-link" data-remove-dataset-file="' + esc(file.id) + '">' + tr("Remove", "Удалить", "Olib tashlash") + '</button></li>').join("") + '</ul>' : '';
      };
      const renderPendingFiles = () => {
        document.getElementById("datasetPendingFiles").innerHTML = pendingFiles.length ? '<ul class="dataset-editor-files">' + pendingFiles.map((item, index) => '<li><span>' + esc(item.file.name) + ' <small class="muted">· ' + esc(fileLevelName(item.level)) + '</small></span><button type="button" class="mvp-link" data-remove-pending-file="' + index + '">' + tr("Remove", "Убрать", "Olib tashlash") + '</button></li>').join("") + '</ul>' : '';
      };
      renderStoredFiles();
      form.elements.dataset_files.onchange = () => {
        if (form.getAttribute("aria-busy") === "true") return;
        const selected = [...form.elements.dataset_files.files];
        const message = document.getElementById("datasetMessage");
        if (selected.some(file => file.size > MAX_DATASET_FILE_SIZE)) message.textContent = fileMessage({ code: "file_size" });
        else {
          message.textContent = "";
          selected.forEach(file => {
            if (!pendingFiles.some(item => item.file.name === file.name && item.file.size === file.size && item.file.lastModified === file.lastModified)) pendingFiles.push({ file, level: form.elements.file_access_level.value });
          });
          renderPendingFiles();
        }
        form.elements.dataset_files.value = "";
      };
      document.getElementById("datasetPendingFiles").onclick = event => {
        const button = event.target.closest("[data-remove-pending-file]");
        if (!button || form.getAttribute("aria-busy") === "true") return;
        pendingFiles.splice(Number(button.dataset.removePendingFile), 1);
        renderPendingFiles();
      };
      document.getElementById("datasetStoredFiles").onclick = async event => {
        const button = event.target.closest("[data-remove-dataset-file]");
        if (!button || form.getAttribute("aria-busy") === "true") return;
        const file = storedFiles.find(item => item.id === button.dataset.removeDatasetFile);
        if (!file || !confirm(tr("Remove this file? It will no longer be available to recipients.", "Удалить файл? Получатели больше не смогут его скачать.", "Fayl olib tashlansinmi? Oluvchilar uni boshqa yuklab ololmaydi."))) return;
        form.setAttribute("aria-busy", "true"); button.disabled = true;
        try {
          await removeDatasetFile(file);
          storedFiles.splice(storedFiles.indexOf(file), 1);
          if (form.isConnected && ticket === revision) renderStoredFiles();
        } catch (error) {
          if (form.isConnected && ticket === revision) document.getElementById("datasetMessage").textContent = fileMessage(error);
          button.disabled = false;
        } finally { form.removeAttribute("aria-busy"); }
      };
      const remember = () => { for (const field of ["title", "description"]) translations[field][language] = form.elements[field].value; };
      form.elements.language.onchange = () => { remember(); language = form.elements.language.value; for (const field of ["title", "description"]) form.elements[field].value = translations[field][language] || ""; };
      document.getElementById("showDatasetTranslations").onclick = event => {
        const panel = document.getElementById("datasetTranslations");
        panel.hidden = !panel.hidden;
        event.currentTarget.setAttribute("aria-expanded", String(!panel.hidden));
        if (!panel.hidden) form.elements.language.focus();
      };
      form.elements.license_id.onchange = () => {
        const selected = licenses.find(license => license.id === form.elements.license_id.value);
        document.getElementById("fileAccessLevel").hidden = form.elements.license_id.value !== "by-agreement";
        document.getElementById("licenseDescription").textContent = licenseDescription(selected, lang);
        document.getElementById("datasetFilesHint").textContent = ({
          "metadata-only": tr("Only the description is published. Your files stay private.", "Публикуется только описание. Ваши файлы остаются закрытыми.", "Faqat tavsif eʼlon qilinadi. Fayllaringiz yopiq qoladi."),
          "by-agreement": tr("Demo files are open to everyone. Other files are available through a personal link after you grant access; you choose the level and term.", "Демо-файлы открыты всем. Остальные — по персональной ссылке после вашего разрешения; вы выбираете уровень и срок.", "Namoyish fayllari hammaga ochiq. Qolganlari ruxsatingizdan keyin shaxsiy havola orqali; daraja va muddatni oʻzingiz tanlaysiz."),
          "open-cc-by-4-0": tr("All uploaded files are published openly under CC BY 4.0.", "Все добавленные файлы публикуются открыто по CC BY 4.0.", "Barcha qoʻshilgan fayllar CC BY 4.0 boʻyicha ochiq eʼlon qilinadi.")
        })[form.elements.license_id.value] || tr("Choose a publication mode to set file access.", "Выберите режим публикации, чтобы определить доступ к файлам.", "Fayllarga kirishni belgilash uchun eʼlon qilish rejimini tanlang.");
        const link = document.getElementById("selectedLicenseDocument"), url = licenseUrl(selected);
        link.hidden = !url;
        if (url) link.href = url; else link.removeAttribute("href");
      };
      form.elements.license_id.onchange();
      form.elements.countries.onchange = () => {
        const selected = [...form.elements.countries.selectedOptions].map(option => option.textContent);
        document.getElementById("countriesHint").textContent = selected.length ? tr("Selected", "Выбрано", "Tanlangan") + " · " + selected.join(", ") : tr("You can select several countries.", "Можно выбрать несколько стран.", "Bir nechta mamlakatni tanlash mumkin.");
      };
      form.elements.countries.onchange();
      document.getElementById("addDatasetLink").onclick = () => {
        document.getElementById("datasetLinks").insertAdjacentHTML("beforeend", linkFields());
        form.querySelector('.dataset-link-row:last-child [name="linkUrl"]').focus();
      };
      document.getElementById("openDatasetLinks").onclick = () => {
        document.getElementById("datasetMaterials").open = true;
        document.getElementById("addDatasetLink").click();
      };
      document.getElementById("datasetLinks").onclick = event => { if (event.target.closest(".remove-link")) event.target.closest(".dataset-link-row").remove(); };
      form.addEventListener("invalid", event => {
        const details = event.target.closest("details");
        if (details) details.open = true;
      }, true);
      if (section === "publication") form.elements.license_id.focus();
      form.onsubmit = async event => {
        event.preventDefault();
        if (form.getAttribute("aria-busy") === "true" || !form.reportValidity()) return;
        const publish = event.submitter?.value === "publish";
        let editorHash = location.hash;
        const buttons = [...form.querySelectorAll('[type="submit"]')].map(button => [button, button.disabled]);
        const message = document.getElementById("datasetMessage");
        buttons.forEach(([button]) => { button.disabled = true; });
        form.elements.dataset_files.disabled = true;
        form.setAttribute("aria-busy", "true"); message.textContent = "";
        let savedDraft = false;
        try {
          remember();
          const values = Object.fromEntries(new FormData(form));
          values.countries = [...form.elements.countries.selectedOptions].map(option => option.value).join(",");
          values.links = [...form.querySelectorAll(".dataset-link-row")].filter(row => row.querySelector('[name="linkUrl"]').value.trim()).map(row => ({ type: row.querySelector('[name="linkType"]').value, title: row.querySelector('[name="linkTitle"]').value.trim(), url: row.querySelector('[name="linkUrl"]').value.trim() }));
          const fields = datasetFields(values, language, { ...record, ...translations });
          if (published || publish) {
            const problem = publicationLicenseMessage(fields, lang);
            if (problem) {
              document.getElementById("datasetPublication").open = true;
              throw new Error(problem);
            }
          }
          const saved = await saveDataset(id, fields, store.load().user.id, getProfileState().data.organization_id);
          if (!form.isConnected || location.hash !== editorHash) return;
          id = saved.id;
          Object.assign(record, saved);
          form.dataset.editorId = id;
          savedDraft = !published;
          history.replaceState(null, "", location.pathname + location.search + "#datasets/edit/" + encodeURIComponent(id));
          editorHash = location.hash;
          while (pendingFiles.length) {
            const item = pendingFiles[0];
            message.textContent = tr("Uploading", "Загружаем", "Yuklanmoqda") + " · " + item.file.name;
            const uploaded = await uploadDatasetFile(id, item.file, item.level);
            storedFiles.push(uploaded);
            pendingFiles.shift();
            if (!form.isConnected || location.hash !== editorHash || ticket !== revision) return;
            renderStoredFiles(); renderPendingFiles();
          }
          if (publish) await setPublicationStatus(id, "published", store.load().user.id);
          if (!form.isConnected || location.hash !== editorHash) return;
          toast(publish ? tr("Dataset published.", "Карточка опубликована.", "Toʻplam eʼlon qilindi.") : tr("Dataset saved.", "Карточка сохранена.", "Toʻplam saqlandi."));
          go(detailHash(id));
        } catch (error) {
          if (!form.isConnected || location.hash !== editorHash) return;
          message.textContent = (savedDraft ? tr("Draft saved. ", "Черновик сохранён. ", "Qoralama saqlandi. ") : "") + (error.code ? databaseMessage(error) : error.message);
          if (publish) document.getElementById("datasetPublication").open = true;
        } finally {
          buttons.forEach(([button, disabled]) => { button.disabled = disabled; });
          form.elements.dataset_files.disabled = false;
          form.removeAttribute("aria-busy");
        }
      };
    } catch (error) { if (ticket === revision) failed(error, () => vEditor(id)); }
  }

  async function vDetails(id) {
    const ticket = ++revision;
    if (publicView) document.getElementById("dataset-schema")?.remove();
    loading();
    try {
      const record = await getDataset(id);
      if (ticket !== revision) return;
      if (!record) {
        if (publicView) document.title = tr("Dataset unavailable — CORE", "Карточка недоступна — CORE", "Toʻplam mavjud emas — CORE");
        view.innerHTML = datasetBackLink(lang, store.catalogUrl(lang)) + '<h1>' + tr("Dataset not found or unavailable", "Карточка не найдена или недоступна", "Toʻplam topilmadi yoki mavjud emas") + '</h1>';
        return;
      }
      const currentUser = store.load().user;
      const userId = currentUser?.id;
      const owner = Boolean(userId && userId === record.owner_id);
      let profile = getProfileState().data;
      const published = record.publication_status === "published";
      const canonicalUrl = datasetUrl(record, lang);
      if (published && (!publicView || new URL(canonicalUrl).pathname !== location.pathname)) {
        location.replace(canonicalUrl);
        return;
      }
      if (owner && !profile) {
        profile = await getProfile(userId);
        if (ticket !== revision) return;
      }
      const selectedLicense = record.license_info;
      const documentUrl = licenseUrl(selectedLicense) || safeLink(record.license_url);
      const root = new URL("../../../", import.meta.url);
      const restricted = ["metadata-only", "by-agreement"].includes(record.license_id);
      let datasetFiles = [], filesFailed = false;
      // Start the static materials list now so it loads alongside the file list.
      const packagesRequest = ["prep", "open"].includes(record.kind)
        ? fetch(new URL("app/packages/index.json", root)).then(response => {
          if (!response.ok) throw new Error("Prepared materials unavailable");
          return response.json();
        })
        : null;
      packagesRequest?.catch(() => {});
      const sourceRequest = record.kind === "open" ? loadSourceMeta(root, id) : null;
      // 013: published by-agreement products show their demo (partial) files to everyone.
      if (owner || record.license_id === "open-cc-by-4-0" || (record.license_id === "by-agreement" && published)) {
        try { datasetFiles = (await listDatasetFiles(id)).filter(file => file.ready); }
        catch { filesFailed = true; }
        if (ticket !== revision) return;
      }
      const metricAction = type => published && !restricted ? ' data-dataset-event="' + type + '" data-dataset-id="' + esc(id) + '"' : '';
      const uniqueLinks = [...new Map((record.links || []).filter(link => safeLink(link.url)).map(link => [safeLink(link.url), link])).values()];
      const materials = uniqueLinks.filter(link => !restricted || link.type !== "data");
      const dataLink = materials.find(link => link.type === "data");
      const dataUrl = dataLink && new URL(dataLink.url);
      const ownFile = dataUrl && dataUrl.origin === root.origin && /\.(?:csv|tsv|jsonl?|xlsx?|parquet|zip|gz)$/i.test(dataUrl.pathname);
      const dataEvent = ownFile ? "download" : "source_open";
      let packages = [];
      if (packagesRequest) {
        try {
          packages = await packagesRequest;
        } catch (error) {
          if (record.kind === "prep") throw error;
        }
        if (ticket !== revision) return;
      }
      const sourceMeta = sourceRequest ? await sourceRequest : null;
      if (ticket !== revision) return;
      const prepared = !restricted && record.kind === "prep" ? packages.find(item => item.slug === record.id) : null;
      const related = record.kind === "open" ? packages.filter(item => item.orig_title === record.title.en || "https://doi.org/" + item.doi === record.source_url) : [];
      const original = prepared ? "https://doi.org/" + prepared.doi : safeLink(record.source_url) || safeLink(materials.find(link => link.type === "source")?.url);
      const org = organizationName(record.organization, lang);
      const orgLink = org && record.organization_id ? '<a href="' + esc(organizationUrl(record.organization_id, lang)) + '">' + esc(org) + '</a>' : esc(org);
      const license = licenseName(selectedLicense, lang) || record.license || tr("License unspecified", "Лицензия не указана", "Litsenziya koʻrsatilmagan");
      const countries = (record.countries || []).map(code => countryName(code, lang)).join(", ");
      const languages = (record.languages || []).map(code => languageName(code, lang)).join(", ");
      const topic = datasetTopicName(record.category, lang);
      const linkTypes = {
        publication: tr("Publication", "Публикация", "Nashr"), code: tr("Code", "Код", "Kod"),
        documentation: tr("Documentation", "Документация", "Hujjatlar"), license: tr("License", "Лицензия", "Litsenziya"),
        terms: tr("Terms", "Условия", "Shartlar"), example: tr("Example of use", "Пример применения", "Qoʻllash misoli"), data: tr("Data files", "Файлы данных", "Maʼlumot fayllari"),
      };
      const list = items => items.length ? '<ul class="dataset-links">' + items.map(link => {
        const url = new URL(link.url);
        const ownData = link.type === "data" && url.origin === root.origin && /\.(?:csv|tsv|jsonl?|xlsx?|parquet|zip|gz)$/i.test(url.pathname);
        const tracking = link.type === "data" ? metricAction(ownData ? "download" : "source_open") : link.type === "source" ? metricAction("source_open") : '';
        return '<li><a href="' + esc(safeLink(link.url)) + '" target="_blank" rel="noopener"' + tracking + '>' + esc(link.title && link.title !== "Source" ? link.title : linkTypes[link.type] || sourceLabel(link.url, lang)) + '</a></li>';
      }).join("") + '</ul>' : '';
      // Products of CORE users: requests go to the author. Imported records keep the CORE contact form.
      const ownerRequest = Boolean(record.owner_id) && !owner && record.license_id === "by-agreement";
      const request = ownerRequest || record.license_id === "by-agreement" || !dataLink && !prepared && !original && !datasetFiles.length && record.license_id !== "metadata-only";
      const sampleOnly = prepared && !prepared.withheld;
      const primary = prepared?.withheld ? '<a class="sheet-primary" href="' + esc(original) + '" target="_blank" rel="noopener"' + metricAction("source_open") + '>' + esc(sourceLabel(original, lang)) + ' ↗</a>' :
        sampleOnly ? '<a class="sheet-primary" href="' + esc(new URL("app/packages/" + prepared.zip, root).href) + '" download' + metricAction("download") + '>' + tr("Download sample (ZIP)", "Скачать образец (ZIP)", "Namunani yuklab olish (ZIP)") + '</a>' :
        record.license_id === "by-agreement" && !owner ? '<button type="button" class="sheet-primary" data-sheet-open="access">' + tr("Request access", "Запросить доступ", "Kirish soʻrovi") + '</button>' :
        datasetFiles.length ? '<button type="button" class="sheet-primary" data-sheet-open="data">' + tr("Download files", "Скачать файлы", "Fayllarni yuklab olish") + '</button>' :
        dataLink ? '<a class="sheet-primary" href="' + esc(safeLink(dataLink.url)) + '" target="_blank" rel="noopener"' + metricAction(dataEvent) + '>' + tr("Open data files", "Открыть файлы данных", "Maʼlumot fayllarini ochish") + '</a>' :
        original && record.license_id !== "metadata-only" && record.license_id !== "by-agreement" ? '<a class="sheet-primary" href="' + esc(original) + '" target="_blank" rel="noopener"' + metricAction("source_open") + '>' + esc(sourceLabel(original, lang)) + ' ↗</a>' :
        '<button type="button" class="sheet-primary" data-sheet-open="access">' + (request && !owner ? tr("Request access", "Запросить доступ", "Kirish soʻrovi") : tr("Usage terms", "Условия использования", "Foydalanish shartlari")) + '</button>';
      const sourceInPrimary = original && !dataLink && !prepared && !datasetFiles.length && !restricted;
      const sourceLink = original && !sourceInPrimary && !prepared?.withheld ? '<p class="sheet-by"><a href="' + esc(original) + '" target="_blank" rel="noopener"' + metricAction("source_open") + '>' + esc(sourceLabel(original, lang)) + ' ↗</a></p>' : '';
      const metricsMode = datasetMetricMode({ id, kind: record.kind, licenseId: record.license_id, links: record.links, sourceUrl: original, hasFiles: filesFailed ? null : datasetFiles.length > 0, prepared: Boolean(prepared) });
      const info = [
        [tr("Topic", "Тематика", "Mavzu"), topic], [tr("Countries", "Страны данных", "Mamlakatlar"), countries],
        [tr("Data languages", "Языки данных", "Maʼlumotlar tillari"), languages],
        [tr("Formats", "Форматы", "Formatlar"), record.formats],
        [tr("Publication year", "Год публикации", "Nashr yili"), record.publication_year],
      ];
      const passport = sheetMeta(info) + (record.data_version || record.published_at ? renderDatasetVersions(lang) : '') + list(materials.filter(link => !["data", "license", "terms", "example"].includes(link.type) && (link.type !== "source" || safeLink(link.url) !== original))) +
        (prepared ? preparedPassport(prepared, lang, false) : '') +
        related.map(item => '<p><a href="' + esc(datasetUrl({ id: item.slug }, lang)) + '">' + tr("Version prepared by CORE", "Версия, подготовленная CORE", "CORE tayyorlagan versiya") + '</a></p>').join("");
      let access = '<p><b>' + esc(license) + '</b></p>' +
        (record.license_id === "by-agreement" ? '<p class="small">' + tr("Commercial use is under an agreement with CORE; price on request.", "Коммерческое использование — по договору с CORE, цена по запросу.", "Tijoriy foydalanish — CORE bilan shartnoma asosida, narx soʻrov boʻyicha.") + '</p>' : '') +
        (selectedLicense || local(record.usage_terms) ? '<p class="dataset-description">' + esc(licenseDescription(selectedLicense, lang) || local(record.usage_terms)) + '</p>' : '') +
        (documentUrl ? '<p><a href="' + esc(documentUrl) + '" target="_blank" rel="noopener">' + tr("Read the license", "Полный текст лицензии", "Litsenziyaning toʻliq matni") + '</a></p>' : '') +
        list(materials.filter(link => ["license", "terms"].includes(link.type)));
      const requestIdentity = { name: profile?.name || currentUser?.name || "", contact: currentUser?.email || "", organization_name: profile?.organization ? organizationName(profile.organization, lang) : currentUser?.org || "" };
      const requestLoginUrl = store.cabinetUrl("#login/request/" + encodeURIComponent(id) + "/" + lang);
      if (ownerRequest) access += '<div data-record-access-request>' +
        accessRequestForm(lang, id, Boolean(userId), { identity: requestIdentity, loginUrl: requestLoginUrl, loading: Boolean(userId) }) + '</div>';
      else if (request && !owner) access += '<p>' + tr("Describe your request. The CORE team will contact you about the terms.", "Оставьте обращение. Команда CORE свяжется с вами, чтобы обсудить условия.", "Murojaat qoldiring. CORE jamoasi shartlarni muhokama qilish uchun siz bilan bogʻlanadi.") + '</p>' + quickContactForm(lang, id, "buyer");
      if (prepared?.withheld) access += '<p>' + tr("Medical data: CORE publishes neither rows nor a sample, only the description of the preparation. The data and their terms of use are with the authors.", "Медицинские данные: CORE не публикует ни строки, ни образец, только описание подготовки. Данные и условия их использования — у авторов.", "Tibbiy maʼlumotlar: CORE na qatorlarni, na namunani eʼlon qiladi, faqat tayyorlash tavsifini. Maʼlumotlar va ulardan foydalanish shartlari mualliflarda.") + '</p>';
      if (sampleOnly) {
        access += '<p>' + tr("Open data, prepared by CORE. Here is a sample of {n} rows; the full data are published by the authors (link above).", "Открытые данные, подготовлены CORE. Здесь образец из {n} строк, полные данные опубликованы авторами (ссылка выше).", "Ochiq maʼlumotlar, CORE tayyorlagan. Bu yerda {n} qatorlik namuna, toʻliq maʼlumotlarni mualliflar eʼlon qilgan (havola yuqorida).").replace("{n}", nf(prepared.sample_rows)) + '</p>';
        access += '<ul class="dataset-links">' + [
          ["data/" + prepared.file, tr("Sample (CSV)", "Образец (CSV)", "Namuna (CSV)")],
          ["codebook.csv", tr("Field descriptions (CSV)", "Описание полей (CSV)", "Maydonlar tavsifi (CSV)")],
          ["DATASHEET.md", tr("Datasheet and preparation notes", "Описание набора и подготовки", "Toʻplam va tayyorlash tavsifi")],
          ["LICENSE.txt", tr("License and citation", "Лицензия и цитирование", "Litsenziya va iqtibos")],
        ].map(([path, label]) => '<li><a href="' + esc(new URL("app/packages/" + prepared.slug + "/" + path, root).href) + '" download' + (path === "data/" + prepared.file ? metricAction("download") : '') + '>' + label + '</a></li>').join("") + '</ul>';
      }
      const tokens = record.token_count == null ? '' : sheetMeta([
        [tr("Token count", "Количество токенов", "Tokenlar soni"), nf(record.token_count)],
        [tr("Tokenizer", "Токенизатор", "Tokenizator"), record.tokenizer],
        [tr("Counting method", "Метод подсчёта", "Hisoblash usuli"), tokenMethodName(record.token_method, lang)],
        [tr("Material counted", "Посчитанный материал", "Hisoblangan material"), record.token_material],
      ]);
      const demoNote = !owner && record.license_id === "by-agreement" && datasetFiles.length ? '<p class="small muted">' + tr("The demo part is open to everyone. Full files are available after the author grants access.", "Демо-часть открыта всем. Полные файлы — после разрешения автора.", "Namoyish qismi hammaga ochiq. Toʻliq fayllar muallif ruxsatidan keyin.") + '</p>' : '';
      const fileContent = demoNote + (owner && restricted && datasetFiles.length ? '<p class="small muted">' + (record.license_id === "by-agreement" ? tr("Demo files are visible to everyone; the rest only to you and to people you grant access.", "Демо-файлы видны всем; остальные — только вам и тем, кому вы выдали доступ.", "Namoyish fayllari hammaga koʻrinadi; qolganlari faqat sizga va ruxsat bergan kishilaringizga.") : tr("Your files are shown here only to you. Visitors see the description.", "Ваши файлы здесь видны только вам. Посетители видят описание.", "Bu yerda fayllaringiz faqat sizga koʻrinadi. Tashrif buyuruvchilar tavsifni koʻradi.")) + '</p>' : '') + renderDatasetFiles(datasetFiles, lang) +
        (filesFailed ? '<p class="small muted">' + tr("Files could not be loaded.", "Не удалось загрузить список файлов.", "Fayllar roʻyxatini yuklab boʻlmadi.") + ' <button type="button" class="mvp-link" id="retryDatasetFiles">' + tr("Retry", "Повторить", "Qayta urinish") + '</button></p>' : '');
      const data = (sampleOnly ? preparedData(prepared, lang) : '') + fileContent + tokens + list(materials.filter(link => link.type === "example"));
      const sourceLoader = !sampleOnly && !restricted ? renderLoader(sourceMeta, lang) : '';
      const api = sampleOnly ? preparedApiExample(prepared, lang) + '<p><a href="' + esc(new URL("app/index.html#demo/" + id, root).href) + '">' + tr("Try API and SQL in the demo", "Попробовать API и SQL в демо", "Namoyishda API va SQLʼni sinash") + '</a></p>' : sourceLoader;
      const kicker = [record.product_type && record.product_type !== "dataset" && productTypeName(record.product_type), prepared && tr("Preparation example", "Пример подготовки", "Tayyorlash misoli"), topic, countries, owner && statusName(record.publication_status)].filter(Boolean).map(esc).join(" · ");
      const editUrl = store.cabinetUrl("#datasets/edit/" + encodeURIComponent(id));
      const back = publicView ? datasetBackLink(lang, store.catalogUrl(lang)) : '<a class="back" href="#datasets">' + tr("My products", "Мои продукты", "Mening mahsulotlarim") + '</a>';
      view.innerHTML = '<div class="sheet-wrap">' + back + datasetSheet({
        eyebrow: kicker ? '<p class="sheet-kicker">' + kicker + '</p>' : '',
        title: esc(local(record.title)),
        description: local(record.description) ? '<p class="sheet-intro">' + esc(local(record.description)) + '</p>' : renderAbstract(sourceMeta, lang),
        source: (orgLink ? '<p class="sheet-by">' + orgLink + (prepared ? ' · ' + tr("Prepared by CORE", "Подготовлено CORE", "CORE tayyorlagan") : '') + '</p>' : '') + renderAuthors(sourceMeta, lang) + sourceLink + renderDatasetRelease({ publishedAt: record.published_at, updatedAt: record.updated_at, dataVersion: record.data_version, publicationYear: record.publication_year }, lang) + renderDoiLine(record.doi || !sourceMeta ? record : { doi: sourceMeta.doi }, lang),
        facts: sheetFacts([record.record_count == null ? null : nf(record.record_count) + " " + recordUnit(record.record_count, lang), record.formats, license]) + (published ? renderDatasetStats({ id, lang, mode: metricsMode }) : ''),
        actions: '<div class="sheet-actions">' + primary + (ownerRequest && !primary.includes('data-sheet-open="access"') ? '<button type="button" class="sheet-text-action" data-sheet-open="access">' + tr("Request access", "Запросить доступ", "Kirish soʻrovi") + '</button>' : '') + (sourceLoader ? '<button type="button" class="sheet-text-action" data-sheet-open="api">' + tr("Load into code", "Взять в работу", "Kodga olish") + '</button>' : '') + (published ? '<span data-like-slot></span>' : '') + '</div>' + renderCitation(sourceMeta, lang),
        data: sheetSection("data", data, lang),
        passport: sheetSection("passport", passport, lang),
        access: sheetSection("access", access, lang),
        api: sheetSection("api", api, lang),
        usage: '<div id="recordUsage" aria-live="polite"></div>',
      }) +
        (publicView && published ? '<section class="dataset-similar" id="datasetSimilar" hidden></section>' : '') +
        (owner ? '<div class="public-dataset-tools"><a class="btn btn-ghost" href="' + esc(editUrl) + '">' + tr("Edit", "Редактировать", "Tahrirlash") + '</a><button type="button" class="btn btn-primary" id="publishDataset"' + (!published && !profile?.is_verified ? ' disabled' : '') + '>' + (published ? tr("Unpublish", "Снять с публикации", "Nashrdan olish") : tr("Publish", "Опубликовать", "Eʼlon qilish")) + '</button></div><p id="publicationMessage" class="auth-message" role="status"></p>' +
          '<section class="card dataset-doi-panel" data-doi-panel aria-live="polite"></section>' : '') +
        '<section class="dataset-contact" data-guest-only' + (userId ? ' hidden' : '') + '><details class="quick-contact"><summary class="btn btn-ghost">' + tr("Join CORE", "Подключиться", "Qoʻshilish") + '</summary>' + quickContactForm(lang, id) + '</details></section></div>';
      if (publicView) {
        document.title = local(record.title) + " — CORE";
        const canonical = document.querySelector('link[rel="canonical"]');
        if (canonical) canonical.href = datasetUrl(record, lang);
        if (published) {
          const schema = document.createElement("script");
          schema.id = "dataset-schema";
          schema.type = "application/ld+json";
          schema.textContent = JSON.stringify({ "@context": "https://schema.org", "@type": "Dataset", identifier: id, name: local(record.title), description: local(record.description) || sourceMeta?.abstract || "", url: datasetUrl(record, lang), ...(documentUrl ? { license: documentUrl } : {}), ...(record.doi ? { sameAs: doiUrl(record.doi) } : schemaFields(sourceMeta)) });
          document.head.append(schema);
        }
      }
      wireSheetActions(view);
      bindDoiLine(view, lang);
      if (sourceMeta) { bindCitation(view, sourceMeta, lang); bindLoader(view, sourceMeta, lang); }
      if (publicView && published) mountSimilarDatasets(document.getElementById("datasetSimilar"), id, lang);
      if (owner) mountDoiPanel(view.querySelector("[data-doi-panel]"), {
        datasetId: id, licenseId: record.license_id, lang,
        links: { profile: store.cabinetUrl("#account"), edit: editUrl, publication: editUrl + "/publication" },
        onPublished: () => { if (ticket === revision) vDetails(id); },
      });
      bindDatasetVersions(view, id, record.data_version, lang);
      bindDatasetFileDownloads(view, datasetFiles, lang, { onDownloaded: file => {
        if (published) void recordDatasetEvent(id, file.access_level === "partial" ? "sample_download" : "download").then(() => hydrateDatasetStats(view, lang)).catch(() => {});
      } });
      if (filesFailed) document.getElementById("retryDatasetFiles").onclick = () => vDetails(id);
      bindContactForms(view, lang);
      bindAccessRequestForms(view, lang);
      if (ownerRequest && userId) {
        const requestSlot = view.querySelector("[data-record-access-request]");
        const isCurrent = () => ticket === revision && requestSlot?.isConnected;
        const requestProfile = profile ? Promise.resolve(profile) : getProfile(userId).catch(() => null);
        const loadRequest = async ({ focus = false, request = null } = {}) => {
          if (!isCurrent()) return;
          if (!focus) requestSlot.innerHTML = accessRequestForm(lang, id, true, { identity: requestIdentity, loading: true, loginUrl: requestLoginUrl });
          try {
            const [requests, requesterProfile] = await Promise.all([request ? Promise.resolve([request]) : listMyAccessRequests(id), requestProfile]);
            if (!isCurrent()) return;
            if (requesterProfile) {
              requestIdentity.name = requesterProfile.name || requestIdentity.name;
              if (requesterProfile.organization) requestIdentity.organization_name = organizationName(requesterProfile.organization, lang);
            }
            requestSlot.innerHTML = accessRequestForm(lang, id, true, { identity: requestIdentity, request: requests[0] || null, loginUrl: requestLoginUrl });
            bindAccessRequestForms(requestSlot, lang, { onChanged: (saved, options) => loadRequest({ ...options, request: saved }) });
            if (focus) requestSlot.querySelector("[data-access-panel]")?.focus({ preventScroll: true });
          } catch {
            if (!isCurrent()) return;
            requestSlot.innerHTML = '<p class="small muted" role="status">' + tr("Could not check your request.", "Не удалось проверить вашу заявку.", "Soʻrovingizni tekshirib boʻlmadi.") + ' <button type="button" class="mvp-link">' + tr("Retry", "Повторить", "Qayta urinish") + '</button></p>';
            requestSlot.querySelector("button").onclick = () => loadRequest({ focus: true });
            if (focus) requestSlot.querySelector("button").focus({ preventScroll: true });
          }
        };
        void loadRequest();
      }
      if (published) {
        bindDatasetMetricEvents(view, lang);
        if (publicView) void recordDatasetView(view, id, lang);
      }
      if (published) mountLike(view.querySelector("[data-like-slot]"), { id, store, owner, lang });
      if (owner) document.getElementById("publishDataset").onclick = async event => {
        const problem = !published && publicationLicenseMessage(record, lang);
        if (problem) {
          document.getElementById("publicationMessage").innerHTML = esc(problem) + ' <a href="' + esc(editUrl + "/publication") + '">' + tr("Edit publication terms", "Изменить условия публикации", "Nashr shartlarini oʻzgartirish") + '</a>';
          return;
        }
        event.currentTarget.disabled = true;
        try {
          await setPublicationStatus(id, published ? "unpublished" : "published", store.load().user.id);
          toast(published ? tr("Dataset unpublished.", "Карточка снята с публикации.", "Toʻplam nashrdan olindi.") : tr("Dataset published.", "Карточка опубликована.", "Toʻplam eʼlon qilindi."));
          vDetails(id);
        } catch (error) {
          document.getElementById("publicationMessage").textContent = databaseMessage(error);
          event.currentTarget.disabled = false;
        }
      };
      const usageBox = document.getElementById("recordUsage");
      async function loadUsage() {
        try {
          const usage = await fetchDatasetUsage(id);
          if (ticket !== revision || !usageBox.isConnected) return;
          usageBox.innerHTML = renderDatasetUsage(usage, lang);
        } catch {
          if (ticket !== revision || !usageBox.isConnected) return;
          usageBox.innerHTML = '<button type="button" class="btn btn-ghost btn-sm">' + tr("Retry loading examples of use", "Повторить загрузку примеров использования", "Foydalanish misollarini qayta yuklash") + '</button>';
          usageBox.querySelector("button").onclick = loadUsage;
        }
      }
      loadUsage();
    } catch (error) { if (ticket === revision) failed(error, () => vDetails(id)); }
  }
  return { vList, vEditor, vDetails, cancel: () => { revision++; } };
}
