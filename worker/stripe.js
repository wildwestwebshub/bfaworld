// Stripe Checkout. Needs the STRIPE_SECRET_KEY secret (Cloudflare dashboard > Workers > bfaworld > Settings > Variables and Secrets).
// Optional: STRIPE_WEBHOOK_SECRET (marks payments as paid even if the buyer closes the page before returning),
// STRIPE_CONNECTED_ACCOUNT (charge on a connected account and keep the processing fee as the platform's application fee).
import { enc, hmac, hex, sameBytes } from "./util.js";

// Works out the price on the server from the form's payment settings (never trusts the browser).
export function priceLines(pay, data) {
  const lines = [];
  let sub = 0;
  for (const i of pay.items) {
    const n = i.per_filled ? i.per_filled.filter(k => String(data[k] || "").trim()).length : 1;
    if (n > 0) { lines.push({ label: i.label, cents: i.cents, qty: n }); sub += i.cents * n; }
  }
  const fee = Math.round(sub * (pay.fee?.percent || 0) / 100) + (pay.fee?.fixed_cents || 0);
  if (fee > 0) lines.push({ label: pay.fee.label, cents: fee, qty: 1, isFee: true });
  return { lines, total: sub + fee, fee };
}

async function api(env, path, params, method = "POST") {
  const headers = { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` };
  if (env.STRIPE_CONNECTED_ACCOUNT) headers["Stripe-Account"] = env.STRIPE_CONNECTED_ACCOUNT;
  const init = { method, headers };
  if (params) { headers["Content-Type"] = "application/x-www-form-urlencoded"; init.body = new URLSearchParams(params); }
  const r = await fetch("https://api.stripe.com/v1/" + path, init);
  const j = await r.json();
  if (!r.ok) throw new Error("Stripe: " + (j.error?.message || r.status));
  return j;
}

export async function createCheckout(env, { form, id, data, price, origin, email }) {
  const p = {
    mode: "payment",
    success_url: `${origin}/api/forms/${form.id}/paid?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}${form.url}?payment=cancelled#form`,
    client_reference_id: `${form.id}:${id}`,
    "metadata[form]": form.id, "metadata[submission]": String(id),
    "payment_intent_data[metadata][form]": form.id, "payment_intent_data[metadata][submission]": String(id),
    "payment_intent_data[description]": `${form.title} #${id}`,
  };
  if (email) p.customer_email = email;
  price.lines.forEach((l, i) => {
    p[`line_items[${i}][quantity]`] = String(l.qty);
    p[`line_items[${i}][price_data][currency]`] = form.payment.currency || "usd";
    p[`line_items[${i}][price_data][unit_amount]`] = String(l.cents);
    p[`line_items[${i}][price_data][product_data][name]`] = l.label;
  });
  if (env.STRIPE_CONNECTED_ACCOUNT && price.fee > 0) p["payment_intent_data[application_fee_amount]"] = String(price.fee);
  return api(env, "checkout/sessions", p);
}

export const getCheckout = (env, sessionId) => api(env, "checkout/sessions/" + encodeURIComponent(sessionId), null, "GET");

// Checks the Stripe-Signature header on webhook calls.
export async function verifyWebhook(env, req, body) {
  const sig = req.headers.get("Stripe-Signature") || "";
  const parts = Object.fromEntries(sig.split(",").map(s => s.split("=")).filter(p => p.length === 2 && p[0] !== "v1"));
  const v1s = sig.split(",").filter(s => s.startsWith("v1=")).map(s => s.slice(3));
  if (!parts.t || !v1s.length || Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;
  const expected = hex(await hmac(enc.encode(env.STRIPE_WEBHOOK_SECRET), `${parts.t}.${body}`));
  return v1s.some(v => sameBytes(enc.encode(v), enc.encode(expected)));
}
