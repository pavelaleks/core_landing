# Персона 10: Hannah Lindqvist, программный менеджер международного фонда открытой науки

Проверено 16.12.2026 на живом сайте https://coredata.uz (только GET через curl) и в исходниках репозитория. Формы не отправлялись.

## Кто я и чего хочу

Я веду портфель грантов по открытым данным в Центральной Азии в условном фонде открытой науки с софинансированием от ЕС. Ищу партнёров на малый грант (seed, 6–12 месяцев), которые собирают и открывают региональные научные данные по FAIR-принципам. Мне нужно понять миссию, открытость (лицензии, код, метаданные), кто команда и в каком юридическом статусе, как обращаются с персональными данными, есть ли измеримые результаты и пилоты, и с кем говорить о партнёрстве. Сайт читаю по-английски; русский и узбекский проверяю выборочно.

## Сценарии и путь по страницам

1. https://coredata.uz/ (200): миссия «Data on Central Asia, for research and business», 412 наборов, обновление ежедневно, «last checked 2026-12-16». Бесплатный DOI через Zenodo, h-index, проверка журнала. В подвале: «CORE is a pilot project by a team from Samarkand».
2. https://coredata.uz/about/ (200): счётчики 412 наборов / 104 организации / 489,943 записи («Reported volume in 7 of 412 datasets», честная оговорка). Рейтинг вузов, примеры наборов с пометкой «demonstrations, not confirmation of a university partnership». Форма «Tell us what you need» с вкладками Partner / University.
3. https://coredata.uz/how.html (200): «Closed by default», «Rights and personal data — before any sale», «The university sees who bought its data and why». Кнопки: I need data / Bring my university on board / For investors. Варианта для фонда или донора нет.
4. https://coredata.uz/faq.html (200): источники (Zenodo, GBIF, Dryad и др. через OpenAlex и DataCite), поиск по смыслу BGE-M3, правило отбора «данные или статья». Понятно и прозрачно.
5. https://coredata.uz/privacy.html (200): «Draft · rev. 2», «Launch Lab 21, Samarkand & Tashkent», «Until our legal entity is registered, the team acts as the data controller». Контакт: личный gmail-адрес. Перечислены подрядчики: FormSubmit, GitHub Pages, Google Fonts, jsDelivr.
6. https://coredata.uz/documents.html (200): три лицензии (Metadata only / By agreement / CC BY 4.0), шаблон DUA и шаблон согласия. Все документы помечены «Draft 1.2 · Russian», английских версий нет; оговорка «The original texts name the platform Univercore».
7. https://coredata.uz/documents/open-cc-by-4-0.html (200): `lang="ru"`, плейсхолдер «Оператор Univercore: [полное наименование юридического лица и реквизиты]».
8. https://coredata.uz/pricing.html (200): «Free for researchers. Universities and companies by agreement», «by contract, in soums; we are signing letters of intent now».
9. https://coredata.uz/organization.html (200): без `?id=` JS показывает «Choose an organization in the catalog» (assets/js/pages/organization.js:21). Это профиль организации из каталога, а не страница для компаний. Для компаний фактически служит developers.html.
10. https://coredata.uz/agents.html (200): «The CORE MCP server is live … no key required», URL на supabase.co. Агенты и сервисы честно помечены «concept».
11. https://coredata.uz/developers.html (200): «Built by us — 3 databases», 397 вузов, 482,572 работы, 2,982 медучреждения, «405 datasets», «548 records … 143 have no data files». Блок MCP: «mcp.json · mock-up, the address arrives at launch», ключ Bearer. Контракты: «company details on request».
12. https://coredata.uz/catalog.html (200): каталог отрисовывается JS; в статике только заголовок и оговорка «Data in external repositories are provided under the terms stated at the source».
13. https://coredata.uz/digests.html (200): три подборки от 2026-11-24, «Catalog checked 2026-12-16 · no new datasets in 30 days».
14. https://coredata.uz/rankings.html (200): рейтинг вузов по открытым наборам. Nazarbayev University 46, NUUz 21. Источники и даты указаны.
15. https://coredata.uz/api/v0/index.json и public-catalog.json (200): посчитал лицензии, страны и использование.
16. Выборочно ru/uz: /ru/about/, /uz/about/ (цифры 412 / 104 совпадают), /ru|uz/{developers,agents,documents,how,pricing,faq}.html, у всех правильный `lang`.
17. Проверка ссылок: 127 внутренних ссылок с 14 англоязычных страниц, все отвечают 200.
18. GitHub API `repos/pavelaleks/core_landing`: `"visibility": "public"`, `"license": null`.

