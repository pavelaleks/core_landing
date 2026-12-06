import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const university = { id: "UNI-UZ-0017", name_ru: "Университет", name_en: "University", name_uz: "Universitet", country: "UZ" };

async function environment(lang = "ru") {
  const events = new Map(), context = vm.createContext({ URL, URLSearchParams, setTimeout, clearTimeout,
    window: { addEventListener: (type, callback) => events.set(type, callback) },
  });
  const cache = new Map();
  function create(filename) {
    if (!cache.has(filename)) cache.set(filename, new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
      context, identifier: filename, initializeImportMeta(meta) { meta.url = pathToFileURL(filename).href; },
    }));
    return cache.get(filename);
  }
  const entry = create(path.join(root, "assets/js/ui/scientist-registration.js"));
  await entry.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
  await entry.evaluate();

  function element() {
    let text = "";
    return { value: "", isConnected: true, children: [], listeners: {}, attrs: {},
      set textContent(value) { text = value; this.children = []; }, get textContent() { return text; },
      append(...items) { this.children.push(...items.filter(item => typeof item !== "string")); },
      addEventListener(type, callback) { this.listeners[type] = callback; },
      setAttribute(key, value) { this.attrs[key] = value; }, removeAttribute(key) { delete this.attrs[key]; },
      setCustomValidity(value) { this.validityMessage = value; }, reportValidity() { this.reported = true; return !this.validityMessage; },
    };
  }
  const input = element(), options = element(), status = element(), button = element();
  const form = element(), guest = element(), member = element(), hero = element(), publish = element(), title = element();
  form.elements = { university: input };
  form.querySelector = selector => ({ datalist: options, "[data-university-status]": status, '[type="submit"]': button })[selector];
  const document = { documentElement: { dataset: { staticLang: lang } },
    querySelector: () => form, createElement: element,
    querySelectorAll: selector => ({ "[data-scientist-guest]": [guest], "[data-scientist-member]": [member],
      "[data-scientist-register-link]": [hero], "[data-scientist-publish]": [publish],
      "[data-scientist-registration-title]": [title] })[selector] || [],
  };
  let user = null;
  const store = { load: () => ({ user }), cabinetUrl: hash => new URL("app/index.html" + hash, "https://example.test/project/").href };
  const destinations = [];
  const initialize = loadUniversities => entry.namespace.initScientistRegistration({ root: document, store,
    loadUniversities, navigate: href => destinations.push(href),
  });
  return { api: entry.namespace, events, document, input, options, status, button, form, guest, member, hero, publish, title,
    destinations, initialize, setUser: value => { user = value; },
    submit() { form.onsubmit({ preventDefault() {} }); },
  };
}

test("the selected university and contributor role survive the registration/login continuation", async () => {
  const { api } = await environment();
  const id = "UNI/U?Z &1", suffix = "/university/" + encodeURIComponent(id);
  for (const route of ["#register", "#login"]) {
    const initial = api.universityRegistration(route + suffix);
    assert.equal(initial.organizationId, id);
    assert.equal(initial.accountType, "university");
    assert.equal(initial.organizationRole, "contributor");
    assert.equal(api.universityRegistrationContinuation(route + suffix), suffix);
  }
  for (const route of ["#register", "#register/university/", "#register/university/%E0%A4%A", "#account/university/UNI", "#register/university/a/extra"]) {
    assert.equal(api.universityRegistration(route), null, route);
  }
});

test("only a listed university can continue, under the existing deployment prefix", async () => {
  const env = await environment();
  await env.initialize(async () => [university]);
  env.input.value = "Unlisted university";
  env.submit();
  assert.equal(env.destinations.length, 0);
  assert.equal(env.input.reported, true);
  env.input.listeners.input();
  assert.equal(env.input.validityMessage, "");
  env.input.value = "  Университет · UZ  ";
  env.submit();
  assert.equal(env.destinations[0], "https://example.test/project/app/index.html#register/university/UNI-UZ-0017");
  assert.equal(env.button.disabled, false);
});

test("a failed university request offers retry and never enables an empty selection", async () => {
  const env = await environment();
  let calls = 0;
  await env.initialize(async () => { if (++calls === 1) throw new Error("offline"); return [university]; });
  assert.equal(env.button.disabled, true);
  assert.match(env.status.textContent, /Не удалось/);
  await env.status.children[0].onclick();
  assert.equal(calls, 2);
  assert.equal(env.button.disabled, false);
  assert.match(env.options.innerHTML, /Университет/);
});

test("university names and instructions match each public page language", async () => {
  for (const [lang, label, instruction] of [["en", "University", "Choose"], ["ru", "Университет", "Выберите"], ["uz", "Universitet", "tanlang"]]) {
    const env = await environment(lang);
    await env.initialize(async () => [university]);
    assert(env.options.innerHTML.includes(label));
    assert(env.status.textContent.includes(instruction));
    env.input.value = label + " · UZ";
    env.submit();
    assert.equal(env.destinations.length, 1);
  }
});

test("verified session changes replace signup with the existing result editor", async () => {
  const env = await environment();
  await env.initialize(async () => [university]);
  assert.equal(env.guest.hidden, false);
  assert.equal(env.member.hidden, true);
  assert.equal(env.title.textContent, "Регистрация для учёных");
  assert.equal(env.hero.textContent, "Подключиться");
  env.setUser({ id: "verified-user" });
  env.events.get("core:account")();
  assert.equal(env.guest.hidden, true);
  assert.equal(env.member.hidden, false);
  assert.equal(env.title.textContent, "Продолжите работу с результатами");
  assert.equal(env.hero.href, "https://example.test/project/app/index.html#datasets/new");
  assert.equal(env.hero.textContent, "Опубликовать результат");
  assert.equal(env.publish.href, env.hero.href);
  env.submit();
  assert.equal(env.destinations[0], env.hero.href);
  env.setUser(null);
  env.events.get("core:account")();
  assert.equal(env.hero.href, "#scientist-registration");
  assert.equal(env.hero.textContent, "Подключиться");
  assert.equal(env.title.textContent, "Регистрация для учёных");
  assert.equal(env.button.disabled, false);
});

test("pages without the scientist form do not load universities or register listeners", async () => {
  const env = await environment();
  env.document.querySelector = () => null;
  await env.initialize(() => { throw new Error("Unexpected request"); });
  assert.equal(env.events.size, 0);
});
