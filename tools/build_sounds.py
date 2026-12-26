#!/usr/bin/env python3
"""Night Sounds v4 sound builder.

Turns public-domain field recordings from the Internet Archive into the files
the app plays from audio/v4/. For every sound it makes:

  * a BED: 8 to 11 minutes of continuous field recording, cut into 30 second
    AAC chunks. The app starts each few-minute pass at a different chunk and
    crossfades from pass to pass, so a bed does not need to loop, and nothing
    has to be flattened to hide a loop point.
  * CLIPS (some sounds): single real events lifted out of recordings (one
    thunder roll, a gust in the leaves, a stretch of footsteps, a creak, a
    gull) that the app drops in at random times.

What is done to a recording, and what is not:
  - Pitch and speed are never changed. Footsteps are spaced a little further
    apart than they were walked; every step is still a real one.
  - Rumble below the sound, mains hum and boat engines are filtered out, left
    and right are balanced, and pieces of one bed are matched in tone.
  - Slow level drift is held within a couple of dB. The natural ebb and flow
    and the individual drops are KEPT: v3 levelled both away, and that is what
    made it sound like static.
  - Only the few loudest transients are softened, so nothing startles.

Usage (from the repo root):
  python3 tools/build_sounds.py --cache ~/night-sounds-sources
  python3 tools/build_sounds.py --only beach,dock --masters /tmp/masters

Needs ffmpeg (with soxr), fdkaac, numpy and scipy, and about 3 GB of downloads.
"""
import argparse
import hashlib
import json
import os
import subprocess
import tempfile
import urllib.parse

import numpy as np
from scipy import ndimage, signal

SR = 32000
VERSION = "v4"
CHUNK_S = 30
C = CHUNK_S * SR
P = SR // 4                 # neighbouring audio carried on each side of a chunk
JOIN_FADE = 2048            # app-side crossfade between chunk encodings
PEAK_DB = -3.0
BED_BITRATE = "192k"

# Internet Archive item -> (file, md5, short credit)
SOURCES = {
    "aporee_70996_82798": ("1711160710pluietentecampgroundAckerman.wav", "d321f3b3d4d1d733c9e0c6f6e25b7c18"),
    "aporee_70516_82220": ("FranceMoulindeCostNightTentRainThunderStereoBlumlein.wav", "9fa3aab1a8edf57c99e60d59be9f0370"),
    "aporee_47589_54069": ("rainintheforest.wav", "32ba040e9003c7e97a7e9300305756cb"),
    "aporee_66409_76780": ("rainonleaves01291340.wav", "ebff70857a2735b284fe76d98e47b900"),
    "aporee_54335_62155": ("PluiependantlanuitSerrinhaORTF2239242044560264BR2108310248kHz20min.mp3", "a606e1c74593525587727c5d7ad4d591"),
    "aporee_42979_49032": ("RainandthunderduringthenightBrasilMGORTFBR181224T01.mp3", "af2aeda205b78538d44edaa5ec0b5190"),
    "aporee_59135_67863": ("Trnovoforestwind.mp3", "44239844709044c44b7ca8de0f644b80"),
    "aporee_69912_81409": ("lakeatrailwayfolliage10111320.wav", "7bfc6a6ec458fb00f4ce85310715344f"),
    "aporee_53576_61231": ("windinthetrees20210530205726.wav", "009370031d305b072fba28463dfb23de"),
    "aporee_45007_51137": ("CAPSValleyTraoueroWindinthetreesleaves.wav", "0a1792a252e9759c9b42c258c3adbfb8"),
    "aporee_64964_75029": ("windintrees20240809213341.wav", "fa78e5f9a748529e2bddcf6b697cf0c3"),
    "aporee_66227_76571": ("noiswind.mp3", "abb2071e4a606c56d83deafc98598254"),
    "aporee_70563_82274": ("1225BIANTALYAWavesateveningcloseremptybeach2503022020.wav", "9023ba86dab4bbf94ecf02ad6423de53"),
    "aporee_63610_73220": ("DianiSimbaOryxBeachCottagesplaaiOceanIndyjskiwschdsoca1603202416bit.wav", "0821e25465f75b80320d7a1a4eb636cb"),
    "aporee_64627_74584": ("1179ABDABKIseawavesfromdistance2404301951.wav", "2b470aa1253d6322bf6a4f640c1e7731"),
    "aporee_69458_80861": ("03fozrivercross1408251538.mp3", "2376ec2d955ef7f807fff413ce84d1b8"),
    "aporee_54710_62568": ("845eABGDANSKcalmwavesatbeachSennheiserMKH8020.wav", "404f1aacb6ee0ddb2e96b9cb586cec57"),
    "aporee_49381_56285": ("WAVESTRANCAO.wav", "9a9733e581c8c0929e777f28bdcd9847"),
    "aporee_65316_75435": ("pointecourteressacdeleau.wav", "79658b89c8f481186df8c64116c23d27"),
    "aporee_57127_65374": ("CentralBeachVarnawaves11.wav", "124d287778891bdc355e08f18a421b9a"),
    "aporee_57171_65436": ("troulosbay.wav", "cc522f36bd00748be1db8d08173a6e57"),
    "aporee_60138_69074": ("CBNvagues14h45.wav", "fc99e8cf9ff6a8b9c76c3e4de75cf5e6"),
    "aporee_53018_60587": ("21excerptsqueakingandelectronicinterferenceWaybackfromMarna161107172439.wav", "bcb5f750579a8f661af3cea2013839f9"),
    "aporee_54165_61920": ("ambcalmematsbateauetvaguelettes.wav", "4270d1d487abb6e327ff2350342dae4a"),
    "aporee_63004_72471": ("240220Oceanhamnenvagor.wav", "f0686dc31168920e3f4fbfe0c914f917"),
    "aporee_64136_73985": ("CreakingQuay.wav", "f41aa52a707bcf39968d013a5633b427"),
}

