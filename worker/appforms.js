// Forms built in the admin area ("the BFA App"): stored in the database, shown at /app/ and /app/<id>/.
// They replace BFA's JotForm app. A form here is plain JSON (see FORM_SPEC below), written by the AI helper or by hand.
import { store } from "./store.js";
import { esc, html, money } from "./util.js";

// Processing fee added to every paid form, unless the owner changes it on /admin/payments/ (Kate, 2026-12-15: flat $7).
export const DEFAULT_FEE = { label: "Processing fee", percent: 0, fixed_cents: 700 };

// Convenience fee for card costs (Kate, 2026-12-15: 5% like JotForm), kept by BFA; changeable on /admin/payments/.
export const DEFAULT_CARD_FEE = { label: "Convenience fee (5%)", percent: 5 };

export const FIELD_TYPES = ["text", "email", "tel", "date", "number", "quantity", "textarea", "select", "radio", "checkboxes", "checkbox", "file", "heading", "note"];
const INPUT_TYPES = FIELD_TYPES.filter(t => !["heading", "note"].includes(t));

// The form format, shown to the AI helper and in the "edit by hand" box.
export const FORM_SPEC = `A form is a JSON object:
{
  "title": "Page title, e.g. 2027 Stall Reservations",                  (required)
  "section": "Menu group on the /app/ page, e.g. Entries, Membership, Stalls & RV, Changes, Incentives, Information",
  "lead": "One short line under the title (optional)",
  "intro": "Text shown above the questions (optional). Markdown: **bold**, *italic*, [link text](https://...), - bullet lists, blank line = new paragraph",
  "link_url": "Only for a menu button that just opens another website (no questions). Leave out otherwise.",
  "closes_on": "YYYY-MM-DD: last day the form takes submissions (optional)",
  "submit_label": "Button text, e.g. Submit or Continue to payment (optional)",
  "thanks_title": "Heading after submitting (optional)",
  "thanks_text": "Message after submitting, Markdown (optional)",
  "payment": { "items": [ { "label": "Entry fee", "amount": 350 } ] },   (optional: amounts always charged, in dollars)
  "fields": [ question objects, in order ]
}
Question object: { "type": ..., "name": "snake_case_key", "label": "Question text", "required": true/false,
  "width": "half" (two side by side) or leave out, "help": "small hint under the question (optional)" }
Types:
  text, email, tel, date, textarea, number: plain answers.
  select (dropdown), radio (pick one), checkboxes (pick any): need "options": ["A", "B"] or, to charge for a choice,
      "options": [ { "label": "Open 4D", "price": 50 }, { "label": "Youth", "price": 25 } ]  (price in dollars)
  checkbox: one tick box (e.g. "I agree"). Add "price": 25 to charge when ticked.
  file: an upload box (photo or PDF, up to 10 MB), e.g. horse papers, Coggins, a signed contract.
  quantity: a number box that charges "price" (dollars) for each one, e.g. stalls. Optional "max": 20.
  heading: section title, only "label".  note: text block, only "text" (Markdown).
Show a question only after a certain answer: add "show_if": { "field": "other_question_name", "equals": ["Answer A", "Answer B"] }
  (works on any question, heading or note; the other question must be a select, radio, checkboxes or checkbox (use "Yes")).
  Hidden questions aren't required and aren't charged.
Rules: every question except heading/note needs a unique "name" (lowercase letters, numbers, underscores).
Never change the "name" of a question on a form that already has submissions. Prices are dollars (numbers), not text.`;

export const slug = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 60);
const keyName = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 50);
const str = (v, n = 300) => (v == null ? "" : String(v)).slice(0, n);
const dollars = v => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100000 ? Math.round(n * 100) / 100 : null; };

