#!/usr/bin/env python3
"""Build the BFA static site.

Reads content/ (Markdown with YAML front matter), data/*.yaml and templates/,
and writes plain HTML into site/. Run from the repo root:

    python3 tools/build.py

Never edit files in site/*.html by hand: edit content/, data/ or templates/ and rebuild.
site/images, site/documents and site/assets are kept as they are.
"""
import csv, datetime as dt, html, json, os, re, shutil, sys
from collections import OrderedDict
from pathlib import Path

import markdown
import yaml
from jinja2 import Environment, FileSystemLoader
from markupsafe import Markup

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
KEEP = {"images", "documents", "assets"}  # folders in site/ the build never deletes

CAT_LABEL = {"news": "News", "approved-events": "Approved event", "past-events": "Past event"}

# ---------------------------------------------------------------- helpers

def load_yaml(name):
    return yaml.safe_load((ROOT / "data" / name).read_text())


def read_md(path):
    text = path.read_text()
    meta, body = {}, text
    if text.startswith("---\n"):
        _, fm, body = text.split("---\n", 2)
        meta = yaml.safe_load(fm) or {}
    return meta, body.strip() + "\n"


def slugify(s):
    s = re.sub(r"[^\w\s-]", "", str(s).lower().replace("$", "s"))
    return re.sub(r"[\s_-]+", "-", s).strip("-")


SMALL = {"and", "of", "the", "a", "in", "to", "for", "on", "at", "by", "or"}

def title_case(s):
    """Turn ALL-CAPS headings from the old site into Title Case, leave mixed case alone."""
    if s != s.upper():
        return s
    out = []
    for i, w in enumerate(s.split()):
        lw = w.lower()
        if re.fullmatch(r"\$?u?per\$?takes", lw):
            out.append("$uper$takes"); continue
        if re.fullmatch(r"(\d+(st|nd|rd|th)|[0-9]+d|bfa|bfawc|wc|xn|jr|sr|ii|iii|nbha|wpra|ibra|ehv-1)", lw):
            out.append(w.upper() if not re.match(r"\d+(st|nd|rd|th)", lw) else lw); continue
        out.append(lw if (i and lw in SMALL) else lw.capitalize())
    return " ".join(out)


def tel(s):
    return "+1" + re.sub(r"\D", "", str(s))[:10]


ICONS = {
    "forms": '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
    "standings": '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    "results": '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3a3 3 0 0 1-3 4M7 5H4a3 3 0 0 0 3 4"/>',
    "draw": '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    "shows": '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    "member": '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    "rules": '<path d="M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z"/><path d="M8 9h8M8 13h6"/>',
    "schedule": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
    "app": '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    "video": '<rect x="2" y="5" width="15" height="14" rx="2"/><path d="m17 10 5-3v10l-5-3"/>',
    "camera": '<path d="M4 8h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="4"/>',
    "facebook": '<path d="M14 8h3V4h-3a4 4 0 0 0-4 4v3H7v4h3v7h4v-7h3l1-4h-4V8z" fill="currentColor" stroke="none"/>',
    "instagram": '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/>',
}

def icon(name):
    return Markup('<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" '
                  'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">%s</svg>' % ICONS.get(name, ""))


# ---------------------------------------------------------------- markdown

MD_EXT = ["tables", "attr_list", "md_in_html", "sane_lists", "smarty"]

