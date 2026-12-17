/* Catalog search in Russian and Uzbek over mostly English datasets.
   Each query word gets English alternatives: Russian by stem (prefix), Uzbek in any spelling (new/old Latin,
   Cyrillic, any apostrophe) via uzNormalize. The words for the meaning search are sent to the embedding model
   in English: the model handles short Uzbek words badly (task 011, checked on live vectors).
   Entry: [key, "english words", rule?]; rule true = the whole word only, a RegExp = the allowed endings after a
   short key (карт: карта, картах, but not the Kazakh картоп); without a rule any word starting with the key.
   A key with a space is a phrase; each of its words matches as a start of a query word (дождевые черви).
   The first English word is also the stem for the word search. */
import { uzNormalize } from "./uz-normalize.js";

const RU = [
  ["зерн", "grain cereal wheat"], ["злак", "cereal grain"], ["пшениц", "wheat"], ["ячмен", "barley"], ["кукуруз", "maize corn"], ["рис", "rice", true], ["риса", "rice", true],
  ["картоф", "potato"], ["овощ", "vegetable"], ["фрукт", "fruit"], ["плод", "fruit"], ["сад", "orchard garden", true], ["садов", "orchard garden"],
  ["хлопок", "cotton"], ["хлопч", "cotton"], ["скот", "livestock"], ["животновод", "livestock"], ["урож", "yield harvest crop"], ["посев", "crop sowing"], ["культур", "crop"],
  ["удобр", "fertiliz fertilizer"], ["ороше", "irrigat irrigation"], ["полив", "irrigat irrigation"], ["пастбищ", "pasture grazing"], ["сельск", "agricult agriculture"], ["аграр", "agricult agriculture"], ["ферм", "farm", /^(а|ы|е|у|ой|ам|ах|ер\S*)$/],
  ["вод", "water", /^(|а|ы|е|у|ой|ою|ам|ах|ами|н\S*|о\S*)$/], ["рек", "river", /^(|а|и|е|у|ой|ам|ах|ами)$/], ["мор", "sea", /^(е|я|ю|ем|ей|ях|ям|ями|ск\S*)$/], ["озер", "lake"], ["почв", "soil"], ["климат", "climat climate"], ["засух", "drought"], ["арал", "aral", /^(|а|е|у|ом|ьск\S*)$/], ["ледник", "glacier"], ["снег", "snow"],
  ["осадк", "precipitation rainfall"], ["дожд", "rainfall rain"], ["температур", "temperatur temperature"], ["погод", "weather"], ["воздух", "air"], ["загрязн", "pollut pollution"], ["выброс", "emission"], ["пыл", "dust", /^(ь|и|ью|ев\S*)$/],
  ["растен", "plant"], ["флор", "flora"], ["животн", "animal"], ["птиц", "bird"], ["бабоч", "butterfly lepidoptera"], ["насеком", "insect"], ["энтомолог", "entomolog entomology"], ["рыб", "fish"], ["черв", "worm"], ["дождев черв", "earthworm"], ["лес", "forest", true], ["лесн", "forest"], ["лесов", "forest"],
  ["литератур", "literatur literature"], ["поэз", "poetry"], ["поэт", "poet poetry"], ["фольклор", "folklore"], ["философ", "philosoph philosophy"], ["речь", "speech"], ["речев", "speech"], ["голос", "voice"], ["корпус", "corpus"], ["текст", "text"], ["язык", "language"], ["узбек", "uzbek"], ["русск", "russian"], ["росси", "russia"], ["казах", "kazakh"], ["кыргыз", "kyrgyz"], ["киргиз", "kyrgyz"], ["таджик", "tajik"],
  ["перевод", "translat translation"], ["опрос", "survey"], ["анкет", "questionnaire survey"], ["студент", "student"], ["школ", "school"], ["образован", "educat education"], ["университет", "universit university"],
  ["медицин", "medic medical"], ["клиник", "clinic"], ["больниц", "hospital"], ["пациент", "patient"], ["болезн", "disease"], ["здоров", "health"], ["смертн", "mortality"], ["рак", "cancer", true], ["ген", "gene", true], ["днк", "dna"],
  ["населен", "population"], ["перепис", "census"], ["бедност", "poverty"], ["зарплат", "wage salary"], ["цен", "price", true], ["цены", "price", true], ["рынок", "market"], ["рынк", "market"], ["торгов", "trade"],
  ["экономик", "econom economy"], ["финанс", "financ finance"], ["банк", "bank"], ["страхов", "insur insurance"], ["право", "law"], ["закон", "law"], ["мигра", "migra migration"], ["занятост", "employ employment"], ["безработ", "unemploy unemployment"],
  ["женщин", "women gender"], ["дет", "child children", /^(и|ей|ям|ях|ьми|ск\S*|ств\S*)$/], ["истор", "histor history"], ["археолог", "archaeolog archaeology"], ["наслед", "heritage"], ["туризм", "touris tourism"], ["город", "urban city"],
  ["дорог", "road"], ["транспорт", "transport"], ["энерг", "energ energy"], ["электр", "electric electricity"], ["карт", "map", /^(а|ы|е|у|ой|ам|ах|ами|ограф\S*)$/], ["изображен", "image"], ["снимк", "image"], ["спутник", "satellite"],
  ["модел", "model"], ["нейросет", "neural network"], ["машинн", "machine learning"], ["землетряс", "earthquake"], ["геолог", "geolog geology"], ["covid", "covid"], ["ковид", "covid"],
];

