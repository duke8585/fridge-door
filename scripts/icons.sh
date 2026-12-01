#!/usr/bin/env bash
# Renders the PNG icons in public/ from public/icon.svg. Rerun after editing the SVG.
# The apple-touch and maskable icons drop the SVG's rounded corners: iOS fills transparent pixels
# with black and rounds the corners itself, and maskable icons must be full-bleed (the artwork
# already sits inside the maskable safe zone, a circle of 40% of the width).
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
sed 's/ rx="[0-9]*"//' public/icon.svg >"$tmp/square.svg"
render() { npx --yes @resvg/resvg-js-cli@2.6.2-beta.1 --fit-width "$3" "$1" "public/$2" >/dev/null; }
render public/icon.svg icon-192.png 192
render public/icon.svg icon-512.png 512
render "$tmp/square.svg" icon-maskable-512.png 512
render "$tmp/square.svg" apple-touch-icon.png 180
