"""「蒼穹」背景音樂：以程式寫譜、以開源音色庫演奏並混音成 MP3（只在開發端執行）。

原創曲（樂譜就是本檔案），音色來自 MS Basic（MuseScore General 系列，MIT 授權），
經 npm 套件 @jean-is/sounds 1.0.0 取得；演奏用 FluidSynth（LGPL，僅作為離線工具，不隨遊戲散布）。

用法：
    pip install numpy scipy mido
    python tools/music/compose.py --soundfonts <音色庫資料夾> --fluidsynth <執行檔> --out public/audio/music

曲目：
    departure  啟程        D 大調  84 BPM  停機、起飛與爬升
    cruise     雲海之上    G 大調  72 BPM  日間巡航
    night      夜航        E 小調  68 BPM  夜間飛行
    complete   任務完成    D 大調          短曲
    landing    順利落地    G 大調          短曲
"""

import argparse
import itertools
import json
import subprocess
import tempfile
import warnings
from dataclasses import dataclass, field
from pathlib import Path

import mido
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt, sosfiltfilt

# FluidSynth 的 WAV 檔帶有額外區塊，讀取時略過即可
warnings.filterwarnings("ignore", category=wavfile.WavFileWarning)

SR = 44_100
TPB = 480
PITCH = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}


def n(name: str) -> int:
    """音名轉 MIDI 音高：'F#5' → 78"""
    return PITCH[name[:-1]] + 12 * (int(name[-1]) + 1)


# 和弦：音級清單，第一個為低音
CHORDS = {
    # D 大調
    "Dadd9": "D F# A E", "A/C#": "C# E A E", "Bm7": "B D F# A", "Gadd9": "G B D A", "D/F#": "F# A D A",
    "G": "G B D G", "Em7": "E G B D", "Asus4": "A D E A", "A": "A C# E A", "F#m7": "F# A C# E", "D": "D F# A D",
    # G 大調
    "Gmaj7": "G B D F#", "Cmaj7": "C E G B", "G/B": "B D G D", "Am7": "A C E G", "Dsus4": "D G A D", "Cmaj9": "C E B D",
    # E 小調（爵士和聲）
    "Em9": "E G D F#", "Am9": "A C G B", "A13": "A C# G F#", "B7sus4": "B E A F#", "D9sus": "D G C E", "D6": "D F# A B",
    "Em": "E G B E",
}


def pcs(chord: str) -> list[int]:
    return [PITCH[x] for x in CHORDS[chord].split()]


def upper_tones(chord: str) -> list[int]:
    """上方聲部的和弦音：大七和弦省略根音（由低音樂器負責）改加九音，避免七音與根音形成半音摩擦"""
    tones = list(dict.fromkeys(pcs(chord)))
    root = tones[0]
    if "/" not in chord and (root + 11) % 12 in tones:
        tones = [t for t in tones if t != root]
        if (root + 2) % 12 not in tones:
            tones.append((root + 2) % 12)
    return tones


def voice_lead(chord: str, voices: int, lo: int, hi: int, prev: list[int] | None) -> list[int]:
    """在音域內選出與前一個和弦移動最少的排列（弦樂聲部進行）"""
    tones = upper_tones(chord)
    pool = [p for p in range(lo, hi + 1) if p % 12 in tones]
    best, best_cost = None, 1e9
    for combo in itertools.combinations(pool, voices):
        gaps = np.diff(combo)
        if gaps.min() < 2 or gaps.max() > 12:
            continue
        missing = len(tones[:3]) - len({p % 12 for p in combo} & set(tones[:3]))
        centre = abs(np.mean(combo) - (lo + hi) / 2)
        move = sum(abs(a - b) for a, b in zip(combo, prev)) if prev else 0
        # 小九度（13 個半音）聽起來刺耳，盡量避開
        ninths = sum((b - a) % 12 == 1 for a, b in itertools.combinations(combo, 2))
        cost = move + missing * 14 + centre * 0.5 + (gaps < 3).sum() * 1.5 + ninths * 20
        if cost < best_cost:
            best, best_cost = list(combo), cost
    return best or prev or [60] * voices


