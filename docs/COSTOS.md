# Costos reales (verificado 03/12/2026)

| Recurso | Uso | Costo |
|---|---|---|
| Workers AI (ideas y guion) | Cuota gratis de 10.000 Neurons/día, plan Workers Free sin tarjeta | USD 0 |
| Cloudflare Workers + KV (app, API, sesión) | Plan Free | USD 0 |
| Kokoro-82M (voz) | Modelo abierto Apache-2.0, corre en el runner | USD 0 |
| FFmpeg, Pillow, Python | Código abierto | USD 0 |
| GitHub Actions | Runners estándar en repo público: gratis e ilimitado | USD 0 |
| GitHub Releases | Almacena los MP4 | USD 0 |
| **Total** | | **USD 0** |

Medido: render del demo de 44 s en 54 s con 2 vCPU. Se espera ~2–4 min por video en Actions, incluida la instalación.

Riesgos de costo:
- Repo privado → consume minutos del plan gratuito y después cobra por minuto.
- Runners "larger" → siempre pagos. El workflow usa `ubuntu-latest` estándar.
- APIs de IA (Gemini, OpenAI, Anthropic): no se usan. Una suscripción de chat no incluye API.

Poppins (fuente incluida en `assets/fonts`): Indian Type Foundry, licencia SIL Open Font License 1.1.
