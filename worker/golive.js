// Go-live switch for online forms (Kate, 2026-12-15): no form is open to the public until Stripe is connected
// and the owner turns forms on at /admin/payments/. Until then signed-in admins (Kate, Tyler) can see and test
// every form, with a banner saying it's a preview; everyone else gets a "coming soon" page.
import { store } from "./store.js";
import { isAdmin } from "./auth.js";

export async function formsLive(env) {
  return !!env.STRIPE_SECRET_KEY && (await store(env).getSetting("forms_live")) === true;
}
// null = open to this visitor; otherwise "preview" (admin) or "closed" (public).
export async function gate(req, env) {
  if (await formsLive(env)) return null;
  return (await isAdmin(req, env)) ? "preview" : "closed";
}
export const PREVIEW_BANNER = `<div class="preview-banner" role="note"><strong>Preview:</strong> only signed-in admins can see this form. It opens to the public when Kate switches online forms on (Admin › Payments).</div>`;
export const COMING_SOON = `<div class="wrap content-wrap"><article class="prose"><div class="notice"><strong>Online forms are coming soon.</strong>
New BFA online entries, memberships and sign-ups will open here shortly. Printable forms are on the <a href="/forms/">Forms page</a>.
Questions? Call the BFA office at (918) 774-3522.</div></article></div>`;
