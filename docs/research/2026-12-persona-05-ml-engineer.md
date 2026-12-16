# Персона 05: Тимур Расулов, ML-инженер / аналитик данных (агротех-финтех, Ташкент)

## Кто я и чего хочу
- 29 лет, ML-инженер в ташкентской компании, которая делает кредитный скоринг для фермеров. Читаю документацию на английском, говорю по-русски.
- Ищу датасеты: узбекский язык (NER, POS, корпуса для дообучения), сельское хозяйство (урожайность, хлопок, пшеница, орошение), демография по регионам.
- Мне нужен машиночитаемый API: стабильные URL, схема (OpenAPI/Croissant), версия, лицензия на каждую запись, рабочие ссылки на файлы. Ещё лучше, если есть MCP-сервер для нашего внутреннего агента.
- Формы заполнять не хочу, пока не увижу, что данные реально скачиваются скриптом.

## Сценарии и путь по страницам
Всё проверено 16.12.2026 через curl (только GET). Интерактив разобран по исходникам.
1. `https://coredata.uz/` — главная. Ссылок на developers.html, agents.html и `api/v0` нет: в скачанном index.html 0 совпадений `href="developers.html"`, `agents.html`, `api/v0`.
2. `https://coredata.uz/developers.html` — главная страница для меня. Блок «Live now» обещает «an open API without a key, Croissant metadata, an MCP server for AI agents». Ниже пример `curl …/api/v0/datasets/uz_medical_facilities/sample.json`, макет `mcp.json` с `Bearer $CORE_KEY` и подпись «The MCP server is in development».
3. `https://coredata.uz/agents.html` — здесь сказано обратное: «The CORE MCP server is live», дан URL `https://jjwzntypllcumagzbdcn.supabase.co/functions/v1/core-mcp`, «no key required», ссылка на `app/api/v1/openapi.json`.
4. `https://coredata.uz/api/v0/` и `/api/v0/index.json` — 200, JSON, `access-control-allow-origin: *`. Перечислены 8 эндпоинтов. В поле `about` написано: «Full datasets, updates and the MCP server are available under license».
5. Проверил все эндпоинты v0, v1, `hf/` и `app/packages/` (34 URL): все отдают **200**, JSON с `application/json; charset=utf-8`, CSV с `text/csv`, у всех `ACAO: *`. Каталоги `/api/`, `/hf/`, `/mcp/` без имени файла отдают 404 (нет index), `/llms.txt` 404, `/openapi.json` 404. `robots.txt` разрешает всё и указывает sitemap.
6. `https://coredata.uz/app/api/v1/openapi.json` — OpenAPI 3.1, но в нём только 4 пути и `enum` из двух слагов (`uzbek-geography-terms`, `insurance-literacy-syrdarya`). API v0 и каталог из 412 записей в OpenAPI не описаны.
7. `https://coredata.uz/api/v0/public-catalog.json` (590 КБ) — 412 записей. Этот файл есть в `api/v0/`, но в `index.json` его нет. `catalog.json` из index.json содержит только 3 базовых набора.
8. Поиск по своим темам в public-catalog.json: узбекский NLP — UzbekPOS (W7118092909), Uzbek NER Gold (W7167288047), Uzbek 65 million web corpus (W7151504783), UzWordNet, UzEDSA. Агро — AgroTwin (W7172095620), Gossypium QTL (W7204559157), wheat KZ (W7206153935). Демография — Demographic forecast UZ 2020–2050 (W7172538244), `regions.json`. Материал по делу есть.
9. HEAD-запросами проверил 10 случайных `source_url` из public-catalog. 9 из 10 вернули **403** (zenodo.org/doi/…, gbif.org), Harvard Dataverse вернул 202, PANGAEA 200. Повторил те же ссылки обычным GET с User-Agent браузера: Zenodo и Mendeley дают 200, api.gbif.org тоже 200. Ссылки живые, но скрипт с HEAD или curl без UA увидит 403.
10. `https://coredata.uz/catalog.html` — каталог строится в браузере из Supabase (`assets/js/api/datasets.js:42 fetchCatalog`), а не из статического API. Фильтры: страна, область, организация, сортировка. Фильтров по лицензии, формату и языку данных нет.
11. Поиск по смыслу: векторы `api/v0/embeddings/bge-m3.{json,bin}` (412×1024 int8) и Worker `core-query-embed…workers.dev/?q=`. Worker отвечает 200 и на запрос без ключа, но `access-control-allow-origin: https://coredata.uz`, так что из своего фронтенда его не вызвать. Нигде не документирован.
12. `https://coredata.uz/mcp/README.md` — подробная и толковая инструкция: 7 инструментов, Streamable HTTP, без авторизации. Только на русском и лежит вне навигации. GET на URL сервера отдаёт 200 и манифест с 7 инструментами. Вызов `tools/call` (POST) по правилам не делал.
13. `https://coredata.uz/hf/core-ca-research-datasets/README.md` и `…/core-ca-universities/README.md` — готовые карточки Hugging Face. На HF их нет: `huggingface.co/api/datasets?search=core-ca-universities` возвращает `[]`.
14. `app/index.html#demo` (кнопка «Try the API and SQL» на developers.html) — кабинет `<html lang="ru">`, логотип ведёт на `../ru/index.html`, блок API написан только по-русски (`assets/js/pages/dataset-api.js:14–21`).
15. `https://coredata.uz/pricing.html` — про API и MCP ничего: «Open datasets … are free at the source; only a service can be paid for».
16. `https://coredata.uz/organization.html` без `?id=` показывает «Choose an organization in the catalog». Это профиль организации, а не страница «для компаний».
17. Сравнил ru/uz версии developers, agents и pricing.