def prep_body(text):
    """Tidy captured text before Markdown: link bare files/URLs, turn '·' fact strings into lists."""
    text = re.sub(r"https?://(www\.)?bfaworld\.com", "", text)
    text = re.sub(r"(?<![\w.-])/wp-content/uploads/", "/images/", text)  # safety net (own files only)
    # "<details>" needs markdown="1" so Markdown inside it renders
    text = re.sub(r"<details(?![^>]*markdown)", '<details markdown="1"', text)
    # drop "Flyer /images/x.jpg" style mentions: those images are shown under the post
    text = re.sub(r"\s*(?:·\s*)?\b(?:Flyer|Images?|Screenshot)s?:?\s+/images/\S+(?:,\s*[\w.\-]+\.(?:jpe?g|png|gif))*", "", text)
    # bare /documents/... paths become links
    text = re.sub(r"(?<![(\[<\"/\w])(/documents/[\w./%-]+?\.(?:pdf|xlsx?|docx?))(?=[\s,;)·]|$)",
                  lambda m: "[%s](%s)" % (Path(m.group(1)).name, m.group(1)), text, flags=re.M)
    # bare URLs become autolinks
    text = re.sub(r"(?<![(<\"'=\]])\b(https?://[^\s<>()\"']+[^\s<>()\"'.,;:])", r"<\1>", text)
    out = []
    for para in re.split(r"\n{2,}", text):
        lines = para.strip().split("\n")
        if any(l.count(" · ") >= 2 for l in lines) and not para.lstrip().startswith(("|", "<", "#", "-", "*", "1.")):
            for l in lines:
                l = l.strip()
                if l.count(" · ") < 1:
                    out.append(l); continue
                lead, rest = "", l
                m = re.match(r"^([A-Z][\w &/'()-]{1,40}):\s+(.*)$", l)
                if m:
                    lead, rest = "**%s**\n\n" % m.group(1), m.group(2)
                out.append(lead + "\n".join("- " + i.strip() for i in rest.split(" · ") if i.strip()))
        else:
            out.append(para)
    return "\n\n".join(out)


def md(text):
    return markdown.markdown(prep_body(text), extensions=MD_EXT, output_format="html5")


def plain(html_text, n=180):
    t = re.sub(r"<[^>]+>", " ", html_text)
    t = re.sub(r"\s+", " ", html.unescape(t)).strip()
    return (t[:n].rsplit(" ", 1)[0] + "…") if len(t) > n else t


def fmt_date(d):
    d = d if isinstance(d, dt.date) else dt.date.fromisoformat(str(d))
    return d.strftime("%B %-d, %Y")


# ---------------------------------------------------------------- site data

site = load_yaml("site.yaml")
site.setdefault("base_url", "https://bfaworld.com")
site.setdefault("description", "Barrel Futurities of America (BFA): BFA World Championship at the Lazy E Arena, approved futurities, standings, results, rules and forms.")
officers = load_yaml("officers.yaml")
sponsors = load_yaml("sponsors.yaml")
results = load_yaml("results.yaml")
galleries = load_yaml("galleries.yaml")

for o in officers:
    o["phones"] = []
    for part in str(o.get("phone", "")).split("·"):
        part = part.strip()
        if not part:
            continue
        m = re.match(r"(.*?)\s*\((.*)\)$", part)
        o["phones"].append({"num": m.group(1), "label": m.group(2)} if m else {"num": part, "label": ""})

NAV = [
    {"label": "World Championship", "url": "/bfa-world-finals/", "children": [
        {"label": "2026 World Championship", "url": "/bfa-world-finals/"},
        {"label": "Finals schedule", "url": "/finals-schedule/"},
        {"label": "Draws", "url": "/news/bfa-2026-draw/"},
        {"label": "2026 results", "url": "/2026-bfawc-results/"},
        {"label": "Forms & membership", "url": "/forms/"},
        {"label": "FAQ", "url": "/bfa-f-a-qs/"},
    ]},
    {"label": "Standings", "url": "/standings/", "children": [
        {"label": "Current standings", "url": "/standings/"},
        {"label": "Horses", "url": site["standings_url"] + "/#horses"},
        {"label": "Approved-event results", "url": site["standings_url"] + "/#archives"},
    ]},
    {"label": "Results", "url": "/results-archives/", "children": [
        {"label": "2026 results", "url": "/2026-bfawc-results/"},
        {"label": "Results archive", "url": "/results-archives/"},
        {"label": "Winner's galleries", "url": "/results-archives/#galleries"},
    ]},
    {"label": "Shows", "url": "/shows/", "children": [
        {"label": "Upcoming approved events", "url": "/shows/#upcoming"},
        {"label": "Get your event approved", "url": "/shows/#get-approved"},
        {"label": "Past events", "url": "/shows/#past"},
    ]},
    {"label": "News", "url": "/news/"},
    {"label": "About", "url": "/about-us/", "children": [
        {"label": "About the BFA", "url": "/about-us/"},
        {"label": "History", "url": "/history/"},
        {"label": "Officers & directors", "url": "/officers-directors/"},
        {"label": "Sponsors", "url": "/bfa-sponsors/"},
        {"label": "Rules", "url": "/rules/"},
        {"label": "FAQ", "url": "/bfa-f-a-qs/"},
    ]},
]