## Что понятно

- Миссия и охват: каталог исследовательских данных авторов из вузов UZ, KZ, KG, TJ. Источники и метод отбора описаны в FAQ подробно и честно.
- Статус пилота заявлен в подвале каждой страницы. В privacy прямо сказано, что юрлица нет. Демонстрационные наборы помечены как «not confirmation of a university partnership». Агенты и сервисы помечены как «concept». Для донора это хороший знак: сайт не изображает зрелость, которой нет.
- Есть элементы FAIR: постоянные CORE ID, Croissant-метаданные (`/api/v0/datasets/universities/croissant.json`), открытый статический JSON API без ключа, DOI через Zenodo, связки с ROR, Wikidata, OpenAlex. Реестр вузов под CC0 можно скачать целиком («The full registry is free to download», datasets/universities.html).
- Привязка к открытой инфраструктуре: Zenodo (CERN), OpenAlex, DataCite. Поиск на открытой модели BGE-M3.
- Языковой паритет в целом есть: EN/RU/UZ-версии всех проверенных страниц существуют, `lang` выставлен верно, цифры на /about/ совпадают во всех трёх языках.
- Доступность в базовом объёме: все `<img>` декоративные с `alt=""` (часть с `aria-hidden`), есть `aria-label` у навигации, `:focus-visible`, `prefers-reduced-motion`. Основной текст контрастный (`--muted #6b645a` на `#faf7f2` ≈ 5.5:1).
- Слов «marketplace», «coins», «tanga» и обещаний «поднимем рейтинг» на проверенных англоязычных страницах нет.

## Что непонятно

- **Кто команда?** Нигде нет имён, ролей, опыта и консультативного совета. Единственный след: «Launch Lab 21» и личный gmail в privacy.html. Для due diligence этого мало.
- **Кто получит грант?** Юрлица нет, а на pricing и в подвале написано «residents of Uzbekistan are invoiced in soums», на developers: «company details on request». Неясно, кто выставляет счета и подписывает DUA или DPA.
- **Модель устойчивости.** Сайт одновременно говорит про открытые данные и про продажу («before any sale», «who bought its data», «buyer license», «Clinic names … available under license only»). Как открытая миссия сочетается с коммерческой моделью, нигде не объяснено. Нет страницы о governance и о том, кто решает, что открыто.
- **Измеримые результаты.** Счётчики просмотров и скачиваний есть только на карточке набора (assets/js/ui/dataset-metrics.js). Сводных цифр (скачивания, зарегистрированные учёные, выданные DOI, вузы с письмами о намерениях) нет нигде. В `public-catalog.json` все 6 записей `usage` демонстрационные (`is_demo: true`), у 0 из 412 наборов есть `doi`.
- **Код.** Репозиторий публичный, но лицензии в нём нет, и сайт на него не ссылается. Открытый ли это код в смысле open source, непонятно.
- **Региональный баланс.** По странам в каталоге: KZ 208, UZ 195, KG 16, TJ 6. Для программы по всей Центральной Азии это важно, но на сайте не обсуждается.
- **Партнёрство для фонда.** Формы есть, но тип «фонд / донор / грант» не предусмотрен. Ближайший вариант «Investor» с подсказкой «Stage, ticket size, thesis.» (assets/app.js:577) рассчитан на венчурного инвестора.

