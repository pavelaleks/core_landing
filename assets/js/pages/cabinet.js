import { getAccountStore, getAuth, initAuth, authErrorMessage } from "../api/auth.js";
import { createAuthAccountPages } from "./auth-account.js";
import { initDemoCabinet } from "./demo-cabinet.js";
import { createAccountPages } from "./account.js";
import { getCatalog, fetchCatalog } from "../api/datasets.js";
import { esc } from "../ui/format.js";
import { getProfile } from "../api/profiles.js";
import { organizationName } from "../api/organizations.js";
import { databaseMessage } from "../api/query.js";
import { createDatasetRecords } from "./dataset-records.js";
import { initDatasetNavigation } from "../ui/navigation.js";
import { createAccessRequestPages } from "./access-requests.js";
import { createSciencePage } from "./science.js";
import { requestLoginDestination } from "../url.js";
import { getAccountSession, accountSessionIsCurrent } from "../api/auth-session.js";

export function initCabinet() {
  initDatasetNavigation();
  if (/^#demo(?:\/|$)/.test(location.hash)) { initDemoCabinet(); return; }
  const store = getAccountStore(), auth = getAuth(), view = document.getElementById("view");
  const callback = new URLSearchParams(location.hash.slice(1));
  if (callback.has("error")) {
    store.auth.notice = authErrorMessage({ code: callback.get("error_code") || callback.get("error") });
    history.replaceState(null, "", location.pathname + location.search + "#login");
  }
  let favorite = "";
  let finishingLogin = false;
  try { favorite = decodeURIComponent(location.hash.split("/favorite/")[1] || ""); } catch (error) {}
  const go = hash => { if (location.hash === hash) render(); else location.hash = hash; };
  async function onLogin() {
    if (finishingLogin) return;
    finishingLogin = true;
    if (favorite) {
      try { await fetchCatalog(); }
      catch { store.auth.notice = "Не удалось загрузить каталог для избранного. Повторите добавление из каталога."; }
    }
    if (favorite && store.load().user && (getCatalog() || []).some(item => item.id === favorite) && !store.favoriteIds().includes(favorite)) store.toggleFavorite(favorite);
    // A grant link opened before signing in continues after the login.
    let pendingGrant = "";
    try { pendingGrant = sessionStorage.getItem("core-grant-after-login") || ""; sessionStorage.removeItem("core-grant-after-login"); } catch {}
    // The h-index sign-up link survives a new tab (e-mail links open one): localStorage, used once.
    try { if (!pendingGrant && localStorage.getItem("core-science-after-login")) pendingGrant = "#profile/science"; localStorage.removeItem("core-science-after-login"); } catch {}
    let pendingRequest = requestLoginDestination(location.hash);
    try {
      pendingRequest ||= requestLoginDestination(sessionStorage.getItem("core-request-after-login"));
      sessionStorage.removeItem("core-request-after-login");
    } catch {}
    const destination = favorite ? "#favorites" : /^#grant\//.test(pendingGrant) || pendingGrant === "#profile/science" ? pendingGrant : "#home";
    const returnToRequest = !favorite && pendingRequest;
    favorite = "";
    if (returnToRequest) location.href = returnToRequest;
    else go(destination);
    finishingLogin = false;
  }
  let profile = { userId: null, status: "idle", data: null }, profileRevision = 0, lastHash = "";
  let viewSession = null, accountRevision = 0, lastAccountUser = null;
  const getProfileState = () => profile;
  function refreshProfile() {
    const user = store.load().user;
    if (!user) return;
    const ticket = ++profileRevision;
    profile = { userId: user.id, status: "loading", data: null };
    getProfile(user.id).then(data => {
      if (ticket !== profileRevision || store.load().user?.id !== user.id) return;
      profile = { userId: user.id, status: "ready", data };
      render();
    }).catch(error => {
      if (ticket !== profileRevision) return;
      profile = { userId: user.id, status: "error", data: null, error };
      render();
    });
    render();
  }
  const pages = createAuthAccountPages({ store, auth, view, go, onLogin, getProfileState, onProfileSaved: refreshProfile });
  const records = createDatasetRecords({ store, view, go, getProfileState });
  const access = createAccessRequestPages({ view, store });
  const science = createSciencePage({ view, store });
  const { vFavorites } = createAccountPages({ store, view, DS: [], UNIS: [], go, home: () => "#account" });

  function header() {
    const user = store.load().user, nav = document.getElementById("nav"), who = document.getElementById("who");
    nav.hidden = who.hidden = !user;
    if (!user) { nav.innerHTML = who.innerHTML = ""; return; }
    // Three places: science, own data (products and access requests), the catalog. The account sits under the name.
    const hash = location.hash, science = /^#profile\/science/.test(hash), data = /^#(?:datasets|access|grant\/|dataset\/)/.test(hash);
    const link = (href, label, on) => '<a href="' + href + '"' + (on ? ' class="on" aria-current="page"' : "") + '>' + label + '</a>';
    nav.innerHTML = link("#profile/science", "Моя наука", science) + link("#datasets", "Мои данные", data) +
      (user.role === "buyer" ? link("#favorites", "Избранное", hash === "#favorites") : "") + '<a href="' + esc(store.catalogUrl("ru")) + '">Каталог</a>';
    // The scientist's full name first (from the profile, else from sign-up); the login e-mail only as a fallback.
    const fullName = (profile.userId === user.id && profile.data?.name) || user.name || "", label = fullName || user.org || user.email;
    who.innerHTML = '<details class="mvp-menu"><summary title="' + esc([fullName, user.org, user.email].filter(Boolean).join(" · ")) + '"><span class="lbl">' + esc(label) + '</span></summary>' +
      '<div class="mvp-menu-list"><a href="#account">Профиль и ORCID</a><a href="#profile/science/settings">Настройки науки</a><a href="#password">Сменить пароль</a>' +
      '<button type="button" id="logout" class="mvp-link">Выйти</button></div></details>';
    const subnav = document.getElementById("subnav");
    if (subnav) {
      subnav.hidden = !data || /^#dataset\//.test(hash);
      subnav.innerHTML = subnav.hidden ? "" : '<div class="wrap">' + link("#datasets", "Продукты", /^#datasets/.test(hash)) + link("#access", "Запросы доступа", /^#(?:access|grant\/)/.test(hash)) + '</div>';
    }
    document.getElementById("logout").onclick = async event => {
      event.currentTarget.disabled = true;
      try { await auth.signOut(); go("#login"); }
      catch (error) { store.auth.notice = authErrorMessage(error); go("#account"); }
    };
  }

  function render() {
    const ticket = ++accountRevision;
    if (lastHash !== location.hash) { records.cancel(); access.cancel(); science.cancel(); lastHash = location.hash; }
    const sessionUser = store.load().user;
    lastAccountUser = sessionUser;
    if (sessionUser && store.auth.status === "ready") {
      getAccountSession().then(session => { if (ticket === accountRevision) viewSession = session; }).catch(() => {});
    } else viewSession = null;
    if (sessionUser && profile.userId === sessionUser.id && profile.data) {
      // Legacy UI labels only. Database policies always use the trusted profile.
      sessionUser.role = profile.data.organization.type === "university" ? "university" : "buyer";
      sessionUser.org = organizationName(profile.data.organization);
      sessionUser.name = profile.data.name;
    }
    header();
    if (store.auth.registrationPending) { pages.vLoading(); return; }
    const publicMatch = /^#dataset\/(.+)$/.exec(location.hash);
    if (publicMatch && store.auth.status !== "loading") {
      try { records.vDetails(decodeURIComponent(publicMatch[1])); } catch { go("#account"); }
      return;
    }
    if (store.auth.status === "loading") { pages.vLoading(); return; }
    if (store.auth.status === "error") { pages.vConnectionError(() => initAuth().catch(() => {})); return; }
    const hash = location.hash, user = store.load().user;
    if (/^#demo(?:\/|$)/.test(hash)) {
      const url = new URL(store.cabinetUrl(hash));
      url.searchParams.set("demo", "1");
      location.href = url.href;
      return;
    }
    if (user && store.auth.recovery && hash !== "#password") { go("#password"); return; }
    if (!user) {
      if (profile.userId) { profileRevision++; profile = { userId: null, status: "idle", data: null }; }
      if (hash === "#reset-password") { pages.vResetPassword(); return; }
      if (hash.startsWith("#grant/")) { try { sessionStorage.setItem("core-grant-after-login", hash); } catch {} }
      // The research profile (and the h-index block's sign-up link #register/science) continues there after login.
      if (hash === "#profile/science" || hash === "#register/science") { try { sessionStorage.setItem("core-grant-after-login", "#profile/science"); localStorage.setItem("core-science-after-login", "1"); } catch {} }
      if (requestLoginDestination(hash)) { try { sessionStorage.setItem("core-request-after-login", hash); } catch {} }
      if (/^#(?:login|register)(?:\/|$)/.test(hash)) pages.vLogin(hash.startsWith("#register"));
      else go("#login");
      return;
    }
    if (hash === "#password") { pages.vPassword(); return; }
    if (profile.userId !== user.id || profile.status === "idle") { refreshProfile(); return; }
    if (profile.status === "loading") { pages.vLoading(); return; }
    if (profile.status === "error") {
      view.innerHTML = '<h1>Не удалось загрузить профиль</h1><p class="err" role="alert">' + esc(databaseMessage(profile.error)) + '</p><button class="btn btn-primary" id="retryProfile">Повторить</button>';
      document.getElementById("retryProfile").onclick = refreshProfile;
      return;
    }
    if (!profile.data) { pages.vCompleteProfile(); return; }
    if ((favorite || requestLoginDestination(hash)) && !finishingLogin && /^#(?:login|register|account)(?:\/|$)/.test(hash)) { onLogin(); return; }
    if (publicMatch) { try { records.vDetails(decodeURIComponent(publicMatch[1])); } catch { go("#datasets"); } }
    else if (hash === "#datasets") records.vList();
    else if (hash === "#access") access.vAccess();
    else if (hash === "#profile/science" || hash === "#profile/science/settings") science.vScience({ settings: hash.endsWith("/settings") });
    // Home after login: a scientist (university account) lands on «Моя наука», a company on its data.
    else if (hash === "#home" || hash === "") go(profile.data.organization?.type === "university" ? "#profile/science" : "#datasets");
    else if (hash.startsWith("#grant/")) {
      try { access.vGrant(decodeURIComponent(hash.slice(7))); } catch { go("#access"); }
    }
    else if (hash === "#datasets/new") records.vEditor();
    else if (hash.startsWith("#datasets/edit/")) {
      try {
        const [id, section] = hash.slice(15).split("/");
        records.vEditor(decodeURIComponent(id), section);
      } catch { go("#datasets"); }
    }
    else if (hash === "#favorites" && user.role === "buyer") {
      pages.vLoading();
      fetchCatalog().then(() => { if (location.hash === "#favorites" && store.load().user?.id === user.id) vFavorites(); }).catch(error => {
        if (location.hash !== "#favorites") return;
        view.innerHTML = '<p class="err" role="alert">' + esc(databaseMessage(error)) + '</p><button class="btn btn-ghost" id="retryFavorites">Повторить</button>';
        document.getElementById("retryFavorites").onclick = render;
      });
    }
    else if (hash === "#account") pages.vProfile();
    else go("#home");
  }

  window.addEventListener("hashchange", render);
  window.addEventListener("core:account", async () => {
    const user = store.load().user, replacedUser = user !== lastAccountUser;
    lastAccountUser = user;
    const ticket = ++accountRevision;
    // Auth verification replaces the user object. Other account/preference
    // events retain it and must still render even after TOKEN_REFRESHED.
    if (replacedUser && user && store.auth.event === "TOKEN_REFRESHED" && store.auth.status === "ready"
        && !store.auth.recovery && !store.auth.registrationPending && lastHash === location.hash && viewSession?.userId === user.id) {
      let sameSession = false;
      try { sameSession = await accountSessionIsCurrent(viewSession); } catch { /* Re-render when the current session cannot be confirmed. */ }
      if (ticket !== accountRevision) return;
      if (sameSession) { header(); return; }
    }
    render();
  });
  render();
  initAuth().catch(() => {});
}