@dataclass
class Part:
    """一件樂器：program 為 GM 音色編號，gain 為混音音量（dB）"""
    name: str
    program: int
    gain: float
    pan: float = 0.0  # −1 左 … +1 右
    send: float = 0.3  # 殘響量
    hp: float = 40.0
    lp: float = 16_000.0
    humanize: float = 0.012  # 起音時間誤差（秒）
    notes: list[tuple[float, float, int, int]] = field(default_factory=list)  # 起拍、拍長、音高、力度
    cc: list[tuple[float, int, int]] = field(default_factory=list)  # 起拍、控制器、數值

    def add(self, beat: float, dur: float, pitch: int, vel: float) -> None:
        self.notes.append((beat, dur, pitch, int(np.clip(vel, 1, 127))))

    def melody(self, start: float, line: str, vel: float, transpose: int = 0, legato: float = 0.98, swell: float = 8) -> None:
        """旋律字串：'F#5:1.5 E5:.5 -:1'（- 為休止）；樂句中段稍強，句尾漸弱"""
        items = [x.split(":") for x in line.split()]
        total = sum(float(d) for _, d in items)
        t = 0.0
        for name, d in items:
            dur = float(d)
            if name != "-":
                arc = np.sin(np.pi * min(1.0, (t + dur / 2) / total)) * swell
                accent = 4 if (start + t) % 4 == 0 else 0
                self.add(start + t, dur * legato, n(name) + transpose, vel + arc + accent)
            t += dur

    def swell(self, start: float, beats: float, a: int, b: int, steps: int = 16) -> None:
        """表情控制（CC11）由 a 漸變到 b"""
        for i in range(steps + 1):
            self.cc.append((start + beats * i / steps, 11, int(np.clip(a + (b - a) * i / steps, 0, 127))))


@dataclass
class Piece:
    id: str
    title: str
    bpm: float
    beats: float
    parts: list[Part]
    tail: float = 5.0
    ritard: tuple[float, float] | None = None  # （開始拍, 結尾速度比例）
    lufs: float = -18.0
    fade_out: float = 0.0


def pads(part: Part, chords: list[str], start_bar: int, voices: int, lo: int, hi: int, vel: float, prev=None, overlap=0.12):
    for i, c in enumerate(chords):
        v = voice_lead(c, voices, lo, hi, prev)
        for p in v:
            held = prev and p in prev
            part.add((start_bar + i) * 4, 4 + overlap, p, vel - (3 if held else 0))
        prev = v
    return prev


def split_bars(chords: str) -> list[str]:
    return chords.split()


# ---------------------------------------------------------------------------
# 1. 啟程
# ---------------------------------------------------------------------------