## Что понятно
- Статический API действительно работает без ключа, с CORS `*`, быстро (GitHub Pages, cache 600 с). Для `requests.get` в пайплайне этого достаточно.
- У трёх базовых наборов есть Croissant 1.0 (`conformsTo: http://mlcommons.org/croissant/1.0`, лицензия URL-ом, `distribution` указывает на sample.csv), версия (`0.1.0`/`1.0.0`) и дата `updated`.
- В `research-datasets.json` и в HF-карточке честно объяснено, откуда 405 из 548 (поле `check`).
- Пакеты двух подготовленных наборов (`app/packages/*.zip`, DATASHEET.md, codebook.csv, LICENSE.txt) скачиваются, 200.
- MCP README подробно объясняет устройство сервера: источники, кэш, протокол, тесты.
- Каталог содержит то, что мне нужно по узбекскому NLP, и это ценно как точка входа.

## Что непонятно
- Сколько версий API? Есть `/api/v0/` (index.json, «version 0.1») и `/app/api/v1/` («CORE static API v1 (MVP)», openapi «1.0.0»). Какая из них основная и какая останется?
- MCP — «live, no key» (agents.html) или «in development, Bearer $CORE_KEY, under license» (developers.html, index.json)?
- Почему у CC0-набора CORE-DS-0001 в public-catalog стоит `"access_type": "request"`, если `datasets/universities/sample.json` отдаёт все 397 записей?
- Где взять полный список из 412 записей по API, если index.json ведёт только на `catalog.json` с тремя наборами?
- Какой язык данных у записи? У 405 из 412 `languages` пустой, у всех 412 `doi` = null (DOI есть только внутри `source_url`), у 405 `record_count` = null.
- Есть ли changelog и гарантии стабильности ID? Внятной политики версий я не нашёл.

## Ошибки, тупики, непереведённые места