QUICK = [
    ("BFA Home", "/"), ("Finals Schedule", "/finals-schedule/"), ("Draws", "/news/bfa-2026-draw/"),
    ("Results BFAWC 2026", "/2026-bfawc-results/"), ("Forms", "/forms/"), ("Approved Shows", "/shows/"),
    ("Current Standings", "/standings/"), ("Rules", "/rules/"), ("BFA Sponsors", "/bfa-sponsors/"),
    ("Results Archives", "/results-archives/"), ("Officers & Directors", "/officers-directors/"),
]

HOME_TILES = [
    {"label": "Forms", "url": "/forms/", "icon": "forms", "text": "2027 forms coming soon; membership"},
    {"label": "Standings", "url": "/standings/", "icon": "standings", "text": "Current standings and horses"},
    {"label": "2026 results", "url": "/2026-bfawc-results/", "icon": "results", "text": "World Championship results"},
    {"label": "Draws", "url": "/news/bfa-2026-draw/", "icon": "draw", "text": "2027 draws: to be announced"},
    {"label": "Approved shows", "url": "/shows/", "icon": "shows", "text": "BFA-approved futurities"},
    {"label": "Membership", "url": site["apps"]["membership"], "icon": "member", "text": "Join or renew online"},
]

WC_TILES = [
    {"label": "Schedule", "url": "/finals-schedule/", "icon": "schedule", "text": "2027 schedule: to be announced"},
    {"label": "Draws", "url": "/news/bfa-2026-draw/", "icon": "draw", "text": "2027 draws: to be announced"},
    {"label": "Results", "url": "/2026-bfawc-results/", "icon": "results", "text": "2026 results by class"},
    {"label": "Forms", "url": "/forms/", "icon": "forms", "text": "2027 forms coming soon"},
    {"label": "BFA App", "url": site["apps"]["bfa_app"], "icon": "app", "text": "Entries and payments"},
    {"label": "Webcast", "url": "#webcast", "icon": "video", "text": "Watch on Rumble"},
]

# ---------------------------------------------------------------- render setup

env = Environment(loader=FileSystemLoader(ROOT / "templates"), autoescape=True, trim_blocks=True, lstrip_blocks=True)
env.filters.update(tel=tel, slug=slugify, title_case=title_case,
                   mdinline=lambda s: Markup(markdown.markdown(str(s))[3:-4]))
def usd(v, whole=False):
    if v is None:
        return ""
    v = float(v)
    return f"${v:,.0f}" if whole or v == int(v) else f"${v:,.2f}"
env.filters["usd"] = usd
env.globals["payout"] = load_yaml("payout-2026.yaml")
env.globals.update(site=site, icon=icon, quick_links=[{"label": a, "url": b} for a, b in QUICK],
                   year=max(dt.date.today().year, 2026), build_id=__import__("hashlib").md5((SITE / "assets/site.css").read_bytes() + (SITE / "assets/site.js").read_bytes()).hexdigest()[:8])

pages_out = []  # (url, lastmod)

def nav_for(url):
    out = []
    for item in NAV:
        urls = [item["url"]] + [c["url"] for c in item.get("children", [])]
        out.append(dict(item, active=url != "/" and any(u.split("#")[0] == url for u in urls)))
    seen = False
    for item in out:  # only one menu item is marked as the current section
        item["active"], seen = item["active"] and not seen, seen or item["active"]
    return out


def write(url, template, lastmod=None, **ctx):
    ctx.setdefault("title", "")
    ctx.setdefault("eyebrow", site["tagline"])
    out = env.get_template(template).render(url=ctx.pop("url_override", url), nav=nav_for(url), **ctx)
    out = re.sub(r"\n\s*\n+", "\n", out)
    path = SITE / ("404.html" if url == "/404" else url.strip("/") + "/index.html")
    if url == "/":
        path = SITE / "index.html"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(out)
    if url != "/404":
        pages_out.append((url, lastmod))


