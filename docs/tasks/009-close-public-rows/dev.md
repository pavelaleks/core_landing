готово

## Решения

- 16.12.2026. Образцы — первые 50 строк, источник истины `data-src/samples/<slug>.csv`.
  Новый шаг `tools/mvp/samples.py` переводит полные пакеты (их делает `package.py` вне
  `app/`) в публикуемые: `data/sample.csv`, пересчитанные Croissant (sha256) и ZIP,
  в DATASHEET — раздел «Sample only» со ссылкой на DOI авторов.
- `covid-almaty-cohort` в `WITHHELD`: в `app/packages/index.json` остаётся описание
  (`withheld: true`, без `file`/`zip`/`preview`), файлов и API-записи нет.
- API v1: вместо `rows-<n>.json` — `sample.json`; `index.json` даёт `rows` (полный объём),
  `sample_rows`, `source`; из OpenAPI убрана схема ключа.
- Кабинет (`app/#ds/...`): нет цены, заявки и демо-ключа; файлы образца открыты всем,
  SQL в браузере идёт по образцу. Публичная карточка: «Скачать образец (ZIP)»;
  для COVID главная кнопка — первоисточник на Zenodo.
- Главная: в «Наборах CORE» COVID заменён на термины географии. Карточка COVID убрана
  из примеров на `researchers.html` и `about.html`. Дайджест «Что добавляет подготовка»
  оставлен: он ведёт на карточку-описание.

## Изменённые пути

`tools/mvp/samples.py` (новый), `tools/mvp/build_api.py`, `tools/mvp/README.md`,
`tools/build_site.py`, `app/packages/`, `app/api/v1/`, `data-src/samples/`,
`assets/js/api/datasets.js`, `assets/js/api/demo-data.js`, `assets/js/pages/dataset.js`,
`assets/js/pages/dataset-api.js`, `assets/js/pages/dataset-records.js`,
`assets/js/ui/prepared-dataset.js`, `src/researchers.html`, `src/about.html`,
`tests/modules.test.mjs`, сгенерированные страницы.

## Проверка

- `build_site.py --check`, `check_links.py`, `check_js.mjs` — ok; JS-тесты 177/177,
  Python 39/39.
- Поиск `rows-*.json` по сборке пуст; `covid` на главной (EN/RU) не встречается.
- В браузере: карточка COVID без данных, кнопка ведёт на Zenodo; карточка терминов
  отдаёт образец ZIP/CSV; в кабинете «Выполнить запрос» → 200, образец 50 строк, без ключа.

## Открытые вопросы

- Запись `covid-almaty-cohort` в Supabase (`kind = prep`, `access_type = demo`) не менялась:
  прав на продовую базу у агента нет. Метки доступа — в 011.
