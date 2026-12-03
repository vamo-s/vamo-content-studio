"""Subtítulos: SRT (para subir a plataformas) y ASS quemado con palabra resaltada.

Cada oración tiene inicio/fin reales (sale de la síntesis por oración). Dentro
de la oración, el tiempo de cada palabra se reparte según su largo: es una
aproximación, y se documenta como tal.
"""
from __future__ import annotations

import re


def _ts_srt(t: float) -> str:
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def _ts_ass(t: float) -> str:
    cs = int(round(t * 100))
    h, cs = divmod(cs, 360000)
    m, cs = divmod(cs, 6000)
    s, cs = divmod(cs, 100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def chunk_words(text: str, max_words: int = 4, max_chars: int = 24) -> list[list[str]]:
    words = text.split()
    chunks, cur = [], []
    for w in words:
        if cur and (len(cur) >= max_words or len(" ".join(cur + [w])) > max_chars):
            chunks.append(cur)
            cur = []
        cur.append(w)
        if re.search(r"[,;:]$", w) and len(cur) >= 2:
            chunks.append(cur)
            cur = []
    if cur:
        chunks.append(cur)
    return chunks


def word_timings(segment: dict) -> list[tuple[str, float, float]]:
    words = segment["text"].split()
    weights = [len(re.sub(r"\W", "", w)) + 2 for w in words]
    total = sum(weights) or 1
    dur = segment["end"] - segment["start"]
    out, t = [], segment["start"]
    for w, wt in zip(words, weights):
        d = dur * wt / total
        out.append((w, t, t + d))
        t += d
    return out


def build_cues(segments: list[dict]) -> list[dict]:
    """Agrupa palabras en bloques cortos (estilo Reels/TikTok)."""
    cues = []
    for seg in segments:
        timed = word_timings(seg)
        i = 0
        for ch in chunk_words(seg["text"]):
            ws = timed[i:i + len(ch)]
            i += len(ch)
            cues.append({"start": ws[0][1], "end": ws[-1][2], "words": ws})
    return cues


def write_srt(cues: list[dict], path: str) -> None:
    with open(path, "w", encoding="utf-8") as f:
        for n, c in enumerate(cues, 1):
            text = " ".join(w for w, _, _ in c["words"])
            f.write(f"{n}\n{_ts_srt(c['start'])} --> {_ts_srt(c['end'])}\n{text}\n\n")


def _esc(s: str) -> str:
    return s.replace("\\", "").replace("{", "(").replace("}", ")")


def write_ass(cues: list[dict], path: str, accent_rgb=(255, 196, 61), y: int = 1370) -> None:
    r, g, b = accent_rgb
    accent = f"&H{b:02X}{g:02X}{r:02X}&"
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Poppins,98,&H00FFFFFF,&H00FFFFFF,&H00101010,&H96000000,-1,0,0,0,100,100,0,0,1,7,3,5,70,70,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = [header]
    for c in cues:
        words = c["words"]
        for k, (_, ws, we) in enumerate(words):
            start = ws if k else c["start"]
            end = words[k + 1][1] if k + 1 < len(words) else c["end"]
            parts = []
            for j, (w, _, _) in enumerate(words):
                w = _esc(w.upper())
                parts.append(f"{{\\c{accent}}}{w}{{\\c&H00FFFFFF&}}" if j == k else w)
            pop = "{\\fscx108\\fscy108\\t(0,90,\\fscx100\\fscy100)}" if k == 0 else ""
            lines.append(
                f"Dialogue: 0,{_ts_ass(start)},{_ts_ass(end)},Cap,,0,0,0,,{{\\pos(540,{y})}}{pop}{' '.join(parts)}\n")
    with open(path, "w", encoding="utf-8") as f:
        f.writelines(lines)
