// Admin area (/admin/): sign in, list of forms, spreadsheet of each form's submissions, Excel (CSV) download,
// the form builder with the AI helper (builder.js), and owner-only pages: People (logins) and Payments (processing fee).
import { store } from "./store.js";
import { isAdmin, login, signInCookie, signOutCookie, hashPassword } from "./auth.js";
import { listForms, inputs } from "./forms.js";
import { runtime, DEFAULT_FEE, DEFAULT_CARD_FEE } from "./appforms.js";
import { formsLive } from "./golive.js";
import { builder } from "./builder.js";
import { esc, html, redirect, sameOrigin, money, NOINDEX } from "./util.js";

export function page(title, body, who = null) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>${esc(title)} | BFA Admin</title><link rel="icon" href="/assets/img/bfa-emblem-gold.png">
<link rel="stylesheet" href="/assets/site.css"><link rel="stylesheet" href="/assets/admin.css"></head>
<body class="t-admin"><header class="admin-bar"><a href="/"><img src="/assets/img/bfa-logo-gold.png" alt="BFA" width="96" height="58"></a>
<a class="admin-title" href="/admin/">Admin</a>${who ? `<nav class="admin-nav"><a href="/admin/">Forms</a>${who.owner ? `<a href="/admin/people/">People</a><a href="/admin/payments/">Payments</a>` : ""}<a href="/app/" target="_blank">BFA App</a></nav>
<form method="post" action="/admin/logout" class="admin-out"><span class="admin-who">${esc(who.name)}</span><button class="btn btn-light">Sign out</button></form>` : ""}
</header><main id="main" class="admin-main">${body}</main></body></html>`;
}
function loginPage(msg = "") {
  return page("Sign in", `<form class="admin-login" method="post" action="/admin/login">
<h1>Admin sign in</h1>${msg ? `<p class="admin-msg">${esc(msg)}</p>` : ""}
<label for="em">Email</label><input id="em" name="email" type="email" autocomplete="username" placeholder="Leave blank for the owner password">
<label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required>
<button class="btn btn-cta" type="submit">Sign in</button>
<p class="small">Need access? Ask Kate.</p></form>`);
}
function columns(form, rows) {
  const cols = inputs(form).map(f => ({ name: f.name, label: f.label, sensitive: !!f.sensitive, file: f.type === "file" }));
  const known = new Set(cols.map(c => c.name));
  for (const r of rows) for (const k of Object.keys(r.data)) if (!known.has(k)) { known.add(k); cols.push({ name: k, label: k }); }
  return cols; // questions removed from the form later still show, so no answers are lost
}
// SSN/Tax ID: only the last 4 digits on screen. The full number is only in the Excel download.
// Uploaded files are stored as "key|original name"; admins open them through /admin/files/<key>.
const fileParts = v => { const i = String(v || "").indexOf("|"); return i > 0 ? [v.slice(0, i), v.slice(i + 1)] : null; };
const fileUrl = key => "/admin/files/" + key.split("/").map(encodeURIComponent).join("/");
const mask = v => (v ? "•••-••-" + String(v).replace(/\D/g, "").slice(-4) : "");
export const when = iso => iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" }) : "";

// All forms an admin can see: the site's YAML forms and the forms built here (drafts included).
async function adminForms(env, req) {
  const site = (await listForms(env, req)).map(f => ({ ...f, kind: "site" }));
  const app = (await store(env).appForms()).map(r => ({ id: r.id, title: r.draft.title, url: `/app/${r.id}/`, kind: "app",
    live: !!r.live, changed: !!r.live && JSON.stringify(r.live) !== JSON.stringify(r.draft), section: r.draft.section || "", link: !!r.draft.link_url, updated_at: r.updated_at }));
  return { site, app };
}
async function adminForm(env, req, id) {
  const { site } = await adminForms(env, req);
  if (site.some(f => f.id === id)) {
    const r = await env.ASSETS.fetch(new URL(`/assets/forms/${id}.json`, req.url));
    return r.ok ? r.json() : null;
  }
  const row = await store(env).appForm(id);
  return row ? runtime(id, row.live || row.draft) : null;
}

function homePage(forms, counts, who, live) {
  const n = Object.fromEntries(counts.map(c => [c.form, c]));
  const stat = id => `${n[id]?.n || 0} submissions${n[id]?.paid ? ` · ${n[id].paid} paid` : ""}`;
  const card = f => `<div class="admin-card">
