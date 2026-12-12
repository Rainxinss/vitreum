#!/usr/bin/env python3
"""Render VITREUM's 60 fps event log to 48 kHz PCM and optionally mux AAC.

python scripts/render_offline_audio.py clip.mp4.audio.json --out mix.wav
python scripts/render_offline_audio.py --mux clip.mp4 --ambient-music --out final.mp4

Input: {fps: 60, frames: N, events: [{frame, type, pitch, gain, pan, meta}]}.
Frames are zero-based. Pitch is a frequency ratio, gain is linear, pan is -1..1.
Bare arrays also work: use --frames or --mux to include trailing silence exactly.
"""

import argparse
import json
import math
from fractions import Fraction
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import wave

import numpy as np


RATE = 48_000
FPS = 60
SPF = RATE // FPS
TAU = 2 * np.pi
MASTER_GAIN = 10 ** (-5 / 20)  # Leave space for the devlog narration and AAC overshoot.
# Dry length (seconds), amplitude, hall send. Keep headroom for layered events.
VOICES = {
    "scribe":       (0.34, 0.15, 0.13),
    "cut":          (1.10, 0.50, 0.24),
    "rotate":       (0.78, 0.24, 0.20),
    "weld":         (1.45, 0.36, 0.25),
    "shatter":      (1.55, 0.69, 0.31),
    "water":        (1.40, 0.28, 0.14),
    "laser":        (1.10, 0.28, 0.23),
    "prism":        (1.75, 0.32, 0.32),
    "amber_freeze": (2.60, 0.58, 0.47),
    "explosion":    (1.90, 0.78, 0.23),
    "boss_hit":     (2.85, 0.63, 0.39),
    "win":          (4.30, 0.58, 0.44),
}


def timebase(seconds):
    return np.arange(round(seconds * RATE)) / RATE


def envelope(t, attack, decay):
    return -np.expm1(-t / attack) * np.exp(-t / decay)


def band(rng, n, low, high):
    """Synthesize unit-RMS noise between two smooth spectral shoulders."""
    bins = np.fft.rfftfreq(n, 1 / RATE)
    spectrum = rng.standard_normal(len(bins)) + 1j * rng.standard_normal(len(bins))
    spectrum *= (1 - np.exp(-(bins / low) ** 4)) * np.exp(-(bins / high) ** 4)
    noise = np.fft.irfft(spectrum, n)
    return noise / max(1e-12, noise.std())


def modes(t, pitch, partials, attack=0.0006):
    sound = np.zeros_like(t)
    for freq, level, decay in partials:
        if freq * pitch < RATE * 0.47:
            sound += level * np.sin(TAU * freq * pitch * t) * envelope(t, attack, decay)
    return sound


def drop(t, pitch, start, end, tau):
    # Integrate the instantaneous frequency so a falling pitch never reverses.
    cycles = end * t - (start - end) * tau * np.expm1(-t / tau)
    return np.sin(TAU * pitch * cycles)


def scatter(sound, rng, pitch, count, span, frequencies, decay, level):
    """Small impacts: inharmonic rim modes, contact click and a weaker rebound."""
    for _ in range(count):
        start = span * rng.random() ** 1.6
        freq = rng.uniform(*frequencies) * pitch
        life = decay * rng.uniform(0.55, 1.45)
        t = timebase(5 * life)
        grain = modes(t, 1, [(freq, 1, life), (freq * 1.63, 0.44, life * 0.54),
                             (freq * 2.71, 0.23, life * 0.35)], 0.00018)
        grain += rng.standard_normal(len(t)) * 0.27 * envelope(t, 0.00008, 0.0015)
        grain *= level * rng.uniform(0.5, 1) * np.exp(-start / span)
        for at, strength in ((start, 1), (start + rng.uniform(0.027, 0.13), 0.29)):
            i = round(at * RATE)
            dst = sound[i:i + len(grain)]
            dst += strength * grain[:len(dst)]


def pipe_tone(t, hz, phase):
    # A second, slightly mistuned rank and slow wind-pressure modulation.
    x = TAU * hz * t + 0.055 * np.sin(TAU * 4.1 * t + phase)
    return (np.sin(x) + 0.40 * np.sin(2 * x + 0.1) + 0.17 * np.sin(3 * x)
            + 0.09 * np.sin(4 * x) + 0.32 * np.sin(1.0023 * x + phase))


