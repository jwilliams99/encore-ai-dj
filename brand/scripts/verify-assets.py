from pathlib import Path

from defusedxml import ElementTree as ET
from PIL import IcoImagePlugin, Image

R = Path(__file__).resolve().parents[1]
for f in R.rglob("*.xml"):
    ET.parse(f, forbid_dtd=True)
for f in R.rglob("*.svg"):
    root = ET.parse(f, forbid_dtd=True).getroot()
    assert root is not None, f
    if f.parent.name == "master":
        assert not any(e.tag.endswith(("image", "text")) for e in root.iter()), f


def size(f, expected, mode=None):
    with Image.open(R / f) as im:
        im.load()
        assert im.size == expected, (f, im.size, expected)
        if mode:
            assert im.mode == mode, (f, im.mode)


for n in (16, 32, 48):
    size(f"web/favicon-{n}.png", (n, n))
for icon, n in (
    ("apple-touch-icon", 180),
    ("icon-192", 192),
    ("icon-512", 512),
    ("icon-maskable-512", 512),
):
    size(f"web/{icon}.png", (n, n))
with Image.open(R / "web/favicon.ico") as im:
    assert isinstance(im, IcoImagePlugin.IcoImageFile)
    assert im.ico.sizes() == {(16, 16), (32, 32), (48, 48)}
for density, n in (
    ("mdpi", 48),
    ("hdpi", 72),
    ("xhdpi", 96),
    ("xxhdpi", 144),
    ("xxxhdpi", 192),
):
    for name in ("ic_launcher", "ic_launcher_round"):
        size(f"android/res/mipmap-{density}/{name}.png", (n, n))
    size(f"android/notification-png/{density}/ic_encore_status.png", (n // 2, n // 2))
size("android/play-store/app-icon-512.png", (512, 512), "RGBA")
assert (R / "android/play-store/app-icon-512.png").stat().st_size <= 1024 * 1024
size("android/play-store/feature-graphic-1024x500.png", (1024, 500), "RGB")
size("marketing/og-image.png", (1200, 630), "RGB")
print(
    "PASS: SVG and Android XML well-formed; masters are vector-only; all web, notification, legacy launcher and marketing dimensions and store formats verified."
)