# --------------------------------------------------------------------------
# What each sound is made of
# --------------------------------------------------------------------------
# piece: (item, from s, to s, options)
#   hp        high-pass (Hz, order)          notch   [(Hz, -3 dB width Hz)]
#   shape     [(Hz, dB)] static tone curve   low     [(fc Hz, dB)] hold bursts below fc to so many dB
#   thuds     (fc Hz, dB) the same for single drips, in milliseconds instead of seconds
#   peeps     (from Hz, to Hz) take down narrow calls: crickets, owls, small birds
BEDS = {
    "tentrain": {
        "name": "Rain on Tent", "chunks": 20, "lufs": -20.5, "ride": 2.2, "xfade": 14, "tone": 7, "over": 16,
        "pieces": [
            # 120 Hz mains hum and harmonics; 192-216 s left out (a vehicle and a thump).
            ("aporee_70996_82798", 1.0, 190.5, {"hp": (45, 2), "notch": [(120.1, 1.6), (239.75, 1.6), (359.9, 1.6), (480.0, 1.6)]}),
            # inside a tent at night; four far thunders are held down, and an owl near 650 Hz.
            ("aporee_70516_82220", 1.0, 253.0, {"hp": (60, 2), "low": [(170, 2), (500, 3)], "peeps": (430, 2500, 6.5)}),
            ("aporee_70996_82798", 217.0, 445.0, {"hp": (45, 2), "notch": [(120.1, 1.6), (239.75, 1.6), (359.9, 1.6), (480.0, 1.6)]}),
        ],
    },
    "rain": {
        "name": "Summer Rain", "chunks": 19, "lufs": -21.0, "ride": 2.2, "xfade": 16, "tone": 5, "over": 15,
        "pieces": [
            # fat drips thud on the microphone here and there: only their low end is held back
            ("aporee_47589_54069", 12.0, 397.0, {"hp": (150, 4), "thuds": (700, 5)}),
            # far-off cars hum below 300 Hz
            ("aporee_66409_76780", 8.0, 230.5, {"hp": (200, 4), "low": [(320, 2)], "thuds": (700, 5)}),
        ],
    },
    "thunder": {
        # peeps: a cricket near 2.4 kHz every two seconds; calls: a katydid near 4.7 kHz every five
        "name": "Distant Thunder", "chunks": 18, "lufs": -23.5, "ride": 1.8, "xfade": 16, "tone": 5, "over": 15, "peeps": (1900, 6500), "calls": [(3900, 5800)],
        "pieces": [
            ("aporee_54335_62155", 15.0, 335.0, {"hp": (150, 2)}),
            ("aporee_54335_62155", 930.0, 1196.0, {"hp": (150, 2)}),
        ],
    },
    "breeze": {
        # A breeze is its swells: they come and go by several dB, and only a sudden buffet is held back.
        # The treble is eased off so near leaves do not turn into rain.
        "name": "Gentle Breeze", "chunks": 20, "lufs": -22.0, "ride": 4.5, "xfade": 16, "tone": 5, "over": 13, "slaps": (4.0, 2.2),
        "curve": [(60, 0), (1500, 0), (3000, -1.5), (6000, -4), (10000, -7), (16000, -10)], "peeps": (1200, 12000), "calls": [(6300, 8900)],
        "pieces": [                 # leaves close by, in four windy places
            ("aporee_69912_81409", 46.0, 131.0, {"hp": (50, 2), "low": [(450, 3)]}),   # birds before, a pigeon at 131-149 s
            ("aporee_69912_81409", 149.0, 225.0, {"hp": (50, 2), "low": [(450, 3)]}),
            ("aporee_53576_61231", 168.0, 250.0, {"hp": (55, 2), "low": [(450, 3)]}),
            ("aporee_66227_76571", 5.0, 116.0, {"hp": (45, 2), "low": [(450, 3)]}),    # gusts buffet the microphone
            ("aporee_64964_75029", 2.0, 206.0, {"hp": (95, 2), "low": [(450, 3)]}),    # a small ferry hums at 55 Hz
            ("aporee_53576_61231", 330.0, 470.0, {"hp": (55, 2), "low": [(450, 3)]}),
        ],
        # under it, one unbroken take of night wind in a forest: no birds, no road
        "under_layer": {"gain": -9.0, "ride": 2.6, "pieces": [("aporee_59135_67863", 40.0, 660.0, {"hp": (45, 2)})]},
    },
    "beach": {
        "name": "Beach Walk", "chunks": 22, "lufs": -21.0, "ride": 2.5, "xfade": 14, "tone": 6, "over": 17,
        "pieces": [
            # someone wading along the surf at sunrise
            ("aporee_63610_73220", 700.0, 1066.0, {"hp": (55, 2)}),
            # an empty beach in the evening, recorded binaurally (worn on the ears)
            ("aporee_70563_82274", 3.0, 379.0, {"hp": (45, 2)}),
        ],
        # under it, the whole shoreline heard from the middle of a wide beach, so the
        # lull between two waves never drops to near silence
        "under_layer": {"gain": -7.5, "ride": 1.8, "pieces": [
            ("aporee_64627_74584", 4.0, 342.0, {"hp": (60, 2), "shape": [(60, -4), (120, -3), (300, 0), (16000, 0)]}),
            ("aporee_64627_74584", 296.0, 646.0, {"hp": (60, 2), "shape": [(60, -4), (120, -3), (300, 0), (16000, 0)]}),
        ]},
    },
    "dock": {
        "name": "Dock of the Bay", "chunks": 16, "lufs": -23.0, "ride": 2.6, "xfade": 12, "tone": 5, "over": 13, "slaps": (5.0, 2.6),
        "pieces": [                 # small water, close: under a jetty, between its stones, on a landing
            ("aporee_63004_72471", 46.0, 157.0, {"hp": (90, 2)}),
            ("aporee_65316_75435", 2.0, 118.5, {"hp": (110, 4)}),
            # 105 s on: a boat engine (tones near 270 Hz) far off, so it stops there
            ("aporee_49381_56285", 1.0, 103.0, {"hp": (110, 2)}),
            ("aporee_57171_65436", 2.0, 101.0, {"hp": (130, 4)}),
            ("aporee_57127_65374", 2.0, 125.0, {"hp": (150, 4)}),
        ],
        # the bay behind it: deep, slow water in Gdansk, used twice at different points
        "under_layer": {"gain": -4.0, "ride": 2.6, "pieces": [
            ("aporee_54710_62568", 5.0, 301.0, {"hp": (70, 2), "shape": [(60, -4), (120, -3), (300, 0), (16000, 0)]}),
            ("aporee_54710_62568", 5.0, 301.0, {"hp": (70, 2), "shape": [(60, -4), (120, -3), (300, 0), (16000, 0)]}),
        ]},
    },
}