| № | URL/файл | Что не так | Доказательство | Важность |
|---|---|---|---|---|
| 1 | developers.html vs agents.html | Противоречие о статусе MCP | developers: «The MCP server is in development — early access on request» (src/developers.html:330), «API live · MCP in development» (:224); agents: «The CORE MCP server is live … no key required» (src/agents.html:38, :190) | высокая |
| 2 | developers.html | Противоречие внутри одной страницы: «Live now» включает MCP, а ниже MCP «in development» | src/developers.html:40 «…Croissant metadata, an MCP server for AI agents» vs :224, :330 | высокая |
| 3 | developers.html | Макет MCP с ключом, которого нет; сервер публичный | src/developers.html:312–315 «mcp.json · mock-up, the address arrives at launch» … `"Authorization": "Bearer $CORE_KEY"` | высокая |
| 4 | api/v0/index.json (tools/build_site.py:332) | API говорит, что MCP только по лицензии | «Full datasets, updates and the MCP server are available under license.» | средняя |
| 5 | developers.html → app/index.html#demo | Обещан ключ API в демо-кабинете, а кабинет пишет «Ключ не нужен»; X-Core-Key убран (docs/tasks/009) | src/developers.html:265 «a prepared dataset, an API key, SQL queries»; assets/js/pages/dataset-api.js:14 «Ключ не нужен» | средняя |
| 6 | api/v0/index.json | Не перечислены public-catalog.json (412 записей), similar.json, regions.csv, embeddings | в `endpoints` 8 ключей, `public_catalog` нет; при этом `/api/v0/public-catalog.json` → 200 | высокая |
| 7 | app/api/v1/openapi.json | OpenAPI описывает только 2 демо-набора, v0 не описан; в ответах нет схем (`"description": "Sample rows"` без `content/schema`) | `"enum": ["uzbek-geography-terms","insurance-literacy-syrdarya"]` | средняя |
| 8 | v0 vs v1 sample.json | Разный формат: в v0 `rows` — это число, в v1 `rows` — массив | v0: `{"dataset":"CORE-DS-0002","rows":50,"records":[…]}`; v1: `{"dataset":"uzbek-geography-terms","sample":true,"rows_total":1196,"rows":[{…}]}` | средняя |
| 9 | api/v0/public-catalog.json | Лицензия на уровне записи неполная и не нормализована: 35 пустых, смесь `cc-by`/`CC-BY-4.0`/`public-domain`/`other-oa`, `license_id` null у всех 412 | напр. W7118092909 UzbekPOS `license: ""`, W6977526656 `""`, W7168278660 Karakalpak corpus `""` | высокая |
| 10 | developers.html | Обещание «каждый датасет с паспортом, схемой и лицензией» не выполняется для 405 внешних записей | src/developers.html:112 «Every dataset ships with a CORE ID, datasheet, field schema and buyer license»; у 405 записей `record_count`, `doi`, `languages` = null | средняя |
| 11 | public-catalog.json CORE-DS-0001 | CC0 и полностью открытый набор помечен «по запросу» | `"license": "CC0-1.0"`, `"access_type": "request"`; sample.json отдаёт `"rows": 397` = все записи | низкая |
| 12 | developers.html | «Названия клиник только по лицензии», а в открытом образце названия есть | src/developers.html:169 «Clinic names and the readiness index are available under license only»; sample.json: `"name": "Zubnoy", "name_ru": "Стоматолог"` | низкая |
| 13 | hf/core-ca-research-datasets/README.md:19 | Цифры по странам не совпадают с «405 datasets with data files» (сумма 554) и с public-catalog (KZ 208, UZ 195, KG 16, TJ 6) | «By country: UZ 290, KZ 243, KG 17, TJ 4»; в jsonl `countries` — строка «KG; KZ», а не массив | средняя |
| 14 | hf/core-ca-research-datasets/README.md | Ссылка на якорь, которого нет; карточки не опубликованы на HF | «Browse and filter it on https://coredata.uz/#catalog» — в index.html нет `id="catalog"`; HF API search → `[]` | низкая |
| 15 | /, catalog.html, pricing.html | developers.html — сирота: на него нет ссылок из шапки и подвала | 0 вхождений `href="developers.html"` в index/catalog/pricing/organization; developers.html не ссылается на agents.html | высокая |
| 16 | app/index.html (кнопка с EN developers.html) | Демо-кабинет и блок API только на русском | app/index.html:2 `<html lang="ru">`; dataset-api.js:14 «Открытый API», «Выполнить запрос», «ИИ-агент» | средняя |
| 17 | mcp/README.md | Документация MCP только на русском и не связана с сайтом | `https://coredata.uz/mcp/README.md` → 200 text/markdown, ни одна страница на него не ссылается | низкая |
| 18 | uz/developers.html, uz/pricing.html (+ src/catalog, organization) | Непереведённая кнопка в UZ | uz_developers.html:441 `data-ru="Нужны данные">Нужны данные</a>` рядом с «Universitetni ulash»; ключа нет в assets/i18n-uz.js | средняя |
| 19 | ru/developers.html, uz/developers.html | Английские комментарии в примере кода и английская запись-пример (допустимо, но не подписано) | «# Public API v0 — works right now, no key needed» на RU-странице | низкая |
| 20 | Worker query-embed | Эмбеддинг-эндпоинт без ключа и без документации; CORS только для coredata.uz; в поддомене личное имя | `access-control-allow-origin: https://coredata.uz`; `core-query-embed.pavel-alekseev-gasu.workers.dev` (assets/config.js:19) | низкая |
| 21 | catalog.html | Нет фильтров по лицензии, формату и языку, хотя данные для них частично есть (`formats`, `license`) | assets/js/pages/catalog.js: метки только «All countries», «All fields», «Organization», «Sort» | средняя |
| 22 | api/v0/regions.json | Демография старая (UZ 2018), а index.json не упоминает CC BY-IGO | `"years": {"UZ":2018,"KZ":2023,"KG":2018,"TJ":2019}`; index.json `licenses`: только CC0 и ODbL | низкая |
| 23 | developers.html | Разное число вузов на одной странице | «397 universities — a registry…» и «All research by 299 universities in UZ, KZ, KG and TJ» | низкая |
| 24 | catalog/organization vs developers/pricing | Разные сроки ответа | «A data sample within 24 hours» (catalog.html, organization.html) vs «we reply within one working day» (developers, pricing) | низкая |
| 25 | source_url (10 случайных) | Zenodo и GBIF отвечают 403 на HEAD и на curl без UA; обычный GET проходит. Это не ошибка CORE, но автоматическую проверку ссылок это ломает | `W7210288741 403 https://zenodo.org/doi/10.5281/zenodo.22541314` (HEAD); GET → 200 `zenodo.org/records/22541315` | низкая |

