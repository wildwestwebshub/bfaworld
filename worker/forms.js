// Online forms: POST /api/forms/<id> saves a submission; if the form takes payment, sends the person to Stripe.
// Two kinds of forms share this code:
//  - site forms built from data/forms/<id>.yaml into /assets/forms/<id>.json (e.g. membership)
//  - forms built in the admin area and stored in the database, shown at /app/<id>/ (appforms.js)
import { store } from "./store.js";
import { redirect } from "./util.js";
import { priceLines, createCheckout, getCheckout, verifyWebhook } from "./stripe.js";
import { loadAppForm, isClosed, DEFAULT_CARD_FEE } from "./appforms.js";

export async function loadForm(env, req, id) {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  const r = await env.ASSETS.fetch(new URL(`/assets/forms/${id}.json`, req.url));
  if (r.ok && (r.headers.get("Content-Type") || "").includes("json")) return { ...(await r.json()), source: "site" };
  return loadAppForm(env, id);
}
export async function listForms(env, req) {
  const r = await env.ASSETS.fetch(new URL("/assets/forms/index.json", req.url));
  return r.ok && (r.headers.get("Content-Type") || "").includes("json") ? r.json() : [];
}
const MAX_FILE = 10 * 1024 * 1024;
const FILE_EXT = /\.(pdf|jpe?g|png|heic|heif|webp|gif|doc|docx)$/i;
// Content type comes from the file extension, never from the browser, so an upload can't be served as a web page.
const TYPES = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  heic: "image/heic", heif: "image/heif", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
export const inputs = form => form.fields.filter(f => f.name && !["heading", "note"].includes(f.type));

// The processing fee actually charged: the owner's setting on /admin/payments/ wins; otherwise the form's own.
export async function currentFee(env, form) {
  const s = await store(env).getSetting("payments");
  const fee = s?.fee || form.payment?.fee || { label: "Processing fee", percent: 0, fixed_cents: 0 };
  const card = s?.card || DEFAULT_CARD_FEE;
  return card.percent ? { ...fee, card } : fee;
}

export async function submit(req, env, id) {
  const form = await loadForm(env, req, id);
  if (!form) return new Response("Form not found", { status: 404 });
  if (form.closes_on && isClosed(form)) return redirect(form.url);
  const fd = await req.formData();
  if (fd.get("website")) return redirect(form.thanks_url); // spam trap: hidden field people never fill in
  const data = {}, multi = {}, missing = [];
  const shown = f => { // questions hidden by "show_if" don't count
    if (!f.show_if) return true;
    const v = f.show_if.field in multi ? multi[f.show_if.field] : [data[f.show_if.field]];
    return v.some(x => f.show_if.equals.includes(x));
  };
  const files = [], tooBig = [];
  for (const f of inputs(form)) {
    if (!shown(f)) { data[f.name] = ""; continue; }
    if (f.type === "file") {
      const file = fd.get(f.name);
      const ok = file && typeof file === "object" && file.size > 0;
      if (ok && (file.size > MAX_FILE || !FILE_EXT.test(file.name || ""))) tooBig.push(f.label);
      else if (ok) files.push({ f, file });
      if (f.required && !ok) missing.push(f.label);
      data[f.name] = "";
      continue;
    }
    let v;
    if (f.type === "checkboxes") {
      const picked = fd.getAll(f.name).map(s => String(s).trim()).filter(s => (f.options || []).includes(s));
      multi[f.name] = picked;
      v = picked.join(", ");
    } else v = String(fd.get(f.name) ?? "").trim();
    if (f.type === "quantity") { const n = Math.floor(Number(v)); v = Number.isFinite(n) && n > 0 ? String(Math.min(n, f.max || 50)) : ""; }
    if ((f.type === "select" || f.type === "radio") && v && f.options && !f.options.includes(v)) v = "";
    v = v.slice(0, f.type === "textarea" ? 5000 : 500);
    if (f.required && !v) missing.push(f.label);
    data[f.name] = v;
  }
  if (missing.length) return redirect(form.url + "?missing=" + encodeURIComponent(missing.join(", ")) + "#form");
  if (tooBig.length) return redirect(form.url + "?badfile=" + encodeURIComponent(tooBig.join(", ")) + "#form");
  // Uploaded files go to the R2 bucket; the answer keeps the file's key and original name ("key|name").
  if (files.length) {
    if (!env.UPLOADS) return new Response("File uploads aren't set up yet", { status: 503 });
    const folder = `${form.id}/${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`;
    for (const { f, file } of files) {
      const clean = String(file.name).replace(/[^\w.-]+/g, "_").slice(-80);
      const key = `${folder}/${f.name}-${clean}`;
      await env.UPLOADS.put(key, file.stream(), { httpMetadata: { contentType: TYPES[clean.split(".").pop().toLowerCase()] || "application/octet-stream" }, customMetadata: { form: form.id, field: f.name, name: String(file.name).slice(0, 200) } });
      data[f.name] = `${key}|${String(file.name).slice(0, 200)}`;
    }
  }

  const s = store(env);
  if (!form.payment) {
    await s.add(form.id, data);
    return redirect(form.thanks_url);
  }
  const price = priceLines(form, data, multi, await currentFee(env, form));
  if (price.subtotal <= 0) { // nothing chosen that costs money
    await s.add(form.id, data, { status: "no charge", amount_cents: 0 });
    return redirect(form.thanks_url);
  }
  const subId = await s.add(form.id, data, { status: "awaiting payment", amount_cents: price.total, fee_cents: price.fee });
  if (!env.STRIPE_SECRET_KEY) return redirect(form.thanks_url); // Stripe not connected yet: keep the form, office collects payment
  const emailField = inputs(form).find(f => f.type === "email");
  const session = await createCheckout(env, { form, id: subId, data, price, origin: new URL(req.url).origin, email: emailField && data[emailField.name] });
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
