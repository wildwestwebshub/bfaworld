// BFA website Worker. Serves the static site (site/) and the dynamic parts:
//   /app/, /app/<id>/      BFA App: online forms built in the admin area (appforms.js)
//   /api/forms/<id>        online form submissions (forms.js), Stripe payment (stripe.js)
//   /api/stripe/webhook    optional Stripe webhook
//   /admin/                admin-only area: sign in (auth.js), submissions (admin.js), form builder + AI helper (builder.js, ai.js)
// Data is stored in the MemberStore Durable Object (store.js).
import { submit, paid, webhook, currentFee } from "./forms.js";
import { publicApp } from "./appforms.js";
import { admin, page } from "./admin.js";
import { html } from "./util.js";
import { gate, PREVIEW_BANNER, COMING_SOON } from "./golive.js";
import { sitePage } from "./appforms.js";
import { listForms } from "./forms.js";
export { MemberStore } from "./store.js";

async function withBanner(r) {
  const t = await r.text();
  return new Response(t.replace('<main id="main">', '<main id="main">' + PREVIEW_BANNER), { status: r.status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    try {
      let m;
      if ((m = path.match(/^\/api\/forms\/([a-z0-9-]+)$/)) && req.method === "POST") {
        if ((await gate(req, env)) === "closed") return Response.redirect(new URL("/app/", req.url), 303);
        return await submit(req, env, m[1]);
      }
      if ((m = path.match(/^\/api\/forms\/([a-z0-9-]+)\/paid$/))) return await paid(req, env, m[1]);
      if (path === "/api/stripe/webhook" && req.method === "POST") return await webhook(req, env);
      if (path === "/admin" || path.startsWith("/admin/")) return await admin(req, env, path);
      if ((path === "/app" || path.startsWith("/app/")) && !path.startsWith("/app/_shell")) {
        const g = await gate(req, env);
        if (g === "closed") return await sitePage(env, req, { title: "BFA App", lead: "Online entries, memberships and sign-ups", main: COMING_SOON, crumbs: [{ label: "Home", url: "/" }] });
        const r = await publicApp(req, env, path, form => currentFee(env, form));
        if (r) return g === "preview" ? await withBanner(r) : r;
      }
      // Website forms (data/forms/*.yaml) are static pages; the go-live switch applies to them too.
      const siteForm = (await listForms(env, req)).find(f => path === f.url || path === f.url.replace(/\/$/, "") || path.startsWith(f.url));
      if (siteForm) {
        const g = await gate(req, env);
        if (g === "closed") return await sitePage(env, req, { title: siteForm.title, main: COMING_SOON, crumbs: [{ label: "Home", url: "/" }] });
        const r = await env.ASSETS.fetch(req);
        return g === "preview" && r.ok ? await withBanner(r) : r;
      }
    } catch (e) {
      console.error(e);
      return html(page("Error", `<h1>Something went wrong</h1><p>Please try again, or call the BFA office at (918) 774-3522.</p>`), 500);
    }
    return env.ASSETS.fetch(req);
  },
};
