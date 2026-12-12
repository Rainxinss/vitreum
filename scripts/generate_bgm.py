"""Render the VITREUM devlog score. Requires NumPy, SciPy, ffmpeg and ffprobe."""
import json
import math
import os
from pathlib import Path
import subprocess
import wave

ROOT = Path(__file__).resolve().parents[1]
os.environ["TMP"] = os.environ["TEMP"] = str(ROOT / "tmp")

import numpy as np
from scipy import signal

VIDEO = ROOT / "youtube"
OUTPUT = VIDEO / "bgm_venetian.wav"
RATE = 48000
SR = RATE // 2  # All instruments are band-limited below 10 kHz.
TAU = math.tau
TARGET = -18.0


def hz(note):
    semitones = "C D EF G A B".index(note[0]) + (note[1] == "#") - (note[1] == "b")
    return 440 * 2 ** ((12 * int(note[-1]) + semitones - 57) / 12)


def clock(seconds):
    return np.arange(round(seconds * SR)) / SR


def ease(t):
    return 0.5 - 0.5 * np.cos(np.pi * np.clip(t, 0, 1))


def filter_audio(x, cutoff, kind="lowpass", order=2):
    sos = signal.butter(order, cutoff, kind, fs=SR, output="sos")
    return signal.sosfilt(sos, x, axis=-1).astype(np.float32)


def pause(segment, index=0):
    p = segment["pauses"][index]
    return tuple(segment["narration_start"] + p[k] for k in ("start", "end"))


# Bass, tenor, alto and upper stop. Keep common tones across inversions.
CHORDS = {
    "Dm9": "D2 A2 F3 E4", "Dm": "D2 D3 F3 A3", "D6m": "D2 A2 F3 B3",
    "DmF": "F2 A2 D3 A3", "DmA": "A1 F3 A3 D4", "D5": "D2 A2 D3 A3",
    "G": "G2 D3 G3 B3", "G6": "G2 D3 B3 E4", "GB": "B1 D3 G3 D4",
    "GD": "D2 B2 G3 D4", "Gm": "G2 D3 G3 Bb3", "Gm9": "G2 Bb2 F3 A3",
    "C": "C2 G2 E3 C4", "C9": "C2 G2 E3 D4", "CE": "E2 G2 C3 G3",
    "F": "F2 C3 F3 A3", "F7+": "F2 C3 A3 E4", "FA": "A1 C3 F3 C4",
    "Bb": "Bb1 F2 D3 A3", "BbD": "D2 Bb2 F3 D4", "Em": "E2 B2 G3 D4",
    "Am": "A1 E3 A3 C4", "Asus": "A1 E3 G3 D4", "A7": "A1 E3 G3 C#4",
    "D": "D2 A2 F#3 D4", "D69": "D2 A2 F#3 B3",
}


