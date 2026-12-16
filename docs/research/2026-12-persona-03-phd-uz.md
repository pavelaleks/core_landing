# Персона 03: Дилноза Рахимова, таянч докторант (PhD), Самарканд

Дата проверки: 16.12.2026. Живой сайт читался через curl (только GET), интерактив восстановлен по исходникам. Поиск воспроизведён на снимке каталога `assets/catalog-index.js` (412 записей, тот же, что страница рисует первым) кодом `assets/js/lib/search-terms.js` через node. Поиск по смыслу посчитан на настоящих векторах: вектор запроса взят GET-запросом у Worker `core-query-embed` (адрес из `assets/config.js`), сходство посчитано с `api/v0/embeddings/bge-m3.bin` по формуле и порогу из `assets/js/api/semantic.js`. Скрипты лежат в `/private/tmp/claude-501/s/403549637628/scratchpad/p03/`.

Замечание к брифу: в `api/v0/catalog.json` только 3 набора (CORE-DS-0001…0003), а не 412. Весь каталог есть только в `assets/catalog-index.js`, `public-catalog.json` и в Supabase.

## Кто я и чего хочу
Мне 29 лет, я таянч докторант СамГУ по экономике водопользования. Тема диссертации: «Suv resurslaridan foydalanish samaradorligi va paxtachilik iqtisodiyoti (Samarqand viloyati misolida)». Пишу по-узбекски. В телефоне у меня кириллица, на ноутбуке латиница. Мне нужны региональные ряды по воде, орошению, урожайности хлопка и населению. Нужны лицензия и готовая ссылка для списка литературы, а ещё хочу проверить журнал перед подачей статьи.

