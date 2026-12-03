"""Pruebas: python -m pytest -q  (la de render real requiere los modelos)."""
import json
import os
import subprocess

import pytest

from studio import script, subtitles, tts

ROOT = os.path.dirname(os.path.dirname(__file__))
HAS_MODELS = os.path.exists(os.path.join(ROOT, "models", "kokoro-v1.0.onnx"))


def test_validate_demo():
    s = script.load(os.path.join(ROOT, "examples", "demo.json"))
    assert s["title"] and len(s["scenes"]) == 5
    assert all(t.startswith("#") for t in s["hashtags"])


def test_validate_rejects_empty():
    with pytest.raises(script.ScriptError):
        script.validate({"title": "x", "scenes": []})
    with pytest.raises(script.ScriptError):
        script.validate({"title": "x", "scenes": [{"text": ""}]})


def test_template_is_marked():
    s = script.template_script("finanzas personales")
    assert s["source"] == "plantilla" and len(s["scenes"]) >= 3


def test_issue_extraction():
    body = 'Pedido\n```json\n{"title":"Hola","scenes":[{"text":"Una escena."}]}\n```'
    assert script.extract_from_issue(body)["title"] == "Hola"
    assert script.extract_from_issue("sin json") is None


def test_sentences_and_cues_cover_segment():
    assert tts.split_sentences("Hola. ¿Qué tal? Bien!") == ["Hola.", "¿Qué tal?", "Bien!"]
    seg = {"scene": 0, "text": "Uno dos tres cuatro cinco seis siete", "start": 1.0, "end": 4.0}
    cues = subtitles.build_cues([seg])
    assert cues[0]["start"] == pytest.approx(1.0)
    assert cues[-1]["end"] == pytest.approx(4.0)
    assert sum(len(c["words"]) for c in cues) == 7


@pytest.mark.skipif(not HAS_MODELS, reason="sin modelos de voz")
def test_real_render(tmp_path):
    from studio import render
    s = script.validate({"title": "Prueba corta", "scenes": [
        {"headline": "Paso 1", "text": "Esto es una prueba real del pipeline."},
        {"headline": "Fin", "text": "Gracias por mirar."}]})
    meta = render.run(s, str(tmp_path), log=lambda *_: None)
    mp4 = tmp_path / meta["slug"] / "video.mp4"
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height",
                          "-of", "json", str(mp4)], capture_output=True, text=True).stdout
    streams = json.loads(out)["streams"]
    assert {"h264", "aac"} <= {x["codec_name"] for x in streams}
    v = next(x for x in streams if x["codec_name"] == "h264")
    assert (v["width"], v["height"]) == (1080, 1920)
    assert meta["video"]["duration_s"] > 3
