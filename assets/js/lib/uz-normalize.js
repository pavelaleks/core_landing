/* One comparison form for Uzbek in three spellings: new Latin (ş, ç, ö, ğ), old Latin (sh, ch, oʻ, gʻ) and Cyrillic.
   Used for search and name matching only; the interface text is not changed.
   A byte-identical copy lives in supabase/functions/openalex-profile/uz-normalize.js (a test keeps them equal). */
const CYRILLIC = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh",
  ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya", ў: "o", қ: "q", ғ: "g", ҳ: "h",
};
const APOSTROPHES = /[ʻʼ'‘’`´]/g;

export function uzNormalize(text) {
  let s = String(text ?? "").normalize("NFC").toLowerCase();
  s = s.replace(/[Ѐ-ӿ]/g, ch => CYRILLIC[ch] ?? ch);
  s = s.replace(/ö/g, "o").replace(/ğ/g, "g").replace(/ş/g, "sh").replace(/ç/g, "ch");
  s = s.replace(/([og])[ʻʼ'‘’`´]/g, "$1");
  s = s.replace(APOSTROPHES, "");
  s = s.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  return s.replace(/[^a-z0-9]+/g, " ").trim();
}

/* Person names are also written in Russian-style transliteration: Khodjaev / Xodjayev / Ходжаев. */
export function nameKey(name) {
  return uzNormalize(name).replace(/kh/g, "x").replace(/dj/g, "j").replace(/zh/g, "j").replace(/iy|yi/g, "i")
    .replace(/([aeiou])y([aeiou])/g, "$1$2").split(" ").filter(Boolean).sort().join(" ");
}

/* A Latin form to send to OpenAlex search when a name is typed in Cyrillic. */
export function searchLatin(text) {
  const map = { ...CYRILLIC, х: "kh", ж: "j", ў: "o'", ғ: "g'", ҳ: "h", й: "y", ц: "ts" };
  return String(text ?? "").normalize("NFC").replace(/[Ѐ-ӿ]/g, ch => {
    const lower = ch.toLowerCase(), out = map[lower] ?? ch;
    return ch === lower ? out : out.charAt(0).toUpperCase() + out.slice(1);
  }).replace(/\s+/g, " ").trim();
}
