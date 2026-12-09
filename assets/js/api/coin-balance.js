import { getSupabaseClient } from "./supabase-client.js";

// A revision belongs to the existing server ledger, not to the displayed number.
// In particular, earning a bonus must be able to increase the displayed balance.
const snapshots = new Map(), listeners = new Set();
const accountUser = () => typeof window !== "undefined" ? window.CORE_ACCOUNT?.load?.().user?.id || null : null;
const revisionOf = value => /^(0|[1-9]\d*)$/.test(String(value)) ? BigInt(value) : null;
function sessionIdentity(token) {
  try {
    const encoded = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const value = JSON.parse(atob(encoded + "=".repeat((4 - encoded.length % 4) % 4))).session_id;
    return typeof value === "string" && value ? value : null;
  } catch { return null; }
}
// session_id survives normal token refresh. This is only a UI boundary check;
// the pinned JWT and database policies still authorize every operation.
const sameSession = (left, right) => left?.userId === right?.userId && Boolean(left && right) &&
  (left.sessionId && right.sessionId ? left.sessionId === right.sessionId : left.token === right.token);
let channel;
if (typeof window !== "undefined" && typeof BroadcastChannel === "function") {
  try {
    channel = new BroadcastChannel("core-coin-balance-v1");
    channel.addEventListener("message", event => { publishCoinBalance(event.data, { broadcast: false }).catch(() => {}); });
  } catch { /* Cross-tab updates are optional; server checks remain authoritative. */ }
}

export async function getCoinSession() {
  const client = await getSupabaseClient();
  const { data, error } = await client.auth.getSession();
  const session = data?.session;
  if (error || !session?.user?.id || !session.access_token || accountUser() !== session.user.id) return null;
  return { userId: session.user.id, token: session.access_token, sessionId: sessionIdentity(session.access_token) };
}

export async function coinSessionIsCurrent(session) {
  if (!session) return false;
  const current = await getCoinSession();
  return sameSession(current, session);
}

export function readCoinBalance(userId = accountUser()) {
  return userId && accountUser() === userId ? snapshots.get(userId) || null : null;
}

export function subscribeCoinBalance(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function publishCoinBalance({ userId, balance, revision } = {}, { session, broadcast = true } = {}) {
  const nextRevision = revisionOf(revision);
  if (!userId || !Number.isSafeInteger(balance) || balance < 0 || nextRevision === null) return null;
  const current = await getCoinSession();
  if (!current || current.userId !== userId || session && !sameSession(session, current)) return null;
  const previous = snapshots.get(userId);
  if (previous && nextRevision <= BigInt(previous.revision)) return previous;
  const snapshot = { userId, balance, revision: nextRevision.toString() };
  snapshots.set(userId, snapshot);
  for (const listener of listeners) {
    try { listener(snapshot); } catch { /* A widget cannot interrupt payment or delivery. */ }
  }
  if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent("core:coins", { detail: snapshot }));
  if (broadcast) {
    try { channel?.postMessage(snapshot); } catch { /* No credentials or UI state are shared. */ }
  }
  return snapshot;
}