class Score:
    def __init__(self, duration):
        self.rng = np.random.default_rng(1473)
        self.bed = np.zeros((2, round(duration * SR)), np.float32)
        self.glass = np.zeros_like(self.bed)
        self.strings = np.zeros_like(self.bed)

    @staticmethod
    def place(bus, start, sample, gain, pan=0):
        pos = round(start * SR)
        part = bus[:, pos:pos + len(sample)]
        angle = (1 + pan) * np.pi / 4
        part[0] += sample[:part.shape[1]] * (gain * math.cos(angle))
        part[1] += sample[:part.shape[1]] * (gain * math.sin(angle))

    def choir(self, start, length, chord, gain, swell=0.16):
        # Fixed flue stop under two bowed ranks. Each desk has its own bow speed.
        for i, note in enumerate(CHORDS[chord].split()):
            f = hz(note)
            release = (0.52, 0.76, 0.88, 1.05)[i]
            t = clock(length + release)
            attack = min(length * 0.34, (0.21, 0.41, 0.56, 0.73)[i])
            env = ease(t / attack) * ease((length + release - t) / (release + 0.2))
            env *= 0.87 + swell * np.sin(np.pi * t / length) + 0.04 * np.sin(10 * t + i)
            theta = TAU * f * t
            level = gain * (0.53, 0.35, 0.29, 0.205)[i]
            organ = np.sin(theta) + 0.29 * np.sin(2 * theta) + 0.102 * np.sin(3 * theta)
            self.place(self.bed, start, env * organ, level * 0.69, (0, -0.2, 0.17, 0.32)[i])
            for side in (-1, 1):
                rate = self.rng.uniform(4.35, 5.35)
                drift = 0.0014 * np.sin(TAU * rate * t) * ease(t / 0.55) / rate
                phase = theta * 2 ** (side * (1.3 + i) / 1200)
                phase += f * (drift + 0.0006 * np.sin(3.1 * t + i)) + self.rng.uniform(-1, 1)
                bow = np.sin(phase) + 0.54 * np.sin(phase * 2 + 0.6)
                bloom = 0.65 + 0.35 * np.sin(3.7 * t + i)
                for k, weight in enumerate((0.32, 0.18, 0.13, 0.082, 0.045, 0.025), 3):
                    bow += weight * bloom * np.sin(k * phase + k * 0.7)
                self.place(self.bed, start, env * bow, level * 0.335, side * (0.13 + i * 0.2))

    def bell(self, start, note, gain, pan, ring=1.0):
        f = hz(note)
        t = clock(3.9 * ring)
        theta = TAU * f * t
        env = ease(t / 0.018) * ease((t[-1] - t) / 0.44)
        # The rim's split mode beats slowly; upper bending modes die well before it.
        tone = (np.sin(theta) + 0.34 * np.sin(1.0017 * theta + 0.38)) * np.exp(-1.26 * t / ring)
        for ratio, level, decay in ((2.003, .23, 2.8), (2.714, .105, 5.1),
                                    (4.074, .072, 7.2), (5.43, .048, 10), (6.81, .024, 17)):
            if ratio * f < 9900:
                tone += level * np.sin(theta * ratio) * np.exp(-decay * t / ring)
        self.place(self.glass, start, tone * env, gain * (440 / f) ** 0.31, pan)

    def pluck(self, start, note, gain, pan, long=False):
        t = clock(2.1 if long else 1.26)
        phase = TAU * hz(note) * (t - 0.00031 * np.exp(-19 * t))
        tone = np.zeros_like(t)
        point = self.rng.uniform(0.17, 0.28)
        for k in range(1, 10):
            weight = np.sin(k * np.pi * point) / k ** 1.24
            decay = (2.05 if long else 3.65) + 0.93 * (k - 1)
            tone += weight * np.sin(k * phase * (1 + 0.00005 * k * k)) * np.exp(-decay * t)
        env = ease(t / 0.012) * ease((t[-1] - t) / 0.14)
        self.place(self.strings, start, env * tone, gain, pan)

    def pulse(self, start, note, gain, impact=False):
        t = clock(2.6 if impact else 1.18)
        f = hz(note)
        if f > 68:
            f *= 0.5
        phase = TAU * f * (t - (0.019 if impact else 0.003) * np.exp(-18 * t))
        env = ease(t / 0.038) * ease((t[-1] - t) / 0.23) * np.exp(-(1.84 if impact else 3.9) * t)
        tone = np.sin(phase) + 0.55 * np.sin(phase * 2) + 0.17 * np.sin(phase * 3)
        self.place(self.strings, start, env * tone, gain)

    def bars(self, start, end, progression, lines, gain, motion=1, epic=False):
        # 12/8 barcarolle. Glass rests are written as skipped subdivisions.
        chords = progression.split()
        if len(chords) != len(lines):
            raise ValueError(progression)
        bar = (end - start) / len(chords)
        tick = bar / 12
        for j, (name, line) in enumerate(zip(chords, lines)):
            at = start + j * bar
            notes = CHORDS[name].split()
            level = gain * (1 + (0.23 if epic else 0.065) * j / len(chords))
            self.choir(at, bar, name, level)
            if motion:
                patterns = (
                    [(0, 1), (2, 2), (4, 3), (6, 1), (9, 2)],
                    [(0, 1), (3, 2), (5, 1), (7, 3), (9, 2), (11, 1)],
                    [(0, 1), (2, 3), (3, 2), (6, 0), (8, 1), (10, 2)],
                    [(0, 1), (3, 3), (6, 2), (7, 1), (9, 2)],
                )
                for step, voice in patterns[j % 4]:
                    if motion == 1 and step % 3:
                        continue
                    strength = 0.43 if step % 3 == 0 else 0.265
                    self.pluck(at + step * tick + self.rng.uniform(0, .023), notes[voice],
                               level * strength, (-.32, .28, -.45, .43)[voice], motion == 1)
            for i, token in enumerate(line.split()):
                step, pitch = token.split(":")
                accent = 0.38 if i == 0 else self.rng.uniform(.22, .315)
                self.bell(at + float(step) * tick + self.rng.uniform(.004, .024), pitch,
                          accent * level, (-.32, .36, .1, -.46, .28)[(i + j) % 5])
            if epic:
                for beat, strength in ((0, .69), (3, .31), (6, .54), (9, .32), (11, .22)):
                    if beat == 11 and j < 4:
                        continue
                    self.pulse(at + beat * tick, notes[0], level * strength)

    def mix(self):
        out = filter_audio(self.bed, 1210, order=3)
        out += filter_audio(self.strings, 2900)
        glass = filter_audio(self.glass, 6600)
        echo = filter_audio(glass, 2400)
        for i, level in enumerate((.245, .126, .069, .034), 1):
            delay = round(.408 * SR * i)
            glass[:, delay:] += level * echo[::-1 if i % 2 else 1, :-delay]
        out += glass
        send = filter_audio(out.mean(axis=0) + glass.mean(axis=0) * .82, 148, "highpass")
        # Two decorrelated room responses with a common pre-delay and shorter treble RT60.
        t = clock(3.85)
        for ch in range(2):
            noise = self.rng.standard_normal(len(t))
            ir = filter_audio(noise, 2350) * np.exp(-2.05 * t)
            ir += .46 * filter_audio(noise, 5800) * np.exp(-4.55 * t)
            ir *= ease((t - .036) / .091) * ease((t[-1] - t) / .4)
            ir *= .17 / np.linalg.norm(ir)
            for ms, level in ((23, .155), (47, -.118), (69, .096), (101, .064)):
                ir[round((ms + ch * 6.1) * SR / 1000)] += level
            out[ch] += signal.oaconvolve(send, ir.astype(np.float32))[:len(send)]
        out = filter_audio(out, 28, "highpass")
        # A broad dip centered on speech presence, with some upper glass left above it.
        out -= .39 * filter_audio(out, (920, 3550), "bandpass", 1)
        return signal.resample_poly(out, 2, 1, axis=1).T.copy()


