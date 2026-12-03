"""Guion: esquema, validación y generador de respaldo sin IA.

El guion "bueno" lo escribe una IA (en la app, Claude vía la capacidad `sample`
incluida en el plan de Juan). Este módulo solo valida ese JSON y, si no hay
guion, arma uno de PLANTILLA a partir de la temática (marcado como tal).
"""
from __future__ import annotations

import json
import re
import unicodedata

MAX_SCENES = 10
MAX_SCENE_CHARS = 400


class ScriptError(ValueError):
    pass


def slugify(text: str, maxlen: int = 48) -> str:
    t = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    t = re.sub(r"[^a-zA-Z0-9]+", "-", t).strip("-").lower()
    return (t[:maxlen].strip("-")) or "video"


def validate(data: dict) -> dict:
    """Normaliza y valida un guion. Lanza ScriptError con mensaje claro."""
    if not isinstance(data, dict):
        raise ScriptError("El guion debe ser un objeto JSON")
    topic = str(data.get("topic", "")).strip()
    title = str(data.get("title", "")).strip() or topic
    scenes = data.get("scenes")
    if not title:
        raise ScriptError("Falta 'title' o 'topic'")
    if not isinstance(scenes, list) or not scenes:
        raise ScriptError("Falta 'scenes' (lista no vacía)")
    if len(scenes) > MAX_SCENES:
        raise ScriptError(f"Máximo {MAX_SCENES} escenas")
    clean = []
    for i, s in enumerate(scenes):
        if isinstance(s, str):
            s = {"text": s}
        text = re.sub(r"\s+", " ", str(s.get("text", ""))).strip()
        if not text:
            raise ScriptError(f"La escena {i + 1} no tiene texto")
        if len(text) > MAX_SCENE_CHARS:
            raise ScriptError(f"La escena {i + 1} supera {MAX_SCENE_CHARS} caracteres")
        headline = re.sub(r"\s+", " ", str(s.get("headline", ""))).strip()[:60]
        mark = re.sub(r"\s+", " ", str(s.get("mark", ""))).strip()[:6]
        clean.append({"headline": headline, "text": text, "mark": mark})
    tags = data.get("hashtags") or []
    if isinstance(tags, str):
        tags = tags.split()
    tags = ["#" + re.sub(r"[^\wáéíóúñü]", "", t.lstrip("#"), flags=re.I) for t in tags]
    tags = [t for t in tags if len(t) > 1][:15]
    return {
        "topic": topic or title,
        "title": title[:100],
        "description": str(data.get("description", "")).strip()[:2000],
        "hashtags": tags,
        "voice": str(data.get("voice", "em_alex")),
        "speed": float(data.get("speed", 1.05)),
        "scenes": clean,
        "source": str(data.get("source", "manual")),
    }


def template_script(topic: str) -> dict:
    """Guion de plantilla (sin IA). Sirve para probar el pipeline, no para publicar."""
    topic = re.sub(r"\s+", " ", topic).strip()
    if not topic:
        raise ScriptError("La temática está vacía")
    data = {
        "topic": topic,
        "title": f"{topic.capitalize()}: lo que nadie te cuenta",
        "source": "plantilla",
        "scenes": [
            {"headline": topic[:40], "text": f"¿Querés entender {topic} en menos de un minuto? Quedate hasta el final."},
            {"headline": "Primero", "text": f"Lo primero que tenés que saber sobre {topic} es por qué importa en tu día a día."},
            {"headline": "Segundo", "text": "Lo segundo: empezá con algo chico y medible. Los resultados vienen de la constancia."},
            {"headline": "Tercero", "text": "Y lo tercero: aprendé de quien ya lo hizo, pero adaptalo a tu realidad."},
            {"headline": "Seguinos", "text": "Si te sirvió, guardalo y seguinos para la parte dos."},
        ],
        "description": f"Resumen rápido sobre {topic}. Guion de plantilla generado por VAMO Content Studio.",
        "hashtags": ["#" + slugify(topic).replace("-", ""), "#tips", "#aprendeentiktok", "#shorts"],
    }
    return validate(data)


def load(path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        return validate(json.load(f))


def extract_from_issue(body: str) -> dict | None:
    """Busca un bloque ```json ...``` en el cuerpo de un issue de GitHub."""
    m = re.search(r"```json\s*(\{.*?\})\s*```", body or "", re.S)
    if not m:
        return None
    try:
        return validate(json.loads(m.group(1)))
    except json.JSONDecodeError as e:
        raise ScriptError(f"JSON inválido en el issue: {e}") from e
