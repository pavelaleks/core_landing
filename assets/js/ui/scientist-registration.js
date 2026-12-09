import { getAccountStore } from "../api/auth.js";
import { listUniversities, organizationName } from "../api/organizations.js";
import { esc } from "./format.js";

export function universityRegistration(hash) {
  const match = /^#(?:login|register)\/university\/([^/]+)$/.exec(hash || "");
  if (!match) return null;
  try {
    const organizationId = decodeURIComponent(match[1]);
    if (!organizationId || organizationId.length > 200) return null;
    return { accountType: "university", organizationId, organizationRole: "contributor" };
  } catch { return null; }
}

export function universityRegistrationContinuation(hash) {
  const initial = universityRegistration(hash);
  return initial ? "/university/" + encodeURIComponent(initial.organizationId) : "";
}

const messages = {
  en: {
    loading: "Loading universities…", choose: "Choose your university from the list.",
    failed: "Could not load universities. Please try again.", retry: "Retry",
    register: "Join CORE", publish: "Publish a result",
    registrationTitle: "Registration for researchers", workTitle: "Continue working with your results",
  },
  ru: {
    loading: "Загружаем список университетов…", choose: "Выберите университет из списка.",
    failed: "Не удалось загрузить университеты. Попробуйте снова.", retry: "Повторить",
    register: "Подключиться", publish: "Опубликовать результат",
    registrationTitle: "Регистрация для учёных", workTitle: "Продолжите работу с результатами",
  },
  uz: {
    loading: "Universitetlar roʻyxati yuklanmoqda…", choose: "Universitetingizni roʻyxatdan tanlang.",
    failed: "Universitetlar yuklanmadi. Qayta urinib koʻring.", retry: "Qayta urinish",
    register: "CORE ga qoʻshilish", publish: "Natijani eʼlon qilish",
    registrationTitle: "Tadqiqotchilar uchun roʻyxatdan oʻtish", workTitle: "Natijalaringiz bilan ishlashni davom ettiring",
  },
};

export async function initScientistRegistration({
  root = document, loadUniversities = listUniversities, store = getAccountStore(),
  navigate = href => { location.href = href; },
} = {}) {
  const form = root.querySelector("[data-scientist-registration]");
  if (!form) return;
  const input = form.elements.university, options = form.querySelector("datalist");
  const status = form.querySelector("[data-university-status]"), submit = form.querySelector('[type="submit"]');
  const lang = root.documentElement.dataset.staticLang || root.documentElement.lang || "en";
  const text = messages[lang] || messages.en;
  let universities = [], loading = false;
  const signedIn = () => Boolean(store?.load().user);
  const cabinetUrl = hash => store?.cabinetUrl(hash) || new URL("../../../app/index.html" + hash, import.meta.url).href;

  function refresh() {
    const user = signedIn();
    root.querySelectorAll("[data-scientist-registration-title]").forEach(element => {
      element.textContent = user ? text.workTitle : text.registrationTitle;
    });
    root.querySelectorAll("[data-scientist-guest]").forEach(element => { element.hidden = user; });
    root.querySelectorAll("[data-scientist-member]").forEach(element => { element.hidden = !user; });
    root.querySelectorAll("[data-scientist-publish]").forEach(link => { link.href = cabinetUrl("#datasets/new"); });
    root.querySelectorAll("[data-scientist-register-link]").forEach(link => {
      link.href = user ? cabinetUrl("#datasets/new") : "#scientist-registration";
      link.textContent = user ? text.publish : text.register;
    });
    input.disabled = submit.disabled = user || loading || universities.length === 0;
  }

  async function load() {
    if (loading) return;
    loading = true;
    form.setAttribute("aria-busy", "true");
    status.textContent = text.loading;
    refresh();
    try {
      const rows = await loadUniversities();
      if (!form.isConnected) return;
      if (!rows.length) throw new Error("No universities available");
      universities = rows.map(row => ({ ...row, label: organizationName(row, lang) + " · " + row.country }));
      universities.sort((a, b) => a.label.localeCompare(b.label, lang));
      options.innerHTML = universities.map(row => '<option value="' + esc(row.label) + '" label="' +
        esc([row.name_en, row.name_ru, row.name_uz, row.name].filter(Boolean).join(" · ")) + '"></option>').join("");
      status.textContent = text.choose;
    } catch {
      if (!form.isConnected) return;
      status.textContent = text.failed;
      const retry = root.createElement("button");
      retry.type = "button";
      retry.className = "btn btn-ghost btn-sm";
      retry.textContent = text.retry;
      retry.onclick = load;
      status.append(" ", retry);
    } finally {
      loading = false;
      form.removeAttribute("aria-busy");
      refresh();
    }
  }

  input.addEventListener("input", () => input.setCustomValidity(""));
  form.onsubmit = event => {
    event.preventDefault();
    if (signedIn()) { navigate(cabinetUrl("#datasets/new")); return; }
    const selected = universities.find(row => row.label === input.value.trim());
    if (!selected) { input.setCustomValidity(text.choose); input.reportValidity(); return; }
    input.setCustomValidity("");
    navigate(cabinetUrl("#register/university/" + encodeURIComponent(selected.id)));
  };
  window.addEventListener("core:account", refresh);
  window.addEventListener("pageshow", refresh);
  refresh();
  await load();
}
