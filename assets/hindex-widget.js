/* "Find your h-index in a minute": anonymous OpenAlex lookup by ORCID or name.
   Shows only the number of works and the OpenAlex h-index; the list of works needs an account. */
import { searchAuthor, profileErrorMessage } from "./js/api/science.js";
import { H_INDEX_NOTE } from "./js/lib/h-index.js";

const lang = document.documentElement.dataset.staticLang || "en";
const tr = (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const orcidLike = value => /^(https?:\/\/orcid\.org\/)?\d{4}-?\d{4}-?\d{4}-?\d{3}[\dXx]$/.test(value.trim());

for (const form of document.querySelectorAll("[data-hindex-form]")) {
  const result = form.parentElement.querySelector("[data-hindex-result]");
  const register = new URL("app/index.html#register/science", new URL("./", document.baseURI).href.replace(/\/(ru|uz)\/$/, "/")).href;
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const q = form.q.value.trim(), button = form.querySelector("button");
    if (!q) return;
    button.disabled = true;
    result.textContent = tr("Searching OpenAlex…", "Ищем в OpenAlex…", "OpenAlexʼda qidirilmoqda…");
    try {
      const { candidates } = await searchAuthor(orcidLike(q) ? { orcid: q } : { name: q });
      result.innerHTML = !candidates.length
        ? esc(tr("Nobody found. Check the ORCID iD or type the name in Latin letters, as in your papers.", "Никого не нашли. Проверьте ORCID или напишите ФИО латиницей, как в статьях.", "Hech kim topilmadi. ORCIDʼni tekshiring yoki ismni maqolalardagidek lotincha yozing."))
        : '<ul class="hindex-list">' + candidates.map(c => '<li><b>' + esc(c.name) + '</b>' + (c.institution ? ' · ' + esc(c.institution) : '') +
            '<span class="hindex-figures"><span>' + esc(tr("works", "работ", "ishlar")) + ': <b>' + Number(c.works_count || 0).toLocaleString("ru-RU") + '</b></span>' +
            '<span>h-index: <b>' + (c.h_index ?? "—") + '</b></span></span></li>').join("") + '</ul>' +
          '<p class="small muted">' + esc(H_INDEX_NOTE[lang] || H_INDEX_NOTE.en) + '</p>' +
          '<p><a class="btn btn-primary btn-sm" href="' + esc(register) + '">' + esc(tr("See the works and papers without your university — free sign-up", "Список работ и статьи без вашего вуза — после бесплатной регистрации", "Ishlar roʻyxati va OTM koʻrsatilmagan maqolalar — bepul roʻyxatdan oʻtgandan keyin")) + '</a></p>';
    } catch (error) {
      result.textContent = profileErrorMessage(error, lang);
    } finally { button.disabled = false; }
  });
}
