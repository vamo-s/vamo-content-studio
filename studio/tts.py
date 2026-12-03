"""Narración local con Kokoro-82M (ONNX, Apache-2.0). Sin API, sin costo.

Se sintetiza oración por oración: así cada subtítulo arranca exactamente
cuando arranca su oración en el audio (sincronía real, no estimada).
"""
from __future__ import annotations

import os
import re

import numpy as np
import soundfile as sf

SR = 24000
GAP_SENTENCE = 0.22   # segundos de silencio entre oraciones
GAP_SCENE = 0.45      # entre escenas
MODELS_DIR = os.environ.get("VAMO_MODELS", os.path.join(os.path.dirname(__file__), "..", "models"))

_kokoro = None


def _engine():
    global _kokoro
    if _kokoro is None:
        from kokoro_onnx import Kokoro
        onnx = os.path.join(MODELS_DIR, "kokoro-v1.0.onnx")
        voices = os.path.join(MODELS_DIR, "voices-v1.0.bin")
        if not (os.path.exists(onnx) and os.path.exists(voices)):
            raise FileNotFoundError(
                f"Faltan los modelos de voz en {MODELS_DIR}. Ejecutá scripts/fetch_models.sh")
        _kokoro = Kokoro(onnx, voices)
    return _kokoro


def split_sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?…])\s+", text.strip())
    out = []
    for p in parts:
        p = p.strip()
        if not p:
            continue
        # oraciones muy largas: cortar en comas para que el subtítulo no quede eterno
        if len(p) > 140 and "," in p:
            chunks = [c.strip() for c in re.split(r"(?<=,)\s+", p) if c.strip()]
            out.extend(chunks)
        else:
            out.append(p)
    return out


def synthesize(script: dict, wav_path: str) -> list[dict]:
    """Genera la narración completa. Devuelve segmentos con tiempos (s).

    Cada segmento: {scene, text, start, end}
    """
    k = _engine()
    voice = script.get("voice") or "em_alex"
    if voice not in k.get_voices():
        voice = "em_alex"
    speed = max(0.8, min(1.3, float(script.get("speed", 1.05))))
    pieces: list[np.ndarray] = []
    segments: list[dict] = []
    t = 0.0
    for si, scene in enumerate(script["scenes"]):
        for sent in split_sentences(scene["text"]):
            samples, sr = k.create(sent, voice=voice, speed=speed, lang="es")
            assert sr == SR
            samples = _trim(samples)
            dur = len(samples) / SR
            segments.append({"scene": si, "text": sent, "start": round(t, 3), "end": round(t + dur, 3)})
            pieces.append(samples)
            pieces.append(np.zeros(int(GAP_SENTENCE * SR), dtype=np.float32))
            t += dur + GAP_SENTENCE
        pieces.append(np.zeros(int((GAP_SCENE - GAP_SENTENCE) * SR), dtype=np.float32))
        t += GAP_SCENE - GAP_SENTENCE
    audio = np.concatenate(pieces).astype(np.float32)
    peak = float(np.max(np.abs(audio))) or 1.0
    audio = audio / peak * 0.89
    sf.write(wav_path, audio, SR, subtype="PCM_16")
    return segments


def _trim(x: np.ndarray, thr: float = 0.004) -> np.ndarray:
    idx = np.where(np.abs(x) > thr)[0]
    if len(idx) == 0:
        return x
    a = max(0, idx[0] - int(0.03 * SR))
    b = min(len(x), idx[-1] + int(0.06 * SR))
    return x[a:b]
