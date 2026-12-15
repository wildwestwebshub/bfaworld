// Admin sign-in.
// - Owner (Kate): password hashes in the ADMIN_PASSWORD_HASH variable (wrangler.jsonc), one per line/space. Sees everything.
// - Other admins (e.g. the BFA office): email + password, added by the owner on /admin/people/. Role "forms" sees only
//   the forms area (build forms with the AI helper, publish them, see and download submissions). No admin can edit website pages.
// Signing in sets a signed cookie for 14 days. Changing or removing a user's password signs them out everywhere.
import { store } from "./store.js";
import { enc, unb64, b64, sameBytes, hmac } from "./util.js";

const COOKIE = "bfa_admin";
const DAYS = 14;
const ITER = 100000;

async function derive(pw, salt, it) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: it }, key, 256));
}
export async function checkPassword(pw, stored) {
  for (const line of String(stored || "").split(/\s+/).filter(Boolean)) {
    const [alg, it, salt, hash] = line.split("$");
    if (alg !== "pbkdf2") continue;
    if (sameBytes(await derive(pw, unb64(salt), Number(it)), unb64(hash))) return true;
  }
  return false;
}
export async function hashPassword(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(await derive(pw, salt, ITER))}`;
}

function cookieValue(req) {
  for (const c of (req.headers.get("Cookie") || "").split(/;\s*/)) if (c.startsWith(COOKIE + "=")) return c.slice(COOKIE.length + 1);
  return null;
}
const sign = async (env, payload) => hmac(unb64(await store(env).signingKey()), "admin:" + payload);

// Returns the signed-in admin { email, name, role, owner } or null.
export async function isAdmin(req, env) {
  const c = cookieValue(req);
  if (!c) return null;
  const parts = decodeURIComponent(c).split(".");
  const sig = parts.pop(), payload = parts.join(".");
  const [exp, role = "owner", who = "", gen = "0"] = payload.split("|");
  if (!exp || !sig || Number(exp) < Date.now()) return null;
  try { if (!sameBytes(await sign(env, payload), unb64(sig))) return null; } catch { return null; }
  if (role === "owner" && !who) return { email: "", name: "Kate", role: "owner", owner: true };
  const u = await store(env).user(who);
  if (!u || String(u.gen) !== gen) return null; // user removed or password changed
  return { email: u.email, name: u.name, role: u.role, owner: u.role === "owner" };
}
export async function signInCookie(env, user = null) {
  const exp = Date.now() + DAYS * 864e5;
  const payload = user ? `${exp}|${user.role}|${user.email}|${user.gen}` : String(exp);
  const v = `${payload}.${b64(await sign(env, payload))}`;
  return `${COOKIE}=${encodeURIComponent(v)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DAYS * 86400}`;
}
export const signOutCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

// Email + password (added users) or password alone (owner).
export async function login(env, email, pw) {
  email = String(email || "").trim().toLowerCase();
  if (!email) return (await checkPassword(pw, env.ADMIN_PASSWORD_HASH)) ? { owner: true } : null;
  const u = await store(env).user(email);
  if (u && (await checkPassword(pw, u.pw_hash))) return u;
  return null;
}