<strong>${esc(f.title)}</strong>
<span>${f.kind === "site" ? "Website form" : f.link ? "Menu link" : f.live ? (f.changed ? `<span class="pill wait">Published, with unpublished changes</span>` : `<span class="pill ok">Published</span>`) : `<span class="pill wait">Draft</span>`}${f.section ? ` ${esc(f.section)}` : ""}</span>
${f.link ? "" : `<span>${stat(f.id)}</span>`}
<span class="admin-card-links">${f.link ? "" : `<a href="/admin/forms/${esc(f.id)}/">Submissions</a>`}${f.kind === "app" ? `<a href="/admin/build/${esc(f.id)}/">Edit</a>` : ""}${f.kind === "site" || f.live ? `<a href="${esc(f.url)}" target="_blank">Open</a>` : ""}</span></div>`;
  return page("Admin", `<h1>Forms</h1>
${live ? `<p class="admin-ok">Online forms are <strong>on</strong>: the public can use published forms.</p>`
  : `<p class="admin-note">Online forms are <strong>off</strong> for the public right now. Published forms are only visible to signed-in admins, with a Preview banner, so you can test them.${who.owner ? ` Turn them on under <a href="/admin/payments/">Payments</a>.` : " Kate turns them on when everything is ready."}</p>`}
<div class="admin-actions"><a class="btn btn-cta" href="/admin/build/new">+ New form</a><a class="btn btn-light" href="/app/" target="_blank">See the BFA App page</a></div>
<h2 class="admin-h2">BFA App forms</h2>
<div class="admin-cards">${forms.app.map(card).join("") || "<p>No forms yet. Click New form to make one with the AI helper.</p>"}</div>
${forms.site.length ? `<h2 class="admin-h2">Website forms</h2><div class="admin-cards">${forms.site.map(card).join("")}</div>` : ""}`, who);
}
function tablePage(form, rows, who) {
  const cols = columns(form, rows);
  const pay = !!form.payment;
  const extra = pay ? ["Payment", "Amount"] : [];
  const head = [`<th data-k="0">Submitted</th>`, ...extra.map((l, i) => `<th data-k="${i + 1}">${l}</th>`),
    ...cols.map((c, i) => `<th data-k="${i + 1 + extra.length}">${esc(c.label)}</th>`), "<th></th>"].join("");
  const body = rows.map(r => `<tr><td data-v="${esc(r.created_at)}">${esc(when(r.created_at))}</td>` +
    (pay ? `<td><span class="pill ${r.status === "paid" ? "ok" : "wait"}">${esc(r.status)}</span></td><td data-v="${String(r.amount_cents || 0).padStart(9, "0")}">${money(r.amount_cents)}</td>` : "") +
    cols.map(c => { const fp = c.file && fileParts(r.data[c.name]);
      return fp ? `<td><a href="${esc(fileUrl(fp[0]))}" target="_blank">${esc(fp[1])}</a></td>` : `<td>${esc(c.sensitive ? mask(r.data[c.name]) : r.data[c.name])}</td>`; }).join("") +
    `<td>${who.owner ? `<form method="post" action="/admin/forms/${esc(form.id)}/delete" onsubmit="return confirm('Delete this submission? This cannot be undone.')">` +
    `<input type="hidden" name="id" value="${r.id}"><button class="admin-del">Delete</button></form>` : ""}</td></tr>`).join("");
  const paidCount = rows.filter(r => r.status === "paid").length;
  return page(form.title, `<p class="crumbs"><a href="/admin/">Forms</a> /</p><h1>${esc(form.title)}</h1>
<p class="admin-sub"><strong>${rows.length}</strong> submission${rows.length === 1 ? "" : "s"}${pay ? ` · <strong>${paidCount}</strong> paid` : ""} · newest first · tap a column title to sort</p>
<div class="admin-actions"><input id="q" type="search" placeholder="Search names, emails, anything…" aria-label="Search">
<a class="btn btn-cta" href="/admin/forms/${esc(form.id)}.csv">Download for Excel</a>
<a class="btn btn-light" href="${esc(form.url)}" target="_blank">Open the form</a></div>
<div class="sheet-wrap"><table class="sheet" id="sheet"><thead><tr>${head}</tr></thead><tbody>${body ||
  `<tr><td colspan="${cols.length + extra.length + 2}">No submissions yet.</td></tr>`}</tbody></table></div>
