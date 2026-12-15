export const enc = new TextEncoder();
export function b64(bytes) { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); }
export function unb64(s) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
export function hex(bytes) { return [...bytes].map(b => b.toString(16).padStart(2, "0")).join(""); }
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
export function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
export async function hmac(keyBytes, msg) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}
export const NOINDEX = { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" };
export function redirect(to, extra = {}) { return new Response(null, { status: 303, headers: { Location: to, ...extra } }); }
export function html(body, status = 200, extra = {}) {
  return new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...NOINDEX, ...extra } });
}
// POSTs from the browser must come from this site.
export function sameOrigin(req) {
  const o = req.headers.get("Origin");
  return !o || o === new URL(req.url).origin;
}
export const money = c => "$" + (Number(c || 0) / 100).toFixed(2);
