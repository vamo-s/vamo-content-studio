"""Recursos visuales generados localmente con Pillow (sin servicios externos).

Cada escena = una placa vertical 1080x1920 con fondo degradado, formas
suaves, contador y el titular de la escena. Los subtítulos van aparte (ASS),
en la franja media-baja, para que no se pisen con el titular.
"""
from __future__ import annotations

import hashlib
import os
import random
import re
import textwrap

from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1080, 1920
FONTS = os.path.join(os.path.dirname(__file__), "..", "assets", "fonts")

PALETTES = [  # (fondo arriba, fondo abajo, acento, acento2)
    ((16, 20, 46), (52, 18, 74), (255, 196, 61), (94, 234, 212)),
    ((10, 32, 38), (14, 70, 74), (255, 122, 89), (190, 242, 100)),
    ((28, 16, 16), (92, 30, 40), (255, 214, 102), (129, 140, 248)),
    ((12, 24, 52), (20, 80, 120), (250, 204, 21), (244, 114, 182)),
    ((20, 20, 24), (58, 52, 44), (251, 146, 60), (125, 211, 252)),
]


def font(size: int, weight: str = "Bold") -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(os.path.join(FONTS, f"Poppins-{weight}.ttf"), size)


def palette_for(seed: str):
    h = int(hashlib.sha1(seed.encode()).hexdigest(), 16)
    return PALETTES[h % len(PALETTES)]


def _gradient(top, bottom):
    img = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(img)
    for y in range(H):
        t = y / (H - 1)
        d.line([(0, y), (W, y)], fill=tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return img


def _blobs(img, accent, accent2, rnd: random.Random):
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for i in range(4):
        r = rnd.randint(260, 520)
        cx, cy = rnd.randint(-100, W + 100), rnd.randint(-100, H + 100)
        col = accent if i % 2 == 0 else accent2
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col + (70,))
    layer = layer.filter(ImageFilter.GaussianBlur(140))
    img = Image.alpha_composite(img.convert("RGBA"), layer)
    # rejilla sutil
    grid = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    g = ImageDraw.Draw(grid)
    for x in range(0, W, 90):
        g.line([(x, 0), (x, H)], fill=(255, 255, 255, 10))
    for y in range(0, H, 90):
        g.line([(0, y), (W, y)], fill=(255, 255, 255, 10))
    return Image.alpha_composite(img, grid)


def _fit_headline(text: str, max_w: int, max_lines: int = 3):
    for size in (124, 112, 100, 90, 80, 72, 64):
        f = font(size)
        avg = f.getlength("abcdefghijklmnopqrstuvwxyz") / 26
        width_chars = max(6, int(max_w / avg))
        lines = textwrap.wrap(text, width=width_chars)
        if len(lines) <= max_lines and all(f.getlength(l) <= max_w for l in lines):
            return f, lines
    f = font(64)
    return f, textwrap.wrap(text, width=22)[:max_lines]


def _mark_from(headline: str) -> str:
    m = re.search(r"\d+", headline or "")
    return m.group(0) if m else ""


def scene_card(script: dict, index: int, out_path: str) -> str:
    top, bottom, accent, accent2 = palette_for(script["title"])
    rnd = random.Random(f"{script['title']}-{index}")
    img = _blobs(_gradient(top, bottom), accent, accent2, rnd)
    d = ImageDraw.Draw(img)
    n = len(script["scenes"])
    scene = script["scenes"][index]

    # cabecera: marca + contador
    d.rounded_rectangle([70, 110, 330, 180], radius=35, fill=accent + (255,))
    d.text((200, 145), "VAMO", font=font(40), fill=top, anchor="mm")
    d.text((W - 70, 145), f"{index + 1:02d}/{n:02d}", font=font(40, "Medium"),
           fill=(255, 255, 255, 200), anchor="rm")

    # titular de la escena
    headline = scene.get("headline") or (script["title"] if index == 0 else "")
    if headline:
        f, lines = _fit_headline(headline.upper(), W - 160)
        lh = int(f.size * 1.08)
        y = 380
        bar_h = lh * len(lines)
        d.rectangle([70, y + 8, 82, y + bar_h - 8], fill=accent + (255,))
        for i, line in enumerate(lines):
            d.text((110, y + i * lh), line, font=f, fill=(255, 255, 255, 255))

    # número gigante "fantasma" en el centro: da peso visual sin pisar subtítulos
    mark = scene.get("mark") or _mark_from(headline)
    if mark:
        size = 560
        while size > 160 and font(size).getlength(mark) > W - 200:
            size -= 40
        ghost = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        gd = ImageDraw.Draw(ghost)
        gd.text((W // 2, 1000), mark, font=font(size), anchor="mm",
                fill=accent + (38,), stroke_width=6, stroke_fill=accent + (150,))
        img = Image.alpha_composite(img, ghost)
    d = ImageDraw.Draw(img)
    # franja de apoyo para los subtítulos
    band = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(band).rounded_rectangle([50, 1240, W - 50, 1500], radius=48, fill=(0, 0, 0, 90))
    img = Image.alpha_composite(img, band.filter(ImageFilter.GaussianBlur(6)))
    d = ImageDraw.Draw(img)

    # puntos de progreso
    dot_y = H - 170
    total_w = n * 34
    x0 = (W - total_w) // 2
    for i in range(n):
        c = accent if i <= index else (255, 255, 255)
        a = 255 if i <= index else 70
        d.ellipse([x0 + i * 34, dot_y, x0 + i * 34 + 16, dot_y + 16], fill=c + (a,))

    img.convert("RGB").save(out_path, quality=95)
    return out_path


def thumbnail(script: dict, out_path: str) -> str:
    """Portada (miniatura) para la publicación."""
    top, bottom, accent, accent2 = palette_for(script["title"])
    img = _blobs(_gradient(top, bottom), accent, accent2, random.Random(script["title"]))
    d = ImageDraw.Draw(img)
    f, lines = _fit_headline(script["title"].upper(), W - 160, max_lines=5)
    lh = int(f.size * 1.1)
    y = (H - lh * len(lines)) // 2 - 80
    for i, line in enumerate(lines):
        d.text((W // 2, y + i * lh), line, font=f, fill=(255, 255, 255), anchor="ma")
    d.rounded_rectangle([W // 2 - 130, y - 140, W // 2 + 130, y - 70], radius=35, fill=accent)
    d.text((W // 2, y - 105), "VAMO", font=font(40), fill=top, anchor="mm")
    img.convert("RGB").save(out_path, quality=92)
    return out_path
