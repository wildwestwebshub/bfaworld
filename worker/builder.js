// Form builder (/admin/build/...): new form, chat with the AI helper, live preview, edit by hand, publish.
import { store } from "./store.js";
import { page } from "./admin.js";
import { aiTurn, visibleChat } from "./ai.js";
import { validate, slug, formHtml, withFee, sitePage, runtime, FORM_SPEC } from "./appforms.js";
import { currentFee } from "./forms.js";
import { esc, html, redirect } from "./util.js";

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function starters(env, req) {
  const r = await env.ASSETS.fetch(new URL("/assets/app-starters/index.json", req.url));
  return r.ok && (r.headers.get("Content-Type") || "").includes("json") ? r.json() : [];
}
function newPage(who, list, msg = "") {
  return page("New form", `<p class="crumbs"><a href="/admin/">Forms</a> /</p><h1>New form</h1>${msg ? `<p class="admin-msg">${esc(msg)}</p>` : ""}
<form class="admin-panel" method="post" action="/admin/build/new">
<label>Form name <input name="title" required maxlength="150" placeholder="e.g. 2027 Stall Reservations" autofocus></label>
${list.length ? `<label>Start from <select name="starter"><option value="">A blank form (build it with the AI helper)</option>${list.map(s => `<option value="${esc(s.id)}">Copy of old JotForm: ${esc(s.title)}</option>`).join("")}</select></label>` : ""}
<p class="small">The web address is made from the name (bfaworld.com/app/…). You can change the name later; the address stays.</p>
<button class="btn btn-cta">Create and open the AI helper</button></form>`, who);
}

function editorPage(row, chat, who, hasKey) {
  const id = row.id;
  return page(`Edit: ${row.draft.title}`, `<p class="crumbs"><a href="/admin/">Forms</a> /</p>
<h1>${esc(row.draft.title)}</h1>
<p class="admin-sub">${row.live ? `Published at <a href="/app/${esc(id)}/" target="_blank">bfaworld.com/app/${esc(id)}/</a>` : "Draft: not on the website yet."}
${row.live && JSON.stringify(row.live) !== JSON.stringify(row.draft) ? ` <span class="pill wait">You have changes that aren't published yet</span>` : ""}</p>
<div class="admin-actions">
${row.live && JSON.stringify(row.live) === JSON.stringify(row.draft) ? `<button class="btn btn-light" disabled>Published, no changes</button>` : `<form method="post" action="/admin/build/${esc(id)}/publish"><button class="btn btn-cta">${row.live ? "Publish changes" : "Publish"}</button></form>`}
${row.live ? `<form method="post" action="/admin/build/${esc(id)}/unpublish" onsubmit="return confirm('Take this form off the website? Submissions are kept.')"><button class="btn btn-light">Unpublish</button></form>` : ""}
<a class="btn btn-light" href="/admin/forms/${esc(id)}/">Submissions</a>
<form method="post" action="/admin/build/${esc(id)}/archive" onsubmit="return confirm('Archive this form? It leaves the website and this list. Submissions are kept.')"><button class="btn btn-light">Archive</button></form>
</div>
<div class="builder">
  <section class="chat" aria-label="AI form helper">
    <h2 class="admin-h2">AI form helper</h2>
    ${hasKey ? "" : `<p class="admin-msg">The AI helper needs the Anthropic API key (Kate adds it in Cloudflare). You can still edit by hand below.</p>`}
    <div id="log" class="chat-log">${chat.map(m => `<div class="msg ${m.who}">${esc(m.text)}</div>`).join("") ||
      `<div class="msg ai">Hi! Tell me what this form needs: the questions, prices and deadlines. You can paste the text from an old form or flyer too. For example: "Stall reservations for the 2027 Worlds: name, phone, email, horse names, number of stalls at $40 each, and RV spots at $35 a night."</div>`}</div>
    <form id="ask" class="chat-ask"><textarea id="msg" rows="3" placeholder="Type what you want, e.g. add a question for the horse's registered name" required></textarea>
    <div class="chat-buttons"><button class="btn btn-cta" id="send">Send</button><button type="button" class="btn btn-light" id="clear">New conversation</button></div></form>
  </section>
  <section class="preview" aria-label="Preview">
    <h2 class="admin-h2">Preview <small>(draft, not live)</small></h2>
    <iframe id="pv" src="/admin/build/${esc(id)}/preview" title="Preview of the form"></iframe>
  </section>
</div>
<details class="admin-panel hand"><summary>Edit by hand (advanced)</summary>
<form method="post" action="/admin/build/${esc(id)}/save"><textarea name="def" rows="24" spellcheck="false">${esc(JSON.stringify(row.draft, null, 2))}</textarea>
<button class="btn btn-cta">Save draft</button></form>
<pre class="spec">${esc(FORM_SPEC)}</pre></details>
<script>
const log=document.getElementById('log'),pv=document.getElementById('pv'),msg=document.getElementById('msg'),send=document.getElementById('send');
function add(who,text){const d=document.createElement('div');d.className='msg '+who;d.textContent=text;log.appendChild(d);log.scrollTop=log.scrollHeight;return d}
log.scrollTop=log.scrollHeight;
document.getElementById('ask').addEventListener('submit',async e=>{e.preventDefault();const t=msg.value.trim();if(!t)return;
  add('you',t);msg.value='';send.disabled=true;const w=add('ai wait','Working on it…');
  try{const r=await fetch('/admin/build/${esc(id)}/ai',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:t})});
    const j=await r.json();w.remove();add(j.error?'ai err':'ai',j.error||j.reply);if(j.changed){pv.src=pv.src;setTimeout(()=>location.reload(),400)}}
  catch(err){w.remove();add('ai err','Something went wrong. Please try again.')}
  send.disabled=false;msg.focus()});
