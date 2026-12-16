"""From site root: python tools/build_press.py (requires Pillow)."""
import csv
import hashlib
import io
import json
import re
from datetime import date
from html import escape
from pathlib import Path
from string import Template
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from PIL import Image

release = json.loads(Path("tools/press.json").read_text(encoding="utf8"))
stamp = release["date"]
day = date.fromisoformat(stamp)
label = day.strftime("%B %d, %Y")
folder = Path("assets/press") / stamp
archive = folder / f"quiet-sky-press-kit-{stamp}.zip"
email = "support@getquietsky.app"
mail = "mailto:" + email + "?subject=Quiet%20Sky%20press%20inquiry"
assets = release["assets"]
required = {"android-home", "widget-sunset", "widget-rain", "android-privacy",
            "iphone-home", "iphone-sunset", "iphone-forecast", "iphone-privacy",
            "icon", "wordmark-light", "wordmark-dark", "lead", "social"}
if required - assets.keys():
    raise ValueError("Missing required assets: " + str(required - assets.keys()))

review = release["review"]
notice = "Review copy · Sample images"
# Demo captures may be displayed with permission required. Never implicitly grant
# redistribution rights or describe demonstration images as retail evidence.
if not review:
    for key, a in assets.items():
        if a["rights"] == "Permission required":
            if "Request permission" not in release["copy"]["usage"]:
                raise ValueError("Permission notice missing")
            if a["platform"] != "Brand" and a["version"] not in ("Demo", "Store artwork"):
                raise ValueError(f"Missing sample label: {key}")
        elif a["rights"] != "Editorial use approved" or (
                a["platform"] != "Brand" and a["version"] in ("", "Demo", "Store artwork")):
            raise ValueError(f"Missing release evidence: {key}")
if any(a["platform"] not in ("Android", "iPhone", "Brand") for a in assets.values()):
    raise ValueError("Unrecognized gallery group")
allowed = {f"quiet-sky-{key}-en.{ext}" for key in assets for ext in ("png", "webp")}
allowed.update({"manifest.json", archive.name})
extras = {p.name for p in folder.iterdir()} - allowed
if extras:
    raise ValueError(f"Remove unexpected release files before building: {extras}")

def digest(data):
    return hashlib.sha256(data).hexdigest()

def prepare(key, item):
    if not re.fullmatch("[a-z0-9-]+", key):
        raise ValueError(key)
    filename = f"quiet-sky-{key}-en"
    source = folder / (filename + ".png")
    preview = folder / (filename + ".webp")
    data = source.read_bytes()
    if digest(data) != item["sha256"]:
        raise ValueError(f"Unreviewed original: {key}")
    with Image.open(source) as im:
        if im.format != "PNG" or im.getexif() or getattr(im, "text", {}):
            raise ValueError(f"Check original format and metadata: {key}")
        if key == "lead" and (im.width < 1600 or im.height < 900):
            raise ValueError(key)
        expected = {"icon": (1024, 1024), "social": (1200, 630)}.get(key)
        if expected and im.size != expected:
            raise ValueError(key)
        item.update(review=review, filename=source.name, id=key,
                    source=source.as_posix(), preview=preview.as_posix(),
                    width=im.width, height=im.height, bytes=len(data), format="PNG")
        im.thumbnail((540,1200), Image.Resampling.LANCZOS)
        im.save(preview, quality=86)
        item.update(previewWidth=im.width, previewHeight=im.height)

for key, item in assets.items():
    prepare(key, item)

def picture(key, eager=False):
    a = assets[key]
    loading = "eager" if eager else "lazy"
    return (f'<img src="{a["preview"]}" alt="{escape(a["alt"])}" '
            f'width="{a["previewWidth"]}" height="{a["previewHeight"]}" loading="{loading}">')

def tile(a):
    version = " · " + a["version"] if a["version"] else ""
    return f'''<article id="{a["id"]}">
    <div class="preview">{picture(a["id"])}</div>
    <h3>{escape(a["feature"])}</h3>
    <details><summary>Image details</summary><p>{escape(a["caption"])}</p>
    <p class="meta">{a["platform"]}{escape(version)} · {a["captureDate"]}<br>
    {a["width"]} × {a["height"]} px · PNG · {a["bytes"]:,} bytes<br>
    Credit: {escape(a["credit"])} · {escape(a["rights"])}</p>
    </details><a download href="{a["source"]}" aria-label="Download {escape(a["feature"])} PNG">Download original ↓</a>
  </article>'''