## Ошибки, тупики, непереведённые места

| № | URL / файл | Что не так | Доказательство | Важность |
|---|---|---|---|---|
| 1 | https://coredata.uz/agents.html vs https://coredata.uz/developers.html vs /api/v0/index.json | Три разных статуса MCP-сервера | agents: «The CORE MCP server is live … no key required»; developers: «RAG … API live · MCP in development», «mcp.json · mock-up, the address arrives at launch», `"Authorization": "Bearer $CORE_KEY"`; index.json: «Full datasets, updates and the MCP server are available under license» | высокая |
| 2 | https://coredata.uz/privacy.html vs assets/js/api/contact-requests.js, assets/config.js | В privacy названы не все обработчики. Все формы пишут в Supabase (`client.from("contact_requests").insert`), а privacy называет только FormSubmit. Поиск отправляет запрос на Cloudflare Worker (`searchEmbedUrl: …workers.dev`), и это не упомянуто | privacy: «FormSubmit (USA) delivers form submissions to our mailbox.»; contact-requests.js:15 `client.from("contact_requests").insert(record)` | высокая |
| 3 | https://coredata.uz/privacy.html vs assets/js/api/dataset-metrics.js | Заявлено «no tracking cookies», но в localStorage создаётся постоянный идентификатор посетителя, а события view и download уходят в Supabase. Это не раскрыто | privacy: «no tracking cookies, no ad pixels»; dataset-metrics.js:4 `VISITOR_KEY = "core-dataset-visitor-v1"`, randomUUID | средняя |
| 4 | https://coredata.uz/privacy.html | Заявление об анонимизации шире реальности: 405 из 412 наборов собраны из чужих репозиториев, CORE их не обрабатывает | «Datasets in the CORE catalog are anonymized before release.» vs faq: «we collect open datasets that researchers … have already deposited» | средняя |
| 5 | https://coredata.uz/how.html, https://coredata.uz/developers.html vs privacy.html | Противоречие о месте хранения данных | how: «Data is stored under the country's law»; developers: «Storage follows Uzbekistan's Personal Data Law»; privacy: «Data you send through the form is therefore transferred outside Uzbekistan» | средняя |
| 6 | https://coredata.uz/developers.html | Создаётся впечатление, что юрлицо есть: обещаны «реквизиты компании», хотя юрлица нет | «A sample licence, DPA and company details on request.» | высокая (для донора) |
| 7 | https://coredata.uz/documents.html, /documents/open-cc-by-4-0.html | Все юридические документы только по-русски и называют другую платформу; на EN-странице это объяснено мелким шрифтом | «Draft 1.2 · 24 November 2026 · Russian»; «The original texts name the platform Univercore»; в документе «Оператор Univercore: [полное наименование юридического лица и реквизиты]», `<html lang="ru">` | средняя |
| 8 | https://coredata.uz/developers.html | Цифры в одном блоке расходятся: «every university» = 397 из 428 учреждений, а публикации «by 299 universities» | «397universities — a registry of every university in the region»; «Records428 institutions, of them 397 universities»; «All research by 299 universities in UZ, KZ, KG and TJ» | средняя |
| 9 | https://coredata.uz/ и /about/ vs /developers.html | 412 наборов на главной против 405 на developers без пояснения, что 412 = 405 найденных + 7 собственных или демо | index: «412 datasets»; developers: «405 open datasets by the region's scholars — in the catalog» | низкая |
| 10 | https://coredata.uz/developers.html | ODbL-набор с ограничением «только по лицензии». Предполагаю юридический риск: для производной от OSM базы ODbL требует share-alike | «LicenseODbL-1.0»; «Clinic names and the readiness index are available under license only.» | средняя |
| 11 | https://coredata.uz/uz/how.html, uz/pricing.html, uz/developers.html, uz/catalog.html, uz/organization.html, uz/regions.html | Главная кнопка на узбекских страницах написана по-русски: в assets/i18n-uz.js нет ключа «Нужны данные» | uz/how.html:96 `data-ru="Нужны данные">Нужны данные</a>` рядом с «Universitetni ulash», «Investorlarga»; `grep -c "Нужны данные" assets/i18n-uz.js` → 0 | средняя |
| 12 | /api/v0/index.json | Контакт API ведёт на якорь, которого нет на главной | `"contact": "https://coredata.uz/#contact"`; в index.html нет `id="contact"`, есть только `id="request"` | низкая |
| 13 | /api/v0/public-catalog.json vs datasets/universities.html | Реестр под CC0 помечен в каталоге как «по запросу», хотя скачивается свободно | CORE-DS-0001: `"license": "CC0-1.0"`, `"access_type": "request"`; страница: «The full registry is free to download» | низкая |
| 14 | /api/v0/public-catalog.json | У 35 из 412 наборов нет лицензии. Для FAIR (R1.1) это пробел, и на сайте он не показан сводно | подсчёт `license` = null: 35; digests: «UzbekPOS … License not specified» | средняя |
| 15 | github.com/pavelaleks/core_landing | Публичный репозиторий без лицензии, сайт на него не ссылается | GitHub API: `"visibility": "public", "license": null`; в корне репозитория нет файла LICENSE | средняя |
| 16 | https://coredata.uz/how.html, pricing.html, organization.html (форма) | Нет типа обращения для фонда или партнёра; «Investor» с подсказкой про размер чека | assets/app.js:577 `investor: { org: ["Fund / organization" …], msg: ["Stage, ticket size, thesis." …] }` | средняя |
| 17 | assets/styles.css:4, 35 | Класс `.note` (13.5px, цвет `--dim #8a8378`) на фоне `#faf7f2` даёт контраст ≈ 3.5:1, ниже WCAG AA 4.5:1 | `.note{font-size:13.5px;color:var(--dim)…}` | низкая |
| 18 | все EN-страницы | Нет skip-link «к содержимому», хотя у шапки два меню и переключатель языков | `grep -ci skip` → 0 на всех 14 страницах | низкая |
| 19 | подвал всех страниц | Ссылка «Privacy» ведёт на documents.html, а не на privacy.html | `[documents.html] Privacy` | низкая |
| 20 | https://coredata.uz/about/ (форма) | Вкладка «Partner» по умолчанию активна, но скрытое поле `type` равно `university`. Предполагаю, что JS сбросит значение при инициализации (setType) | about/index.html:255 `class="on" data-t="buyer"` и :258 `value="university"` | низкая |