def voice(kind, pitch, rng):
    seconds, amplitude, _ = VOICES[kind]
    t = timebase(seconds)
    n = len(t)
    if kind == "scribe":
        grit = band(rng, n, 3700, 10100)
        pressure = np.interp(t, np.linspace(0, seconds, 27), rng.uniform(0.2, 1, 27))
        edge = TAU * pitch * (2520 * t + 420 * t**2) + 0.65 * np.sin(TAU * 89 * t)
        y = (0.49 * grit + 0.32 * np.sin(edge) + 0.10 * np.sin(2.02 * edge))
        y *= pressure * np.sin(np.pi * t / seconds) ** 0.55
    elif kind == "cut":
        y = band(rng, n, 1200, 13500) * 0.42 * envelope(t, 0.0001, 0.008)
        y += modes(t, pitch, [(1100, 0.62, 0.24), (2340, 0.40, 0.17),
                              (3890, 0.24, 0.12), (3898, 0.11, 0.09), (290, 0.35, 0.023)])
        scatter(y, rng, pitch, 4, 0.08, (2800, 6500), 0.026, 0.13)
    elif kind == "rotate":
        y = band(rng, n, 270, 2900) * 0.16 * envelope(t, 0.043, 0.13)
        y *= 1 + 0.49 * np.sin(TAU * (10 * t + 14 * t**2))
        y += modes(t, pitch, [(674, 0.36, 0.19), (1331, 0.28, 0.15),
                              (1340, 0.22, 0.16), (2280, 0.20, 0.09)], 0.025)
        scatter(y, rng, pitch, 5, 0.31, (1450, 3400), 0.058, 0.24)
    elif kind == "weld":
        heat = band(rng, n, 650, 6200) * (0.5 + np.abs(band(rng, n, 22, 87)))
        y = heat * 0.17 * envelope(t, 0.025, 0.28)
        for i, hz in enumerate((293.66, 440, 587.33, 739.99, 880, 1318.51)):
            u = np.maximum(0, t - i * 0.066)
            phase = TAU * hz * pitch * (u + 0.014 * np.expm1(-u / 0.14))
            y += (np.sin(phase) + 0.22 * np.sin(2.006 * phase)) * envelope(u, 0.047, 0.32) * 0.31
        scatter(y, rng, pitch, 17, 0.52, (2500, 7300), 0.006, 0.14)
    elif kind == "shatter":
        y = 0.67 * drop(t, pitch, 205, 68, 0.044) * envelope(t, 0.0009, 0.11)
        y += 0.34 * band(rng, n, 900, 12400) * envelope(t, 0.00025, 0.044)
        y += modes(t, pitch, [(483, 0.26, 0.13), (973, 0.23, 0.09), (1840, 0.17, 0.10)])
        scatter(y, rng, pitch, 32, 0.92, (1250, 7600), 0.075, 0.35)
    elif kind == "water":
        flow = band(rng, n, 115, 1400) * (0.86 + 0.15 * band(rng, n, 3, 14))
        y = 0.36 * flow * envelope(t, 0.08, 0.50)
        y += 0.22 * band(rng, n, 2700, 10500) * envelope(t, 0.025, 0.33)
        for _ in range(22):
            u = np.maximum(0, t - rng.uniform(0, 0.72))
            hz = rng.uniform(420, 1570)
            y += 0.18 * drop(u, pitch, hz, 1.46 * hz, 0.022) * envelope(u, 0.003, 0.024)
    elif kind in ("laser", "prism"):
        y = np.zeros(n)
        for i, hz in enumerate((440, 660, 880, 1320, 1763) if kind == "prism" else (554.37, 1108.73, 1663.1)):
            u = np.maximum(0, t - 0.04 * i)
            x = TAU * hz * pitch * (u + 0.019 * np.expm1(-u / 0.08))
            fm = 0.58 * np.sin(2.01 * x) * np.exp(-u / 0.22)
            y += (np.sin(x + fm) + 0.35 * np.sin(1.004 * x)) * envelope(u, 0.053, seconds / 4) * 0.31
        y += 0.055 * band(rng, n, 5200, 10000) * envelope(t, 0.09, 0.23)
    elif kind == "amber_freeze":
        low = drop(t, pitch, 172, 36, 0.21) + 0.29 * drop(t, pitch, 345, 72, 0.21)
        y = low * envelope(t, 0.012, 0.52)
        y += 0.14 * band(rng, n, 140, 980) * envelope(t, 0.05, 0.33)
        glass = modes(t, pitch, [(831, 0.25, 0.28), (1250, 0.17, 0.28), (1664, 0.14, 0.2)])
        y += glass
        for k in range(1, 6):
            offset = round(0.31 * RATE * k)
            y[offset:] += glass[:-offset] * 0.61**k
    elif kind == "explosion":
        y = drop(t, pitch, 152, 41, 0.042) * envelope(t, 0.0018, 0.33)
        y += 0.46 * band(rng, n, 35, 285) * envelope(t, 0.009, 0.32)
        y += 0.26 * band(rng, n, 330, 6900) * envelope(t, 0.0003, 0.083)
        for _ in range(30):
            i = int(rng.exponential(0.15) * RATE)
            dst = y[i:i + 600]
            dst += rng.standard_normal(len(dst)) * 0.23 * np.exp(-t[:len(dst)] / 0.002 - i / (RATE * 0.4))
    elif kind == "boss_hit":
        y = modes(t, pitch, [(98, 0.51, 0.89), (196, 0.46, 0.69), (233, 0.32, 0.58),
                              (294, 0.22, 0.51), (393, 0.28, 0.47), (585, 0.19, 0.40),
                              (589, 0.16, 0.36), (1040, 0.14, 0.24)], 0.003)
        y += 0.35 * band(rng, n, 1200, 11500) * envelope(t, 0.0001, 0.016)
        scatter(y, rng, pitch, 11, 0.32, (1600, 4800), 0.061, 0.25)
    elif kind == "win":
        y = np.zeros(n)
        for i, hz in enumerate((73.42, 146.83, 220, 293.66, 369.99, 440, 587.33)):
            u = np.maximum(0, t - i * 0.063)
            gate = -np.expm1(-u / 0.13) * np.exp(-np.maximum(0, u - 1.62) / 0.54)
            y += pipe_tone(u, hz * pitch, i * 1.61) * gate * (0.15 if i < 3 else 0.10)
        for i, hz in enumerate((587.33, 739.99, 880, 1174.66, 1760)):
            u = np.maximum(0, t - 0.17 * i)
            y += modes(u, pitch, [(hz, 0.25, 0.68), (hz * 2.12, 0.10, 0.43),
                                   (hz * 3.51, 0.07, 0.25)], 0.003)
    else:
        raise ValueError(f"Unknown event: {kind}")
    y[-960:] *= np.linspace(1, 0, 960)
    return y * amplitude


