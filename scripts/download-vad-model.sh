#!/usr/bin/env bash
# download-vad-model.sh
# Downloads the Silero VAD ONNX model (~8MB) into packages/audio-gateway/models/
# Only downloads if the file doesn't already exist.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TARGET_DIR="$ROOT/packages/audio-gateway/models"
TARGET_FILE="$TARGET_DIR/silero_vad.onnx"

# Silero VAD v5 ONNX — official release from snakers4/silero-vad
MODEL_URL="https://github.com/snakers4/silero-vad/raw/master/src/silero_vad/data/silero_vad.onnx"

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
RESET='\033[0m'

echo ""
echo "Silero VAD model download"
echo "──────────────────────────"

if [ -f "$TARGET_FILE" ]; then
  SIZE=$(du -h "$TARGET_FILE" | cut -f1)
  echo -e "  ${GREEN}✓${RESET}  Already exists: $TARGET_FILE ($SIZE)"
  echo ""
  exit 0
fi

echo -e "  ${YELLOW}→${RESET}  Downloading from: $MODEL_URL"
echo -e "  ${YELLOW}→${RESET}  Destination: $TARGET_FILE"

mkdir -p "$TARGET_DIR"

if command -v curl &> /dev/null; then
  curl -L --progress-bar -o "$TARGET_FILE" "$MODEL_URL"
elif command -v wget &> /dev/null; then
  wget --show-progress -O "$TARGET_FILE" "$MODEL_URL"
else
  echo -e "  ${RED}✗${RESET}  Neither curl nor wget found. Install one and retry."
  exit 1
fi

SIZE=$(du -h "$TARGET_FILE" | cut -f1)
echo -e "  ${GREEN}✓${RESET}  Downloaded: $TARGET_FILE ($SIZE)"
echo ""
