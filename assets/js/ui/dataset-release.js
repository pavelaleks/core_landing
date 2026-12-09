import { esc } from "./format.js";

function parseDate(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour = "00", minute = "00", second = "00", fraction = "", offset = "Z"] = match;
  const calendar = new Date(0);
  calendar.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  calendar.setUTCHours(0, 0, 0, 0);
  if (Number(year) < 1 || calendar.getUTCFullYear() !== Number(year) || calendar.getUTCMonth() !== Number(month) - 1 || calendar.getUTCDate() !== Number(day) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null;
  const zone = offset.toUpperCase() === "Z" ? "Z" : offset.length === 3 ? offset + ":00" : offset.length === 5 ? offset.slice(0, 3) + ":" + offset.slice(3) : offset;
  if (zone !== "Z" && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59)) return null;
  const date = new Date(year + "-" + month + "-" + day + "T" + hour + ":" + minute + ":" + second + fraction + zone);
  return Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date : null;
}

export function releaseDateISO(value) { return parseDate(value)?.toISOString().slice(0, 10) || ""; }
export function releaseTimestamp(value) { return parseDate(value)?.getTime() ?? null; }
export function formatReleaseDate(value, lang = "ru") {
  const iso = releaseDateISO(value);
  if (!iso || lang === "en") return iso;
  const [year, month, day] = iso.split("-");
  return day + "." + month + "." + year;
}

export function renderDatasetRelease({ publishedAt, updatedAt, dataVersion, publicationYear } = {}, lang = "ru") {
  const text = {
    en: { published: "First published in CORE", source: "Source publication", updated: "Card updated", combined: "Card published and updated", version: "Version" },
    ru: { published: "Впервые в CORE", source: "Публикация источника", updated: "Карточка обновлена", combined: "Публикация и обновление карточки", version: "Версия" },
    uz: { published: "COREʼda ilk nashr", source: "Manba nashri", updated: "Karta yangilangan", combined: "Karta eʼlon qilingan va yangilangan", version: "Versiya" },
  }[lang] || { published: "Впервые в CORE", source: "Публикация источника", updated: "Карточка обновлена", combined: "Публикация и обновление карточки", version: "Версия" };
  const items = [];
  const dated = (label, value) => '<span class="dataset-release-item">' + label + ' <time datetime="' + releaseDateISO(value) + '">' + formatReleaseDate(value, lang) + '</time></span>';
  const published = releaseDateISO(publishedAt), updated = releaseDateISO(updatedAt);
  if (published) items.push(dated(published === updated ? text.combined : text.published, publishedAt));
  else if ((typeof publicationYear === "number" || typeof publicationYear === "string" && /^\d{4}$/.test(publicationYear)) && Number.isInteger(Number(publicationYear)) && Number(publicationYear) >= 1 && Number(publicationYear) <= 9999) items.push('<span class="dataset-release-item">' + text.source + ' <time datetime="' + String(Number(publicationYear)).padStart(4, "0") + '">' + Number(publicationYear) + '</time></span>');
  if (updated && published !== updated) items.push(dated(text.updated, updatedAt));
  const version = typeof dataVersion === "string" ? dataVersion.trim() : "";
  if (version) items.push('<span class="dataset-release-item">' + text.version + ' <span class="dataset-release-version">' + esc(version) + '</span></span>');
  return items.length ? '<p class="dataset-release">' + items.join(" ") + '</p>' : "";
}
