# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy>=2,<3", "onnxruntime>=1.23,<2", "regex"]
# ///
"""以 BreezyVoice（MediaTek Research，Apache-2.0）的 ONNX 版離線產生遊戲語音。

模型：https://huggingface.co/gnehs/BreezyVoice-ONNX （Apache-2.0）
推論流程移植自該模型庫的 example/breezyvoice.js（Apache-2.0），改寫為 Python 與 CPU 執行。
內建聲音 female_zh、male_zh 依模型說明為合成聲音，不是真人錄音。

只在開發電腦上執行，不會進入遊戲。用法：

    uv run tools/voice/breezy_tts.py --models <模型暫存資料夾> --jobs jobs.json --out <輸出資料夾>

jobs.json 為陣列：[{"id": "rwy_36", "text": "跑道三六", "voice": "male_zh", "takes": 3}]
每個候選輸出一個 22,050 Hz 單聲道 WAV，並在 metrics.json 記錄長度、語速與模型信心。
"""

import argparse
import base64
import hashlib
import json
import math
import sys
import time
import urllib.request
import wave
from pathlib import Path

import numpy as np
import onnxruntime as ort
import regex

# 固定模型庫版本，避免日後內容變動（此為社群轉換版，非聯發科官方發布）
REVISION = "ad76c6f99b9fe151545c37305082aa8aa1e40dea"
REPO = f"https://huggingface.co/gnehs/BreezyVoice-ONNX/resolve/{REVISION}/"
FILES = [
    "text_encoder.onnx", "llm_step.onnx", "flow_encoder.onnx", "flow_estimator.onnx", "hift.onnx",
    "speech_embedding.f16", "sos_task.f32",
    "tokenizer/multilingual.tiktoken", "tokenizer/special_tokens.json",
    "voices/female_zh.json", "voices/female_zh.feat.f16", "voices/male_zh.json", "voices/male_zh.feat.f16",
]
SAMPLE_RATE = 22050
D, LAYERS, EOS, TOP_K, MEL, CFG = 1024, 14, 4096, 25, 80, 0.7


def download(models: Path) -> dict[str, str]:
    """下載缺少的模型檔，回傳各檔 SHA-256（留作來源紀錄）。"""
    hashes = {}
    for name in FILES:
        path = models / name
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            part = path.with_name(path.name + ".part")
            print(f"下載 {name}", flush=True)
            with urllib.request.urlopen(REPO + name) as r, open(part, "wb") as f:
                expected = int(r.headers.get("Content-Length") or 0)
                while chunk := r.read(1 << 20):
                    f.write(chunk)
            if expected and part.stat().st_size != expected:
                part.unlink()
                raise SystemExit(f"{name} 下載不完整，請重新執行")
            part.rename(path)
        with open(path, "rb") as f:
            hashes[name] = hashlib.file_digest(f, "sha256").hexdigest() if hasattr(hashlib, "file_digest") \
                else hashlib.sha256(f.read()).hexdigest()
    return hashes


class Tokenizer:
    """與 Whisper multilingual 相同的 tiktoken BPE。"""

    PAT = regex.compile(r"'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+")

    def __init__(self, ranks_text: str, specials: list[str]):
        self.ranks: dict[bytes, int] = {}
        for line in ranks_text.splitlines():
            if line.strip():
                b64, rank = line.split(" ")
                raw = b64.rstrip("=")  # 其中一筆只有「=」，代表空字串
                self.ranks[base64.b64decode(raw + "=" * (-len(raw) % 4))] = int(rank)
        self.specials = {s: 50257 + i for i, s in enumerate(specials)}
        self.special_pat = regex.compile("|".join(regex.escape(s) for s in specials))

    def encode(self, text: str) -> list[int]:
        out: list[int] = []
        last = 0
        for m in self.special_pat.finditer(text):
            self._ordinary(text[last:m.start()], out)
            out.append(self.specials[m.group()])
            last = m.end()
        self._ordinary(text[last:], out)
        return out

    def _ordinary(self, text: str, out: list[int]) -> None:
        for m in self.PAT.finditer(text):
            piece = m.group().encode("utf-8")
            if piece in self.ranks:
                out.append(self.ranks[piece])
                continue
            parts = [bytes([b]) for b in piece]
            while True:
                best, at = math.inf, -1
                for i in range(len(parts) - 1):
                    r = self.ranks.get(parts[i] + parts[i + 1])
                    if r is not None and r < best:
                        best, at = r, i
                if at < 0:
                    break
                parts[at:at + 2] = [parts[at] + parts[at + 1]]
            out.extend(self.ranks[p] for p in parts)