# ---------------------------------------------------------------- clean site/

SITE.mkdir(exist_ok=True)
for child in SITE.iterdir():
    if child.name in KEEP:
        continue
    shutil.rmtree(child) if child.is_dir() else child.unlink()

# ---------------------------------------------------------------- posts

posts = []
for f in sorted((ROOT / "content/posts").glob("*.md")):
    meta, body = read_md(f)
    d = dt.date.fromisoformat(str(meta["date"]))
    body_html = md(body)
    images = meta.get("images") or []
    posts.append(dict(meta, slug=f.stem, date=d.isoformat(), year=d.year, date_label=fmt_date(d),
                      body=body_html, images=images, thumb=images[0] if images else None,
                      excerpt=plain(body_html), category_label=CAT_LABEL.get(meta.get("category"), "News")))
posts.sort(key=lambda p: p["date"], reverse=True)
news_only = [p for p in posts if p["category"] == "news"]
today_iso = dt.date.today().isoformat()
upcoming = sorted([p for p in posts if p["category"] == "approved-events" and str(p.get("event_end") or "9999") >= today_iso],
                  key=lambda p: str(p.get("event_start") or p["date"]))

for p in posts:
    back = {"news": ("All news", "/news/")}.get(p["category"], ("All shows", "/shows/"))
    crumbs = [{"label": "Home", "url": "/"}, {"label": back[0].replace("All ", "").title(), "url": back[1]}]
    write(p["url"], "post.html", lastmod=p["date"], title=p["title"], post=p, body=p["body"],
          description=p["excerpt"], og_image=p["thumb"], crumbs=crumbs,
          lead=(f'{p["event_month"]} {p["event_days"]}, {p["event_year"]} · {p.get("venue", "") + " · " if p.get("venue") else ""}{p["location"]}'
                if p.get("event_month") else "Posted " + p["date_label"]), back={"label": back[0], "url": back[1]},
          latest=[x for x in news_only if x is not p][:5], body_class="t-post", eyebrow=p["category_label"])

# ---------------------------------------------------------------- content pages

approval_md = (ROOT / "content/pages/_show-approval.md").read_text()
added_money_html = markdown.markdown((ROOT / "content/pages/_added-money-2026.md").read_text(), extensions=MD_EXT)
for f in sorted((ROOT / "content/pages").glob("*.md")):
    if f.name.startswith("_"):
        continue
    meta, body = read_md(f)
    tpl = meta.get("template", "page") + ".html"
    write(meta["url"], tpl, title=meta["title"], description=meta.get("description"), hero=meta.get("hero"),
          og_image=meta.get("hero"), lead=meta.get("lead"), body=md(body),
          crumbs=[{"label": "Home", "url": "/"}], body_class="t-" + meta.get("template", "page"),
          added_money=added_money_html)

# ---------------------------------------------------------------- home, news, shows

def by_year(items):
    g = OrderedDict()
    for p in items:
        g.setdefault(p["year"], []).append(p)
    return list(g.items())

write("/", "home.html", is_home=True, title=site["name"], tiles=HOME_TILES, latest=news_only[:4],
      upcoming=upcoming[:3], title_sponsors=[s for s in sponsors if s.get("title")], body_class="t-home")

write("/news/", "news.html", title="News", lead="Announcements, draws, results and approved-event news from the BFA.",
      description="Latest news from Barrel Futurities of America.", by_year=by_year(posts),
      categories=CAT_LABEL, crumbs=[{"label": "Home", "url": "/"}])

write("/shows/", "shows.html", title="Approved Shows",
      lead="BFA-approved futurities across the country, and how to get your event approved.",
      description="Upcoming BFA-approved futurities, the show approval rules, and past approved events.",
      upcoming=upcoming, approval=md(approval_md),
      past_by_year=by_year([p for p in posts if p["category"] == "past-events"]),
      crumbs=[{"label": "Home", "url": "/"}])

