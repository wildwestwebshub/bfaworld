// Admin sign-in. Passwords are kept only as salted PBKDF2 hashes in the ADMIN_PASSWORD_HASH variable
// (wrangler.jsonc), one per admin, separated by spaces. Signing in sets a signed cookie for 14 days.
import { store } from "./store.js";
import { enc, unb64, b64, sameBytes, hmac } from "./util.js";

const COOKIE = "bfa_admin";
const DAYS = 14;

export async function checkPassword(pw, stored) {
  for (const line of String(stored || "").split(/\s+/).filter(Boolean)) {
    const [alg, it, salt, hash] = line.split("$");
    if (alg !== "pbkdf2") continue;
    const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = new Uint8Array(await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: unb64(salt), iterations: Number(it) }, key, 256));
    if (sameBytes(bits, unb64(hash))) return true;
  }
  return false;
}
function cookieValue(req) {
  for (const c of (req.headers.get("Cookie") || "").split(/;\s*/)) if (c.startsWith(COOKIE + "=")) return c.slice(COOKIE.length + 1);
  return null;
}
const sign = async (env, exp) => hmac(unb64(await store(env).signingKey()), "admin:" + exp);

export async function isAdmin(req, env) {
  const c = cookieValue(req);
  if (!c) return false;
  const [exp, sig] = c.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  try { return sameBytes(await sign(env, exp), unb64(decodeURIComponent(sig))); } catch { return false; }
}
export async function signInCookie(env) {
  const exp = Date.now() + DAYS * 864e5;
  return `${COOKIE}=${exp}.${encodeURIComponent(b64(await sign(env, exp)))}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DAYS * 86400}`;
}
export const signOutCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