class BreezyVoice:
    def __init__(self, models: Path):
        opts = ort.SessionOptions()
        opts.log_severity_level = 3

        def session(name: str) -> ort.InferenceSession:
            return ort.InferenceSession(str(models / name), opts, providers=["CPUExecutionProvider"])

        self.models = models
        self.tokenizer = Tokenizer(
            (models / "tokenizer/multilingual.tiktoken").read_text(),
            json.loads((models / "tokenizer/special_tokens.json").read_text()),
        )
        self.speech_emb = np.fromfile(models / "speech_embedding.f16", np.float16).reshape(4096, D)
        self.sos_task = np.fromfile(models / "sos_task.f32", np.float32).reshape(2, D)
        self.text_encoder = session("text_encoder.onnx")
        self.llm = session("llm_step.onnx")
        self.flow_encoder = session("flow_encoder.onnx")
        self.estimator = session("flow_estimator.onnx")
        self.hift = session("hift.onnx")
        self.present = [o.name for o in self.llm.get_outputs() if o.name != "logp"]
        self.voices: dict[str, dict] = {}

    def voice(self, name: str) -> dict:
        if name not in self.voices:
            v = json.loads((self.models / f"voices/{name}.json").read_text())
            v["feat"] = np.fromfile(self.models / f"voices/{name}.feat.f16", np.float16).astype(np.float32).reshape(MEL, -1)
            # 自我檢查：聲音檔內附的分詞結果必須與本程式一致，否則發音會錯
            if v.get("transcript") and self.tokenizer.encode(v["transcript"]) != v["prompt_text"]:
                print(f"警告：{name} 的分詞結果與模型附檔不同", file=sys.stderr)
            self.voices[name] = v
        return self.voices[name]

    def speech_tokens(self, sentence: str, v: dict, rng: np.random.Generator) -> tuple[list[int], float]:
        target = self.tokenizer.encode(sentence)
        text = np.array([[*v["prompt_text"], *target]], np.int64)
        text_emb = self.text_encoder.run(["text_emb"], {"text": text})[0].reshape(-1, D)
        prompt = v["prompt_speech_token"]
        xs = np.concatenate([
            self.sos_task[:1], np.asarray(v["llm_spk"], np.float32).reshape(1, D), text_emb, self.sos_task[1:],
            self.speech_emb[prompt].astype(np.float32),
        ]).astype(np.float16)[None]
        past = {f"past_{k}_{i}": np.zeros((1, 16, 0, 64), np.float16) for i in range(LAYERS) for k in ("key", "value")}
        out: list[int] = []
        logs: list[float] = []
        min_len, max_len = len(target) * 3, len(target) * 30
        for i in range(max_len):
            logp, *present = self.llm.run(["logp", *self.present], {"xs": xs, **past})
            past = {n.replace("present", "past"): p for n, p in zip(self.present, present)}
            logp = logp.reshape(-1).astype(np.float64)
            if i < min_len:
                logp[EOS] = -np.inf
            top = np.argpartition(-logp, TOP_K)[:TOP_K]
            p = np.exp(logp[top] - logp[top].max())
            p /= p.sum()
            tok = int(rng.choice(top, p=p))
            logs.append(float(logp[tok]))
            if tok == EOS:
                break
            out.append(tok)
            xs = self.speech_emb[tok][None, None]
        return out, float(np.mean(logs)) if logs else -99.0

    def flow(self, tokens: list[int], v: dict, steps: int, rng: np.random.Generator) -> np.ndarray:
        prompt_frames = v["prompt_frames"]
        frames = int(len(tokens) / 50 * SAMPLE_RATE / 256)
        t_len = prompt_frames + frames
        mu, spks = self.flow_encoder.run(["mu", "spks"], {
            "token": np.array([[*v["prompt_speech_token"], *tokens]], np.int64),
            "embedding": np.asarray(v["embedding"], np.float32).reshape(1, 192),
            "frame_ref": np.zeros(t_len, np.float32),
        })
        mu2 = np.concatenate([mu, np.zeros_like(mu)]).astype(np.float32)
        spks2 = np.concatenate([spks, np.zeros_like(spks)]).astype(np.float32)
        cond = np.zeros((2, MEL, t_len), np.float32)
        cond[0, :, :prompt_frames] = v["feat"][:, :prompt_frames]
        mask = np.ones((2, 1, t_len), np.float32)
        x = rng.standard_normal((1, MEL, t_len)).astype(np.float32)
        ts = 1 - np.cos(np.arange(steps + 1) / steps * 0.5 * np.pi)
        for s in range(steps):
            d = self.estimator.run(["dphi"], {
                "x": np.concatenate([x, x]), "mask": mask, "mu": mu2,
                "t": np.full(2, ts[s], np.float32), "spks": spks2, "cond": cond,
            })[0]
            x = x + np.float32(ts[s + 1] - ts[s]) * ((1 + CFG) * d[:1] - CFG * d[1:]).astype(np.float32)
        return x[:, :, prompt_frames:]

    def synthesize(self, text: str, voice: str, seed: int, steps: int) -> tuple[np.ndarray, dict]:
        rng = np.random.default_rng(seed)
        v = self.voice(voice)
        tokens, logp = self.speech_tokens(text, v, rng)
        mel = self.flow(tokens, v, steps, rng)
        frames = mel.shape[2]
        wav = self.hift.run(["wav"], {
            "mel": mel.astype(np.float32),
            "phase": rng.uniform(-np.pi, np.pi, (1, 9, 1)).astype(np.float32),
            "noise": rng.standard_normal((1, 1, 256 * frames)).astype(np.float32),
        })[0].reshape(-1).astype(np.float32)
        return wav, {"tokens": len(tokens), "logp": round(logp, 3)}


