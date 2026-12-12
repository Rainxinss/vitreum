#!/usr/bin/env python3
r"""
VITREUM — Automated YouTube 1080p60 Production & Multi-Language Dub Assembly Engine

Assembles 5 milestone gameplay captures (D:\VITREUM\milestones\M1_greybox.mp4 ..
M5_final_boss_showcase.mp4) with studio-mastered dual-language narration,
Venetian Stained Glass RGBA overlays, animated 50/50 Venetian Gold Split-Screen Wipe,
Stage 4 Mute vs. Sound-On A/B test, automatic audio ducking, 2-pass -14 LUFS mastering,
and final-layer burned-in subtitles.

Outputs:
  - D:\VITREUM\youtube\VITREUM_YouTube_EN_1080p60.mp4  (1080p60, H.264 12Mbps, faststart, EN burned subs)
  - D:\VITREUM\youtube\VITREUM_English.srt             (Exact timeline-synced EN subtitles for YouTube CC)
  - D:\VITREUM\youtube\VITREUM_Dub_TR.wav              (Exact timeline-synced 48kHz TR multi-language dub mix)
  - D:\VITREUM\youtube\VITREUM_Dub_TR.mp3              (192kbps TR dub mix ready for YouTube Studio)
  - D:\VITREUM\youtube\VITREUM_Turkish.srt             (Exact timeline-synced TR subtitles for YouTube CC)
  - D:\VITREUM\youtube\verify\frame_01..06.png + qc_report.json
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path
from typing import Any

ROOT_DIR = Path(r"D:\VITREUM")
MILESTONES_DIR = ROOT_DIR / "milestones"
YOUTUBE_DIR = ROOT_DIR / "youtube"
NARRATION_DIR = YOUTUBE_DIR / "narration"
MANIFEST_PATH = NARRATION_DIR / "manifest.json"
OVERLAYS_DIR = YOUTUBE_DIR / "overlays"
VERIFY_DIR = YOUTUBE_DIR / "verify"
BUILD_DIR = ROOT_DIR / "tmp" / "yt_build"

MILESTONE_FILES = {
    "M1": MILESTONES_DIR / "M1_greybox.mp4",
    "M2": MILESTONES_DIR / "M2_mechanics.mp4",
    "M3": MILESTONES_DIR / "M3_shaders_vfx.mp4",
    "M4": MILESTONES_DIR / "M4_audio_feel.mp4",
    "M5": MILESTONES_DIR / "M5_final_boss_showcase.mp4",
}

OUTPUT_VIDEO_EN = YOUTUBE_DIR / "VITREUM_YouTube_EN_1080p60.mp4"
OUTPUT_SRT_EN = YOUTUBE_DIR / "VITREUM_English.srt"
OUTPUT_SRT_TR = YOUTUBE_DIR / "VITREUM_Turkish.srt"
OUTPUT_DUB_TR_WAV = YOUTUBE_DIR / "VITREUM_Dub_TR.wav"
OUTPUT_DUB_TR_MP3 = YOUTUBE_DIR / "VITREUM_Dub_TR.mp3"

FPS = 60
LEVEL_1_END = 480 / FPS
KINTSUGI_END = (480 + 720) / FPS
SPLIT_SOURCE_START = 0.5
SPLIT_SOURCE_END = 5.5  # Keep the 50/50 hold on the jet crossing the flame curtain.
WIDTH = 1920
HEIGHT = 1080
SAMPLE_RATE = 48000
AUDIO_FADE = 0.03  # Mandatory 30ms segment audio fade (zero clicks/pops)


def run_cmd(cmd: list[str], capture: bool = True) -> subprocess.CompletedProcess[str]:
    res = subprocess.run(cmd, capture_output=capture, text=True)
    if res.returncode != 0:
        err = res.stderr if capture else "(see console)"
        raise RuntimeError(f"Command failed ({res.returncode}): {' '.join(cmd)}\n{err}")
    return res


def run_ffmpeg(args: list[str]) -> subprocess.CompletedProcess[str]:
    return run_cmd(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args])


def ffprobe_json(media_path: Path) -> dict[str, Any]:
    res = run_cmd(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
            str(media_path),
        ]
    )
    return json.loads(res.stdout)


def probe_media_info(media_path: Path) -> dict[str, Any]:
    data = ffprobe_json(media_path)
    dur = float(data["format"]["duration"])
    has_audio = any(s.get("codec_type") == "audio" for s in data.get("streams", []))
    v_streams = [s for s in data.get("streams", []) if s.get("codec_type") == "video"]
    a_streams = [s for s in data.get("streams", []) if s.get("codec_type") == "audio"]
    return {
        "duration": dur,
        "has_audio": has_audio,
        "video": v_streams[0] if v_streams else None,
        "audio": a_streams[0] if a_streams else None,
        "format": data.get("format", {}),
    }


def stream_duration(info: dict[str, Any], kind: str) -> float:
    stream = info[kind] or {}
    duration = stream.get("duration")
    return float(duration) if duration not in (None, "N/A") else info["duration"]


def frame_time(seconds: float) -> float:
    return round(seconds * FPS) / FPS


def narration_path(path: str) -> Path:
    return MANIFEST_PATH.parent / path


def escape_ffmpeg_path(p: Path) -> str:
    """Escape Windows path for FFmpeg libass/subtitles filter."""
    s = p.resolve().as_posix()
    s = s.replace(":", r"\:")
    s = s.replace("'", r"\'")
    return s


def parse_srt(srt_path: Path) -> list[dict[str, Any]]:
    content = srt_path.read_text(encoding="utf-8").strip()
    if not content:
        return []
    blocks = re.split(r"\r?\n\r?\n+", content)
    cues: list[dict[str, Any]] = []
    ts_re = re.compile(
        r"(\d{2}):(\d{2}):(\d{2}),(\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2}),(\d{3})"
    )
    for blk in blocks:
        lines = [ln.strip() for ln in blk.splitlines() if ln.strip()]
        if len(lines) < 3:
            continue
        m = ts_re.search(lines[1])
        if not m:
            continue
        h1, m1, s1, ms1, h2, m2, s2, ms2 = map(int, m.groups())
        start = h1 * 3600 + m1 * 60 + s1 + ms1 / 1000.0
        end = h2 * 3600 + m2 * 60 + s2 + ms2 / 1000.0
        text = "\n".join(lines[2:])
        cues.append({"start": start, "end": end, "text": text})
    return cues


def format_srt_ts(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000.0)))
    hrs = ms_total // 3_600_000
    mins = (ms_total % 3_600_000) // 60_000
    secs = (ms_total % 60_000) // 1000
    ms = ms_total % 1000
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def write_srt(cues: list[dict[str, Any]], path: Path) -> None:
    lines: list[str] = []
    for idx, cue in enumerate(cues, start=1):
        lines.append(str(idx))
        lines.append(f"{format_srt_ts(cue['start'])} --> {format_srt_ts(cue['end'])}")
        lines.append(cue["text"])
        lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def synthesize_procedural_cathedral_bgm(duration: float, out_wav: Path) -> None:
    """
    Generate a subtle, warm Venetian Cathedral organ + glass-pad ambient BGM WAV (48kHz stereo)
    using numpy so the video always has cinematic musical glue & authentic ducking even when
    no external --bgm file is supplied.
    """
    import numpy as np

    n_samples = int(math.ceil(duration * SAMPLE_RATE))
    t = np.arange(n_samples, dtype=np.float32) / SAMPLE_RATE

    # Slow cathedral harmonic progression in D Dorian / D minor (warm, mysterious, never intrusive)
    # Chord roots cycling every ~16 seconds: D2 (73.42), Bb1 (58.27), C2 (65.41), A1 (55.00)
    chord_len = 16.0
    roots = [73.42, 58.27, 65.41, 55.00]
    fifths = [110.00, 87.31, 98.00, 82.41]
    ninths = [164.81, 130.81, 146.83, 123.47]
    shimmers = [293.66, 233.08, 261.63, 220.00]

    sig_l = np.zeros(n_samples, dtype=np.float32)
    sig_r = np.zeros(n_samples, dtype=np.float32)

    for idx in range(int(math.ceil(duration / chord_len))):
        s0 = int(idx * chord_len * SAMPLE_RATE)
        s1 = min(n_samples, int((idx + 1) * chord_len * SAMPLE_RATE))
        if s1 <= s0:
            break
        lt = t[s0:s1]
        c_idx = idx % len(roots)
        f1, f2, f3, f4 = roots[c_idx], fifths[c_idx], ninths[c_idx], shimmers[c_idx]

        # Smooth crossfade envelope per chord
        seg_n = s1 - s0
        env = np.ones(seg_n, dtype=np.float32)
        fade_n = min(seg_n // 3, int(2.2 * SAMPLE_RATE))
        if fade_n > 0:
            env[:fade_n] = np.sin(np.linspace(0, math.pi / 2, fade_n, dtype=np.float32))
            env[-fade_n:] = np.sin(np.linspace(math.pi / 2, 0, fade_n, dtype=np.float32))

        lfo = 0.85 + 0.15 * np.sin(2 * math.pi * 0.14 * lt)
        # Warm pipe organ harmonics + airy stained-glass shimmer slightly detuned L/R
        pad_l = (
            0.34 * np.sin(2 * math.pi * f1 * lt)
            + 0.22 * np.sin(2 * math.pi * f2 * lt + 0.3)
            + 0.12 * np.sin(2 * math.pi * f3 * lt)
            + 0.06 * np.sin(2 * math.pi * (f4 * 1.0015) * lt) * lfo
            + 0.03 * np.sin(2 * math.pi * (f4 * 2.0) * lt) * lfo
        )
        pad_r = (
            0.34 * np.sin(2 * math.pi * (f1 * 1.0006) * lt + 0.15)
            + 0.22 * np.sin(2 * math.pi * (f2 * 0.9994) * lt + 0.7)
            + 0.12 * np.sin(2 * math.pi * (f3 * 1.0012) * lt + 0.2)
            + 0.06 * np.sin(2 * math.pi * (f4 * 0.9985) * lt) * lfo
            + 0.03 * np.sin(2 * math.pi * (f4 * 2.002) * lt) * lfo
        )
        sig_l[s0:s1] += pad_l * env
        sig_r[s0:s1] += pad_r * env

    # Subtle gentle pulse for forward devlog momentum
    pulse = 0.88 + 0.12 * np.sin(2 * math.pi * 0.5 * t)
    sig_l *= pulse * 0.28
    sig_r *= pulse * 0.28

    # Interleave 16-bit PCM WAV
    stereo = np.stack([sig_l, sig_r], axis=1)
    stereo = np.clip(stereo, -0.95, 0.95)
    pcm = (stereo * 32767.0).astype(np.int16)

    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(pcm.tobytes())


def extract_slice(
    src_video: Path,
    src_info: dict[str, Any],
    start_sec: float,
    duration: float,
    out_video: Path,
    out_audio: Path,
    zoom: float = 1.0,
    *,
    source_end: float | None = None,
    playback_duration: float | None = None,
) -> None:
    """Fit a source slice to a fixed slot; retime short footage instead of jumping back to its start."""
    video_end = stream_duration(src_info, "video")
    play_span = duration if playback_duration is None else playback_duration
    if source_end is None:
        if start_sec > video_end - 1 / FPS:
            start_sec = max(0.0, video_end - play_span)
        source_end = min(video_end, start_sec + play_span)
    else:
        source_end = min(video_end, source_end)
    if source_end <= start_sec:
        raise ValueError(f"No video in {src_video.name} at {start_sec:.3f}–{source_end:.3f}s")

    speed = (source_end - start_sec) / play_span
    source_span = min(source_end - start_sec, duration * speed)
    seek_args = ["-ss", f"{start_sec:.6f}", "-i", str(src_video)]
    vf_parts = [
        f"trim=end={source_span:.6f}",
        f"scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=increase",
        f"crop={WIDTH}:{HEIGHT}",
    ]
    if zoom > 1.001:
        zw = int(round(WIDTH * zoom))
        zh = int(round(HEIGHT * zoom))
        vf_parts.extend([f"scale={zw}:{zh}:flags=lanczos", f"crop={WIDTH}:{HEIGHT}"])
    vf_parts.extend([
        "settb=AVTB",
        f"setpts=(PTS-STARTPTS)/{speed:.12f}",
        f"fps={FPS}:start_time=0:eof_action=pass",
        f"tpad=stop_mode=clone:stop_duration={duration:.6f}",
        "setsar=1",
        "format=yuv420p",
    ])
    run_ffmpeg(
        [
            *seek_args,
            "-frames:v",
            str(round(duration * FPS)),
            "-an",
            "-vf",
            ",".join(vf_parts),
            "-c:v",
            "libx264",
            "-crf",
            "15",
            "-preset",
            "fast",
            "-pix_fmt",
            "yuv420p",
            "-r",
            str(FPS),
            str(out_video),
        ]
    )

    audio_span = min(source_span, stream_duration(src_info, "audio") - start_sec)
    if src_info["has_audio"] and audio_span > 0:
        tempo_steps = []
        tempo = speed
        while tempo < 0.5 or tempo > 2.0:
            step = 0.5 if tempo < 0.5 else 2.0
            tempo_steps.append(f"atempo={step}")
            tempo /= step
        if not math.isclose(tempo, 1.0):
            tempo_steps.append(f"atempo={tempo:.12f}")
        fade_out_st = max(0.0, audio_span / speed - AUDIO_FADE)
        run_ffmpeg(
            [
                *seek_args,
                "-vn",
                "-af",
                ",".join([
                    f"atrim=end={audio_span:.6f}",
                    f"aformat=sample_rates={SAMPLE_RATE}:channel_layouts=stereo",
                    "asetpts=PTS-STARTPTS",
                    *tempo_steps,
                    f"afade=t=in:st=0:d={AUDIO_FADE}",
                    f"afade=t=out:st={fade_out_st:.6f}:d={AUDIO_FADE}",
                    f"apad=whole_dur={duration:.6f}",
                    f"atrim=end_sample={round(duration * SAMPLE_RATE)}",
                ]),
                "-c:a",
                "pcm_s24le",
                str(out_audio),
            ]
        )
    else:
        run_ffmpeg(
            [
                "-f",
                "lavfi",
                "-i",
                f"anullsrc=r={SAMPLE_RATE}:cl=stereo",
                "-t",
                f"{duration:.6f}",
                "-c:a",
                "pcm_s24le",
                str(out_audio),
            ]
        )


def build_split_screen_wipe(
    m1_path: Path,
    m1_info: dict[str, Any],
    m3_path: Path,
    m3_info: dict[str, Any],
    duration: float,
    wipe_in_start: float,
    hold_start: float,
    hold_end: float,
    wipe_out_end: float,
    out_video: Path,
    out_audio: Path,
    tmp_dir: Path,
) -> None:
    """
    Real 50/50 animated Venetian Gold Split-Screen Wipe:
      - LEFT side  (X < split_x): M1 Greybox (BEFORE)
      - RIGHT side (X >= split_x): M3 Stained Glass Shaders (AFTER)
      - Glowing #D4AF37 + #FFD97D vertical gold divider sweeps right-to-left:
          [0 .. wipe_in_start]      : 100% M1 Greybox (divider off right)
          [wipe_in_start..hold_start]: sweeps W -> W/2
          [hold_start..hold_end]     : pauses dead-center at 50/50!
          [hold_end..wipe_out_end]   : sweeps W/2 -> 0 (revealing 100% M3)
          [wipe_out_end..duration]   : 100% M3 Chapter 1
    """
    m1_clip = tmp_dir / "split_m1.mp4"
    m1_aud = tmp_dir / "split_m1.wav"
    m3_clip = tmp_dir / "split_m3.mp4"
    m3_aud = tmp_dir / "split_m3.wav"

    common_end = min(LEVEL_1_END, stream_duration(m1_info, "video"), stream_duration(m3_info, "video"))
    source_end = min(SPLIT_SOURCE_END, common_end)
    source_start = SPLIT_SOURCE_START if source_end > SPLIT_SOURCE_START + 1 / FPS else 0.0
    extract_slice(m1_path, m1_info, source_start, duration, m1_clip, m1_aud, source_end=source_end)
    extract_slice(m3_path, m3_info, source_start, duration, m3_clip, m3_aud, source_end=source_end)

    d_in = max(1 / FPS, hold_start - wipe_in_start)
    d_out = max(1 / FPS, wipe_out_end - hold_end)

    # Split X expression (M1 on X < split_x, M3 on X >= split_x)
    split_expr = (
        f"if(lt(T,{wipe_in_start:.3f}),W,"
        f"if(lt(T,{hold_start:.3f}),W*(1-0.5*(T-{wipe_in_start:.3f})/{d_in:.3f}),"
        f"if(lt(T,{hold_end:.3f}),W*0.5,"
        f"if(lt(T,{wipe_out_end:.3f}),W*(0.5-0.5*(T-{hold_end:.3f})/{d_out:.3f}),0))))"
    )
    bar_x_expr = (
        f"if(lt(t,{wipe_in_start:.3f}),W+20,"
        f"if(lt(t,{hold_start:.3f}),W*(1-0.5*(t-{wipe_in_start:.3f})/{d_in:.3f})-4,"
        f"if(lt(t,{hold_end:.3f}),W*0.5-4,"
        f"if(lt(t,{wipe_out_end:.3f}),W*(0.5-0.5*(t-{hold_end:.3f})/{d_out:.3f})-4,-20))))"
    )
    core_x_expr = (
        f"if(lt(t,{wipe_in_start:.3f}),W+20,"
        f"if(lt(t,{hold_start:.3f}),W*(1-0.5*(t-{wipe_in_start:.3f})/{d_in:.3f})-1,"
        f"if(lt(t,{hold_end:.3f}),W*0.5-1,"
        f"if(lt(t,{wipe_out_end:.3f}),W*(0.5-0.5*(t-{hold_end:.3f})/{d_out:.3f})-1,-20))))"
    )

    fc = (
        f"[0:v]format=yuv420p,setpts=PTS-STARTPTS[before];"
        f"[1:v]format=yuv420p,setpts=PTS-STARTPTS[after];"
        f"color=c=0xD4AF37:s=8x{HEIGHT}:r={FPS}:d={duration:.4f}[goldbar];"
        f"color=c=0xFFD97D:s=2x{HEIGHT}:r={FPS}:d={duration:.4f}[goldcore];"
        f"[before][after]blend=all_expr='if(lt(X,{split_expr}),A,B)'[splitv];"
        f"[splitv][goldbar]overlay=x='{bar_x_expr}':y=0:shortest=1[withbar];"
        f"[withbar][goldcore]overlay=x='{core_x_expr}':y=0:shortest=1,format=yuv420p[vout]"
    )
    run_ffmpeg(
        [
            "-i",
            str(m1_clip),
            "-i",
            str(m3_clip),
            "-filter_complex",
            fc,
            "-map",
            "[vout]",
            "-an",
            "-frames:v",
            str(round(duration * FPS)),
            "-c:v",
            "libx264",
            "-crf",
            "15",
            "-preset",
            "fast",
            "-pix_fmt",
            "yuv420p",
            "-r",
            str(FPS),
            str(out_video),
        ]
    )

    # Use M3's game audio with 30ms fade-in/out for the split-screen slice
    shutil.copyfile(m3_aud, out_audio)


def concat_video_and_audio_parts(
    video_parts: list[Path],
    audio_parts: list[Path],
    out_video: Path,
    out_audio: Path,
    tmp_dir: Path,
    tag: str,
) -> None:
    if len(video_parts) == 1:
        shutil.copyfile(video_parts[0], out_video)
        shutil.copyfile(audio_parts[0], out_audio)
        return

    v_list = tmp_dir / f"{tag}_vconcat.txt"
    v_list.write_text("\n".join(f"file '{p.as_posix()}'" for p in video_parts), encoding="utf-8")
    run_ffmpeg(
        [
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(v_list),
            "-c:v",
            "libx264",
            "-crf",
            "15",
            "-preset",
            "fast",
            "-pix_fmt",
            "yuv420p",
            "-r",
            str(FPS),
            "-an",
            str(out_video),
        ]
    )

    a_list = tmp_dir / f"{tag}_aconcat.txt"
    a_list.write_text("\n".join(f"file '{p.as_posix()}'" for p in audio_parts), encoding="utf-8")
    run_ffmpeg(
        [
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(a_list),
            "-c:a",
            "pcm_s24le",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            "2",
            str(out_audio),
        ]
    )


def apply_rgba_overlays(
    in_video: Path,
    overlays: list[tuple[Path, float, float]],
    out_video: Path,
) -> None:
    """Composite timed 1920x1080 RGBA PNG overlays with smooth 0.25s fade-in and 0.20s fade-out."""
    if not overlays:
        shutil.copyfile(in_video, out_video)
        return

    args: list[str] = ["-i", str(in_video)]
    fc_lines: list[str] = ["[0:v]format=yuv420p[base0]"]
    cur_label = "base0"

    for idx, (png_path, t_start, t_end) in enumerate(overlays, start=1):
        args.extend(["-loop", "1", "-i", str(png_path)])
        dur = max(0.5, t_end - t_start)
        fade_in = min(0.25, dur * 0.25)
        fade_out = min(0.20, dur * 0.25)
        fo_start = max(t_start + fade_in, t_end - fade_out)
        ov_lbl = f"ov{idx}"
        next_lbl = f"base{idx}"
        fc_lines.append(
            f"[{idx}:v]format=rgba,"
            f"fade=t=in:st={t_start:.3f}:d={fade_in:.3f}:alpha=1,"
            f"fade=t=out:st={fo_start:.3f}:d={fade_out:.3f}:alpha=1[{ov_lbl}]"
        )
        fc_lines.append(
            f"[{cur_label}][{ov_lbl}]overlay=0:0:enable='between(t,{t_start:.3f},{t_end:.3f})':shortest=1[{next_lbl}]"
        )
        cur_label = next_lbl

    fc_lines.append(f"[{cur_label}]format=yuv420p[vout]")
    run_ffmpeg(
        [
            *args,
            "-filter_complex",
            ";".join(fc_lines),
            "-map",
            "[vout]",
            "-an",
            "-c:v",
            "libx264",
            "-crf",
            "15",
            "-preset",
            "fast",
            "-pix_fmt",
            "yuv420p",
            "-r",
            str(FPS),
            str(out_video),
        ]
    )


def render_image_to_video(png_path: Path, duration: float, out_video: Path, out_audio: Path) -> None:
    run_ffmpeg(
        [
            "-loop",
            "1",
            "-i",
            str(png_path),
            "-t",
            f"{duration:.4f}",
            "-vf",
            f"scale={WIDTH}:{HEIGHT},fps={FPS},setsar=1,format=yuv420p",
            "-an",
            "-c:v",
            "libx264",
            "-crf",
            "14",
            "-preset",
            "fast",
            "-pix_fmt",
            "yuv420p",
            "-r",
            str(FPS),
            str(out_video),
        ]
    )
    run_ffmpeg(
        [
            "-f",
            "lavfi",
            "-i",
            f"anullsrc=r={SAMPLE_RATE}:cl=stereo",
            "-t",
            f"{duration:.4f}",
            "-c:a",
            "pcm_s24le",
            str(out_audio),
        ]
    )


def build_narration_master_wav(
    segments: list[dict[str, Any]],
    lang: str,
    out_wav: Path,
    tmp_dir: Path,
) -> None:
    """Place each manifest clip onto its frame-aligned slot with 30ms fades."""
    parts: list[Path] = []
    for seg in segments:
        idx = seg["index"]
        lead = seg["lead_pad"]
        slot_samples = round(seg["timeline_duration"] * SAMPLE_RATE)
        lead_samples = round(lead * SAMPLE_RATE)
        audio_path = narration_path(seg[lang]["audio_path"])
        audio_dur = float(seg[lang]["duration"])

        sw = tmp_dir / f"narr_{lang}_{idx:02d}_speech.wav"
        fade_out_st = max(0.0, audio_dur - AUDIO_FADE)
        run_ffmpeg(
            [
                "-i",
                str(audio_path),
                "-af",
                (
                    f"aformat=sample_rates={SAMPLE_RATE}:channel_layouts=stereo,"
                    f"afade=t=in:st=0:d={AUDIO_FADE:.3f},"
                    f"afade=t=out:st={fade_out_st:.4f}:d={AUDIO_FADE:.3f},"
                    f"adelay={lead_samples}S:all=1,"
                    f"apad=whole_len={slot_samples},atrim=end_sample={slot_samples}"
                ),
                "-c:a",
                "pcm_s24le",
                str(sw),
            ]
        )
        parts.append(sw)

    list_txt = tmp_dir / f"narr_{lang}_concat.txt"
    list_txt.write_text("\n".join(f"file '{p.as_posix()}'" for p in parts), encoding="utf-8")
    run_ffmpeg(
        [
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(list_txt),
            "-c:a",
            "pcm_s24le",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            "2",
            str(out_wav),
        ]
    )


def mix_and_master_audio_2pass(
    narration_wav: Path,
    bgm_wav: Path,
    game_sfx_wav: Path,
    total_duration: float,
    cold_open_mute: tuple[float, float],
    stage4_mute: tuple[float, float],
    stage4_sfx_boost: tuple[float, float],
    out_master_wav: Path,
    out_master_m4a: Path | None,
    out_master_mp3: Path | None,
    tmp_dir: Path,
    tag: str,
) -> dict[str, Any]:
    """
    Mix narration + auto-ducked BGM + auto-ducked Game SFX (with exact Mute Test silence
    and Pure SFX showcase boost), then apply 2-pass linear -14 LUFS loudnorm mastering!
    """
    premix_wav = tmp_dir / f"{tag}_premix_48k.wav"
    bgm_fade_out_st = max(0.0, total_duration - 2.5)

    cm0, cm1 = cold_open_mute
    m0, m1 = stage4_mute
    s0, s1 = stage4_sfx_boost

    # BGM muted during cold-open greybox snap AND throughout Stage 4 Mute+SFX comparison
    bgm_mute_expr = f"between(t,{cm0:.3f},{cm1:.3f})+between(t,{m0:.3f},{s1:.3f})"

    fc = (
        f"[0:a]aformat=sample_fmts=fltp:sample_rates={SAMPLE_RATE}:channel_layouts=stereo,asplit=3[vo][vo_bgm_key][vo_sfx_key];"
        f"[1:a]aformat=sample_fmts=fltp:sample_rates={SAMPLE_RATE}:channel_layouts=stereo,"
        f"atrim=0:{total_duration:.4f},asetpts=PTS-STARTPTS,"
        f"volume=-9dB,"
        f"volume=0:enable='{bgm_mute_expr}',"
        f"afade=t=in:st=0:d=0.4,"
        f"afade=t=out:st={bgm_fade_out_st:.3f}:d=2.5[bgm_prep];"
        f"[bgm_prep][vo_bgm_key]sidechaincompress=threshold=0.022:ratio=7:attack=15:release=450:makeup=1[bgm_ducked];"
        f"[2:a]aformat=sample_fmts=fltp:sample_rates={SAMPLE_RATE}:channel_layouts=stereo,"
        f"atrim=0:{total_duration:.4f},asetpts=PTS-STARTPTS,"
        f"volume=-4dB,"
        f"volume=0:enable='between(t,{m0:.3f},{m1:.3f})',"
        f"volume=+4dB:enable='between(t,{s0:.3f},{s1:.3f})'[sfx_prep];"
        f"[sfx_prep][vo_sfx_key]sidechaincompress=threshold=0.03:ratio=4.5:attack=12:release=380:makeup=1[sfx_ducked];"
        f"[vo][bgm_ducked][sfx_ducked]amix=inputs=3:duration=first:normalize=0[premix]"
    )
    run_ffmpeg(
        [
            "-i",
            str(narration_wav),
            "-i",
            str(bgm_wav),
            "-i",
            str(game_sfx_wav),
            "-filter_complex",
            fc,
            "-map",
            "[premix]",
            "-c:a",
            "pcm_s24le",
            str(premix_wav),
        ]
    )

    # PASS 1: Measure loudness stats for linear 2-pass loudnorm (-14 LUFS)
    p1 = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-i",
            str(premix_wav),
            "-af",
            "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    json_match = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", p1.stderr, flags=re.DOTALL)
    if not json_match:
        raise RuntimeError(f"loudnorm pass 1 did not output JSON:\n{p1.stderr[-800:]}")
    stats = json.loads(json_match.group(0))

    # PASS 2: Linear -14 LUFS mastering + resample back to 48000 Hz!
    ln_filter = (
        f"loudnorm=I=-14:TP=-1.5:LRA=11:"
        f"measured_I={stats['input_i']}:"
        f"measured_TP={stats['input_tp']}:"
        f"measured_LRA={stats['input_lra']}:"
        f"measured_thresh={stats['input_thresh']}:"
        f"offset={stats['target_offset']}:"
        f"linear=true:print_format=summary,"
        f"aresample={SAMPLE_RATE}"
    )
    run_ffmpeg(
        [
            "-i",
            str(premix_wav),
            "-af",
            ln_filter,
            "-c:a",
            "pcm_s24le",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            "2",
            str(out_master_wav),
        ]
    )

    if out_master_m4a is not None:
        run_ffmpeg(
            [
                "-i",
                str(out_master_wav),
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-ar",
                str(SAMPLE_RATE),
                "-ac",
                "2",
                str(out_master_m4a),
            ]
        )

    if out_master_mp3 is not None:
        run_ffmpeg(
            [
                "-i",
                str(out_master_wav),
                "-c:a",
                "libmp3lame",
                "-b:a",
                "192k",
                "-ar",
                str(SAMPLE_RATE),
                "-ac",
                "2",
                str(out_master_mp3),
            ]
        )

    return stats


def measure_ebur128(media_path: Path) -> dict[str, Any]:
    res = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-i",
            str(media_path),
            "-af",
            "ebur128=peak=true",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    text = res.stderr
    i_m = re.findall(r"I:\s*(-?\d+(?:\.\d+)?)\s*LUFS", text)
    tp_m = re.findall(r"Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS", text)
    lra_m = re.findall(r"LRA:\s*(-?\d+(?:\.\d+)?)\s*LU", text)
    return {
        "integrated_lufs": float(i_m[-1]) if i_m else None,
        "true_peak_dbfs": float(tp_m[-1]) if tp_m else None,
        "lra_lu": float(lra_m[-1]) if lra_m else None,
    }


def build_master_srts(segments: list[dict[str, Any]]) -> tuple[int, int]:
    """Recompute master EN and TR SRT files from per-segment SRTs using exact timeline offsets."""
    en_all: list[dict[str, Any]] = []
    tr_all: list[dict[str, Any]] = []
    for seg in segments:
        base_t = float(seg["narration_start"])
        for cue in parse_srt(narration_path(seg["en"]["srt_path"])):
            en_all.append({"start": base_t + cue["start"], "end": base_t + cue["end"], "text": cue["text"]})
        for cue in parse_srt(narration_path(seg["tr"]["srt_path"])):
            tr_all.append({"start": base_t + cue["start"], "end": base_t + cue["end"], "text": cue["text"]})
    write_srt(en_all, OUTPUT_SRT_EN)
    write_srt(tr_all, OUTPUT_SRT_TR)
    return len(en_all), len(tr_all)


def compute_timeline_plan(manifest: dict[str, Any]) -> dict[str, Any]:
    """Compute exact global timestamps for all 8 segments, split-screen, mute test & verification frames."""
    segments = manifest["segments"]
    cursor = 0
    for seg in segments:
        speech = max(float(seg[lang]["duration"]) for lang in ("en", "tr"))
        padded_speech = seg["lead_pad"] + speech + seg.get("tail_pad", 0.0)
        slot = max(seg["recommended_clip_duration"], padded_speech)
        frames = max(1, math.ceil(slot * FPS - 1e-8))
        seg["timeline_start"] = cursor / FPS
        seg["timeline_duration"] = frames / FPS
        seg["narration_start"] = cursor / FPS + seg["lead_pad"]
        cursor += frames
        seg["timeline_end"] = cursor / FPS

    total_dur = cursor / FPS

    # Cold Open greybox hard cut
    seg1 = segments[0]
    c1_a = frame_time(min(3.6, seg1["timeline_duration"] * 0.39))
    cold_open_cut_local = frame_time(min(5.1, seg1["timeline_duration"] * 0.56))
    cold_open_mute = (
        round(seg1["timeline_start"] + cold_open_cut_local, 3),
        round(seg1["timeline_end"], 3),
    )

    # Stage 3 Split-Screen Wipe synced to Seg 5's pause[0]
    seg5 = segments[4]
    p5 = seg5["pauses"][0] if seg5["pauses"] else {"start": 7.0, "end": 9.5, "duration": 2.5}
    split_limit = frame_time(seg5["timeline_duration"] - min(1.0, seg5["timeline_duration"] / 3))
    hold_end_local = frame_time(min(split_limit, seg5["lead_pad"] + p5["end"]))
    hold_start_local = frame_time(min(hold_end_local, seg5["lead_pad"] + p5["start"]))
    wipe_in_start_local = frame_time(max(min(1.0, hold_start_local), hold_start_local - 1.8))
    wipe_out_end_local = frame_time(min(split_limit, hold_end_local + 1.8))
    wipe_duration = frame_time(min(split_limit, wipe_out_end_local + 1 / FPS))
    split_plan = {
        "wipe_in_start": wipe_in_start_local,
        "hold_start": hold_start_local,
        "hold_end": hold_end_local,
        "wipe_out_end": wipe_out_end_local,
        "duration": wipe_duration,
        "global_mid_50_50": round(seg5["timeline_start"] + (hold_start_local + hold_end_local) / 2.0, 3),
    }

    # Stage 4 Mute Test + Pure SFX Showcase synced to Seg 6's pause[0] & pause[1]
    seg6 = segments[5]
    p6_mute = seg6["pauses"][0] if len(seg6["pauses"]) >= 1 else {"start": 5.5, "end": 9.0, "duration": 3.5}
    p6_sfx = seg6["pauses"][1] if len(seg6["pauses"]) >= 2 else {"start": 16.0, "end": 21.5, "duration": 5.5}

    s6_dur = seg6["timeline_duration"]
    mute_local = tuple(frame_time(min(s6_dur, seg6["lead_pad"] + p6_mute[key])) for key in ("start", "end"))
    sfx_local = tuple(frame_time(min(s6_dur, max(mute_local[1], seg6["lead_pad"] + p6_sfx[key]))) for key in ("start", "end"))
    stage4_mute = (round(seg6["timeline_start"] + mute_local[0], 3), round(seg6["timeline_start"] + mute_local[1], 3))
    stage4_sfx = (round(seg6["timeline_start"] + sfx_local[0], 3), round(seg6["timeline_start"] + sfx_local[1], 3))

    # 6 verification screenshot timestamps across the entire video
    seg2 = segments[1]
    seg3 = segments[2]
    seg7 = segments[6]
    seg8 = segments[7]
    verify_points = [
        ("frame_01_cold_open.png", round(seg1["timeline_start"] + 2.2, 2)),
        ("frame_02_ai_alliance.png", round(seg2["timeline_start"] + 7.5, 2)),
        ("frame_03_stage1_greybox.png", round(seg3["timeline_start"] + 2.5, 2)),
        ("frame_04_stage3_splitscreen.png", split_plan["global_mid_50_50"]),
        ("frame_05_stage4_mute_test.png", round((stage4_mute[0] + stage4_mute[1]) / 2.0, 2)),
        ("frame_06_outro_card.png", round(seg8["timeline_end"] - 3.0, 2)),
    ]

    return {
        "total_duration": total_dur,
        "cold_open_first_cut": c1_a,
        "cold_open_cut_local": cold_open_cut_local,
        "cold_open_mute": cold_open_mute,
        "split_plan": split_plan,
        "stage4_mute_local": mute_local,
        "stage4_sfx_local": sfx_local,
        "stage4_mute_global": stage4_mute,
        "stage4_sfx_global": stage4_sfx,
        "boss_finale_global": round(seg7["timeline_start"] + 3.0, 2),
        "verify_points": verify_points,
    }


def assemble_all(bgm_path: Path | None, no_bgm: bool, dry_run: bool) -> None:
    for key in ("TEMP", "TMP", "TMPDIR", "XDG_CACHE_HOME"):
        os.environ[key] = str(BUILD_DIR)

    if not MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Narration manifest missing: {MANIFEST_PATH}. Run generate_narration.py first.")

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8-sig"))
    segments = manifest["segments"]
    plan = compute_timeline_plan(manifest)
    missing_narration = {
        path
        for seg in segments
        for lang in ("en", "tr")
        for key in ("audio_path", "srt_path")
        if not (path := narration_path(seg[lang][key])).is_file()
    }
    if missing_narration:
        paths = "\n  - ".join(str(path) for path in sorted(missing_narration))
        raise FileNotFoundError(f"Missing narration assets from {MANIFEST_PATH}:\n  - {paths}")

    print("=" * 74)
    print("VITREUM — AUTOMATED 1080p60 YOUTUBE + DUAL-LANGUAGE ASSEMBLY ENGINE")
    print("=" * 74)
    print(f"  Total Timeline : {plan['total_duration']:.2f}s ({int(plan['total_duration']//60)}:{plan['total_duration']%60:05.2f})")
    print(f"  Primary Output : {OUTPUT_VIDEO_EN}")
    print(f"  EN Subtitles   : {OUTPUT_SRT_EN}")
    print(f"  TR Dub Track   : {OUTPUT_DUB_TR_WAV} & {OUTPUT_DUB_TR_MP3}")
    print(f"  TR Subtitles   : {OUTPUT_SRT_TR}")
    print("-" * 74)
    for seg in segments:
        print(
            f"  Seg {seg['index']}: [{seg['timeline_start']:6.2f}s -> {seg['timeline_end']:6.2f}s] "
            f"({seg['timeline_duration']:5.2f}s) | {seg['title_en']}"
        )
    print("-" * 74)
    print(f"  Stage 3 Split-Screen 50/50 hold : local {plan['split_plan']['hold_start']:.2f}s..{plan['split_plan']['hold_end']:.2f}s (global mid {plan['split_plan']['global_mid_50_50']:.2f}s)")
    print(f"  Stage 3 Source Windows         : M1+M3 {SPLIT_SOURCE_START:.1f}–{SPLIT_SOURCE_END:.1f}s; M3 full screen {LEVEL_1_END:.1f}–{KINTSUGI_END:.1f}s")
    print(f"  Stage 4 Mute Test (SOUND OFF)   : global {plan['stage4_mute_global'][0]:.2f}s..{plan['stage4_mute_global'][1]:.2f}s")
    print(f"  Stage 4 SFX Showcase (SOUND ON) : global {plan['stage4_sfx_global'][0]:.2f}s..{plan['stage4_sfx_global'][1]:.2f}s")

    # Verify overlays exist
    required_overlays = [
        "cold_open_hook.png",
        "cold_open_greybox_badge.png",
        "title_vitreum.png",
        "ai_alliance_card.png",
        "stage_01_greybox.png",
        "stage_02_mechanics.png",
        "stage_03_shaders.png",
        "stage_04_audio.png",
        "stage_05_boss.png",
        "split_labels.png",
        "audio_muted.png",
        "audio_on.png",
        "outro_card.png",
    ]
    missing_ov = [name for name in required_overlays if not (OVERLAYS_DIR / name).exists()]
    if missing_ov:
        raise FileNotFoundError(f"Missing overlay PNGs in {OVERLAYS_DIR}: {missing_ov}. Run generate_title_cards.py first.")

    missing_m = [f"{k} ({p})" for k, p in MILESTONE_FILES.items() if not p.exists()]
    if dry_run:
        print("-" * 74)
        print("[DRY-RUN] Manifest, EN/TR narration assets and all 13 required overlays verified OK.")
        if missing_m:
            print(f"[DRY-RUN] Waiting for milestone videos: {', '.join(missing_m)}")
        else:
            print("[DRY-RUN] All 5 milestone videos are present and ready for full render!")
        return

    if missing_m:
        raise FileNotFoundError("Missing milestone video(s):\n  - " + "\n  - ".join(missing_m))

    # Probe all 5 milestone files
    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    m_info = {k: probe_media_info(p) for k, p in MILESTONE_FILES.items()}
    m_durations = {k: stream_duration(info, "video") for k, info in m_info.items()}
    for k, info in m_info.items():
        print(f"  Loaded {k}: {m_durations[k]:.2f}s | audio={'YES' if info['has_audio'] else 'NO'}")
    if m_durations["M3"] <= LEVEL_1_END:
        raise ValueError(f"{MILESTONE_FILES['M3'].name} has no Level 5 footage after {LEVEL_1_END:.1f}s")

    # Recompute exact synced master EN & TR SRTs
    en_cues_n, tr_cues_n = build_master_srts(segments)
    print(f"[Subtitles] Master SRTs written: EN ({en_cues_n} cues), TR ({tr_cues_n} cues)")

    VERIFY_DIR.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="run_", dir=BUILD_DIR) as tmp_str:
        tmp_dir = Path(tmp_str)
        seg_videos: list[Path] = []
        seg_audios: list[Path] = []

        # ------------------------------------------------------------------
        # SEGMENT 1 — COLD OPEN (M5 boss clash -> M3 Kintsugi -> M1 Greybox)
        # ------------------------------------------------------------------
        print("[1/8] Building Cold Open...")
        s1_dur = segments[0]["timeline_duration"]
        c1_a = plan["cold_open_first_cut"]
        c1_b = plan["cold_open_cut_local"] - c1_a
        c1_c = s1_dur - plan["cold_open_cut_local"]
        p1_v, p1_a = [], []
        for idx_sub, (mk, st, dur) in enumerate(
            [("M5", max(0.0, m_durations["M5"] - 10.0), c1_a), ("M3", 12.0, c1_b), ("M1", 0.0, c1_c)]
        ):
            if dur <= 0:
                continue
            vp = tmp_dir / f"s01_p{idx_sub}.mp4"
            ap = tmp_dir / f"s01_p{idx_sub}.wav"
            extract_slice(MILESTONE_FILES[mk], m_info[mk], st, dur, vp, ap)
            p1_v.append(vp)
            p1_a.append(ap)
        s1_raw_v, s1_aud = tmp_dir / "s01_raw.mp4", tmp_dir / "s01_aud.wav"
        concat_video_and_audio_parts(p1_v, p1_a, s1_raw_v, s1_aud, tmp_dir, "s01")
        s1_vid = tmp_dir / "s01_final.mp4"
        apply_rgba_overlays(
            s1_raw_v,
            [
                (OVERLAYS_DIR / "cold_open_hook.png", 0.5, c1_a + c1_b - 0.1),
                (OVERLAYS_DIR / "cold_open_greybox_badge.png", c1_a + c1_b + 0.15, s1_dur - 0.25),
            ],
            s1_vid,
        )
        seg_videos.append(s1_vid)
        seg_audios.append(s1_aud)

        # ------------------------------------------------------------------
        # SEGMENT 2 — CONCEPT & 3 AI ALLIANCE (M5 -> M2 -> M3 -> M4)
        # ------------------------------------------------------------------
        print("[2/8] Building Concept & 3 AI Alliance...")
        s2_dur = segments[1]["timeline_duration"]
        c2_1 = frame_time(min(4.4, s2_dur * 0.6))
        c2_2 = frame_time(c2_1 + (s2_dur - c2_1) / 3)
        c2_3 = frame_time(c2_1 + (s2_dur - c2_1) * 2 / 3)
        p2_v, p2_a = [], []
        for idx_sub, (mk, st, dur) in enumerate(
            [("M5", 1.0, c2_1), ("M2", 1.0, c2_2 - c2_1), ("M3", 6.0, c2_3 - c2_2), ("M4", 2.0, s2_dur - c2_3)]
        ):
            if dur <= 0:
                continue
            vp = tmp_dir / f"s02_p{idx_sub}.mp4"
            ap = tmp_dir / f"s02_p{idx_sub}.wav"
            extract_slice(MILESTONE_FILES[mk], m_info[mk], st, dur, vp, ap)
            p2_v.append(vp)
            p2_a.append(ap)
        s2_raw_v, s2_aud = tmp_dir / "s02_raw.mp4", tmp_dir / "s02_aud.wav"
        concat_video_and_audio_parts(p2_v, p2_a, s2_raw_v, s2_aud, tmp_dir, "s02")
        s2_vid = tmp_dir / "s02_final.mp4"
        apply_rgba_overlays(
            s2_raw_v,
            [
                (OVERLAYS_DIR / "title_vitreum.png", 0.35, c2_1 - 0.15),
                (OVERLAYS_DIR / "ai_alliance_card.png", c2_1 + 0.2, s2_dur - 0.6),
            ],
            s2_vid,
        )
        seg_videos.append(s2_vid)
        seg_audios.append(s2_aud)

        # ------------------------------------------------------------------
        # SEGMENT 3 — STAGE 1: GREYBOX & GLASS-CUTTING PHYSICS (M1)
        # ------------------------------------------------------------------
        print("[3/8] Building Stage 1 — Greybox & Glass-Cutting Physics...")
        s3_dur = segments[2]["timeline_duration"]
        s3_raw_v, s3_aud = tmp_dir / "s03_raw.mp4", tmp_dir / "s03_aud.wav"
        extract_slice(MILESTONE_FILES["M1"], m_info["M1"], 0.0, s3_dur, s3_raw_v, s3_aud)
        s3_vid = tmp_dir / "s03_final.mp4"
        apply_rgba_overlays(
            s3_raw_v,
            [(OVERLAYS_DIR / "stage_01_greybox.png", 0.35, min(5.4, s3_dur - 0.5))],
            s3_vid,
        )
        seg_videos.append(s3_vid)
        seg_audios.append(s3_aud)

        # ------------------------------------------------------------------
        # SEGMENT 4 — STAGE 2: WATER, PRISM & AMBER TIME-TRAP (M2)
        # ------------------------------------------------------------------
        print("[4/8] Building Stage 2 — Water, Prism & Amber Time-Trap...")
        s4_dur = segments[3]["timeline_duration"]
        s4_raw_v, s4_aud = tmp_dir / "s04_raw.mp4", tmp_dir / "s04_aud.wav"
        extract_slice(MILESTONE_FILES["M2"], m_info["M2"], 0.0, s4_dur, s4_raw_v, s4_aud)
        s4_vid = tmp_dir / "s04_final.mp4"
        apply_rgba_overlays(
            s4_raw_v,
            [(OVERLAYS_DIR / "stage_02_mechanics.png", 0.35, min(5.4, s4_dur - 0.5))],
            s4_vid,
        )
        seg_videos.append(s4_vid)
        seg_audios.append(s4_aud)

        # ------------------------------------------------------------------
        # SEGMENT 5 — STAGE 3: VENETIAN STAINED GLASS [50/50 GOLD SPLIT WIPE]
        # ------------------------------------------------------------------
        print("[5/8] Building Stage 3 — Venetian Gold 50/50 Split-Screen Wipe...")
        s5_dur = segments[4]["timeline_duration"]
        sp = plan["split_plan"]
        wipe_clip_dur = sp["duration"]

        s5_wipe_v, s5_wipe_a = tmp_dir / "s05_wipe.mp4", tmp_dir / "s05_wipe.wav"
        build_split_screen_wipe(
            MILESTONE_FILES["M1"],
            m_info["M1"],
            MILESTONE_FILES["M3"],
            m_info["M3"],
            duration=wipe_clip_dur,
            wipe_in_start=sp["wipe_in_start"],
            hold_start=sp["hold_start"],
            hold_end=sp["hold_end"],
            wipe_out_end=sp["wipe_out_end"],
            out_video=s5_wipe_v,
            out_audio=s5_wipe_a,
            tmp_dir=tmp_dir,
        )

        s5_rest_v, s5_rest_a = tmp_dir / "s05_rest.mp4", tmp_dir / "s05_rest.wav"
        extract_slice(
            MILESTONE_FILES["M3"], m_info["M3"], LEVEL_1_END, s5_dur - wipe_clip_dur,
            s5_rest_v, s5_rest_a, source_end=KINTSUGI_END,
        )

        s5_raw_v, s5_aud = tmp_dir / "s05_raw.mp4", tmp_dir / "s05_aud.wav"
        concat_video_and_audio_parts(
            [s5_wipe_v, s5_rest_v], [s5_wipe_a, s5_rest_a], s5_raw_v, s5_aud, tmp_dir, "s05",
        )
        s5_vid = tmp_dir / "s05_final.mp4"
        apply_rgba_overlays(
            s5_raw_v,
            [
                (OVERLAYS_DIR / "stage_03_shaders.png", 0.35, max(2.2, sp["wipe_in_start"] - 0.15)),
                (OVERLAYS_DIR / "split_labels.png", sp["wipe_in_start"], sp["wipe_out_end"]),
            ],
            s5_vid,
        )
        seg_videos.append(s5_vid)
        seg_audios.append(s5_aud)

        # ------------------------------------------------------------------
        # SEGMENT 6 — STAGE 4: PROCEDURAL AUDIO [MUTE (3.5s) -> SOUND ON (5.5s)]
        # ------------------------------------------------------------------
        print("[6/8] Building Stage 4 — Mute Test -> Pure Procedural SFX A/B...")
        s6_dur = segments[5]["timeline_duration"]
        m_loc_0, m_loc_1 = plan["stage4_mute_local"]
        sfx_loc_0, sfx_loc_1 = plan["stage4_sfx_local"]

        # Choose an action-packed anchor point inside M4 for the identical A/B replay
        m4_ab_anchor = min(4.0, max(0.0, m_durations["M4"] - 10.0))
        mute_dur = m_loc_1 - m_loc_0
        sfx_dur = sfx_loc_1 - sfx_loc_0
        ab_duration = max(mute_dur, sfx_dur)

        slices_6 = [
            (0.0, m_loc_0, None),
            (m4_ab_anchor, mute_dur, ab_duration),
            (m4_ab_anchor + mute_dur, sfx_loc_0 - m_loc_1, None),
            (m4_ab_anchor, sfx_dur, ab_duration),
            (m4_ab_anchor + sfx_dur, s6_dur - sfx_loc_1, None),
        ]
        p6_v, p6_a = [], []
        for idx_sub, (st_m4, dur_sub, playback_dur) in enumerate(slices_6):
            if dur_sub <= 0:
                continue
            vp = tmp_dir / f"s06_p{idx_sub}.mp4"
            ap = tmp_dir / f"s06_p{idx_sub}.wav"
            extract_slice(
                MILESTONE_FILES["M4"], m_info["M4"], st_m4, dur_sub, vp, ap,
                playback_duration=playback_dur,
            )
            p6_v.append(vp)
            p6_a.append(ap)

        s6_raw_v, s6_aud = tmp_dir / "s06_raw.mp4", tmp_dir / "s06_aud.wav"
        concat_video_and_audio_parts(p6_v, p6_a, s6_raw_v, s6_aud, tmp_dir, "s06")
        s6_vid = tmp_dir / "s06_final.mp4"
        apply_rgba_overlays(
            s6_raw_v,
            [
                (OVERLAYS_DIR / "stage_04_audio.png", 0.35, max(2.2, m_loc_0 - 0.15)),
                (OVERLAYS_DIR / "audio_muted.png", m_loc_0, m_loc_1),
                (OVERLAYS_DIR / "audio_on.png", sfx_loc_0, sfx_loc_1),
            ],
            s6_vid,
        )
        seg_videos.append(s6_vid)
        seg_audios.append(s6_aud)

        # ------------------------------------------------------------------
        # SEGMENT 7 — STAGE 5: THE GLASS SOVEREIGN (BOSS FINALE) (M5)
        # ------------------------------------------------------------------
        print("[7/8] Building Stage 5 — The Glass Sovereign (Boss Finale)...")
        s7_dur = segments[6]["timeline_duration"]
        s7_raw_v, s7_aud = tmp_dir / "s07_raw.mp4", tmp_dir / "s07_aud.wav"
        extract_slice(MILESTONE_FILES["M5"], m_info["M5"], 0.0, s7_dur, s7_raw_v, s7_aud)
        s7_vid = tmp_dir / "s07_final.mp4"
        apply_rgba_overlays(
            s7_raw_v,
            [(OVERLAYS_DIR / "stage_05_boss.png", 0.35, min(5.4, s7_dur - 0.5))],
            s7_vid,
        )
        seg_videos.append(s7_vid)
        seg_audios.append(s7_aud)

        # ------------------------------------------------------------------
        # SEGMENT 8 — OUTRO (M5 Showcase Highlights -> Outro Card)
        # ------------------------------------------------------------------
        print("[8/8] Building Outro Montage & Cathedral Outro Card...")
        s8_dur = segments[7]["timeline_duration"]
        outro_card_dur = frame_time(min(9.0, max(min(6.5, s8_dur / 2), s8_dur * 0.48)))
        montage_dur = s8_dur - outro_card_dur
        xfade_dur = frame_time(min(0.6, montage_dur, outro_card_dur))

        s8_m_v, s8_m_a = tmp_dir / "s08_montage.mp4", tmp_dir / "s08_montage.wav"
        extract_slice(
            MILESTONE_FILES["M5"],
            m_info["M5"],
            max(0.0, m_durations["M5"] - montage_dur - 2.0),
            montage_dur,
            s8_m_v,
            s8_m_a,
        )
        s8_card_v, s8_card_a = tmp_dir / "s08_card.mp4", tmp_dir / "s08_card.wav"
        render_image_to_video(OVERLAYS_DIR / "outro_card.png", outro_card_dur + xfade_dur, s8_card_v, s8_card_a)

        # Smooth 0.6s fade transition from montage into Outro Card
        s8_vid = tmp_dir / "s08_final.mp4"
        s8_aud = tmp_dir / "s08_aud.wav"
        xfade_off = montage_dur - xfade_dur
        run_ffmpeg(
            [
                "-i",
                str(s8_m_v),
                "-i",
                str(s8_card_v),
                "-filter_complex",
                f"[0:v][1:v]xfade=transition=fade:duration={xfade_dur:.6f}:offset={xfade_off:.6f},format=yuv420p[vout]",
                "-map",
                "[vout]",
                "-frames:v",
                str(round(s8_dur * FPS)),
                "-an",
                "-c:v",
                "libx264",
                "-crf",
                "15",
                "-preset",
                "fast",
                "-pix_fmt",
                "yuv420p",
                "-r",
                str(FPS),
                str(s8_vid),
            ]
        )
        run_ffmpeg([
            "-i", str(s8_m_a), "-af", f"apad=whole_len={round(s8_dur * SAMPLE_RATE)}",
            "-c:a", "pcm_s24le", str(s8_aud),
        ])
        seg_videos.append(s8_vid)
        seg_audios.append(s8_aud)

        # ------------------------------------------------------------------
        # CONCATENATE ALL 8 SEGMENTS (VIDEO WITHOUT SUBS + GAME AUDIO TRACK)
        # ------------------------------------------------------------------
        print("[Master] Concatenating 8 segments into 1080p60 master timeline...")
        video_no_subs = tmp_dir / "video_no_subs_1080p60.mp4"
        game_sfx_master = tmp_dir / "game_sfx_master.wav"
        concat_video_and_audio_parts(seg_videos, seg_audios, video_no_subs, game_sfx_master, tmp_dir, "master")
        actual_vid_dur = probe_media_info(video_no_subs)["duration"]

        # ------------------------------------------------------------------
        # PREPARE BGM + DUAL-LANGUAGE AUDIO MIXING & 2-PASS -14 LUFS MASTERING
        # ------------------------------------------------------------------
        bgm_wav = tmp_dir / "bgm_master.wav"
        if no_bgm:
            run_ffmpeg(
                [
                    "-f",
                    "lavfi",
                    "-i",
                    f"anullsrc=r={SAMPLE_RATE}:cl=stereo",
                    "-t",
                    f"{actual_vid_dur + 2.0:.3f}",
                    "-c:a",
                    "pcm_s24le",
                    str(bgm_wav),
                ]
            )
        elif bgm_path and bgm_path.exists():
            run_ffmpeg(
                [
                    "-stream_loop",
                    "-1",
                    "-i",
                    str(bgm_path),
                    "-t",
                    f"{actual_vid_dur + 1.0:.3f}",
                    "-ar",
                    str(SAMPLE_RATE),
                    "-ac",
                    "2",
                    "-c:a",
                    "pcm_s24le",
                    str(bgm_wav),
                ]
            )
        else:
            print("[Audio] Synthesizing subtle Venetian Cathedral organ ambient BGM...")
            synthesize_procedural_cathedral_bgm(actual_vid_dur + 1.0, bgm_wav)

        print("[Audio EN] Mixing narration + ducked BGM + ducked SFX -> 2-pass -14 LUFS...")
        narr_en_wav = tmp_dir / "narration_en_master.wav"
        build_narration_master_wav(segments, "en", narr_en_wav, tmp_dir)
        audio_en_wav = tmp_dir / "audio_en_master_14lufs.wav"
        audio_en_m4a = tmp_dir / "audio_en_master_14lufs.m4a"
        en_ln_stats = mix_and_master_audio_2pass(
            narr_en_wav,
            bgm_wav,
            game_sfx_master,
            actual_vid_dur,
            plan["cold_open_mute"],
            plan["stage4_mute_global"],
            plan["stage4_sfx_global"],
            audio_en_wav,
            audio_en_m4a,
            None,
            tmp_dir,
            "en",
        )

        print("[Audio TR] Mixing Turkish multi-language YouTube dub -> 2-pass -14 LUFS...")
        narr_tr_wav = tmp_dir / "narration_tr_master.wav"
        build_narration_master_wav(segments, "tr", narr_tr_wav, tmp_dir)
        tr_ln_stats = mix_and_master_audio_2pass(
            narr_tr_wav,
            bgm_wav,
            game_sfx_master,
            actual_vid_dur,
            plan["cold_open_mute"],
            plan["stage4_mute_global"],
            plan["stage4_sfx_global"],
            OUTPUT_DUB_TR_WAV,
            None,
            OUTPUT_DUB_TR_MP3,
            tmp_dir,
            "tr",
        )

        # ------------------------------------------------------------------
        # FINAL LAYER: BURN ENGLISH SUBTITLES & ENCODE 1080p60 12Mbps FASTSTART
        # ------------------------------------------------------------------
        print("[Final Render] Burning English subtitles as FINAL LAYER (1080p60, H.264 12Mbps, faststart)...")
        sub_escaped = escape_ffmpeg_path(OUTPUT_SRT_EN)
        sub_style = (
            "FontName=Segoe UI,FontSize=20,Bold=1,"
            "PrimaryColour=&H00E8F2FA,OutlineColour=&H000D0B09,BackColour=&H88000000,"
            "BorderStyle=1,Outline=2.6,Shadow=1.6,Alignment=2,MarginV=44,MarginL=120,MarginR=120"
        )
        run_ffmpeg(
            [
                "-i",
                str(video_no_subs),
                "-i",
                str(audio_en_m4a),
                "-vf",
                f"subtitles='{sub_escaped}':charenc=UTF-8:force_style='{sub_style}'",
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-c:v",
                "libx264",
                "-profile:v",
                "high",
                "-level",
                "4.2",
                "-b:v",
                "12M",
                "-maxrate",
                "15M",
                "-bufsize",
                "24M",
                "-preset",
                "slow",
                "-pix_fmt",
                "yuv420p",
                "-r",
                str(FPS),
                "-c:a",
                "copy",
                "-movflags",
                "+faststart",
                "-shortest",
                str(OUTPUT_VIDEO_EN),
            ]
        )

    # ------------------------------------------------------------------
    # AUTOMATED QC: FFPROBE + EBU R128 + 6 VERIFICATION SCREENSHOTS
    # ------------------------------------------------------------------
    print("[QC] Running ffprobe, EBU R128 loudness audit & extracting 6 verification frames...")
    final_probe = probe_media_info(OUTPUT_VIDEO_EN)
    en_ebur = measure_ebur128(OUTPUT_VIDEO_EN)
    tr_ebur = measure_ebur128(OUTPUT_DUB_TR_WAV)

    extracted_frames: list[dict[str, Any]] = []
    final_dur = final_probe["duration"]
    for fname, ts in plan["verify_points"]:
        clamped_ts = max(0.2, min(final_dur - 0.3, ts))
        out_png = VERIFY_DIR / fname
        run_ffmpeg(
            [
                "-ss",
                f"{clamped_ts:.3f}",
                "-i",
                str(OUTPUT_VIDEO_EN),
                "-frames:v",
                "1",
                "-q:v",
                "2",
                str(out_png),
            ]
        )
        extracted_frames.append({"file": str(out_png), "timestamp_sec": clamped_ts})

    qc_report = {
        "output_video_en": str(OUTPUT_VIDEO_EN),
        "output_srt_en": str(OUTPUT_SRT_EN),
        "output_dub_tr_wav": str(OUTPUT_DUB_TR_WAV),
        "output_dub_tr_mp3": str(OUTPUT_DUB_TR_MP3),
        "output_srt_tr": str(OUTPUT_SRT_TR),
        "duration_sec": round(final_dur, 3),
        "video_stream": final_probe["video"],
        "audio_stream": final_probe["audio"],
        "loudness_en_ebur128": en_ebur,
        "loudness_tr_dub_ebur128": tr_ebur,
        "loudnorm_pass1_en": en_ln_stats,
        "loudnorm_pass1_tr": tr_ln_stats,
        "verification_frames": extracted_frames,
    }
    qc_path = VERIFY_DIR / "qc_report.json"
    qc_path.write_text(json.dumps(qc_report, indent=2), encoding="utf-8")

    print("=" * 74)
    print("[VITREUM Assembly] PRODUCTION COMPLETE!")
    print(f"  Master Video (EN) : {OUTPUT_VIDEO_EN} ({final_dur:.2f}s)")
    print(f"  EN Loudness       : {en_ebur['integrated_lufs']} LUFS | Peak {en_ebur['true_peak_dbfs']} dBFS")
    print(f"  TR Dub Loudness   : {tr_ebur['integrated_lufs']} LUFS | Peak {tr_ebur['true_peak_dbfs']} dBFS")
    print(f"  TR Dub Tracks     : {OUTPUT_DUB_TR_WAV} & {OUTPUT_DUB_TR_MP3}")
    print(f"  Subtitles         : {OUTPUT_SRT_EN} & {OUTPUT_SRT_TR}")
    print(f"  QC & 6 Frames     : {VERIFY_DIR}")
    print("=" * 74)


def main() -> None:
    sys.dont_write_bytecode = True
    parser = argparse.ArgumentParser(description="Assemble VITREUM 1080p60 YouTube video (EN) + Turkish Multi-Language Dub.")
    parser.add_argument("--bgm", type=Path, default=None, help="Optional custom background music audio file.")
    parser.add_argument("--no-bgm", action="store_true", help="Disable BGM synthesis and mix voice + game SFX only.")
    parser.add_argument("--dry-run", action="store_true", help="Verify manifest, overlays & print full timeline without rendering.")
    args = parser.parse_args()
    assemble_all(bgm_path=args.bgm, no_bgm=args.no_bgm, dry_run=args.dry_run)


if __name__ == "__main__":
    main()
