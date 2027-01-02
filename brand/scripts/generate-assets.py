"""Generate brand derivatives (monochrome and the v1.1 colour set) from the immutable, outlined SVG masters.
Requires Python 3 with defusedxml, Inkscape CLI and ImageMagick 7 (magick).
"""

import concurrent.futures
import subprocess
import tempfile
from pathlib import Path

from defusedxml import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
NS = "{http://www.w3.org/2000/svg}"


def put(path, data):
    p = ROOT / path
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(data, encoding="utf-8")
    return p


def source(name):
    r = ET.parse(ROOT / f"master/encore-{name}.svg", forbid_dtd=True).getroot()
    _, _, w, h = map(float, r.attrib["viewBox"].split())
    p = r.find(NS + "path")
    return p.attrib["d"], w, h


symbol, sw, sh = source("symbol")
wordmark, ww, wh = source("wordmark")


def path(d, fill="#000000", x=0, y=0, scale=1):
    return f'<path fill="{fill}" fill-rule="evenodd" transform="translate({x:.5f} {y:.5f}) scale({scale:.8f})" d="{d}"/>'


def svg(w, h, body):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><title>Encore</title>{body}</svg>\n'


def rect(w, h, c):
    return f'<rect width="{w}" height="{h}" fill="{c}"/>'


def fit(w, h, d, ow, oh, frac=0.85, color="#000000"):
    s = min(w * frac / ow, h * frac / oh)
    return path(d, color, (w - ow * s) / 2, (h - oh * s) / 2, s)


def lockup(kind, fill, word=None):
    # word: optional separate wordmark colour (v1.1 colour lockups); defaults to fill.
    word = word or fill
    if kind == "symbol":
        return svg(sw, sh, path(symbol, fill))
    if kind == "wordmark":
        return svg(ww, wh, path(wordmark, word))
    if kind == "stacked":
        # Exact relative positions from traced approved artwork.
        return svg(805, 1021, path(symbol, fill, 0, 0) + path(wordmark, word, 7, 876))
    # New layout; same outlined symbol and wordmark, no distortion.
    s = 200 / sh
    t = 92 / wh
    mw = sw * s
    w = mw + 36 + ww * t
    return svg(
        round(w, 3),
        200,
        path(symbol, fill, 0, 0, s) + path(wordmark, word, mw + 36, 54, t),
    )


jobs: list[tuple[str, str, int | None, int | None, bool]] = []


def render(svgtext, out, w=None, h=None, opaque=False):
    jobs.append((svgtext, out, w, h, opaque))


def square(n, frac=0.82, fg="#000000", bg=None):
    return svg(
        n, n, (rect(n, n, bg) if bg else "") + fit(n, n, symbol, sw, sh, frac, fg)
    )


for kind in ("symbol", "wordmark", "stacked", "horizontal"):
    for variant, fill in (("black", "#000000"), ("white", "#ffffff")):
        body = lockup(kind, fill)
        put(f"variants/{variant}/encore-{kind}.svg", body)
        # White and black PNGs have transparency, suitable for the opposite background.
        r = ET.fromstring(body, forbid_dtd=True)
        w = float(r.attrib["width"])
        h = float(r.attrib["height"])
        scale = 1200 / max(w, h)
        render(
            body,
            f"variants/{variant}/encore-{kind}.png",
            round(w * scale),
            round(h * scale),
        )
# v1.1 colour set (transparent): amber symbol with cream wordmark for the aubergine
# app background; violet symbol with aubergine wordmark for cream or white; and
# single-colour symbols. Colours match the palette table in README.md.
COLOUR_LOCKUPS = (("on-dark", "#FFB547", "#FCEBD5"), ("on-light", "#6A4BD6", "#1C1029"))
for variant, fill, word in COLOUR_LOCKUPS:
    for kind in ("stacked", "horizontal"):
        body = lockup(kind, fill, word)
        put(f"variants/colour/encore-{kind}-{variant}.svg", body)
        r = ET.fromstring(body, forbid_dtd=True)
        w = float(r.attrib["width"])
        h = float(r.attrib["height"])
        scale = 1200 / max(w, h)
        render(
            body,
            f"variants/colour/encore-{kind}-{variant}.png",
            round(w * scale),
            round(h * scale),
        )
