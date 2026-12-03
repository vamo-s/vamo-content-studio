#!/usr/bin/env bash
# FFmpeg (con libass) desde los repositorios oficiales de Ubuntu.
# 1) intenta instalar con el índice que ya trae el runner;
# 2) si falla, actualiza SOLO las fuentes oficiales de Ubuntu (los repos de terceros
#    del runner son los que suelen colgar apt-get update), con tiempo límite.
set -uo pipefail
ok() { command -v ffmpeg >/dev/null && ffmpeg -hide_banner -filters 2>/dev/null | grep -q " ass "; }
if ok; then ffmpeg -version | head -1; exit 0; fi
APT=(-o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20)
inst() { sudo timeout 300 env DEBIAN_FRONTEND=noninteractive apt-get "${APT[@]}" install -y -q --no-install-recommends ffmpeg >/dev/null 2>&1; }
SRC=/etc/apt/sources.list.d/ubuntu.sources; [ -f "$SRC" ] || SRC=/etc/apt/sources.list
for i in 1 2 3; do
  echo "Intento $i"
  if inst && ok; then ffmpeg -version | head -1; exit 0; fi
  sudo timeout 180 apt-get "${APT[@]}" -o Dir::Etc::sourcelist="$SRC" -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0 update -q >/dev/null 2>&1 || echo "update falló o venció"
done
echo "::error::No se pudo instalar ffmpeg"; exit 1
