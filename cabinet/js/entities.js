// Реестры кабинета: поля формы, проверки при вводе, колонки таблицы.
// Имена полей = ключи cab_list / cab_save (0003_api.sql).
import { h, fmtNum, fmtDate } from './ui.js';

export const O = {
  sex: [['m', 'мужской'], ['f', 'женский']],
  degree: [['none', 'без степени'], ['phd', 'PhD'], ['candidate', 'кандидат наук'], ['dsc', 'DSc, доктор наук']],
  employment: [['main', 'основной'], ['internal_part', 'внутренний совместитель'], ['external_part', 'внешний совместитель']],
  pubKind: [['article', 'статья'], ['monograph', 'монография'], ['textbook', 'учебник'], ['study_guide', 'учебное пособие'], ['theses', 'тезисы']],
  level: [['international', 'международный'], ['republic', 'республиканский'], ['university', 'вузовский']],
  quartile: [['Q1', 'Q1'], ['Q2', 'Q2'], ['Q3', 'Q3'], ['Q4', 'Q4']],
  track: [['basic_doctoral', 'базовая докторантура (PhD)'], ['doctoral', 'докторантура (DSc)'], ['independent', 'самостоятельный соискатель'],
          ['intern', 'стажёр-исследователь'], ['project', 'по проекту'], ['applied', 'прикладная']],
  candDegree: [['phd', 'PhD'], ['dsc', 'DSc']],
  candStatus: [['studying', 'обучается'], ['extended', 'продлён срок'], ['submitted', 'сдал в совет'], ['defended', 'защитился'],
               ['expelled', 'отчислен'], ['transferred', 'переведён']],
  projectKind: [['fundamental', 'фундаментальный'], ['applied', 'прикладной'], ['innovation', 'инновационный'],
                ['young_fundamental', 'молодых учёных, фундаментальный'], ['young_applied', 'молодых учёных, прикладной'],
                ['unique_objects', 'уникальные объекты'], ['contract', 'хоздоговор'], ['foreign_grant', 'зарубежный грант'],
                ['startup', 'стартап'], ['air', 'AIR'], ['other', 'другое']],
  funding: [['state_program', 'госпрограмма'], ['foreign', 'зарубежный'], ['business', 'бизнес'], ['own', 'собственные средства'], ['other', 'другое']],
  memberCat: [['staff', 'сотрудник'], ['doctoral', 'докторант'], ['independent', 'соискатель'], ['master', 'магистрант'],
              ['bachelor', 'студент'], ['gifted_student', 'одарённый студент'], ['company', 'представитель компании']],
  ipKind: [['patent', 'патент на изобретение'], ['utility_model', 'полезная модель'], ['design', 'промышленный образец'],
           ['breeding', 'селекционное достижение'], ['certificate', 'свидетельство (ПО, БД)'], ['license', 'лицензия']],
  awardKind: [['named_scholarship', 'именная стипендия'], ['olympiad', 'олимпиада'], ['contest', 'конкурс'], ['exhibition', 'выставка'], ['grant', 'грант']],
  awardResult: [['winner', 'победитель / призёр'], ['participant', 'участник']],
  currency: [['UZS', 'млн сум'], ['USD', 'USD'], ['EUR', 'EUR']],
};
export const label = (opts, v) => (opts.find(o => o[0] === v) || [v, v ?? '—'])[1];

const yearNow = new Date().getFullYear();
const RX = {
  doi: /^10\.\d{4,9}\/\S+$/i,
  orcid: /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/,
};
const words = s => (s || '').trim().split(/\s+/).filter(Boolean).length;

// Поле: {k, l, t, req, w, opts, hint, min, max, check(v,row,ctx)→{err|warn}, when(row)}
const personFields = (extra = []) => [
  { k: 'person', t: 'person', l: 'ФИО', req: true, fields: ['birth_year', 'sex', ...extra] },
];

