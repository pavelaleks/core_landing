import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const plain = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setTimeout(resolve, 15));
const user = {
  id: "11111111-1111-4111-8111-111111111111", email: "client@example.test",
  email_confirmed_at: "2026-11-23T00:00:00Z", created_at: "2026-11-23T00:00:00Z",
  user_metadata: { name: "Client", organization: "Example", account_type: "buyer" },
};
const session = { access_token: "test-session-token", user };

async function cabinetEnvironment() {
  const handlers = new Map(), calls = [], nodes = new Map(), saved = new Map();
  let currentUser = { id: "reader", email: "reader@example.test" };
  let currentSession = { userId: "reader", sessionId: "session-1", token: "token-1" };
  const store = {
    auth: { status: "ready", event: "SIGNED_IN", recovery: false }, load: () => ({ user: currentUser }),
    catalogUrl: () => "/ru/catalog.html", cabinetUrl: hash => "https://example.test/app/index.html" + hash,
  };
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { innerHTML: "", hidden: false });
    return nodes.get(id);
  };
  const view = node("view"), location = { hash: "#grant/G1", search: "", pathname: "/app/index.html" };
  const show = name => (...args) => { calls.push([name, ...args]); view.innerHTML = name + "-" + calls.length; };
  const hooks = {
    getAccountStore: () => store, getAuth: () => ({}), initAuth: async () => {}, authErrorMessage: () => "Auth error",
    createAuthAccountPages: () => Object.fromEntries(["vLoading", "vConnectionError", "vResetPassword", "vLogin", "vPassword", "vCompleteProfile", "vProfile"].map(name => [name, show(name)])),
    initDemoCabinet() {}, createAccountPages: () => ({ vFavorites: show("favorites") }), getCatalog: () => [], fetchCatalog: async () => [],
    esc: String, getProfile: async () => ({ name: "Reader", organization: { type: "university" } }), organizationName: () => "University", databaseMessage: error => error.message,
    createDatasetRecords: () => ({ cancel() {}, vList: show("list"), vEditor: show("editor"), vDetails: show("details") }),
    initDatasetNavigation() {}, createAccessRequestPages: () => ({ cancel() {}, vAccess: show("access"), vGrant: show("grant") }), createSciencePage: () => ({ cancel() {}, vScience: show("science") }),
    requestLoginDestination: () => "",
    getAccountSession: async () => currentSession && { ...currentSession },
    accountSessionIsCurrent: async previous => Boolean(currentSession && previous.userId === currentSession.userId && previous.sessionId === currentSession.sessionId),
  };
  const context = vm.createContext({
    URL, URLSearchParams, location, document: { getElementById: node },
    window: { addEventListener(name, handler) { handlers.set(name, handler); } },
    history: { replaceState() {} }, sessionStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) },
  });
  const source = fs.readFileSync(path.join(root, "assets/js/pages/cabinet.js"), "utf8");
  const entry = new vm.SourceTextModule(source, { context });
  const dependencies = new Map();
  for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*"([^"]+)";/g)) {
    const names = match[1].split(",").map(name => name.trim());
    dependencies.set(match[2], new vm.SyntheticModule(names, function () {
      for (const name of names) { assert(Object.hasOwn(hooks, name), "Missing cabinet mock " + name); this.setExport(name, hooks[name]); }
    }, { context }));
  }
  await entry.link(specifier => dependencies.get(specifier)); await entry.evaluate();
  entry.namespace.initCabinet(); await tick();
  async function accountEvent(event, { id = currentUser?.id, sessionId = currentSession?.sessionId, token = "refreshed-token", status = "ready", replaceUser = true } = {}) {
    if (replaceUser) currentUser = id ? { id, email: id + "@example.test" } : null;
    currentSession = id ? { userId: id, sessionId, token } : null;
    Object.assign(store.auth, { event, status });
    const previousHash = location.hash;
    await handlers.get("core:account")(); await tick();
    if (location.hash !== previousHash) { handlers.get("hashchange")(); await tick(); }
  }
  return { calls, view, location, store, accountEvent };
}

test("refreshing the current authenticated session preserves a pending grant download view", async () => {
  const env = await cabinetEnvironment(), before = env.view.innerHTML;
  const grants = () => env.calls.filter(([name]) => name === "grant").length;
  assert.equal(grants(), 1);
  await env.accountEvent("TOKEN_REFRESHED", { sessionId: "session-1", token: "token-2" });
  assert.equal(env.view.innerHTML, before); assert.equal(grants(), 1);
});

