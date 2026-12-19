const DEFAULT_ORIGINS = "https://coredata.uz,https://www.coredata.uz,http://localhost:8765";
const CABINET_URL = "https://coredata.uz/cabinet/";
const VERIFICATION_TYPES = new Set(["signup", "invite", "magiclink", "email"]);
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const AUTH_OPTIONS = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const OPENALEX_LOOKUP_TIMEOUT_MS = 10000;

class ActionError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function normalizedText(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";
}

function normalizeOrcid(value) {
  return normalizedText(value).replace(/^(https?:\/\/)?(www\.)?orcid\.org\//i, "").toUpperCase();
}

function validOrcid(orcid) {
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(orcid)) return false;
  const digits = orcid.replace(/-/g, "");
  let total = 0;
  for (let i = 0; i < 15; i++) total = (total + Number(digits[i])) * 2;
  const remainder = (12 - total % 11) % 11;
  return digits[15] === (remainder === 10 ? "X" : String(remainder));
}

function validateOrcids(values) {
  if (!Array.isArray(values) || !values.length || values.length > 50) {
    throw new ActionError(400, "invalid_orcids", "Укажите от 1 до 50 ORCID для поиска имён.");
  }
  const orcids = values.map(normalizeOrcid);
  if (!orcids.every(validOrcid)) {
    throw new ActionError(400, "invalid_orcids", "В списке есть некорректный ORCID.");
  }
  return [...new Set(orcids)];
}

function openAlexUnavailable() {
  return new ActionError(502, "openalex_unavailable", "Не удалось получить имена из OpenAlex. Попробуйте ещё раз или продолжите с номерами ORCID.");
}

async function lookupOrcids(input, getEnv, fetchImpl) {
  const orcids = validateOrcids(input.orcids);
  const names = new Map(orcids.map(orcid => [orcid, null]));
  const url = new URL("https://api.openalex.org/authors");
  url.searchParams.set("filter", `orcid:${orcids.join("|")}`);
  url.searchParams.set("select", "orcid,display_name");
  url.searchParams.set("per_page", "100");
  url.searchParams.set("sort", "works_count:desc");
  const headers = { Accept: "application/json" };
  const apiKey = getEnv("OPENALEX_API_KEY");
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  // Use one deadline for all pages so the browser can still receive a fallback response.
  const signal = AbortSignal.timeout(OPENALEX_LOOKUP_TIMEOUT_MS);
  for (let page = 1; page <= 3; page++) {
    if (signal.aborted) throw openAlexUnavailable();
    url.searchParams.set("page", String(page));
    const response = await fetchImpl(url, { headers, signal }).catch(() => null);
    if (!response?.ok) throw openAlexUnavailable();
    const result = await response.json().catch(() => null);
    if (signal.aborted || !Array.isArray(result?.results)) throw openAlexUnavailable();
    for (const author of result.results) {
      const orcid = normalizeOrcid(author?.orcid);
      const fullName = normalizedText(author?.display_name);
      if (names.has(orcid) && !names.get(orcid) && fullName && fullName.length <= 200) names.set(orcid, fullName);
    }
    if ([...names.values()].every(Boolean) || (result.meta?.count ?? 0) <= page * 100) break;
  }
  return { people: orcids.map(orcid => ({ orcid, full_name: names.get(orcid) })) };
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

async function inviteLeader(input, caller, service, fetchImpl) {
  const organizationId = normalizedText(input.organization_id);
  const fullName = normalizedText(input.full_name);
  const email = normalizedText(input.email).toLowerCase();
  const jobTitle = normalizedText(input.job_title);
  if (!organizationId || organizationId.length > 120 || !fullName || fullName.length > 200 ||
      !jobTitle || jobTitle.length > 200 || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(email)) {
    throw new ActionError(400, "invalid_invitation", "Укажите вуз, ФИО, корректный email и должность руководителя.");
  }

  const { data: university, error: universityError } = await caller.from("organizations")
    .select("name").eq("id", organizationId).eq("type", "university").maybeSingle();
  if (universityError || !university) {
    throw new ActionError(404, "university_not_found", "Найдите вуз в справочнике CORE и повторите отправку с его карточки.");
  }

  const { data: mail, error: settingsError } = await service.rpc("core_university_mail_settings");
  if (settingsError || !mail?.api_key || !mail?.from) {
    throw new ActionError(503, "mail_not_configured", "Отправка приглашений пока не настроена.");
  }

  // Auth issues a signup token for a new address and a magic link for an existing account.
  const { data: link, error: authError } = await service.auth.admin.generateLink({ type: "magiclink", email });
  const properties = link?.properties;
  if (authError || !UUID.test(link?.user?.id ?? "") || !VERIFICATION_TYPES.has(properties?.verification_type) ||
      !/^[A-Za-z0-9_-]{32,256}$/.test(properties?.hashed_token ?? "")) {
    throw new ActionError(502, "invitation_link_failed", "Не удалось выпустить одноразовую ссылку. Проверьте email и повторите отправку.");
  }

  const { data: memberId, error: accessError } = await caller.rpc("core_admin_university_invite", {
    p_organization_id: organizationId,
    p_user_id: link.user.id,
    p_full_name: fullName,
    p_email: email,
    p_job_title: jobTitle,
  });
  if (accessError || !UUID.test(memberId ?? "")) {
    throw new ActionError(409, "invitation_access_failed", "Не удалось подготовить доступ к кабинету. Обновите карточку вуза и повторите попытку.");
  }

  const url = new URL(CABINET_URL);
  url.hash = `invite/${memberId}/${properties.verification_type}/${properties.hashed_token}`;
  const intro = `Вас пригласили в личный кабинет вуза «${university.name}» на CORE.`;
  const response = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${mail.api_key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: mail.from,
      to: [email],
      subject: "Приглашение в личный кабинет вуза CORE",
      html: `<p>Здравствуйте, ${escapeHtml(fullName)}.</p><p>${escapeHtml(intro)}</p><p>Ваша должность — ${escapeHtml(jobTitle)}.</p><p><a href="${escapeHtml(url.href)}">Войти в кабинет</a></p>`,
      text: `Здравствуйте, ${fullName}.\n\n${intro}\nВаша должность — ${jobTitle}.\n\nВойти в кабинет — ${url.href}`,
    }),
    signal: AbortSignal.timeout(12000),
  }).catch(() => null);
  if (!response?.ok) {
    throw new ActionError(502, "invitation_email_failed", "Почтовый сервис не подтвердил отправку. Повторите попытку позже.");
  }
  const { error: sentError } = await caller.rpc("core_admin_university_invitation_sent", { p_member_id: memberId });
  if (sentError) {
    throw new ActionError(502, "invitation_status_failed", "Почтовый сервис принял письмо, но статус в карточке не сохранился.");
  }
  return { ok: true };
}

