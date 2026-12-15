// BFA website Worker. Serves the static site (site/) and the dynamic parts:
//   /api/forms/<id>        online form submissions (forms.js), Stripe payment (stripe.js)
//   /api/stripe/webhook    optional Stripe webhook
//   /admin/                admin-only area: sign in (auth.js), submission spreadsheets (admin.js)
// Data is stored in the MemberStore Durable Object (store.js).
import { submit, paid, webhook } from "./forms.js";
import { admin, page } from "./admin.js";
import { html } from "./util.js";
export { MemberStore } from "./store.js";

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    try {
      let m;
      if ((m = path.match(/^\/api\/forms\/([a-z0-9-]+)$/)) && req.method === "POST") return await submit(req, env, m[1]);
      if ((m = path.match(/^\/api\/forms\/([a-z0-9-]+)\/paid$/))) return await paid(req, env, m[1]);
      if (path === "/api/stripe/webhook" && req.method === "POST") return await webhook(req, env);
      if (path === "/admin" || path.startsWith("/admin/")) return await admin(req, env, path);
    } catch (e) {
      console.error(e);
      return html(page("Error", `<h1>Something went wrong</h1><p>Please try again, or call the BFA office at (918) 774-3522.</p>`), 500);
    }
    return env.ASSETS.fetch(req);
  },
};