## Что было бы при отправке формы (по коду, не отправлял)

- Все контактные формы (диалог `#leadForm` на how, pricing, catalog, organization, developers и about, а также короткие формы `[data-quick-contact]`) проходят через `bindContactForms` (assets/js/ui/contact-form.js) и `sendContactRequest` (assets/js/api/contact-requests.js). Запись вставляется в таблицу Supabase `public.contact_requests`, анонимной роли разрешён только INSERT, RLS включён (supabase/migrations/20261125020940_contact_requests.sql). Триггер `contact_requests_notify_admin` шлёт письмо администратору со ссылкой на `/app/admin.html#requests`.
- Отправляются: имя, контакт или email, комментарий, организация, роль, сценарий, ссылка, тип (`buyer`, `university`, `researcher`, `investor`, `participation`), язык, URL страницы без hash, `consent=true` и `consent_version '2026-11-24'`. Пользователь увидит «Thank you! Your request has been received.»
- `formEndpoint: "https://formsubmit.co/ajax/…"` в assets/config.js не используется ни одним JS-модулем, поэтому privacy описывает устаревший путь.
- Донору пришлось бы выбрать «Investor» и заполнить поле «Stage, ticket size, thesis.». Это неподходящая рамка для гранта.

## Оценки 1–5

- **Удобство: 3.** Навигация и языки работают, битых ссылок нет. Но информация для партнёра разбросана по how, developers, privacy и documents, а отдельной страницы «About the team / partner with us» нет.
- **Понятность: 3.** Миссия и источники данных объяснены отлично. Модель «открыто + продаём» и разные статусы MCP сбивают с толку.
- **Готовность взаимодействовать: 2.** Миссия попадает в нашу программу, но без названной команды, без получателя средств, без сводных метрик и с расхождениями в privacy я не смогу передать проект в комитет.

