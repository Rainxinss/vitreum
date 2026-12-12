#!/usr/bin/env python3
"""
VITREUM — Venetian Stained Glass & Kintsugi Overlay, Outro & Thumbnail Generator
Generates 1920x1080 RGBA transparent PNG overlays, a 1920x1080 Outro Card, and
a high-CTR 1280x720 YouTube Thumbnail (supporting --screenshot / --before-screenshot
to composite real gameplay captures once available).

Aesthetic:
  Obsidian       #0B0F17
  Venetian Gold  #D4AF37
  Kintsugi Glow  #FFD97D
  Warm Ivory     #F6EFE2
  Lead Solder    #2B313E
  Amber Accent   #E59838
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont

YOUTUBE_DIR = Path(r"D:\VITREUM\youtube")
OVERLAYS_DIR = YOUTUBE_DIR / "overlays"
THUMBNAIL_PATH = YOUTUBE_DIR / "VITREUM_Thumbnail.png"

# Palette (RGBA tuples)
OBSIDIAN = (11, 15, 23, 255)
OBSIDIAN_GLASS = (11, 15, 23, 214)
OBSIDIAN_DARK = (8, 11, 18, 232)
GOLD = (212, 175, 55, 255)
GOLD_SOFT = (212, 175, 55, 165)
GOLD_DIM = (142, 111, 30, 220)
KINTSUGI_GLOW = (255, 217, 125, 255)
IVORY = (246, 239, 226, 255)
IVORY_MUTED = (206, 198, 184, 235)
LEAD = (43, 49, 62, 255)
SLATE_LIGHT = (165, 176, 194, 255)
AMBER = (229, 152, 56, 255)
CRIMSON_ALERT = (218, 86, 74, 255)

FONT_DIR = Path(r"C:\Windows\Fonts")


def resolve_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont:
    for name in candidates:
        p = FONT_DIR / name
        if p.exists():
            return ImageFont.truetype(str(p), size=size)
    raise FileNotFoundError(f"None of the fonts found in {FONT_DIR}: {candidates}")


def serif_bold(size: int) -> ImageFont.FreeTypeFont:
    return resolve_font(["georgiab.ttf", "cambriab.ttf", "georgia.ttf"], size)


def serif_regular(size: int) -> ImageFont.FreeTypeFont:
    return resolve_font(["georgia.ttf", "cambria.ttc"], size)


def serif_italic(size: int) -> ImageFont.FreeTypeFont:
    return resolve_font(["georgiai.ttf", "cambriai.ttf", "georgia.ttf"], size)


def sans_bold(size: int) -> ImageFont.FreeTypeFont:
    return resolve_font(["segoeuib.ttf", "seguisb.ttf", "segoeui.ttf"], size)


def sans_regular(size: int) -> ImageFont.FreeTypeFont:
    return resolve_font(["seguisb.ttf", "segoeui.ttf", "segoeuisl.ttf"], size)


def text_size(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont) -> tuple[int, int]:
    bbox = draw.textbbox((0, 0), text, font=font)
    return bbox[2] - bbox[0], bbox[3] - bbox[1]


def draw_tracked_text(
    draw: ImageDraw.ImageDraw,
    xy: tuple[float, float],
    text: str,
    font: ImageFont.FreeTypeFont,
    fill: tuple[int, int, int, int],
    tracking: float = 0.0,
    shadow: bool = True,
    shadow_offset: tuple[int, int] = (2, 2),
    shadow_color: tuple[int, int, int, int] = (4, 6, 10, 210),
) -> float:
    x, y = xy
    if tracking == 0.0:
        if shadow:
            draw.text((x + shadow_offset[0], y + shadow_offset[1]), text, font=font, fill=shadow_color)
        draw.text((x, y), text, font=font, fill=fill)
        w, _ = text_size(draw, text, font)
        return w

    cur_x = x
    for idx, ch in enumerate(text):
        if shadow:
            draw.text((cur_x + shadow_offset[0], y + shadow_offset[1]), ch, font=font, fill=shadow_color)
        draw.text((cur_x, y), ch, font=font, fill=fill)
        cw = font.getlength(ch)
        cur_x += cw + (tracking if idx < len(text) - 1 else 0.0)
    return cur_x - x


def measure_tracked_text(text: str, font: ImageFont.FreeTypeFont, tracking: float = 0.0) -> float:
    if not text:
        return 0.0
    if tracking == 0.0:
        return float(font.getlength(text))
    return sum(float(font.getlength(ch)) for ch in text) + tracking * (len(text) - 1)


def draw_diamond(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    r: float,
    fill: tuple[int, int, int, int],
    outline: tuple[int, int, int, int] | None = None,
) -> None:
    pts = [(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)]
    draw.polygon(pts, fill=fill, outline=outline)


def draw_kintsugi_vein(
    canvas: Image.Image,
    points: list[tuple[float, float]],
    core_width: int = 2,
    glow_width: int = 8,
    glow_alpha: int = 130,
) -> None:
    """Draw a glowing molten Kintsugi gold vein onto an RGBA canvas."""
    glow_layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow_layer)
    gd.line(points, fill=(GOLD[0], GOLD[1], GOLD[2], glow_alpha), width=glow_width, joint="curve")
    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(radius=4))
    canvas.alpha_composite(glow_layer)

    d = ImageDraw.Draw(canvas)
    d.line(points, fill=GOLD, width=max(2, core_width + 1), joint="curve")
    d.line(points, fill=KINTSUGI_GLOW, width=core_width, joint="curve")


def draw_venetian_plaque(
    canvas: Image.Image,
    box: tuple[int, int, int, int],
    accent_color: tuple[int, int, int, int] = GOLD,
    bg_alpha: int = 216,
    with_kintsugi: bool = True,
    left_bar: bool = True,
) -> None:
    """Draw a Venetian obsidian glass plaque with soft shadow, gold double-fillet border & Kintsugi seam."""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0

    # Soft drop shadow
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([x0 + 4, y0 + 8, x1 + 6, y1 + 12], radius=8, fill=(0, 0, 0, 155))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=12))
    canvas.alpha_composite(shadow)

    # Subtle vertical obsidian gradient inside plaque
    grad_arr = np.zeros((h, w, 4), dtype=np.uint8)
    t = np.linspace(0.0, 1.0, h)[:, None]
    grad_arr[:, :, 0] = (18 - 8 * t).astype(np.uint8)
    grad_arr[:, :, 1] = (23 - 9 * t).astype(np.uint8)
    grad_arr[:, :, 2] = (34 - 13 * t).astype(np.uint8)
    grad_arr[:, :, 3] = int(bg_alpha)
    grad_img = Image.fromarray(grad_arr, mode="RGBA")

    mask = Image.new("L", (w, h), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([0, 0, w - 1, h - 1], radius=8, fill=255)
    plaque_layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    plaque_layer.paste(grad_img, (x0, y0), mask)
    canvas.alpha_composite(plaque_layer)

    d = ImageDraw.Draw(canvas)
    # Outer accent border + subtle inner hairline
    d.rounded_rectangle([x0, y0, x1, y1], radius=8, outline=accent_color, width=2)
    d.rounded_rectangle(
        [x0 + 5, y0 + 5, x1 - 5, y1 - 5],
        radius=5,
        outline=(accent_color[0], accent_color[1], accent_color[2], 90),
        width=1,
    )

    if left_bar:
        d.rectangle([x0 + 2, y0 + 10, x0 + 8, y1 - 10], fill=accent_color)

    # Corner gold diamonds
    for cx, cy in [(x0 + 14, y0 + 14), (x1 - 14, y0 + 14), (x0 + 14, y1 - 14), (x1 - 14, y1 - 14)]:
        draw_diamond(d, cx, cy, 3.5, fill=(accent_color[0], accent_color[1], accent_color[2], 190))

    if with_kintsugi:
        vein = [
            (x1 - 78, y0 + 2),
            (x1 - 56, y0 + 18),
            (x1 - 62, y0 + 34),
            (x1 - 36, y0 + 52),
            (x1 - 4, y0 + 62),
        ]
        # Keep vein strictly inside plaque height
        clamped = [(px, min(y1 - 4, py)) for px, py in vein]
        draw_kintsugi_vein(canvas, clamped, core_width=1, glow_width=5, glow_alpha=95)


def draw_speaker_icon(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    size: float,
    color: tuple[int, int, int, int],
    muted: bool,
) -> None:
    """Crisp geometric vector speaker icon (zero emoji font dependency)."""
    s = size
    # Speaker body trapezoid + box
    body = [
        (cx - s * 0.55, cy - s * 0.22),
        (cx - s * 0.22, cy - s * 0.22),
        (cx + s * 0.14, cy - s * 0.50),
        (cx + s * 0.14, cy + s * 0.50),
        (cx - s * 0.22, cy + s * 0.22),
        (cx - s * 0.55, cy + s * 0.22),
    ]
    draw.polygon(body, fill=color)

    if muted:
        # Crisp X on the right of speaker
        x0, x1 = cx + s * 0.28, cx + s * 0.70
        y0, y1 = cy - s * 0.24, cy + s * 0.24
        draw.line([(x0, y0), (x1, y1)], fill=CRIMSON_ALERT, width=max(3, int(s * 0.11)))
        draw.line([(x0, y1), (x1, y0)], fill=CRIMSON_ALERT, width=max(3, int(s * 0.11)))
    else:
        # 2 crisp curved golden sound arcs
        for mult, width_f in [(0.36, 0.085), (0.62, 0.085)]:
            r = s * mult
            box = [cx + s * 0.08 - r, cy - r, cx + s * 0.08 + r, cy + r]
            draw.arc(box, start=-48, end=48, fill=KINTSUGI_GLOW, width=max(3, int(s * width_f)))


def generate_stage_lower_third(
    stage_num: str,
    headline: str,
    subtitle: str,
    accent: tuple[int, int, int, int],
    out_path: Path,
) -> dict[str, Any]:
    """1920x1080 transparent RGBA lower-third/upper-left stage card safely above y=900."""
    img = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    f_eyebrow = sans_bold(19)
    f_title = serif_bold(34)
    f_sub = sans_regular(22)

    eyebrow = f"CHAPTER 0{stage_num}  ·  VITREUM DEVLOG"
    title_w = measure_tracked_text(headline, f_title, tracking=1.6)
    sub_w = measure_tracked_text(subtitle, f_sub, tracking=0.4)
    content_w = int(max(title_w, sub_w, 560))

    x0 = 64
    y0 = 64
    pad_left = 104
    pad_right = 56
    box_w = min(1790, content_w + pad_left + pad_right)
    box_h = 136
    x1 = x0 + box_w
    y1 = y0 + box_h

    draw_venetian_plaque(img, (x0, y0, x1, y1), accent_color=accent, bg_alpha=220, with_kintsugi=True)
    d = ImageDraw.Draw(img)

    # Roman/stage diamond emblem on left
    emblem_cx, emblem_cy = x0 + 54, y0 + box_h // 2
    draw_diamond(d, emblem_cx, emblem_cy, 30, fill=(20, 26, 38, 255), outline=accent)
    draw_diamond(d, emblem_cx, emblem_cy, 24, fill=(11, 15, 23, 255), outline=(accent[0], accent[1], accent[2], 140))
    f_num = serif_bold(26)
    nw, nh = text_size(d, stage_num, f_num)
    d.text((emblem_cx - nw / 2, emblem_cy - nh / 2 - 3), stage_num, font=f_num, fill=KINTSUGI_GLOW)

    tx = x0 + pad_left
    draw_tracked_text(d, (tx, y0 + 18), eyebrow, f_eyebrow, accent, tracking=2.2, shadow=False)
    draw_tracked_text(d, (tx, y0 + 45), headline, f_title, IVORY, tracking=1.6)

    # Fine gold divider line under headline
    d.line([(tx, y0 + 91), (tx + min(content_w, 540), y0 + 91)], fill=(accent[0], accent[1], accent[2], 150), width=1)
    draw_tracked_text(d, (tx, y0 + 99), subtitle, f_sub, IVORY_MUTED, tracking=0.4, shadow=False)

    img.save(out_path, "PNG")
    return {"path": str(out_path), "size": list(img.size), "mode": img.mode, "label": headline}


def generate_ai_alliance_card(out_path: Path) -> dict[str, Any]:
    """3 AI ALLIANCE badge card (positioned on left safe-zone, y=156..676)."""
    img = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    x0, y0, x1, y1 = 64, 156, 804, 676

    draw_venetian_plaque(img, (x0, y0, x1, y1), accent_color=GOLD, bg_alpha=226, with_kintsugi=True)
    d = ImageDraw.Draw(img)

    f_eyebrow = sans_bold(18)
    f_head = serif_bold(32)
    f_name = sans_bold(25)
    f_role = sans_bold(19)
    f_detail = sans_regular(18)

    draw_tracked_text(d, (x0 + 34, y0 + 22), "MULTI-AGENT ARCHITECTURE", f_eyebrow, GOLD, tracking=2.5, shadow=False)
    draw_tracked_text(d, (x0 + 34, y0 + 48), "3 AI ALLIANCE", f_head, IVORY, tracking=2.0)
    d.line([(x0 + 34, y0 + 94), (x1 - 34, y0 + 94)], fill=GOLD_SOFT, width=2)

    members = [
        (
            "CLAUDE FABLE 5.2",
            "Chief Game Designer & Game Feel Director",
            "48×27 Stained-Glass Architecture  ·  6 Handcrafted Levels",
            GOLD,
        ),
        (
            "GPT-6.3 ASTRA",
            "Heavy Core Engineering & Live Tone.js Audio",
            "Deterministic 60Hz Glass/Gravity Physics  ·  Replay & 1080p60 Capture",
            KINTSUGI_GLOW,
        ),
        (
            "GEMINI 4 CARBON",
            "Art Director & Custom GLSL Shaders",
            "Venetian Glass  ·  Molten Kintsugi  ·  Amber Trap  ·  Voronoi VFX",
            AMBER,
        ),
    ]

    cur_y = y0 + 114
    for idx, (name, role, detail, col) in enumerate(members):
        draw_diamond(d, x0 + 52, cur_y + 34, 11, fill=col, outline=IVORY)
        draw_tracked_text(d, (x0 + 82, cur_y + 2), name, f_name, col, tracking=1.4)
        draw_tracked_text(d, (x0 + 82, cur_y + 36), role, f_role, IVORY, tracking=0.3, shadow=False)
        draw_tracked_text(d, (x0 + 82, cur_y + 64), detail, f_detail, IVORY_MUTED, tracking=0.2, shadow=False)
        if idx < len(members) - 1:
            d.line([(x0 + 82, cur_y + 106), (x1 - 36, cur_y + 106)], fill=(212, 175, 55, 65), width=1)
        cur_y += 126

    img.save(out_path, "PNG")
    return {"path": str(out_path), "size": list(img.size), "mode": img.mode, "label": "3 AI ALLIANCE"}


def generate_split_screen_labels(
    combined_path: Path,
    before_path: Path,
    after_path: Path,
) -> list[dict[str, Any]]:
    """Top-left 'BEFORE: GREYBOX' and top-right 'AFTER: STAINED GLASS' overlays."""
    results: list[dict[str, Any]] = []

    # BEFORE overlay
    before_img = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    draw_venetian_plaque(before_img, (64, 52, 468, 126), accent_color=SLATE_LIGHT, bg_alpha=215, with_kintsugi=False)
    bd = ImageDraw.Draw(before_img)
    f_lbl = sans_bold(26)
    b_txt = "BEFORE: GREYBOX"
    bw = measure_tracked_text(b_txt, f_lbl, tracking=1.6)
    draw_tracked_text(bd, (64 + (404 - bw) / 2 + 4, 72), b_txt, f_lbl, IVORY, tracking=1.6)
    before_img.save(before_path, "PNG")
    results.append({"path": str(before_path), "size": list(before_img.size), "mode": before_img.mode, "label": b_txt})

    # AFTER overlay
    after_img = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    draw_venetian_plaque(after_img, (1376, 52, 1856, 126), accent_color=GOLD, bg_alpha=225, with_kintsugi=True)
    ad = ImageDraw.Draw(after_img)
    a_txt = "AFTER: STAINED GLASS"
    aw = measure_tracked_text(a_txt, f_lbl, tracking=1.6)
    draw_tracked_text(ad, (1376 + (480 - aw) / 2 + 4, 72), a_txt, f_lbl, KINTSUGI_GLOW, tracking=1.6)
    after_img.save(after_path, "PNG")
    results.append({"path": str(after_path), "size": list(after_img.size), "mode": after_img.mode, "label": a_txt})

    # Combined split labels
    comb = Image.alpha_composite(before_img, after_img)
    comb.save(combined_path, "PNG")
    results.append({"path": str(combined_path), "size": list(comb.size), "mode": comb.mode, "label": "BEFORE: GREYBOX | AFTER: STAINED GLASS"})
    return results


def generate_audio_indicators(muted_path: Path, on_path: Path, legend_path: Path) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    f_main = sans_bold(28)
    f_sub = sans_regular(19)

    # SOUND OFF (top-center alert plaque)
    m_img = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    bx0, by0, bx1, by1 = 710, 52, 1210, 146
    draw_venetian_plaque(m_img, (bx0, by0, bx1, by1), accent_color=CRIMSON_ALERT, bg_alpha=230, with_kintsugi=False)
    md = ImageDraw.Draw(m_img)
    draw_speaker_icon(md, bx0 + 62, (by0 + by1) / 2, 42, SLATE_LIGHT, muted=True)
    draw_tracked_text(md, (bx0 + 114, by0 + 20), "SOUND OFF", f_main, IVORY, tracking=2.2)
    draw_tracked_text(md, (bx0 + 114, by0 + 57), "MUTE TEST  ·  RAW VISUALS ONLY", f_sub, CRIMSON_ALERT, tracking=1.2, shadow=False)
    m_img.save(muted_path, "PNG")
    results.append({"path": str(muted_path), "size": list(m_img.size), "mode": m_img.mode, "label": "SOUND OFF"})

    # SOUND ON (top-center glowing Venetian gold plaque)
    o_img = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    ox0, oy0, ox1, oy1 = 520, 52, 1400, 146
    draw_venetian_plaque(o_img, (ox0, oy0, ox1, oy1), accent_color=GOLD, bg_alpha=232, with_kintsugi=True)
    od = ImageDraw.Draw(o_img)
    draw_speaker_icon(od, ox0 + 62, (oy0 + oy1) / 2, 42, KINTSUGI_GLOW, muted=False)
    draw_tracked_text(od, (ox0 + 114, oy0 + 20), "SOUND ON  ·  PROCEDURAL SFX", f_main, KINTSUGI_GLOW, tracking=2.0)
    draw_tracked_text(od, (ox0 + 114, oy0 + 57), "TONE.JS GLASS, WATER & PIPE ORGAN  ·  50ms (3-TICK) HIT-STOP", f_sub, IVORY, tracking=0.8, shadow=False)
    o_img.save(on_path, "PNG")
    results.append({"path": str(on_path), "size": list(o_img.size), "mode": o_img.mode, "label": "SOUND ON"})

    # Compact SOUND OFF / SOUND ON indicator badge
    l_img = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    lx0, ly0, lx1, ly1 = 720, 52, 1200, 118
    draw_venetian_plaque(l_img, (lx0, ly0, lx1, ly1), accent_color=GOLD, bg_alpha=224, with_kintsugi=False, left_bar=False)
    ld = ImageDraw.Draw(l_img)
    f_cmp = sans_bold(22)
    draw_tracked_text(ld, (lx0 + 44, ly0 + 19), "SOUND OFF", f_cmp, SLATE_LIGHT, tracking=1.4)
    draw_tracked_text(ld, (lx0 + 226, ly0 + 19), "/", f_cmp, GOLD, tracking=0.0)
    draw_tracked_text(ld, (lx0 + 266, ly0 + 19), "SOUND ON", f_cmp, KINTSUGI_GLOW, tracking=1.4)
    l_img.save(legend_path, "PNG")
    results.append({"path": str(legend_path), "size": list(l_img.size), "mode": l_img.mode, "label": "SOUND OFF / SOUND ON"})

    return results


def generate_cold_open_and_title_overlays() -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []

    # 1. Cold Open Hook ("3 AIs · 1 GAME FROM SCRATCH")
    hook_path = OVERLAYS_DIR / "cold_open_hook.png"
    img = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    f_hook = serif_bold(46)
    txt = "3 AIs  ·  1 GAME FROM SCRATCH"
    tw = measure_tracked_text(txt, f_hook, tracking=3.0)
    cx = 960
    bx0, by0 = int(cx - tw / 2 - 58), 104
    bx1, by1 = int(cx + tw / 2 + 58), 208
    draw_venetian_plaque(img, (bx0, by0, bx1, by1), accent_color=GOLD, bg_alpha=218, with_kintsugi=True, left_bar=False)
    d = ImageDraw.Draw(img)
    draw_tracked_text(d, (cx - tw / 2, by0 + 24), txt, f_hook, IVORY, tracking=3.0)
    img.save(hook_path, "PNG")
    results.append({"path": str(hook_path), "size": list(img.size), "mode": img.mode, "label": txt})

    # 2. Raw Greybox badge
    gb_path = OVERLAYS_DIR / "cold_open_greybox_badge.png"
    gb = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    draw_venetian_plaque(gb, (64, 58, 474, 130), accent_color=SLATE_LIGHT, bg_alpha=215, with_kintsugi=False)
    gd = ImageDraw.Draw(gb)
    draw_tracked_text(gd, (96, 78), "START: RAW GREYBOX", sans_bold(25), IVORY, tracking=1.8)
    gb.save(gb_path, "PNG")
    results.append({"path": str(gb_path), "size": list(gb.size), "mode": gb.mode, "label": "START: RAW GREYBOX"})

    # 3. VITREUM Title Crest
    title_path = OVERLAYS_DIR / "title_vitreum.png"
    ti = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    bx0, by0, bx1, by1 = 540, 56, 1380, 212
    draw_venetian_plaque(ti, (bx0, by0, bx1, by1), accent_color=GOLD, bg_alpha=215, with_kintsugi=True, left_bar=False)
    td = ImageDraw.Draw(ti)
    f_big = serif_bold(64)
    f_tag = sans_regular(23)
    t_main = "VITREUM"
    t_sub = "STAINED GLASS  ·  KINTSUGI  ·  AMBER TIME-TRAP"
    w_main = measure_tracked_text(t_main, f_big, tracking=10.0)
    w_sub = measure_tracked_text(t_sub, f_tag, tracking=2.6)
    draw_tracked_text(td, (960 - w_main / 2, by0 + 22), t_main, f_big, KINTSUGI_GLOW, tracking=10.0)
    td.line([(960 - 260, by0 + 104), (960 + 260, by0 + 104)], fill=GOLD_SOFT, width=2)
    draw_tracked_text(td, (960 - w_sub / 2, by0 + 118), t_sub, f_tag, IVORY, tracking=2.6, shadow=False)
    ti.save(title_path, "PNG")
    results.append({"path": str(title_path), "size": list(ti.size), "mode": ti.mode, "label": "VITREUM Title Crest"})

    return results


def render_stained_glass_mosaic(
    width: int,
    height: int,
    seed: int = 42,
    num_cells: int = 95,
    center_vignette: float = 0.72,
    gold_seam_ratio: float = 0.28,
) -> Image.Image:
    """
    Procedural Venetian stained-glass Voronoi mosaic with leaded solder seams,
    glowing Kintsugi gold fracture lines, and radial cathedral light falloff.
    """
    rng = np.random.default_rng(seed)

    # Compute Voronoi at half-res for speed & clean anti-aliased upscale
    sw, sh = width // 2, height // 2
    # Radial + scattered cell seeds to evoke a Venetian cathedral rose window
    pts_x = rng.uniform(0, sw, num_cells)
    pts_y = rng.uniform(0, sh, num_cells)
    ring_n = 18
    angles = np.linspace(0, 2 * math.pi, ring_n, endpoint=False)
    pts_x[:ring_n] = sw * 0.5 + np.cos(angles) * (sh * 0.34)
    pts_y[:ring_n] = sh * 0.5 + np.sin(angles) * (sh * 0.34)
    pts_x[ring_n : ring_n + 10] = sw * 0.5 + np.cos(angles[:10] * 1.8) * (sh * 0.16)
    pts_y[ring_n : ring_n + 10] = sh * 0.5 + np.sin(angles[:10] * 1.8) * (sh * 0.16)

    yy, xx = np.mgrid[0:sh, 0:sw].astype(np.float32)
    # Chunked nearest & second-nearest distance for Voronoi edges
    d1 = np.full((sh, sw), 1e12, dtype=np.float32)
    d2 = np.full((sh, sw), 1e12, dtype=np.float32)
    idx1 = np.zeros((sh, sw), dtype=np.int32)

    for i in range(num_cells):
        dist = (xx - pts_x[i]) ** 2 + (yy - pts_y[i]) ** 2
        closer = dist < d1
        d2 = np.where(closer, d1, np.minimum(d2, dist))
        d1 = np.where(closer, dist, d1)
        idx1 = np.where(closer, i, idx1)

    edge_dist = np.sqrt(d2) - np.sqrt(d1)

    # Venetian jewel glass palette (RGB)
    jewels = np.array(
        [
            [20, 56, 118],   # Venetian Sapphire
            [18, 92, 78],    # Murano Emerald
            [128, 28, 48],   # Venetian Ruby
            [196, 128, 32],  # Amber Gold
            [72, 36, 108],   # Cathedral Amethyst
            [24, 78, 124],   # Lagoon Teal
            [156, 84, 24],   # Burnt Ochre
            [28, 38, 62],    # Deep Night Glass
        ],
        dtype=np.float32,
    )
    cell_colors = jewels[rng.integers(0, len(jewels), size=num_cells)]
    # Add internal glass refraction brightness variation per cell
    cell_gain = rng.uniform(0.68, 1.25, size=(num_cells, 1)).astype(np.float32)
    cell_colors = np.clip(cell_colors * cell_gain, 0, 255)

    img_arr = cell_colors[idx1]

    # Subtle diagonal cathedral light shimmer across facets
    shimmer = 0.78 + 0.36 * np.sin((xx * 0.012 + yy * 0.018) + (idx1 * 0.7))
    img_arr = np.clip(img_arr * shimmer[:, :, None], 0, 255)

    # Radial dark obsidian vignette for typography legibility
    nx = (xx - sw * 0.5) / (sw * 0.52)
    ny = (yy - sh * 0.5) / (sh * 0.52)
    rad = np.sqrt(nx * nx + ny * ny)
    vignette = np.clip(1.0 - center_vignette * np.exp(-((rad / 0.62) ** 2)), 0.14, 1.0)
    outer_dark = np.clip(1.18 - 0.68 * (rad ** 1.35), 0.16, 1.0)
    img_arr = img_arr * (vignette * outer_dark)[:, :, None]

    # Lead solder borders + golden Kintsugi seams on selected cell edges
    is_edge = edge_dist < 2.2
    gold_cells = rng.random(num_cells) < gold_seam_ratio
    is_gold_edge = (edge_dist < 2.6) & gold_cells[idx1]

    img_arr[is_edge] = np.array([14, 17, 24], dtype=np.float32)
    img_arr[is_gold_edge] = np.array([228, 186, 68], dtype=np.float32)
    core_gold = (edge_dist < 1.15) & gold_cells[idx1]
    img_arr[core_gold] = np.array([255, 224, 140], dtype=np.float32)

    base = Image.fromarray(np.clip(img_arr, 0, 255).astype(np.uint8), mode="RGB")
    base = base.resize((width, height), Image.Resampling.BICUBIC)

    # Add soft golden bloom on Kintsugi seams
    gold_mask = Image.fromarray((is_gold_edge.astype(np.uint8) * 255), mode="L").resize((width, height), Image.Resampling.BILINEAR)
    gold_glow = Image.new("RGB", (width, height), (212, 175, 55))
    glow_layer = Image.composite(gold_glow, Image.new("RGB", (width, height), (0, 0, 0)), gold_mask)
    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(radius=10))
    base = ImageChops.add(base, ImageEnhance.Brightness(glow_layer).enhance(0.65))
    return base


def generate_outro_card(out_path: Path) -> dict[str, Any]:
    """1920x1080 Venetian Stained Glass & Kintsugi Outro Card."""
    bg = render_stained_glass_mosaic(1920, 1080, seed=108, num_cells=110, center_vignette=0.84, gold_seam_ratio=0.35)
    canvas = bg.convert("RGBA")

    # Dark center cathedral medallion frame (leaves clean YouTube end-screen space at bottom-left/right)
    cx, cy = 960, 470
    draw_venetian_plaque(canvas, (350, 170, 1570, 650), accent_color=GOLD, bg_alpha=214, with_kintsugi=True, left_bar=False)
    d = ImageDraw.Draw(canvas)

    # Top decorative gold crest
    d.line([(620, 222), (915, 222)], fill=GOLD_SOFT, width=2)
    d.line([(1005, 222), (1300, 222)], fill=GOLD_SOFT, width=2)
    draw_diamond(d, 960, 222, 11, fill=KINTSUGI_GLOW, outline=GOLD)

    f_eyebrow = sans_bold(22)
    f_title = serif_bold(116)
    f_tagline = serif_italic(38)
    f_team = sans_bold(24)
    f_cta = sans_regular(26)

    t_eye = "BUILT COMPLETELY FROM SCRATCH"
    w_eye = measure_tracked_text(t_eye, f_eyebrow, tracking=4.5)
    draw_tracked_text(d, (cx - w_eye / 2, 248), t_eye, f_eyebrow, GOLD, tracking=4.5, shadow=False)

    t_main = "VITREUM"
    w_main = measure_tracked_text(t_main, f_title, tracking=16.0)
    draw_tracked_text(d, (cx - w_main / 2, 286), t_main, f_title, KINTSUGI_GLOW, tracking=16.0, shadow_offset=(4, 5))

    t_tag = "3 AIs. Zero Premade Assets. One Shattered World."
    w_tag = measure_tracked_text(t_tag, f_tagline, tracking=1.2)
    draw_tracked_text(d, (cx - w_tag / 2, 434), t_tag, f_tagline, IVORY, tracking=1.2)

    d.line([(520, 502), (1400, 502)], fill=GOLD_SOFT, width=2)

    t_team = "CLAUDE FABLE 5.2   ·   GPT-6.3 ASTRA   ·   GEMINI 4 CARBON"
    w_team = measure_tracked_text(t_team, f_team, tracking=2.4)
    draw_tracked_text(d, (cx - w_team / 2, 526), t_team, f_team, GOLD, tracking=2.4, shadow=False)

    t_cta = "Which stage surprised you the most? Drop a comment below."
    w_cta = measure_tracked_text(t_cta, f_cta, tracking=0.8)
    draw_tracked_text(d, (cx - w_cta / 2, 580), t_cta, f_cta, IVORY_MUTED, tracking=0.8, shadow=False)

    # Subtle bottom-center diamond flourish
    draw_diamond(d, 960, 720, 8, fill=GOLD, outline=KINTSUGI_GLOW)

    final_rgb = canvas.convert("RGB")
    final_rgb.save(out_path, "PNG", optimize=True)
    return {"path": str(out_path), "size": list(final_rgb.size), "mode": final_rgb.mode, "label": "VITREUM Outro Card"}


def render_greybox_left_half(width: int, height: int) -> Image.Image:
    """Stylized architectural monochrome greybox wireframe cathedral scene for thumbnail BEFORE side."""
    arr = np.zeros((height, width, 3), dtype=np.uint8)
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
    # Cool concrete studio gradient
    grad = 42.0 + 38.0 * (1.0 - yy / height) + 18.0 * (xx / width)
    arr[:, :, 0] = np.clip(grad * 0.90, 0, 255).astype(np.uint8)
    arr[:, :, 1] = np.clip(grad * 0.95, 0, 255).astype(np.uint8)
    arr[:, :, 2] = np.clip(grad * 1.06, 0, 255).astype(np.uint8)

    img = Image.fromarray(arr, mode="RGB")
    d = ImageDraw.Draw(img)

    # Perspective wireframe grid floor & walls
    vp_x, vp_y = width * 0.42, height * 0.46
    for i in range(-10, 18):
        d.line([(i * 95, height), (vp_x, vp_y)], fill=(96, 106, 122), width=1)
    for y in [340, 380, 430, 495, 575, 670]:
        d.line([(0, y), (width, y)], fill=(86, 95, 110), width=1)

    # Untextured greybox blocks & slicing plane wireframe
    blocks = [
        (55, 220, 255, 590, (118, 125, 136), (146, 154, 166)),
        (275, 280, 455, 560, (100, 108, 120), (132, 140, 152)),
        (135, 110, 360, 210, (132, 139, 150), (165, 173, 184)),
        (468, 195, 640, 520, (92, 100, 112), (124, 132, 144)),
    ]
    for x0, y0, x1, y1, fill_c, edge_c in blocks:
        d.rectangle([x0, y0, x1, y1], fill=fill_c, outline=edge_c, width=2)
        d.line([(x0, y0), (x1, y1)], fill=(82, 90, 102), width=1)
        d.line([(x1, y0), (x0, y1)], fill=(82, 90, 102), width=1)

    # Raw cyan placeholder water stream line & slice cut dashed guide
    d.line([(160, 180), (350, 340), (350, 590)], fill=(120, 182, 224), width=10)
    d.line([(70, 420), (540, 255)], fill=(235, 240, 248), width=3)

    return img


def fit_cover(img: Image.Image, target_w: int, target_h: int) -> Image.Image:
    src_w, src_h = img.size
    scale = max(target_w / src_w, target_h / src_h)
    nw, nh = int(round(src_w * scale)), int(round(src_h * scale))
    resized = img.resize((nw, nh), Image.Resampling.LANCZOS)
    x0 = (nw - target_w) // 2
    y0 = (nh - target_h) // 2
    return resized.crop((x0, y0, x0 + target_w, y0 + target_h))


def generate_thumbnail(
    out_path: Path,
    screenshot_path: Path | None = None,
    before_screenshot_path: Path | None = None,
) -> dict[str, Any]:
    """
    1280x720 High-CTR YouTube Thumbnail:
    Diagonal molten Kintsugi gold split between BEFORE (Greybox) and AFTER (Venetian Stained Glass).
    Supports --screenshot (real gameplay capture on right/after) and --before-screenshot (optional left/before).
    """
    W, H = 1280, 720

    # Left (BEFORE) layer
    if before_screenshot_path and before_screenshot_path.exists():
        left_bg = fit_cover(Image.open(before_screenshot_path).convert("RGB"), W, H)
        left_bg = ImageEnhance.Color(left_bg).enhance(0.20)
        left_bg = ImageEnhance.Contrast(left_bg).enhance(1.12)
    else:
        left_bg = render_greybox_left_half(W, H)

    # Right (AFTER) layer
    if screenshot_path and screenshot_path.exists():
        right_bg = fit_cover(Image.open(screenshot_path).convert("RGB"), W, H)
        right_bg = ImageEnhance.Color(right_bg).enhance(1.18)
        right_bg = ImageEnhance.Contrast(right_bg).enhance(1.10)
    else:
        right_bg = render_stained_glass_mosaic(W, H, seed=77, num_cells=86, center_vignette=0.18, gold_seam_ratio=0.42)
        right_bg = ImageEnhance.Color(right_bg).enhance(1.28)
        right_bg = ImageEnhance.Brightness(right_bg).enhance(1.15)

    # Jagged diagonal Kintsugi crack line from top-right-of-center to bottom-left-of-center
    crack_pts = [
        (715, 0),
        (692, 95),
        (706, 170),
        (664, 265),
        (676, 355),
        (628, 455),
        (642, 540),
        (590, 645),
        (572, 720),
    ]

    # Mask: left side = 0, right side = 255
    split_mask = Image.new("L", (W, H), 0)
    md = ImageDraw.Draw(split_mask)
    right_poly = crack_pts + [(W, H), (W, 0)]
    md.polygon(right_poly, fill=255)

    comp = Image.composite(right_bg, left_bg, split_mask).convert("RGBA")

    # Add dramatic bottom gradient scrim for bold high-CTR text legibility
    scrim = np.zeros((H, W, 4), dtype=np.uint8)
    yy = np.linspace(0.0, 1.0, H)[:, None]
    alpha_scrim = np.clip((yy - 0.36) / 0.64, 0.0, 1.0) ** 1.45 * 222.0
    scrim[:, :, 0] = 8
    scrim[:, :, 1] = 11
    scrim[:, :, 2] = 18
    scrim[:, :, 3] = alpha_scrim.astype(np.uint8)
    comp.alpha_composite(Image.fromarray(scrim, mode="RGBA"))

    # Glowing molten Kintsugi gold diagonal seam + secondary hairline crack branches
    glow_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow_layer)
    gd.line(crack_pts, fill=(212, 175, 55, 225), width=26, joint="curve")
    gd.line(crack_pts, fill=(255, 217, 125, 240), width=12, joint="curve")
    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(radius=14))
    comp.alpha_composite(glow_layer)

    # Branching gold cracks into the stained-glass side
    branches = [
        [(692, 95), (768, 128), (832, 112)],
        [(664, 265), (748, 292), (795, 344)],
        [(628, 455), (710, 488), (766, 472)],
        [(676, 355), (602, 384), (558, 368)],
    ]
    for br in branches:
        draw_kintsugi_vein(comp, br, core_width=2, glow_width=8, glow_alpha=150)

    d = ImageDraw.Draw(comp)
    d.line(crack_pts, fill=GOLD, width=10, joint="curve")
    d.line(crack_pts, fill=KINTSUGI_GLOW, width=5, joint="curve")
    d.line(crack_pts, fill=(255, 248, 220, 255), width=2, joint="curve")

    # Floating gold sparks along crack
    rng = np.random.default_rng(2026)
    for px, py in crack_pts[1:-1]:
        for _ in range(5):
            sx = px + float(rng.uniform(-42, 54))
            sy = py + float(rng.uniform(-35, 35))
            sr = float(rng.uniform(2.0, 5.2))
            draw_diamond(d, sx, sy, sr, fill=(255, 226, 148, 220))

    # Top BEFORE / AFTER pills (centered text inside plaques)
    draw_venetian_plaque(comp, (36, 32, 260, 92), accent_color=SLATE_LIGHT, bg_alpha=220, with_kintsugi=False, left_bar=False)
    draw_venetian_plaque(comp, (1010, 32, 1244, 92), accent_color=GOLD, bg_alpha=225, with_kintsugi=False, left_bar=False)
    d = ImageDraw.Draw(comp)
    f_pill = sans_bold(28)
    w_bef = measure_tracked_text("BEFORE", f_pill, tracking=3.0)
    w_aft = measure_tracked_text("AFTER", f_pill, tracking=3.0)
    draw_tracked_text(d, (36 + (224 - w_bef) / 2, 46), "BEFORE", f_pill, IVORY, tracking=3.0)
    draw_tracked_text(d, (1010 + (234 - w_aft) / 2, 46), "AFTER", f_pill, KINTSUGI_GLOW, tracking=3.0)

    # Ultra-bold High-CTR Hero Headline (3 words, readable even on tiny mobile thumbnails)
    f_hero = serif_bold(116)
    f_sub_pill = sans_bold(34)
    f_brand = sans_bold(24)

    hero_txt = "3 AIs · 1 GAME"
    hw = measure_tracked_text(hero_txt, f_hero, tracking=3.0)
    hx = (W - hw) / 2
    hy = 468

    # Thick dark halo behind hero text for 100% thumbnail pop
    for ox, oy in [(-4, -4), (4, -4), (-4, 4), (4, 4), (0, 6), (0, -4)]:
        draw_tracked_text(d, (hx + ox, hy + oy), hero_txt, f_hero, (6, 8, 14, 245), tracking=3.0, shadow=False)
    draw_tracked_text(d, (hx, hy), hero_txt, f_hero, IVORY, tracking=3.0, shadow=True, shadow_offset=(0, 8))

    # Gold CTA ribbon beneath headline
    sub_txt = "GREYBOX TO MASTERPIECE"
    sw = measure_tracked_text(sub_txt, f_sub_pill, tracking=3.6)
    px0, py0 = int((W - sw) / 2 - 34), 608
    px1, py1 = int((W + sw) / 2 + 34), 670
    d.rounded_rectangle([px0, py0, px1, py1], radius=8, fill=(11, 15, 23, 236), outline=GOLD, width=3)
    draw_tracked_text(d, ((W - sw) / 2, py0 + 13), sub_txt, f_sub_pill, KINTSUGI_GLOW, tracking=3.6, shadow=False)

    # Subtle VITREUM crest at top-center
    brand_txt = "VITREUM"
    bw = measure_tracked_text(brand_txt, f_brand, tracking=6.0)
    draw_tracked_text(d, ((W - bw) / 2, 42), brand_txt, f_brand, KINTSUGI_GLOW, tracking=6.0)

    # Outer thin Venetian gold frame border
    d.rectangle([0, 0, W - 1, H - 1], outline=GOLD, width=4)

    out_rgb = comp.convert("RGB")
    out_rgb.save(out_path, "PNG", optimize=True)
    return {
        "path": str(out_path),
        "size": list(out_rgb.size),
        "mode": out_rgb.mode,
        "screenshot_used": str(screenshot_path) if screenshot_path else None,
        "before_screenshot_used": str(before_screenshot_path) if before_screenshot_path else None,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate VITREUM Venetian Stained Glass overlays, outro & thumbnail.")
    parser.add_argument("--screenshot", type=Path, default=None, help="Optional real gameplay screenshot for the thumbnail AFTER half.")
    parser.add_argument("--before-screenshot", type=Path, default=None, help="Optional greybox screenshot for the thumbnail BEFORE half.")
    args = parser.parse_args()

    OVERLAYS_DIR.mkdir(parents=True, exist_ok=True)

    print("[VITREUM Graphics] Rendering 1920x1080 Venetian Stained Glass & Kintsugi overlays (EN)...")
    assets: dict[str, Any] = {"overlays": []}

    stages = [
        ("1", "STAGE 1 — SPEC, GREYBOX & 60HZ PHYSICS", "48×27 Stained-Glass Grid  ·  Slicing, Local Gravity & Water Redirection", GOLD, OVERLAYS_DIR / "stage_01_greybox.png"),
        ("2", "STAGE 2 — FIVE LAWS & AMBER TIME-TRAP", "180° Ruby Sentinel  ·  Dual-Lens Gold Laser  ·  0.08× Amber Blast Capture", AMBER, OVERLAYS_DIR / "stage_02_mechanics.png"),
        ("3", "STAGE 3 — VENETIAN STAINED GLASS & KINTSUGI SHADERS", "Custom GLSL Glass  ·  Molten Kintsugi Gold  ·  32+ Voronoi Shatter", KINTSUGI_GLOW, OVERLAYS_DIR / "stage_03_shaders.png"),
        ("4", "STAGE 4 — PROCEDURAL AUDIO & GAME FEEL", "Live Tone.js Glass, Water & Organ  ·  50ms (3-Tick) Hit-Stop  ·  Camera Shake", GOLD, OVERLAYS_DIR / "stage_04_audio.png"),
        ("5", "STAGE 5 — THE GLASS SOVEREIGN (BOSS FINALE)", "Chapter 06  ·  3-Phase Cathedral Guardian  ·  Every Law Converges", AMBER, OVERLAYS_DIR / "stage_05_boss.png"),
    ]
    for num, head, sub, col, path in stages:
        assets["overlays"].append(generate_stage_lower_third(num, head, sub, col, path))

    assets["overlays"].append(generate_ai_alliance_card(OVERLAYS_DIR / "ai_alliance_card.png"))
    assets["overlays"].extend(
        generate_split_screen_labels(
            OVERLAYS_DIR / "split_labels.png",
            OVERLAYS_DIR / "split_before.png",
            OVERLAYS_DIR / "split_after.png",
        )
    )
    assets["overlays"].extend(
        generate_audio_indicators(
            OVERLAYS_DIR / "audio_muted.png",
            OVERLAYS_DIR / "audio_on.png",
            OVERLAYS_DIR / "audio_compare_badge.png",
        )
    )
    assets["overlays"].extend(generate_cold_open_and_title_overlays())

    print("[VITREUM Graphics] Rendering 1920x1080 Cathedral Rose Window Outro Card...")
    assets["outro"] = generate_outro_card(OVERLAYS_DIR / "outro_card.png")

    print("[VITREUM Graphics] Rendering 1280x720 High-CTR YouTube Thumbnail...")
    assets["thumbnail"] = generate_thumbnail(
        THUMBNAIL_PATH,
        screenshot_path=args.screenshot,
        before_screenshot_path=args.before_screenshot,
    )

    manifest_path = OVERLAYS_DIR / "overlays_manifest.json"
    manifest_path.write_text(json.dumps(assets, indent=2), encoding="utf-8")

    print("-" * 72)
    print(f"[VITREUM Graphics] COMPLETE! Generated {len(assets['overlays'])} RGBA overlays + Outro + Thumbnail.")
    print(f"  Overlays dir : {OVERLAYS_DIR}")
    print(f"  Outro card   : {assets['outro']['path']}")
    print(f"  Thumbnail    : {assets['thumbnail']['path']}")


if __name__ == "__main__":
    main()
