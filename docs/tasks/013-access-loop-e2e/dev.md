в работе — код и миграция на проде (16.12), прогон с реальным набором не сделан

## Решения
- 16.12.2026. Демо = файлы `access_level = 'partial'`: те же файлы уходят в Zenodo под CC BY с DOI (doi.md), поэтому их открытость на CORE ничего не раскрывает сверх Zenodo. Открыты только у опубликованного продукта.
- Демо не журналируются: `file_descriptor` отдаёт `public_demo = true`, `track_download = false`; гость скачивает напрямую из Storage (политика через `can_read_path` → `can_read_file`).
- `prepare_file_download` пишет `file_downloads` только при скачивании по выдаче.
- Письмо автору — триггер `access_requests_notify_author` → `notify_email()` (секреты Vault как у `notify_admin`: `resend_api_key`, `mail_from`); копия команде через `notify_admin`. Ошибка почты не блокирует запрос.
- Редактор: уровень `partial` переименован в «Демо: открыто всем (уходит в Zenodo с DOI)», подсказка режима «по соглашению» обновлена.
- Карточка: для чужого набора «по соглашению» главная кнопка — «Запросить доступ» даже при наличии демо; демо-файлы показываются в разделе данных с пометкой.

- 16.12.2026. Миграции 20261220000000 и 20261220010000 применены на прод одной транзакцией через SQL-редактор, записаны в `supabase_migrations.schema_migrations`. Перед применением исправлено: название набора — jsonb, в письме берём `title->>'ru'` (иначе триггер падал бы молча и письма не уходили).

## Изменённые пути
`supabase/migrations/20261220000000_access_loop.sql` (новый), `assets/js/pages/dataset-records.js`,
`tests/file-downloads-rls.sql`, `tests/publication-files-rls.sql`, `docs/modules/access.md`.

## Проверка
- `node --check`, сборка `--check`, JS-тесты — см. PR.
- SQL-тесты нужно прогнать на проде с откатом после применения миграции:
  `supabase db push`, затем `supabase db query --remote -f tests/file-downloads-rls.sql` и `tests/publication-files-rls.sql`.

## Открытые вопросы
- Секреты Resend в Vault на проде есть? Без них письма молча не уходят.
- Прогон с реальным набором: нужно письменное согласие учёного (кандидат — Усмонов).
- `tests/publication-files-rls.sql` после 010 (снятие квитанций) уже мог расходиться с проверкой «Unpaid file…»; исправлено вместе с 013.