def departure() -> Piece:
    a = split_bars("Dadd9 A/C# Bm7 Gadd9 D/F# G Em7 Asus4")
    b = split_bars("Bm7 F#m7 G D/F# Em7 Bm7 G A")
    form = a[:4] + a + a + b + a[:7] + ["A"] + ["Gadd9", "D/F#", "Asus4", "Dadd9"]  # 前奏 4、A 8、A' 8、B 8、A'' 8、尾奏 4
    piano = Part("鋼琴", 0, -3.0, pan=-0.12, send=0.28, hp=70)
    violins = Part("小提琴群", 49, -8.5, pan=-0.3, send=0.42, hp=180, lp=9000)
    low = Part("中提琴與大提琴群", 49, -9.0, pan=0.28, send=0.4, hp=70, lp=6000)
    lead = Part("主旋律弦樂", 48, -9.0, pan=-0.15, send=0.4, hp=220, lp=9000)
    flute = Part("長笛", 73, -10.0, pan=0.18, send=0.45, hp=250)
    horn = Part("法國號", 60, -11.0, pan=0.35, send=0.5, hp=90, lp=5000)
    bass = Part("低音提琴", 43, -8.0, pan=0.1, send=0.2, hp=35, lp=2500)
    pizz = Part("撥弦", 45, -10.5, pan=0.05, send=0.35, hp=120)
    glock = Part("鐘琴", 9, -20.0, pan=0.4, send=0.6, hp=500)
    timp = Part("定音鼓", 47, -15.0, pan=0.0, send=0.5, hp=35, lp=2000)

    # 鋼琴：八分音符分散和弦，貫穿全曲；第三遍以後加低音八度
    for i, c in enumerate(form[:-1]):
        root = pcs(c)[0]
        base = 48 + root if root >= 2 else 60 + root - 12
        up = voice_lead(c, 4, 57, 76, None)
        pattern = [up[0], up[1], up[2], up[1], up[3], up[2], up[1], up[2]]
        level = 44 if i < 4 else 48 if i < 12 else 52 if i < 20 else 56 if i < 36 else 46
        piano.add(i * 4, 3.9, base - 12, level + 8)
        if i >= 12:
            piano.add(i * 4 + 2, 1.9, base, level)
        for k, p in enumerate(pattern):
            piano.add(i * 4 + k * 0.5, min(0.95, 3.98 - k * 0.5), p, level + (6 if k == 0 else 3 if k == 4 else 0))
        piano.cc += [(i * 4 - 0.02 if i else 0, 64, 0), (i * 4 + 0.08, 64, 110)]
    end = (len(form) - 1) * 4
    for k, p in enumerate([n("D2"), n("A2"), n("D3"), n("F#3"), n("A3"), n("E4"), n("F#4"), n("D5")]):
        piano.add(end + k * 0.09, 6, p, 50 - k)
    piano.cc += [(end - 0.02, 64, 0), (end + 0.05, 64, 110)]

    line_a = ("F#5:1.5 E5:.5 D5:1 A4:1  E5:2.5 A4:.5 B4:1  D5:1.5 E5:.5 F#5:2  E5:1 D5:1 B4:2 "
              "A4:1 D5:1 F#5:1.5 A5:.5  B5:2 A5:1 F#5:1  E5:1.5 F#5:.5 G5:1 E5:1  D5:2 E5:1.5 -:.5")
    line_a2 = ("F#5:1.5 E5:.5 D5:1 F#5:1  E5:2 C#5:1 E5:1  D5:1 F#5:1 B5:2  A5:1.5 F#5:.5 E5:1 D5:1 "
               "A5:1.5 F#5:.5 D5:1 E5:1  B5:2 A5:1 D5:1  G5:1.5 F#5:.5 E5:1 D5:1  E5:3 -:1")
    line_b = ("F#5:3 E5:1  E5:2 C#5:1 A4:1  D5:1 E5:1 B4:2  A4:1 D5:1 E5:1 F#5:1 "
              "G5:3 F#5:1  F#5:2 D5:1 B4:1  B5:2 A5:1 G5:1  E5:2 A5:1.5 -:.5")
    flute.melody(16, line_a, 62)                       # A：長笛
    lead.melody(48, line_a, 64, swell=12)              # A'：弦樂接手，長笛高八度點綴
    flute.melody(64, "-:2 F#5:1 A5:1 B5:3 -:1 -:2 B5:1 G5:1 A5:3 -:1", 52)
    horn.melody(80, line_b, 60, transpose=-12, swell=12)   # B：法國號
    lead.melody(96, "-:4 -:4 B5:2 D6:2 C#6:3 -:1", 58)
    lead.melody(112, line_a2, 74, swell=14)            # A''：全體
    flute.melody(112, line_a2, 60, transpose=12)
    horn.melody(112, "A3:4 A3:4 B3:4 B3:4 A3:4 D4:4 D4:4 C#4:4", 52)
    flute.melody(144, "B5:2 A5:2 F#5:2 E5:2 D5:4 A5:3 -:1", 50, swell=0)

    prev = pads(violins, form[4:20], 4, 3, 57, 73, 46)
    pads(violins, form[20:39], 20, 3, 57, 74, 58, prev)
    prev = pads(low, form[4:20], 4, 2, 45, 60, 48)
    pads(low, form[20:39], 20, 2, 45, 62, 58, prev)
    for p in (violins, low):
        p.swell(16, 16, 58, 84); p.swell(32, 16, 84, 74); p.swell(48, 32, 80, 98)
        p.swell(80, 28, 82, 108); p.swell(108, 4, 108, 116); p.swell(112, 24, 114, 108); p.swell(136, 20, 104, 52)
    violins.add(156, 7, n("A4"), 40); violins.add(156, 7, n("F#5"), 38); low.add(156, 7, n("D3"), 42); low.add(156, 7, n("A3"), 40)

    for i, c in enumerate(form):
        if i < 12:
            continue
        root = pcs(c)[0]
        bass.add(i * 4, 3.8, 36 + root if root < 9 else 24 + root, 54 if i < 36 else 44)
        if 20 <= i < 36:
            v = voice_lead(c, 3, 55, 72, None)
            for k in range(8):
                pizz.add(i * 4 + k * 0.5, 0.3, v[[0, 1, 2, 1, 0, 1, 2, 1][k]], 52 + (8 if k % 4 == 0 else 0))
    for beat, p, v in [(0, "D6", 50), (6, "A6", 42), (12, "B6", 44), (14, "A6", 38), (48, "D6", 46), (80, "F#6", 46), (112, "D6", 56),
                       (116, "E6", 46), (128, "A6", 52), (144, "B6", 44), (152, "D6", 40), (156, "A6", 38), (157, "D6", 30)]:
        glock.add(beat, 2, n(p), v)
    for k in range(16):  # 進入最後一段前的定音鼓漸強
        timp.add(108 + k * 0.25, 0.3, n("A2"), 22 + k * 2.4)
    timp.add(112, 3, n("D2"), 70)
    return Piece("departure", "啟程", 84, len(form) * 4 + 4, [piano, violins, low, lead, flute, horn, bass, pizz, glock, timp], ritard=(148, 0.72))


# ---------------------------------------------------------------------------
# 2. 雲海之上
# ---------------------------------------------------------------------------

