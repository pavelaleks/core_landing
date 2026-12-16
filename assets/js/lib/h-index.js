/* h-index: the largest h such that h works have at least h citations each.
   Same rule as core_science.h_index() in the database. A byte-identical copy lives in
   supabase/functions/openalex-profile/h-index.js (a test keeps them equal). */
export function hIndex(citations) {
  const sorted = (citations || []).map(Number).filter(n => Number.isFinite(n) && n >= 0).sort((a, b) => b - a);
  let h = 0;
  while (h < sorted.length && sorted[h] >= h + 1) h++;
  return h;
}

export const H_INDEX_NOTE = {
  ru: "По данным OpenAlex. В Scopus и Web of Science значение может отличаться.",
  en: "According to OpenAlex. Scopus and Web of Science may show a different value.",
  uz: "OpenAlex maʼlumotlariga koʻra. Scopus va Web of Scienceʼda qiymat boshqacha boʻlishi mumkin.",
};