for name, fill in (
    ("amber", "#FFB547"),
    ("violet", "#6A4BD6"),
    ("lavender", "#C3B1FF"),
    ("cream", "#FCEBD5"),
):
    body = lockup("symbol", fill)
    put(f"variants/colour/encore-symbol-{name}.svg", body)
    render(
        body, f"variants/colour/encore-symbol-{name}.png", round(sw * 1200 / sh), 1200
    )
# Light/dark backgrounds (separate from transparent variants).
for theme, fg, bg in (("light", "#000000", "#ffffff"), ("dark", "#ffffff", "#000000")):
    body = square(1024, 0.77, fg, bg)
    put(f"variants/{theme}/encore-icon.svg", body)
    render(body, f"variants/{theme}/encore-icon.png", 1024, 1024)
    body = svg(
        1200,
        1200,
        rect(1200, 1200, bg)
        + path(symbol, fg, 198, 90, 0.999)
        + path(wordmark, fg, 205, 966, 0.999),
    )
    put(f"variants/{theme}/encore-stacked.svg", body)
    render(body, f"variants/{theme}/encore-stacked.png", 1200, 1200)
# Web
put("web/favicon.svg", square(64, 0.90))
put("web/favicon-dark.svg", square(64, 0.90, "#ffffff"))
for n in (16, 32, 48, 180, 192, 512):
    name = {180: "apple-touch-icon.png", 192: "icon-192.png", 512: "icon-512.png"}.get(
        n, f"favicon-{n}.png"
    )
    # Keep small favicon transparent; opaque white backing for Apple/PWA icons.
    render(
        square(n, 0.9 if n < 100 else 0.78, bg=None if n < 100 else "#ffffff"),
        f"web/{name}",
        n,
        n,
    )
render(square(512, 0.50, bg="#ffffff"), "web/icon-maskable-512.png", 512, 512)
put(
    "web/manifest.icons.json",
    """[
  {"src":"/icon-192.png","sizes":"192x192","type":"image/png","purpose":"any"},
  {"src":"/icon-512.png","sizes":"512x512","type":"image/png","purpose":"any"},
  {"src":"/icon-maskable-512.png","sizes":"512x512","type":"image/png","purpose":"maskable"}
]\n""",
)


# Android vector resources. SVG path commands are supported by VectorDrawable.
def vector(dp, view, target, fg):
    k = target / max(sw, sh)
    x = (view - sw * k) / 2
    y = (view - sh * k) / 2
    return f"""<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="{dp}dp" android:height="{dp}dp" android:viewportWidth="{view}" android:viewportHeight="{view}">
    <group android:scaleX="{k:.9f}" android:scaleY="{k:.9f}" android:translateX="{x:.6f}" android:translateY="{y:.6f}">
        <path android:fillColor="{fg}" android:fillType="evenOdd" android:pathData="{symbol}" />
    </group>
</vector>\n"""


res = "android/res"
for name, dp, v, target, fg in (
    ("ic_encore_foreground", 108, 108, 62, "#FF000000"),
    ("ic_encore_monochrome", 108, 108, 62, "#FF000000"),
    ("ic_encore_splash", 288, 288, 180, "#FF000000"),
    ("ic_encore_status", 24, 24, 21, "#FFFFFFFF"),
):
    put(f"{res}/drawable/{name}.xml", vector(dp, v, target, fg))
put(f"{res}/drawable-night/ic_encore_splash.xml", vector(288, 288, 180, "#FFFFFFFF"))
put(
    f"{res}/values/encore_brand_colors.xml",
    """<resources>
    <color name="encore_launcher_background">#FFFFFF</color>
    <color name="encore_splash_background">#FFFFFF</color>
</resources>\n""",
)
put(
    f"{res}/values-night/encore_brand_colors.xml",
    """<resources>
    <color name="encore_launcher_background">#FFFFFF</color>
    <color name="encore_splash_background">#000000</color>
</resources>\n""",
)
for name in ("ic_launcher", "ic_launcher_round"):
    for ver in (26, 33):
        put(
            f"{res}/mipmap-anydpi-v{ver}/{name}.xml",
            f"""<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/encore_launcher_background"/>
    <foreground android:drawable="@drawable/ic_encore_foreground"/>
    {('<monochrome android:drawable="@drawable/ic_encore_monochrome"/>' if ver==33 else '')}
</adaptive-icon>\n""",
        )
