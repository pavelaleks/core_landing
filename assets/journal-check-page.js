/* "Check a journal" (task 015): anonymous OpenAlex Sources lookup by ISSN or title.
   Shows facts and warnings with reasons; no verdict, no Scopus data. */
import { parseIssn, issnChecksumOk, sourcesUrl, summarize } from "./js/lib/journal-check.js";

const lang = document.documentElement.dataset.staticLang || "en";
const tr = (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const nf = value => Number(value || 0).toLocaleString(lang === "en" ? "en-US" : "ru-RU");
const yesNo = value => value ? tr("yes", "да", "ha") : tr("no", "нет", "yoʻq");

function warningText(w) {
  if (w.code === "growth") return tr(
    `Works grew from ${nf(w.before)} in ${w.from} to ${nf(w.after)} in ${w.to} (×3 or more). Sudden growth is common in journals that accept almost everything.`,
    `Число работ выросло с ${nf(w.before)} в ${w.from} до ${nf(w.after)} в ${w.to} (в 3 раза и больше). Резкий рост часто бывает у журналов, которые принимают почти всё.`,
    `Ishlar soni ${w.from} yildagi ${nf(w.before)} tadan ${w.to} yilda ${nf(w.after)} taga oshdi (3 baravar va undan koʻp). Keskin oʻsish deyarli hamma narsani qabul qiladigan jurnallarda koʻp uchraydi.`);
  if (w.code === "oa_not_doaj") return tr(
    "Open access, but not in DOAJ. DOAJ checks the peer-review and licensing of open journals; check why it is not listed.",
    "Журнал открытого доступа, но его нет в DOAJ. DOAJ проверяет рецензирование и лицензии открытых журналов — выясните, почему журнала там нет.",
    "Ochiq kirishli jurnal, lekin DOAJ da yoʻq. DOAJ ochiq jurnallarning taqriz va litsenziyalarini tekshiradi — nega u yerda yoʻqligini aniqlang.");
  if (w.code === "apc_not_doaj") return tr(
    `Open access, charges authors about $${nf(w.apc)}, and is not in DOAJ. DOAJ checks peer review and licensing of open journals; check why it is not listed.`,
    `Журнал открытого доступа, берёт с авторов около $${nf(w.apc)} и не входит в DOAJ. DOAJ проверяет рецензирование и лицензии открытых журналов — выясните, почему журнала там нет.`,
    `Ochiq kirishli jurnal, mualliflardan taxminan $${nf(w.apc)} oladi va DOAJ ga kirmaydi. DOAJ ochiq jurnallarning taqriz va litsenziyalarini tekshiradi — nega u yerda yoʻqligini aniqlang.`);
  return "";
}

function card(s) {
  const bars = Math.max(1, ...s.years.map(y => y.works));
  const issn = s.issn.length ? s.issn.join(", ") : "—";
  return '<article class="card jc-card">' +
    '<h3>' + esc(s.name) + '</h3>' +
    '<p class="small muted">' + esc([s.publisher, s.country].filter(Boolean).join(" · ") || tr("Publisher not stated", "Издатель не указан", "Nashriyot koʻrsatilmagan")) + '</p>' +
    '<dl class="jc-facts">' +
      '<div><dt>ISSN</dt><dd>' + esc(issn) + '</dd></div>' +
      '<div><dt>' + tr("In DOAJ", "В DOAJ", "DOAJ da") + '</dt><dd>' + yesNo(s.inDoaj) + '</dd></div>' +
      '<div><dt>' + tr("Open access", "Открытый доступ", "Ochiq kirish") + '</dt><dd>' + yesNo(s.isOa) + '</dd></div>' +
      '<div><dt>' + tr("Fee for authors (APC)", "Плата с авторов (APC)", "Mualliflar toʻlovi (APC)") + '</dt><dd>' + (s.apc == null ? tr("no data", "нет данных", "maʼlumot yoʻq") : "$" + nf(s.apc)) + '</dd></div>' +
      '<div><dt>' + tr("Works in OpenAlex", "Работ в OpenAlex", "OpenAlex dagi ishlar") + '</dt><dd>' + nf(s.works) + '</dd></div>' +
    '</dl>' +
    '<div class="jc-years" aria-label="' + esc(tr("Works per year", "Работ в год", "Yiliga ishlar")) + '">' +
      s.years.map(y => '<div><span class="jc-bar" style="height:' + Math.round(4 + 56 * y.works / bars) + 'px"></span><b>' + nf(y.works) + '</b><span class="small muted">' + y.year + '</span></div>').join("") +
    '</div>' +
    (s.warnings.length
      ? '<ul class="jc-warn">' + s.warnings.map(w => '<li>' + esc(warningText(w)) + '</li>').join("") + '</ul>'
      : '<p class="small muted">' + tr("No warning signs in OpenAlex data. This is not a guarantee.", "По данным OpenAlex предупреждающих признаков нет. Это не гарантия.", "OpenAlex maʼlumotlarida ogohlantiruvchi belgilar yoʻq. Bu kafolat emas.") + '</p>') +
    '<p class="small">' + tr("Is it on the list of the Higher Attestation Commission (OAK)? Check the commission's official list. ", "Входит ли журнал в перечень ОАК — проверьте по официальному перечню комиссии. ", "OAK roʻyxatiga kiradimi — komissiyaning rasmiy roʻyxatidan tekshiring. ") +
      tr("Indexed in Scopus? Check on ", "Индексируется ли в Scopus — проверьте на ", "Scopus da indekslanadimi — ") + '<a href="https://www.scopus.com/sources" target="_blank" rel="noopener">scopus.com/sources</a>' + tr(".", ".", " saytida tekshiring.") + '</p>' +
    (s.id ? '<p class="small muted"><a href="' + esc(s.id) + '" target="_blank" rel="noopener">' + tr("Record in OpenAlex", "Запись в OpenAlex", "OpenAlex dagi yozuv") + '</a></p>' : '') +
  '</article>';
}

for (const form of document.querySelectorAll("[data-journal-form]")) {
  const result = form.parentElement.querySelector("[data-journal-result]");
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const q = form.q.value.trim(), button = form.querySelector("button");
    if (!q) return;
    const issn = parseIssn(q);
    if (issn && !issnChecksumOk(issn)) {
      result.textContent = tr("This ISSN has a wrong check digit — probably a typo. Copy it from the journal's site.", "У этого ISSN неверная контрольная цифра — вероятно, опечатка. Скопируйте его с сайта журнала.", "Bu ISSN ning nazorat raqami notoʻgʻri — ehtimol, xato. Uni jurnal saytidan nusxalang.");
      return;
    }
    button.disabled = true;
    result.textContent = tr("Searching OpenAlex…", "Ищем в OpenAlex…", "OpenAlexʼda qidirilmoqda…");
    try {
      const response = await fetch(sourcesUrl(q), { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("OpenAlex " + response.status);
      const data = await response.json();
      const year = new Date().getFullYear();
      const sources = (data.results || []).map(source => summarize(source, year));
      result.innerHTML = sources.length
        ? sources.map(card).join("")
        : esc(issn
          ? tr("OpenAlex does not know this ISSN. A real journal usually has it in OpenAlex; ask the journal for its ISSN record at portal.issn.org.", "OpenAlex не знает этот ISSN. У настоящего журнала он обычно есть; проверьте запись ISSN на portal.issn.org.", "OpenAlex bu ISSN ni bilmaydi. Haqiqiy jurnalda u odatda bor; ISSN yozuvini portal.issn.org da tekshiring.")
          : tr("Nothing found. Try the ISSN or the exact title.", "Ничего не нашли. Попробуйте ISSN или точное название.", "Hech narsa topilmadi. ISSN yoki aniq nomni kiriting."));
    } catch {
      result.textContent = tr("OpenAlex did not answer. Try again in a minute.", "OpenAlex не ответил. Попробуйте через минуту.", "OpenAlex javob bermadi. Bir daqiqadan keyin urinib koʻring.");
    } finally { button.disabled = false; }
  });
}
