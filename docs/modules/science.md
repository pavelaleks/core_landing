# science — научный профиль учёного: работы и h-index по OpenAlex

## Назначение

Учёный находит себя в OpenAlex по ORCID или ФИО, отмечает свои работы, видит h-index и статьи, где не указан его вуз. Посетитель без входа видит только число работ и h-index найденного автора.

## Правила

- Источник — только OpenAlex (CC0) и ORCID. Scopus, SciVal, Web of Science не используются.
- h-index везде с подписью `H_INDEX_NOTE`: «По данным OpenAlex. В Scopus и Web of Science значение может отличаться.» Считается по работам со статусом `confirmed`: наибольшее h, при котором h работ имеют не меньше h цитирований. Одно правило в `assets/js/lib/h-index.js` и `core_science.h_index()`. Рядом в кабинете — `summary_stats.h_index` из OpenAlex.
- Edge Function `openalex-profile` (разворачивать с `--no-verify-jwt`, пользователь проверяется внутри):
  - `search_author` — по ORCID (`/authors/orcid:`) или ФИО (`/authors?search=`, сначала с фильтром по вузу пользователя, без результатов — без фильтра). Кириллица транслитерируется, кандидаты ранжируются по `nameKey`. Аноним получает только имя, вуз, число работ и h-index; вошедший — ещё ORCID и пример статьи.
  - `author_works` — только для вошедших; до 5 записей OpenAlex, курсор по 200, не больше 2000 работ. «Вуз не указан» — в authorship выбранного автора нет институции организации пользователя (`organizations.external_ids.openalex` или `ror`); если у организации нет id — `null`.
- Кэш ответа 24 часа в `openalex_cache`; в кэш попадают только authorships выбранных авторов. Лимит 20 обращений к OpenAlex в час на пользователя или на посетителя (хэш адреса с солью дня) — `openalex_requests`, строки старше суток удаляются. Обе таблицы — только service role.
- `scientist_profiles` и `scientist_works` — RLS: только свои строки. Сырые аффилиации не хранятся (показываются в кабинете из живого ответа).
- Публичный профиль — только при `is_public = true` (по умолчанию выключено): `public_scientist_profile(uuid)` отдаёт имя, вуз, ORCID, h-index, число работ и цитирований, подтверждённые работы. Без e-mail, без отклонённых работ и аффилиаций. Страница `scientist.html?id=` закрыта от индексации и не входит в sitemap; массовых страниц нет.
- Нормализация узбекского для поиска — `assets/js/lib/uz-normalize.js` (три написания: новая и старая латиница, кириллица). Интерфейс остаётся на старой латинице.

## Файлы

- БД: миграция `scientist_profile`; проверка `tests/scientist-profile-rls.sql`.
- Функция `supabase/functions/openalex-profile/` (`index.ts`, логика `profile.js`, копии `h-index.js` и `uz-normalize.js` — тест следит за совпадением).
- API `assets/js/api/science.js`; общие `assets/js/lib/h-index.js`, `uz-normalize.js`.
- Кабинет `#profile/science` — `assets/js/pages/science.js`; блок «Узнайте свой h-index» — `assets/hindex-widget.js` на главной и `researchers.html`; публичная страница `src/scientist.html`, `assets/scientist-page.js`.
- Тесты `tests/science-profile.test.mjs`.

## Что модуль не делает

Не хранит работы массово и не строит страницы на всех авторов. Не исправляет аффилиации в OpenAlex. Не формирует PDF по официальной форме (только CSV). Кабинет — на русском, как весь кабинет.
