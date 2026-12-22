#!/usr/bin/env bash
set -euo pipefail

RES="android/app/src/main/res"
mkdir -p "$RES"

# Standard launcher icons for older Android launchers.
for spec in "mdpi 48" "hdpi 72" "xhdpi 96" "xxhdpi 144" "xxxhdpi 192"; do
  read -r density size <<< "$spec"
  dir="$RES/mipmap-$density"
  mkdir -p "$dir"
  convert -background white "assets/dilora-logo.svg" -resize "${size}x${size}" -gravity center -extent "${size}x${size}" "$dir/ic_launcher.png"
  cp "$dir/ic_launcher.png" "$dir/ic_launcher_round.png"
done

# Adaptive icon foregrounds (transparent canvas; artwork kept inside Android safe zone).
for spec in "mdpi 108 70" "hdpi 162 105" "xhdpi 216 140" "xxhdpi 324 210" "xxxhdpi 432 280"; do
  read -r density canvas artwork <<< "$spec"
  dir="$RES/mipmap-$density"
  mkdir -p "$dir"
  convert -size "${canvas}x${canvas}" xc:none \
    \( -background none "assets/dilora-logo.svg" -resize "${artwork}x${artwork}" \) \
    -gravity center -composite "$dir/ic_launcher_foreground.png"
done

echo "DILORA LIVE launcher icons installed."