def pan_gains(pan):
    angle = (pan + 1) * math.pi / 4
    return math.cos(angle), math.sin(angle)


def workshop(mix, send, rng):
    # Six-second bars, with suspended upper voices across the chord changes.
    progression = [(38, 45, 53, 60, 64), (34, 41, 53, 57, 62),
                   (41, 48, 52, 57, 60), (36, 43, 52, 55, 62),
                   (31, 43, 50, 58, 65), (33, 45, 52, 56, 62)]
    t = timebase(9)
    swell = np.sin(np.clip(t / 3, 0, 1) * np.pi / 2) ** 2
    swell *= np.sin(np.clip((9 - t) / 3, 0, 1) * np.pi / 2) ** 2
    for bar, start in enumerate(range(0, len(mix), RATE * 6)):
        chord = progression[bar % len(progression)]
        length = min(len(t), len(mix) - start)
        u = t[:length]
        for i, midi in enumerate(chord):
            hz = 440 * 2 ** ((midi - 69) / 12)
            pad = pipe_tone(u, hz, rng.uniform(0, TAU)) * swell[:length] * 0.009
            if i >= 2:
                delay = (i - 2) * 1.45 + rng.uniform(0.3, 1.1)
                pluck = np.maximum(0, u - delay)
                pad += modes(pluck, 1, [(2*hz, 0.021, 0.76), (4.01*hz, 0.008, 0.36),
                                         (6.3*hz, 0.003, 0.21)], 0.012)
            for channel, gain in enumerate(pan_gains((0, -0.27, 0.54, -0.61, 0.23)[i])):
                mix[start:start + length, channel] += pad * gain
            send[start:start + length] += pad * 0.32


