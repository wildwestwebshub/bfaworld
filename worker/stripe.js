// Stripe Checkout. Needs the STRIPE_SECRET_KEY secret (Cloudflare dashboard > Workers > bfaworld > Settings > Variables and Secrets).
// Optional: STRIPE_WEBHOOK_SECRET (marks payments as paid even if the buyer closes the page before returning),
// STRIPE_CONNECTED_ACCOUNT (charge on a connected account and keep the processing fee as the platform's application fee).
import { enc, hmac, hex, sameBytes } from "./util.js";

// Works out the price on the server from the form's payment settings (never trusts the browser).
// form.payment.items: fixed amounts (optionally once per filled-in field, e.g. family members);
// fields with price_cents (tick box, or quantity x price) or option_cents (priced choices).
export function priceLines(form, data, multi = {}, fee = form.payment?.fee) {
  const lines = [];
  let sub = 0;
  const add = (label, cents, qty = 1) => { if (cents > 0 && qty > 0) { lines.push({ label, cents, qty }); sub += cents * qty; } };
  for (const i of form.payment?.items || []) {
    const n = i.per_filled ? i.per_filled.filter(k => String(data[k] || "").trim()).length : 1;
    add(i.label, i.cents, n);
  }
  for (const f of form.fields) {
    const v = data[f.name];
    if (!f.name || !v) continue;
    if (f.type === "checkbox" && f.price_cents) add(f.label, f.price_cents);
    if (f.type === "quantity" && f.price_cents) add(f.label, f.price_cents, Number(v) || 0);
    if (f.option_cents) {
      const picked = f.type === "checkboxes" ? (multi[f.name] || []) : [v];
      for (const p of picked) if (f.option_cents[p]) add(`${f.label}: ${p}`, f.option_cents[p]);
    }
  }
  const feeCents = sub > 0 ? Math.round(sub * (fee?.percent || 0) / 100) + (fee?.fixed_cents || 0) : 0;
  if (feeCents > 0) lines.push({ label: fee.label || "Processing fee", cents: feeCents, qty: 1, isFee: true });
  // Optional card/convenience fee (percent of the entry fees), kept by BFA; separate from the processing fee.
  const cardCents = sub > 0 && fee?.card?.percent ? Math.round(sub * fee.card.percent / 100) : 0;
  if (cardCents > 0) lines.push({ label: fee.card.label || "Convenience fee", cents: cardCents, qty: 1 });
  return { lines, subtotal: sub, total: sub + feeCents + cardCents, fee: feeCents };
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
    "payment_intent_data[description]": `${form.title} #${id}`.slice(0, 900),
    "metadata[processing_fee_cents]": String(price.fee),
  };
  if (email) p.customer_email = email;
  price.lines.forEach((l, i) => {
    p[`line_items[${i}][quantity]`] = String(l.qty);
    p[`line_items[${i}][price_data][currency]`] = form.payment.currency || "usd";
    p[`line_items[${i}][price_data][unit_amount]`] = String(l.cents);
    p[`line_items[${i}][price_data][product_data][name]`] = l.label.slice(0, 250);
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