<script>
const t=document.getElementById('sheet'),tb=t.tBodies[0];
document.getElementById('q').addEventListener('input',e=>{const q=e.target.value.toLowerCase();for(const r of tb.rows)r.hidden=q&&!r.textContent.toLowerCase().includes(q)});
t.tHead.addEventListener('click',e=>{const th=e.target.closest('th[data-k]');if(!th)return;const k=+th.dataset.k,dir=th.dataset.dir==='asc'?'desc':'asc';
for(const h of t.tHead.rows[0].cells)delete h.dataset.dir;th.dataset.dir=dir;
const v=r=>{const c=r.cells[k];return c?(c.dataset.v||c.textContent.trim().toLowerCase()):''};
[...tb.rows].sort((a,b)=>v(a).localeCompare(v(b),undefined,{numeric:true})*(dir==='asc'?1:-1)).forEach(r=>tb.appendChild(r))});
</script>`, who);
}
function csv(form, rows, origin) {
  const cols = columns(form, rows);
  const pay = !!form.payment;
  const cell = v => { v = String(v ?? ""); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const out = [["Submitted", ...(pay ? ["Payment", "Amount", "Paid at"] : []), ...cols.map(c => c.label)].map(cell).join(",")];
  for (const r of rows)
    out.push([when(r.created_at), ...(pay ? [r.status, money(r.amount_cents), when(r.paid_at)] : []), ...cols.map(c => { const fp = c.file && fileParts(r.data[c.name]); return fp ? origin + fileUrl(fp[0]) : r.data[c.name]; })].map(cell).join(","));
  return "﻿" + out.join("\r\n") + "\r\n"; // BOM so Excel reads accents correctly
}

// ---------------------------------------------------------------- owner pages
function newPassword() {
  const words = "barrel futurity arena saddle spur rodeo derby gold champion pony mustang sorrel paint dun palomino canter gallop lope trail roping".split(" ");
  const r = crypto.getRandomValues(new Uint32Array(4));
  return `${words[r[0] % words.length]}-${words[r[1] % words.length]}-${words[r[2] % words.length]}-${1000 + (r[3] % 9000)}`;
}
const ROLES = { forms: "Forms admin (forms, AI helper, submissions)", owner: "Owner (everything)" };
function peoplePage(users, who, notice = "") {
  return page("People", `<h1>People</h1>${notice}
