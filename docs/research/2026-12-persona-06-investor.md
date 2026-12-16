# Персона 06: Daniel Hartmann, партнёр акселератора / pre-seed инвестор (Берлин)

## Кто я и чего хочу
Партнёр европейского акселератора, отбираю команды из Startup Alley (21.12.2026). У стенда у меня 3 минуты на сайт с телефона, вечером 15 минут с ноутбука. Читаю только по-английски. Хочу за 3 минуты понять: какую проблему решаете, для кого, как зарабатываете, есть ли тракшн, кто команда, чем вы лучше Zenodo/Hugging Face, какой рынок, и как вам написать после выставки. Скептичен к «демо-сайтам» без людей и цифр.

Дата проверки: 2026-12-16, живой сайт https://coredata.uz (GitHub Pages, last-modified 16 Dec 2026), чтение только через GET.

## Сценарии и путь по страницам
1. https://coredata.uz/ (200) — H1 «Data on Central Asia, for research and business», «412 datasets…», поиск, h-index, DOI для учёных, 3 датасета CORE, дайджесты. Кнопки «For investors» нет. Меню: Catalog, Pricing, For researchers, University rankings, About CORE.
2. https://coredata.uz/about/ (200) — «A catalog of research data», цифры 412 / 104 / 489,943, топ-3 рейтинга, «Who can use the data», FAQ для вузов. Ни команды, ни основателей, ни контакта, кроме формы.
3. https://coredata.uz/pricing.html (200) — таблица из 4 строк: «free», «by contract, in soums; we are signing letters of intent now», «price on request», «by contract». Ни одной цифры. Здесь впервые вижу «For investors».
4. https://coredata.uz/how.html (200) — «The data path… Five stages and three ways», сам интерактив рендерится JS (`assets/how-page.js`, `#howApp`). На страницу не ведёт ни одна ссылка сайта (см. ошибки).
5. https://coredata.uz/developers.html (200) — самая сильная страница для меня: «Central Asia's knowledge, licensed for AI», 397 вузов / 482,572 работ / 2,982 клиник, «Why not just download it free from Zenodo or Hugging Face?», 4-недельный пилот, лицензия, DPA. Но из меню главной сюда не попасть.
6. https://coredata.uz/agents.html (200) — MCP «live», агенты «concept». Честная разметка готовности, но противоречит developers.html.
7. https://coredata.uz/organization.html (200) — без `?id=` JS пишет «Choose an organization in the catalog»; это не «страница для компаний», а профиль организации. С `?id=UNI-KZ-0132` — профиль Nazarbayev University (JS, `assets/js/pages/organization.js:21-29`).
8. https://coredata.uz/catalog.html, rankings.html, digests.html, faq.html (все 200) — каталог и рейтинги рендерятся JS; дайджесты все датированы 2026-11-24.
9. https://coredata.uz/home-b.html и https://coredata.uz/landing-2.html (200, 261 и 287 байт) — заглушки-редиректы на `/` и `/about/`, `noindex`, canonical, в sitemap.xml отсутствуют. Не сбивают.
10. https://coredata.uz/nonexistent-page-xyz → 404 (настоящий статус), 404.html: «Page not found», ссылки на каталог и главную, `noindex`.
11. Попытка follow-up: ищу email / Telegram / LinkedIn / имя основателя — не нахожу нигде (grep по всем EN-страницам: 0 совпадений `mailto:`, `t.me/`, `linkedin`). Telegram-кнопки скрыты: `assets/config.js` → `telegram: ""`. Остаётся только форма (Supabase `contact_requests`, `assets/js/api/contact-requests.js`). Форму не отправлял; по коду после отправки будет «Thank you! Your request has been received.» без указания срока и того, кто ответит.

## Что понятно
- Регион и объект: открытые научные данные вузов UZ/KZ/KG/TJ, каталог 412 наборов, связка с OpenAlex/ROR.
- Целевые клиенты на developers.html: AI-лабы, локальные LLM-команды, EdTech, министерства, вузы.
- Отличие от Zenodo/HF сформулировано хорошо (developers.html): «143 (26%) hold no data», нормализация к ICD-10/LOINC/ATC, права на каждую запись.
- Честность про стадию: «CORE is in its pilot stage», агенты помечены «concept», демо помечены «not confirmation of a university partnership».
- Техническая глубина реальна: открытый API без ключа (`/api/v0/index.json` отдаёт JSON), Croissant, OpenAPI (`app/api/v1/openapi.json` — 200), MCP-эндпоинт.
- Мобильность: на всех проверенных страницах `viewport=width=device-width, initial-scale=1`; в `assets/styles.css` бургер-меню ≤980px (стр. 908), сетки схлопываются в 1 колонку на ≤700/600/520px.
- OG: у всех ключевых страниц есть og:title/description/image, `assets/og.png` отдаётся (200, 273 KB).

