/* Catalog search in Russian and Uzbek over mostly English datasets.
   Each query word gets English alternatives: Russian by stem (prefix), Uzbek in any spelling (new/old Latin,
   Cyrillic, any apostrophe) via uzNormalize. The words for the meaning search are sent to the embedding model
   in English: the model handles short Uzbek words badly (task 011, checked on live vectors).
   Entry: [key, "english words", exact?]; the first English word is also the stem for the word search. */
import { uzNormalize } from "./uz-normalize.js";

const RU = [
  ["зерн", "grain cereal wheat"], ["злак", "cereal grain"], ["пшениц", "wheat"], ["ячмен", "barley"], ["кукуруз", "maize corn"], ["рис", "rice", true], ["риса", "rice", true],
  ["картоф", "potato"], ["овощ", "vegetable"], ["фрукт", "fruit"], ["плод", "fruit"], ["сад", "orchard garden", true], ["садов", "orchard garden"],
  ["хлопок", "cotton"], ["хлопч", "cotton"], ["скот", "livestock"], ["животновод", "livestock"], ["урож", "yield harvest crop"], ["посев", "crop sowing"], ["культур", "crop"],
  ["удобр", "fertiliz fertilizer"], ["ороше", "irrigat irrigation"], ["полив", "irrigat irrigation"], ["пастбищ", "pasture grazing"], ["сельск", "agricult agriculture"], ["аграр", "agricult agriculture"], ["ферм", "farm"],
  ["вод", "water"], ["рек", "river"], ["мор", "sea"], ["озер", "lake"], ["почв", "soil"], ["климат", "climat climate"], ["засух", "drought"], ["арал", "aral"], ["ледник", "glacier"], ["снег", "snow"],
  ["осадк", "precipitation rainfall"], ["дожд", "rainfall rain"], ["температур", "temperatur temperature"], ["погод", "weather"], ["воздух", "air"], ["загрязн", "pollut pollution"], ["выброс", "emission"], ["пыл", "dust"],
  ["растен", "plant"], ["флор", "flora"], ["животн", "animal"], ["птиц", "bird"], ["рыб", "fish"], ["лес", "forest", true], ["лесн", "forest"], ["лесов", "forest"],
  ["речь", "speech"], ["речев", "speech"], ["голос", "voice"], ["корпус", "corpus"], ["текст", "text"], ["язык", "language"], ["узбек", "uzbek"], ["казах", "kazakh"], ["кыргыз", "kyrgyz"], ["киргиз", "kyrgyz"], ["таджик", "tajik"],
  ["перевод", "translat translation"], ["опрос", "survey"], ["анкет", "questionnaire survey"], ["студент", "student"], ["школ", "school"], ["образован", "educat education"], ["университет", "universit university"],
  ["медицин", "medic medical"], ["клиник", "clinic"], ["больниц", "hospital"], ["пациент", "patient"], ["болезн", "disease"], ["здоров", "health"], ["смертн", "mortality"], ["рак", "cancer", true], ["ген", "gene", true], ["днк", "dna"],
  ["населен", "population"], ["перепис", "census"], ["бедност", "poverty"], ["зарплат", "wage salary"], ["цен", "price", true], ["цены", "price", true], ["рынок", "market"], ["рынк", "market"], ["торгов", "trade"],
  ["экономик", "econom economy"], ["финанс", "financ finance"], ["банк", "bank"], ["страхов", "insur insurance"], ["право", "law"], ["закон", "law"], ["мигра", "migra migration"], ["занятост", "employ employment"], ["безработ", "unemploy unemployment"],
  ["женщин", "women gender"], ["дет", "child children"], ["истор", "histor history"], ["археолог", "archaeolog archaeology"], ["наслед", "heritage"], ["туризм", "touris tourism"], ["город", "urban city"],
  ["дорог", "road"], ["транспорт", "transport"], ["энерг", "energ energy"], ["электр", "electric electricity"], ["карт", "map"], ["изображен", "image"], ["снимк", "image"], ["спутник", "satellite"],
  ["модел", "model"], ["нейросет", "neural network"], ["машинн", "machine learning"], ["землетряс", "earthquake"], ["геолог", "geolog geology"], ["covid", "covid"], ["ковид", "covid"],
];

