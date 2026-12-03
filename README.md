# VAMO Content Studio

Producción automatizada de videos verticales (Reels, TikTok, Shorts) con costo adicional USD 0. Inspirado en el concepto de Brism, construido con código abierto.

**Estado (03/12/2026): app web independiente (PWA) en Cloudflare Workers.** No depende de Claude.

## Cómo se usa (iPhone, Safari)

1. Abrí la URL de la app (`https://vamo-content-studio.<subdominio>.workers.dev`) y agregala a la pantalla de inicio.
2. Primera vez: ingresá el código de configuración y creá tu passkey con Face ID. Después entrás solo con Face ID.
3. Escribí una temática → **Escribir guion con IA** → revisá → **Generar video**.
4. En ~2 minutos el video aparece en la app: miralo, **Descargar MP4** o **Guardar en Fotos**.
5. Copiá título, descripción y hashtags y publicalo vos. **Nada se publica solo.**

## Arquitectura

```
iPhone (Safari / PWA)
   │  passkey (Face ID) · cookie HttpOnly
   ▼
Cloudflare Worker  ── sirve la PWA y la API (/api/*)
   ├─ Workers AI (gemma-4 / glm-4.7-flash, cuota gratis diaria) → ideas y guion
   ├─ KV → passkeys, sesión, trabajos y métricas
   └─ GH_TOKEN (secreto del Worker) → dispara render.yml
                                         ▼
                            GitHub Actions (gratis, repo público)
                            Kokoro TTS → Pillow → ASS/SRT → FFmpeg → MP4 1080×1920
                            └► Release job-<id>  ←── el Worker lo transmite a la app (Range, descarga)
```

| Pieza | Elección | Por qué |
|---|---|---|
| Hosting + API | Cloudflare Workers Free + assets estáticos | URL permanente, HTTPS, sin servidor propio |
| Acceso | Passkeys (WebAuthn) | Sin contraseñas; el primer alta exige el código `APP_SETUP_CODE` (5 intentos/hora) |
| Guion | Workers AI | 10.000 Neurons/día gratis, sin tarjeta; si se agota, falla hasta el reinicio diario, nunca cobra |
| Voz | Kokoro-82M ONNX (Apache-2.0) | Español, CPU, gratis |
| Render | GitHub Actions | Gratis e ilimitado con runners estándar en repos públicos |
| Videos | GitHub Releases, servidos por el Worker | Gratis; el navegador nunca ve el token |

## Secretos (solo en GitHub Actions → Cloudflare; nunca en el código)

| Secreto | Para qué |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Desplegar el Worker (plantilla "Edit Cloudflare Workers") |
| `CLOUDFLARE_ACCOUNT_ID` | Cuenta de Cloudflare |
| `RENDER_GH_TOKEN` | Token fine-grained solo de este repo: Actions R/W, Contents R. Lo usa el Worker para lanzar renders |
| `APP_SETUP_CODE` | Frase para registrar el primer passkey |

`deploy.yml` despliega y corre una prueba de punta a punta real (IA → render → descarga) con una llave temporal que se rota al final.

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

## Límites y bloqueos conocidos

- Tendencias: los ángulos salen del modelo de IA, no de datos en vivo. Fuentes en vivo (YouTube Data API, Google Trends) requieren claves.
- Publicación y métricas automáticas: requieren apps aprobadas y OAuth en YouTube / Meta / TikTok. Hoy se publica y se cargan métricas a mano.
- Imágenes con IA: no hay generador gratuito verificado sin clave; se usan placas generadas.
- Si el repo pasa a privado, Actions consume la cuota gratuita del plan y luego cobra.

Ver `docs/COSTOS.md`.