for density, factor in (
    ("mdpi", 1),
    ("hdpi", 1.5),
    ("xhdpi", 2),
    ("xxhdpi", 3),
    ("xxxhdpi", 4),
):
    n = int(48 * factor)
    body = svg(
        n,
        n,
        f'<rect width="{n}" height="{n}" rx="{n*.2}" fill="white"/>'
        + fit(n, n, symbol, sw, sh, 0.76),
    )
    render(body, f"{res}/mipmap-{density}/ic_launcher.png", n, n)
    body = svg(
        n,
        n,
        f'<circle cx="{n/2}" cy="{n/2}" r="{n*.5}" fill="white"/>'
        + fit(n, n, symbol, sw, sh, 0.76),
    )
    render(body, f"{res}/mipmap-{density}/ic_launcher_round.png", n, n)
    nn = int(24 * factor)
    render(
        square(nn, 0.875, "#ffffff"),
        f"android/notification-png/{density}/ic_encore_status.png",
        nn,
        nn,
    )
# Previews, not source resources
render(
    square(432, 62 / 108, bg="#ffffff"),
    "android/previews/adaptive-launcher.png",
    432,
    432,
)
render(
    square(288, 180 / 288, bg="#ffffff"), "android/previews/splash-light.png", 288, 288
)
render(
    square(288, 180 / 288, "#ffffff", "#000000"),
    "android/previews/splash-dark.png",
    288,
    288,
)
render(square(512, 0.78, bg="#ffffff"), "android/play-store/app-icon-512.png", 512, 512)
# Marketing social card and Play feature graphic (draft copy, no unapproved colours).
for outfile, w, h in (
    ("marketing/og-image.png", 1200, 630),
    ("android/play-store/feature-graphic-1024x500.png", 1024, 500),
):
    # Quiet concentric groove motif, cropped to frame; readable centred wordmark.
    cx = w * 0.94
    cy = h * 0.55
    grooves = "".join(
        f'<circle cx="{cx}" cy="{cy}" r="{r*h}" fill="none" stroke="#242424" stroke-width="2"/>'
        for r in (0.42, 0.52, 0.62, 0.72, 0.82)
    )
    sc = (w * 0.42) / ww
    body = (
        rect(w, h, "#000000")
        + grooves
        + path(wordmark, "#ffffff", w * 0.12, h * 0.34, sc)
        + f'<text x="{w*.12}" y="{h*.63}" font-family="DejaVu Sans, sans-serif" font-size="{h*.059}" fill="#ffffff">Your music. Your DJ.</text>'
    )
    art = svg(w, h, body)
    put(outfile.replace(".png", ".svg"), art)
    render(art, outfile, w, h, True)


# Source file generation is deterministic; images rendered from approved paths.
def task(job):
    data, out, w, h, opaque = job
    p = ROOT / out
    p.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as t:
        f = Path(t) / "source.svg"
        f.write_text(data)
        cmd = ["inkscape", str(f), "--export-filename=" + str(p)]
        if w:
            cmd.append("--export-width=" + str(w))
        if h:
            cmd.append("--export-height=" + str(h))
        subprocess.run(
            cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE
        )
    if opaque:
        subprocess.run(
            [
                "magick",
                str(p),
                "-alpha",
                "off",
                "-type",
                "TrueColor",
                "PNG24:" + str(p),
            ],
            check=True,
        )


with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
    list(ex.map(task, jobs))
subprocess.run(
    [
        "magick",
        *[str(ROOT / f"web/favicon-{n}.png") for n in (16, 32, 48)],
        str(ROOT / "web/favicon.ico"),
    ],
    check=True,
)
# Google Play app icon uses opaque artwork in a 32-bit RGBA PNG.
p = ROOT / "android/play-store/app-icon-512.png"
subprocess.run(["magick", str(p), "-alpha", "on", "PNG32:" + str(p)], check=True)
print(f"Rendered {len(jobs)} PNGs and favicon.ico")