def compose(segments, duration):
    s = Score(duration)
    cold, concept, grey, mech, light, audio, boss, outro = segments
    cut = min(5.1, cold["timeline_end"] * .56)
    s.choir(0, cut - .65, "Dm9", 1.06)
    s.pulse(.04, "D2", .94, True)
    for at, pitch, vol, pan in ((0, "D4", .43, -.47), (.064, "A4", .38, .4),
                                (.16, "E5", .38, .12), (.46, "F5", .37, -.22),
                                (1.68, "E5", .28, .32), (2.17, "A4", .29, -.28),
                                (3.26, "D5", .38, .24), (3.79, "B4", .23, -.35)):
        s.bell(at, pitch, vol, pan, 1.34)
    s.choir(cut + .13, cold["duration"] - cut - .24, "GD", .52)
    s.bell(cut + 1.1, "G4", .18, -.3)
    s.bell(cold["duration"] - 1.5, "A4", .2, .21)

    s.bars(concept["timeline_start"], concept["timeline_end"],
           "Dm9 GD F7+ C9 D6m G Em Asus", [
               "0:D5 4:A4 6:E5 9:F5", "0:E5 6:D5 9:B4", "3:A4 8:C5 9:E5",
               "0:G4 6:D5", "0:D5 3:A4 5:B4 9:F5", "0:G5 6:D5 10:B4",
               "0:G4 4:B4 6:E5", "0:D5 7:C5 9:A4"], .73)
    s.bars(grey["timeline_start"], grey["timeline_end"],
           "Dm FA C G DmF Em GD Asus", [
               "0:D5 3:F5 5:E5 7:D5", "3:C5 6:A4", "0:G4 4:C5 7:E5 9:G5",
               "0:D5 5:B4 9:G4", "0:A4 3:D5 6:F5 10:A5", "0:G5 6:E5 8:D5",
               "0:B4 6:D5 9:G4", "3:A4 6:E5 9:D5"], .76, 2)
    s.bars(mech["timeline_start"], mech["timeline_end"],
           "Dm C9 GB Am Bb C DmF G6 Em Asus", [
               "0:D5 2:A4 5:E5 6:F5", "0:E5 4:D5 7:C5", "0:B4 5:G4 6:D5 9:G5",
               "0:E5 3:C5 9:A4", "0:F4 3:A4 5:Bb4 9:D5", "0:E5 3:G5 6:C5",
               "0:A4 2:D5 4:F5 6:A5 9:F5", "0:E5 6:B4", "0:G4 8:B4 10:E5",
               "0:D5 6:A4 9:E5"], .79, 2)

    wipe, reveal = pause(light)
    s.bars(light["timeline_start"], wipe, "Dm9 CE F7+ G6", [
        "0:D5 4:A4 6:E5 9:F5", "0:G5 6:E5 9:C5", "0:A4 3:C5 6:E5 8:F5",
        "0:G5 4:D5 7:B4 9:E5"], .88, 2)
    s.choir(wipe, reveal - wipe, "D6m", 1.06, .32)
    for i, pitch in enumerate("D4 A4 B4 D5 F5 A5 B5 D6".split()):
        s.bell(wipe + (reveal - wipe) * i / 8.5, pitch, .28 + .021 * i, -.62 + .17 * i, 1.17)
    s.bars(reveal, light["timeline_end"], "GD C9 F7+ G Dm9", [
        "0:G5 3:B5 6:A5 9:G5", "0:E5 4:G5 7:D5", "0:C5 3:E5 5:F5 9:A5",
        "0:G5 5:D5 9:B4", "0:A4 6:D5"], .91, 2)

    mute, back = pause(audio)
    demo, resume = pause(audio, 1)
    s.bars(audio["timeline_start"], mute, "DmF Asus", ["0:F5 6:E5", "0:D5"], .61, 0)
    s.bars(back, demo, "D5 GD Dm9", ["", "6:B4", "0:A4"], .39, 0)
    s.bars(resume, audio["timeline_end"], "Dm Bb A7", [
        "3:D4 6:A4", "0:Bb4 6:F5 9:D5", "0:E5 6:C#5 9:A4"], .74, 2)

    shatter, victory = pause(boss)
    s.pulse(boss["timeline_start"], "D2", .57, True)
    s.bars(boss["timeline_start"], shatter, "Dm Bb Gm DmA Bb C Dm CE DmF Gm9 Asus A7", [
        "0:D5 6:A4 9:F5", "0:D5 6:Bb4", "0:G4 3:Bb4 6:D5 9:G5", "0:F5 6:E5 9:D5",
        "0:Bb4 4:D5 6:F5", "0:C5 4:E5 6:G5", "0:D5 4:F5 6:A5 9:F5",
        "0:E5 4:G5 6:C6", "0:A5 3:F5 6:D5 9:A4", "0:Bb4 3:D5 6:G5 9:Bb5",
        "0:A5 3:E5 6:D5 9:G5", "0:E5 3:C#5 6:A4 8:C#5 10:E5"], .85, 2, True)
    s.choir(shatter, victory - shatter - .35, "D5", .87)
    s.pulse(shatter, "D2", .62, True)
    s.bars(victory, boss["timeline_end"], "D", ["0:D5 3:A4 6:E5 9:F#5"], 1.01)
    s.bars(outro["timeline_start"], outro["timeline_end"] - 6.5, "G DmF C9 GD DmA Asus", [
        "0:G5 6:D5 9:B4", "0:A4 3:D5 6:F5", "0:E5 6:C5", "0:B4 4:G4 6:D5",
        "0:A4 3:D5 6:F5 9:E5", "0:D5 6:A4 9:E5"], .81)
    final = outro["timeline_end"] - 6.5
    s.choir(final, 5.53, "D69", 1.04, .24)
    for i, pitch in enumerate("D4 A4 E5 F#5 A5 D6".split()):
        s.bell(final + i * .43, pitch, .34 - i * .016, (-1) ** i * .35, 1.48)
    mix = s.mix()

    # Apply editorial automation after the room return, including frame-rounding handles.
    def ride(points):
        for (a, lo), (b, hi) in zip(points, points[1:]):
            part = mix[round(a * RATE):round(b * RATE)]
            if lo == hi:
                part *= lo
            else:
                part *= (lo + (hi - lo) * ease(np.linspace(0, 1, len(part))))[:, None]

    for at in (cut, cold["timeline_end"]):
        ride([(at - .52, 1), (at - .06, 0), (at + .09, 0), (at + .53, 1)])
    ride([(mute - 1.9, 1), (mute - .09, 0), (back + .1, 0), (back + 1.6, 1),
          (demo - 1.45, 1), (demo - .1, 0), (resume + .12, 0), (resume + 1.28, 1)])
    ride([(shatter - .48, 1), (shatter, .31), (victory - .92, .31), (victory + .24, 1)])
    ride([(final + 2.3, 1), (duration - 2, .054), (duration - .1, 0), (duration, 0)])
    return mix