Слов «marketplace/маркетплейс», «coins/коины/tanga», «поднимем рейтинг» на страницах моего пути (index, developers, agents, pricing, catalog, organization, ru/uz версии) не нашёл.

## Оценки 1–5
- **Удобство: 3.** Статический JSON с CORS `*` без ключа и рабочим Croissant — это хорошо. Но главный список из 412 записей приходится угадывать, два API живут по разным путям, у демо-кабинета русский интерфейс.
- **Понятность: 2.** Три источника по-разному отвечают на базовый вопрос, есть ли MCP и нужен ли ключ (developers.html, agents.html, index.json). Нет одной страницы «API reference».
- **Готовность взаимодействовать: 3.** Каталог по узбекскому NLP полезен как карта источников, и MCP подключу ради пробы. Но лицензию у 35 записей придётся проверять руками, а платить за пилот, пока документация противоречит сама себе, не готов.

## Три главных барьера
1. **Противоречия о MCP и ключе.** developers.html: «in development», `Bearer $CORE_KEY`, «API key» в демо. agents.html: «live, no key». index.json: «under license». Технарь перестаёт доверять всей странице.
2. **Нет единой документации API.** index.json не ведёт на полный каталог (public-catalog.json), OpenAPI описывает два демо-набора, v0 и v1 расходятся по формату, нет llms.txt и ссылки на developers.html из навигации.
3. **Метаданные записей не готовы для автоматического отбора.** Нет языка данных, `doi` и `license_id` пустые, 35 записей без лицензии, лицензии не в формате SPDX. Отфильтровать «узбекский, CC-BY, CSV» скриптом надёжно нельзя.

## Цитаты-реакции
- «Так MCP есть или нет? На одной странице "mock-up", на другой готовая команда `claude mcp add`.»
- «Ключ `$CORE_KEY` мне где получать? А, он вообще не нужен. Тогда зачем его рисовать?»
- «index.json даёт мне три датасета. Остальные 409 я нашёл, только когда полез в папку руками.»
- «UzbekPOS с пустой лицензией — я такое в прод не возьму, пока юрист не сходит на Mendeley.»
- «Croissant есть, это плюс, но только для трёх наборов, а нужны мне как раз внешние.»
- «Нажал "Try the API" на английской странице и попал в кабинет на русском, логотип ведёт на /ru/.»
- «HEAD на Zenodo отдаёт 403. Мой линк-чекер решил бы, что половина каталога мёртвая.»
- «MCP README отличный, но почему он на русском и спрятан в /mcp/?»

## Что бы я исправил
1. **Одна правда про MCP и ключ.** В `src/developers.html` (строки ~40, 224, 312–330) убрать «in development», «mock-up» и `Bearer $CORE_KEY`, вставить реальный URL и команду из agents.html и сослаться на agents.html. В `tools/build_site.py:332` поправить `about` в index.json. В `src/developers.html:265` убрать «an API key».
2. **Полный index.json и одна страница-справочник.** В `tools/build_site.py` добавить в `endpoints` `public_catalog`, `similar`, `regions_csv`, `embeddings`, `openapi` (v1) и ссылку на `mcp/README.md`. Расширить `app/api/v1/openapi.json` на v0 со схемами ответов. Положить `llms.txt`. Добавить ссылку «Developers / API» в шапку или подвал (общий шаблон в `src/`).
3. **Нормализовать метаданные записей** при сборке public-catalog: лицензия в SPDX, `doi` из `source_url`, `languages` хотя бы для NLP-наборов. Пустые лицензии пометить `"unknown"` и показать предупреждение в карточке (`assets/js/ui/catalog-card.js`).
4. **Фильтры по лицензии и формату в каталоге:** `assets/js/pages/catalog.js`, рядом с фильтрами «All countries» и «All fields».
5. **Локализовать демо-кабинет хотя бы на EN** (`assets/js/pages/dataset-api.js`, `app/index.html`), перевести «Нужны данные» в `assets/i18n-uz.js`, исправить цифры по странам в `hf/core-ca-research-datasets/README.md` (считать по `check == "data"`).
