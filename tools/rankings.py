"""Build both university rankings from the public catalog and the current registry."""
from collections import Counter, defaultdict
import json
import re
from pathlib import Path
from string import Template
from urllib.parse import quote

from public_data import ROOT, esc, tr


PANEL = Template(Path(ROOT, "src", "rankings-panel.html").read_text(encoding="utf-8"))
TOPICS = Path(ROOT, "assets", "i18n-topics.js").read_text(encoding="utf-8")
TOPIC_RU = json.loads(TOPICS[TOPICS.index("{"):TOPICS.rindex("}") + 1])
FIELD_NAMES = {
    "Computer Science": ("Информатика", "Informatika"),
    "Biochemistry, Genetics and Molecular Biology": ("Биохимия, генетика и молекулярная биология", "Biokimyo, genetika va molekulyar biologiya"),
    "Dentistry": ("Стоматология", "Stomatologiya"),
    "Immunology and Microbiology": ("Иммунология и микробиология", "Immunologiya va mikrobiologiya"),
    "Pharmacology, Toxicology and Pharmaceutics": ("Фармакология, токсикология и фармацевтика", "Farmakologiya, toksikologiya va farmatsevtika"),
}
COUNTRIES = {
    "KZ": ("Kazakhstan", "Казахстан", "Qozogʻiston"), "KG": ("Kyrgyzstan", "Кыргызстан", "Qirgʻiziston"),
    "TJ": ("Tajikistan", "Таджикистан", "Tojikiston"), "UZ": ("Uzbekistan", "Узбекистан", "Oʻzbekiston"),
}
# Supplements of an article and titles that name nothing are not datasets of their own (same rule as the harvest).
SUPPLEMENT = re.compile(r"^(additional file|supplementary|supplemental|supporting information|appendix)\b|^(data|dataset|fd data|raw data)$", re.I)
SHORT_NAMES = {"UNI-KZ-0098": "КазНУ", "UNI-KZ-0070": "ЕНУ", "UNI-UZ-0132": "НУУз", "UNI-UZ-0180": "УрГУ",
               "UNI-UZ-0138": "СамГУ", "UNI-UZ-0157": "ТУИТ", "UNI-UZ-0147": "ТашГТУ", "UNI-UZ-0137": "СамГМУ"}


def ranked(counts):
    rows = []
    previous = None
    for index, (uid, value) in enumerate(sorted(counts.items(), key=lambda pair: (-pair[1], pair[0])), 1):
        if value != previous:
            place = index
            previous = value
        rows.append({"id": uid, "value": value, "place": place})
    return rows


def collect(universities, records, works_date):
    registry = {u["id"]: u for u in universities}
    by_field = defaultdict(Counter)
    total = Counter()
    last_update = ""
    for row in {r["id"]: r for r in records}.values():
        uid = row.get("organization_id")
        if uid not in registry or row.get("publication_status") != "published" or row.get("kind") != "open":
            continue
        title = row.get("title")
        title = (title.get("en") or next(iter(title.values()), "")) if isinstance(title, dict) else (title or "")
        if SUPPLEMENT.search(title.strip()):
            continue
        total[uid] += 1
        if row.get("category"):
            by_field[row["category"]][uid] += 1
        last_update = max(last_update, (row.get("updated_at") or "")[:10])
    works = {uid: u["works_count"] for uid, u in registry.items() if type(u.get("works_count")) is int and u["works_count"] > 0}  # no works, no place
    return {"registry": registry, "open": {"": ranked(total), **{f: ranked(v) for f, v in by_field.items()}},
            "works": ranked(works), "open_date": last_update, "works_date": works_date}


def field_label(key, lang, uz):
    if key in FIELD_NAMES:
        return tr(lang, key, *FIELD_NAMES[key])
    ru = TOPIC_RU.get(key, key)
    return tr(lang, key, ru, uz.get(ru, ru))


def university_label(row, lang, full):
    local = row.get("name_national") if lang == "uz" and row["country"] == "UZ" else row.get("name_" + lang)
    name = local or row.get("name_en" if lang == "uz" else "name") or row.get("name") or row["id"]
    code = row["country"]
    result = {"name": name, "country": tr(lang, *COUNTRIES[code]) if code in COUNTRIES else code}
    if full:
        aliases = [row.get(k) for k in ("name", "name_ru", "name_en", "name_national", "acronyms")] + [SHORT_NAMES.get(row["id"])]
        result["aliases"] = " ".join(dict.fromkeys(s for s in aliases if s and s != name))
    return result