def cruise() -> Piece:
    a = split_bars("Gadd9 D/F# Em7 Cmaj7 G/B Cmaj7 Am7 Dsus4")
    b = split_bars("Cmaj7 Bm7 Am7 Gadd9 Cmaj7 Bm7 Am7 Dsus4")
    form = ["Gadd9", "Cmaj7"] + a + b + a + ["Em7", "Cmaj7", "Am7", "Dsus4", "Cmaj7", "Dsus4", "Gmaj7"]
    piano = Part("鋼琴", 0, -4.0, pan=0.08, send=0.42, hp=90, lp=9000)
    harp = Part("豎琴", 46, -7.0, pan=-0.35, send=0.45, hp=90)
    violins = Part("小提琴群", 49, -8.5, pan=-0.25, send=0.5, hp=200, lp=7500)
    low = Part("中低音弦樂", 49, -8.5, pan=0.25, send=0.45, hp=60, lp=5000)
    cello = Part("大提琴獨奏", 42, -7.0, pan=0.12, send=0.45, hp=70, lp=7000)
    choir = Part("人聲和音", 53, -17.0, pan=0.0, send=0.6, hp=180, lp=5000)
    vibes = Part("顫音琴", 11, -13.0, pan=0.4, send=0.55, hp=200)
    bass = Part("低音提琴", 43, -9.0, pan=0.0, send=0.25, hp=32, lp=1800)

    for i, c in enumerate(form[:-1]):
        root = pcs(c)[0]
        up = voice_lead(c, 5, 52, 79, None)
        order = [0, 1, 2, 3, 4, 3, 2, 1]
        level = 42 if i < 2 else 46 if i < 18 else 50 if i < 26 else 42
        for k in range(8):
            harp.add(i * 4 + k * 0.5, min(1.6, 4 - k * 0.5), up[order[k]], level + (5 if k == 0 else 0) - (3 if k % 2 else 0))
        low_root = 36 + root if root < 9 else 24 + root
        piano.add(i * 4, 3.9, low_root + 12, 40)
        piano.cc += [(max(0, i * 4 - 0.02), 64, 0), (i * 4 + 0.1, 64, 110)]
        if i >= 2:
            bass.add(i * 4, 3.9, low_root, 48)
    end = (len(form) - 1) * 4
    for k, p in enumerate([n("G2"), n("D3"), n("G3"), n("B3"), n("D4"), n("F#4"), n("A4"), n("D5")]):
        harp.add(end + k * 0.12, 5, p, 46 - k)
    piano.cc += [(end - 0.02, 64, 0), (end + 0.05, 64, 110)]
    piano.add(end, 6, n("G2"), 42); piano.add(end + 1, 5, n("D5"), 36); piano.add(end + 2, 4, n("G5"), 32)
    bass.add(end, 6, n("G1"), 40)

    line_a = ("-:1 D5:1 E5:1 G5:1  A5:3 G5:.5 E5:.5  G5:2 E5:1 D5:1  B4:3 -:1 "
              "-:1 D5:1 G5:1 A5:1  B5:3 A5:1  G5:2 E5:2  A5:2 D5:1.5 -:.5")
    piano.melody(8, line_a, 60, legato=1.1, swell=6)
    cello.melody(40, "G4:3 E4:1 F#4:2 D4:2 E4:1.5 D4:.5 C4:1 E4:1 D4:4 G4:2 A4:1 B4:1 A4:2 F#4:2 E4:2 G4:2 A4:2 D4:1.5 -:.5", 66, swell=16)
    piano.melody(40, "-:2 B5:1 G5:1 -:2 A5:1 F#5:1 -:2 G5:1 E5:1 -:4 -:2 B5:1 D6:1 -:2 A5:1 D6:1 -:2 G5:1 C6:1 -:4", 44, legato=1.2, swell=0)
    piano.melody(72, line_a, 62, legato=1.1, swell=8)
    violins.melody(72, "D5:4 D5:4 E5:4 E5:4 D5:4 E5:4 G5:4 A5:4", 62, transpose=12, swell=10)
    cello.melody(72, "B3:4 A3:4 G3:4 G3:4 D4:4 C4:4 C4:4 D4:3 -:1", 54)
    cello.melody(104, "G4:4 E4:4 C4:4 D4:4 E4:4 D4:3 -:1", 56, swell=0)
    prev = pads(violins, form[2:18], 2, 3, 59, 76, 44)
    pads(violins, form[18:32], 18, 3, 59, 78, 50, prev)
    prev = pads(low, form[2:18], 2, 2, 45, 59, 46)
    pads(low, form[18:32], 18, 2, 45, 60, 52, prev)
    pads(choir, form[18:30], 18, 3, 60, 74, 46)
    for p in (violins, low):
        p.swell(8, 28, 50, 86); p.swell(36, 4, 86, 76); p.swell(40, 28, 74, 100); p.swell(68, 4, 100, 92)
        p.swell(72, 24, 92, 110); p.swell(96, 24, 108, 70); p.swell(120, 10, 70, 34)
    choir.swell(72, 24, 50, 92); choir.swell(96, 20, 92, 30)
    violins.add(end, 7, n("D5"), 36); violins.add(end, 7, n("B4"), 36); low.add(end, 7, n("G3"), 38); low.add(end, 7, n("D3"), 38)
    for beat, p, v in [(0, "D6", 40), (3, "B5", 36), (4, "E6", 40), (7, "B5", 34), (23, "D6", 38), (39, "A5", 38), (52, "D6", 40), (55, "B5", 34),
                       (71, "A5", 40), (87, "E6", 42), (103, "D6", 42), (106, "B5", 36), (110, "G5", 34), (118, "E6", 34), (end, "D6", 34), (end + 2, "A6", 28)]:
        vibes.add(beat, 3, n(p), v)
    return Piece("cruise", "雲海之上", 72, len(form) * 4 + 4, [piano, harp, violins, low, cello, choir, vibes, bass], ritard=(120, 0.78))