def voiced_range(wav: np.ndarray) -> tuple[float, float]:
    """以 10 毫秒音框找出有聲範圍（秒），用來計算實際語速。"""
    n = SAMPLE_RATE // 100
    rms = np.sqrt(np.mean(wav[: len(wav) // n * n].reshape(-1, n) ** 2, axis=1) + 1e-12)
    on = np.flatnonzero(rms > max(rms.max() * 0.04, 1e-4))
    return (float(on[0]) / 100, float(on[-1] + 1) / 100) if len(on) else (0.0, 0.0)


def write_wav(path: Path, wav: np.ndarray) -> None:
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SAMPLE_RATE)
        f.writeframes((np.clip(wav, -1, 1) * 32767).astype("<i2").tobytes())


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", type=Path, required=True)
    ap.add_argument("--jobs", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--steps", type=int, default=10)
    ap.add_argument("--shard", default="0/1", help="分工執行：第幾份／共幾份，例如 0/3")
    args = ap.parse_args()

    hashes = download(args.models)
    args.out.mkdir(parents=True, exist_ok=True)
    shard, shards = (int(x) for x in args.shard.split("/"))
    if shard == 0:
        (args.out / "model-sha256.json").write_text(json.dumps(hashes, indent=1))
    jobs = json.loads(args.jobs.read_text(encoding="utf-8"))[shard::shards]
    tts = BreezyVoice(args.models)
    metrics_path = args.out / f"metrics-{shard}.json"
    metrics = json.loads(metrics_path.read_text(encoding="utf-8")) if metrics_path.exists() else {}
    for k, job in enumerate(jobs):
        for take in range(job.get("takes", 1)):
            name = f"{job['id']}__{job['voice'].split('_')[0]}__{take}"
            path = args.out / f"{name}.wav"
            if path.exists() and name in metrics:
                continue  # 中斷後可直接重新執行
            seed = int.from_bytes(hashlib.sha256(name.encode()).digest()[:4], "little")
            t0 = time.time()
            wav, info = tts.synthesize(job["text"], job["voice"], seed, args.steps)
            write_wav(path, wav)
            start, end = voiced_range(wav)
            chars = len(regex.findall(r"\p{Han}", regex.sub(r"\[:[^\]]*\]", "", job["text"])))
            metrics[name] = {
                "text": job["text"], **info, "sec": round(len(wav) / SAMPLE_RATE, 2), "start": start, "end": end,
                "secPerChar": round((end - start) / max(1, chars), 3), "peak": round(float(np.abs(wav).max()), 3),
                "elapsed": round(time.time() - t0, 1),
            }
        metrics_path.write_text(json.dumps(metrics, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"[{k + 1}/{len(jobs)}] {job['id']} 完成", flush=True)


if __name__ == "__main__":
    main()