def render(snapshot, lang, uz, *, full, explain_basis=False):
    def t(en, ru, uz_text):
        return tr(lang, en, ru, uz_text)

    limit = 5 if full else 3
    open_lists = {key: rows if full else rows[:limit] for key, rows in snapshot["open"].items()}
    works = snapshot["works"] if full else snapshot["works"][:limit]
    ids = sorted({row["id"] for group in [*open_lists.values(), works] for row in group})
    labels = {uid: university_label(snapshot["registry"][uid], lang, full) for uid in ids}
    payload = json.dumps({"universities": labels, "open": open_lists, "works": works},
                         ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    options = sorted(((field_label(f, lang, uz), f) for f in open_lists if f), key=lambda p: p[0].casefold())
    fields = "".join(f'<option value="{esc(key)}">{esc(label)}</option>' for label, key in options)
    first = open_lists[""][:limit]
    rows = []
    for row in first:
        label = labels[row["id"]]
        href = "organization.html?id=" + quote(row["id"], safe="")
        value = format(row["value"], ",").replace(",", "," if lang == "en" else "\u202f")
        rows.append(f'<tr><td>{row["place"]}</td><td><strong><a href="{href}">{esc(label["name"])}</a></strong>'
                    f'<small>{esc(label["country"])}</small></td><td>{value}</td></tr>')
    empty = t("No universities found.", "Вузы не найдены.", "Universitetlar topilmadi.")
    search = ""
    if full:
        search = (f'<label class="rank-search">{t("Find a university", "Поиск вуза", "Universitetni qidirish")}'
                  f'<input type="search" placeholder="{t("Name or abbreviation", "Название или сокращение", "Nomi yoki qisqartmasi")}" autocomplete="off"></label>')
        actions = (f'<div class="rank-pager"><span data-range aria-live="polite"></span>'
                   f'<button type="button" data-step="-1" aria-label="{t("Previous page", "Предыдущая страница", "Oldingi sahifa")}" disabled>←</button>'
                   f'<button type="button" data-step="1" aria-label="{t("Next page", "Следующая страница", "Keyingi sahifa")}">→</button></div>')
    else:
        actions = (f'<a class="btn btn-primary btn-sm" data-full-list href="rankings.html">'
                   f'{t("Find your university", "Найти свой вуз", "Universitetingizni toping")} →</a>')

    def source(label, date):
        return esc(label) + (f' · <time datetime="{esc(date)}">{esc(date)}</time>' if date else "")

    back = (f'<a data-back class="rank-back" href="researchers.html#rankings">← {t("For researchers", "Для учёных", "Olimlar uchun")}</a>' if full else "")
    method = method_block(t, snapshot) if full else ""
    scope = t("Kazakhstan, Kyrgyzstan, Tajikistan and Uzbekistan", "Казахстан, Кыргызстан, Таджикистан и Узбекистан", "Qozogʻiston, Qirgʻiziston, Tojikiston va Oʻzbekiston")
    if explain_basis:
        scope += ". " + t("Two rankings: by the number of open datasets and by the number of research works.",
                          "Два рейтинга: по числу открытых датасетов и по числу научных работ.",
                          "Ikki reyting: ochiq maʼlumotlar toʻplamlari soni va ilmiy ishlar soni boʻyicha.")
    return PANEL.substitute(
        mode="full" if full else "preview", limit=limit, back=back,
        art=('<img class="page-art" src="assets/illustrations/hero-rankings.webp" width="720" height="720" alt="" aria-hidden="true" decoding="async">' if full else ""), heading="h1" if full else "h2",
        title=t("University rankings", "Рейтинги вузов", "Universitetlar reytinglari"),
        scope=scope,
        open_tab=t("Open data", "Открытые данные", "Ochiq maʼlumotlar"), works_tab=t("Research works", "Научные работы", "Ilmiy ishlar"),
        search=search, field_label=t("Research field", "Область данных", "Ilmiy soha"), all_fields=t("All fields", "Все области", "Barcha sohalar"), fields=fields,
        rank=t("Rank", "Место", "Oʻrin"), university=t("University", "Вуз", "Universitet"),
        datasets=t("Datasets", "Наборы", "Toʻplamlar"), works=t("Works", "Работы", "Ishlar"), empty=empty,
        rows="".join(rows) or f'<tr><td colspan="3">{empty}</td></tr>',
        open_source=source(t("Source — CORE catalog", "Источник — каталог CORE", "Manba — CORE katalogi"), snapshot["open_date"]),
        works_source=source(t("Source — OpenAlex", "Источник — OpenAlex", "Manba — OpenAlex"), snapshot["works_date"]),
        actions=actions, of=t("of", "из", "/"), payload=payload, method=method,
    )


def method_block(t, snapshot):
    """How both rankings are counted: what goes in, what is left out, the cut-off date, how to report an error."""
    items = [
        t("<b>Open data.</b> Published open datasets in the CORE catalog with at least one author affiliated with the university. "
          "Affiliations come from the repository record (DataCite, matched by the university's ROR identifier) or from OpenAlex. "
          "Data about the region by outside authors is not counted.",
          "<b>Открытые данные.</b> Опубликованные открытые наборы в каталоге CORE, у которых хотя бы один автор указал этот вуз. "
          "Аффилиация берётся из записи репозитория (DataCite, по идентификатору ROR вуза) или из OpenAlex. "
          "Данные о регионе от авторов из других стран не засчитываются.",
          "<b>Ochiq maʼlumotlar.</b> CORE katalogidagi eʼlon qilingan ochiq toʻplamlar, ularning kamida bitta muallifi shu universitetni koʻrsatgan. "
          "Affiliatsiya repozitoriy yozuvidan (DataCite, universitetning ROR identifikatori boʻyicha) yoki OpenAlex dan olinadi. "
          "Boshqa mamlakatlar mualliflarining mintaqa haqidagi maʼlumotlari hisobga olinmaydi."),
        t("What is left out: supplements of an article (“Additional file…”, “Supplementary…”), records with no real title, older versions of the same dataset. "
          "A dataset with authors from several universities is currently credited to one of them; crediting every university is planned.",
          "Не засчитываются: приложения к статьям («Additional file…», «Supplementary…»), записи без осмысленного названия, старые версии того же набора. "
          "Набор с авторами из нескольких вузов сейчас засчитывается одному из них; засчитывать всем вузам мы планируем.",
          "Hisobga olinmaydi: maqolalarga ilovalar («Additional file…», «Supplementary…»), mazmunli nomi yoʻq yozuvlar, shu toʻplamning eski versiyalari. "
          "Bir necha universitet mualliflari boʻlgan toʻplam hozircha ulardan biriga hisoblanadi; barchasiga hisoblash rejalashtirilgan."),
        t("<b>Research works.</b> The number of works of the institution in OpenAlex, all years and all types (articles, books, theses, datasets). "
          "This is OpenAlex coverage, not an official count; Scopus and Web of Science give other numbers. "
          "Only universities of the CORE registry with at least one work in OpenAlex are listed ({ranked} of {registry}).",
          "<b>Научные работы.</b> Число работ организации в OpenAlex за все годы, всех типов (статьи, книги, диссертации, наборы данных). "
          "Это охват OpenAlex, а не официальный учёт; в Scopus и Web of Science числа другие. "
          "В списке только вузы реестра CORE, у которых в OpenAlex есть хотя бы одна работа ({ranked} из {registry}).",
          "<b>Ilmiy ishlar.</b> Tashkilotning OpenAlex dagi ishlari soni, barcha yillar va barcha turlar (maqolalar, kitoblar, dissertatsiyalar, maʼlumotlar toʻplamlari). "
          "Bu OpenAlex qamrovi, rasmiy hisob emas; Scopus va Web of Science da raqamlar boshqacha. "
          "Roʻyxatda faqat OpenAlex da kamida bitta ishi bor CORE reyestri universitetlari ({ranked} / {registry}).").format(ranked=len(snapshot["works"]), registry=len(snapshot["registry"])),
        t("Equal values share a place. Universities with no open datasets are not listed in the open-data ranking. "
          "Cut-off dates are shown under each table.",
          "Одинаковые значения делят одно место. Вузы без открытых наборов в рейтинг открытых данных не попадают. "
          "Дата среза указана под каждой таблицей.",
          "Bir xil qiymatlar bitta oʻrinni boʻlishadi. Ochiq toʻplamlari yoʻq universitetlar ochiq maʼlumotlar reytingiga kirmaydi. "
          "Maʼlumotlar sanasi har bir jadval ostida koʻrsatilgan."),
        t('Wrong name, a missing dataset or a dataset credited to the wrong university? <a href="researchers.html#contact">Tell us</a> and we will correct it.',
          'Неверное название, пропущен набор или он засчитан не тому вузу? <a href="researchers.html#contact">Напишите нам</a>, исправим.',
          'Nomi notoʻgʻri, toʻplam tushib qolgan yoki boshqa universitetga hisoblangan? <a href="researchers.html#contact">Bizga yozing</a>, tuzatamiz.'),
    ]
    return ('<details class="rank-method"><summary>' + t("How the rankings are counted", "Как считаются рейтинги", "Reytinglar qanday hisoblanadi")
            + "</summary><ul>" + "".join("<li>" + item + "</li>" for item in items) + "</ul></details>")