write("/officers-directors/", "officers.html", title="Officers & Directors",
      lead="The BFA officers and board of directors.", description="Contact the BFA officers and board of directors.",
      officers=officers, crumbs=[{"label": "Home", "url": "/"}, {"label": "About", "url": "/about-us/"}])

write("/bfa-sponsors/", "sponsors.html", title="BFA Sponsors", lead="The sponsors who make the BFA World Championship possible.",
      description="Sponsors of the Barrel Futurities of America World Championship.", sponsors=sponsors,
      crumbs=[{"label": "Home", "url": "/"}, {"label": "About", "url": "/about-us/"}])

write("/standings/", "standings.html", title="Standings",
      lead="Current BFA standings, horse records and approved-event results.",
      description="Current Barrel Futurities of America standings.", body_class="t-standings",
      crumbs=[{"label": "Home", "url": "/"}])

# ---------------------------------------------------------------- results and galleries

gallery_urls = {}
for year, groups in galleries.items():
    url = f"/bfa-world-finals/winners-gallery-{year}/"
    gallery_urls[int(year)] = url
    n = sum(len(g.get("photos", [])) for g in groups)
    write(url, "gallery.html", title=f"{year} Winner's Gallery",
          lead=groups[0].get("lead") or f"Champions of the {year} BFA World Championship.",
          description=f"Photos of the {year} BFA World Championship champions.", groups=groups, year=year,
          photographer=site.get("photographer") if int(year) >= 2026 else None,
          og_image=groups[0]["photos"][0]["src"] if n else None, body_class="t-gallery",
          crumbs=[{"label": "Home", "url": "/"}, {"label": "Results", "url": "/results-archives/"}])

for r in results:
    r["gallery"] = r.get("gallery") or gallery_urls.get(int(r["year"]))
    if r.get("sections"):
        write(r["url"], "results_year.html", title=f"{r['year']} BFA World Championship Results",
              lead=r.get("dates"), description=f"Complete results of the {r['year']} BFA World Championship.", r=r,
              crumbs=[{"label": "Home", "url": "/"}, {"label": "Results", "url": "/results-archives/"}])

have = {int(r["year"]) for r in results}
write("/results-archives/", "results_index.html", title="Results",
      lead="BFA World Championship results and winner's galleries, year by year.",
      description="BFA World Championship results archive and winner's galleries.", results=results,
      extra_galleries=[{"year": y, "url": u} for y, u in sorted(gallery_urls.items(), reverse=True) if y not in have],
      crumbs=[{"label": "Home", "url": "/"}])

# ---------------------------------------------------------------- online forms (data/forms/<id>.yaml)
# Each form becomes a page that posts to the Worker (worker/), which saves submissions for the admin
# spreadsheet at /admin/ and, when the form has a `payment:` block, sends the person to Stripe to pay.
def payment_json(pay):
    if not pay:
        return None
    fee = pay.get("processing_fee") or {}
    return {"currency": pay.get("currency", "usd"),
            "items": [{"label": i["label"], "cents": round(float(i["amount"]) * 100), "per_filled": i.get("per_filled")} for i in pay["items"]],
            "fee": {"label": fee.get("label", "Processing fee"), "percent": float(fee.get("percent") or 0),
                    "fixed_cents": round(float(fee.get("fixed") or 0) * 100)}}

forms_index = []
for fp in sorted((ROOT / "data/forms").glob("*.yaml")):
    mf = yaml.safe_load(fp.read_text())
    mf["id"] = fp.stem
    for f in mf["fields"]:
        f.setdefault("type", "text")
        if f["type"] == "note":
            f["html"] = md(f.get("text", ""))
        elif f["type"] != "heading" and not f.get("name"):
            f["name"] = slugify(f["label"]).replace("-", "_")
    names = [f["name"] for f in mf["fields"] if f.get("name")]
    assert len(names) == len(set(names)), f"{fp.name}: two questions have the same name"
    thanks = mf["url"].rstrip("/") + "/thanks/"
    pay = payment_json(mf.get("payment"))
    write(mf["url"], "form.html", title=mf["title"], lead=mf.get("lead"), description=mf.get("description") or mf.get("lead"),
          intro=md(mf.get("intro", "")) if mf.get("intro") else None, form=mf, payment=pay, crumbs=[{"label": "Home", "url": "/"}])
    write(thanks, "form_thanks.html", title=mf.get("thanks_title", "Thank you"), body=md(mf.get("thanks_text", "Your form was received.")),
          crumbs=[{"label": "Home", "url": "/"}])
    (SITE / "assets/forms").mkdir(parents=True, exist_ok=True)
    (SITE / f"assets/forms/{mf['id']}.json").write_text(json.dumps({
        "id": mf["id"], "title": mf.get("admin_title", mf["title"]), "url": mf["url"], "thanks_url": thanks, "payment": pay,
        "fields": [{k: f[k] for k in ("name", "label", "type", "required", "sensitive") if k in f} for f in mf["fields"]]}, indent=1))
    forms_index.append({"id": mf["id"], "title": mf.get("admin_title", mf["title"]), "url": mf["url"]})
