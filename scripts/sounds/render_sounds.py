"""Renders the TV sound effects from CC0 (public domain) VSCO-2 Community Edition samples.

Usage: python render_sounds.py <path-to-vsco-2-ce checkout> <output dir>
Samples: https://github.com/sgossner/VSCO-2-CE (license: CC0 1.0).
Applause is synthesised (simulated crowd of individual clappers).
"""
import glob, os, sys
import numpy as np
import soundfile as sf
from scipy.signal import fftconvolve, butter, sosfilt, resample_poly

SR = 44100
rng = np.random.default_rng(35)
LIB, OUT = sys.argv[1], sys.argv[2]


def load(rel):
    x, sr = sf.read(os.path.join(LIB, rel), always_2d=True)
    x = x.astype(np.float64)
    if x.shape[1] == 1:
        x = np.repeat(x, 2, axis=1)
    x = x[:, :2]
    if sr != SR:
        x = resample_poly(x, SR, sr, axis=0)
    # trim leading silence
    env = np.abs(x).max(1)
    start = max(0, int(np.argmax(env > env.max() * 0.02)) - 40)
    return x[start:]


def pitch(x, semis):
    if abs(semis) < 1e-6:
        return x
    ratio = 2 ** (semis / 12)
    up, down = int(round(1000 / ratio)), 1000
    return resample_poly(x, up, down, axis=0)


def fade_out(x, secs):
    n = min(len(x), int(secs * SR))
    if n > 0:
        x = x.copy()
        x[-n:] *= np.linspace(1, 0, n)[:, None] ** 2
    return x


def place(buf, x, t, gain=1.0, pan=0.0):
    i = int(t * SR)
    end = min(len(buf), i + len(x))
    if end <= i:
        return
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    buf[i:end, 0] += x[: end - i, 0] * gain * l * 1.414
    buf[i:end, 1] += x[: end - i, 1] * gain * r * 1.414


def reverb(x, rt60=1.6, wet=0.22):
    n = int(rt60 * 1.3 * SR)
    t = np.arange(n) / SR
    ir = rng.standard_normal((n, 2)) * np.exp(-6.9 * t / rt60)[:, None]
    ir = sosfilt(butter(2, 5000, "low", fs=SR, output="sos"), ir, axis=0)
    ir[: int(0.012 * SR)] = 0
    ir /= np.sqrt((ir ** 2).sum(0))
    w = np.stack([fftconvolve(x[:, c], ir[:, c])[: len(x)] for c in range(2)], 1)
    return x * (1 - wet) + w * wet * 2.2


def finish(x, name, peak_db=-1.0):
    x = x / (np.abs(x).max() + 1e-9) * 10 ** (peak_db / 20)
    tail = np.abs(x).max(1)
    last = len(x) - int(np.argmax(tail[::-1] > 10 ** (-60 / 20)))
    x = fade_out(x[: last + int(0.05 * SR)], 0.08)
    path = os.path.join(OUT, name + ".wav")
    sf.write(path, x.astype(np.float32), SR, subtype="FLOAT")
    print(name, round(len(x) / SR, 2), "s")


# --- Trumpets: the library names notes one octave lower than scientific pitch.
TRUMPET_NOTES = {"F": 5, "A": 9, "C": 0, "D#": 3, "G": 7, "A#": 10, "D": 2}
def note_to_midi(name):
    n, octv = name[:-1], int(name[-1])
    return 12 * (octv + 1) + {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}[n]

def trumpet_bank(kind):
    bank = []
    for p in glob.glob(os.path.join(LIB, f"Brass/Trumpet/{kind}/*_v3_rr1.wav")):
        nm = os.path.basename(p).split("_")[3]
        bank.append((note_to_midi(nm) + 12, os.path.relpath(p, LIB)))
    return bank
STAC, SUS = trumpet_bank("stac"), trumpet_bank("sus")

def trumpet(note, kind="stac", length=None):
    midi = note_to_midi(note)
    bank = STAC if kind == "stac" else SUS
    src_midi, rel = min(bank, key=lambda b: abs(b[0] - midi))
    x = pitch(load(rel), midi - src_midi)
    if length:
        x = fade_out(x[: int(length * SR)], min(0.35, length * 0.45))
    return x


def snare(layer):
    files = sorted(glob.glob(os.path.join(LIB, f"VSCO 1 Percussion/drums/snare/drum3_marching/snare3_{layer}_*.wav")))
    hits = [load(os.path.relpath(f, LIB)) for f in files]
    # Equal peaks: loudness comes from the roll's build-up curve, tone from the dynamic layer.
    return [h / (np.abs(h).max() + 1e-9) for h in hits]


