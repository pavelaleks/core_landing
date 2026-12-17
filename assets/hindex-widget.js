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
      let { candidates } = await searchAuthor(orcidLike(q) ? { orcid: q } : { name: q });
      // The cabinet picks this ORCID up after sign-up and searches by it at once (another tab is fine).
      if (orcidLike(q)) { try { localStorage.setItem("core-science-orcid", q.trim().replace(/^https?:\/\/orcid\.org\//, "")); } catch {} }
      /* 014: "Хасанов Самарканд" finds nobody — extra words (a city, a university) break the name search.
         Retry once with the first two words and say so. */
      const words = orcidLike(q) ? [] : q.split(/\s+/).filter(Boolean), shortName = words.slice(0, 2).join(" ");
      let retried = false;
      if (!candidates.length && words.length > 2) { ({ candidates } = await searchAuthor({ name: shortName })); retried = true; }
      const cyrillic = !orcidLike(q) && /[А-Яа-яЁёЎўҚқҒғҲҳ]/.test(q);
      const hint = retried && candidates.length ? '<p class="small muted">' + esc(tr("Searched by name only: “" + shortName + "”. Cities and universities in the query get in the way.", "Искали только по имени: «" + shortName + "». Город и вуз в запросе мешают поиску.", "Faqat ism boʻyicha qidirildi: «" + shortName + "». Soʻrovdagi shahar va OTM qidiruvga xalaqit beradi.")) + '</p>' : '';
      result.innerHTML = !candidates.length
        ? esc(cyrillic
          ? tr("Nobody found. Type the name in Latin letters, as in your papers: surname and initial, without city or university.", "Никого не нашли. Напишите ФИО латиницей, как в статьях: фамилия и инициал, без города и вуза.", "Hech kim topilmadi. Ismni maqolalardagidek lotincha yozing: familiya va bosh harf, shahar va OTMsiz.")
          : tr("Nobody found. Check the ORCID iD or type only the surname and initial, as in your papers, without city or university.", "Никого не нашли. Проверьте ORCID или напишите только фамилию и инициал, как в статьях, без города и вуза.", "Hech kim topilmadi. ORCIDʼni tekshiring yoki faqat familiya va bosh harfni maqolalardagidek yozing, shahar va OTMsiz."))
        : hint + '<ul class="hindex-list">' + candidates.map(c => '<li><b>' + esc(c.name) + '</b>' + (c.institution ? ' · ' + esc(c.institution) : '') +
            '<span class="hindex-figures"><span>' + esc(tr("works in OpenAlex", "работ в OpenAlex", "OpenAlexʼdagi ishlar")) + ': <b>' + Number(c.works_count || 0).toLocaleString("ru-RU") + '</b></span>' +
            '<span>' + esc(tr("h-index by OpenAlex", "h-index по OpenAlex", "OpenAlex boʻyicha h-index")) + ': <b>' + (c.h_index ?? "—") + '</b></span></span></li>').join("") + '</ul>' +
          '<p class="small muted">' + esc(H_INDEX_NOTE[lang] || H_INDEX_NOTE.en) + '</p>' +
          '<p><a class="btn btn-primary btn-sm" href="' + esc(register) + '">' + esc(tr("See your list of works and papers without your university — free sign-up", "Список ваших работ и статьи без вашего вуза — после бесплатной регистрации", "Ishlaringiz roʻyxati va OTM koʻrsatilmagan maqolalar — bepul roʻyxatdan oʻtgandan keyin")) + '</a></p>';
    } catch (error) {
      result.textContent = profileErrorMessage(error, lang);
    } finally { button.disabled = false; }
  });
}
