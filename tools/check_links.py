#!/usr/bin/env python3
"""Check every internal link and image in site/*.html resolves.
/images and /documents count as OK if the file exists in site/ OR is listed in data/assets-list.csv
(files still to be copied from the old site)."""
import csv, re, sys
from pathlib import Path
from collections import defaultdict
ROOT = Path(__file__).resolve().parent.parent; SITE = ROOT / "site"
planned = {r["new_path"] for r in csv.DictReader((ROOT / "data/assets-list.csv").open())}
pages = {"/" + str(p.relative_to(SITE).parent).replace(".", "").strip("/") for p in SITE.rglob("index.html")}
pages = {p.rstrip("/") + "/" if p != "/" else "/" for p in pages}
bad, missing_files = defaultdict(set), defaultdict(set)
for f in SITE.rglob("*.html"):
    src = "/" + str(f.relative_to(SITE))
    for u in re.findall(r'(?:href|src)="([^"]+)"|url\(\'([^\']+)\'\)', f.read_text()):
        u = (u[0] or u[1]).split("#")[0].split("?")[0]
        if not u.startswith("/") or u.startswith("//"):
            continue
        if u.startswith(("/images/", "/documents/")):
            if not (SITE / u.lstrip("/")).exists():
                (missing_files if u in planned else bad)[u].add(src)
        elif u.startswith("/assets/"):
            if not (SITE / u.lstrip("/")).exists(): bad[u].add(src)
        elif u not in pages and (u.rstrip("/") + "/") not in pages:
            bad[u].add(src)
print(f"pages: {len(pages)}  broken links: {len(bad)}  asset files not yet copied (planned): {len(missing_files)}")
for u, s in sorted(bad.items()):
    print("BROKEN", u, "<-", ", ".join(sorted(s)[:3]))
sys.exit(1 if bad else 0)