test("a fresh login, new session or different account still replaces the grant view", async () => {
  for (const change of [
    ["SIGNED_IN", { sessionId: "session-2" }],
    ["TOKEN_REFRESHED", { sessionId: "session-2" }],
    ["SIGNED_IN", { id: "other-reader", sessionId: "other-session" }],
  ]) {
    const env = await cabinetEnvironment(), before = env.view.innerHTML;
    await env.accountEvent(...change);
    assert.notEqual(env.view.innerHTML, before);
    assert.equal(env.calls.filter(([name]) => name === "grant").length, 2);
  }
});

test("logout and an invalid refreshed session cannot preserve the authenticated view", async () => {
  const logout = await cabinetEnvironment();
  await logout.accountEvent("SIGNED_OUT", { id: null });
  assert.equal(logout.location.hash, "#login"); assert.match(logout.view.innerHTML, /vLogin/);
  const failed = await cabinetEnvironment();
  await failed.accountEvent("TOKEN_REFRESHED", { id: null, status: "error" });
  assert.match(failed.view.innerHTML, /vConnectionError/);
});

test("preference account events after a token refresh still render normally", async () => {
  const env = await cabinetEnvironment();
  await env.accountEvent("TOKEN_REFRESHED");
  const before = env.view.innerHTML;
  await env.accountEvent("TOKEN_REFRESHED", { replaceUser: false });
  assert.notEqual(env.view.innerHTML, before);
  assert.equal(env.calls.filter(([name]) => name === "grant").length, 2);
});

async function environment(initial = {}, location) {
  const storage = new Map([["core-mvp-v1", JSON.stringify(initial)]]), events = [];
  const window = { dispatchEvent: event => events.push(event.type) };
  const context = vm.createContext({
    window, URL, URLSearchParams, Event, setTimeout, clearTimeout, location,
    document: { currentScript: { src: "https://example.test/core_landing/assets/account-store.js" } },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
  });
  vm.runInContext(fs.readFileSync(path.join(root, "assets/account-store.js"), "utf8"), context);
  const cache = new Map();
  const create = filename => {
    if (cache.has(filename)) return cache.get(filename);
    const module = new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
      context, identifier: filename,
      initializeImportMeta(meta) { meta.url = pathToFileURL(filename).href; },
    });
    cache.set(filename, module);
    return module;
  };
  const module = create(path.join(root, "assets/js/api/auth.js"));
  await module.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
  await module.evaluate();
  return { api: module.namespace, store: window.CORE_ACCOUNT, storage, events };
}

function fakeClient(overrides = {}) {
  let observer;
  const calls = [];
  const auth = {
    onAuthStateChange(callback) { observer = callback; return { data: { subscription: { unsubscribe() {} } } }; },
    getSession: async () => ({ data: { session: null }, error: null }),
    getUser: async token => { calls.push(["getUser", token]); return { data: { user }, error: null }; },
    signInWithPassword: async input => { calls.push(["signIn", input]); return { data: { session }, error: null }; },
    signUp: async input => { calls.push(["signUp", input]); return { data: { user, session }, error: null }; },
    signOut: async input => { calls.push(["signOut", input]); return { error: null }; },
    updateUser: async input => { calls.push(["updateUser", input]); return { data: { user }, error: null }; },
    ...overrides,
  };
  return { auth, calls, emit: (event, value) => observer(event, value) };
}

test("saved demo identities and demo role changes cannot sign in a real account", async () => {
  const env = await environment({ user: { id: "spoofed", role: "operator" }, accounts: [{ email: "demo@example.test" }], favorites: { old: ["regions"] } });
  assert.equal(env.store.load().user, null);
  const demo = env.store.demoStore();
  assert.equal(demo.load().user.role, "operator");
  demo.s.user = { role: "operator", id: "another-demo" };
  demo.save();
  assert.equal(env.store.load().user, null);
  const client = fakeClient();
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  await auth.signIn({ email: " CLIENT@EXAMPLE.TEST ", password: " password with spaces " });
  assert.equal(env.store.load().user.id, user.id);
  assert.equal(client.calls.find(c => c[0] === "signIn")[1].password, " password with spaces ");
  demo.s.user = { role: "operator" }; demo.save();
  assert.equal(env.store.load().user.id, user.id);
  env.store.save();
  const saved = env.storage.get("core-mvp-v1");
  assert.equal(JSON.parse(saved).user, null);
  assert(!saved.includes("password with spaces"));
  assert(!saved.includes(session.access_token));
});

test("initial sessions are verified remotely and user-controlled metadata grants no admin role", async () => {
  const env = await environment();
  const verified = { ...user, user_metadata: { name: "Verified", account_type: "operator", role: "operator" } };
  const client = fakeClient({
    getSession: async () => ({ data: { session: { ...session, user: { ...user, email: "forged@example.test" } } }, error: null }),
    getUser: async () => ({ data: { user: verified }, error: null }),
  });
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  assert.equal(env.store.s.user.email, user.email);
  assert.equal(env.store.s.user.name, "Verified");
  assert.equal(env.store.s.user.role, "buyer");
});