if (SITE / "assets/forms").exists():
    (SITE / "assets/forms/index.json").write_text(json.dumps(forms_index, indent=1))

# Starter copies of old JotForm forms (data/app-starters/*.json): offered on the admin "New form" page.
(SITE / "assets/app-starters").mkdir(parents=True, exist_ok=True)
starters = []
for fp in sorted((ROOT / "data/app-starters").glob("*.json")):
    d = json.loads(fp.read_text())
    (SITE / f"assets/app-starters/{fp.name}").write_text(json.dumps(d, indent=1))
    starters.append({"id": fp.stem, "title": d["title"], "note": d.get("_source", "")})
(SITE / "assets/app-starters/index.json").write_text(json.dumps(starters, indent=1))

# BFA App pages (/app/...) are made by the Worker from forms built in the admin area. This shell gives them the site's
# header and footer; it isn't a real page, so it stays out of the sitemap.
write("/app/_shell/", "app_shell.html", title="__TITLE__", description="__DESCRIPTION__", url_override="__URL__")
pages_out.pop()

write("/404", "404.html", title="Page not found")

# ---------------------------------------------------------------- redirects, headers, sitemap

redirects = [
    "# Old WordPress addresses -> new ones. Static redirects: one per line, max 2,000.",
    "/results/                    /standings/    301",
    "/horses/                     " + site["standings_url"] + "/#horses    301",
    "/horse-results/              " + site["standings_url"] + "/#horses    301",
    "/home/                       /    301",
    "/bfa-home/                   /    301",
    "/category/news/              /news/    301",
    "/category/past-events/       /shows/#past    301",
    "/category/2025-approved-events/  /shows/    301",
    "/2025-approved-events/       /shows/    301",
    "/past-events/                /shows/#past    301",
    "/feed/                       /news/    301",
    "/wp-admin                    /    301",
    "/wp-login.php                /    301",
    "/bfa-history/                /history/    301",
]
for y in range(2018, 2024):
    redirects.append(f"/results/results-archive-{y}/   {site['standings_url']}/#archives    301")
csv_path = ROOT / "data" / "assets-list.csv"
if csv_path.exists():
    seen = set()
    for row in csv.DictReader(csv_path.open()):
        old = re.sub(r"^https?://[^/]+", "", row["original_url"])
        if old in seen or old == row["new_path"]:
            continue
        seen.add(old)
        redirects.append(f"{old}  {row['new_path']}  301")
redirects.append("/wp-content/uploads/*  /images/:splat  301")
(SITE / "_redirects").write_text("\n".join(redirects) + "\n")

(SITE / "_headers").write_text("""/images/*
  Cache-Control: public, max-age=2592000
/documents/*
  Cache-Control: public, max-age=86400
/assets/*
  Cache-Control: public, max-age=604800
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
""")

today = dt.date.today().isoformat()
sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
for url, lastmod in sorted(pages_out):
    sm.append(f"  <url><loc>{site['base_url']}{url}</loc><lastmod>{lastmod or today}</lastmod></url>")
sm.append("</urlset>")
(SITE / "sitemap.xml").write_text("\n".join(sm) + "\n")
(SITE / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {site['base_url']}/sitemap.xml\n")

print(f"Built {len(pages_out)} pages ({len(posts)} posts) into {SITE}")
