# Editing rules for this site (for Claude)

- Never hand-edit generated HTML in `site/` (except `site/assets/site.css` and `site/assets/site.js`). Edit `content/`, `data/` or `templates/`, then run `python3 tools/build.py` and `python3 tools/check_links.py` (must report 0 broken links) and commit everything, including `site/`.
- Keep BFA's own wording. Don't invent results, dates, prices or rules. If something is unclear, ask Kate.
- Keep URLs the same as the old WordPress site (each post's `url:` header). Add a line to the redirects list in `tools/build.py` if a URL must change.
- New post: add `content/posts/<slug>.md` with `title`, `date` (YYYY-MM-DD), `category` (`news`, `approved-events` or `past-events`), `url` (`/news/<slug>/` for news), and optional `images:` list. Images go under `site/images/YYYY/MM/`, PDFs under `site/documents/YYYY/MM/`. Resize photos to max 2000 px long edge (keep files well under 25 MB).
- When an approved event is over, change its category to `past-events`.
- World Championship results: `data/results.yaml` (one entry per year, sections of PDF links). Each new year: update `wc:` in `data/site.yaml`.
- Sponsors: `data/sponsors.yaml` (`title: true` shows the logo on the home page).
- Standings come from https://bfa-standings.pages.dev (another Cloudflare project). Don't copy standings data here.
- Contact is plain email and phone links (no form).
- Brand colors and fonts are the CSS variables at the top of `site/assets/site.css`.
- Hosting: Cloudflare Workers static assets via `wrangler.jsonc`, connected to this GitHub repo. Never deploy by zip or drag-and-drop.
- Online forms: one YAML per form in `data/forms/<id>.yaml` (questions, optional `payment:` with Stripe line items and `processing_fee`). The build makes the page and `site/assets/forms/<id>.json`; the Worker in `worker/` saves submissions (Durable Object `MemberStore`) and serves the admin spreadsheet at `/admin/` (Excel download). Never rename a form id or a question `name` after people have submitted.
- Admin passwords: salted PBKDF2 hashes in `ADMIN_PASSWORD_HASH` in `wrangler.jsonc` (space-separated, one per admin). Never put a plain password in the repo. Stripe keys are Worker secrets set in the Cloudflare dashboard (`STRIPE_SECRET_KEY`, optional `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECTED_ACCOUNT`), never in the repo.
- BFA App (`/app/`): online forms built by admins in the admin area (`/admin/build/`), with the AI form helper (`worker/ai.js`, Claude via `ANTHROPIC_API_KEY` secret). These forms live in the database, not in this repo, so don't add them as YAML. Starter copies of old JotForm forms go in `data/app-starters/<id>.json` (same JSON format as the builder's "edit by hand" box) and appear on the "New form" page.
- Admin roles: Kate's owner password (`ADMIN_PASSWORD_HASH`) sees everything; people added on `/admin/people/` get email + password logins. Role "forms" (Tyler Harrell) can build/publish BFA App forms and see submissions, nothing else. No admin page edits website pages.
- Processing fee: set by the owner on `/admin/payments/` (flat $7 per paid form, earned by Tyler; everything goes through BFA's own Stripe). An optional card/convenience percent is a separate line kept by BFA. `/admin/payments/` also shows fees collected by month.
- The Worker uses npm (`package.json`: `@anthropic-ai/sdk`, `wrangler`). Local test: `npm install`, put a test `ADMIN_PASSWORD_HASH` in `.dev.vars` (git-ignored), `npx wrangler dev`.
