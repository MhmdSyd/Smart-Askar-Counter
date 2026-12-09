"""Generate the Android launcher icons + splash screens from mobile/resources/logo-source.jpg.

    pip install pillow numpy scipy
    python mobile/scripts/make_icons.py

Output (committed, copied into the Android project by setup-android.js):
    mobile/resources/android/res/...     launcher icons (legacy, round, adaptive) + colour
    mobile/resources/android/splash/     splash images named <width>x<height>.png
    docs/logo.png                        logo with transparent corners (README)
    web/icon.png, web/icon-192.png       favicon / web icon
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
SRC = os.path.join(ROOT, "mobile", "resources", "logo-source.jpg")
OUT = os.path.join(ROOT, "mobile", "resources", "android")


def load_art():
    """Crop the rounded-square logo out of its white canvas; return (rgb, rgba)."""
    im = Image.open(SRC).convert("RGB")
    a = np.asarray(im).astype(int)
    nonwhite = a.min(axis=2) < 235
    cols = np.where(nonwhite.sum(0) > 50)[0]
    rows = np.where(nonwhite.sum(1) > 50)[0]
    x0, y0 = cols.min(), rows.min()
    side = min(cols.max() - x0, rows.max() - y0) + 1
    crop = im.crop((x0, y0, x0 + side, y0 + side))

    # outside = white area connected to a corner
    whitish = np.asarray(crop).min(axis=2) >= 225
    lab, _ = ndimage.label(whitish)
    corner_labels = {lab[0, 0], lab[0, -1], lab[-1, 0], lab[-1, -1]} - {0}
    outside = np.isin(lab, list(corner_labels))
    alpha = Image.fromarray(((~outside) * 255).astype("uint8"))
    alpha = alpha.filter(ImageFilter.MinFilter(7)).filter(ImageFilter.GaussianBlur(1.5))
    rgba = crop.convert("RGBA")
    rgba.putalpha(alpha)
    return crop, rgba, outside


def fill_outside(crop, outside):
    """Replace the white corners with the nearest logo pixel (for a clean blurred background)."""
    arr = np.asarray(crop).copy()
    # also discard the blended anti-aliased rim, so no light pixels leak into the background
    outside = ndimage.binary_dilation(outside, iterations=14)
    idx = ndimage.distance_transform_edt(outside, return_distances=False, return_indices=True)
    return arr[idx[0], idx[1]]


def main():
    crop, art, outside = load_art()
    side = crop.size[0]
    filled = fill_outside(crop, outside)
    blurred = Image.fromarray(filled).filter(ImageFilter.GaussianBlur(side * 0.08))
    blurred_arr = np.asarray(blurred)
    avg = tuple(int(v) for v in np.asarray(crop)[int(side*.3):int(side*.7), int(side*.05):int(side*.2)].reshape(-1, 3).mean(0))

    # ---- circular crop of the logo content (beads, counter, moon) with a soft edge ----
    r = side * 0.44
    yy, xx = np.mgrid[0:side, 0:side]
    d = np.hypot(xx - side / 2, yy - side / 2)
    feather = side * 0.09
    m = np.clip((r - d) / feather, 0, 1)
    content = Image.fromarray(np.asarray(crop))
    content = content.convert("RGBA")
    content.putalpha(Image.fromarray((m * 255).astype("uint8")))

    res = os.path.join(OUT, "res")
    dens = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
    previews = []
    for name, f in dens.items():
        folder = os.path.join(res, f"mipmap-{name}")
        os.makedirs(folder, exist_ok=True)
        S = int(round(108 * f))                       # adaptive layer size
        L = int(round(48 * f))                        # legacy icon size

        # adaptive foreground: logo circle sized to the 66dp safe zone
        D = int(round(S * 0.70))
        fg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        fg.alpha_composite(content.resize((D, D), Image.LANCZOS) if False else
                           content.crop((int(side/2 - r), int(side/2 - r), int(side/2 + r), int(side/2 + r))).resize((D, D), Image.LANCZOS),
                           ((S - D) // 2, (S - D) // 2))
        fg.save(os.path.join(folder, "ic_launcher_foreground.png"))

        # adaptive background: blurred logo, extended with edge colours
        scale = D / (2 * r)                            # canvas px per art px
        pad = int(np.ceil(S / scale / 2)) + 10
        big = np.pad(blurred_arr, ((pad, pad), (pad, pad), (0, 0)), mode="edge")
        cx = pad + side / 2
        half = S / scale / 2
        bg = Image.fromarray(big).crop((int(cx - half), int(cx - half), int(cx + half), int(cx + half))).resize((S, S), Image.LANCZOS)
        bg.save(os.path.join(folder, "ic_launcher_background.png"))

        # legacy icons
        art.resize((L, L), Image.LANCZOS).save(os.path.join(folder, "ic_launcher.png"))
        circ = Image.new("L", (side, side), 0)
        ImageDraw.Draw(circ).ellipse((0, 0, side - 1, side - 1), fill=255)
        rnd = Image.fromarray(np.asarray(crop)).convert("RGBA")
        rnd.putalpha(circ)
        rnd.resize((L, L), Image.LANCZOS).save(os.path.join(folder, "ic_launcher_round.png"))
        if name == "xxxhdpi":
            comp = bg.copy().convert("RGBA"); comp.alpha_composite(fg); previews.append(comp)

    any26 = os.path.join(res, "mipmap-anydpi-v26"); os.makedirs(any26, exist_ok=True)
    xml = ('<?xml version="1.0" encoding="utf-8"?>\n'
           '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
           '    <background android:drawable="@mipmap/ic_launcher_background"/>\n'
           '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
           '</adaptive-icon>\n')
    for n in ("ic_launcher.xml", "ic_launcher_round.xml"):
        open(os.path.join(any26, n), "w").write(xml)
    vals = os.path.join(res, "values"); os.makedirs(vals, exist_ok=True)
    hexcol = "#%02X%02X%02X" % avg
    open(os.path.join(vals, "ic_launcher_background.xml"), "w").write(
        f'<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">{hexcol}</color>\n</resources>\n')

    # ---- splash screens (same sizes as Capacitor's template) ----
    sp = os.path.join(OUT, "splash"); os.makedirs(sp, exist_ok=True)
    sizes = {(480, 320), (800, 480), (1280, 720), (1600, 960), (1920, 1280),
             (320, 480), (480, 800), (720, 1280), (960, 1600), (1280, 1920)}
    for w, h in sizes:
        canvas = Image.new("RGB", (w, h), avg)
        side_px = int(min(w, h) * 0.46)
        logo = art.resize((side_px, side_px), Image.LANCZOS)
        canvas.paste(logo, ((w - side_px) // 2, (h - side_px) // 2), logo)
        canvas.save(os.path.join(sp, f"{w}x{h}.png"))

    # ---- web + docs ----
    art.resize((512, 512), Image.LANCZOS).save(os.path.join(ROOT, "docs", "logo.png"))
    art.resize((192, 192), Image.LANCZOS).save(os.path.join(ROOT, "web", "icon-192.png"))
    art.resize((64, 64), Image.LANCZOS).save(os.path.join(ROOT, "web", "icon.png"))

    # preview sheet for a quick visual check (not committed)
    sheet = Image.new("RGB", (432 * 3 + 40, 432 + 20), (240, 240, 240))
    comp = previews[0]
    sq = Image.new("L", comp.size, 0); ImageDraw.Draw(sq).rounded_rectangle((0, 0, 431, 431), radius=110, fill=255)
    ci = Image.new("L", comp.size, 0); ImageDraw.Draw(ci).ellipse((0, 0, 431, 431), fill=255)
    for i, mask in enumerate([None, sq, ci]):
        tile = comp.copy()
        if mask: tile.putalpha(mask)
        sheet.paste(tile, (10 + i * 442, 10), tile if mask else None)
    sheet.save("/tmp/icon-preview.png")
    print("background colour", hexcol)


if __name__ == "__main__":
    main()