def hall(mix, send, rng):
    """Overlap-add convolution with stereo early reflections and a darker late field."""
    block = 65536
    t = timebase(1.32)
    for channel in range(2):
        impulse = band(rng, len(t), 130, 4700) * np.exp(-t / 0.17)
        impulse += band(rng, len(t), 70, 1400) * np.exp(-t / 0.32) * 0.63
        impulse[:round(RATE * 0.038)] = 0
        impulse *= 0.67 / np.linalg.norm(impulse)
        for delay, gain in ((0.017, 0.31), (0.028, -0.21), (0.049, 0.14), (0.071, 0.12)):
            impulse[round((delay + rng.uniform(-0.003, 0.003)) * RATE)] += gain
        response = np.fft.rfft(impulse, 2 * block)
        for start in range(0, len(send), block):
            chunk = send[start:start + block]
            if not np.any(chunk):
                continue
            wet = np.fft.irfft(np.fft.rfft(chunk.astype(float), 2 * block) * response)
            dst = mix[start:start + len(wet), channel]
            dst += wet[:len(dst)]


def render(events, frames, ambient, seed, path):
    samples = frames * SPF
    mix = np.zeros((samples, 2), dtype=np.float32)
    send = np.zeros(samples, dtype=np.float32)
    for index, event in enumerate(events):
        kind = event["type"]
        start = event["frame"] * SPF
        if not event.get("gain", 1):
            continue
        rng = np.random.default_rng([seed, 0, index])
        y = voice(kind, event.get("pitch", 1), rng)[:samples - start] * event.get("gain", 1)
        end = start + len(y)
        for channel, gain in enumerate(pan_gains(event.get("pan", 0))):
            mix[start:end, channel] += y * gain
        send[start:end] += y * VOICES[kind][2]
    if ambient:
        workshop(mix, send, np.random.default_rng([seed, 1]))
    hall(mix, send, np.random.default_rng([seed, 2]))
    fade = min(480, samples)
    mix[-fade:] *= np.linspace(1, 0, fade)[:, None]
    peak = 0
    with wave.open(str(path), "wb") as out:
        out.setparams((2, 2, RATE, samples, "NONE", "not compressed"))
        for start in range(0, samples, RATE):
            chunk = mix[start:start + RATE] * MASTER_GAIN
            # Stereo-linked soft knee. Quiet passages and silent frames stay untouched.
            level = np.max(np.abs(chunk), axis=1)
            loud = level > 0.53
            limited = 0.53 + 0.20 * np.tanh((level[loud] - 0.53) / 0.20)
            chunk[loud] *= (limited / level[loud])[:, None]
            peak = max(peak, float(np.max(np.abs(chunk))))
            out.writeframesraw(np.rint(chunk * 32767).astype("<i2").tobytes())
    return peak


def video_frames(video):
    command = ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
               "stream=avg_frame_rate,nb_frames,nb_read_frames", "-of", "json"]
    for flags, key in [([], "nb_frames"), (["-count_frames"], "nb_read_frames")]:
        streams = json.loads(subprocess.check_output(command + flags + [str(video)]))["streams"]
        rate = streams[0].get("avg_frame_rate") if streams else None
        if not rate or rate == "0/0" or Fraction(rate) != FPS:
            raise ValueError(f"{video}: expected a 60 fps video")
        count = streams[0].get(key)
        if count and count != "N/A":
            return int(count)
    raise ValueError(f"Could not count frames: {video}")