// Cleans a form definition and lists problems. Returns { def, errors }.
export function validate(raw) {
  const errors = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { def: null, errors: ["The form must be a JSON object."] };
  const def = {};
  def.title = str(raw.title, 150).trim();
  if (!def.title) errors.push("The form needs a title.");
  for (const k of ["section", "lead", "submit_label", "thanks_title"]) if (raw[k]) def[k] = str(raw[k], 200).trim();
  for (const k of ["intro", "thanks_text"]) if (raw[k]) def[k] = str(raw[k], 20000);
  if (raw.link_url) {
    if (!/^https:\/\/[^\s"<>]+$/.test(String(raw.link_url))) errors.push("link_url must be a full https:// address.");
    else def.link_url = String(raw.link_url);
  }
  if (raw.closes_on) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(raw.closes_on))) errors.push("closes_on must look like 2027-01-15.");
    else def.closes_on = String(raw.closes_on);
  }
  if (raw.payment?.items?.length) {
    def.payment = { items: [] };
    for (const i of raw.payment.items) {
      const a = dollars(i?.amount);
      if (!i?.label || a === null) { errors.push("Each payment item needs a label and an amount in dollars."); continue; }
      def.payment.items.push({ label: str(i.label, 150), amount: a });
    }
  }
  def.fields = [];
  const names = new Set();
  const list = Array.isArray(raw.fields) ? raw.fields.slice(0, 300) : [];
  if (!list.length && !def.link_url) errors.push("The form has no questions or text yet.");
  for (const [n, f] of list.entries()) {
    const where = `Question ${n + 1}${f?.label ? ` ("${str(f.label, 40)}")` : ""}`;
    if (!f || typeof f !== "object") { errors.push(`${where} is not an object.`); continue; }
    const type = FIELD_TYPES.includes(f.type) ? f.type : (f.type ? null : "text");
    if (!type) { errors.push(`${where}: unknown type "${f.type}". Use one of ${FIELD_TYPES.join(", ")}.`); continue; }
    const o = { type };
    if (f.show_if && typeof f.show_if === "object") {
      const eq = (Array.isArray(f.show_if.equals) ? f.show_if.equals : [f.show_if.equals]).map(v => str(v, 200)).filter(Boolean);
      if (!f.show_if.field || !eq.length) errors.push(`${where}: show_if needs "field" and "equals".`);
      else o.show_if = { field: keyName(f.show_if.field), equals: eq };
    }
    if (type === "note") { o.text = str(f.text ?? f.label, 20000); def.fields.push(o); continue; }
    o.label = str(f.label, 300).trim();
    if (!o.label) errors.push(`${where} needs a label.`);
    if (type === "heading") { def.fields.push(o); continue; }
    o.name = keyName(f.name || f.label);
    if (!o.name) errors.push(`${where} needs a name.`);
    else if (names.has(o.name)) errors.push(`${where}: the name "${o.name}" is used twice.`);
    names.add(o.name);
    if (f.required) o.required = true;
    if (f.width === "half") o.width = "half";
    if (f.help) o.help = str(f.help, 500);
    if (["select", "radio", "checkboxes"].includes(type)) {
      o.options = [];
      for (const op of Array.isArray(f.options) ? f.options.slice(0, 200) : []) {
        if (op && typeof op === "object") {
          const label = str(op.label, 200).trim(), p = op.price == null || op.price === "" ? null : dollars(op.price);
          if (!label) continue;
          if (op.price != null && op.price !== "" && p === null) errors.push(`${where}: the price for "${label}" must be a number of dollars.`);
          o.options.push(p ? { label, price: p } : label);
        } else if (str(op).trim()) o.options.push(str(op, 200).trim());
      }
      if (!o.options.length) errors.push(`${where} needs some options.`);
    }
    if (type === "checkbox" || type === "quantity") {
      if (f.price != null && f.price !== "") {
        const p = dollars(f.price);
        if (p === null) errors.push(`${where}: price must be a number of dollars.`); else o.price = p;
      } else if (type === "quantity") errors.push(`${where}: a quantity question needs a price for each one.`);
    }
    if (type === "quantity") o.max = Math.min(Math.max(1, Math.floor(Number(f.max) || 50)), 999);
    def.fields.push(o);
  }
  def.fields.forEach((f, i) => {
    if (!f.show_if) return;
    const t = def.fields.slice(0, i).find(x => x.name === f.show_if.field);
    if (!t) errors.push(`"${f.label || f.type}": show_if points to "${f.show_if.field}", which isn't a question above it.`);
    else if (!["select", "radio", "checkboxes", "checkbox"].includes(t.type)) errors.push(`"${f.label || f.type}": show_if must point to a choice question.`);
  });
  return { def, errors };
}