# Twenty-odd separate rolls in one night recording, near silence between them.
ROLLS = [  # from, to, fade-in s
    (44.0, 78.0, 1.5), (98.9, 130.0, 2.4), (151.0, 190.0, 2.0), (200.2, 234.0, 2.8), (269.6, 308.0, 2.8),
    (369.5, 409.0, 2.2), (419.5, 461.0, 2.0), (481.0, 523.0, 3.2), (540.3, 574.0, 2.6), (613.0, 655.0, 3.0),
    (695.4, 737.0, 3.0), (797.0, 838.0, 2.6), (911.2, 950.0, 3.2), (1134.2, 1160.0, 2.0),
    (1236.0, 1278.0, 3.0), (1421.3, 1462.0, 2.6), (1563.0, 1604.0, 2.4),
]
GUSTS = [  # item, from, to, band of the birds in it (Hz)
    ("aporee_69912_81409", 42.0, 80.0, (6300, 8900)), ("aporee_69912_81409", 98.0, 131.0, (6300, 8900)),
    ("aporee_69912_81409", 157.0, 192.0, (6300, 8900)), ("aporee_53576_61231", 176.0, 212.0, None),
    ("aporee_53576_61231", 212.0, 248.0, None), ("aporee_53576_61231", 372.0, 406.0, None),
    ("aporee_53576_61231", 428.0, 462.0, None), ("aporee_45007_51137", 80.0, 116.0, (4200, 7600)),
    ("aporee_45007_51137", 122.0, 160.0, (4200, 7600)), ("aporee_64964_75029", 164.0, 206.0, None),
]
CREAKS = [  # boats on their moorings, jetty timbers slipping against each other
    ("aporee_53018_60587", 68.6, 72.2), ("aporee_53018_60587", 116.0, 119.4), ("aporee_53018_60587", 252.2, 256.4),
    ("aporee_53018_60587", 43.4, 47.0), ("aporee_53018_60587", 86.4, 90.2), ("aporee_53018_60587", 135.4, 139.2),
    ("aporee_53018_60587", 143.6, 147.2), ("aporee_53018_60587", 273.4, 277.2),
    ("aporee_64136_73985", 73.4, 74.9), ("aporee_64136_73985", 94.6, 96.3), ("aporee_64136_73985", 133.7, 135.9),
    ("aporee_64136_73985", 195.0, 197.7), ("aporee_64136_73985", 231.2, 233.5), ("aporee_64136_73985", 49.6, 51.5),
]
GULLS = [  # calls drifting off a cliff above quiet surf
    ("aporee_60138_69074", 34.6, 42.2), ("aporee_60138_69074", 76.4, 81.0), ("aporee_60138_69074", 84.6, 90.8),
    ("aporee_60138_69074", 110.2, 115.4), ("aporee_60138_69074", 116.6, 120.0), ("aporee_60138_69074", 167.8, 174.0),
    ("aporee_60138_69074", 192.6, 199.0), ("aporee_54165_61920", 70.4, 77.2), ("aporee_54165_61920", 154.0, 160.6),
]
WALK = {"item": "aporee_69458_80861", "sand": [(52.0, 85.5), (90.0, 130.6)], "wading": [(161.0, 179.6), (182.2, 205.0)]}

CACHE = ""


# --------------------------------------------------------------------------
# I/O
# --------------------------------------------------------------------------

def fetch(item):
    name, md5 = SOURCES[item]
    folder = os.path.join(CACHE, item)
    path = os.path.join(folder, "audio." + name.rsplit(".", 1)[1].lower())
    if not os.path.exists(path):
        os.makedirs(folder, exist_ok=True)
        url = f"https://archive.org/download/{item}/" + urllib.parse.quote(name)
        print("  downloading", url)
        subprocess.run(["curl", "-sSLf", "--retry", "4", "-o", path, url], check=True)
    marker = os.path.join(folder, "checksum-ok")
    if not os.path.exists(marker):
        h = hashlib.md5()
        with open(path, "rb") as f:
            for block in iter(lambda: f.read(1 << 20), b""):
                h.update(block)
        if h.hexdigest() != md5:
            raise SystemExit(f"{item}: checksum does not match ({h.hexdigest()})")
        open(marker, "w").close()
    return path


def cut(item, a, b):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{a:.4f}", "-t", f"{b - a:.4f}", "-i", fetch(item),
                          "-af", f"aresample={SR}:resampler=soxr:precision=28", "-ac", "2", "-f", "f32le", "-"],
                         check=True, stdout=subprocess.PIPE).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)


# --------------------------------------------------------------------------
# Measuring
# --------------------------------------------------------------------------

def db(p):
    return 10 * np.log10(np.maximum(p, 1e-20))


