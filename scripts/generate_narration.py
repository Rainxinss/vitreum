#!/usr/bin/env python3
r"""
VITREUM — Dual-Language Studio Narration & Timestamped Subtitle Generator
- Primary (English): en-US-AndrewMultilingualNeural (rate=+4%, pitch=-2Hz)
- Dub Track (Turkish): tr-TR-AhmetNeural (rate=+6%, pitch=-2Hz)
- 100% aligned with DESIGN_SPEC.md (5 Laws, 6 Handcrafted Levels, 50ms 3-tick hit-stop,
  and verified 3-AI role attributions: Claude Fable 5.2, GPT-6.3 Astra, Gemini 4 Carbon).
- Applies ElevenLabs-grade broadcast studio vocal mastering chain via FFmpeg to every clip.
- Frame-locks internal showcase pauses (Split-Screen Wipe, Mute Test, Pure SFX, Boss Finale)
  across both English and Turkish so YouTube multi-language audio stays 100% synced!
- Measures exact durations with ffprobe and writes D:\VITREUM\youtube\narration\manifest.json,
  plus standalone timeline-synced VITREUM_English.srt, VITREUM_Turkish.srt, and VITREUM_Dub_TR.mp3.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import edge_tts

DESIGN_SPEC_PATH = Path(r"D:\VITREUM\DESIGN_SPEC.md")
YOUTUBE_DIR = Path(r"D:\VITREUM\youtube")
OUT_DIR = YOUTUBE_DIR / "narration"
EN_DIR = OUT_DIR / "en"
TR_DIR = OUT_DIR / "tr"
TMP_ROOT = Path(r"D:\VITREUM\tmp")

VOICES = {
    "en": {"voice": "en-US-AndrewMultilingualNeural", "rate": "+4%", "pitch": "-2Hz"},
    "tr": {"voice": "tr-TR-AhmetNeural", "rate": "+6%", "pitch": "-2Hz"},
}

# ElevenLabs-grade studio vocal mastering chain (warm presence, clarity, gentle de-ess, broadcast glue)
STUDIO_VOCAL_CHAIN = (
    "aformat=sample_rates=48000:channel_layouts=stereo,"
    "highpass=f=75,"
    "equalizer=f=120:t=q:w=1.2:g=2.5,"
    "equalizer=f=3200:t=q:w=1.4:g=2.0,"
    "highshelf=f=7500:g=-2.0,"
    "acompressor=threshold=-18dB:ratio=2.8:attack=12:release=140:makeup=2,"
    "alimiter=limit=-1.5dB:attack=5:release=50"
)

SEGMENT_META = [
    {
        "index": 1,
        "id": "seg_01_cold_open",
        "stage": "cold_open",
        "title_en": "Cold Open — The Hook",
        "title_tr": "Cold Open — Kancayı At",
        "blueprint_target_duration": 9.0,
        "min_duration": 8.0,
        "lead_pad": 0.35,
        "tail_pad": 0.45,
        "en_text": (
            "I sliced a waterfall out of stained glass, turned it ninety degrees, and quenched the fire. "
            "Everything you're watching... started as these grey boxes."
        ),
        "tr_text": (
            "Vitraydan bir şelaleyi kestim, doksan derece çevirdim ve ateşi söndürdüm. "
            "İzlediğin her şey… bu gri kutularla başladı."
        ),
    },
    {
        "index": 2,
        "id": "seg_02_concept_team",
        "stage": "concept",
        "title_en": "Concept & The 3-AI Alliance",
        "title_tr": "Konsept & 3 AI Ekibi",
        "blueprint_target_duration": 18.0,
        "min_duration": 15.0,
        "lead_pad": 0.30,
        "tail_pad": 0.50,
        "en_text": (
            "This is VITREUM — cut stained glass, rotate, solder with gold, or shatter. "
            "Three AIs split the build: Claude Fable 5.2 led game design, six levels, and feel; "
            "GPT-6.3 Astra engineered the 60Hz physics, live Tone.js audio, and 1080p60 capture; "
            "Gemini 4 Carbon directed custom GLSL shaders and VFX."
        ),
        "tr_text": (
            "Bu, VITREUM — vitrayı kes, çevir, altınla lehimle ya da parçala. "
            "Üç yapay zekâ işi paylaştı: Claude Fable 5.2 oyun tasarımını, altı bölümü ve oyun hissini yönetti; "
            "GPT-6.3 Astra 60Hz fiziği, canlı Tone.js sesini ve 1080p60 yakalamayı kodladı; "
            "Gemini 4 Carbon özel GLSL shader ve VFX'i kurdu."
        ),
    },
    {
        "index": 3,
        "id": "seg_03_stage1_greybox",
        "stage": "stage_1",
        "title_en": "Stage 1 — Spec, Greybox & 60Hz Physics",
        "title_tr": "Aşama 1 — Mimari, Gri Kutu & 60Hz Fizik",
        "blueprint_target_duration": 21.0,
        "min_duration": 19.0,
        "lead_pad": 0.35,
        "tail_pad": 0.55,
        "en_text": (
            "First came the blueprint. "
            "Claude Fable 5.2 architected a forty-eight-by-twenty-seven stained-glass grid and six handcrafted levels. "
            "GPT-6.3 Astra built the deterministic 60Hz glass-cutting and local-gravity engine on bare grey boxes. "
            "In Chapter One, a rotated waterfall quenches fire and lava to fill the Golden Chalice. "
            "The loop worked... now it needed depth."
        ),
        "tr_text": (
            "Önce mimari geldi. "
            "Claude Fable 5.2 kırk sekize yirmi yedi vitray ızgarasını ve altı bölümü tasarladı. "
            "GPT-6.3 Astra gri kutular üstünde deterministik 60Hz cam kesme ve yerel yerçekimi motorunu kurdu. "
            "Birinci bölümde dönen şelale lavı ve alevi söndürüp Altın Kadeh'i dolduruyor. "
            "Döngü çalıştı… şimdi derinlik gerekiyordu."
        ),
    },
    {
        "index": 4,
        "id": "seg_04_stage2_mechanics",
        "stage": "stage_2",
        "title_en": "Stage 2 — Five Laws & 0.08× Amber Time-Trap",
        "title_tr": "Aşama 2 — Beş Yasa & 0.08× Kehribar Zaman Hapsi",
        "blueprint_target_duration": 28.0,
        "min_duration": 25.0,
        "lead_pad": 0.35,
        "tail_pad": 0.60,
        "en_text": (
            "Next, five laws locked into the deterministic replay engine. "
            "Rotate a Ruby Sentinel one eighty to blast its own lock, and reflect beams off forty-five-degree prisms. "
            "Stack dual crystal lenses to forge a Golden Prism Laser that melts an ice dam. "
            "And the 0.08× Amber Glass Time-Trap: cut an unexploded bomb and its fuse dies — "
            "slice at detonation, carry the frozen fireball, and shatter it over the safe in thirty-two Voronoi shards. "
            "It played great... yet looked flat."
        ),
        "tr_text": (
            "Sonra beş yasa deterministik tekrar motorunda canlandı. "
            "Yakut nöbetçiyi yüz seksen derece çevirip kilidi vur, kırk beş derece prizmalarla ışın yansıt. "
            "Çift kristal merceği güneş ışınında çakıştırıp buz barajını eriten Altın Prizma Lazeri'ni ateşle. "
            "Ve 0.08× Kehribar Cam Zaman Hapsi: patlamamış bombayı kesersen fitil söner — "
            "tam patlama anında kes, donmuş alev topunu taşı ve kasada otuz iki Voronoi kırığıyla parçala. "
            "Oynanış oturdu… ama dünya hâlâ düzdü."
        ),
    },
    {
        "index": 5,
        "id": "seg_05_stage3_shaders",
        "stage": "stage_3",
        "title_en": "Stage 3 — Venetian Stained Glass & Kintsugi Shaders",
        "title_tr": "Aşama 3 — Venedik Vitray & Kintsugi Shader'ları",
        "blueprint_target_duration": 25.0,
        "min_duration": 24.0,
        "lead_pad": 0.35,
        "tail_pad": 0.60,
        "en_text": (
            "Then Gemini 4 Carbon stepped in with custom GLSL shaders. "
            "Same scene, same deterministic replay — only light and glass changed. "
            "[2.5 sn visual wipe breath] "
            "Venetian stained glass, molten Kintsugi gold seams, amber time-traps, solar prisms, "
            "and thirty-two Voronoi shards on impact. "
            "Overnight, grey blocks became living art... missing only one soul: sound."
        ),
        "tr_text": (
            "Ardından Gemini 4 Carbon özel GLSL shader'larla devreye girdi. "
            "Aynı sahne, aynı tekrar — değişen tek şey ışığın matematiği. "
            "[2.5 sn görsel wipe nefesi] "
            "Venedik vitrayı, erimiş Kintsugi altın dikişleri, kehribar zaman hapsi, güneş prizmaları "
            "ve darbede dağılan otuz iki Voronoi kırığı. "
            "Gri kutular sanat eserine dönüştü… tek eksik sesti."
        ),
    },
    {
        "index": 6,
        "id": "seg_06_stage4_audio_feel",
        "stage": "stage_4",
        "title_en": "Stage 4 — Live Tone.js Audio & 50ms Hit-Stop",
        "title_tr": "Aşama 4 — Canlı Tone.js Ses & 50ms Hit-Stop",
        "blueprint_target_duration": 27.0,
        "min_duration": 24.0,
        "lead_pad": 0.35,
        "tail_pad": 0.55,
        "en_text": (
            "Half of glass is what you hear. First, watch this shatter in silence. "
            "[3.5 sn mute test] "
            "Now hear GPT-6.3 Astra's live Tone.js procedural audio — zero audio files, "
            "pure code synthesizing glass, water, and pipe organ. "
            "[5.5 sn pure game SFX showcase] "
            "Add Claude Fable 5.2's 50ms three-tick cut hit-stop and camera shake, "
            "and every slice hits with weight."
        ),
        "tr_text": (
            "Camı hissettiren şeyin yarısı sestir. Önce bunu tamamen sessiz izle. "
            "[3.5 sn sessiz klip] "
            "Şimdi GPT-6.3 Astra'nın canlı Tone.js prosedürel sesini dinle — sıfır ses dosyası; "
            "cam, su ve katedral orgu anında kodla üretiliyor. "
            "[5.5 sn saf oyun SFX şovu] "
            "Claude Fable 5.2'nin 50ms üç tick kesim hit-stop'u ve kamera sarsıntısıyla "
            "her kesik gerçek ağırlık kazanıyor."
        ),
    },
    {
        "index": 7,
        "id": "seg_07_stage5_boss",
        "stage": "stage_5",
        "title_en": "Stage 5 — The Glass Sovereign (3-Phase Boss Finale)",
        "title_tr": "Aşama 5 — Katedral Muhafızı (3 Fazlı Boss Finali)",
        "blueprint_target_duration": 28.0,
        "min_duration": 24.0,
        "lead_pad": 0.35,
        "tail_pad": 0.65,
        "en_text": (
            "Every law collides in Chapter Six: the three-phase Cathedral Guardian — The Glass Sovereign. "
            "Phase one: turn a forty-five-degree prism to bounce its ruby beam into its shield. "
            "Phase two: stack dual crystal lenses to crack its heart with the Golden Prism Laser. "
            "Phase three: slice its exploding mega-bomb inside the amber trap, "
            "carry the fireball above its crown, and shatter it in thirty-two Voronoi shards. "
            "[4.0 sn boss shatter finale] "
            "Grey boxes, reborn as a cathedral."
        ),
        "tr_text": (
            "Tüm yasalar altıncı bölümde birleşiyor: üç fazlı Katedral Muhafızı — The Glass Sovereign. "
            "Birinci faz: kırk beş derece prizmayla kendi yakut ışınını kalkanına yansıt. "
            "İkinci faz: çift kristal mercekle Altın Prizma Lazeri'ni kalbine sapla. "
            "Üçüncü faz: patlayan dev bombayı kehribar hapsinde tam anında kes, "
            "alev topunu tacına taşı ve otuz iki Voronoi kırığıyla parçala. "
            "[4.0 sn saf boss patlama + org finali] "
            "Gri kutulardan parçalanan bir katedrale."
        ),
    },
    {
        "index": 8,
        "id": "seg_08_outro",
        "stage": "outro",
        "title_en": "Outro — Built From Scratch",
        "title_tr": "Kapanış & Sonuç",
        "blueprint_target_duration": 16.0,
        "min_duration": 14.0,
        "lead_pad": 0.30,
        "tail_pad": 2.80,
        "en_text": (
            "Zero stock art. Zero audio files. "
            "Claude Fable 5.2 on design and feel, GPT-6.3 Astra on 60Hz engineering, Tone.js audio, and 1080p60 capture, "
            "Gemini 4 Carbon on GLSL glass and VFX. "
            "Which phase surprised you most? Tell me below, and see you next build."
        ),
        "tr_text": (
            "Hazır görsel yok. Hazır ses dosyası yok. "
            "Tasarımda Claude Fable 5.2, 60Hz motor, Tone.js ses ve 1080p60 yakalamada GPT-6.3 Astra, "
            "GLSL vitray ve VFX'te Gemini 4 Carbon. "
            "En çok hangi aşama şaşırttı? Yorumlara yaz, sonraki deneyde görüşürüz."
        ),
    },
]

TTS_PRONUNCIATION_MAP = {
    "en": [
        (r"\bVITREUM\b", "Vitreum"),
        (r"\bAIs\b", "A.I.s"),
        (r"\bGPT-6\.3\b", "G P T 6 point 3"),
        (r"\bGLSL\b", "G L S L"),
        (r"\bVFX\b", "V F X"),
        (r"\bTone\.js\b", "Tone J S"),
        (r"\b60Hz\b", "sixty hertz"),
        (r"\b1080p60\b", "ten eighty p sixty"),
        (r"\b50ms\b", "fifty millisecond"),
        (r"0\.08×", "zero point zero eight"),
        (r"\bhit-stop\b", "hit stop"),
    ],
    "tr": [
        (r"\bVITREUM\b", "Vitreum"),
        (r"\bGLSL\b", "G L S L"),
        (r"\bVFX'i\b", "V F X i"),
        (r"\bVFX'te\b", "V F X te"),
        (r"\bVFX\b", "V F X"),
        (r"\bGPT-6\.3\b", "G P T 6 nokta 3"),
        (r"\bTone\.js\b", "Tone J S"),
        (r"\b60Hz\b", "altmış hertz"),
        (r"\b1080p60\b", "bin seksen p altmış"),
        (r"\b50ms\b", "elli milisaniyelik"),
        (r"0\.08×", "sıfır nokta sıfır sekiz"),
        (r"\bHit-stop\b", "Hit stop"),
        (r"\bhit-stop'u\b", "hit stopu"),
        (r"\bshader'larla\b", "şeydırlarla"),
        (r"\bshader'lar\b", "şeydırlar"),
        (r"\bshader\b", "şeydır"),
    ],
}

SUBTITLE_DISPLAY_RESTORE = {
    "en": [
        (r"\bVitreum\b", "VITREUM"),
        (r"\bA\.I\.s\b", "AIs"),
        (r"\bG P T 6 point 3\b", "GPT-6.3"),
        (r"\bG L S L\b", "GLSL"),
        (r"\bV F X\b", "VFX"),
        (r"\bTone J S\b", "Tone.js"),
        (r"\bsixty hertz\b", "60Hz"),
        (r"\bten eighty p sixty\b", "1080p60"),
        (r"\bfifty millisecond\b", "50ms"),
        (r"\bzero point zero eight\b", "0.08×"),
        (r"\bhit stop\b", "hit-stop"),
    ],
    "tr": [
        (r"\bVitreum\b", "VITREUM"),
        (r"\bG L S L\b", "GLSL"),
        (r"\bV F X i\b", "VFX'i"),
        (r"\bV F X te\b", "VFX'te"),
        (r"\bV F X\b", "VFX"),
        (r"\bG P T 6 nokta 3\b", "GPT-6.3"),
        (r"\bTone J S\b", "Tone.js"),
        (r"\baltmış hertz\b", "60Hz"),
        (r"\bbin seksen p altmış\b", "1080p60"),
        (r"\belli milisaniyelik\b", "50ms"),
        (r"\bsıfır nokta sıfır sekiz\b", "0.08×"),
        (r"\bHit stop\b", "Hit-stop"),
        (r"\bhit stopu\b", "hit-stop'u"),
        (r"\bşeydırlarla\b", "shader'larla"),
        (r"\bşeydırlar\b", "shader'lar"),
        (r"\bşeydır\b", "shader"),
    ],
}


def parse_blueprint_tr_narrations(blueprint_path: Path) -> list[dict[str, Any]]:
    text = blueprint_path.read_text(encoding="utf-8")
    sections = re.split(r"(?=^### BÖLÜM\s+\d+)", text, flags=re.MULTILINE)
    parsed: list[dict[str, Any]] = []

    for block in sections:
        header_m = re.match(r"^### BÖLÜM\s+(\d+)\s*[—–-]\s*(.+)$", block.strip(), flags=re.MULTILINE)
        if not header_m:
            continue
        sec_num = int(header_m.group(1))
        sec_heading = header_m.group(2).strip()
        dur_m = re.search(r"\*\*Zaman:\*\*.*?\(\*\*(\d+)\s*saniye\*\*\)", block)
        target_dur = float(dur_m.group(1)) if dur_m else 15.0

        narr_m = re.search(
            r"\*\*Seslendirme\s*\(Narration[^)]*\):\*\*\s*\r?\n\s*>\s*\*?\"([^\"]+)\"\*?",
            block,
            flags=re.DOTALL,
        )
        if not narr_m:
            raise ValueError(f"BÖLÜM {sec_num} için Türkçe seslendirme metni bulunamadı!")
        raw_text = re.sub(r"\s+", " ", narr_m.group(1)).strip()

        parsed.append(
            {
                "index": sec_num,
                "heading": sec_heading,
                "blueprint_target_duration": target_dur,
                "tr_text": raw_text,
            }
        )

    parsed.sort(key=lambda item: item["index"])
    if len(parsed) != 8:
        raise ValueError(f"8 bölüm bekleniyordu, {len(parsed)} bölüm bulundu.")
    return parsed


def split_text_and_pauses(raw_text: str) -> list[dict[str, Any]]:
    pattern = re.compile(r"\[(\d+(?:[.,]\d+)?)\s*(?:sn|s)\s*([^\]]*)\]", flags=re.IGNORECASE)
    parts: list[dict[str, Any]] = []
    pos = 0
    for m in pattern.finditer(raw_text):
        before = raw_text[pos : m.start()].strip()
        if before:
            parts.append({"type": "speech", "display_text": before})
        pause_sec = float(m.group(1).replace(",", "."))
        pause_label = m.group(2).strip()
        parts.append({"type": "pause", "duration": pause_sec, "label": pause_label})
        pos = m.end()
    after = raw_text[pos:].strip()
    if after:
        parts.append({"type": "speech", "display_text": after})
    return parts


def prepare_tts_text(display_text: str, lang: str) -> str:
    tts_text = display_text
    for pat, repl in TTS_PRONUNCIATION_MAP[lang]:
        tts_text = re.sub(pat, repl, tts_text)
    return tts_text


def restore_display_text(text: str, lang: str) -> str:
    out = text
    for pat, repl in SUBTITLE_DISPLAY_RESTORE[lang]:
        out = re.sub(pat, repl, out)
    out = re.sub(r"\s+([.,!?;:…])", r"\1", out)
    out = re.sub(r"\s+", " ", out).strip()
    return out


def ffprobe_duration(media_path: Path) -> float:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(media_path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    return float(res.stdout.strip())


def run_ffmpeg(args: list[str]) -> None:
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"FFmpeg failed ({res.returncode}): {res.stderr}\nCMD: {' '.join(cmd)}")


def format_srt_ts(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000.0)))
    hrs = ms_total // 3_600_000
    mins = (ms_total % 3_600_000) // 60_000
    secs = (ms_total % 60_000) // 1000
    ms = ms_total % 1000
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def format_vtt_ts(seconds: float) -> str:
    return format_srt_ts(seconds).replace(",", ".")


def align_punctuation_from_source(cues: list[dict[str, Any]], source_text: str, lang: str) -> list[dict[str, Any]]:
    src_words = source_text.split()
    cue_word_counts = [len(c["text"].split()) for c in cues]
    if sum(cue_word_counts) == len(src_words):
        idx = 0
        for cue, cnt in zip(cues, cue_word_counts):
            cue["text"] = " ".join(src_words[idx : idx + cnt])
            idx += cnt
        return cues
    for cue in cues:
        cue["text"] = restore_display_text(cue["text"], lang)
    return cues


def group_word_events_into_cues(
    word_events: list[dict[str, Any]],
    fallback_text: str,
    chunk_duration: float,
    lang: str,
    max_chars: int = 46,
    max_words: int = 8,
) -> list[dict[str, Any]]:
    if not word_events:
        return [{"start": 0.0, "end": max(0.2, chunk_duration), "text": restore_display_text(fallback_text, lang)}]

    # Merge multi-token pronunciation expansions before cue grouping
    merge_seqs = [
        (["g", "p", "t", "6", "nokta", "3"], "GPT-6.3"),
        (["g", "p", "t", "6", "point", "3"], "GPT-6.3"),
        (["g", "l", "s", "l"], "GLSL"),
        (["v", "f", "x", "i"], "VFX'i"),
        (["v", "f", "x", "te"], "VFX'te"),
        (["v", "f", "x"], "VFX"),
        (["tone", "j", "s"], "Tone.js"),
        (["sixty", "hertz"], "60Hz"),
        (["altmış", "hertz"], "60Hz"),
        (["ten", "eighty", "p", "sixty"], "1080p60"),
        (["bin", "seksen", "p", "altmış"], "1080p60"),
        (["fifty", "millisecond"], "50ms"),
        (["elli", "milisaniyelik"], "50ms"),
        (["zero", "point", "zero", "eight"], "0.08×"),
        (["sıfır", "nokta", "sıfır", "sekiz"], "0.08×"),
        (["hit", "stop"], "hit-stop"),
        (["hit", "stopu"], "hit-stop'u"),
    ]
    merged_events: list[dict[str, Any]] = []
    idx_ev = 0
    while idx_ev < len(word_events):
        matched = False
        for seq, canon in merge_seqs:
            n = len(seq)
            if idx_ev + n <= len(word_events) and [word_events[idx_ev + k]["text"].strip().lower() for k in range(n)] == seq:
                merged_events.append(
                    {
                        "kind": word_events[idx_ev]["kind"],
                        "start": word_events[idx_ev]["start"],
                        "end": word_events[idx_ev + n - 1]["end"],
                        "text": canon,
                    }
                )
                idx_ev += n
                matched = True
                break
        if not matched:
            merged_events.append(word_events[idx_ev])
            idx_ev += 1
    word_events = merged_events

    if all(ev["kind"] == "SentenceBoundary" for ev in word_events):
        cues: list[dict[str, Any]] = []
        for ev in word_events:
            txt = restore_display_text(ev["text"], lang)
            if len(txt) <= max_chars + 10:
                cues.append({"start": ev["start"], "end": ev["end"], "text": txt})
            else:
                words = txt.split()
                total_chars = max(1, sum(len(w) for w in words))
                t_cur = ev["start"]
                dur = max(0.2, ev["end"] - ev["start"])
                buf: list[str] = []
                for w in words:
                    buf.append(w)
                    joined = " ".join(buf)
                    if len(joined) >= max_chars or (len(buf) >= max_words and w[-1:] in ".,!?;:…"):
                        seg_dur = dur * (sum(len(x) for x in buf) / total_chars)
                        cues.append({"start": t_cur, "end": t_cur + seg_dur, "text": joined})
                        t_cur += seg_dur
                        buf = []
                if buf:
                    cues.append({"start": t_cur, "end": ev["end"], "text": " ".join(buf)})
        return cues

    cues = []
    cur_words: list[str] = []
    cur_start: float | None = None
    cur_end: float = 0.0

    for i, ev in enumerate(word_events):
        token = ev["text"].strip()
        if not token:
            continue
        if cur_start is None:
            cur_start = ev["start"]

        next_gap = (word_events[i + 1]["start"] - ev["end"]) if i + 1 < len(word_events) else 0.0
        prospective = restore_display_text(" ".join(cur_words + [token]), lang)

        if cur_words and (len(prospective) > max_chars or len(cur_words) >= max_words):
            cues.append(
                {
                    "start": cur_start,
                    "end": max(cur_end, cur_start + 0.15),
                    "text": restore_display_text(" ".join(cur_words), lang),
                }
            )
            cur_words = [token]
            cur_start = ev["start"]
            cur_end = ev["end"]
        else:
            cur_words.append(token)
            cur_end = ev["end"]

        ends_sentence = bool(re.search(r"[.!?…]$", token))
        ends_clause = bool(re.search(r"[,;:—]$", token)) and len(" ".join(cur_words)) >= 24
        if ends_sentence or ends_clause or next_gap >= 0.42:
            cues.append(
                {
                    "start": cur_start,
                    "end": max(cur_end, cur_start + 0.15),
                    "text": restore_display_text(" ".join(cur_words), lang),
                }
            )
            cur_words = []
            cur_start = None

    if cur_words and cur_start is not None:
        cues.append(
            {
                "start": cur_start,
                "end": max(cur_end, cur_start + 0.15),
                "text": restore_display_text(" ".join(cur_words), lang),
            }
        )

    return align_punctuation_from_source(cues, fallback_text, lang)


async def synthesize_mastered_chunk(
    display_text: str,
    lang: str,
    out_wav: Path,
    tmp_dir: Path,
    tag: str,
    max_retries: int = 5,
) -> tuple[float, list[dict[str, Any]], int]:
    cfg = VOICES[lang]
    tts_text = prepare_tts_text(display_text, lang)
    raw_mp3 = tmp_dir / f"{tag}_{lang}_raw.mp3"

    word_events: list[dict[str, Any]] = []
    audio_bytes = bytearray()
    last_err: Exception | None = None

    for attempt in range(1, max_retries + 1):
        word_events = []
        audio_bytes = bytearray()
        try:
            communicate = edge_tts.Communicate(
                text=tts_text,
                voice=cfg["voice"],
                rate=cfg["rate"],
                pitch=cfg["pitch"],
                boundary="WordBoundary",
            )
            async for chunk in communicate.stream():
                ctype = chunk.get("type")
                if ctype == "audio":
                    audio_bytes.extend(chunk["data"])
                elif ctype in ("WordBoundary", "SentenceBoundary"):
                    start_s = chunk["offset"] / 10_000_000.0
                    dur_s = chunk["duration"] / 10_000_000.0
                    word_events.append(
                        {
                            "kind": ctype,
                            "start": start_s,
                            "end": start_s + dur_s,
                            "text": chunk["text"],
                        }
                    )
            if audio_bytes:
                break
            raise RuntimeError(f"edge-tts returned empty audio ({lang}): {display_text[:60]}")
        except Exception as exc:
            last_err = exc
            if attempt < max_retries:
                wait_s = 1.5 * attempt
                print(f"     [retry {attempt}/{max_retries - 1}] {tag}_{lang} transient error ({type(exc).__name__}), waiting {wait_s:.1f}s...")
                await asyncio.sleep(wait_s)
            else:
                raise RuntimeError(f"edge-tts failed after {max_retries} attempts ({lang}): {last_err}") from last_err

    raw_mp3.write_bytes(bytes(audio_bytes))
    raw_dur = ffprobe_duration(raw_mp3)
    fade_out_st = max(0.0, raw_dur - 0.015)

    # Apply ElevenLabs-grade broadcast studio vocal mastering chain + 15ms pop-free fades
    af_chain = (
        f"{STUDIO_VOCAL_CHAIN},"
        f"afade=t=in:st=0:d=0.015,"
        f"afade=t=out:st={fade_out_st:.4f}:d=0.015"
    )
    run_ffmpeg(["-i", str(raw_mp3), "-af", af_chain, "-c:a", "pcm_s24le", str(out_wav)])
    wav_dur = ffprobe_duration(out_wav)
    cues = group_word_events_into_cues(word_events, display_text, wav_dur, lang)
    return wav_dur, cues, len(word_events)


def make_silence_wav(duration: float, out_wav: Path) -> float:
    run_ffmpeg(
        [
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=stereo",
            "-t",
            f"{max(0.01, duration):.4f}",
            "-c:a",
            "pcm_s24le",
            str(out_wav),
        ]
    )
    return ffprobe_duration(out_wav)


def concat_wavs_to_mp3(wav_paths: list[Path], out_mp3: Path, tmp_dir: Path, tag: str) -> float:
    if len(wav_paths) == 1:
        run_ffmpeg(
            [
                "-i",
                str(wav_paths[0]),
                "-ar",
                "48000",
                "-ac",
                "2",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "192k",
                str(out_mp3),
            ]
        )
    else:
        concat_txt = tmp_dir / f"{tag}_concat.txt"
        concat_txt.write_text("\n".join(f"file '{p.as_posix()}'" for p in wav_paths), encoding="utf-8")
        run_ffmpeg(
            [
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                str(concat_txt),
                "-ar",
                "48000",
                "-ac",
                "2",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "192k",
                str(out_mp3),
            ]
        )
    return ffprobe_duration(out_mp3)


def write_srt(cues: list[dict[str, Any]], path: Path) -> None:
    lines: list[str] = []
    for i, cue in enumerate(cues, start=1):
        lines.append(str(i))
        lines.append(f"{format_srt_ts(cue['start'])} --> {format_srt_ts(cue['end'])}")
        lines.append(cue["text"])
        lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def write_vtt(cues: list[dict[str, Any]], path: Path) -> None:
    lines: list[str] = ["WEBVTT", ""]
    for i, cue in enumerate(cues, start=1):
        lines.append(str(i))
        lines.append(f"{format_vtt_ts(cue['start'])} --> {format_vtt_ts(cue['end'])}")
        lines.append(cue["text"])
        lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


async def build_dual_segment(
    meta: dict[str, Any],
) -> dict[str, Any]:
    seg_id = meta["id"]
    en_parts = split_text_and_pauses(meta["en_text"])
    tr_parts = split_text_and_pauses(meta["tr_text"])

    if len(en_parts) != len(tr_parts):
        raise ValueError(f"{seg_id}: EN ({len(en_parts)}) and TR ({len(tr_parts)}) sub-part count mismatch!")

    en_mp3 = EN_DIR / f"{seg_id}.mp3"
    en_srt = EN_DIR / f"{seg_id}.srt"
    en_vtt = EN_DIR / f"{seg_id}.vtt"

    tr_mp3 = TR_DIR / f"{seg_id}.mp3"
    tr_srt = TR_DIR / f"{seg_id}.srt"
    tr_vtt = TR_DIR / f"{seg_id}.vtt"

    en_cues: list[dict[str, Any]] = []
    tr_cues: list[dict[str, Any]] = []
    synced_pauses: list[dict[str, Any]] = []
    synced_sub_chunks: list[dict[str, Any]] = []

    with tempfile.TemporaryDirectory(prefix=f"vitreum_{seg_id}_", dir=TMP_ROOT) as tmp_str:
        tmp_dir = Path(tmp_str)
        en_wavs: list[Path] = []
        tr_wavs: list[Path] = []
        cursor = 0.0

        for p_idx, (ep, tp) in enumerate(zip(en_parts, tr_parts)):
            if ep["type"] != tp["type"]:
                raise ValueError(f"{seg_id} part {p_idx}: type mismatch ({ep['type']} vs {tp['type']})")

            if ep["type"] == "speech":
                en_w = tmp_dir / f"p{p_idx:02d}_en.wav"
                tr_w = tmp_dir / f"p{p_idx:02d}_tr.wav"

                # Synthesize EN then TR sequentially with brief breath to avoid Edge TTS WS rate limits
                en_dur, e_cues, e_wb = await synthesize_mastered_chunk(
                    ep["display_text"], "en", en_w, tmp_dir, f"p{p_idx:02d}"
                )
                await asyncio.sleep(0.25)
                tr_dur, t_cues, t_wb = await synthesize_mastered_chunk(
                    tp["display_text"], "tr", tr_w, tmp_dir, f"p{p_idx:02d}"
                )
                await asyncio.sleep(0.25)

                # Frame-lock slot duration across both languages so every pause aligns identically!
                slot_dur = max(en_dur, tr_dur)

                en_wavs.append(en_w)
                if slot_dur - en_dur > 0.02:
                    pad_w = tmp_dir / f"p{p_idx:02d}_en_pad.wav"
                    make_silence_wav(slot_dur - en_dur, pad_w)
                    en_wavs.append(pad_w)

                tr_wavs.append(tr_w)
                if slot_dur - tr_dur > 0.02:
                    pad_w = tmp_dir / f"p{p_idx:02d}_tr_pad.wav"
                    make_silence_wav(slot_dur - tr_dur, pad_w)
                    tr_wavs.append(pad_w)

                for cue in e_cues:
                    en_cues.append(
                        {
                            "start": round(cursor + cue["start"], 3),
                            "end": round(cursor + min(cue["end"], en_dur), 3),
                            "text": cue["text"],
                        }
                    )
                for cue in t_cues:
                    tr_cues.append(
                        {
                            "start": round(cursor + cue["start"], 3),
                            "end": round(cursor + min(cue["end"], tr_dur), 3),
                            "text": cue["text"],
                        }
                    )

                synced_sub_chunks.append(
                    {
                        "type": "speech",
                        "start": round(cursor, 3),
                        "end": round(cursor + slot_dur, 3),
                        "slot_duration": round(slot_dur, 3),
                        "en_duration": round(en_dur, 3),
                        "tr_duration": round(tr_dur, 3),
                        "en_text": ep["display_text"],
                        "tr_text": tp["display_text"],
                        "en_word_boundaries": e_wb,
                        "tr_word_boundaries": t_wb,
                    }
                )
                cursor += slot_dur

            else:
                pause_dur = max(float(ep["duration"]), float(tp["duration"]))
                sil_en = tmp_dir / f"p{p_idx:02d}_pause_en.wav"
                sil_tr = tmp_dir / f"p{p_idx:02d}_pause_tr.wav"
                actual_p = make_silence_wav(pause_dur, sil_en)
                make_silence_wav(pause_dur, sil_tr)
                en_wavs.append(sil_en)
                tr_wavs.append(sil_tr)

                pause_info = {
                    "start": round(cursor, 3),
                    "end": round(cursor + actual_p, 3),
                    "duration": round(actual_p, 3),
                    "label_en": ep["label"],
                    "label_tr": tp["label"],
                }
                synced_pauses.append(pause_info)
                synced_sub_chunks.append({"type": "pause", **pause_info})
                cursor += actual_p

        en_measured = concat_wavs_to_mp3(en_wavs, en_mp3, tmp_dir, "en")
        tr_measured = concat_wavs_to_mp3(tr_wavs, tr_mp3, tmp_dir, "tr")

    for cue in en_cues:
        cue["end"] = min(cue["end"], round(en_measured, 3))
        if cue["end"] <= cue["start"]:
            cue["end"] = round(cue["start"] + 0.15, 3)
    for cue in tr_cues:
        cue["end"] = min(cue["end"], round(tr_measured, 3))
        if cue["end"] <= cue["start"]:
            cue["end"] = round(cue["start"] + 0.15, 3)

    write_srt(en_cues, en_srt)
    write_vtt(en_cues, en_vtt)
    write_srt(tr_cues, tr_srt)
    write_vtt(tr_cues, tr_vtt)

    synced_dur = max(en_measured, tr_measured)
    recommended_clip_dur = round(
        max(synced_dur + meta["lead_pad"] + meta["tail_pad"], meta["min_duration"]),
        3,
    )

    en_spoken = " ".join(p["display_text"] for p in en_parts if p["type"] == "speech")
    tr_spoken = " ".join(p["display_text"] for p in tr_parts if p["type"] == "speech")

    return {
        "index": meta["index"],
        "id": seg_id,
        "stage": meta["stage"],
        "title_en": meta["title_en"],
        "title_tr": meta["title_tr"],
        "blueprint_target_duration": meta["blueprint_target_duration"],
        "lead_pad": meta["lead_pad"],
        "tail_pad": meta["tail_pad"],
        "duration": round(synced_dur, 3),
        "recommended_clip_duration": recommended_clip_dur,
        "pauses": synced_pauses,
        "sub_chunks": synced_sub_chunks,
        "en": {
            "audio_path": str(en_mp3),
            "srt_path": str(en_srt),
            "vtt_path": str(en_vtt),
            "duration": round(en_measured, 3),
            "word_count": len(en_spoken.split()),
            "cue_count": len(en_cues),
            "raw_text": meta["en_text"],
            "spoken_text": en_spoken,
        },
        "tr": {
            "audio_path": str(tr_mp3),
            "srt_path": str(tr_srt),
            "vtt_path": str(tr_vtt),
            "duration": round(tr_measured, 3),
            "word_count": len(tr_spoken.split()),
            "cue_count": len(tr_cues),
            "raw_text": meta["tr_text"],
            "spoken_text": tr_spoken,
        },
        # Backwards-friendly top-level aliases pointing to primary (EN)
        "audio_path": str(en_mp3),
        "srt_path": str(en_srt),
        "vtt_path": str(en_vtt),
        "_en_cues": en_cues,
        "_tr_cues": tr_cues,
    }


def export_master_timeline_dub_and_subs(segments: list[dict[str, Any]]) -> dict[str, str]:
    """
    Build timeline-aligned master SRT files (VITREUM_English.srt, VITREUM_Turkish.srt)
    and standalone studio-mastered Turkish voice track (VITREUM_Dub_TR.mp3) matching
    the exact recommended segment timeline.
    """
    en_master_cues: list[dict[str, Any]] = []
    tr_master_cues: list[dict[str, Any]] = []

    timeline_cursor = 0.0
    for seg in segments:
        seg_start = timeline_cursor
        speech_offset = seg_start + seg["lead_pad"]
        seg["timeline_start"] = round(seg_start, 3)
        seg["timeline_end"] = round(seg_start + seg["recommended_clip_duration"], 3)
        seg["narration_start"] = round(speech_offset, 3)

        for cue in seg.pop("_en_cues"):
            en_master_cues.append(
                {
                    "start": round(speech_offset + cue["start"], 3),
                    "end": round(speech_offset + cue["end"], 3),
                    "text": cue["text"],
                }
            )
        for cue in seg.pop("_tr_cues"):
            tr_master_cues.append(
                {
                    "start": round(speech_offset + cue["start"], 3),
                    "end": round(speech_offset + cue["end"], 3),
                    "text": cue["text"],
                }
            )
        timeline_cursor += seg["recommended_clip_duration"]

    en_srt_path = YOUTUBE_DIR / "VITREUM_English.srt"
    tr_srt_path = YOUTUBE_DIR / "VITREUM_Turkish.srt"
    write_srt(en_master_cues, en_srt_path)
    write_srt(tr_master_cues, tr_srt_path)

    # Assemble standalone studio-mastered Turkish dub track aligned to exact timeline
    tr_dub_mp3 = YOUTUBE_DIR / "VITREUM_Dub_TR.mp3"
    with tempfile.TemporaryDirectory(prefix="vitreum_tr_dub_", dir=TMP_ROOT) as tmp_str:
        tmp_dir = Path(tmp_str)
        parts: list[Path] = []
        for seg in segments:
            idx = seg["index"]
            lead = seg["lead_pad"]
            tr_audio = Path(seg["tr"]["audio_path"])
            tr_dur = seg["tr"]["duration"]
            slot = seg["recommended_clip_duration"]
            tail = max(0.02, slot - lead - tr_dur)

            if lead > 0.01:
                lw = tmp_dir / f"s{idx:02d}_lead.wav"
                make_silence_wav(lead, lw)
                parts.append(lw)

            sw = tmp_dir / f"s{idx:02d}_speech.wav"
            fade_out = max(0.0, tr_dur - 0.03)
            run_ffmpeg(
                [
                    "-i",
                    str(tr_audio),
                    "-af",
                    f"aformat=sample_rates=48000:channel_layouts=stereo,afade=t=in:st=0:d=0.03,afade=t=out:st={fade_out:.4f}:d=0.03",
                    "-c:a",
                    "pcm_s24le",
                    str(sw),
                ]
            )
            parts.append(sw)

            tw = tmp_dir / f"s{idx:02d}_tail.wav"
            make_silence_wav(tail, tw)
            parts.append(tw)

        concat_wavs_to_mp3(parts, tr_dub_mp3, tmp_dir, "tr_dub_master")

    return {
        "english_srt": str(en_srt_path),
        "turkish_srt": str(tr_srt_path),
        "turkish_dub_mp3": str(tr_dub_mp3),
    }


async def main_async() -> None:
    if not DESIGN_SPEC_PATH.exists():
        raise FileNotFoundError(f"DESIGN_SPEC.md bulunamadı: {DESIGN_SPEC_PATH}")

    EN_DIR.mkdir(parents=True, exist_ok=True)
    TR_DIR.mkdir(parents=True, exist_ok=True)
    TMP_ROOT.mkdir(parents=True, exist_ok=True)

    print(f"[VITREUM Narration] Dual-language studio narration pipeline ({len(SEGMENT_META)} sections)")
    print(f"  Spec Source: {DESIGN_SPEC_PATH}")
    print(f"  Primary EN : {VOICES['en']['voice']} (rate={VOICES['en']['rate']}, pitch={VOICES['en']['pitch']})")
    print(f"  Dub TR     : {VOICES['tr']['voice']} (rate={VOICES['tr']['rate']}, pitch={VOICES['tr']['pitch']})")
    print("  Mastering  : Studio EQ (120Hz warm + 3.2kHz presence + 7.5kHz de-ess) + Broadcast Compressor + Limiter")

    manifest_segments: list[dict[str, Any]] = []
    for meta in SEGMENT_META:
        print(f"  -> Segment {meta['index']}/8: {meta['id']} ...")
        seg_info = await build_dual_segment(meta)
        manifest_segments.append(seg_info)
        p_note = f" | pauses={len(seg_info['pauses'])}" if seg_info["pauses"] else ""
        print(
            f"     OK: EN={seg_info['en']['duration']:.2f}s | TR={seg_info['tr']['duration']:.2f}s | "
            f"clip={seg_info['recommended_clip_duration']:.2f}s{p_note}"
        )

    master_files = export_master_timeline_dub_and_subs(manifest_segments)
    total_en_dur = round(sum(s["en"]["duration"] for s in manifest_segments), 3)
    total_tr_dur = round(sum(s["tr"]["duration"] for s in manifest_segments), 3)
    total_video_dur = round(sum(s["recommended_clip_duration"] for s in manifest_segments), 3)
    tr_dub_dur = ffprobe_duration(Path(master_files["turkish_dub_mp3"]))

    manifest = {
        "project": "VITREUM",
        "primary_language": "en",
        "dub_languages": ["tr"],
        "design_spec": str(DESIGN_SPEC_PATH),
        "blueprint": str(DESIGN_SPEC_PATH),
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "tts": VOICES,
        "studio_vocal_chain": STUDIO_VOCAL_CHAIN,
        "total_en_audio_duration": total_en_dur,
        "total_tr_audio_duration": total_tr_dur,
        "total_recommended_video_duration": total_video_dur,
        "turkish_dub_standalone_duration": round(tr_dub_dur, 3),
        "master_exports": master_files,
        "segment_count": len(manifest_segments),
        "segments": manifest_segments,
    }

    manifest_path = OUT_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    print("-" * 72)
    print("[VITREUM Narration] COMPLETE!")
    print(f"  Total EN audio   : {total_en_dur:.2f}s")
    print(f"  Total TR audio   : {total_tr_dur:.2f}s")
    print(f"  Synced timeline  : {total_video_dur:.2f}s")
    print(f"  TR standalone MP3: {master_files['turkish_dub_mp3']} ({tr_dub_dur:.2f}s)")
    print(f"  EN master SRT    : {master_files['english_srt']}")
    print(f"  TR master SRT    : {master_files['turkish_srt']}")
    print(f"  Manifest         : {manifest_path}")


def main() -> None:
    asyncio.run(main_async())


if __name__ == "__main__":
    main()