# ---------------------------------------------------------------------------
# 3. 夜航
# ---------------------------------------------------------------------------

def night() -> Piece:
    a = split_bars("Em9 Cmaj9 Am9 B7sus4 Em9 A13 Cmaj9 B7sus4")
    b = split_bars("Gmaj7 Bm7 Cmaj9 D6 Am9 Bm7 Cmaj9 D9sus")
    form = ["Em9", "Cmaj9"] + a + b + a[:6] + ["Cmaj9", "B7sus4", "Am9", "B7sus4", "Em9"]
    ep = Part("電鋼琴", 4, -5.0, pan=-0.15, send=0.32, hp=90, lp=6500)
    vibes = Part("顫音琴", 11, -8.0, pan=0.25, send=0.5, hp=180)
    clar = Part("單簧管", 71, -9.5, pan=0.1, send=0.45, hp=130, lp=7000)
    strings = Part("弦樂", 49, -10.5, pan=-0.2, send=0.5, hp=120, lp=5500)
    low = Part("低音弦樂", 49, -11.0, pan=0.2, send=0.45, hp=60, lp=3500)
    bass = Part("低音提琴撥奏", 32, -9.0, pan=0.0, send=0.12, hp=35, lp=3000)
    piano = Part("鋼琴", 0, -11.0, pan=0.35, send=0.6, hp=250, lp=8000)

    prev = None
    for i, c in enumerate(form[:-1]):
        v = voice_lead(c, 4, 55, 74, prev); prev = v
        level = 46 if i < 2 else 50 if i < 10 else 54 if i < 18 else 50
        # 第一拍、第二拍後半、第四拍的輕柔切分
        for beat, dur, dv in [(0, 1.4, 4), (1.5, 1.3, -4), (3, 0.9, -7)]:
            for k, p in enumerate(v):
                ep.add(i * 4 + beat + k * 0.012, dur, p, level + dv - k)
        root = pcs(c)[0]
        r = 36 + root if root < 9 else 24 + root
        if i >= 2:
            fifth = r + 7
            nxt = pcs(form[i + 1])[0]
            nr = 36 + nxt if nxt < 9 else 24 + nxt
            bass.add(i * 4, 1.8, r, 62)
            bass.add(i * 4 + 2, 1.3, fifth if fifth < 52 else r, 52)
            bass.add(i * 4 + 3.5, 0.45, nr + (2 if nr < r else -1), 46)  # 走向下一個根音
    end = (len(form) - 1) * 4
    for k, p in enumerate([n("E3"), n("B3"), n("D4"), n("F#4"), n("G4"), n("B4")]):
        ep.add(end + k * 0.07, 6, p, 48 - k)
    bass.add(end, 5, n("E2"), 54)

    line_a = ("-:1 B4:.5 D5:.5 E5:1.5 G5:.5  F#5:.5 E5:.5 D5:2 -:1  C5:1 E5:.5 G5:.5 B5:1.5 A5:.5  F#5:3 -:1 "
              "-:1 G5:.5 A5:.5 B5:1.5 G5:.5  A5:.5 G5:.5 E5:2 -:1  D5:1 E5:.5 G5:.5 E5:1 D5:1  E5:3 -:1")
    line_b = ("B4:1.5 D5:.5 G5:2  F#5:1.5 D5:.5 B4:2  E5:1 G5:1 B5:1.5 G5:.5  A5:3 -:1 "
              "G5:1.5 E5:.5 C5:2  D5:1.5 F#5:.5 A5:2  G5:1 E5:1 D5:1 E5:1  D5:3 -:1")
    vibes.melody(8, line_a, 62, legato=1.3, swell=6)
    clar.melody(40, line_b, 60, swell=14)
    vibes.melody(40, "-:4 -:2 A5:1 F#5:1 -:4 -:2 D6:1 B5:1 -:4 -:2 A5:1 D6:1 -:4 -:2 C6:1 G5:1", 46, legato=1.4, swell=0)
    vibes.melody(72, line_a, 60, legato=1.3, swell=8)
    clar.melody(72, "B4:4 B4:4 C5:4 B4:4 D5:4 C#5:4 B4:4 B4:3 -:1", 46, swell=6)
    clar.melody(104, "-:4 -:4 E4:3 -:1", 42, swell=0)
    for i, p in [(1, "B6"), (5, "F#6"), (9, "E6"), (13, "A6"), (17, "G6"), (21, "F#6"), (25, "E6"), (26, "B6"), (28, "E6")]:
        piano.add(i * 4 + 2.5, 2.5, n(p) - 12, 40); piano.add(i * 4 + 3, 2, n(p), 32)
    prev = pads(strings, form[2:18], 2, 3, 59, 74, 42)
    pads(strings, form[18:28], 18, 3, 59, 76, 48, prev)
    prev = pads(low, form[2:18], 2, 2, 45, 58, 42)
    pads(low, form[18:28], 18, 2, 45, 58, 46, prev)
    for p in (strings, low):
        p.swell(8, 30, 40, 78); p.swell(40, 28, 74, 100); p.swell(68, 4, 100, 88); p.swell(72, 24, 88, 96); p.swell(96, 20, 92, 34)
    strings.add(end, 6, n("G4"), 34); strings.add(end, 6, n("B4"), 34); low.add(end, 6, n("E3"), 36); low.add(end, 6, n("B3"), 34)
    return Piece("night", "夜航", 68, len(form) * 4 + 4, [ep, vibes, clar, strings, low, bass, piano], ritard=(104, 0.8))