## Три главных барьера

1. **Не видно, кто команда и кто получит деньги.** Юрлицо отсутствует (это честно сказано в privacy), но developers обещает «company details», а pricing выставляет счета в сумах. Имён и ролей нет нигде.
2. **Privacy и управление данными противоречат коду и друг другу.** Не названы Supabase и Cloudflare, не раскрыт постоянный visitor ID, «stored under the country's law» расходится с «transferred outside Uzbekistan», анонимизация заявлена на чужие наборы, документы существуют только по-русски и называют «Univercore».
3. **Нет измеримых результатов и ясной открытой модели.** Нет сводных скачиваний и DOI (0 DOI в API, все примеры использования демо), у 35 наборов нет лицензии, у кода тоже нет лицензии, а язык продаж («buyer license», «who bought its data») конфликтует с ролью open-data грантополучателя.

## Цитаты-реакции

- «I like that they say "pilot" on every page and label demos as demos. That's rarer than you'd think.»
- «Who exactly am I talking to? There's no team page, just a Gmail address in a draft privacy notice.»
- «Developers says "company details on request", while privacy says there's no legal entity yet. Which is it?»
- «The MCP server is "live, no key" on one page and a "mock-up, arrives at launch" on the next. That makes me doubt the other claims.»
- «Your privacy notice lists FormSubmit, but your code writes to Supabase. My compliance team will catch that in five minutes.»
- «Open data, FAIR, Croissant, great. Then "buyer license" and "who bought its data". I need to understand what stays open if we fund you.»
- «Give me one number: how many downloads, how many DOIs minted, how many universities signed. I couldn't find any.»
- «Kyrgyzstan 16 and Tajikistan 6 out of 412. For a Central Asia programme, I'd want a plan for that.»

## Что бы я исправил(а)

1. **Страница «Team & status» / «Partner with us»** (src/about.html, новый раздел): имена и роли основателей, «Launch Lab 21», честная формулировка «no legal entity yet; grants can be received via [fiscal host, если появится]». Убрать «company details on request» из src/developers.html или заменить на «operator details will be published once the entity is registered».
2. **Синхронизировать privacy с кодом** (privacy.html; источник шаблона рядом с src/documents.html): назвать Supabase (регион), Cloudflare Workers (поисковый запрос), localStorage-идентификатор для счётчиков (assets/js/api/dataset-metrics.js). Убрать противоречие «stored under the country's law» в src/how.html и src/developers.html. Сузить фразу об анонимизации до наборов CORE.
3. **Один статус MCP** во всех местах: src/agents.html, блок «For AI agents · preview» и карточка RAG в src/developers.html, поле `about` в генераторе /api/v0/index.json.
4. **Публичная страница метрик** (например, раздел в src/about.html): наборы по странам и лицензиям, число без лицензии, выданные DOI, суммарные скачивания из dataset-metrics, число вузов с письмами о намерениях. Добавить LICENSE в репозиторий и ссылку на GitHub в подвале.
5. **Тип обращения «Funder / partner»** в форме (src/how.html, src/pricing.html, src/about.html; тексты в assets/app.js FORM_TEXT; значение в CHECK `request_type` в новой миграции supabase). Попутно добавить ключ «Нужны данные» в assets/i18n-uz.js, поднять контраст `.note` в assets/styles.css и добавить skip-link.