/* Uzbek keys are in uzNormalize form: no apostrophes, Cyrillic transliterated (ғалла, g'alla, gʻalla -> galla). */
const UZ = [
  ["don", "grain cereal", true], ["galla", "grain cereal wheat"], ["bugdoy", "wheat"], ["arpa", "barley"], ["makkajoxori", "maize corn"], ["guruch", "rice"], ["sholi", "rice"],
  ["kartoshka", "potato"], ["sabzavot", "vegetable"], ["meva", "fruit"], ["bog", "orchard garden", true], ["paxta", "cotton"], ["chorva", "livestock"], ["hosil", "yield harvest crop"], ["ekin", "crop"],
  ["ogit", "fertiliz fertilizer"], ["sugorish", "irrigat irrigation"], ["sugor", "irrigat irrigation"], ["yaylov", "pasture grazing"], ["qishloq", "agricult agriculture"], ["dehqon", "farm"], ["fermer", "farm"],
  ["suv", "water"], ["dengiz", "sea"], ["daryo", "river"], ["kol", "lake", true], ["tuproq", "soil"], ["iqlim", "climat climate"], ["qurgoqchilik", "drought"], ["orol", "aral"], ["muzlik", "glacier"], ["qor", "snow", /^(|lar\S*|ni|da|li)$/],
  ["yogin", "precipitation rainfall"], ["yomgir", "rainfall rain"], ["harorat", "temperatur temperature"], ["havo", "air"], ["sifat", "quality"], ["ob havo", "weather"], ["ifloslan", "pollut pollution"], ["chang", "dust", true],
  ["osimlik", "plant"], ["hayvon", "animal"], ["qush", "bird"], ["kapalak", "butterfly lepidoptera"], ["hasharot", "insect"], ["baliq", "fish"], ["chuvalchang", "worm"], ["yomgir chuvalchang", "earthworm"], ["ormon", "forest"],
  ["adabiyot", "literatur literature"], ["sheriyat", "poetry"], ["folklor", "folklore"], ["falsafa", "philosoph philosophy"], ["nutq", "speech"], ["ovoz", "voice"], ["korpus", "corpus"], ["matn", "text"], ["til", "language", true], ["tili", "language", true], ["ozbek", "uzbek"], ["rus", "russian", true], ["rossiya", "russia"], ["qozoq", "kazakh"], ["qirgiz", "kyrgyz"], ["tojik", "tajik"],
  ["tarjima", "translat translation"], ["sorov", "survey"], ["talaba", "student"], ["maktab", "school"], ["talim", "educat education"], ["universitet", "universit university"], ["oliygoh", "universit university"],
  ["tibbiy", "medic medical"], ["tibbiyot", "medic medicine"], ["klinika", "clinic"], ["shifoxona", "hospital"], ["kasalxona", "hospital"], ["bemor", "patient"], ["kasallik", "disease"], ["salomatlik", "health"], ["sogliq", "health"], ["saraton", "cancer"],
  ["aholi", "population"], ["kambagal", "poverty"], ["ish haqi", "wage salary"], ["maosh", "wage salary"], ["narx", "price"], ["bozor", "market"], ["savdo", "trade"],
  ["iqtisod", "econom economy"], ["moliya", "financ finance"], ["bank", "bank"], ["sugurta", "insur insurance"], ["huquq", "law"], ["qonun", "law"], ["migratsiya", "migra migration"], ["mehnat", "labo labour"], ["bandlik", "employ employment"], ["ishsiz", "unemploy unemployment"],
  ["ayol", "women gender"], ["bola", "child children"], ["tarix", "histor history"], ["arxeolog", "archaeolog archaeology"], ["meros", "heritage"], ["turizm", "touris tourism"], ["shahar", "urban city"],
  ["yol", "road", true], ["transport", "transport"], ["energiya", "energ energy"], ["elektr", "electric electricity"], ["xarita", "map"], ["tasvir", "image"], ["rasm", "image", /^(|lar\S*|i|ni|da|dan|ga)$/], ["sunoiy yoldosh", "satellite"],
  ["zilzila", "earthquake"], ["geolog", "geolog geology"],
];