# ---------------------------------------------------------------------------
# 4. 短曲
# ---------------------------------------------------------------------------

def complete() -> Piece:
    strings = Part("弦樂", 48, -7.0, pan=-0.2, send=0.4, hp=150)
    horn = Part("法國號", 60, -7.0, pan=0.3, send=0.45, hp=90)
    trumpet = Part("小號", 56, -13.0, pan=0.1, send=0.45, hp=200, lp=7000)
    piano = Part("鋼琴", 0, -5.0, pan=0.0, send=0.35, hp=60)
    glock = Part("鐘琴", 9, -16.0, pan=0.35, send=0.55, hp=500)
    timp = Part("定音鼓", 47, -11.0, send=0.45, hp=35)
    horn.melody(0, "A3:.5 D4:.5 E4:.5 F#4:1.5 A4:3.4", 74)
    trumpet.melody(0, "A4:.5 D5:.5 E5:.5 F#5:1.5 A5:3.4", 66)
    for beat, dur, c in [(0, 1.5, "G"), (1.5, 1.5, "A"), (3, 4, "Dadd9")]:
        for p in voice_lead(c, 4, 57, 78, None):
            strings.add(beat, dur + 0.1, p, 66)
        root = pcs(c)[0]
        piano.add(beat, dur, 36 + root if root < 9 else 24 + root, 64)
        for k, p in enumerate(voice_lead(c, 4, 60, 81, None)):
            piano.add(beat + k * 0.06, dur, p, 58)
    for k, p in enumerate(["D6", "F#6", "A6", "D7"]):
        glock.add(3 + k * 0.25, 2, n(p), 60 - k * 3)
    timp.add(1.5, 1, n("A2"), 60); timp.add(3, 3, n("D2"), 78)
    return Piece("complete", "任務完成", 104, 7.5, [strings, horn, trumpet, piano, glock, timp], tail=2.6, lufs=-17.0, fade_out=1.4)


def landing() -> Piece:
    harp = Part("豎琴", 46, -5.0, pan=-0.2, send=0.45, hp=90)
    piano = Part("鋼琴", 0, -5.0, pan=0.1, send=0.4, hp=70)
    strings = Part("弦樂", 49, -9.0, pan=0.0, send=0.5, hp=120, lp=7000)
    vibes = Part("顫音琴", 11, -11.0, pan=0.3, send=0.5, hp=200)
    for k, p in enumerate(["C3", "G3", "B3", "E4", "G4", "B4"]):
        harp.add(k * 0.125, 2, n(p), 54 + k)
    for k, p in enumerate(["G2", "D3", "B3", "D4", "F#4", "A4", "D5", "G5"]):
        harp.add(1.5 + k * 0.125, 3, n(p), 58 - k)
    piano.melody(0, "E5:.75 D5:.75 G5:3", 58)
    piano.add(1.5, 4, n("G2"), 50)
    for p in voice_lead("Cmaj7", 3, 57, 74, None):
        strings.add(0, 1.6, p, 48)
    for p in voice_lead("Gadd9", 3, 57, 74, None):
        strings.add(1.5, 4, p, 50)
    vibes.add(2.5, 3, n("D6"), 48); vibes.add(3, 3, n("B6"), 40)
    return Piece("landing", "順利落地", 76, 5.5, [harp, piano, strings, vibes], tail=2.4, lufs=-19.0, fade_out=1.4)


