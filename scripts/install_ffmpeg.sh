#!/usr/bin/env bash
# FFmpeg (con libass) desde los paquetes OFICIALES de Ubuntu.
# Los .deb se guardan en $DEBS (caché de GitHub Actions): con caché, se instala sin red.
# Sin caché, se descargan del mirror con tiempo límite y reintentos.
set -uo pipefail
DEBS="${DEBS:-$HOME/ffdebs}"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
ok() { command -v ffmpeg >/dev/null && ffmpeg -hide_banner -filters 2>&1 | grep -qw ass; }
if ok; then ffmpeg -version | head -1; exit 0; fi
# man-db reindexa en cada instalación y puede tardar minutos: se desactiva.
sudo rm -f /var/lib/man-db/auto-update
if ls "$DEBS"/*.deb >/dev/null 2>&1; then
  echo "Instalando desde caché ($(ls "$DEBS"/*.deb | wc -l) paquetes)"
  sudo env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 timeout 300 dpkg -i "$DEBS"/*.deb 2>&1 | tail -8 && ok && { ffmpeg -version | head -1; exit 0; }
  echo "La caché no sirvió para esta imagen; se descarga de nuevo"
  rm -rf "$DEBS"
fi
mkdir -p "$DEBS"
APT=(-o Acquire::Retries=5 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Dir::Cache::archives="$DEBS")
SRC=/etc/apt/sources.list.d/ubuntu.sources; [ -f "$SRC" ] || SRC=/etc/apt/sources.list
for i in 1 2 3; do
  echo "Descarga, intento $i"
  if sudo env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 timeout 420 apt-get "${APT[@]}" install -y -q --no-install-recommends --download-only ffmpeg; then
    sudo chown -R "$USER" "$DEBS"; rm -f "$DEBS"/lock; rm -rf "$DEBS"/partial; ls "$DEBS"/*.deb | wc -l
    if sudo env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 timeout 300 dpkg -i "$DEBS"/*.deb 2>&1 | tail -8 && ok; then
      ffmpeg -version | head -1; exit 0
    fi
  fi
  sudo timeout 180 apt-get -o Acquire::Retries=3 -o Dir::Etc::sourcelist="$SRC" -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0 update -q || true
done
echo "::error::No se pudo instalar ffmpeg"; exit 1
