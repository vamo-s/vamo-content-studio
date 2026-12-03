"""Composición con FFmpeg: placas animadas + narración + música + subtítulos.

Salida: MP4 H.264/AAC 1080x1920 30 fps, compatible con iPhone, Reels,
TikTok y YouTube Shorts.
"""
from __future__ import annotations

import os
import subprocess

FPS = 30
FONTS = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "assets", "fonts"))

# Pad musical original generado matemáticamente (sin derechos de terceros):
# acordes de quinta La-Fa-Do-Sol, uno cada 4 s, con envolvente suave.
MUSIC_EXPR = (
    "(sin(2*PI*R*t)+0.55*sin(2*PI*R*1.5*t)+0.35*sin(2*PI*R*2*t)+0.25*sin(2*PI*R*0.5*t))"
    "*(0.5-0.5*cos(2*PI*mod(t,4)/4))*0.16"
).replace("R", "(110*eq(mod(floor(t/4),4),0)+87.31*eq(mod(floor(t/4),4),1)"
               "+130.81*eq(mod(floor(t/4),4),2)+98*eq(mod(floor(t/4),4),3))")


def scene_durations(segments: list[dict], n_scenes: int, total: float) -> list[float]:
    starts = []
    for i in range(n_scenes):
        s = [seg["start"] for seg in segments if seg["scene"] == i]
        starts.append(min(s) if s else (starts[-1] if starts else 0.0))
    starts[0] = 0.0
    bounds = starts + [total]
    return [max(0.5, bounds[i + 1] - bounds[i]) for i in range(n_scenes)]


def render(images: list[str], durations: list[float], narration: str, ass: str,
           out_path: str, music: bool = True, log=print) -> None:
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    for img in images:
        cmd += ["-i", img]
    cmd += ["-i", narration]
    total = sum(durations)
    if music:
        cmd += ["-f", "lavfi", "-t", f"{total:.3f}", "-i",
                f"aevalsrc='{MUSIC_EXPR}':s=48000:c=stereo"]

    parts = []
    for i, d in enumerate(durations):
        frames = max(2, round(d * FPS))
        direction = "+" if i % 2 == 0 else "-"
        z = (f"min(1+0.10*on/{frames},1.10)" if direction == "+"
             else f"max(1.10-0.10*on/{frames},1.0)")
        parts.append(
            f"[{i}:v]scale=2160:3840,zoompan=z='{z}':d={frames}:"
            f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=1080x1920:fps={FPS},"
            f"trim=end_frame={frames},setpts=PTS-STARTPTS,format=yuv420p[v{i}]")
    n = len(images)
    concat_in = "".join(f"[v{i}]" for i in range(n))
    ass_path = ass.replace("\\", "/").replace(":", "\\:")
    parts.append(f"{concat_in}concat=n={n}:v=1:a=0[vc]")
    parts.append(f"[vc]ass='{ass_path}':fontsdir='{FONTS}',fade=t=out:st={total - 0.4:.3f}:d=0.4[vout]")
    a_idx = n
    if music:
        parts.append(f"[{a_idx}:a]aresample=48000,apad,pan=stereo|c0=c0|c1=c0,asplit=2[nar][key]")
        parts.append(f"[{a_idx + 1}:a]lowpass=f=1800,volume=0.5[mus]")
        parts.append("[mus][key]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=400[duck]")
        parts.append(f"[nar][duck]amix=inputs=2:normalize=0:duration=first,"
                     f"afade=t=out:st={total - 0.5:.3f}:d=0.5,alimiter=limit=0.95[aout]")
    else:
        parts.append(f"[{a_idx}:a]aresample=48000,apad,pan=stereo|c0=c0|c1=c0[aout]")

    cmd += ["-filter_complex", ";".join(parts), "-map", "[vout]", "-map", "[aout]",
            "-t", f"{total:.3f}",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-profile:v", "high",
            "-level", "4.1", "-pix_fmt", "yuv420p", "-r", str(FPS),
            "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out_path]
    log(f"ffmpeg: {n} escenas, {total:.1f}s")
    subprocess.run(cmd, check=True)


def probe(path: str) -> dict:
    import json
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries",
                          "stream=codec_name,width,height,r_frame_rate:format=duration,size",
                          "-of", "json", path], capture_output=True, text=True, check=True).stdout
    return json.loads(out)
