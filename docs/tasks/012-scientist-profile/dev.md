Статус: код готов; миграция и функция НЕ развёрнуты на проде (ждут подтверждения)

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

## Расхождения с ТЗ

- Узбекский — старая латиница (решение команды: алфавит отложен), текст с баннера переведён в старой латинице.
- Кабинет только на русском, как весь кабинет; блок на сайте и публичная страница — на трёх языках.
- Лимит считается только по обращениям мимо кэша (это и есть расход OpenAlex).

## Открытые вопросы

- Применить миграцию, задеплоить функцию (`--no-verify-jwt`), прогнать `tests/scientist-profile-rls.sql` на проде — с подтверждения.
- Живой прогон на ORCID кого-то из команды и замер расхода OpenAlex.
- Разовая цифра аффилиаций СамГУ для питча — отдельно.