def drumroll():
    layers = {k: snare(k) for k in ["p", "mp", "f", "fff"]}
    order = ["p", "mp", "f", "fff"]
    dur, rate = 3.0, 22.0
    buf = np.zeros((int((dur + 4.5) * SR), 2))
    n = int(dur * rate)
    for i in range(n):
        prog = i / n
        lvl = order[min(len(order) - 1, int(prog ** 0.8 * len(order)))]
        hit = layers[lvl][rng.integers(len(layers[lvl]))]
        hit = pitch(hit, rng.uniform(-0.25, 0.25))[: int(0.25 * SR)]
        hit = fade_out(hit, 0.15)
        t = i / rate + rng.normal(0, 0.003)
        g = (0.28 + 0.72 * prog ** 1.6) * (1.0 if i % 2 == 0 else 0.82)
        place(buf, hit, max(0, t), g, pan=-0.12 if i % 2 == 0 else 0.12)
    end = dur + 0.06
    place(buf, layers["fff"][0], end, 1.5)
    place(buf, load("VSCO 1 Percussion/varMetal/Cymbals/clash/crash_hit_fff_loose.wav"), end, 0.9)
    place(buf, load("Percussion/Timpani/Timpani2_Hit_v4_rr1_Sum.wav"), end, 1.1)
    finish(reverb(buf, 1.4, 0.18), "drumroll")


def applause(seconds=5.0, people=34):
    buf = np.zeros((int((seconds + 1.5) * SR), 2))
    bp_cache = {}
    for _ in range(people):
        fc = rng.uniform(800, 2600)
        q = rng.uniform(1.2, 2.6)
        lo, hi = fc / (1 + 1 / (2 * q)), fc * (1 + 1 / (2 * q))
        sos = butter(2, [lo, min(hi, 9000)], "band", fs=SR, output="sos")
        period = 1 / rng.uniform(3.4, 5.2)
        amp = rng.uniform(0.4, 1.0)
        pan = rng.uniform(-0.85, 0.85)
        t = rng.uniform(0, 0.35)
        while t < seconds:
            n = int(rng.uniform(0.04, 0.07) * SR)
            tt = np.arange(n) / SR
            env = (1 - np.exp(-tt / 0.0008)) * np.exp(-tt / rng.uniform(0.006, 0.014))
            burst = rng.standard_normal(n) * env
            body = sosfilt(sos, burst)
            clap = np.stack([body, body], 1) * amp * rng.uniform(0.75, 1.15)
            place(buf, clap, t, 1.0, pan)
            t += period * rng.normal(1, 0.06)
    # crowd envelope: quick swell, sustain, fade
    tt = np.arange(len(buf)) / SR
    env = np.clip(tt / 0.45, 0, 1) * np.clip((seconds - tt) / 1.6, 0, 1) ** 1.5
    buf *= env[:, None]
    buf = sosfilt(butter(1, 200, "high", fs=SR, output="sos"), buf, axis=0)
    return reverb(buf, 1.3, 0.3)


def fanfare():
    buf = np.zeros((int(9.5 * SR), 2))
    lead = [("G4", 0.00, "stac", None), ("G4", 0.15, "stac", None), ("G4", 0.30, "stac", None),
            ("C5", 0.45, "sus", 0.62), ("G4", 1.12, "stac", None), ("C5", 1.27, "stac", None),
            ("E5", 1.42, "stac", None), ("G5", 1.60, "sus", 1.55)]
    harm = {"G4": "E4", "C5": "G4", "E5": "C5", "G5": "E5"}
    for note, t, kind, length in lead:
        place(buf, trumpet(note, kind, length or 0.5), t, 1.0, -0.25)
        place(buf, trumpet(harm[note], kind, length or 0.5), t + 0.008, 0.75, 0.3)
    timp_lo = load("Percussion/Timpani/Timpani3_Hit_v4_rr1_Sum.wav")
    place(buf, timp_lo, 0.45, 0.9)
    place(buf, load("Percussion/Timpani/Timpani2_Hit_v4_rr1_Sum.wav"), 1.60, 1.0)
    place(buf, load("VSCO 1 Percussion/varMetal/Cymbals/clash/crash_hit_ff_loose.wav"), 1.60, 0.6)
    brass = reverb(buf, 1.8, 0.24)
    out = brass / np.abs(brass).max()
    clap = applause(6.0)
    clap = clap / np.abs(clap).max() * 0.42
    place(out, clap, 2.2, 1.0)
    finish(out, "fanfare_applause")


def gong():
    x = load("VSCO 1 Percussion/varMetal/Gong/gong_hit_f.wav")
    x = fade_out(x[: int(4.5 * SR)], 2.0)
    finish(reverb(x, 1.5, 0.15), "gong", -3.0)


os.makedirs(OUT, exist_ok=True)
drumroll()
fanfare()
gong()
