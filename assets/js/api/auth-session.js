import { getSupabaseClient } from "./supabase-client.js";

/* The signed-in session the cabinet was rendered for. Only a UI boundary check:
   database policies still authorize every operation. */
const accountUser = () => typeof window !== "undefined" ? window.CORE_ACCOUNT?.load?.().user?.id || null : null;
function sessionIdentity(token) {
  try {
    const encoded = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const value = JSON.parse(atob(encoded + "=".repeat((4 - encoded.length % 4) % 4))).session_id;
    return typeof value === "string" && value ? value : null;
  } catch { return null; }
}
// session_id survives normal token refresh; a new login gets a new one.
const sameSession = (left, right) => left?.userId === right?.userId && Boolean(left && right) &&
  (left.sessionId && right.sessionId ? left.sessionId === right.sessionId : left.token === right.token);

export async function getAccountSession() {
  const client = await getSupabaseClient();
  const { data, error } = await client.auth.getSession();
  const session = data?.session;
  if (error || !session?.user?.id || !session.access_token || accountUser() !== session.user.id) return null;
  return { userId: session.user.id, token: session.access_token, sessionId: sessionIdentity(session.access_token) };
}

export async function accountSessionIsCurrent(session) {
  if (!session) return false;
  return sameSession(await getAccountSession(), session);
}