# ---------------------------------------------------------------------------
# 演奏與混音
# ---------------------------------------------------------------------------

def tempo_events(piece: Piece) -> list[tuple[float, float]]:
    events = [(0.0, piece.bpm)]
    if piece.ritard:
        start, ratio = piece.ritard
        span = piece.beats - 4 - start
        for i in range(1, 17):
            events.append((start + span * i / 16, piece.bpm * (1 + (ratio - 1) * i / 16)))
    return events


def beat_to_sec(piece: Piece, beat: float) -> float:
    t, events = 0.0, tempo_events(piece)
    for i, (b, bpm) in enumerate(events):
        nxt = events[i + 1][0] if i + 1 < len(events) else 1e9
        if beat <= nxt:
            return t + (beat - b) * 60 / bpm
        t += (nxt - b) * 60 / bpm
    return t


def write_midi(piece: Piece, part: Part, path: Path, rng: np.random.Generator) -> None:
    mid = mido.MidiFile(ticks_per_beat=TPB)
    track = mido.MidiTrack()
    mid.tracks.append(track)
    msgs: list[tuple[int, int, mido.Message | mido.MetaMessage]] = []
    for beat, bpm in tempo_events(piece):
        msgs.append((int(beat * TPB), 0, mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm))))
    msgs.append((0, 1, mido.Message("program_change", program=part.program)))
    msgs.append((0, 1, mido.Message("control_change", control=11, value=100)))
    for beat, control, value in part.cc:
        msgs.append((max(0, int(beat * TPB)), 2, mido.Message("control_change", control=control, value=value)))
    jitter = part.humanize * piece.bpm / 60
    for beat, dur, pitch, vel in part.notes:
        t = max(0.0, beat + float(np.clip(rng.normal(0, jitter / 2), -jitter, jitter)))
        v = int(np.clip(vel + rng.normal(0, 2.2), 1, 127))
        msgs.append((int(t * TPB), 4, mido.Message("note_on", note=pitch, velocity=v)))
        msgs.append((int((t + dur) * TPB), 3, mido.Message("note_off", note=pitch)))
    msgs.append((int(piece.beats * TPB), 5, mido.MetaMessage("end_of_track")))
    last = 0
    for tick, _, m in sorted(msgs, key=lambda x: (x[0], x[1])):
        track.append(m.copy(time=tick - last))
        last = tick
    mid.save(path)


def reverb_ir(rng: np.random.Generator, seconds=2.9, predelay=0.022) -> np.ndarray:
    """大廳感殘響：雙聲道雜訊依頻段以不同速度衰減，高頻較快消失"""
    length = int(SR * seconds)
    t = np.arange(length) / SR
    ir = np.zeros((length, 2))
    for lo, hi, rt in [(90, 400, 2.6), (400, 1600, 2.3), (1600, 5000, 1.6), (5000, 11_000, 0.9)]:
        sos = butter(2, [lo, hi], "bandpass", fs=SR, output="sos")
        ir += sosfilt(sos, rng.standard_normal((length, 2)), axis=0) * (10 ** (-3 * t / rt))[:, None]
    ir *= np.minimum(1, t / 0.012)[:, None]
    ir = np.vstack([np.zeros((int(SR * predelay), 2)), ir])
    return ir / np.sqrt((ir ** 2).sum(axis=0))