<p class="admin-sub">Who can sign in to this admin area. Forms admins can build and publish BFA App forms and see submissions. They can't change website pages, people or payments.</p>
<div class="sheet-wrap"><table class="sheet"><thead><tr><th>Name</th><th>Email</th><th>Access</th><th></th></tr></thead><tbody>
<tr><td>Kate (owner password)</td><td>(no email)</td><td>Owner</td><td></td></tr>
${users.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(ROLES[u.role] || u.role)}</td><td>
<form method="post" action="/admin/people/reset" class="inline"><input type="hidden" name="email" value="${esc(u.email)}"><button class="admin-del">New password</button></form>
<form method="post" action="/admin/people/remove" class="inline" onsubmit="return confirm('Remove ${esc(u.name)}? They will be signed out.')"><input type="hidden" name="email" value="${esc(u.email)}"><button class="admin-del">Remove</button></form></td></tr>`).join("")}
</tbody></table></div>
<form class="admin-panel" method="post" action="/admin/people/add"><h2 class="admin-h2">Add a person</h2>
<label>Name <input name="name" required></label><label>Email <input name="email" type="email" required></label>
<label>Access <select name="role">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select></label>
<button class="btn btn-cta">Add and make a password</button></form>`, who);
}
function paymentsPage(env, settings, report, who, notice = "", live = false) {
  const fee = settings?.fee || DEFAULT_FEE;
  const card = settings?.card || DEFAULT_CARD_FEE;
  return page("Payments", `<h1>Payments</h1>${notice}
<form class="admin-panel golive" method="post" action="/admin/payments/golive"><h2 class="admin-h2">Online forms are ${live ? `<span class="pill ok">ON</span>` : `<span class="pill wait">OFF</span>`}</h2>
${live ? `<p>The public can see and submit the published BFA App forms and the website forms.</p><input type="hidden" name="on" value="0"><button class="btn btn-light" onclick="return confirm('Take all online forms off for the public?')">Turn online forms off</button>`
  : `<p>Only signed-in admins (you and Tyler) can see the forms, with a "Preview" banner, so you can test them. Everyone else sees "Online forms are coming soon".</p>
${env.STRIPE_SECRET_KEY ? `<input type="hidden" name="on" value="1"><button class="btn btn-cta" onclick="return confirm('Open all published online forms to the public?')">Turn online forms on</button>` : `<p class="admin-msg">Connect Stripe first (add STRIPE_SECRET_KEY in Cloudflare). Forms can't go on until then.</p>`}`}
</form>
<ul class="admin-status">
<li>Stripe: ${env.STRIPE_SECRET_KEY ? `<span class="pill ok">Connected</span>` : `<span class="pill wait">Not connected yet</span> Forms still save; the office collects payment.`}</li>
<li>Stripe webhook: ${env.STRIPE_WEBHOOK_SECRET ? `<span class="pill ok">On</span>` : `<span class="pill wait">Off</span> (optional)`}</li>
<li>AI form helper: ${env.ANTHROPIC_API_KEY ? `<span class="pill ok">On</span>` : `<span class="pill wait">Needs the Anthropic API key</span>`}</li></ul>
<form class="admin-panel" method="post" action="/admin/payments/fee"><h2 class="admin-h2">Processing fee</h2>
<p>Added to every form that charges money, as its own line at checkout. It goes through BFA's Stripe with the rest of the payment.</p>
<label>Name at checkout <input name="label" value="${esc(fee.label)}" required></label>
<label>Flat amount ($) <input name="fixed" type="number" step="0.01" min="0" value="${(fee.fixed_cents / 100).toFixed(2)}"></label>
<label>Plus percent (%) <input name="percent" type="number" step="0.01" min="0" max="20" value="${fee.percent}"></label>
<h3 class="admin-h2">Convenience fee (credit card costs)</h3>
<p>A percent of the entry fees added as a separate line, kept by BFA to cover card fees (5% like JotForm). Set 0 for none.</p>
<label>Name at checkout <input name="card_label" value="${esc(card.label)}"></label>
<label>Percent (%) <input name="card_percent" type="number" step="0.01" min="0" max="10" value="${card.percent}"></label>
<button class="btn btn-cta">Save fees</button></form>
<h2 class="admin-h2">Processing fees collected</h2>
<p class="admin-sub">Paid form submissions by month (all forms) and the processing fees in them. Use this to pay out the processing fees.</p>
<div class="sheet-wrap"><table class="sheet"><thead><tr><th>Month</th><th>Paid submissions</th><th>Processing fees</th><th>Total collected</th></tr></thead><tbody>
${report.map(r => `<tr><td>${esc(r.month || "")}</td><td>${r.uses}</td><td>${money(r.fees)}</td><td>${money(r.total)}</td></tr>`).join("") || `<tr><td colspan="4">No paid submissions yet.</td></tr>`}
</tbody></table></div>`, who);
}
async function ownerPages(req, env, path, who) {
  const s = store(env);
  if (path === "/admin/people/") return html(peoplePage(await s.users(), who));
  if (path === "/admin/payments/") return html(paymentsPage(env, await s.getSetting("payments"), await s.feeReport(), who, "", await formsLive(env)));
  if (req.method !== "POST") return null;
  const fd = await req.formData();
  if (path === "/admin/people/add" || path === "/admin/people/reset") {
    const email = String(fd.get("email") || "").trim().toLowerCase();
    const existing = await s.user(email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return html(peoplePage(await s.users(), who, `<p class="admin-msg">That email doesn't look right.</p>`), 400);
    const name = path.endsWith("/add") ? String(fd.get("name") || "").trim().slice(0, 80) : existing?.name;
    const role = path.endsWith("/add") ? (ROLES[fd.get("role")] ? String(fd.get("role")) : "forms") : existing?.role;
    if (!name || !role) return redirect("/admin/people/");
    const pw = newPassword();
    await s.saveUser(email, name, role, await hashPassword(pw));
    return html(peoplePage(await s.users(), who, `<div class="admin-ok"><p><strong>${esc(name)}</strong> can now sign in at <strong>bfaworld.com/admin/</strong> with:</p>
<p>Email: <strong>${esc(email)}</strong><br>Password: <strong class="pw">${esc(pw)}</strong></p>
<p class="small">Copy this password now and send it to them. It isn't shown again (you can always make a new one).</p></div>`));
  }
  if (path === "/admin/people/remove") { await s.removeUser(String(fd.get("email") || "")); return redirect("/admin/people/"); }
  if (path === "/admin/payments/golive") {
    const on = fd.get("on") === "1" && !!env.STRIPE_SECRET_KEY;
    await s.setSetting("forms_live", on);
    return html(paymentsPage(env, await s.getSetting("payments"), await s.feeReport(), who, `<p class="admin-ok">Online forms are now ${on ? "ON for everyone" : "OFF (admins only)"}.</p>`, on));
  }
  if (path === "/admin/payments/fee") {
    const fixed = Math.max(0, Math.min(1000, Number(fd.get("fixed")) || 0)), percent = Math.max(0, Math.min(20, Number(fd.get("percent")) || 0));
    const fee = { label: String(fd.get("label") || "Processing fee").slice(0, 80), fixed_cents: Math.round(fixed * 100), percent };
    const card = { label: String(fd.get("card_label") || "Convenience fee").slice(0, 80), percent: Math.max(0, Math.min(10, Number(fd.get("card_percent")) || 0)) };
    const next = { ...(await s.getSetting("payments") || {}), fee, card };
    await s.setSetting("payments", next);
    return html(paymentsPage(env, next, await s.feeReport(), who, `<p class="admin-ok">Fees saved.</p>`, await formsLive(env)));
  }
  return null;
}

export async function admin(req, env, path) {
  if (path === "/admin") return redirect("/admin/");
  if (path === "/admin/login" && req.method === "POST") {
    if (!sameOrigin(req)) return html(loginPage(), 403);
    const ip = req.headers.get("CF-Connecting-IP") || "unknown";
    const s = store(env);
    if (await s.loginBlocked(ip)) return html(loginPage("Too many tries. Please wait 15 minutes and try again."), 429);
    const fd = await req.formData();
    const u = await login(env, fd.get("email"), String(fd.get("password") || ""));
    if (!u) { await s.loginFailed(ip); return html(loginPage("That email or password didn't work."), 401); }
    return redirect("/admin/", { "Set-Cookie": await signInCookie(env, u.owner ? null : u) });
  }
  const who = await isAdmin(req, env);
  if (!who) return html(loginPage(), path === "/admin/" ? 200 : 401);
  if (req.method === "POST" && !sameOrigin(req)) return html("Forbidden", 403);
  if (path === "/admin/logout" && req.method === "POST") return redirect("/admin/", { "Set-Cookie": signOutCookie });
  if (path.startsWith("/admin/files/") && env.UPLOADS) {
    const key = path.slice("/admin/files/".length).split("/").map(decodeURIComponent).join("/");
    const obj = key && await env.UPLOADS.get(key);
    if (!obj) return html(page("Not found", "<h1>File not found</h1>", who), 404);
    const name = obj.customMetadata?.name || key.split("/").pop();
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType || "application/octet-stream",
      "Content-Disposition": `inline; filename="${name.replace(/["\\\r\n]/g, "_")}"`, "X-Content-Type-Options": "nosniff", ...NOINDEX } });
  }
  if (path === "/admin/") return html(homePage(await adminForms(env, req), await store(env).counts(), who, await formsLive(env)));
  if (path.startsWith("/admin/build/")) {
    const r = await builder(req, env, path, who);
    if (r) return r;
  }
  if (path.startsWith("/admin/people/") || path.startsWith("/admin/payments/")) {
    if (!who.owner) return html(page("Not allowed", "<h1>Only Kate can open this page</h1>", who), 403);
    const r = await ownerPages(req, env, path, who);
    if (r) return r;
  }

  const m = path.match(/^\/admin\/forms\/([a-z0-9-]+)(\/|\.csv|\/delete)$/);
  const form = m && await adminForm(env, req, m[1]);
  if (!form) return html(page("Not found", "<h1>Not found</h1>", who), 404);
  if (m[2] === "/delete" && req.method === "POST") {
    if (!who.owner) return html(page("Not allowed", "<h1>Only Kate can delete submissions</h1>", who), 403);
    const id = Number((await req.formData()).get("id"));
    if (id) await store(env).remove(id);
    return redirect(`/admin/forms/${form.id}/`);
  }
  const rows = await store(env).list(form.id);
  if (m[2] === ".csv")
    return new Response(csv(form, rows, new URL(req.url).origin), { headers: { "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${form.id}-${new Date().toISOString().slice(0, 10)}.csv"`, ...NOINDEX } });
  return html(tablePage(form, rows, who));
}