test("signup immediately verifies the new session without email or redirect options", async () => {
  const env = await environment(), client = fakeClient();
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  const result = await auth.signUp({ email: " CLIENT@EXAMPLE.TEST ", password: "new-password", name: " Client ", org: " Example ", accountType: "operator" });
  assert.equal(result.session.access_token, session.access_token);
  assert.equal(env.store.s.user.id, user.id);
  const input = client.calls.find(c => c[0] === "signUp")[1];
  assert.equal(input.email, user.email);
  assert.deepEqual(Object.keys(input.options), ["data"]);
  assert.deepEqual(plain(input.options.data), { name: "Client", organization: "Example", account_type: "buyer" });
  assert(!env.storage.get("core-mvp-v1").includes("new-password"));
});

test("password reset uses the existing cabinet URL and preserves the current session", async () => {
  const env = await environment();
  let request;
  const client = fakeClient({ resetPasswordForEmail: async (email, options) => { request = { email, options }; return { error: null }; } });
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  await auth.requestPasswordReset(" CLIENT@EXAMPLE.TEST ");
  assert.equal(request.email, user.email);
  assert.equal(request.options.redirectTo, "https://example.test/core_landing/app/index.html");
  assert.equal(env.store.load().user, null);
});

test("signup accepts email and password without a name or organization", async () => {
  for (const profile of [{}, { name: "   ", org: "   " }]) {
    const env = await environment();
    const registered = { ...user, user_metadata: { name: "", organization: "", account_type: "university" } };
    const registeredSession = { ...session, user: registered };
    const client = fakeClient({
      signUp: async input => { client.calls.push(["signUp", input]); return { data: { user: registered, session: registeredSession }, error: null }; },
      getUser: async () => ({ data: { user: registered }, error: null }),
    });
    const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
    await auth.initialize();
    await auth.signUp({ email: user.email, password: "new-password", accountType: "university", ...profile });
    assert.equal(env.store.s.user.id, user.id);
    assert.equal(env.store.s.user.email, user.email);
    assert.equal(env.store.s.user.name, "");
    assert.equal(env.store.s.user.org, "");
    assert.deepEqual(plain(client.calls.find(call => call[0] === "signUp")[1].options.data), {
      name: "", organization: "", account_type: "university",
    });
  }
});

test("invalid credentials keep the visitor signed out and show a useful message", async () => {
  const env = await environment(), failure = { code: "invalid_credentials" };
  const client = fakeClient({ signInWithPassword: async () => ({ data: {}, error: failure }) });
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  await assert.rejects(auth.signIn({ email: user.email, password: "wrong-password" }), error => error === failure);
  assert.equal(env.store.s.user, null);
  assert.match(env.api.authErrorMessage(failure), /Неверный email или пароль/);
});

test("cross-tab signout wins over an in-flight user verification", async () => {
  const env = await environment();
  let finish;
  const client = fakeClient({ getUser: () => new Promise(resolve => { finish = resolve; }) });
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  client.emit("SIGNED_IN", session);
  await tick();
  client.emit("SIGNED_OUT", null);
  finish({ data: { user }, error: null });
  await tick();
  assert.equal(env.store.s.user, null);
  assert.equal(env.store.auth.event, "SIGNED_OUT");
});

test("recovery defers verification outside the SDK callback and permits password updates only with a session", async () => {
  const env = await environment();
  let inCallback = false;
  const client = fakeClient({ getUser: async () => { assert.equal(inCallback, false); return { data: { user }, error: null }; } });
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  await assert.rejects(auth.updatePassword("new-password"), error => error.code === "session_not_found");
  inCallback = true; client.emit("PASSWORD_RECOVERY", session); inCallback = false;
  await tick();
  assert.equal(env.store.auth.recovery, true);
  assert.equal(env.store.s.user.id, user.id);
  await auth.updatePassword("new-password");
  assert.equal(env.store.auth.recovery, false);
});

test("a signup requiring email confirmation cannot be mistaken for a successful login", async () => {
  const env = await environment(), client = fakeClient({ signUp: async () => ({ data: { user, session: null }, error: null }) });
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  await assert.rejects(auth.signUp({ email: user.email, password: "new-password", name: "Client", org: "Example", accountType: "buyer" }), error => error.code === "email_confirmation_required");
  assert.equal(env.store.s.user, null);
  assert.equal(client.calls.some(call => call[0] === "getUser"), false);
});