export function createUniversityAdminHandler({ createClient, getEnv, fetchImpl = fetch }) {
  const origins = (getEnv("ALLOWED_ORIGINS") || DEFAULT_ORIGINS).split(",").map(item => item.trim()).filter(Boolean);

  return async request => {
    const origin = request.headers.get("Origin");
    const headers = {
      "Access-Control-Allow-Origin": origins.includes(origin) ? origin : origins[0] || "https://coredata.uz",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Cache-Control": "no-store",
      "Vary": "Origin",
    };
    const json = (body, status = 200) => Response.json(body, { status, headers });

    if (request.method === "OPTIONS") return new Response(null, { headers });
    if (request.method !== "POST") return json({ error: "method_not_allowed", message: "Используйте запрос POST." }, 405);

    try {
      const jwt = /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") || "")?.[1];
      if (!jwt) throw new ActionError(401, "sign_in_required", "Войдите в админку CORE.");

      const projectUrl = getEnv("SUPABASE_URL");
      const publicKey = getEnv("SUPABASE_ANON_KEY") || getEnv("SUPABASE_PUBLISHABLE_KEY");
      const caller = createClient(projectUrl, publicKey, {
        auth: AUTH_OPTIONS,
        global: { headers: { Authorization: `Bearer ${jwt}` } },
      });
      const { data: auth, error: authError } = await caller.auth.getUser(jwt);
      if (authError || !auth?.user) throw new ActionError(401, "sign_in_required", "Войдите в админку CORE.");
      const { data: isAdmin, error: roleError } = await caller.rpc("is_admin");
      if (roleError || isAdmin !== true) throw new ActionError(403, "admin_required", "Действие доступно администраторам CORE.");

      const input = await request.json().catch(() => null);
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new ActionError(400, "invalid_json", "Не удалось прочитать данные запроса.");
      }
      if (input.action === "lookup_orcids") return json(await lookupOrcids(input, getEnv, fetchImpl));
      if (input.action === "invite") {
        const service = createClient(projectUrl, getEnv("SUPABASE_SERVICE_ROLE_KEY"), { auth: AUTH_OPTIONS });
        return json(await inviteLeader(input, caller, service, fetchImpl));
      }
      throw new ActionError(400, "unknown_action", "Неизвестное действие админки.");
    } catch (error) {
      if (error instanceof ActionError) return json({ error: error.code, message: error.message }, error.status);
      return json({ error: "university_admin_unavailable", message: "Сервис админки временно недоступен. Повторите попытку позже." }, 500);
    }
  };
}
