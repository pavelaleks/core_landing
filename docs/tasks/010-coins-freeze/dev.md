Статус: готово; миграция применена к проду 16.12.2026

# 010 — журнал разработки

## Сделано

- Миграция `supabase/migrations/20261217000000_coins_freeze.sql`:
  - `public.file_downloads` + RLS (читают скачавший и владелец набора, писать из браузера нельзя);
  - `core_files.can_read_path` — только `can_read_file`, без квитанции;
  - `core_files.file_descriptor` — `download_price 0`, `track_download` для файлов по соглашению;
  - `core_files.prepare_file_download` — без `coin_apply`, пишет `file_downloads` (кроме владельца), форма ответа прежняя (`charged=false`, `price=0`);
  - `core_files.granted_product` — без `balance`/`balance_revision`;
  - `core_files.access_request_payload` — `downloaded_file_count` (и `paid_file_count` для старых страниц) по `file_downloads`;
  - `set_ranking_participation` без платы (`ranking_paid_until = infinity`), `cron.unschedule('core-ranking-fees')`;
  - перенос прошлых `file_issue` из `coin_transactions` в `file_downloads` и `infinity` текущим участникам рейтинга (на проде таких строк 0).
- Публичная обёртка `public.prepare_file_download` (из `coin_balance_revision`) не менялась: добавляет `user_id`/`balance_revision`, клиент их не читает.
- JS: `api/coin-balance.js` удалён, проверка сессии кабинета — новый `api/auth-session.js`. `dataset-files.js` (API и UI) без цен/баланса; `access-requests.js` без баланса, «Скачано файлов»; `account-ratings.js` — только показатели и их журнал для учёных; `ratings.js` без коинов и участия; DOI-тексты и кабинет без бонуса.
- Страницы: блок `#coins` и пункт DOI «+20 коинов» на «Для учёных» заменены; вопрос FAQ «Что такое коины?» удалён; ссылка на рейтинг учёных убрана с «Рейтинга вузов» и «Для учёных»; `scientists.html` — `noindex`, вне sitemap. Неиспользуемый CSS `.scientist-coins`, `.coin-balance` удалён.
- `i18n-uz.js`: удалены 16 строк про коины, добавлены 5 новых (старая латиница; вычитка — Зебунисо).
- Тесты: `tests/paid-file-download.test.mjs` → `tests/file-download.test.mjs`; `tests/paid-files-rls.sql` → `tests/file-downloads-rls.sql`; поправлены `auth`, `stage-one`, `doi-ui`, `paid-access-ui`; CI обновлён.
- Спеки: `docs/modules/access.md`, `ratings.md`, строка в `doi.md`.

## Проверки

- `build_site.py` + `--check` ok; `check_links` 81 страница; `check_js` 64 файла; JS 165/165; Python ok.
- Поиск «коин/coin/koin/tanga/баланс/balans» по `src`, `assets/js`, `i18n-uz.js`, `app`, сгенерированным страницам: только 2 комментария в коде.
- Браузер: `ru/researchers.html` без блока коинов, консоль чистая.
- Прод (`supabase db push --yes`, после подтверждения): миграция применена; `tests/file-downloads-rls.sql` прошёл через `supabase db query --remote -f`, всё откатилось (тестовых наборов и пользователей 0). Задача `core-ranking-fees` снята, RLS на `file_downloads` включена.

## Открытые вопросы

- Кабинет с реальным входом не проверен в браузере (нужен аккаунт).
- Старые открытые вкладки с прежним JS ждут `balance` у выданного продукта и покажут «Сессия изменилась» до перезагрузки.