def gallery_group(asset):
    return "Store" if asset["version"] == "Store artwork" else asset["platform"]

gallery = ""
for group in ("Brand", "Android", "iPhone", "Store"):
    cards = [tile(a) for a in assets.values() if gallery_group(a) == group]
    heading = "Store artwork" if group == "Store" else group
    expanded = " open" if group == "Brand" else ""
    gallery += (f'<details class="collection" id="{group.lower()}"{expanded}>'
                f'<summary>{heading} <small>{len(cards)}</small></summary>'
                '<div class="grid">' + "\n".join(cards) + "</div></details>")

copy = release["copy"]
facts = [copy["title"], label, copy["short"], copy["full"], copy["bio"], copy["plans"]]
if review:
    facts.insert(0, notice)
store_links = []
for name, platform in release["platforms"].items():
    facts.extend([name, platform["url"]])
    store_links.append(f'{name} · <a href="{platform["url"]}">{platform["store"]}</a>')
rows = '<tr><th scope="row">Available on</th><td>' + ' &nbsp; / &nbsp; '.join(store_links) + '</td></tr>'
for field, value in release["facts"].items():
    facts.append(f"{field}: {value}")
    rows += f'<tr><th scope="row">{escape(field)}</th><td>{escape(value)}</td></tr>'
platforms = f'<table aria-label="Quiet Sky facts"><tbody>{rows}</tbody></table>'

index = json.dumps(list(assets.values()), ensure_ascii=False, indent=2)
(folder / "manifest.json").write_text(index, encoding="utf8", newline="\n")
captions = io.StringIO()
writer = csv.DictWriter(captions, fieldnames=list(next(iter(assets.values()))))
writer.writeheader()
writer.writerows(assets.values())
with ZipFile(archive, "w") as kit:
    def add(name, data):
        info = ZipInfo(name, (day.year, day.month, day.day, 0, 0, 0))
        info.create_system = 3
        kit.writestr(info, data, compress_type=ZIP_DEFLATED)
    for asset in assets.values():
        path = Path(asset["source"])
        add(path.name, path.read_bytes())
    add("captions.csv", captions.getvalue())
    add("facts.txt", "\n\n".join(facts))
    add("credits-and-usage.txt", (notice + "\n" if review else "") + copy["usage"] + "\nSee captions.csv for each image’s restrictions.")
    add("contact.txt", "Quiet Sky LLC press inquiries\n" + email)
if archive.stat().st_size >= 25_000_000:
    raise ValueError("Archive exceeds 25 MB")

story = Path("Story.html").read_text(encoding="utf8")
nav = story[story.index("<nav"):story.index("</nav>")+6]
nav = nav.replace('<nav class=', '<nav aria-label="Main navigation" class=')
nav = re.sub(r"&amp;utm_source=[^\"]+", "", nav).replace(' aria-current="page"', "")
home = Path("index.html").read_text(encoding="utf8")
footer = home[home.index("<footer"):home.index("</footer>")+9]
footer = footer.replace('href="#', 'href="/#')
def links(html):
    return html.replace("index.html", "/").replace("Story.html", "/Story").replace("Terms.html", "/Terms").replace("Privacy.html", "/Privacy")

def detail(key):
    return '<div class="detail">' + picture(key) + '</div>'

page = Template(Path("tools/press.template").read_text(encoding="utf8")).substitute(
    robots='<meta name="robots" content="noindex,nofollow">' if review else '',
    notice=f'<p class="review">{notice}</p>' if review else '',
    **{k:escape(v) for k,v in copy.items()}, date=label, archive=archive.as_posix(),
    size=f"{archive.stat().st_size/1e6:.2f}", social=assets["social"]["source"],
    social_alt=escape(assets["social"]["alt"]), email=email, mail=mail, masthead=links(nav),
    footer=footer, pair=picture("iphone-sunset", True)+picture("android-home", True),
    widget='<div class="detail">'+picture("widget-sunset")+picture("widget-rain")+"</div>", sunset=detail("iphone-sunset"), receipt=detail("android-privacy"),
    platforms=platforms, gallery=gallery)
Path("press.html").write_text(page, encoding="utf8", newline="\n")
