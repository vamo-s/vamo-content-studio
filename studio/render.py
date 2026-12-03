"""CLI: guion (JSON) o temática -> video vertical listo + metadatos.

Uso:
  python -m studio.render --script examples/demo.json --out out/
  python -m studio.render --topic "ahorro en Argentina" --out out/
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import platform
import sys
import time

import soundfile as sf

from . import compose, script as scriptmod, subtitles, tts, visuals


def run(script: dict, out_dir: str, music: bool = True, log=print) -> dict:
    t0 = time.time()
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
    slug = f"{stamp}-{scriptmod.slugify(script['title'])}"
    work = os.path.join(out_dir, slug)
    os.makedirs(work, exist_ok=True)

    log("1/5 narración (Kokoro TTS local)")
    wav = os.path.join(work, "narracion.wav")
    segments = tts.synthesize(script, wav)
    audio_len = sf.info(wav).duration
    total = round(audio_len + 0.5, 3)

    log("2/5 placas visuales")
    images = [visuals.scene_card(script, i, os.path.join(work, f"escena_{i + 1:02d}.jpg"))
              for i in range(len(script["scenes"]))]
    thumb = visuals.thumbnail(script, os.path.join(work, "portada.jpg"))

    log("3/5 subtítulos")
    cues = subtitles.build_cues(segments)
    srt = os.path.join(work, "subtitulos.srt")
    ass = os.path.join(work, "subtitulos.ass")
    subtitles.write_srt(cues, srt)
    subtitles.write_ass(cues, ass, accent_rgb=visuals.palette_for(script["title"])[2])

    log("4/5 composición FFmpeg 1080x1920")
    durations = compose.scene_durations(segments, len(images), total)
    mp4 = os.path.join(work, "video.mp4")
    compose.render(images, durations, wav, ass, mp4, music=music, log=log)

    log("5/5 verificación y metadatos")
    info = compose.probe(mp4)
    v = next(s for s in info["streams"] if s["codec_name"] == "h264")
    if (v["width"], v["height"]) != (1080, 1920):
        raise RuntimeError(f"Resolución inesperada: {v['width']}x{v['height']}")
    elapsed = round(time.time() - t0, 1)
    meta = {
        "slug": slug,
        "title": script["title"],
        "topic": script["topic"],
        "description": script["description"],
        "hashtags": script["hashtags"],
        "script_source": script["source"],
        "scenes": script["scenes"],
        "segments": segments,
        "video": {"file": "video.mp4", "width": 1080, "height": 1920,
                  "duration_s": round(float(info["format"]["duration"]), 2),
                  "size_bytes": int(info["format"]["size"])},
        "files": {"thumbnail": "portada.jpg", "srt": "subtitulos.srt"},
        "render": {"seconds": elapsed, "host": platform.node(), "engine": "kokoro-82m + ffmpeg",
                   "created_utc": stamp},
        "cost_usd": 0.0,
        "published": False,
    }
    with open(os.path.join(work, "metadata.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    with open(os.path.join(work, "guion.json"), "w", encoding="utf-8") as f:
        json.dump(script, f, ensure_ascii=False, indent=2)
    os.remove(ass) if os.environ.get("VAMO_KEEP_ASS") is None else None
    log(f"Listo en {elapsed}s -> {mp4}")
    return meta


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="VAMO Content Studio - render de video vertical")
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument("--script", help="ruta a guion JSON")
    g.add_argument("--topic", help="temática (usa guion de plantilla, sin IA)")
    g.add_argument("--issue-body", help="archivo con el cuerpo de un issue de GitHub")
    p.add_argument("--out", default="out")
    p.add_argument("--no-music", action="store_true")
    a = p.parse_args(argv)
    try:
        if a.script:
            s = scriptmod.load(a.script)
        elif a.topic:
            s = scriptmod.template_script(a.topic)
        else:
            body = open(a.issue_body, encoding="utf-8").read()
            s = scriptmod.extract_from_issue(body)
            if s is None:
                first = body.strip().splitlines()[0] if body.strip() else ""
                s = scriptmod.template_script(first)
    except scriptmod.ScriptError as e:
        print(f"Error de guion: {e}", file=sys.stderr)
        return 2
    meta = run(s, a.out, music=not a.no_music)
    print(json.dumps({"slug": meta["slug"], "video": meta["video"]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
