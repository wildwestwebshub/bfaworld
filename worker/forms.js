// Online forms: POST /api/forms/<id> saves a submission; if the form takes payment, sends the person to Stripe.
// Form definitions are built from data/forms/<id>.yaml into /assets/forms/<id>.json.
import { store } from "./store.js";
import { redirect } from "./util.js";
import { priceLines, createCheckout, getCheckout, verifyWebhook } from "./stripe.js";

export async function loadForm(env, req, id) {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  const r = await env.ASSETS.fetch(new URL(`/assets/forms/${id}.json`, req.url));
  return r.ok ? r.json() : null;
}
export async function listForms(env, req) {
  const r = await env.ASSETS.fetch(new URL("/assets/forms/index.json", req.url));
  return r.ok ? r.json() : [];
}
export const inputs = form => form.fields.filter(f => f.name && !["heading", "note"].includes(f.type));

export async function submit(req, env, id) {
  const form = await loadForm(env, req, id);
  if (!form) return new Response("Form not found", { status: 404 });
  const fd = await req.formData();
  if (fd.get("website")) return redirect(form.thanks_url); // spam trap: hidden field people never fill in
  const data = {}, missing = [];
  for (const f of inputs(form)) {
    let v = f.type === "checkboxes" ? fd.getAll(f.name).map(s => String(s).trim()).filter(Boolean).join(", ")
                                   : String(fd.get(f.name) ?? "").trim();
    v = v.slice(0, f.type === "textarea" ? 5000 : 500);
    if (f.required && !v) missing.push(f.label);
    data[f.name] = v;
  }
  if (missing.length) return redirect(form.url + "?missing=" + encodeURIComponent(missing.join(", ")) + "#form");

  const s = store(env);
  if (!form.payment) {
    await s.add(form.id, data);
    return redirect(form.thanks_url);
  }
  const price = priceLines(form.payment, data);
  const subId = await s.add(form.id, data, { status: "awaiting payment", amount_cents: price.total });
  if (!env.STRIPE_SECRET_KEY) return redirect(form.thanks_url); // Stripe not connected yet: keep the application, office collects payment
  const email = inputs(form).find(f => f.type === "email") && data[inputs(form).find(f => f.type === "email").name];
  const session = await createCheckout(env, { form, id: subId, data, price, origin: new URL(req.url).origin, email });
  await s.setStripeSession(subId, session.id);
  return redirect(session.url);
}

// Stripe sends the buyer back here after paying.
export async function paid(req, env, id) {
  const form = await loadForm(env, req, id);
  const sid = new URL(req.url).searchParams.get("session_id");
  if (!form || !sid || !env.STRIPE_SECRET_KEY) return redirect(form ? form.thanks_url : "/");
  const session = await getCheckout(env, sid);
  if (session.payment_status === "paid" && session.metadata?.form === form.id)
    await store(env).markPaid(Number(session.metadata.submission), session.id);
  return redirect(form.thanks_url + (session.payment_status === "paid" ? "?paid=1" : ""));
}

// POST /api/stripe/webhook (optional; set up in Stripe with event checkout.session.completed).
export async function webhook(req, env) {
  if (!env.STRIPE_WEBHOOK_SECRET) return new Response("Webhook not configured", { status: 404 });
  const body = await req.text();
  if (!(await verifyWebhook(env, req, body))) return new Response("Bad signature", { status: 400 });
  const ev = JSON.parse(body);
  const o = ev.data?.object;
  if (["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(ev.type) &&
      o?.payment_status === "paid" && o.metadata?.submission)
    await store(env).markPaid(Number(o.metadata.submission), o.id);
  return new Response("ok");
}