def measure(source):
    raw = isinstance(source, np.ndarray)
    args = ["-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "pipe:0"] if raw else ["-i", str(source)]
    result = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *args, "-af",
                             "loudnorm=I=-18:TP=-2.5:LRA=11:print_format=json", "-f", "null", "-"],
                            input=source.astype("<f4", copy=False).tobytes() if raw else None,
                            stderr=subprocess.PIPE, check=True)
    stats = json.loads(result.stderr[result.stderr.rindex(b"{"):result.stderr.rindex(b"}") + 1])
    return float(stats["input_i"]), float(stats["input_tp"])


def main():
    manifest = json.loads((VIDEO / "narration" / "manifest.json").read_text(encoding="utf-8-sig"))
    duration = manifest["total_recommended_video_duration"] + 2
    segments = manifest["segments"]
    for seg in segments:
        print(f'{seg["stage"]:12} {seg["timeline_start"]:7.3f} .. {seg["timeline_end"]:7.3f}')
    mix = compose(segments, duration)
    loudness, peak = measure(mix)
    mix *= 10 ** ((TARGET - loudness) / 20)
    # Linked soft knee only on exceptional transients, retaining the stereo image.
    if peak + TARGET - loudness > -3:
        top = np.max(np.abs(mix), axis=1)
        mask = top > .57
        mix[mask] *= ((.57 + .16 * np.tanh((top[mask] - .57) / .16)) / top[mask])[:, None]
    if not np.isfinite(mix).all() or np.max(np.abs(mix)) >= 10 ** (-2 / 20):
        raise ValueError("Invalid PCM level")
    pcm = np.rint(mix * 32767).astype("<i2")
    with wave.open(str(OUTPUT), "wb") as wav:
        wav.setparams((2, 2, RATE, len(pcm), "NONE", "PCM"))
        wav.writeframes(pcm.tobytes())
    probe = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "a:0",
                                     "-show_entries", "stream=codec_name,sample_rate,channels,duration_ts,duration",
                                     "-of", "json", str(OUTPUT)])
    info = json.loads(probe)["streams"][0]
    print(info)
    if (info["codec_name"], int(info["sample_rate"]), info["channels"], info["duration_ts"]) != (
            "pcm_s16le", RATE, 2, round(duration * RATE)):
        raise ValueError("Unexpected WAV format or duration")
    for i in (0, 1):
        a, b = pause(segments[5], i)
        if pcm[round(a * RATE):round(b * RATE)].any():
            raise ValueError("Music in isolated audio demo")
        print(f"Digital silence: {a:.3f} .. {b:.3f}")
    integrated, true_peak = measure(OUTPUT)
    sample_peak = 20 * math.log10(np.max(np.abs(pcm)) / 32768)
    print(f"{integrated:.2f} LUFS, {sample_peak:.2f} dBFS, {true_peak:.2f} dBTP")
    if abs(integrated - TARGET) > .35 or true_peak >= -2 or sample_peak >= -2:
        raise ValueError("Master outside target")


if __name__ == "__main__":
    main()