def kweight(x):
    """ITU-R BS.1770 loudness weighting."""
    f0, g, q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    k = np.tan(np.pi * f0 / SR)
    vh = 10 ** (g / 20)
    vb = vh ** 0.4996667741545416
    a0 = 1 + k / q + k * k
    y = signal.lfilter([(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0],
                       [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0], x, axis=0)
    f0, q = 38.13547087602444, 0.5003270373238773
    k = np.tan(np.pi * f0 / SR)
    a0 = 1 + k / q + k * k
    return signal.lfilter([1, -2, 1], [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0], y, axis=0)


def kpower(x, hop):
    y = kweight(x)
    n = len(y) // hop
    return (y[:n * hop] ** 2).reshape(n, hop, 2).sum(2).mean(1)


def lufs(x):
    return float(-0.691 + db(kpower(x, SR // 10).mean()))


def loudest(x, seconds):
    p = ndimage.uniform_filter1d(kpower(x, SR // 10), max(1, int(seconds * 10)))
    return float(-0.691 + db(p.max()))


FC = np.array([31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500,
               3150, 4000, 5000, 6300, 8000, 10000, 12500, 15000])


def tone_of(x):
    """Typical third-octave levels (median over 2 s windows, so single events do not count)."""
    out = []
    w = 2 * SR
    f = np.fft.rfftfreq(w, 1 / SR)
    win = np.hanning(w)
    for i in range(0, len(x) - w, w):
        s = sum(np.abs(np.fft.rfft(x[i:i + w, c] * win)) ** 2 for c in (0, 1))
        out.append([db(s[(f >= fc / 2 ** (1 / 6)) & (f < fc * 2 ** (1 / 6))].sum()) for fc in FC])
    return np.median(np.array(out), axis=0)


# --------------------------------------------------------------------------
# Cleaning and shaping (all zero-phase)
# --------------------------------------------------------------------------

def highpass(x, fc, order=2):
    return signal.sosfiltfilt(signal.butter(order, fc, "high", fs=SR, output="sos"), x, axis=0)


def lowpass(x, fc, order=2):
    return signal.sosfiltfilt(signal.butter(order, fc, "low", fs=SR, output="sos"), x, axis=0)


def notch(x, list_):
    for f, width in list_:
        b, a = signal.iirnotch(f, f / width, fs=SR)
        x = signal.filtfilt(b, a, x, axis=0)
    return x


def shape(x, points):
    """Smooth static tone curve through [(Hz, dB)], linear phase, delay removed."""
    f = np.linspace(0, SR / 2, 2049)
    g = np.interp(np.log2(np.maximum(f, 10)), np.log2([p[0] for p in points]), [p[1] for p in points])
    g = ndimage.gaussian_filter1d(g, 3)
    h = signal.firwin2(4097, f, 10 ** (g / 20), fs=SR)
    return np.stack([signal.oaconvolve(x[:, c], h, "same") for c in (0, 1)], 1)


def gains(g_db, hop, n):
    return 10 ** (np.interp(np.arange(n), np.arange(len(g_db)) * hop + hop / 2, g_db) / 20)[:, None]


def tame_low(x, fc, over):
    """Hold rumbles (far thunder in the tent recording) to `over` dB above the usual low band."""
    low = lowpass(x, fc, 4)
    hop = SR // 40
    n = len(low) // hop
    e = db(ndimage.uniform_filter1d((low[:n * hop] ** 2).reshape(n, hop, 2).mean((1, 2)), 12))
    ref = ndimage.percentile_filter(e, 40, size=40 * 60, mode="nearest")
    g = -np.maximum(0, e - ref - over)
    g = ndimage.gaussian_filter1d(ndimage.minimum_filter1d(g, 32), 10)
    return x - low + low * gains(g, hop, len(x))


def soften_thuds(x, fc, over):
    """A fat drip next to the microphone: hold its low end near the usual level, for as long as it lasts."""
    low = lowpass(x, fc, 4)
    hop = SR // 200
    n = len(low) // hop
    e = db(ndimage.uniform_filter1d((low[:n * hop] ** 2).reshape(n, hop, 2).mean((1, 2)), 4))
    ref = ndimage.uniform_filter1d(ndimage.median_filter(e[::4], 151, mode="nearest"), 51)
    ref = np.interp(np.arange(n), np.arange(len(ref)) * 4, ref)
    g = ndimage.gaussian_filter1d(ndimage.minimum_filter1d(-np.maximum(0, e - ref - over), 5), 1.5)
    return x - low + low * gains(g, hop, len(x))


def hush_peeps(x, lo, hi, over=8.0):
    """Take down crickets and bird calls: a peep is a narrow tone standing out of its
    neighbours in pitch. Rain, leaves and thunder have none, so they pass untouched."""
    nf, hop, step, edge = 4096, 1024, 40 * SR, 2 * SR
    out, hits, frames = np.zeros_like(x), 0, 0
    for a in range(0, len(x), step):                    # in blocks, to keep memory small
        i, j = max(0, a - edge), min(len(x), a + step + edge)
        f, _, Z = signal.stft(x[i:j].T.astype(np.float32), SR, nperseg=nf, noverlap=nf - hop)      # channel, pitch, time
        band = np.where((f > lo - 300) & (f < hi + 300))[0]
        L = db(ndimage.uniform_filter1d((np.abs(Z[:, band]) ** 2).sum(0), 3, axis=1))
        up = L - ndimage.median_filter(L, (61, 1), mode="nearest")
        g = -up * np.clip((up - over) / 3, 0, 1)
        g = ndimage.gaussian_filter(ndimage.minimum_filter(g, (5, 3)), (1.0, 0.7))
        g[(f[band] < lo) | (f[band] > hi)] = 0
        Z[:, band] *= 10 ** (g / 20)
        y = signal.istft(Z, SR, nperseg=nf, noverlap=nf - hop)[1].T
        n = min(step, len(x) - a)
        out[a:a + n] = y[a - i:a - i + n]
        hits += int((g < -6).any(0).sum())
        frames += g.shape[1]
    return out, round(100 * hits / frames, 1)


def hush_calls(x, lo, hi, over=2.5):
    """The same for rougher calls (a katydid, small birds): moments when this band rises but
    the bands on both sides of it do not. A raindrop or a rustle lifts all three."""
    nf, hop, step, edge = 1024, 256, 40 * SR, 8 * SR
    out, hits, frames = np.zeros_like(x), 0, 0
    for a in range(0, len(x), step):
        i, j = max(0, a - edge), min(len(x), a + step + edge)
        f, _, Z = signal.stft(x[i:j].T.astype(np.float32), SR, nperseg=nf, noverlap=nf - hop)
        p = (np.abs(Z) ** 2).sum(0)
        lev = [db(ndimage.uniform_filter1d(p[(f >= u) & (f < v)].mean(0), 9)) for u, v in ((lo / 1.8, lo / 1.12), (lo, hi), (hi * 1.12, min(hi * 1.6, 15000)))]
        r = lev[1] - 0.5 * (lev[0] + lev[2])
        ex = np.maximum(0, r - ndimage.median_filter(r[::8], 63, mode="nearest").repeat(8)[:len(r)] - over)
        g = -ndimage.gaussian_filter1d(ndimage.maximum_filter1d(ex + 2.0 * (ex > 0), 13), 3)
        w = np.clip(np.minimum((f - lo / 1.1) / (lo - lo / 1.1), (hi * 1.1 - f) / (hi * 1.1 - hi)), 0, 1)
        Z *= 10 ** (w[:, None] * g[None, :] / 20)
        y = signal.istft(Z, SR, nperseg=nf, noverlap=nf - hop)[1].T
        n = min(step, len(x) - a)
        out[a:a + n] = y[a - i:a - i + n]
        hits += int((g < -2).sum())
        frames += len(g)
    return out, round(100 * hits / frames, 1)


def balance(x):
    p = [kpower(np.stack([x[:, c], x[:, c]], 1), SR).mean() for c in (0, 1)]
    d = float(np.clip(db(p[0] / p[1]), -9, 9))
    return x * np.array([10 ** (-d / 40), 10 ** (d / 40)]), d


def ride(x, room):
    """Slow level riding. Changes smaller than `room` dB pass almost untouched;
    bigger drift is folded back so it never leaves about +-room dB."""
    hop = SR // 2
    lev = db(kpower(x, hop))
    slow = ndimage.gaussian_filter1d(ndimage.median_filter(lev, 41, mode="nearest"), 16, mode="nearest")
    d = slow - np.median(slow)
    g = -(d - room * np.tanh(d / room))
    return x * gains(g, hop, len(x)), {"drift_before_db": [round(float(d.min()), 1), round(float(d.max()), 1)],
                                       "gain_db": [round(float(g.min()), 1), round(float(g.max()), 1)]}


def soften_spikes(x, over, ratio=3.0):
    """Only transients more than `over` dB above the running 4 s level: a drip on the mic, a slap of water."""
    hop = 80
    n = len(x) // hop
    y = highpass(x, 200)
    e = db(ndimage.uniform_filter1d((y[:n * hop] ** 2).reshape(n, hop, 2).max(2).mean(1), 3))
    ref = db(ndimage.uniform_filter1d(10 ** (ndimage.median_filter(e[::8], 201, mode="nearest") / 10), 201))
    ref = np.interp(np.arange(n), np.arange(len(ref)) * 8, ref)
    g = -(1 - 1 / ratio) * np.maximum(0, e - ref - over)
    g = ndimage.gaussian_filter1d(ndimage.minimum_filter1d(g, 9), 2.5)
    return x * gains(g, hop, len(x)), {"frames_pct": round(float((g < -1).mean() * 100), 3),
                                       "max_db": round(float(-g.min()), 1)}


def even_slaps(x, over, ratio):
    """Water slapping a hull can jump 15 dB in a second. Lean on those, softly and early."""
    hop = SR // 100
    n = len(x) // hop
    e = db(ndimage.uniform_filter1d(kpower(x, hop), 12))
    ref = ndimage.gaussian_filter1d(ndimage.median_filter(e[::10], 121, mode="nearest"), 20)
    ref = np.interp(np.arange(n), np.arange(len(ref)) * 10, ref)
    g = -(1 - 1 / ratio) * np.maximum(0, e[:n] - ref - over)
    g = ndimage.gaussian_filter1d(ndimage.minimum_filter1d(g, 15), 9)
    return x * gains(g, hop, len(x))


def limit(x, ceiling_db):
    c = 10 ** (ceiling_db / 20)
    m = int(0.012 * SR) | 1
    req = np.minimum(1.0, c / np.maximum(np.abs(x).max(1), 1e-9))
    g = ndimage.minimum_filter1d(req, m)
    w = np.hanning(m + 2)[1:-1]
    g = ndimage.convolve1d(g, w / w.sum())
    return x * g[:, None], round(float(-20 * np.log10(g.min())), 1)


def fades(x, a, b):
    n, na, nb = len(x), int(a * SR), int(b * SR)
    g = np.ones(n)
    g[:na] = np.sin(np.linspace(0, np.pi / 2, na)) ** 2
    g[n - nb:] *= np.cos(np.linspace(0, np.pi / 2, nb)) ** 2
    return x * g[:, None]


def isolate(x, noise, strength=1.0, floor_db=-28, tsmooth=3, fsmooth=3):
    """Keep what stands above the background: Wiener-style mask against a noise spectrum."""
    out = np.zeros_like(x)
    nf, hop = 2048, 512
    for c in (0, 1):
        f, t, Z = signal.stft(x[:, c], SR, nperseg=nf, noverlap=nf - hop)
        N = np.abs(signal.stft(noise[:, c], SR, nperseg=nf, noverlap=nf - hop)[2]) ** 2
        N = ndimage.gaussian_filter1d(np.median(N, axis=1), 2)[:, None] * 1.6 * strength
        Q = ndimage.uniform_filter(np.abs(Z) ** 2, (fsmooth, tsmooth))
        m = np.maximum(1 - N / np.maximum(Q, 1e-20), 0) ** 0.7
        m = np.maximum(ndimage.gaussian_filter(m, (1.0, 1.2)), 10 ** (floor_db / 20))
        y = signal.istft(Z * m, SR, nperseg=nf, noverlap=nf - hop)[1]
        out[:, c] = y[:len(x)] if len(y) >= len(x) else np.pad(y, (0, len(x) - len(y)))
    return out


# --------------------------------------------------------------------------
# Beds
# --------------------------------------------------------------------------

def assemble(cfg, pieces, room, need):
    parts, rep, target = [], [], None
    for item, a, b, opt in pieces:
        pre = min(a, 1.5)
        x = cut(item, a - pre, b + 1.0)
        x = highpass(x, *opt["hp"])
        if "notch" in opt:
            x = notch(x, opt["notch"])
        if "thuds" in opt:              # first, or the slower hold below would duck a second around each drip
            x = soften_thuds(x, *opt["thuds"])
        for fc, over in opt.get("low", []):
            x = tame_low(x, fc, over)
        if "peeps" in opt:
            x = hush_peeps(x, *opt["peeps"])[0]
        if "shape" in opt:
            x = shape(x, opt["shape"])
        x = x[int(pre * SR):int((pre + b - a) * SR)]
        x, d = balance(x)
        x *= 10 ** ((cfg["lufs"] - lufs(x)) / 20)
        tone = tone_of(x)
        if target is None:
            target = tone
        else:                       # match the first piece's tone, gently
            diff = target - tone
            diff -= np.median(diff[(FC > 250) & (FC < 6000)])
            g = np.clip(ndimage.gaussian_filter1d(diff, 1.0), -cfg["tone"], cfg["tone"])
            x = shape(x, [(20, g[0])] + [(f, v) for f, v in zip(FC, g)] + [(16000, g[-1])])
        if "slaps" in cfg:
            x = even_slaps(x, *cfg["slaps"])
        x, r = ride(x, room)
        x *= 10 ** ((cfg["lufs"] - lufs(x)) / 20)
        parts.append(x)
        rep.append({"item": item, "seconds": [a, b], "left_right_fixed_db": round(d, 1), **r})
    xf = int(cfg["xfade"] * SR)
    t = (np.arange(xf) + 0.5) / xf * np.pi / 2
    bed = parts[0]
    joins = []
    for y in parts[1:]:             # unrelated recordings: equal power is the right law
        joins.append(round((len(bed) - xf / 2 - P) / SR, 1))
        bed = np.concatenate([bed[:-xf], bed[-xf:] * np.cos(t)[:, None] + y[:xf] * np.sin(t)[:, None], y[xf:]])
    if len(bed) < need:
        raise SystemExit(f"{cfg['name']}: {(need - len(bed)) / SR:.1f} s short")
    return bed[:need], rep, joins


def build_bed(sid):
    cfg = BEDS[sid]
    need = cfg["chunks"] * C + 2 * P
    bed, rep, joins = assemble(cfg, cfg["pieces"], cfg["ride"], need)
    if "under_layer" in cfg:
        o = cfg["under_layer"]
        y, rep2, joins2 = assemble(cfg, o["pieces"], o["ride"], need)
        bed = bed + y * 10 ** (o["gain"] / 20)
        rep, joins = rep + rep2, joins + joins2
    peeps = None
    if "peeps" in cfg:
        bed, peeps = hush_peeps(bed, *cfg["peeps"])
        for band in cfg["calls"]:
            bed, calls = hush_calls(bed, *band)
            peeps = [peeps, calls]
    if "curve" in cfg:
        bed = shape(bed, cfg["curve"])
    bed, spikes = soften_spikes(bed, cfg["over"])
    bed *= 10 ** ((cfg["lufs"] - lufs(bed)) / 20)
    bed, lim = limit(bed, PEAK_DB)
    return bed, {"pieces": rep, "joins_at_s": joins, "spikes_softened": spikes, "limiter_max_db": lim, "peeps_and_calls_pct_of_time": peeps}


# --------------------------------------------------------------------------
# Clips
# --------------------------------------------------------------------------

def normalise(x, target, window, ceiling=-5.0):
    x = x * 10 ** ((target - loudest(x, window)) / 20)
    return limit(x, ceiling)[0]


def squeeze(x, over, ratio, window=0.4):
    """Bring the loudest moments of an event closer to the rest of it."""
    hop = SR // 40
    lev = db(ndimage.uniform_filter1d(kpower(x, hop), int(window * 40)))
    g = -(1 - 1 / ratio) * np.maximum(0, lev - (lev.max() - over))
    return x * gains(ndimage.gaussian_filter1d(ndimage.minimum_filter1d(g, 24), 10), hop, len(x))


def thunder_clips(target):
    quiet = cut("aporee_42979_49032", 88.0, 97.0)
    quiet2 = cut("aporee_42979_49032", 1395.0, 1418.0)
    out = []
    for a, b, fin in ROLLS:
        x = cut("aporee_42979_49032", a, b)
        # night insects and drizzle live above the thunder; what is left is masked by the rain bed
        x = isolate(x, quiet if a < 800 else quiet2, 1.2, -30)
        x = lowpass(highpass(x, 32), 1500, 2)
        # a phone speaker cannot play the bottom octaves, so lift the body a little
        x = shape(x, [(30, -3), (70, -2), (150, 1), (300, 4), (700, 5), (1500, 3), (4000, 0), (16000, 0)])
        x = squeeze(x, 7, 1.7)          # keep the swell and the long dying-away
        x = fades(x, fin, min(12.0, (b - a) * 0.38))
        out.append((balance(x)[0], {"from": [a, b]}))
    return [(normalise(x, target, 3.0), m) for x, m in out]


def gust_clips(target):
    out = []
    for item, a, b, birds in GUSTS:
        x = highpass(cut(item, a, b), 110, 2)
        if birds:
            x = hush_calls(hush_peeps(x, 1200, 12000, 6.5)[0], *birds, over=1.5)[0]
        x = fades(shape(balance(x)[0], BEDS["breeze"]["curve"]), 7.0, 9.0)
        out.append((normalise(squeeze(x, 8, 2.0, 1.0), target, 3.0), {"item": item, "from": [a, b]}))
    return out


def steps_in(x, lo, hi, min_gap):
    """Onsets of individual footsteps from a band-passed envelope."""
    hop = SR // 200
    y = signal.sosfiltfilt(signal.butter(4, [lo, hi], "band", fs=SR, output="sos"), x.mean(1))
    n = len(y) // hop
    e = np.sqrt((y[:n * hop] ** 2).reshape(n, hop).mean(1))
    e = ndimage.gaussian_filter1d(e, 6)
    pk, _ = signal.find_peaks(e, distance=int(min_gap * 200), prominence=np.percentile(e, 60) * 0.6)
    return pk * hop, e[pk]


def walk_clips(target, seed=11):
    """Stretches of slow walking made of real steps: each one was taken on this
    beach, in this order, only spaced a little wider than it was walked."""
    rng = np.random.default_rng(seed)
    src = WALK["item"]
    noise = highpass(cut(src, 86.4, 89.4), 300, 4)
    steps = {"sand": [], "wading": []}
    for kind, spans in (("sand", WALK["sand"]), ("wading", WALK["wading"])):
        for a, b in spans:
            x = highpass(cut(src, a, b), 330 if kind == "sand" else 260, 4)
            x = isolate(x, noise, 1.3 if kind == "sand" else 1.0, -34)
            on, amp = steps_in(x, 900, 7000, 0.42 if kind == "sand" else 0.8)
            pre, post = (0.17, 0.33) if kind == "sand" else (0.42, 0.62)
            for o in on:
                i, j = o - int(pre * SR), o + int(post * SR)
                if i < 0 or j > len(x):
                    continue
                s = fades(x[i:j], 0.05, 0.12)
                steps[kind].append(s)
    # keep the middle of the loudness range: no scuffs, no stomps
    for k in steps:
        r = np.array([db((s ** 2).mean()) for s in steps[k]])
        lo, hi = np.percentile(r, [8, 92])
        keep = [s * 10 ** (np.clip(np.median(r) - v, -4, 4) * 0.5 / 20) for s, v in zip(steps[k], r) if lo <= v <= hi]
        lev = np.median([loudest(np.concatenate([s, np.zeros((SR, 2))]), 0.4) for s in keep])
        steps[k] = [s * 10 ** ((-30 - lev) / 20) for s in keep]
    out, used = [], 0
    for c in range(9):
        wet = c in (2, 5, 8)        # every third walk drifts into the shallows
        kinds = ["sand"] * 9 + ["wading"] * 11 + ["sand"] * 7 if wet else ["sand"] * 32
        total = np.zeros((int(60 * SR), 2))
        t = 0.4
        for k, kind in enumerate(kinds):
            pool = steps[kind]
            s = pool[(used * 7 + k * (3 if kind == "wading" else 1)) % len(pool)]
            side = 1 if k % 2 else -1
            pan = np.array([10 ** (-side * 1.4 / 20), 10 ** (side * 1.4 / 20)])
            ramp = min(1.0, 0.3 + k * 0.16, 0.3 + (len(kinds) - 1 - k) * 0.14)
            g = ramp * 10 ** (rng.normal(0, 0.9) / 20) * (0.9 if kind == "wading" else 1.0)
            i = int(t * SR)
            total[i:i + len(s)] += s * pan * g
            slow = 0.80 if kind == "sand" else 1.06
            nxt = kinds[k + 1] if k + 1 < len(kinds) else kind
            if nxt != kind:
                slow = 1.0
            t += slow * (1 + rng.normal(0, 0.035))
        used += 5
        x = total[:int((t + 0.8) * SR)]
        x = lowpass(x, 9000, 2)
        out.append((normalise(x, target, 3.0, -8), {"steps": len(kinds), "wading": wet}))
    return out, {k: len(v) for k, v in steps.items()}


def creak_clips(target):
    out = []
    quiet = {"aporee_64136_73985": (258.0, 262.0), "aporee_53018_60587": (208.0, 212.0)}
    hp = 130
    for item, a, b in CREAKS:
        x = highpass(cut(item, a - 0.25, b + 0.25), hp, 4)
        x = isolate(x, highpass(cut(item, *quiet[item]), hp, 4), 1.4, -32)
        x = shape(x, [(60, -10), (150, -5), (300, 0), (2500, 0), (5000, -4), (9000, -9), (16000, -12)])
        x = squeeze(fades(x, 0.12, 0.35), 8, 2.5, 0.15)
        # the jetty was recorded in mono: a few milliseconds between the ears give it a place
        d = 23 + 7 * (len(out) % 5)
        m = x.mean(1)
        if np.corrcoef(x.T)[0, 1] > 0.95:
            x = np.stack([m, 0.85 * np.concatenate([np.zeros(d), m[:-d]])], 1)
        out.append((normalise(x, target, 0.6, -8), {"item": item, "from": [a, b]}))
    return out


def gull_clips(target):
    """Already distant; the surf under them is lowered and a short open-air echo sets them further out."""
    rng = np.random.default_rng(4)
    n = int(1.0 * SR)
    ir = rng.normal(0, 1, (n, 2)) * np.exp(-np.arange(n) / (0.2 * SR))[:, None]
    ir = lowpass(highpass(ir, 700), 3500)
    ir /= np.sqrt((ir ** 2).sum(0))
    quiet = {"aporee_60138_69074": (137.0, 141.0, 900), "aporee_54165_61920": (92.0, 100.0, 700)}
    out = []
    for item, a, b in GULLS:
        qa, qb, hp = quiet[item]
        x = isolate(highpass(cut(item, a - 0.5, b + 0.5), hp, 4), highpass(cut(item, qa, qb), hp, 4), 0.8, -14)
        x = lowpass(fades(x, 0.8, 1.2), 6500, 1)
        x = np.concatenate([x, np.zeros((n, 2))])
        wet = np.stack([signal.oaconvolve(x[:, c], ir[:, c])[:len(x)] for c in (0, 1)], 1)
        x = fades(0.9 * x + 0.35 * wet, 0.05, 0.6)
        out.append((normalise(squeeze(x, 8, 2.0, 0.2), target, 1.0, -8), {"item": item, "from": [a, b]}))
    return out


# --------------------------------------------------------------------------
# Encoding
# --------------------------------------------------------------------------

def encode(x, path, bitrate, bandwidth):
    with tempfile.NamedTemporaryFile(suffix=".wav") as t:
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-",
                        "-c:a", "pcm_s24le", t.name], input=np.ascontiguousarray(x, np.float32).tobytes(), check=True)
        subprocess.run(["fdkaac", "-S", "-p", "2", "-b", bitrate, "-w", str(bandwidth), "-a", "1", "--moov-before-mdat",
                        "-o", path, t.name], check=True)


def decode(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"],
                         check=True, stdout=subprocess.PIPE).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)


def edges(bed, n):
    """For every chunk boundary: loudness before it, loudness after it, brightness before, brightness
    after (14 s each way, dB). A pass ends at one boundary and the next pass starts at another; the
    app picks a pair that sounds alike, so the join is no bigger than what the recording does anyway."""
    p = kpower(bed, SR // 10)
    low = kpower(signal.sosfilt(signal.butter(2, [250, 1000], "band", fs=SR, output="sos"), bed, axis=0), SR // 10)
    high = kpower(signal.sosfilt(signal.butter(2, [2000, 8000], "band", fs=SR, output="sos"), bed, axis=0), SR // 10)
    out = []
    for k in range(n + 1):
        c = (P + k * C) // (SR // 10)
        before, after = slice(max(0, c - 140), c) if k else slice(c, c + 140), slice(c, c + 140) if k < n else slice(c - 140, c)
        out.append([round(float(-0.691 + db(p[w].mean())), 1) for w in (before, after)]
                   + [round(float(db(high[w].mean() / low[w].mean())), 1) for w in (before, after)])
    return out


def main():
    global CACHE
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cache", default=os.path.join(tempfile.gettempdir(), "night-sounds-sources"))
    ap.add_argument("--only", default="")
    ap.add_argument("--masters", default="", help="also write uncompressed masters here")
    ap.add_argument("--no-encode", action="store_true")
    args = ap.parse_args()
    CACHE = os.path.expanduser(args.cache)
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out_dir = os.path.join(root, "audio", VERSION)
    os.makedirs(out_dir, exist_ok=True)
    mpath, rpath = os.path.join(out_dir, "manifest.json"), os.path.join(out_dir, "processing-report.json")
    man = json.load(open(mpath)) if os.path.exists(mpath) else {"sounds": {}}
    rep = json.load(open(rpath)) if os.path.exists(rpath) else {"sounds": {}}
    man.update({"version": VERSION, "sampleRate": SR, "channels": 2, "chunkFrames": C, "padFrames": P, "joinFade": JOIN_FADE})
    for sid in [s for s in BEDS if not args.only or s in args.only.split(",")]:
        cfg = BEDS[sid]
        print(f"[{sid}] bed")
        bed, r = build_bed(sid)
        clips = {}
        if sid == "thunder":
            clips["roll"] = (thunder_clips(cfg["lufs"] + 7.5), "80k", 4000)
        elif sid == "breeze":
            clips["gust"] = (gust_clips(cfg["lufs"] + 1.0), "128k", 15000)
        elif sid == "beach":
            w, r["real_steps"] = walk_clips(cfg["lufs"] - 5.5)
            clips["walk"] = (w, "96k", 11000)
        elif sid == "dock":
            clips["creak"] = (creak_clips(cfg["lufs"] - 1.5), "96k", 9000)
            clips["gull"] = (gull_clips(cfg["lufs"] - 3.5), "96k", 9000)
        if args.masters:
            os.makedirs(args.masters, exist_ok=True)
            np.save(os.path.join(args.masters, sid + ".npy"), bed.astype(np.float32))
            for kind, (list_, _, _) in clips.items():
                for i, (x, _) in enumerate(list_):
                    np.save(os.path.join(args.masters, f"{sid}-{kind}-{i:02d}.npy"), x.astype(np.float32))
        n = cfg["chunks"]
        r.update({"name": cfg["name"], "seconds": n * CHUNK_S, "lufs": round(lufs(bed), 2),
                  "peak_dbfs": round(float(20 * np.log10(np.abs(bed).max())), 2)})
        entry = {"files": [f"{sid}-{k:02d}.m4a" for k in range(n)], "edges": edges(bed, n), "lufs": r["lufs"]}
        size = 0
        if not args.no_encode:
            for f in os.listdir(out_dir):
                if f.startswith(sid + "-"):
                    os.remove(os.path.join(out_dir, f))
            peak, err, sig = 0.0, 0.0, 0.0
            for k, f in enumerate(entry["files"]):
                x = bed[k * C:(k + 1) * C + 2 * P]
                encode(x, os.path.join(out_dir, f), BED_BITRATE, 15500)
                y = decode(os.path.join(out_dir, f))
                size += os.path.getsize(os.path.join(out_dir, f))
                peak = max(peak, np.abs(y).max())
                m = min(len(x), len(y))
                err += ((y[P:m - P] - x[P:m - P]) ** 2).sum()
                sig += (x[P:m - P] ** 2).sum()
            entry["peak"] = round(float(peak), 4)
            r["codec_snr_db"] = round(float(db(sig / err)), 1)
        r["clips"] = {}
        for kind, (list_, rate, bw) in clips.items():
            entry.setdefault("clips", {})[kind] = []
            r["clips"][kind] = []
            for i, (x, meta) in enumerate(list_):
                f = f"{sid}-{kind}-{i:02d}.m4a"
                pk = float(np.abs(x).max())
                if not args.no_encode:
                    encode(x, os.path.join(out_dir, f), rate, bw)
                    pk = float(np.abs(decode(os.path.join(out_dir, f))).max())
                    size += os.path.getsize(os.path.join(out_dir, f))
                entry["clips"][kind].append({"file": f, "s": round(len(x) / SR, 2), "peak": round(pk, 3)})
                r["clips"][kind].append({**meta, "s": round(len(x) / SR, 1), "loudest_3s_lufs": round(loudest(x, min(3.0, len(x) / SR)), 1)})
        r["bytes"] = size
        man["sounds"][sid], rep["sounds"][sid] = entry, r
        print(f"[{sid}] {n * CHUNK_S / 60:.1f} min, {size / 1e6:.1f} MB, {json.dumps({k: v for k, v in r.items() if k not in ('clips',)})[:700]}")
    order = [s for s in BEDS if s in man["sounds"]]
    man["sounds"] = {s: man["sounds"][s] for s in order}
    rep["sounds"] = {s: rep["sounds"][s] for s in order}
    json.dump(man, open(mpath, "w"), indent=1)
    json.dump(rep, open(rpath, "w"), indent=1)


if __name__ == "__main__":
    main()