## Сценарии и путь по страницам
1. `https://coredata.uz/uz/` (200). Вижу «412 ta maʼlumotlar toʻplami» и чип-пример «Samarqand». Плитки тем: «Agro va biologiya 88», «Informatika 47», «Ekologiya 46». Плитка «Ochiq — darhol yuklab olish, manba litsenziyasi bilan».
2. `uz/catalog.html?q=suv resurslari`. По словам ноль: «resurslari» нет в словаре, а все слова запроса должны совпасть (И). Выручает поиск по смыслу: модели уходит «water resurslari». Получаю 60 результатов (лимит), сверху «Water Dynamics and Environmental Monitoring Dataset» (0.584) и «Algal flora of the water reservoirs of Fergana valley». Счётчик покажет «Topildi: 60 · soʻz va maʼno boʻyicha».
3. `?q=сув` (кириллица) и `?q=suv`. Одинаково: 15 по словам (`сув → suv → water`), все про гидробионтов и водоёмы. По смыслу добавится ещё около 41, сверху «Water Dynamics…» и «Water-sector investment… rural Kazakhstan».
4. `?q=сув ресурслари`. По словам 0. Модели уходит смесь «water ресурслари», по смыслу 41. Кириллица и латиница дают разные хвосты запроса (подробнее ниже).
5. `?q=paxta` и `?q=пахта`. По словам 0: в каталоге нет слова «cotton». По смыслу 4 результата, все мимо: «Brassicaceae» (0.470), «Data, Code… Traceable Reduced-Order Screening», «FD data», «Labour Market Equilibria». Единственный набор про хлопок, «Genetic Mapping of Fusarium… Gossypium hirsutum» (W7204559157), набирает 0.326, ниже порога 0.43, и не показывается.
6. `?q=paxta hosildorligi`. По словам 0. По смыслу («cotton yield harvest crop») 9 результатов. Ближе к теме «Gone Abat Jap Irrigation Allocation Model» (TIIAME, 2026, csv/xlsx) и наборы про урожайность пшеницы и свёклы.
7. `?q=aholi`. 15 по словам, но 6 из первых 6 — «Additional file N of Genetic polymorphism of Y-chromosome in Kazakh populations»: «population» в генетическом смысле. Регион-слой «Markaziy Osiyoning 48 hududi» тоже есть. `?q=o'zbekiston aholisi` по словам даёт 1 результат, и это генетика хлопка («…Backcross Population»).
8. `?q=Samarqand` и `?q=Самарқанд`. 18 по словам, одинаково для обеих записей: совпадение идёт через синонимы названия СамГУ. По смыслу сверху «Sustainable Tourism… Samarkand» и «Micromycetes… Samarkand».
9. `?q=sug'orish` и `?q=суғориш`. 18 результатов, но первые 6 — пыльца и «Climate Parameters for the Tajik-Uzbek Surface Data Base». Совпадение идёт по названию организации «Tashkent Institute of **Irrigation**…», а не по содержанию набора.
10. `?q=iqlim o'zgarishi`. По словам 0 («o'zgarishi» нет в словаре). По смыслу 7: «Climate Parameters…», «ACADB…». `?q=Zarafshon` даёт 0 по словам.
11. `uz/dataset.html?id=W7202288038` (Gone Abat Jap). По коду `dataset-records.js` вижу английское название, описания нет. Организация: «Toshkent irrigatsiya va qishloq xoʻjaligini mexanizatsiyalash muhandislari instituti». Лицензия сырой строкой «cc-by» без пояснения и без ссылки на текст. Кнопка «Asl nashr (DOI) ↗». DOI-строки с кнопкой «Nusxalash» нет: в базе `doi: null`, хотя `source_url` ведёт на doi.org. Блока «как цитировать» нет.
12. `uz/regions.html` (200). Таблица 48 регионов, кнопки «Jadvalni yuklab olish (CSV)» и «API (JSON)». По Самаркандской области (UZ-SA): население 3 720 100 (2018), городское население 0.374, 10 вузов, 25 402 работы, 18 наборов учёных, 506 медучреждений. Данных по воде, орошению и хлопку нет. В `regions.csv` нет узбекских названий (только `name_en`, `name_ru`), в `regions.json` они есть.
13. `uz/datasets/universities.html` (200). CC0, «Maʼlumotnomani yuklab olish (CSV)». Описание полей на английском.
14. `uz/documents.html` (200). Все лицензии помечены «Rus tilida», ссылки ведут на `../documents/*.html`: `uz/documents/open-cc-by-4-0.html` отдаёт 404, узбекской версии нет. Про внешние «cc-by» и «public-domain» (362 из 412 записей) здесь ничего.
15. `uz/journal-check.html` (200). «Irrigatsiya va melioratsiya» и «Irrigation and Melioration» в OpenAlex находятся (ISSN 2181-8584). «Ирригация ва мелиорация» кириллицей даёт 0, и пользователь увидит «Hech narsa topilmadi».
16. `uz/faq.html`, `uz/how.html` (200). В FAQ: «Kelishuv asosidagi maʼlumotlar uchun kartadan soʻrov yuboring». На `how` в шапке формы русская кнопка «Нужны данные».
17. Запрос доступа (`ui/access-request-form.js`, не отправлял). Форма появляется только у наборов с `license_id = by-agreement`. В Supabase GET-запросом проверено: у всех 412 опубликованных записей `license_id` пустой. Поэтому кнопку «Kirish soʻrovi» я не встречу ни на одной карточке. Если бы встретила, без входа увидела бы «Toʻliq versiyani olish», а после входа поле запроса к автору с текстом «исследования бесплатно после согласия автора».
18. Пустой поиск, «Maʼlumot soʻrash» → форма `#contact` (buyer): «Ish email», «Kompaniya», «Lavozim». Варианты задач: «SI ni oʻqitish…», «Tibbiy turizm…», «Biznes yoki davlat loyihasi…». Роль «Tadqiqotchi» есть, но вопросы рассчитаны на бизнес.

Все 90 внутренних ссылок с проверенных /uz/ страниц отвечают 200 (curl).

## Что понятно
- Узбекский поиск действительно не зависит от алфавита: «сув»/«suv», «суғориш»/«sug'orish», «Самарқанд»/«Samarqand» дают одинаковые результаты (`uz-normalize.js` плюс словарь `UZ` в `search-terms.js`).
- Поиск по смыслу работает с живого сайта: Worker отвечает 200, CORS разрешён для `https://coredata.uz`, файлы векторов на месте. Векторы есть у всех 412 записей.
- Открытые наборы честно ведут на первоисточник (Zenodo, Mendeley, PANGAEA, Dryad).
- Слой регионов и справочник вузов можно скачать CSV одной кнопкой, лицензии указаны (CC-BY-IGO + CORE, CC0).
- Проверка журнала понятная и без вердикта, данные OpenAlex, узбекский перевод полный.

## Что непонятно
- Почему почти всё на английском. Узбекские названия и описания есть только у 7 из 412 записей, у 405 внешних только `title.en` и пустое `desc`.
- Что означает «cc-by» без версии и можно ли брать данные в диссертацию. Как правильно сослаться: ни на карточке, ни в FAQ нет «Qanday iqtibos keltirish».
- Почему на главной написано «Soʻrov boʻyicha — kirishni kimga berishni muallif hal qiladi», если ни у одной записи нет запроса доступа.
- Почему «paxta» даёт «Brassicaceae» и «Labour Market», а набор про Gossypium не показывается.
- Почему на `regions.html` написано «Shartnoma rus yoki ingliz tilida, hisob-kitoblar USD da», а в подвале «Oʻzbekiston rezidentlari bilan hisob-kitob soʻmda».

## Ошибки, тупики, непереведённые места
| № | URL/файл | что не так | доказательство-цитата | важность |
|---|---|---|---|---|
| 1 | `uz/catalog.html`, `uz/how.html`, `uz/regions.html`, `uz/pricing.html`, `uz/organization.html`, `uz/developers.html` | Главная кнопка и вкладка формы на русском | `<a … data-form="buyer" data-ru="Нужны данные">Нужны данные</a>`; ключа «Нужны данные» нет в `assets/i18n-uz.js` (fallback на русский) | высокая |
| 2 | `assets/js/lib/search-terms.js` (UZ) | «paxta»/«пахта» → «cotton» → 0 по словам; по смыслу 4 нерелевантных, Gossypium 0.326 < порога 0.43 | расчёт: `cotton best=0.470 cut=0.430 hits=4: Brassicaceae, …, Labour Market Equilibria` | высокая |
| 3 | `search-terms.js` | Нет слов `resurs`, `ozgarish`, `xojalik`, `hosildorlik` как отдельных; любое неизвестное слово обнуляет поиск по словам (логика И в `catalog.js` `wordMatch`) | «suv resurslari» → 0 по словам; «iqlim o'zgarishi» → 0; «qishloq xo'jaligi» → 1 (томаты) | средняя |
| 4 | `search-terms.js` + `catalog.js` `wordMatch` | Неузбекское слово уходит в модель как есть, и смысл зависит от алфавита | semantic: «water resurslari» против «water ресурслари» (60 и 41 результат, разный состав) | средняя |
| 5 | `catalog.js` `wordMatch` (hay включает `org.en`) | «sug'orish/irrigation» находит всё подряд от TIIAME по названию вуза | первые 6 по `sug'orish` — пыльца, «Climate Parameters for the Tajik-Uzbek Surface Data Base» | средняя |
| 6 | `search-terms.js` `["aholi","population"]` | «aholi» ловит популяционную генетику | `aholi` → «Additional file 2 of Genetic polymorphism of Y-chromosome in Kazakh populations» | средняя |
| 7 | `uz/dataset.html?id=W…` (`dataset-records.js`) | Лицензия сырой строкой, без описания и ссылки | Supabase: `"license":"cc-by","license_id":null`; в коде `licenseName(null) \|\| record.license` | высокая |
| 8 | `dataset-records.js`, `ui/dataset-doi.js` | Нет блока «как цитировать», DOI нельзя скопировать (`doi` null при `source_url=https://doi.org/…`) | `"doi":null,"source_url":"https://doi.org/10.17632/xt3gsf89n9"`; `renderDoiLine` возвращает "" при пустом doi | высокая |
| 9 | Supabase `datasets.license_id` / `uz/index.html`, `uz/faq.html` | Обещан запрос доступа, но ни у одной записи его нет | GET: `license_id=not.is.null` → `[]`; на главной «Soʻrov boʻyicha — kirishni kimga berishni muallif hal qiladi» | средняя |
| 10 | `assets/catalog-index.js` | 405 из 412 карточек на /uz/ только по-английски, без описания | расчёт: «uz titles 7 uz desc 7 of 412» | высокая |
| 11 | `catalog-card.js` (`it.org[lang]`) | На /uz/ названия 47 организаций (198 наборов) кириллицей по-русски | «Евразийский национальный университет имени Л. Н. Гумилёва» в `org.uz` | средняя |
| 12 | `ui/data-labels.js` / `assets/i18n-topics.js` | 4 темы без узбекского перевода в фильтре и на карточке | «Biochemistry, Genetics and Molecular Biology» (18), «Immunology and Microbiology», «Dentistry», «Pharmacology, Toxicology and Pharmaceutics» | средняя |
| 13 | `uz/documents.html` → `documents/*.html` | Лицензии только на русском, узбекских страниц нет | «1.2-loyiha · 2026-yil 24-noyabr · Rus tilida»; `uz/documents/open-cc-by-4-0.html` → 404 | средняя |
| 14 | `uz/datasets/universities.html`, `uz/datasets/uz_medical_facilities.html` | Описание полей на английском | «Persistent CORE ID (UNI-…)», «Name in the national language», «Link to the OpenStreetMap object» (`tools/sync_from_core_hub.py:51-59`) | средняя |
| 15 | `assets/journal-check-page.js` / `lib/journal-check.js` `sourcesUrl` | Название журнала кириллицей не находится, транслитерации нет | OpenAlex: «Ирригация ва мелиорация» → 0, «Irrigatsiya va melioratsiya» → 1 (2181-8584) | средняя |
| 16 | `uz/how.html` meta, `tools/build_site.py:91` | Слово «marketpleys» в описании страницы (в EN там «catalog») | «CORE ning uchta ish modeli (marketpleys, yetkazib beruvchi, …)» | средняя |
| 17 | `uz/dataset.html` (до JS) | Заголовок и meta на английском | `<title>Dataset — CORE</title>`, `content="Research data, original publications, preparation and access terms."` | низкая |
| 18 | `uz/catalog.html` форма | Слово «dataset» на английском в узбекском тексте | «Buyurtma dataset», «Dataset yoki nashrga havola» | низкая |
| 19 | `api/v0/regions.csv` | Нет узбекских названий регионов (в JSON они есть) | заголовок CSV: `iso,country,name_en,name_ru,population,…` | низкая |
| 20 | `uz/regions.html` | `contact-forms.js` подключён дважды | строки 330 и 332: `<script type="module" src="../assets/contact-forms.js…">` | низкая |
| 21 | `uz/index.html` и каталог | Одна тема под двумя названиями | главная «Informatika 47», в фильтре каталога «Kompyuter fanlari» (`i18n-uz.js:422`) | низкая |
| 22 | `uz/regions.html` и подвал | Противоречие о валюте расчётов | «hisob-kitoblar USD da» и «Oʻzbekiston rezidentlari bilan hisob-kitob soʻmda» | низкая |
| 23 | `api/v0/catalog.json` | Называется «catalog», но содержит 3 набора из 412 | `{"datasets":[…3…]}`, а `public-catalog.json` весит 603 КБ | низкая |

Что проверено, а что нет. Пункты 1–16, 19–23 проверены (curl, код, расчёт). Пункт 4 проверен на настоящих векторах. Что именно отрисует браузер в пунктах 7–8, восстановлено по коду и по полям в Supabase, вживую в браузере не смотрела.

## Оценки 1–5
- **Удобство: 3.** Поиск по кириллице и латинице работает, есть CSV одной кнопкой. Но по моим словам («paxta», «suv resurslari») по словам ничего не находится, а по смыслу выдаётся шум.
- **Понятность: 2.** Узбекский интерфейс, но 98% карточек по-английски. Лицензия «cc-by» без объяснения, документы только на русском, русская кнопка «Нужны данные».
- **Готовность взаимодействовать: 3.** Регионы и журнал полезны, я вернусь. Как источник данных для диссертации по воде и хлопку пока не годится, просить данные через бизнес-форму не стану.

## Три главных барьера
1. По моей теме нет данных, а поиск этого не показывает честно: «paxta» выдаёт «Brassicaceae», «aholi» выдаёт генетику, «sug'orish» выдаёт пыльцу. По хлопку, воде и урожайности по районам Самарканда ничего нет. Слой регионов — только демография 2018 года.
2. Нечем сослаться и непонятна лицензия: нет «Qanday iqtibos keltirish», нет DOI для копирования, «cc-by» без версии, документы на русском.
3. Узбекский только снаружи: английские названия карточек, русские названия казахских вузов, «Нужны данные», английские описания полей.

## Цитаты-реакции
- «Сув деб ёздим — 15 та топди, лекин ҳаммаси қисқичбақалар ва сув ўтлари ҳақида. Менга сув ресурслари керак эди.»
- «Paxta deb yozsam — Brassicaceae va mehnat bozori chiqyapti. Bu nima, karam-ku?»
- «Aholi deb qidirsam — Y-xromosoma genetikasi. Men demografiya so'ragandim.»
- «Litsenziya: cc-by. Qaysi versiya? Dissertatsiyada qanday havola beraman — hech qayerda yozilmagan.»
- «Hujjatlar sahifasi o'zbekcha, bosganimda — hammasi rus tilida.»
- «Tugma "Нужны данные" — nega o'zbek sahifasida ruscha?»
- «Viloyatlar jadvali yaxshi, CSV darhol yuklandi. Lekin suv va paxta ko'rsatkichlari yo'q.»
- «Jurnalni lotinda topdi, kirillda — "Hech narsa topilmadi". Telefonimda kirill-ku.»

## Что бы я исправила
1. Добавить в `assets/i18n-uz.js` ключ «Нужны данные» → «Maʼlumot kerak» и пересобрать (`src/catalog.html:53,61`, `src/how.html:71,79`, `src/regions.html:176,184`, `src/pricing.html`, `src/organization.html`).
2. В `assets/js/pages/dataset-records.js` добавить блок «Qanday iqtibos keltirish» (автор/организация, год, название, репозиторий, DOI из `source_url`) с кнопкой «Nusxalash». `renderDoiLine` должен брать DOI из `source_url`, когда `doi` пуст. Для «cc-by» и «public-domain» показывать человеческое название и ссылку на текст лицензии.
3. В `assets/js/lib/search-terms.js` расширить UZ-словарь: resurs, xojalik/xo'jaligi, ozgarish, hosildorlik, viloyat, tuman, Zarafshon. Неизвестные слова не должны обнулять поиск по словам: искать «хотя бы одно слово», а не все. В `catalog.js` не искать тему по названию организации (`org.en` в hay) или давать таким совпадениям меньший вес.
4. Перевести на узбекский описания полей CORE-наборов (`tools/sync_from_core_hub.py`), 4 недостающие темы (`assets/i18n-topics.js`), названия организаций в `org.uz` и сделать `uz/documents/*`. Убрать «marketpleys» из `tools/build_site.py:91`.
5. В `assets/journal-check-page.js` перед запросом в OpenAlex переводить кириллическое название в латиницу через `searchLatin` из `lib/uz-normalize.js`. Для исследователей сделать в форме `#contact` вариант задачи «Dissertatsiya/tadqiqot uchun maʼlumot» без полей «Kompaniya» и «Lavozim».