msg.addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey))document.getElementById('ask').requestSubmit()});
document.getElementById('clear').addEventListener('click',async()=>{if(!confirm('Start a new conversation? The form stays as it is.'))return;
  await fetch('/admin/build/${esc(id)}/clear-chat',{method:'POST'});location.reload()});
</script>`, who);
}

export async function builder(req, env, path, who) {
  const s = store(env);
  const by = who.name || "admin";
  if (path === "/admin/build/new") {
    const list = await starters(env, req);
    if (req.method !== "POST") return html(newPage(who, list));
    const fd = await req.formData();
    const title = String(fd.get("title") || "").trim().slice(0, 150);
    let id = slug(title);
    if (!id) return html(newPage(who, list, "Please type a name for the form."), 400);
    let start = { title, fields: [] };
    const st = String(fd.get("starter") || "");
    if (st && list.some(x => x.id === st)) {
      const r = await env.ASSETS.fetch(new URL(`/assets/app-starters/${st}.json`, req.url));
      const { def } = validate({ ...(await r.json()), title });
      if (def) start = def;
    }
    const taken = async x => (await s.appForm(x)) || (await env.ASSETS.fetch(new URL(`/assets/forms/${x}.json`, req.url))).ok || ["thanks", "_shell"].includes(x);
    for (let n = 2; await taken(id); n++) id = `${slug(title)}-${n}`;
    await s.createAppForm(id, start, by);
    return redirect(`/admin/build/${id}/`);
  }
  const m = path.match(/^\/admin\/build\/([a-z0-9-]+)\/(preview|ai|save|publish|unpublish|archive|clear-chat)?$/);
  if (!m) return null;
  const row = await s.appForm(m[1]);
  if (!row) return null;
  const act = m[2] || "";
  if (act === "" && req.method === "GET") return html(editorPage(row, visibleChat(await s.aiChat(row.id)), who, !!env.ANTHROPIC_API_KEY));
  if (act === "preview") {
    const main = `<div class="wrap content-wrap"><article class="prose">${row.draft.fields.length || row.draft.link_url ? withFee(formHtml(row.id, row.draft, { preview: true }), await currentFee(env, runtime(row.id, row.draft)))
      : "<p>The form is empty. Ask the AI helper to add questions.</p>"}</article></div>`;
    return sitePage(env, req, { title: row.draft.title, lead: row.draft.lead, main, noindex: true });
  }
  if (req.method !== "POST") return null;
  if (act === "ai") {
    const body = await req.json().catch(() => ({}));
    if (!String(body.message || "").trim()) return json({ error: "Type a message first." }, 400);
    return json(await aiTurn(env, row.id, body.message, by));
  }
  if (act === "clear-chat") { await s.clearAiChat(row.id); return json({ ok: true }); }
  if (act === "save") {
    let raw;
    try { raw = JSON.parse(String((await req.formData()).get("def") || "")); } catch { raw = null; }
    const { def, errors } = validate(raw);
    if (errors.length) return html(page("Not saved", `<h1>Not saved</h1><p class="admin-msg">Please fix:</p><ul>${errors.map(e => `<li>${esc(e)}</li>`).join("")}</ul><p><a class="btn btn-light" href="/admin/build/${esc(row.id)}/">Back</a></p>`, who), 400);
    await s.saveDraft(row.id, def, by);
    return redirect(`/admin/build/${row.id}/`);
  }
  if (act === "publish") {
    const { errors } = validate(row.draft);
    if (errors.length) return html(page("Can't publish yet", `<h1>Can't publish yet</h1><ul>${errors.map(e => `<li>${esc(e)}</li>`).join("")}</ul><p><a class="btn btn-light" href="/admin/build/${esc(row.id)}/">Back</a></p>`, who), 400);
    await s.publish(row.id, by);
  }
  if (act === "unpublish") await s.unpublish(row.id, by);
  if (act === "archive") { await s.archive(row.id, true, by); return redirect("/admin/"); }
  return redirect(`/admin/build/${row.id}/`);
}