const matches = (word, [key, , rule]) => rule === true ? word === key
  : rule instanceof RegExp ? word.startsWith(key) && rule.test(word.slice(key.length))
  : word.startsWith(key) || key.startsWith(word) && word.length >= 4;
const pick = (en, list) => list.forEach(term => en.includes(term) || en.push(term));
/* Of keys that match one word, the longest wins: картофель is картоф (potato), not карт (map). */
const longest = found => found.filter(a => !found.some(b => b[0].length > a[0].length && b[0].startsWith(a[0])));

/* One query word -> English words (full words for the model; their prefixes work for the word search). */
export function termsFor(word) {
  const raw = String(word || "").toLowerCase(), uz = uzNormalize(word), en = [];
  const single = list => list.filter(entry => !entry[0].includes(" "));
  if (/[а-яё]/.test(raw)) for (const entry of longest(single(RU).filter(e => matches(raw, e)))) pick(en, entry[1].split(" "));
  if (uz) for (const entry of longest(single(UZ).filter(e => matches(uz, e)))) pick(en, entry[1].split(" "));
  return en;
}

/* The whole query: for each word its alternatives for the word search, and the English text for the meaning search. */
export function expandQuery(query) {
  let words = String(query || "").toLowerCase().split(/[\s-]+/).filter(Boolean);  // ob-havo = ob havo
  const groups = [];
  // Phrases (ish haqi, sunoiy yoʻldosh, дождевые черви) become one group in place of their words.
  for (const [key, en] of [...UZ, ...RU]) {
    if (!key.includes(" ")) continue;
    const parts = key.split(" "), form = /[а-яё]/.test(key) ? w => w : uz;
    const at = words.findIndex((w, i) => parts.every((p, k) => form(words[i + k] || "").startsWith(p)));
    if (at < 0) continue;
    const word = words.slice(at, at + parts.length).join(" ");
    groups.push({ word, en: en.split(" "), alts: [word, ...en.split(" ")] });
    words = words.slice(0, at).concat(words.slice(at + parts.length));
  }
  for (const word of words) {
    const en = termsFor(word);
    groups.push({ word, en, alts: [word, uz(word), ...en].filter((v, i, a) => v && a.indexOf(v) === i) });
  }
  const semantic = groups.map(g => g.en.length ? g.en.filter(w => !isStem(w, g.en)).join(" ") : g.word).join(" ").trim();
  return { groups, semantic, translated: groups.some(g => g.en.length) };
}
const uz = word => uzNormalize(word).replace(/ /g, "");

/* The word search matches from the start of a word: Aral finds the Aral Sea, not Karkaraly or Parallel. */
export function hasWordStart(hay, alt) {
  for (let at = hay.indexOf(alt); at >= 0; at = hay.indexOf(alt, at + 1)) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(hay[at - 1])) return true;
  }
  return false;
}
/* "climat" is only a search stem when "climate" is also there; the model gets the full word. */
const isStem = (w, all) => all.some(other => other !== w && other.startsWith(w));
