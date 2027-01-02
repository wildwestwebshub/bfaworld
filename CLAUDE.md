# Editing rules for this site (for Claude)

- Never hand-edit generated HTML in `site/` (except `site/assets/site.css` and `site/assets/site.js`). Edit `content/`, `data/` or `templates/`, then run `python3 tools/build.py` and `python3 tools/check_links.py` (must report 0 broken links) and commit everything, including `site/`.
- Keep BFA's own wording. Don't invent results, dates, prices or rules. If something is unclear, ask Kate.
- Keep URLs the same as the old WordPress site (each post's `url:` header). Add a line to the redirects list in `tools/build.py` if a URL must change.
- New post: add `content/posts/<slug>.md` with `title`, `date` (YYYY-MM-DD), `category` (`news`, `approved-events` or `past-events`), `url` (`/news/<slug>/` for news), and optional `images:` list. Images go under `site/images/YYYY/MM/`, PDFs under `site/documents/YYYY/MM/`. Resize photos to max 2000 px long edge (keep files well under 25 MB).
- `/rules/` (`content/pages/rules.md`) is permanent: it stays up all year and is updated from each new World Championship brochure. Keep the FAQ (`content/pages/bfa-f-a-qs.md`) in step with it and the Rulebook.
- Event logo (optional): set `event_logo:` and `event_logo_alt:` in the post header. It shows on the event page and its tile. Use a transparent PNG (tiles are dark).
- When an approved event is over, change its category to `past-events`.
- World Championship results: `data/results.yaml` (one entry per year, sections of PDF links). Each new year: update `wc:` in `data/site.yaml`.
- Sponsors: `data/sponsors.yaml` (`title: true` shows the logo on the home page).
- Standings live at bfaworld.com/standings but are served by the separate Worker `bfa-standings` (repo wildwestwebshub/bfa-standings) through a Cloudflare route. This site only provides the frame: `templates/standings.html` must keep `<div id="standings-app">`, which that Worker fills. Don't copy standings data here, and don't add pages under /standings/.
- Contact is plain email and phone links (no form).
- Brand colors and fonts are the CSS variables at the top of `site/assets/site.css`.
- Hosting: Cloudflare Workers static assets via `wrangler.jsonc`, connected to this GitHub repo. Never deploy by zip or drag-and-drop.
