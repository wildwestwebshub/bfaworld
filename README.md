# bfaworld.com

The Barrel Futurities of America website, rebuilt as a fast static site (from the old WordPress site, December 2026).
Hosted on Cloudflare Workers (static assets), deployed automatically from this repo's `main` branch.

## How it works
- `content/pages/*.md` — main pages (About, Rules, Forms, FAQ, History…). Markdown with a short header.
- `content/posts/*.md` — news and approved-event posts (one file each; `date`, `category`, `url` in the header).
- `data/*.yaml` — site info and contact (`site.yaml`), officers, sponsors, World Championship results, winner's galleries.
- `templates/` — page layouts (header, menu and footer are in `base.html`).
- `site/` — the published website. `site/images`, `site/documents` and `site/assets` (CSS/JS) are kept; everything else is generated.
- Standings are a separate Cloudflare project (https://bfa-standings.pages.dev), shown on `/standings/`.

## Build
```
pip install jinja2 markdown pyyaml
python3 tools/build.py        # writes site/
python3 tools/check_links.py  # expect: broken links: 0
```
Commit the generated `site/` along with your changes. Cloudflare deploys whatever is in `site/` on `main`.

## Old addresses
All old WordPress URLs are kept. `site/_redirects` (generated) sends old `/wp-content/uploads/...` file links and the old database pages to their new homes.
