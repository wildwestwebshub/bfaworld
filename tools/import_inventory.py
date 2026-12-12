#!/usr/bin/env python3
"""One-time: turn the capture notes (inventory/posts/*.md) into content/posts/*.md
with YAML front matter. Run: python3 tools/import_inventory.py <inventory_dir>"""
import os, re, sys
from datetime import datetime

INV = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), "..", "content", "posts")
os.makedirs(OUT, exist_ok=True)

CAT_BY_PREFIX = {"news": "news", "past-events": "past-events",
                 "2025-approved-events": "approved-events", "uncategorized": "news"}
MONTHS = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec"


def parse_date(s):
    m = re.search(rf"({MONTHS})[a-z]*\.? (\d{{1,2}}), (\d{{4}})", s)
    if not m:
        return None
    return datetime.strptime(f"{m.group(1)} {m.group(2)} {m.group(3)}", "%b %d %Y").date()


def asset(path):
    """/wp-content/uploads/Y/M/file -> /documents|/images/Y/M/file (strip -WxH)."""
    rel = path.split("/wp-content/uploads/", 1)[1]
    rel = re.sub(r"-\d{2,4}x\d{2,4}(\.\w+)$", r"\1", rel)
    ext = rel.rsplit(".", 1)[-1].lower()
    return ("/documents/" if ext in ("pdf", "xlsx", "doc", "docx") else "/images/") + rel


def linkify(text):
    text = re.sub(r"(?<![\w(])(/wp-content/uploads/[^\s,;)]+)", lambda m: asset(m.group(1)), text)
    # bare url -> markdown link
    text = re.sub(r"(?<![(<\[])(https?://[^\s)<>,]+[^\s)<>,.])", r"<\1>", text)
    text = re.sub(r"(?<![\w(/<])(/documents/[^\s,;)]+)", r"[\1](\1)", text)
    return text


def _lab(label, url):
    label = label.strip(" -")
    pre = ""
    for sep in (". ", ": "):
        if sep in label:
            a, b = label.rsplit(sep, 1)
            pre, label = pre + a + sep, b
    return pre + "[" + label.strip() + "](" + url + ")"


def tidy(t):
    t = re.sub(r"\s*\[main menu[^\]]*\]", "", t)
    t = re.sub(r"\s*\((?:caption )?\"?Screenshot\"?\)", "", t)
    t = re.sub(r"\s*\((?:[^()]*\b(?:extractor|verify|live site|live page|sic|slug|TODO|copy error|missing on)\b[^()]*)\)", "", t, flags=re.I)
    t = re.sub(r"\s*NOTE:[^\n]*", "", t)
    # "Label -> [url](url)" and "Label -> <url>" => "[Label](url)"
    t = re.sub(r"([^\n·;:>\-][^\n·;]*?) -> \[(\S+?)\]\(\S+?\)", lambda m: _lab(m.group(1), m.group(2)), t)
    t = re.sub(r"([^\n·;:>\-][^\n·;]*?) -> <(https?://\S+?)>", lambda m: _lab(m.group(1), m.group(2)), t)
    t = re.sub(r"(?m)^-\[", "- [", t)
    t = re.sub(r"\b(?:PDF|Download:?) \[(/documents/\S+?)\]\(\S+?\)", r"[Download PDF](\1)", t)
    t = re.sub(r"\[(/documents/[^\]]+/([^/\]]+))\]\(\S+?\)", r"[\2](\1)", t)
    # drop lines that are only dates / update notes
    t = "\n".join(l for l in t.split("\n") if not re.fullmatch(r"\s*(?:posted )?[A-Z][a-z]{2} \d{1,2}, \d{4}(?: \(updated[^)]*\))?\s*", l))
    t = re.sub(r"(?m)^\s*\(?\$?\d[^\n]{0,3}\)?\s*$", "", t)
    t = re.sub(r"\n{3,}", "\n\n", t)
    # headings need blank line before
    t = re.sub(r"(?m)^(#{2,4} )", r"\n\1", t)
    return t.strip()


def main():
    n = 0
    for fn in sorted(os.listdir(os.path.join(INV, "posts"))):
        cur = None
        blocks = []
        for line in open(os.path.join(INV, "posts", fn)):
            if line.startswith("## "):
                cur = [line[3:].strip(), []]
                blocks.append(cur)
            elif cur is not None and not line.startswith("# "):
                cur[1].append(line.rstrip("\n"))
        for head, body in blocks:
            parts = [p.strip() for p in head.split(" — ")]
            title = parts[0]
            path = next((p for p in parts if p.startswith("/")), None)
            if not path:
                print("skip", head); continue
            path = path.split(" ")[0]
            date = None
            extra = []
            for p in parts[1:]:
                if p is path or p.startswith("/"):
                    continue
                d = parse_date(p)
                if d and not date:
                    date = d
                    if len(p) > 22:
                        extra.append(p)
                else:
                    extra.append(p)
            seg = path.strip("/").split("/")
            cat = CAT_BY_PREFIX.get(seg[0], "news")
            slug = seg[-1]
            text = "\n".join(extra + body).strip()
            # notes-to-prose cleanup
            text = re.sub(r"\(sic[^)]*\)|\(slug mismatch\)", "", text)
            text = re.sub(r"^(Image|Images|Flyer|Flyers|Graphic|Logo|Poster|Photo|Showbill|Header|Ad):? *(/wp-content/uploads/\S+)(,? *(\S+\.(?:jpe?g|png)))*",
                          lambda m: "", text, flags=re.M)
            images = [asset(u) for u in re.findall(r"/wp-content/uploads/[^\s,;)]+\.(?:jpe?g|png)", "\n".join(body + extra))]
            text = linkify(text)
            text = tidy(text)
            fm = {
                "title": title.replace('"', "'"),
                "date": str(date) if date else "",
                "category": cat,
                "url": path if path.endswith("/") else path + "/",
            }
            with open(os.path.join(OUT, f"{slug}.md"), "w") as f:
                f.write("---\n")
                for k, v in fm.items():
                    f.write(f'{k}: "{v}"\n')
                if images:
                    f.write("images:\n" + "".join(f"  - {i}\n" for i in dict.fromkeys(images)))
                f.write("---\n\n" + text + "\n")
            n += 1
    print("posts", n)


if __name__ == "__main__":
    main()
