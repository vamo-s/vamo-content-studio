#!/usr/bin/env bash
# Instala FFmpeg (con libass) desde los repositorios oficiales de Ubuntu,
# con tiempo límite y reintentos: a veces apt se cuelga en los runners.
set -uo pipefail
if command -v ffmpeg >/dev/null && ffmpeg -hide_banner -filters 2>/dev/null | grep -q " ass "; then
  echo "ffmpeg ya instalado"; ffmpeg -version | head -1; exit 0
fi
for i in 1 2 3; do
  echo "Intento $i"
  sudo timeout 240 apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=20 update -q >/dev/null || true
  if sudo timeout 300 env DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=20 \
       install -y -q --no-install-recommends ffmpeg >/dev/null; then
    ffmpeg -version | head -1; exit 0
  fi
  sleep 10
done
echo "::error::No se pudo instalar ffmpeg"; exit 1
