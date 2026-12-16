Статус: развёрнуто на проде 16.12.2026; кабинет с входом вживую не проверен

# 012 — журнал разработки

## Сделано

- Миграция `supabase/migrations/20261218000000_scientist_profile.sql`:
  - `scientist_profiles` (до 5 id OpenAlex, проверка формата ORCID и id), `scientist_works` (статус, библиография, `has_my_org`), RLS — только свои строки;
  - `openalex_cache`, `openalex_requests` — RLS без политик, пишет только функция;
  - схема `core_science`: `h_index(int[])`, `public_profile(uuid)` (SECURITY DEFINER) и обёртка `public.public_scientist_profile` (INVOKER).
- Функция `supabase/functions/openalex-profile/`: `index.ts` (вход, кэш, лимит, организация пользователя), логика в `profile.js` без сети — тестируется в Node. Код OpenAlex-клиента взят из `mcp/.../openalex.js` (ключ в заголовке, не в URL).
- Общие модули `assets/js/lib/h-index.js`, `uz-normalize.js` (+ копии в функции, тест на совпадение). `uz-normalize.js` пригодится и в 011.
- Кабинет: пункт меню «Научный профиль», экран `#profile/science` (`assets/js/pages/science.js`), API `assets/js/api/science.js`.
- Блок «Узнайте свой h-index за минуту» на главной и «Для учёных» (`assets/hindex-widget.js`), публичная `src/scientist.html` + `assets/scientist-page.js` (noindex, вне sitemap).
- Стили в `assets/styles.css` и `app/app.css`; 6 UZ-строк (старая латиница, на вычитку).
- Тесты `tests/science-profile.test.mjs` (10): h-index, нормализация, мок OpenAlex (ORCID, ФИО на кириллице, фильтр вуза, курсор, кэш, лимит), сводка кабинета, CSV. SQL `tests/scientist-profile-rls.sql`. CI обновлён.
- Спека `docs/modules/science.md`.

## Проверки

- Сборка + `--check` ok (111 файлов), ссылки 84 страницы, `check_js` 67 файлов, JS 175/175, Python ok.
- Браузер: блок на `ru/index.html` отрисован; без развёрнутой функции запрос даёт понятную ошибку, страница не падает.
- Прод (после подтверждения): миграция применена, функция задеплоена с `--no-verify-jwt`, `OPENALEX_API_KEY` в секретах. `tests/scientist-profile-rls.sql` прошёл с откатом.
- Живой прогон блока без входа: ORCID 0000-0002-1825-0097 (тестовая запись ORCID) → 1 автор (OpenAlex привязал этот ORCID к постороннему автору — особенность их данных); «Шукуров» кириллицей → 5 кандидатов, латиница и кириллица. Расход: 2 обращения к OpenAlex (≈ $0,001), повторы — из кэша.

## Расхождения с ТЗ

- Узбекский — старая латиница (решение команды: алфавит отложен), текст с баннера переведён в старой латинице.
- Кабинет только на русском, как весь кабинет; блок на сайте и публичная страница — на трёх языках.
- Лимит считается только по обращениям мимо кэша (это и есть расход OpenAlex).

## Scopus (16.12.2026, по решению команды)

- Учёным важен h-index по Scopus; команда решила подключить свой API Scopus, отступив от п. 1 раздела 2 ТЗ. Чтобы держаться условий Elsevier: данные видит только сам учёный в кабинете, не посетители и не публичная страница, не хранятся дольше кэша на сутки.
- Функция: `scopus.js` (поиск автора по ORCID или Scopus Author ID, метрики `view=METRICS`, документы `AU-ID` по 25, до 500). Миграция `scientist_scopus` — колонка `scopus_author_id`. Кабинет: карточка Scopus, отметка и фильтр «В Scopus», «в Scopus, но не в OpenAlex», ввод Author ID.
- Риск: без `SCOPUS_INSTTOKEN` или вне сети вуза Elsevier может отвечать 401 — тогда в кабинете «Scopus отклонил запрос», остальное работает.

## Открытые вопросы

- Кабинет `#profile/science` с реальным входом: прогнать на ORCID кого-то из команды (нужен аккаунт), проверить «вуз не указан» и CSV.
- Пока сайт не выложен (push), на coredata.uz блока нет; CORS функции разрешает coredata.uz и localhost:8765.
- Разовая цифра аффилиаций СамГУ для питча — отдельно.
