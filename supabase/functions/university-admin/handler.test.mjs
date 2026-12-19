import assert from "node:assert/strict";
import { test } from "node:test";
import { createUniversityAdminHandler } from "./handler.mjs";

const memberId = "a1111111-1111-4111-8111-111111111111";
const userId = "b2222222-2222-4222-8222-222222222222";
const orcid = "0000-0002-1825-0097";
const secondOrcid = "0000-0001-5109-3700";
const token = "ab".repeat(28);
const invitation = {
  action: "invite", organization_id: "UNI-UZ-0138", full_name: "Имя <приглашённого>",
  email: "Leader@EXAMPLE.test", job_title: "Ректор",
};

function fixture({ admin = true, status = 200, verificationType = "signup", result, upstream, university = { name: "СамГУ" } } = {}) {
  const calls = [];
  const universityQuery = {
    select() { return this; },
    eq() { return this; },
    async maybeSingle() { return { data: university }; },
  };
  const handler = createUniversityAdminHandler({
    getEnv: name => ({ SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" })[name],
    createClient: (_url, key, options) => {
      calls.push(["client", key, options.global?.headers.Authorization]);
      if (key === "service") return {
        rpc: async () => ({ data: { api_key: "mail-secret", from: "CORE <mail@example.test>" } }),
        auth: { admin: { generateLink: async args => {
          calls.push(["generateLink", args]);
          return { data: { user: { id: userId }, properties: { hashed_token: token, verification_type: verificationType } } };
        } } },
      };
      return {
        from: () => universityQuery,
        auth: { getUser: async jwt => {
          calls.push(["getUser", jwt]);
          return { data: { user: { id: "caller" } } };
        } },
        rpc: async (name, args) => {
          calls.push([name, args]);
          return { data: name === "is_admin" ? admin : memberId };
        },
      };
    },
    fetchImpl: async (url, options) => {
      calls.push(["fetch", String(url), options]);
      if (upstream) return upstream(url, options);
      return Response.json(result || { id: "message-id" }, { status });
    },
  });
  const request = body => handler(new Request("https://example.test/university-admin", {
    method: "POST",
    headers: { Authorization: "Bearer user-jwt", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  return { calls, request };
}

test("checks the caller's admin role before accessing privileged Auth or mail", async () => {
  const { calls, request } = fixture({ admin: false });
  const response = await request(invitation);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "admin_required");
  assert.deepEqual(calls, [["client", "anon", "Bearer user-jwt"], ["getUser", "user-jwt"], ["is_admin", undefined]]);
});

test("sends both new-account and existing-account links to the intended cabinet membership", async () => {
  for (const verificationType of ["signup", "magiclink"]) {
    const { calls, request } = fixture({ verificationType });
    const response = await request(invitation);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.deepEqual(calls.find(([name]) => name === "generateLink")[1], { type: "magiclink", email: "leader@example.test" });
    assert.deepEqual(calls.find(([name]) => name === "core_admin_university_invite")[1], {
      p_organization_id: invitation.organization_id, p_user_id: userId, p_full_name: invitation.full_name,
      p_email: "leader@example.test", p_job_title: invitation.job_title,
    });
    const [, url, options] = calls.find(([name]) => name === "fetch");
    const mail = JSON.parse(options.body);
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(options.headers.Authorization, "Bearer mail-secret");
    assert.deepEqual(mail.to, ["leader@example.test"]);
    assert.ok(mail.html.includes("Имя &lt;приглашённого&gt;"));
    assert.ok(mail.text.includes("«СамГУ»"));
    assert.ok(mail.html.includes(`https://coredata.uz/cabinet/#invite/${memberId}/${verificationType}/${token}`));
    assert.deepEqual(calls.at(-1), ["core_admin_university_invitation_sent", { p_member_id: memberId }]);
  }
});

test("requires a job title and only marks the invitation sent after provider acceptance", async () => {
  const invalid = fixture();
  assert.equal((await invalid.request({ ...invitation, job_title: "   " })).status, 400);
  assert.ok(invalid.calls.every(([name]) => name !== "generateLink"));
  const rejected = fixture({ status: 422 });
  const response = await rejected.request(invitation);
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "invitation_email_failed");
  assert.ok(rejected.calls.every(([name]) => name !== "core_admin_university_invitation_sent"));
});

test("an unknown university cannot create an Auth account or trigger a send", async () => {
  const { calls, request } = fixture({ university: null });
  const response = await request(invitation);
  assert.equal(response.status, 404);
  assert.ok(calls.every(([name]) => !["generateLink", "fetch", "core_admin_university_invite"].includes(name)));
});

test("validates and deduplicates ORCIDs, retaining entries with no OpenAlex name", async () => {
  const { calls, request } = fixture({
    result: { results: [{ orcid: `https://orcid.org/${orcid}`, observed_orcids: [secondOrcid], display_name: "Исследователь" }] },
  });
  const response = await request({ action: "lookup_orcids", orcids: [orcid, secondOrcid, orcid] });
  assert.deepEqual(await response.json(), {
    people: [{ orcid, full_name: "Исследователь" }, { orcid: secondOrcid, full_name: null }],
  });
  const [, url] = calls.find(([name]) => name === "fetch");
  assert.equal(new URL(url).searchParams.get("filter"), `orcid:${orcid}|${secondOrcid}`);
  assert.equal(new URL(url).searchParams.get("select"), "orcid,display_name");
  const invalid = fixture();
  assert.equal((await invalid.request({ action: "lookup_orcids", orcids: ["0000-0002-1825-0098"] })).status, 400);
  assert.ok(invalid.calls.every(([name]) => name !== "fetch"));
});

test("reports provider failure separately from an author with an unknown name", async () => {
  const { request } = fixture({ status: 429 });
  const response = await request({ action: "lookup_orcids", orcids: [orcid] });
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "openalex_unavailable");
});

test("uses one deadline for all lookup pages and reports an aborted lookup as unavailable", async () => {
  const { calls, request } = fixture({
    upstream(url) {
      if (url.searchParams.get("page") === "1") {
        return Response.json({ results: [{ orcid, display_name: "Исследователь" }], meta: { count: 101 } });
      }
      throw new DOMException("Lookup expired", "AbortError");
    },
  });
  const response = await request({ action: "lookup_orcids", orcids: [orcid, secondOrcid] });
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "openalex_unavailable");
  const pages = calls.filter(([name]) => name === "fetch");
  assert.equal(pages.length, 2);
  assert.equal(pages[0][2].signal, pages[1][2].signal);
});