def render(piece: Piece, font_dir: Path, fluidsynth: str, tmp: Path) -> np.ndarray:
    sounds = json.loads((font_dir / "sounds.json").read_text())
    rng = np.random.default_rng(320)
    length = int(SR * (beat_to_sec(piece, piece.beats) + piece.tail))
    dry, wet = np.zeros((length, 2)), np.zeros((length, 2))
    for i, part in enumerate(piece.parts):
        font = font_dir / sounds["files"][sounds["programs"][part.program]]["path"]
        midi, wav = tmp / f"{piece.id}-{i}.mid", tmp / f"{piece.id}-{i}.wav"
        write_midi(piece, part, midi, rng)
        subprocess.run([fluidsynth, "-ni", "-q", "-R", "0", "-C", "0", "-g", "0.6", "-r", str(SR), "-T", "wav", "-O", "float",
                        "-F", str(wav), str(font), str(midi)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        audio = wavfile.read(wav)[1].astype(np.float64)
        audio = np.vstack([audio, np.zeros((max(0, length - len(audio)), 2))])[:length]
        audio = sosfilt(butter(2, [part.hp, min(part.lp, SR / 2 - 100)], "bandpass", fs=SR, output="sos"), audio, axis=0)
        # 各樂器先校到相同響度再套混音音量，避免音色庫本身音量差異影響平衡
        active = audio[np.abs(audio).max(axis=1) > 1e-4]
        rms = np.sqrt((active ** 2).mean()) if len(active) else 1.0
        audio *= 0.1 / rms * 10 ** (part.gain / 20)
        angle = (part.pan + 1) * np.pi / 4
        audio = audio * [np.cos(angle) * np.sqrt(2), np.sin(angle) * np.sqrt(2)]
        dry += audio
        wet += audio * part.send
    ir = reverb_ir(rng)
    wet = np.stack([fftconvolve(wet[:, c], ir[:, c])[:length] for c in (0, 1)], axis=1)
    mix = dry + wet
    # 為塔台人聲讓出 1.2～4 kHz：寬頻帶約降 2.5 dB
    band = sosfiltfilt(butter(1, [1200, 4000], "bandpass", fs=SR, output="sos"), mix, axis=0)
    mix = mix - band * 0.25
    fade_in = np.minimum(1, np.arange(length) / (0.01 * SR))
    fade_len = piece.fade_out or 2.5
    fade = np.clip((length - np.arange(length)) / (fade_len * SR), 0, 1)
    return mix * fade_in[:, None] * (np.sin(fade * np.pi / 2) ** 2)[:, None]


def trim_tail(audio: np.ndarray, floor_db=-62.0) -> np.ndarray:
    """切掉結尾聽不見的部分，最後 1.5 秒平滑淡出"""
    block = SR // 20
    level = np.sqrt((audio[: len(audio) // block * block].reshape(-1, block, 2) ** 2).mean(axis=(1, 2)))
    loud = np.flatnonzero(level > level.max() * 10 ** (floor_db / 20))
    out = audio[: min(len(audio), (loud[-1] + 1) * block)].copy()
    k = min(len(out), int(1.5 * SR))
    out[-k:] *= (np.cos(np.arange(k) / k * np.pi / 2) ** 2)[:, None]
    return out


def loudness(audio: np.ndarray, tmp: Path) -> tuple[float, float, float]:
    path = tmp / "measure.wav"
    wavfile.write(path, SR, audio.astype(np.float32))
    log = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af", "ebur128=peak=true", "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    summary = log[log.rindex("Summary:"):]
    pick = lambda key: float(summary.split(key)[1].split()[0])
    return pick("I:"), pick("LRA:"), pick("Peak:")


def soft_limit(audio: np.ndarray, ceiling: float) -> np.ndarray:
    """前瞻 5 毫秒的峰值限制，避免削波失真"""
    peak = np.abs(audio).max(axis=1)
    need = np.minimum(1.0, ceiling / np.maximum(peak, 1e-9))
    w = int(SR * 0.005)
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    gain = uniform_filter1d(minimum_filter1d(need, 2 * w + 1), 2 * w + 1)
    return audio * gain[:, None]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--soundfonts", type=Path, required=True)
    ap.add_argument("--fluidsynth", default="fluidsynth")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--bitrate", default="128k")
    ap.add_argument("--wav", type=Path, help="另存未壓縮檔（檢查用）")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for build in (departure, cruise, night, complete, landing):
        piece = build()
        if args.only and piece.id not in args.only:
            continue
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            audio = trim_tail(render(piece, args.soundfonts, args.fluidsynth, tmp))
            level, _, _ = loudness(audio, tmp)
            audio = soft_limit(audio * 10 ** ((piece.lufs - level) / 20), 10 ** (-1.5 / 20))
            level, lra, peak = loudness(audio, tmp)
            wavfile.write(tmp / "final.wav", SR, audio.astype(np.float32))
            if args.wav:
                args.wav.mkdir(parents=True, exist_ok=True)
                wavfile.write(args.wav / f"{piece.id}.wav", SR, audio.astype(np.float32))
            target = args.out / f"{piece.id}.mp3"
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(tmp / "final.wav"), "-c:a", "libmp3lame", "-b:a", args.bitrate,
                            "-metadata", f"title={piece.title}", "-metadata", "artist=airplane_gamil", str(target)], check=True)
            print(f"{piece.title}：{len(audio) / SR:.1f} 秒、{level:.1f} LUFS、LRA {lra:.1f}、峰值 {peak:.1f} dBFS、{target.stat().st_size / 1024:.0f} KiB")


if __name__ == "__main__":
    main()
