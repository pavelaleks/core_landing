import { authErrorMessage } from "../api/auth.js";
import { esc } from "../ui/format.js";
import { createProfile, ORGANIZATION_ROLES } from "../api/profiles.js";
import { organizationName, organizationUrl } from "../api/organizations.js";
import { databaseMessage } from "../api/query.js";
import { organizationFields, bindOrganizationFields } from "../ui/organization-fields.js";
import { universityRegistration, universityRegistrationContinuation } from "../ui/scientist-registration.js";
import { requestLoginContinuation } from "../url.js";
import { saveDoiIdentity, orcidValid, normalizeOrcid } from "../api/doi.js";

export function createAuthAccountPages({ store, auth, view, go, onLogin, getProfileState, onProfileSaved }) {
  let email = "";
  const message = text => { document.getElementById("accountMessage").textContent = text; };
  const status = '<p id="accountMessage" class="auth-message" role="status" aria-live="polite"></p>';
  const password = (label, autocomplete = "new-password", describedBy = "") =>
    '<label class="f"><span>' + label + '</span><input name="password" type="password" autocomplete="' + autocomplete + '"' +
    (describedBy ? ' aria-describedby="' + describedBy + '"' : "") + ' required minlength="6"></label>';

  function bindSubmit(work, errorMessage = authErrorMessage) {
    const form = document.getElementById("accountForm");
    form.onsubmit = async event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const button = form.querySelector('button[type="submit"]');
      const output = document.getElementById("accountMessage");
      button.disabled = true;
      form.setAttribute("aria-busy", "true");
      output.textContent = "";
      try { await work(form, output); }
      catch (error) { output.textContent = errorMessage(error); }
      finally { button.disabled = false; form.removeAttribute("aria-busy"); }
    };
  }

  function vLogin(register) {
    const initial = universityRegistration(location.hash);
    const requestContinuation = requestLoginContinuation(location.hash);
    const continuation = universityRegistrationContinuation(location.hash) || requestContinuation || /\/favorite\/[^/]+$/.exec(location.hash)?.[0] || "";
    view.innerHTML = '<div class="auth-layout"><div class="auth-intro"><span class="kicker">Личный кабинет CORE</span><h1>' +
      (register ? "Создайте аккаунт CORE" : "С возвращением") + '</h1><p class="lead">' +
      (requestContinuation ? "После входа вернём вас к набору, чтобы отправить запрос автору." : register ? "Выберите университет или укажите компанию. После подтверждения CORE вы сможете публиковать датасеты." : "Войдите в личный кабинет с вашим email и паролем.") + '</p></div>' +
      '<div class="card auth-card"><div class="auth-tabs"><a href="#login' + continuation + '"' + (!register ? ' aria-current="page"' : "") + '>Вход</a><a href="#register' + continuation + '"' + (register ? ' aria-current="page"' : "") + '>Регистрация</a></div>' +
      '<form id="accountForm"><label class="f"><span>Email</span><input name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" required maxlength="254" value="' + esc(email) + '"></label>' +
      password("Пароль", register ? "new-password" : "current-password", register ? "accountPasswordHint" : "") +
      (register ? '<p id="accountPasswordHint" class="auth-hint">Не менее 6 символов.</p>' +
        '<label class="f"><span>Ваше имя <span class="field-optional">Необязательно</span></span><input name="name" autocomplete="name" maxlength="120"></label>' +
        organizationFields() + '<p class="account-verification-note">Аккаунт ожидает подтверждения CORE. До подтверждения можно готовить черновики; после — публиковать от имени организации.</p>' : "") +
      '<button class="btn btn-primary btn-block" type="submit">' + (register ? "Зарегистрироваться" : "Войти") + '</button>' + status + '</form></div></div>';
    if (!register) view.querySelector(".auth-card").insertAdjacentHTML("beforeend", '<a class="mvp-link auth-forgot" href="#reset-password">Забыли пароль?</a>');
    const organizationInput = register ? bindOrganizationFields(document.getElementById("accountForm"), initial || {}) : null;
    if (store.auth.notice) { message(store.auth.notice); store.auth.notice = null; }
    bindSubmit(async (form, output) => {
      email = form.elements.email.value.trim();
      if (register) {
        const organization = organizationInput();
        if (!organization) return;
        const input = { email, password: form.elements.password.value, name: form.elements.name.value, ...organization };
        let accountCreated = false;
        store.auth.registrationPending = true;
        try {
          const result = await auth.signUp(input);
          accountCreated = true;
          await createProfile(result.user?.id || result.session.user.id, input);
          store.auth.notice = "Аккаунт создан. Подтверждение выполняет команда CORE.";
        } catch (error) {
          if (!accountCreated) throw error;
          store.auth.notice = "Аккаунт создан, но профиль не сохранён. Завершите регистрацию. " + databaseMessage(error);
        } finally {
          store.auth.registrationPending = false;
          if (accountCreated) { onProfileSaved(); onLogin(); }
        }
      } else {
        await auth.signIn({ email, password: form.elements.password.value });
        form.elements.password.value = "";
        onLogin();
      }
    });
  }

  function vCompleteProfile() {
    const user = store.load().user;
    view.innerHTML = '<div class="cabinet-heading"><div><h1>Завершите регистрацию</h1><p class="lead">Аккаунт ' + esc(user.email) + ' уже создан. Выберите организацию и роль.</p></div></div>' +
      '<form id="accountForm" class="card auth-card"><label class="f"><span>Ваше имя</span><input name="name" maxlength="120" autocomplete="name" value="' + esc(user.name || "") + '"></label>' + organizationFields() +
      '<button class="btn btn-primary" type="submit">Сохранить профиль</button>' + status + '</form>';
    if (store.auth.notice) { message(store.auth.notice); store.auth.notice = null; }
    const organizationInput = bindOrganizationFields(document.getElementById("accountForm"), { accountType: user.role === "university" ? "university" : "buyer", org: user.org });
    bindSubmit(async form => {
      const organization = organizationInput();
      if (!organization) return;
      await createProfile(user.id, { name: form.elements.name.value, ...organization });
      store.auth.notice = "Профиль сохранён. Теперь можно готовить датасеты.";
      onProfileSaved();
      go("#account");
    }, databaseMessage);
  }

  function vResetPassword() {
    view.innerHTML = '<a class="back" href="#login">Вход</a><h1>Восстановить пароль</h1><form id="accountForm" class="card auth-card"><label class="f"><span>Email</span><input name="email" type="email" autocomplete="email" required value="' + esc(email) + '"></label>' +
      '<button class="btn btn-primary" type="submit">Получить письмо</button>' + status + '</form>';
    bindSubmit(async (form, output) => {
      email = form.elements.email.value.trim();
      await auth.requestPasswordReset(email);
      output.textContent = "Если для этого адреса доступно восстановление, вы получите письмо со ссылкой.";
    });
  }

  function vPassword() {
    view.innerHTML = '<a class="back" href="#account">Личный кабинет</a><h1>Новый пароль</h1>' +
      '<form id="accountForm" class="card auth-card">' + password("Новый пароль") +
      '<label class="f"><span>Повторите новый пароль</span><input name="confirmation" type="password" autocomplete="new-password" required minlength="6"></label>' +
      '<button class="btn btn-primary" type="submit">Сохранить пароль</button>' + status + '</form>';
    bindSubmit(async (form, output) => {
      if (form.elements.password.value !== form.elements.confirmation.value) { output.textContent = "Пароли не совпадают."; return; }
      await auth.updatePassword(form.elements.password.value);
      form.reset();
      store.auth.notice = "Пароль изменён.";
      go("#account");
    });
  }

  function vProfile() {
    const user = store.load().user;
    const profile = getProfileState().data, organization = profile.organization;
    // One card: who you are (name and ORCID, also the author of DOI records), the organization, the e-mail and statuses.
    const badge = (ok, yes, no) => '<span class="profile-status' + (ok ? ' is-verified' : '') + '">' + (ok ? yes : no) + '</span>';
    view.innerHTML = '<div class="cabinet-heading"><div><h1>Профиль</h1><p class="lead">Имя и ORCID используются в «Моей науке» и как автор DOI-записей на Zenodo.</p></div></div>' +
      '<section class="card auth-profile account-card doi-identity" id="doiIdentity">' +
      '<form id="doiIdentityForm" novalidate><label class="f"><span>Имя и фамилия, как в публикациях</span><input name="name" maxlength="120" autocomplete="name" required value="' + esc(profile.name || "") + '"></label>' +
      '<label class="f"><span>ORCID</span><input name="orcid" inputmode="text" autocapitalize="characters" spellcheck="false" placeholder="0000-0002-1825-0097" aria-describedby="orcidHint" value="' + esc(profile.orcid || "") + '">' +
      '<small id="orcidHint">16 цифр с дефисами или ссылка orcid.org. По ORCID мы находим ваши работы, даже если фамилия пишется по-разному. Нет ORCID — <a href="https://orcid.org/register" target="_blank" rel="noopener">получить бесплатно</a>.</small></label>' +
      '<p class="profile-status' + (profile.orcid_confirmed ? ' is-verified' : '') + '" data-orcid-status>' + (profile.orcid ? (profile.orcid_confirmed ? "ORCID подтверждён" : "ORCID ждёт проверки командой CORE") : "ORCID не указан") + '</p>' +
      '<button class="btn btn-primary btn-sm" type="submit">Сохранить</button><p class="auth-message" role="status" aria-live="polite" data-doi-identity-message></p></form>' +
      '<dl class="account-facts"><dt>Организация</dt><dd><a href="' + esc(organizationUrl(organization.id, "ru")) + '">' + esc(organizationName(organization)) + '</a> ' + badge(organization.is_verified, "подтверждена", "не подтверждена") + '</dd>' +
      '<dt>Роль</dt><dd>' + esc(ORGANIZATION_ROLES[profile.role] || "—") + '</dd>' +
      '<dt>E-mail для входа</dt><dd>' + esc(user.email) + '</dd>' +
      '<dt>Аккаунт</dt><dd>' + badge(profile.is_verified, "подтверждён — можно публиковать продукты", "ждёт подтверждения CORE — пока можно сохранять черновики") + (profile.is_verified ? '' : ' <button type="button" class="mvp-link" id="refreshProfile">Обновить</button>') + '</dd></dl>' +
      '<p class="small"><a class="mvp-link" href="#password">Сменить пароль</a></p></section>' +
      '<p id="accountMessage" class="auth-message" role="status">' + esc(store.auth.notice || "") + '</p>';
    const refresh = document.getElementById("refreshProfile");
    if (refresh) refresh.onclick = onProfileSaved;
    store.auth.notice = null;
    const doiForm = document.getElementById("doiIdentityForm");
    doiForm.onsubmit = async event => {
      event.preventDefault();
      const output = doiForm.querySelector("[data-doi-identity-message]"), button = doiForm.querySelector("button");
      const orcid = normalizeOrcid(doiForm.elements.orcid.value);
      if (!doiForm.elements.name.value.trim()) { output.textContent = "Укажите имя: оно станет автором записи на Zenodo."; doiForm.elements.name.focus(); return; }
      if (orcid && !orcidValid(orcid)) { output.textContent = "Проверьте ORCID: номер не сходится с контрольной цифрой."; doiForm.elements.orcid.focus(); return; }
      button.disabled = true; output.textContent = "";
      try {
        const saved = await saveDoiIdentity(user.id, { name: doiForm.elements.name.value, orcid });
        Object.assign(profile, saved);
        doiForm.elements.orcid.value = saved.orcid || "";
        const status = doiForm.querySelector("[data-orcid-status]");
        status.textContent = saved.orcid ? (saved.orcid_confirmed ? "ORCID подтверждён" : "ORCID ждёт проверки командой CORE") : "ORCID не указан";
        status.classList.toggle("is-verified", Boolean(saved.orcid_confirmed));
        output.textContent = "Сохранено.";
      } catch (error) {
        output.textContent = error.code === "23505" ? "Этот ORCID уже указан в другом аккаунте. Напишите в CORE, если это ваш номер." : databaseMessage(error);
      } finally { button.disabled = false; }
    };
  }

  function vLoading() { view.innerHTML = '<p class="lead" role="status">Проверяем вход…</p>'; }
  function vConnectionError(retry) {
    view.innerHTML = '<h1>Не удалось проверить вход</h1><p class="err" role="alert">' + esc(store.auth.error || "Проверьте соединение и попробуйте снова.") + '</p><button class="btn btn-primary" id="retryAuth">Повторить</button>';
    document.getElementById("retryAuth").onclick = retry;
  }
  return { vLogin, vPassword, vProfile, vLoading, vConnectionError, vCompleteProfile, vResetPassword };
}