const optLabel = o => (typeof o === "string" ? o : o.label);
const cents = d => Math.round(Number(d || 0) * 100);
// Turns a saved definition into the same shape the YAML forms use (amounts in cents), for forms.js and stripe.js.
export function runtime(id, def) {
  const fields = def.fields.map(f => {
    const r = { ...f };
    if (f.options) {
      r.options = f.options.map(optLabel);
      const oc = {}; for (const o of f.options) if (typeof o === "object" && o.price) oc[o.label] = cents(o.price);
      if (Object.keys(oc).length) r.option_cents = oc;
    }
    if (f.price) r.price_cents = cents(f.price);
    return r;
  });
  const priced = (def.payment?.items?.length) || fields.some(f => f.price_cents || f.option_cents);
  const url = `/app/${id}/`;
  return {
    id, source: "app", title: def.title, url, thanks_url: url + "thanks/", closes_on: def.closes_on || null, fields,
    payment: priced ? { currency: "usd", items: (def.payment?.items || []).map(i => ({ label: i.label, cents: cents(i.amount) })),
      fee: { ...DEFAULT_FEE } } : null,
  };
}
export const isClosed = def => !!def.closes_on && new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }) > def.closes_on;

// ---------------------------------------------------------------- tiny, safe Markdown (bold, italic, links, lists, paragraphs)
function inline(s) {
  return esc(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*|mailto:[^\s)]+|tel:[^\s)]+)\)/g, (m, t, u) =>
      `<a href="${u}"${u.startsWith("http") ? ' target="_blank" rel="noopener"' : ""}>${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
}
export function md(text) {
  return String(text || "").replace(/\r/g, "").split(/\n{2,}/).map(block => {
    const lines = block.split("\n").filter(l => l.trim());
    if (!lines.length) return "";
    if (lines.every(l => /^\s*[-*]\s+/.test(l))) return `<ul>${lines.map(l => `<li>${inline(l.replace(/^\s*[-*]\s+/, ""))}</li>`).join("")}</ul>`;
    if (lines.every(l => /^\s*\d+[.)]\s+/.test(l))) return `<ol>${lines.map(l => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ""))}</li>`).join("")}</ol>`;
    return `<p>${lines.map(inline).join("<br>")}</p>`;
  }).join("\n");
}

