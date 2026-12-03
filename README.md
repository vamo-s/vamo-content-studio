# VAMO Content Studio

Producción automatizada de videos verticales (Reels, TikTok, Shorts) con costo adicional USD 0. Inspirado en el concepto de Brism, construido con código abierto.

**Estado (03/12/2026): MVP funcional.** Primer video real exportado: `examples/demo.json` → 1080×1920, 43,8 s, H.264/AAC, render en 54 s.

## Cómo se usa desde el iPhone

1. Abrí la app (artifact de Claude, privado): https://claude.ai/artifact/BH1FDNtBx386cCAXLeUbM5
2. Escribí una temática → **Buscar ángulos** (ideas con Claude) o **Guion directo**.
3. Editá el guion: cada escena es una placa con un titular y su texto narrado.
4. **Renderizar en GitHub** → se abre un issue ya completo → **Create**. GitHub Actions arma el MP4 con voz y comenta el link (~3–5 min).
5. Copiá título, descripción y hashtags y subilo a mano. **Nada se publica solo.**

Sin GitHub listo también podés **Grabar borrador** en el propio iPhone (sin voz: Safari no permite grabar la voz del sistema).

## Arquitectura

```
iPhone (Safari) ── app (artifact Claude) ──► Claude (ideas, guion, metadatos; incluido en el plan)
        │                                    db del artifact (registro de producción, vistas, ingresos)
        └── issue "render" en GitHub ──► GitHub Actions (ubuntu-latest, gratis en repo público)
                                          Kokoro-82M TTS → Pillow → ASS/SRT → FFmpeg → MP4 1080×1920
                                          └► Release de GitHub con video.mp4, portada, .srt, metadata
```

| Pieza | Elección | Por qué |
|---|---|---|
| Guion | Claude vía la app | Sin API paga: usa el plan de Claude que ya existe. Respaldo: plantilla marcada como tal |
| Voz | Kokoro-82M ONNX (Apache-2.0), voz `em_alex` | Corre en CPU, español, gratis. Piper evaluado: sus voces están en HuggingFace (bloqueado en este entorno; sí andaría en Actions) |
| Visuales | Pillow, placas propias | Sin servicios externos ni derechos de terceros |
| Subtítulos | ASS quemado + SRT | Sincronía real por oración; dentro de la oración, reparto por largo de palabra (aproximado) |
| Música | Pad generado matemáticamente en FFmpeg | Original, sin licencias |
| Render | GitHub Actions | Gratis e ilimitado con runners estándar en repos públicos |
| Remotion | Descartado | Su licencia exige pago a empresas de cierto tamaño; FFmpeg alcanza |
| Firebase / Cloudflare | No usados todavía | No hacen falta para el MVP |

## Correr local

```bash
pip install -r requirements.txt   # + ffmpeg con libass
bash scripts/fetch_models.sh      # ~350 MB, una vez
python -m studio.render --script examples/demo.json --out out
python -m studio.render --topic "ahorro para emprendedores" --out out
python -m pytest -q
```

## Formato del guion

```json
{"title": "...", "scenes": [{"headline": "≤4 palabras", "mark": "opcional", "text": "narración"}],
 "description": "...", "hashtags": ["#..."], "voice": "em_alex", "speed": 1.05}
```

## Puesta en marcha en GitHub (una vez, requiere autorización de Juan)

1. Repo **público** `vamo-s/vamo-content-studio` con este código.
2. Nada más: el workflow se dispara con issues cuyo título empieza con `Render:` (o con la etiqueta `render`) y pide sus propios permisos.

## Límites y bloqueos conocidos

- Tendencias: las ideas salen del conocimiento de Claude, no de datos en vivo. Fuentes en vivo (YouTube Data API, Google Trends) requieren claves.
- Publicación y métricas automáticas: requieren apps aprobadas y OAuth en YouTube / Meta / TikTok. Hoy se publica y se cargan métricas a mano.
- Imágenes con IA: no hay generador gratuito verificado sin clave; se usan placas generadas.
- Si el repo pasa a privado, Actions consume la cuota gratuita del plan y luego cobra.

Ver `docs/COSTOS.md`.