/* Uzbek keys are in uzNormalize form: no apostrophes, Cyrillic transliterated (ғалла, g'alla, gʻalla -> galla). */
const UZ = [
  ["don", "grain cereal", true], ["galla", "grain cereal wheat"], ["bugdoy", "wheat"], ["arpa", "barley"], ["makkajoxori", "maize corn"], ["guruch", "rice"], ["sholi", "rice"],
  ["kartoshka", "potato"], ["sabzavot", "vegetable"], ["meva", "fruit"], ["bog", "orchard garden", true], ["paxta", "cotton"], ["chorva", "livestock"], ["hosil", "yield harvest crop"], ["ekin", "crop"],
  ["ogit", "fertiliz fertilizer"], ["sugorish", "irrigat irrigation"], ["sugor", "irrigat irrigation"], ["yaylov", "pasture grazing"], ["qishloq", "agricult agriculture"], ["dehqon", "farm"], ["fermer", "farm"],
  ["suv", "water"], ["dengiz", "sea"], ["daryo", "river"], ["kol", "lake", true], ["tuproq", "soil"], ["iqlim", "climat climate"], ["qurgoqchilik", "drought"], ["orol", "aral"], ["muzlik", "glacier"], ["qor", "snow", true],
  ["yogin", "precipitation rainfall"], ["yomgir", "rainfall rain"], ["harorat", "temperatur temperature"], ["havo", "air weather"], ["ifloslan", "pollut pollution"], ["chang", "dust", true],
  ["osimlik", "plant"], ["hayvon", "animal"], ["qush", "bird"], ["baliq", "fish"], ["ormon", "forest"],
  ["nutq", "speech"], ["ovoz", "voice"], ["korpus", "corpus"], ["matn", "text"], ["til", "language", true], ["tili", "language", true], ["ozbek", "uzbek"], ["qozoq", "kazakh"], ["qirgiz", "kyrgyz"], ["tojik", "tajik"],
  ["tarjima", "translat translation"], ["sorov", "survey"], ["talaba", "student"], ["maktab", "school"], ["talim", "educat education"], ["universitet", "universit university"], ["oliygoh", "universit university"],
  ["tibbiy", "medic medical"], ["tibbiyot", "medic medicine"], ["klinika", "clinic"], ["shifoxona", "hospital"], ["kasalxona", "hospital"], ["bemor", "patient"], ["kasallik", "disease"], ["salomatlik", "health"], ["sogliq", "health"], ["saraton", "cancer"],
  ["aholi", "population"], ["kambagal", "poverty"], ["ish haqi", "wage salary"], ["maosh", "wage salary"], ["narx", "price"], ["bozor", "market"], ["savdo", "trade"],
  ["iqtisod", "econom economy"], ["moliya", "financ finance"], ["bank", "bank"], ["sugurta", "insur insurance"], ["huquq", "law"], ["qonun", "law"], ["migratsiya", "migra migration"], ["mehnat", "labo labour"], ["bandlik", "employ employment"], ["ishsiz", "unemploy unemployment"],
  ["ayol", "women gender"], ["bola", "child children"], ["tarix", "histor history"], ["arxeolog", "archaeolog archaeology"], ["meros", "heritage"], ["turizm", "touris tourism"], ["shahar", "urban city"],
  ["yol", "road", true], ["transport", "transport"], ["energiya", "energ energy"], ["elektr", "electric electricity"], ["xarita", "map"], ["tasvir", "image"], ["rasm", "image"], ["sunoiy yoldosh", "satellite"],
  ["zilzila", "earthquake"], ["geolog", "geolog geology"],
];

const matches = (word, [key, , exact]) => exact ? word === key : word.startsWith(key) || key.startsWith(word) && word.length >= 4;
const pick = (en, list) => list.forEach(term => en.includes(term) || en.push(term));

/* One query word -> English words (full words for the model; their prefixes work for the word search). */
export function termsFor(word) {
  const raw = String(word || "").toLowerCase(), uz = uzNormalize(word), en = [];
  if (/[а-яё]/.test(raw)) for (const entry of RU) if (matches(raw, entry)) pick(en, entry[1].split(" "));
  if (uz) for (const entry of UZ) if (!entry[0].includes(" ") && matches(uz, entry)) pick(en, entry[1].split(" "));
  return en;
}

/* The whole query: for each word its alternatives for the word search, and the English text for the meaning search. */
export function expandQuery(query) {
  let words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  const groups = [];
  // Two-word Uzbek terms (ish haqi, sunoiy yoʻldosh) become one group in place of their words.
  for (const [key, en] of UZ) {
    if (!key.includes(" ")) continue;
    const parts = key.split(" "), at = words.findIndex((w, i) => parts.every((p, k) => uz(words[i + k] || "") === p));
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
/* "climat" is only a search stem when "climate" is also there; the model gets the full word. */
const isStem = (w, all) => all.some(other => other !== w && other.startsWith(w));