// ---------------------------------------------------------------- page rendering
// Every page uses the site's own header and footer: the build writes an empty shell page at /app/_shell/.
async function shell(env, req) {
  const r = await env.ASSETS.fetch(new URL("/app/_shell/", req.url));
  return r.ok ? r.text() : `<!DOCTYPE html><html><head><title>__TITLE__</title><link rel="stylesheet" href="/assets/site.css"></head><body><main>__MAIN__</main></body></html>`;
}
export async function sitePage(env, req, { title, lead = "", description = "", main, crumbs = [], status = 200, noindex = false }) {
  const head = `<header class="page-head"><div class="wrap">${crumbs.length ? `<nav class="crumbs" aria-label="Breadcrumb">${crumbs.map(c => `<a href="${esc(c.url)}">${esc(c.label)}</a> / `).join("")}</nav>` : ""}
<p class="eyebrow">World Champions Start Here</p><h1>${esc(title)}</h1>${lead ? `<p class="lead">${esc(lead)}</p>` : ""}</div></header>`;
  let out = (await shell(env, req)).split("__TITLE__").join(esc(title)).split("__DESCRIPTION__").join(esc(description || lead || title)).split("__URL__").join(esc(new URL(req.url).pathname));
  out = out.replace("<!--APP_MAIN-->", () => head + main);
  if (noindex) out = out.replace("<head>", '<head><meta name="robots" content="noindex, nofollow">');
  return new Response(out, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

const req = f => (f.required ? ' <span class="req" aria-hidden="true">*</span>' : "");
const priceTag = d => (d ? ` <span class="opt-price">(${money(cents(d))})</span>` : "");
const showAttr = f => (f.show_if ? ` data-show-field="${esc(f.show_if.field)}" data-show-equals="${esc(JSON.stringify(f.show_if.equals))}"` : "");
function fieldHtml(f) {
  if (f.type === "heading") return `<h2 class="form-section"${showAttr(f)}>${esc(f.label)}</h2>`;
  if (f.type === "note") return `<div class="form-note"${showAttr(f)}>${md(f.text)}</div>`;
  const id = "f-" + f.name, r = f.required ? " required" : "";
  let inner;
  if (f.type === "radio" || f.type === "checkboxes") {
    inner = `<fieldset><legend>${esc(f.label)}${req(f)}</legend>${f.options.map(o => `<label class="choice"><input type="${f.type === "radio" ? "radio" : "checkbox"}" name="${esc(f.name)}" value="${esc(optLabel(o))}"${f.type === "radio" ? r : ""}> ${esc(optLabel(o))}${priceTag(o.price)}</label>`).join("")}</fieldset>`;
  } else if (f.type === "checkbox") {
    inner = `<label class="choice"><input type="checkbox" name="${esc(f.name)}" value="Yes"${r}> ${esc(f.label)}${priceTag(f.price)}${req(f)}</label>`;
  } else {
    const label = `<label for="${id}">${esc(f.label)}${f.type === "quantity" ? priceTag(f.price).replace(")", " each)") : ""}${req(f)}</label>`;
    if (f.type === "textarea") inner = `${label}<textarea id="${id}" name="${esc(f.name)}" rows="4"${r}></textarea>`;
    else if (f.type === "select") inner = `${label}<select id="${id}" name="${esc(f.name)}"${r}><option value="">Choose…</option>${f.options.map(o => `<option value="${esc(optLabel(o))}">${esc(optLabel(o))}${o.price ? ` (${money(cents(o.price))})` : ""}</option>`).join("")}</select>`;
    else if (f.type === "file") inner = `${label}<input id="${id}" name="${esc(f.name)}" type="file" accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.webp,.doc,.docx,application/pdf,image/*"${r}><p class="help">Photo or PDF, up to 10 MB.</p>`;
    else if (f.type === "quantity") inner = `${label}<input id="${id}" name="${esc(f.name)}" type="number" inputmode="numeric" min="0" max="${f.max || 50}" step="1" value="0"${r}>`;
    else inner = `${label}<input id="${id}" name="${esc(f.name)}" type="${esc(f.type)}"${r}>`;
  }
  return `<div class="field${f.width === "half" ? " half" : ""}"${showAttr(f)}>${inner}${f.help ? `<p class="help">${esc(f.help)}</p>` : ""}</div>`;
}

// The form itself (also used for the admin preview, where `preview` turns off submitting).
export function formHtml(id, def, { preview = false } = {}) {
  const rt = runtime(id, def);
  const closed = isClosed(def);
  let out = def.intro ? `<div class="app-intro">${md(def.intro)}</div>` : "";
  if (def.link_url) return out + `<p><a class="btn btn-cta" href="${esc(def.link_url)}" target="_blank" rel="noopener">Open ${esc(def.title)}</a></p>`;
  const hasInputs = rt.fields.some(f => INPUT_TYPES.includes(f.type));
  if (!hasInputs) return out + def.fields.map(fieldHtml).join("");
  if (closed && !preview) return out + `<div class="notice"><strong>This form closed on ${esc(new Date(def.closes_on + "T12:00:00").toLocaleDateString("en-US", { dateStyle: "long" }))}.</strong> Questions? Call the BFA office at (918) 774-3522.</div>`;
  const P = rt.payment && { items: rt.payment.items, fee: "__FEE__", fields: rt.fields.filter(f => f.price_cents || f.option_cents).map(f => ({ name: f.name, type: f.type, label: f.label, c: f.price_cents || 0, oc: f.option_cents || null })) };
  out += `<p class="form-error" id="form-error" hidden></p>
<form class="bfa-form" id="form" method="post" enctype="multipart/form-data" action="${preview ? "#" : `/api/forms/${esc(id)}`}"${preview ? ' onsubmit="return false"' : ""}>
<div class="hp" aria-hidden="true"><label>Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label></div>
${def.fields.map(fieldHtml).join("\n")}
${P ? `<div class="pay-summary" id="pay-summary" aria-live="polite"><h2 class="form-section">Payment</h2>
<table><tbody id="pay-lines"></tbody><tfoot><tr><th>Total</th><td id="pay-total"></td></tr></tfoot></table>
<p class="small">You'll pay securely by card with Stripe on the next screen.</p></div>` : ""}
<p class="small"><span class="req">*</span> Required</p>
<button class="btn btn-cta" type="submit">${esc(def.submit_label || (P ? "Continue to payment" : "Submit"))}</button>
</form>
<script type="application/json" id="pay-data">${P ? JSON.stringify(P).replace(/</g, "\\u003c") : "null"}</script>
<script src="/assets/app-forms.js" defer></script>`;
  return out;
}
// Fills in the processing fee the Worker will actually charge.
export const withFee = (htmlStr, fee) => htmlStr.replace('"__FEE__"', JSON.stringify(fee));

// ---------------------------------------------------------------- public pages /app/...
export async function liveForms(env) {
  return (await store(env).appForms()).filter(f => f.live);
}
export async function loadAppForm(env, id) {
  const f = await store(env).appForm(id);
  return f && f.live && !f.archived ? runtime(id, f.live) : null;
}

export async function publicApp(req, env, path, feeFor) {
  if (path === "/app") return Response.redirect(new URL("/app/", req.url), 301);
  if (path === "/app/") {
    const forms = await liveForms(env);
    const groups = new Map();
    for (const f of forms) {
      const s = f.live.section || "Forms";
      if (!groups.has(s)) groups.set(s, []);
      groups.get(s).push(f);
    }
    const main = `<div class="wrap content-wrap app-menu">${forms.length ? [...groups].map(([s, list]) => `<section><h2>${esc(s)}</h2><div class="app-buttons">${list.map(f =>
      `<a class="app-button" href="${esc(f.live.link_url || `/app/${f.id}/`)}"${f.live.link_url ? ' target="_blank" rel="noopener"' : ""}><strong>${esc(f.live.title)}</strong>${f.live.lead ? `<span>${esc(f.live.lead)}</span>` : ""}${isClosed(f.live) ? `<span class="pill wait">Closed</span>` : ""}</a>`).join("")}</div></section>`).join("")
      : "<p>Online forms will be posted here.</p>"}
<p class="small">Prefer paper? See <a href="/forms/">printable forms</a>.</p></div>`;
    return sitePage(env, req, { title: "BFA App", lead: "Online entries, memberships and sign-ups", main, crumbs: [{ label: "Home", url: "/" }] });
  }
  const m = path.match(/^\/app\/([a-z0-9-]+)\/(thanks\/)?$/);
  if (!m) {
    const m2 = path.match(/^\/app\/([a-z0-9-]+)$/);
    if (m2) return Response.redirect(new URL(path + "/", req.url), 301);
    return null;
  }
  const row = await store(env).appForm(m[1]);
  if (!row || !row.live || row.archived) return null;
  const def = row.live;
  const crumbs = [{ label: "Home", url: "/" }, { label: "BFA App", url: "/app/" }];
  if (m[2]) {
    const paid = new URL(req.url).searchParams.get("paid") === "1";
    return sitePage(env, req, { title: def.thanks_title || "Thank you", crumbs, noindex: true,
      main: `<div class="wrap content-wrap"><article class="prose">${md(def.thanks_text || "Your form was received. Thank you!")}${paid ? "<p><strong>Your payment was received.</strong></p>" : ""}<p><a class="btn" href="/app/">Back to the BFA App</a></p></article></div>` });
  }
  const main = `<div class="wrap content-wrap"><article class="prose">${withFee(formHtml(row.id, def), await feeFor(runtime(row.id, def)))}</article></div>`;
  return sitePage(env, req, { title: def.title, lead: def.lead, main, crumbs });
}
