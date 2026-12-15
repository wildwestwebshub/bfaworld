// Admin area (/admin/): sign in, list of forms, spreadsheet of each form's submissions, Excel (CSV) download.
import { store } from "./store.js";
import { checkPassword, isAdmin, signInCookie, signOutCookie } from "./auth.js";
import { loadForm, listForms, inputs } from "./forms.js";
import { esc, html, redirect, sameOrigin, money, NOINDEX } from "./util.js";

export function page(title, body, signedIn = false) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>${esc(title)} | BFA Admin</title><link rel="icon" href="/assets/img/bfa-emblem-gold.png">
<link rel="stylesheet" href="/assets/site.css"><link rel="stylesheet" href="/assets/admin.css"></head>
<body class="t-admin"><header class="admin-bar"><a href="/"><img src="/assets/img/bfa-logo-gold.png" alt="BFA" width="96" height="58"></a>
<a class="admin-title" href="/admin/">Admin</a>${signedIn ? `<form method="post" action="/admin/logout" class="admin-out"><button class="btn btn-light">Sign out</button></form>` : ""}
</header><main id="main" class="admin-main">${body}</main></body></html>`;
}
function loginPage(msg = "") {
  return page("Sign in", `<form class="admin-login" method="post" action="/admin/login">
<h1>Admin sign in</h1>${msg ? `<p class="admin-msg">${esc(msg)}</p>` : ""}
<label for="pw">Admin password</label><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
<button class="btn btn-cta" type="submit">Sign in</button>
<p class="small">Need access? Ask Kate for the admin password.</p></form>`);
}
function columns(form, rows) {
  const cols = inputs(form).map(f => ({ name: f.name, label: f.label, sensitive: !!f.sensitive }));
  const known = new Set(cols.map(c => c.name));
  for (const r of rows) for (const k of Object.keys(r.data)) if (!known.has(k)) { known.add(k); cols.push({ name: k, label: k }); }
  return cols; // questions removed from the form later still show, so no answers are lost
}
// SSN/Tax ID: only the last 4 digits on screen. The full number is only in the Excel download.
const mask = v => (v ? "•••-••-" + String(v).replace(/\D/g, "").slice(-4) : "");
const when = iso => iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" }) : "";

function homePage(forms, counts) {
  const n = Object.fromEntries(counts.map(c => [c.form, c]));
  return page("Admin", `<h1>BFA Admin</h1><div class="admin-cards">${forms.map(f => `<a class="admin-card" href="/admin/forms/${esc(f.id)}/">
<strong>${esc(f.title)}</strong><span>${n[f.id]?.n || 0} submissions${n[f.id]?.paid ? ` · ${n[f.id].paid} paid` : ""}</span></a>`).join("") ||
    "<p>No forms yet.</p>"}</div>`, true);
}
function tablePage(form, rows) {
  const cols = columns(form, rows);
  const pay = !!form.payment;
  const extra = pay ? ["Payment", "Amount"] : [];
  const head = [`<th data-k="0">Submitted</th>`, ...extra.map((l, i) => `<th data-k="${i + 1}">${l}</th>`),
    ...cols.map((c, i) => `<th data-k="${i + 1 + extra.length}">${esc(c.label)}</th>`), "<th></th>"].join("");
  const body = rows.map(r => `<tr><td data-v="${esc(r.created_at)}">${esc(when(r.created_at))}</td>` +
    (pay ? `<td><span class="pill ${r.status === "paid" ? "ok" : "wait"}">${esc(r.status)}</span></td><td data-v="${String(r.amount_cents || 0).padStart(9, "0")}">${money(r.amount_cents)}</td>` : "") +
    cols.map(c => `<td>${esc(c.sensitive ? mask(r.data[c.name]) : r.data[c.name])}</td>`).join("") +
    `<td><form method="post" action="/admin/forms/${esc(form.id)}/delete" onsubmit="return confirm('Delete this submission? This cannot be undone.')">` +
    `<input type="hidden" name="id" value="${r.id}"><button class="admin-del">Delete</button></form></td></tr>`).join("");
  const paidCount = rows.filter(r => r.status === "paid").length;
  return page(form.title, `<p class="crumbs"><a href="/admin/">Admin</a> /</p><h1>${esc(form.title)}</h1>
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
</script>`, true);
}
function csv(form, rows) {
  const cols = columns(form, rows);
  const pay = !!form.payment;
  const cell = v => { v = String(v ?? ""); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const out = [["Submitted", ...(pay ? ["Payment", "Amount", "Paid at"] : []), ...cols.map(c => c.label)].map(cell).join(",")];
  for (const r of rows)
    out.push([when(r.created_at), ...(pay ? [r.status, money(r.amount_cents), when(r.paid_at)] : []), ...cols.map(c => r.data[c.name])].map(cell).join(","));
  return "﻿" + out.join("\r\n") + "\r\n"; // BOM so Excel reads accents correctly
}

export async function admin(req, env, path) {
  if (path === "/admin") return redirect("/admin/");
  if (path === "/admin/login" && req.method === "POST") {
    if (!sameOrigin(req)) return html(loginPage(), 403);
    const ip = req.headers.get("CF-Connecting-IP") || "unknown";
    const s = store(env);
    if (await s.loginBlocked(ip)) return html(loginPage("Too many tries. Please wait 15 minutes and try again."), 429);
    const pw = String((await req.formData()).get("password") || "");
    if (!(await checkPassword(pw, env.ADMIN_PASSWORD_HASH))) { await s.loginFailed(ip); return html(loginPage("That password didn't work."), 401); }
    return redirect("/admin/", { "Set-Cookie": await signInCookie(env) });
  }
  if (!(await isAdmin(req, env))) return html(loginPage(), path === "/admin/" ? 200 : 401);
  if (req.method === "POST" && !sameOrigin(req)) return html("Forbidden", 403);
  if (path === "/admin/logout" && req.method === "POST") return redirect("/admin/", { "Set-Cookie": signOutCookie });
  if (path === "/admin/") return html(homePage(await listForms(env, req), await store(env).counts()));

  const m = path.match(/^\/admin\/forms\/([a-z0-9-]+)(\/|\.csv|\/delete)$/);
  const form = m && await loadForm(env, req, m[1]);
  if (!form) return html(page("Not found", "<h1>Not found</h1>", true), 404);
  if (m[2] === "/delete" && req.method === "POST") {
    const id = Number((await req.formData()).get("id"));
    if (id) await store(env).remove(id);
    return redirect(`/admin/forms/${form.id}/`);
  }
  const rows = await store(env).list(form.id);
  if (m[2] === ".csv")
    return new Response(csv(form, rows), { headers: { "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${form.id}-${new Date().toISOString().slice(0, 10)}.csv"`, ...NOINDEX } });
  return html(tablePage(form, rows));
}
