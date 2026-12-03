#!/usr/bin/env bash
# Descarga Kokoro-82M (Apache-2.0) desde GitHub Releases. ~350 MB, una sola vez.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p models
base=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
for f in kokoro-v1.0.onnx voices-v1.0.bin; do
  [ -s "models/$f" ] || curl -fsSL -o "models/$f" "$base/$f"
done
ls -la models