export const ENTITIES = {
  staff: {
    title: 'Штат', one: 'сотрудник', forms: 'формы 1, 2', icon: '👥',
    about: 'Преподаватели и научные сотрудники кафедры в отчётном году. Отсюда считаются ППС, остепенённость, возраст и пол (формы 1–2), знаменатель рейтинга НАОКО.',
    fields: [
      { group: 'Человек' },
      ...personFields(['degree', 'academic_title']),
      { k: 'birth_year', t: 'int', l: 'Год рождения', w: 4, min: 1930, max: 2010, hint: 'нужен для возрастных групп формы 2' },
      { k: 'sex', t: 'select', l: 'Пол', w: 4, opts: O.sex },
      { k: 'degree', t: 'select', l: 'Учёная степень', w: 4, opts: O.degree, req: true },
      { k: 'academic_title', t: 'text', l: 'Учёное звание', w: 6, hint: 'доцент, профессор, с.н.с.' },
      { k: 'h_index', t: 'int', l: 'Индекс Хирша (Scopus)', w: 6, min: 0, max: 200 },
      { k: 'scopus_author_id', t: 'text', l: 'Scopus Author ID', w: 6, check: v => v && !/^\d{8,12}$/.test(v) ? { err: 'Только цифры, 8–12 знаков' } : null },
      { k: 'orcid', t: 'text', l: 'ORCID', w: 6, hint: '0000-0002-1825-0097', check: v => v && !RX.orcid.test(v) ? { err: 'Формат 0000-0000-0000-0000' } : null },
      { group: 'Должность в отчётном году' },
      { k: 'title', t: 'text', l: 'Должность', w: 6, hint: 'ассистент, доцент, заведующий кафедрой' },
      { k: 'employment', t: 'select', l: 'Занятость', w: 6, opts: O.employment, req: true },
      { k: 'rate', t: 'num', l: 'Ставка', w: 4, min: 0.1, max: 1.5, hint: 'например 1 или 0,5' },
    ],
    columns: [
      { l: 'ФИО', cls: 'title', v: r => [r.full_name, h('span', { class: 'sub' }, [r.title, r.academic_title].filter(Boolean).join(' · '))] },
      { l: 'Степень', v: r => r.degree === 'none' ? '—' : label(O.degree, r.degree) },
      { l: 'Занятость', v: r => label(O.employment, r.employment) },
      { l: 'Год рожд.', cls: 'r num', v: r => r.birth_year || '—' },
      { l: 'Scopus ID', cls: 'num', v: r => r.scopus_author_id || '—' },
      { l: 'h', cls: 'r num', v: r => r.h_index ?? '—' },
    ],
    search: r => [r.full_name, r.title].join(' '),
    blank: () => ({ employment: 'main', degree: 'none' }),
  },

  publications: {
    title: 'Публикации', one: 'публикация', forms: 'формы 11, 14 · НАОКО', icon: '📄',
    about: 'Каждая работа вносится один раз — той кафедрой, где работает первый автор из вуза. Соавторы с других кафедр указываются в списке авторов, и работа появляется у них автоматически.',
    fields: [
      { group: 'Работа' },
      { k: 'title', t: 'textarea', l: 'Название', req: true },
      { k: 'kind', t: 'select', l: 'Вид', w: 6, opts: O.pubKind, req: true },
      { k: 'level', t: 'select', l: 'Уровень издания', w: 6, opts: O.level, when: r => r.kind !== 'theses' || true },
      { k: 'venue', t: 'text', l: 'Журнал, сборник или издательство', w: 8 },
      { k: 'doi', t: 'text', l: 'DOI', w: 4, hint: '10.1016/j.jalgebra…',
        check: (v, r) => v && !RX.doi.test(v.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')) ? { err: 'DOI начинается с «10.» — без https://doi.org/' }
          : (!v && (r.scopus || r.wos) && r.kind === 'article') ? { warn: 'Для статьи в Scopus/WoS нужен DOI — по нему её сверят с базой' } : null },
      { group: 'Индексация' },
      { k: 'scopus', t: 'bool', l: 'Scopus', w: 3 },
      { k: 'wos', t: 'bool', l: 'Web of Science', w: 3 },
      { k: 'quartile', t: 'select', l: 'Квартиль', w: 6, opts: O.quartile, when: r => r.scopus || r.wos,
        hint: 'по SJR или JCR на год публикации' },
      { group: 'Авторы' },
      { k: 'authors', t: 'authors', l: 'Авторы по порядку', req: true },
    ],
    columns: [
      { l: 'Название', cls: 'title', v: r => [r.title, h('span', { class: 'sub' }, [r.venue, r.doi].filter(Boolean).join(' · '))] },
      { l: 'Вид', v: r => [label(O.pubKind, r.kind), r.level ? h('span', { class: 'sub' }, label(O.level, r.level)) : null] },
      { l: 'Индексация', v: r => [r.scopus ? h('span', { class: 'tag acc' }, 'Scopus') : null, ' ', r.wos ? h('span', { class: 'tag acc' }, 'WoS') : null, ' ',
                                   r.quartile ? h('span', { class: 'tag good' }, r.quartile) : null] },
      { l: 'Авторы', v: r => [(r.authors || []).map(a => a.name).join(', '),
                               !r.own ? h('span', { class: 'sub' }, `внесла кафедра «${r.owner_unit}»`) : null] },
    ],
    search: r => [r.title, r.venue, r.doi, (r.authors || []).map(a => a.name).join(' ')].join(' '),
    blank: () => ({ kind: 'article', level: 'international', authors: [] }),
    readonly: r => r.own === false,
    prepare: r => ({ ...r, doi: r.doi ? r.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '') : r.doi }),
  },

  candidates: {
    title: 'Докторанты', one: 'докторант', forms: 'формы 1, 6–9 · НАОКО', icon: '🎓',
    about: 'Базовые докторанты, докторанты DSc, соискатели и стажёры. Каждый год обновите курс и готовность диссертации — если они не изменились, проверка это отметит.',
    fields: [
      { group: 'Человек' },
      ...personFields(),
      { k: 'birth_year', t: 'int', l: 'Год рождения', w: 6, min: 1940, max: 2005 },
      { k: 'sex', t: 'select', l: 'Пол', w: 6, opts: O.sex },
      { group: 'Подготовка' },
      { k: 'track', t: 'select', l: 'Форма', w: 6, opts: O.track, req: true },
      { k: 'degree', t: 'select', l: 'Степень', w: 6, opts: O.candDegree, req: true },
      { k: 'admission_order', t: 'text', l: 'Приказ о приёме', w: 8, req: true, hint: '№ и дата, как в приказе' },
      { k: 'admission_date', t: 'date', l: 'Дата приёма', w: 4 },
      { k: 'specialty_code', t: 'specialty', l: 'Шифр специальности', req: true },
      { k: 'supervisor', t: 'person-or-text', l: 'Научный руководитель', req: true, pid: 'supervisor_person_id', txt: 'supervisor_text' },
      { k: 'topic', t: 'textarea', l: 'Тема диссертации', req: true },
      { group: 'Отчётный год' },
      { k: 'course', t: 'int', l: 'Курс', w: 4, min: 1, max: 5, req: true, prev: 'prev_course' },
      { k: 'readiness', t: 'int', l: 'Готовность, %', w: 4, min: 0, max: 100, req: true, prev: 'prev_readiness',
        check: (v, r) => (v !== '' && r.prev_readiness != null && Number(v) < r.prev_readiness) ? { warn: `В прошлом году было ${r.prev_readiness} % — готовность снизилась` }
          : (v !== '' && r.prev_readiness != null && Number(v) === r.prev_readiness && Number(r.course) === r.prev_course) ? { warn: 'Курс и готовность те же, что в прошлом году' } : null },
      { k: 'planned_defense_year', t: 'int', l: 'Плановый год защиты', w: 4, min: 2020, max: 2040 },
      { k: 'status', t: 'select', l: 'Статус', w: 6, opts: O.candStatus, req: true },
      { k: 'council_submitted_at', t: 'date', l: 'Сдал в совет', w: 6, hint: 'для форм 6–7' },
    ],
    columns: [
      { l: 'ФИО', cls: 'title', v: r => [r.full_name, h('span', { class: 'sub' }, r.topic || 'тема не указана')] },
      { l: 'Форма', v: r => [label(O.track, r.track), h('span', { class: 'sub' }, label(O.candDegree, r.degree))] },
      { l: 'Шифр', cls: 'num', v: r => r.specialty_code || '—' },
      { l: 'Курс', cls: 'r num', v: r => r.course ?? h('span', { class: 'faint' }, r.prev_course ? `было ${r.prev_course}` : '—') },
      { l: 'Готовность', cls: 'r num nowrap', v: r => r.readiness != null ? `${r.readiness} %` : h('span', { class: 'faint' }, r.prev_readiness != null ? `было ${r.prev_readiness} %` : '—') },
      { l: 'Статус', v: r => label(O.candStatus, r.status) },
    ],
    search: r => [r.full_name, r.topic, r.specialty_code, r.supervisor].join(' '),
    blank: () => ({ track: 'basic_doctoral', degree: 'phd', status: 'studying' }),
  },

  defenses: {
    title: 'Защиты', one: 'защита', forms: 'формы 13, «Вақтида»', icon: '🏛',
    about: 'Защиты диссертаций сотрудниками и докторантами кафедры в отчётном году. Если защитился докторант из реестра, выберите его — статус обновится.',
    fields: [
      { k: 'candidate_id', t: 'candidate', l: 'Докторант кафедры', hint: 'необязательно: если защищался не докторант кафедры, оставьте пустым' },
      ...personFields(),
      { k: 'birth_year', t: 'int', l: 'Год рождения', w: 6, min: 1940, max: 2005 },
      { k: 'sex', t: 'select', l: 'Пол', w: 6, opts: O.sex },
      { k: 'degree', t: 'select', l: 'Степень', w: 4, opts: O.candDegree, req: true },
      { k: 'defense_date', t: 'date', l: 'Дата защиты', w: 4, req: true,
        check: (v, r, ctx) => v && Number(v.slice(0, 4)) !== ctx.year ? { err: `Защита должна быть в ${ctx.year} году` } : null },
      { k: 'council_code', t: 'text', l: 'Шифр совета', w: 4, hint: 'PhD.03/29.12.2023…' },
      { k: 'specialty_code', t: 'specialty', l: 'Шифр специальности' },
    ],
    columns: [
      { l: 'ФИО', cls: 'title', v: r => [r.full_name, h('span', { class: 'sub' }, r.specialty_name || '')] },
      { l: 'Степень', v: r => label(O.candDegree, r.degree) },
      { l: 'Дата', cls: 'num', v: r => fmtDate(r.defense_date) },
      { l: 'Совет', cls: 'num', v: r => r.council_code || '—' },
    ],
    search: r => [r.full_name, r.council_code].join(' '),
    blank: () => ({ degree: 'phd' }),
  },

  projects: {
    title: 'Проекты и гранты', one: 'проект', forms: 'формы 3, 5, 15, 18', icon: '🔬',
    about: 'Государственные проекты, хоздоговоры, зарубежные гранты и стартапы, которые шли в отчётном году. Сумма — за отчётный год, в млн сум (или в валюте гранта).',
    fields: [
      { group: 'Проект' },
      { k: 'title', t: 'textarea', l: 'Тема', req: true },
      { k: 'kind', t: 'select', l: 'Вид', w: 6, opts: O.projectKind, req: true },
      { k: 'number', t: 'text', l: 'Номер / шифр', w: 6 },
      { k: 'funder', t: 'text', l: 'Заказчик или фонд', w: 8 },
      { k: 'funding_source', t: 'select', l: 'Источник', w: 4, opts: O.funding },
      { k: 'start_date', t: 'date', l: 'Начало', w: 4 },
      { k: 'end_date', t: 'date', l: 'Окончание', w: 4, check: (v, r) => v && r.start_date && v < r.start_date ? { err: 'Окончание раньше начала' } : null },
      { k: 'currency', t: 'select', l: 'Валюта', w: 4, opts: O.currency },
      { k: 'total_amount', t: 'num', l: 'Общая сумма', w: 6, min: 0 },
      { k: 'amount', t: 'num', l: 'Сумма за отчётный год', w: 6, min: 0, hint: 'идёт в формы 3 и 15',
        check: (v, r) => (v !== '' && r.total_amount && Number(v) > Number(r.total_amount)) ? { err: 'Больше общей суммы проекта' } : null },
      { k: 'leader', t: 'person-or-text', l: 'Руководитель', pid: 'leader_person_id', txt: 'leader_text' },
      { k: 'result_text', t: 'textarea', l: 'Результат (до 30 слов)', hint: 'форма 15',
        check: v => words(v) > 30 ? { warn: `${words(v)} слов — в форму 15 нужно до 30` } : null },
      { group: 'Участники' },
      { k: 'members', t: 'members', l: 'Исполнители', hint: 'отметьте участников инновационной группы — они идут в формы 5 и 18' },
    ],
    columns: [
      { l: 'Тема', cls: 'title', v: r => [r.title, h('span', { class: 'sub' }, [r.number, r.funder].filter(Boolean).join(' · '))] },
      { l: 'Вид', v: r => label(O.projectKind, r.kind) },
      { l: 'Сроки', cls: 'num nowrap', v: r => [r.start_date?.slice(0, 4), r.end_date?.slice(0, 4)].filter(Boolean).join('–') || '—' },
      { l: 'За год', cls: 'r num nowrap', v: r => r.amount != null ? `${fmtNum(r.amount)} ${r.currency === 'UZS' ? 'млн' : r.currency}` : h('span', { class: 'faint' }, 'нет') },
      { l: 'Руководитель', v: r => r.leader || '—' },
    ],
    search: r => [r.title, r.number, r.funder, r.leader].join(' '),
    blank: () => ({ kind: 'fundamental', currency: 'UZS', members: [] }),
  },

  implementations: {
    title: 'Внедрения', one: 'внедрение', forms: 'форма 12 · НАОКО', icon: '🏭',
    about: 'Результаты, внедрённые в организациях по акту. Акт должен быть датирован отчётным годом — иначе внедрение относится к другому отчёту.',
    fields: [
      { k: 'title', t: 'textarea', l: 'Что внедрено', req: true },
      { k: 'organization', t: 'text', l: 'Организация', req: true },
      { k: 'act_number', t: 'text', l: '№ акта', w: 6, req: true },
      { k: 'act_date', t: 'date', l: 'Дата акта', w: 6, req: true,
        check: (v, r, ctx) => v && Number(v.slice(0, 4)) !== ctx.year ? { err: `Акт датирован ${v.slice(0, 4)} годом, а отчёт за ${ctx.year}` } : null },
      { k: 'volume_mln', t: 'num', l: 'Объём, млн сум', w: 6, min: 0, check: v => v && Number(v) > 100000 ? { warn: 'Больше 100 млрд сум — проверьте, что сумма в млн, а не в сумах' } : null },
      { k: 'effect_mln', t: 'num', l: 'Экономический эффект, млн сум', w: 6, min: 0 },
      { k: 'summary', t: 'textarea', l: 'Краткое содержание' },
    ],
    columns: [
      { l: 'Что внедрено', cls: 'title', v: r => [r.title, h('span', { class: 'sub' }, r.organization)] },
      { l: 'Акт', cls: 'num nowrap', v: r => r.act_number ? `№ ${r.act_number} от ${fmtDate(r.act_date)}` : h('span', { class: 'flag e' }, 'нет акта') },
      { l: 'Объём, млн', cls: 'r num', v: r => fmtNum(r.volume_mln) },
    ],
    search: r => [r.title, r.organization, r.act_number].join(' '),
    blank: () => ({}),
  },

  ip_assets: {
    title: 'Патенты и лицензии', one: 'объект', forms: 'формы 14, 16 · НАОКО', icon: '📜',
    about: 'Патенты, свидетельства на программы и базы данных, проданные лицензии. Для лицензии укажите покупателя, сумму и срок.',
    fields: [
      { k: 'kind', t: 'select', l: 'Вид', w: 6, opts: O.ipKind, req: true },
      { k: 'number', t: 'text', l: 'Номер', w: 6 },
      { k: 'title', t: 'textarea', l: 'Название', req: true },
      { k: 'issued_at', t: 'date', l: 'Дата выдачи', w: 6 },
      { k: 'in_scopus', t: 'bool', l: 'Индексируется в Scopus', w: 6 },
      { k: 'licensee', t: 'text', l: 'Покупатель лицензии', w: 8, when: r => r.kind === 'license' },
      { k: 'amount_mln', t: 'num', l: 'Сумма, млн сум', w: 4, min: 0, when: r => r.kind === 'license' },
      { k: 'valid_until', t: 'date', l: 'Действует до', w: 6, when: r => r.kind === 'license' },
      { k: 'patent_ref', t: 'text', l: 'Какой патент продан', w: 6, when: r => r.kind === 'license' },
      { k: 'summary', t: 'textarea', l: 'Краткое содержание' },
    ],
    columns: [
      { l: 'Название', cls: 'title', v: r => [r.title, h('span', { class: 'sub' }, r.number ? `№ ${r.number}` : '')] },
      { l: 'Вид', v: r => label(O.ipKind, r.kind) },
      { l: 'Дата', cls: 'num', v: r => fmtDate(r.issued_at) },
    ],
    search: r => [r.title, r.number, r.licensee].join(' '),
    blank: () => ({ kind: 'patent' }),
  },

  partners: {
    title: 'Партнёры', one: 'партнёр', forms: 'форма 17', icon: '🤝',
    about: 'Предприятия и организации, с которыми у кафедры действующий договор о сотрудничестве в отчётном году.',
    fields: [
      { k: 'company', t: 'text', l: 'Организация', req: true },
      { k: 'agreement', t: 'text', l: 'Договор (№, дата)', w: 6 },
      { k: 'start_year', t: 'int', l: 'С года', w: 3, min: 1991, max: 2040 },
      { k: 'end_year', t: 'int', l: 'По год', w: 3, min: 1991, max: 2045, check: (v, r) => v && r.start_year && Number(v) < Number(r.start_year) ? { err: 'Раньше начала' } : null },
      { k: 'forms', t: 'textarea', l: 'Формы сотрудничества' },
      { k: 'obstacles', t: 'textarea', l: 'Что мешает сотрудничеству' },
    ],
    columns: [
      { l: 'Организация', cls: 'title', v: r => [r.company, h('span', { class: 'sub' }, r.agreement || '')] },
      { l: 'Срок', cls: 'num nowrap', v: r => [r.start_year, r.end_year].filter(Boolean).join('–') || '—' },
    ],
    search: r => [r.company, r.agreement].join(' '),
    blank: () => ({ start_year: yearNow }),
  },

  student_awards: {
    title: 'Студенты: награды', one: 'награда', forms: 'форма 14', icon: '🏅',
    about: 'Именные стипендии, олимпиады, конкурсы и гранты студентов кафедры. Публикации студентов вносятся в «Публикации» с отметкой «студент» у автора.',
    fields: [
      { k: 'student_name', t: 'text', l: 'ФИО студента', req: true },
      { k: 'kind', t: 'select', l: 'Вид', w: 6, opts: O.awardKind, req: true },
      { k: 'level', t: 'select', l: 'Уровень', w: 6, opts: O.level },
      { k: 'result', t: 'select', l: 'Результат', w: 6, opts: O.awardResult, req: true },
    ],
    columns: [
      { l: 'Студент', cls: 'title', v: r => r.student_name },
      { l: 'Вид', v: r => [label(O.awardKind, r.kind), r.level ? h('span', { class: 'sub' }, label(O.level, r.level)) : null] },
      { l: 'Результат', v: r => label(O.awardResult, r.result) },
    ],
    search: r => r.student_name,
    blank: () => ({ kind: 'olympiad', result: 'winner' }),
  },
};
export const ENTITY_ORDER = ['staff', 'publications', 'candidates', 'defenses', 'projects', 'implementations', 'ip_assets', 'partners', 'student_awards'];
export const ENTITY_OF_ISSUE = { people: 'staff' };
