#!/bin/bash
# The made-up titles' pictures, from the demo photos of the shared engine: posters with a name, and wide scenes. Needs ImageMagick.
# Font by argument: ./make.sh "Inter-Black"
cd "$(dirname "$0")" || exit 1
from=../../../nimbus/native/core/demo
font=${1:-Inter-Black}
make() { # file photo tint words…
  local f=$1 photo=$from/$2.jpg tint=$3 name=$4
  convert "$photo" -resize 780x439^ -gravity center -extent 780x439 -fill "$tint" -colorize 28 -modulate 92,118 -strip -quality 78 "$f-wide.jpg"
  convert "$photo" -resize 342x513^ -gravity "${5:-center}" -extent 342x513 -fill "$tint" -colorize 38 -modulate 88,125 \
    \( -size 342x513 gradient:'rgba(0,0,0,0)'-'rgba(0,0,0,0.78)' \) -composite \
    \( -background none -fill white -font "$font" -size 294x170 -gravity south -interline-spacing -4 caption:"$name" \) -gravity south -geometry +0+34 -composite -strip -quality 80 "$f.jpg"
}
make glass lake "#0b4f6c" "GLASS HARBOR"
make lantern dusk "#c2410c" "LANTERN ROAD"
make tide dawn "#1d4ed8" "THE LONG TIDE"
make slack snow "#155e75" "SLACK WATER"
make shift night "#312e81" "NIGHT SHIFT"
make paper field "#65a30d" "PAPER PLANETS"
make orbit night "#7e22ce" "A QUIET ORBIT"
make copper desert "#b45309" "COPPER VALLEY"
make lights dusk "#0f766e" "HARBOR LIGHTS"
make north snow "#334155" "NORTHBOUND"
make fern forest "#166534" "FERN & FROST"
make moon night "#be185d" "MOON COURIER"
make fox forest "#c2410c" "FOX LETTERS"