def load_events(path, frames, video):
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if isinstance(data, list):
        data = {"events": data}
    if not isinstance(data, dict) or not isinstance(data.get("events"), list):
        raise ValueError("Expected an event array or an object containing 'events'")
    if data.get("fps", FPS) != FPS:
        raise ValueError("Expected a 60 fps event log")
    events = data["events"]
    for i, event in enumerate(events):
        if not isinstance(event, dict) or type(event.get("frame")) is not int or event["frame"] < 0:
            raise ValueError(f"Event {i}: expected a nonnegative integer frame")
        if not isinstance(event.get("type"), str) or event["type"] not in VOICES:
            raise ValueError(f"Event {i}: unsupported type {event.get('type')!r}")
        for key, low, high in (("gain", 0, 100), ("pitch", 0.01, 4), ("pan", -1, 1)):
            value = event.get(key, 0 if key == "pan" else 1)
            if type(value) not in (int, float) or not low <= value <= high:
                raise ValueError(f"Event {i}: {key} must be in [{low}, {high}]")

    counts = [n for n in (frames, data.get("frames", data.get("totalFrames")),
                         video_frames(video) if video else None) if n is not None]
    if any(type(n) is not int or n <= 0 for n in counts) or len(set(counts)) > 1:
        raise ValueError(f"Invalid or conflicting frame counts: {counts}")
    if counts:
        frames = counts[0]
    elif events:
        frames = max(e["frame"] + math.ceil((VOICES[e["type"]][0] + 1.32) * FPS) for e in events)
    else:
        raise ValueError("Empty event list: supply --frames or --mux")
    if any(e["frame"] >= frames for e in events):
        raise ValueError(f"Event outside the clip: frames must be 0..{frames - 1}")
    return events, frames


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("json", type=Path, nargs="?", help="capture sidecar; defaults to <mux>.audio.json")
    parser.add_argument("--events", type=Path, help="alternative to positional JSON path")
    parser.add_argument("--frames", type=int, help="exact duration for bare event arrays")
    parser.add_argument("--ambient-music", action="store_true", help="add the Venetian workshop bed")
    parser.add_argument("--seed", type=int, default=1729)
    parser.add_argument("--mux", type=Path, help="copy video and add 256 kbps AAC stereo")
    parser.add_argument("--wav", type=Path, help="explicit path for the PCM master")
    parser.add_argument("--out", type=Path, help="output WAV, or MP4 with --mux")
    args = parser.parse_args()
    if args.events and args.json:
        parser.error("Specify only one JSON file")
    source = args.events or args.json
    if not source and args.mux:
        source = Path(str(args.mux) + ".audio.json")
    if not source or args.seed < 0:
        parser.error("Provide an event log or --mux and use a nonnegative seed")
    if not args.mux and args.out and args.wav:
        parser.error("Choose either --wav or --out for WAV output")
    base = source.name.removesuffix(".audio.json").removesuffix(".json").removesuffix(".mp4")
    wav = args.wav or (args.out if not args.mux else None) or source.with_name(base + ".wav")
    output = None
    if args.mux:
        output = args.out or args.mux.with_name(args.mux.stem + "_muxed.mp4")
        if output.suffix.lower() != ".mp4" or output.resolve() == args.mux.resolve():
            parser.error("Choose a separate .mp4 output path")
    if wav.suffix.lower() != ".wav" or wav.resolve() == source.resolve():
        parser.error("Choose a separate .wav output path")
    try:
        events, frames = load_events(source, args.frames, args.mux)
        wav.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=wav.parent) as tmp:
            master = Path(tmp) / "master.wav"
            peak = render(events, frames, args.ambient_music, args.seed, master)
            master.replace(wav)
        print(f"{wav}: {frames} frames, {frames * SPF} stereo samples, 48000 Hz PCM16, peak {peak:.4f}")
        if output:
            output.parent.mkdir(parents=True, exist_ok=True)
            with TemporaryDirectory(dir=output.parent) as tmp:
                muxed = Path(tmp) / "muxed.mp4"
                subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", str(args.mux.resolve()),
                                "-i", str(wav.resolve()), "-map", "0:v:0", "-map", "1:a:0",
                                "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-ar", str(RATE),
                                "-movflags", "+faststart", str(muxed)], check=True)
                if video_frames(muxed) != frames:
                    raise ValueError("Muxed video frame count changed")
                muxed.replace(output)
            print(f"Muxed: {output}")
    except (OSError, ValueError, subprocess.CalledProcessError, wave.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
