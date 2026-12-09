import test from "node:test";
import assert from "node:assert/strict";
import { orcidValid, normalizeOrcid, doiUrl, DOI_BONUS } from "../assets/js/api/doi.js";
import { renderDoiLine, consentHtml } from "../assets/js/ui/dataset-doi.js";

const tr = (en, ru) => ru;

test("ORCID: check digit, X, pasted links and typos", () => {
  assert.equal(orcidValid("0000-0002-1825-0097"), true);
  assert.equal(orcidValid("0000-0002-1694-233X"), true);
  assert.equal(orcidValid("https://orcid.org/0000-0002-1694-233x"), true);
  assert.equal(normalizeOrcid(" https://orcid.org/0000-0002-1694-233x "), "0000-0002-1694-233X");
  assert.equal(orcidValid("0000-0002-1825-0098"), false, "wrong check digit");
  assert.equal(orcidValid("0000-0002-1825-009"), false, "too short");
  assert.equal(orcidValid("0000000218250097"), false, "no hyphens");
});

test("DOI line links to doi.org, escapes and stays empty without a DOI", () => {
  assert.equal(renderDoiLine({}, "ru"), "");
  const line = renderDoiLine({ doi: "10.5281/zenodo.<1>" }, "en");
  assert.match(line, /href="https:\/\/doi\.org\/10\.5281\/zenodo\.&lt;1&gt;"/);
  assert.match(line, />Copy</);
  assert.equal(doiUrl("https://doi.org/10.5281/zenodo.1"), "https://doi.org/10.5281/zenodo.1");
});

test("consent says what becomes public, that the DOI is permanent, and starts disabled", () => {
  const open = consentHtml("open", tr, true);
  assert.match(open, /все файлы станут открыты всем на Zenodo/);
  assert.match(open, /DOI выдаётся навсегда/);
  assert.match(open, /нельзя удалить/);
  assert.match(open, new RegExp(DOI_BONUS + " коинов"));
  assert.match(open, /data-doi-submit disabled/);
  assert.match(open, />Получить DOI</);
  const demo = consentHtml("demo", tr, false);
  assert.match(demo, /только демо-файлы/);
  assert.match(demo, /Полные данные останутся в CORE/);
  assert.match(demo, /проверит, что демо не раскрывает полные данные/);
  assert.match(demo, />Отправить на проверку</);
  assert.doesNotMatch(demo, /коинов/, "no bonus line for a product that already had a DOI");
});