## Что непонятно
- Кто команда? Ни одного имени, роли, фото, LinkedIn. Единственное — «CORE is a pilot project by a team from Samarkand.» в футере.
- Тракшн: сколько зарегистрированных учёных, выданных DOI, запросов, пилотов, LOI? Есть только «we are signing letters of intent now» (pricing.html) без числа.
- Бизнес-модель: на pricing.html нет ни одной цифры, хотя футер и FAQ ссылаются на «prices». Кто платит первым — вузы, AI-лабы или министерства? Сайт продаёт всем сразу (DOI учёным, h-index, проверка журналов, рейтинги вузов, клиники для медтуризма, MCP для агентов).
- Рынок: нет ни одной цифры о размере рынка или спросе на центральноазиатские данные/языки.
- Какой продукт главный — каталог (главная), «research data catalog for grants» (about), «licensed for AI» (developers) или «агенты» (agents)? Три разных слогана в футерах.
- Готов ли MCP: «live», «in development» или «under license»? Три разных ответа.
- Почему каталог «updated daily», если в дайджестах «no new datasets in 30 days»?

## Ошибки, тупики, непереведённые места

| № | URL/файл | что не так | доказательство-цитата | важность |
|---|---|---|---|---|
| 1 | весь сайт; `src/about.html` | Нет команды и контактов для follow-up: ни email, ни Telegram, ни LinkedIn, ни имени основателя | about/: единственное упоминание — «CORE is a pilot project by a team from Samarkand.»; `assets/config.js`: `telegram: ""`; grep `mailto:|t.me/|linkedin` по EN-страницам — 0 | высокая |
| 2 | https://coredata.uz/ (`src/index.html`) | На главной нет пути для инвестора; кнопка «For investors» (`data-form="investor"`) есть только на how/pricing/developers/regions; на index нет даже модального окна `#contact` | `grep -c 'data-form="investor"' index.html` = 0; `grep -c '<dialog\|leadForm' index.html` = 0 | высокая |
| 3 | `/api/v0/index.json` (`tools/build_site.py:333`) | Контакт в API ведёт на `https://coredata.uz/#contact`, а на главной нет элемента/диалога `#contact` — человек попадает на верх главной, форма не открывается | `"contact": "https://coredata.uz/#contact"`; на index есть только `id="request"` | средняя |
| 4 | how.html | Страница-сирота: ни одна страница сайта на неё не ссылается | `grep -l 'href="how.html'` по EN-страницам: только how.html | средняя |
| 5 | developers.html | Главная B2B/инвест-страница не в меню и не на главной; ссылки только с agents.html и how.html | `grep -l 'href="developers.html'`: agents, developers, how | высокая |
| 6 | developers.html ↔ agents.html ↔ api/v0/index.json | Противоречие о статусе MCP | agents: «The CORE MCP server is live… no key required»; developers: «API live · MCP in development», «mcp.json · mock-up, the address arrives at launch», «The MCP server is in development — early access on request»; index.json: «the MCP server are available under license» | высокая |
| 7 | pricing.html, faq.html, футер всех страниц | Обещаны цены, которых нет | FAQ: «Prices for ready datasets and data made to order are on the pricing page.»; pricing: только «free / by contract / price on request / by contract»; футер: «Prices are indicative and are not a public offer» | высокая |
| 8 | index.html vs digests.html | «Updated daily» рядом с «нет новых наборов за 30 дней» — сигнал стагнации | index: «The catalog is updated daily, last checked 2026-12-16»; digests: «Catalog checked 2026-12-16 · no new datasets in 30 days»; все три дайджеста «2026-11-24» | средняя |
| 9 | developers.html | Разнобой в числе вузов/организаций | «397 universities»; «428 institutions, of them 397 universities»; «All research by 299 universities»; about/: «Organizations 104» | средняя |
| 10 | about/ (`tools/public_data.py:123`) | Метрика выглядит как натяжка: объём известен для 7 из 412 наборов | «Data records 489,943 Reported volume in 7 of 412 datasets» | средняя |
| 11 | developers.html | Обещание лицензии «к каждому набору» при том, что тексты лицензий ещё на юр. проверке | «Every dataset ships with a CORE ID, datasheet, field schema and buyer license» vs «The texts are under legal review» | средняя |
| 12 | how.html | Утверждение о продажах, которых, судя по сайту, ещё нет | «The university sees who bought its data and why.» | низкая |
| 13 | index.html (`tools/build_site.py:480`) | На главной нет `twitter:card` и `og:image:width/height` (на остальных есть) — превью ссылки в X/LinkedIn может быть мелким | index: только og:image; how/about/pricing: `twitter:card=summary_large_image` | низкая |
| 14 | rankings.html (`tools/rankings.py:111`) | Кнопка «← Home» ведёт не на главную, а на researchers.html | `href="researchers.html#rankings">← Home` | низкая |
| 15 | organization.html | Без `?id=` — пустая страница «Choose an organization in the catalog» + блок контакта; meta description общий для всех организаций | `assets/js/pages/organization.js:21-23`; og:title «Organization — CORE» | низкая |
| 16 | developers.html | Кириллица в EN-примере кода | `"specialties" : "диагностика;стоматология"` (реальные данные, допустимо, но для EN-аудитории стоит пояснить) | низкая |
| 17 | `assets/config.js` (публичный) | Служебный комментарий и личный gmail в публичном конфиге — при тех-дью-дилидженсе выглядит незавершённо | «Fill in before going live.»; `formEndpoint`/`contactEmail` — личный адрес gmail | низкая |
| 18 | весь сайт | Разные слоганы в футере | «Research results, their authors and new opportunities to collaborate.» (index/agents/faq) vs «University research data — for new research and collaboration.» (pricing/how/catalog) | низкая |

