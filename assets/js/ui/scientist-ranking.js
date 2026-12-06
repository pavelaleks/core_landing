import { organizationUrl } from "../api/organizations.js";
import { esc } from "./format.js";

/* Rows of the public scientist ranking in the page language. */
export function scientistRows(list, lang) {
  const tr = (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
  const number = value => Number(value || 0).toLocaleString(lang === "en" ? "en-US" : "ru-RU");
  if (!list?.length) return '<tr><td colspan="8">' + tr("No participants yet.", "Участников пока нет.", "Hozircha ishtirokchilar yoʻq.") + '</td></tr>';
  const organization = row => {
    const name = (lang === "ru" ? row.name_ru : lang === "uz" ? row.name_uz : row.name_en) || row.organization_name || "";
    return row.organization_id ? '<a href="' + esc(organizationUrl(row.organization_id, lang)) + '">' + esc(name) + '</a>' : esc(name);
  };
  const none = '<span class="muted">—</span>';
  return list.map(row => '<tr><td>' + number(row.place) + '</td><td>' + esc(row.name || tr("Name not given", "Имя не указано", "Ism koʻrsatilmagan")) + '</td><td>' + organization(row) +
    '</td><td>' + number(row.with_doi) + '</td><td>' + number(row.without_doi) + '</td><td>' + number(row.likes) + '</td><td>' + none + '</td><td>' +
    '<span class="muted">' + tr("No data", "Нет данных", "Maʼlumot yoʻq") + '</span></td></tr>').join("");
}
