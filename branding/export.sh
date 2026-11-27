#!/usr/bin/env bash
# Renders the icon SVGs into every PNG the project ships. Run from the repo root after
# `python3 branding/make-icon.py`. Needs rsvg-convert (librsvg).
set -euo pipefail
cd "$(dirname "$0")/.."
FULL=branding/hisho-icon.svg
SMALL=branding/hisho-icon-small.svg
r() { rsvg-convert -w "$2" -h "$2" "$1" -o "$3"; }

# Admin UI sidebar logo + browser tab icon (shown tiny -> simplified variant)
r $SMALL 512 public/icon.png
# Landing page: nav logo and favicon (tiny) 
r $SMALL 256 site/img/icon.png
r $SMALL 64  site/img/favicon.png
cp $SMALL site/img/favicon.svg
# Desktop app: Tauri generates .ico/.icns/etc. from source.png in CI
r $FULL 1024 src-tauri/icons/source.png
r $FULL 512  src-tauri/icons/icon.png
r $FULL 64   src-tauri/icons/64x64.png
for n in 30 44 71 89 107 142 150 284 310; do r $FULL $n src-tauri/icons/Square${n}x${n}Logo.png; done
r $FULL 50 src-tauri/icons/StoreLogo.png
echo "exported"