test("network failures finish loading and initialization can be retried", async () => {
  const env = await environment(), client = fakeClient();
  let offline = true;
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => { if (offline) throw new Error("Failed to fetch"); return client; } });
  await assert.rejects(auth.initialize(), /fetch/);
  assert.equal(env.store.auth.status, "error");
  assert.match(env.store.auth.error, /соединение/);
  offline = false;
  await auth.initialize();
  assert.equal(env.store.auth.status, "ready");
  assert.equal(env.store.s.user, null);
});

test("an expired or invalid saved Auth token returns to login instead of trapping the user on retry", async () => {
  const env = await environment();
  const client = fakeClient({
    getSession: async () => ({ data: { session }, error: null }),
    getUser: async () => ({ data: { user: null }, error: { code: "bad_jwt", status: 401 } }),
  });
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  assert.equal(env.store.auth.status, "ready");
  assert.equal(env.store.s.user, null);
  assert.match(env.store.auth.notice, /Войдите снова/);
});

test("a valid recovery link survives an SDK recovery event emitted before subscription", async () => {
  const env = await environment({}, { hash: "#access_token=test-session-token&type=recovery" });
  const client = fakeClient({ getSession: async () => ({ data: { session }, error: null }) });
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  assert.equal(env.store.auth.recovery, true);
  assert.equal(env.store.s.user.id, user.id);
});

test("logout clears verified UI identity and a failed logout remains retryable", async () => {
  const env = await environment();
  const client = fakeClient({ getSession: async () => ({ data: { session }, error: null }) });
  const auth = env.api.createAuthService({ store: env.store, getClient: async () => client });
  await auth.initialize();
  client.auth.signOut = async () => ({ error: new Error("Network unavailable") });
  await assert.rejects(auth.signOut(), /Network/);
  assert.equal(env.store.s.user.id, user.id);
  client.auth.signOut = async () => ({ error: null });
  await auth.signOut();
  assert.equal(env.store.s.user, null);
  assert.equal(env.store.auth.recovery, false);
});

test("paid-request login keeps the dataset through login/register tabs and rejects malformed continuations", async () => {
  const form = {}, view = { innerHTML: "", querySelector: () => ({ insertAdjacentHTML() {} }) };
  const context = vm.createContext({ URL, URLSearchParams, setTimeout, clearTimeout, AbortController,
    window: {}, location: { hash: "" }, document: { getElementById: () => form },
  });
  const cache = new Map();
  function create(filename) {
    if (!cache.has(filename)) cache.set(filename, new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
      context, identifier: filename, initializeImportMeta(meta) { meta.url = pathToFileURL(filename).href; },
    }));
    return cache.get(filename);
  }
  const pages = create(path.join(root, "assets/js/pages/auth-account.js"));
  await pages.link((specifier, referencing) => create(fileURLToPath(new URL(specifier, pathToFileURL(referencing.identifier)))));
  await pages.evaluate();
  const urls = cache.get(path.join(root, "assets/js/url.js")).namespace;
  const id = "DS/условия ? 1", encoded = encodeURIComponent(id);
  const page = pages.namespace.createAuthAccountPages({ store: { auth: {} }, view });
  for (const route of ["#login", "#register"]) for (const lang of ["", "en", "ru", "uz"]) {
    const suffix = lang ? "/" + lang : "";
    context.location.hash = route + "/request/" + encoded + suffix;
    page.vLogin(false);
    assert.match(view.innerHTML, new RegExp('href="#login/request/' + encoded + suffix + '"'));
    assert.match(view.innerHTML, new RegExp('href="#register/request/' + encoded + suffix + '"'));
    assert.match(view.innerHTML, /вернём вас к набору/);
    const destination = new URL(urls.requestLoginDestination(context.location.hash));
    assert.equal(destination.searchParams.get("id"), id);
    assert.equal(destination.hash, "#sheet-access");
    assert.ok(destination.pathname.endsWith((lang === "en" ? "/" : "/" + (lang || "ru") + "/") + "dataset.html"));
  }
  for (const malformed of ["#login/request/", "#account/request/DS-1", "#login/request/%E0%A4%A", "#login/request/%00", "#login/request/DS-1/extra"]) {
    assert.equal(urls.requestLoginDestination(malformed), "");
  }
  const externalLookingId = new URL(urls.requestLoginDestination("#login/request/https%3A%2F%2Fexample.org/en"));
  assert.equal(externalLookingId.searchParams.get("id"), "https://example.org");
  assert.ok(externalLookingId.pathname.endsWith("/dataset.html"));
  assert.notEqual(externalLookingId.origin, "https://example.org");
});