Не найдено: слов «marketplace», «coins», обещаний «поднимем рейтинг» в EN-версии — нет. home-b.html / landing-2.html — безвредные `noindex`-редиректы, в sitemap их нет. 404 отдаёт реальный статус 404. Проверка внутренних ссылок (319 относительных href с 10 страниц) — все 319 ссылок отдают 200, битых нет.

Предполагаю (не проверено в браузере): 3D-граф на developers.html (WebGL) тяжёлый для телефона у стенда на выставочном Wi-Fi; длинные строки в `<pre>` с curl требуют горизонтального скролла.

## Оценки 1–5
- Удобство: 3 — мобильная вёрстка есть, но лучшие для меня страницы (developers, how) не найти из меню; на главной нет «For investors».
- Понятность: 2 — пять разных позиционирований (каталог для учёных, DOI, рейтинги, лицензированные данные для ИИ, агенты, клиники); нет цифр по деньгам, тракшну и рынку; противоречия про MCP и цены.
- Готовность взаимодействовать: 2 — продукт выглядит технически живым (API реально отвечает), но без людей, email и тракшна я не понимаю, кому писать; анонимная форма с «we reply within one working day» — слабый follow-up для инвестора.

## Три главных барьера
1. Нет команды и прямого контакта: ни имени, ни email, ни LinkedIn/Telegram — после выставки мне некому написать.
2. Нет тракшна и бизнес-модели в цифрах: pricing без цен, LOI без числа, нет пользователей/DOI/пилотов, «no new datasets in 30 days».
3. Размытый фокус и противоречия: главный B2B-питч (developers.html) спрятан, а MCP одновременно «live», «in development» и «under license».

## Цитаты-реакции
- «Nice — an actual JSON API that answers without a key. But who built it? I can't find a single name.»
- «Pricing page, four rows, zero numbers. "Price on request" is not a business model.»
- «"We are signing letters of intent now" — how many, with whom? Give me one number.»
- «Is this a data marketplace for AI labs or a DOI tool for Uzbek scientists? The home page and the developers page tell different stories.»
- «The best page is developers.html, and I only found it by guessing the URL.»
- «MCP is live on one page and a mock-up on the next. That makes me doubt the rest.»
- «Updated daily, but nothing new in 30 days? That reads like the pipeline is stalled.»
- «I'd follow up — if there were an email. I'm not filling an anonymous form to talk to a founder.»

## Что бы я исправил
1. Команда и контакт: блок «Team» на about/ (имена, роли, LinkedIn/ORCID — только реальные данные, реквизиты юрлица не выдумывать) и видимый email/Telegram для партнёров; заполнить `telegram` в `assets/config.js`. Файлы: `src/about.html`, `assets/config.js`.
2. Путь инвестора с главной: ссылка «For companies & AI» (developers.html) и «How it works» в меню, кнопка «For investors» и диалог `#contact` на главной; поправить `contact` в API на существующий якорь. Файлы: шаблон навигации (`<!--CORE_SITE_NAV-->` в `tools/build_site.py`), `src/index.html`, `tools/build_site.py:333`.
3. Одна полоса тракшна (proof strip) на главной/about: реальные числа — каталог, зарегистрированные учёные, выданные DOI, число LOI/пилотов, дата — только проверяемые. Убрать «489,943… in 7 of 412». Файлы: `src/index.html`, `src/about.html`, `tools/public_data.py:123`.
4. Синхронизировать статус MCP на всех страницах и в `api/v0/index.json`. Файлы: `src/developers.html:224,312,330`, `src/agents.html:38,190`, `tools/build_site.py`.
5. Pricing: либо ориентиры «от … » для пилота/лицензии, либо убрать из FAQ фразу о ценах на pricing-странице; добавить строку о том, кто первый платящий клиент. Файлы: `src/pricing.html`, `src/faq.html:54`. Плюс: `twitter:card` на главной и «← Home» в рейтингах (`tools/rankings.py:111`).
