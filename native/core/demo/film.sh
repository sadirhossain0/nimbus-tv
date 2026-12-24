#!/bin/bash
# The film every made-up title plays: eight quiet minutes, small because hardly anything moves. Needs ffmpeg.
cd "$(dirname "$0")" || exit 1
from=../../../nimbus/native/core/demo
ffmpeg -v error -y -loop 1 -framerate 5 -t 480 -i $from/lake.jpg -f lavfi -t 480 -i "sine=frequency=110:sample_rate=22050,volume=0.05" \
  -vf "scale=640:480,crop=640:360,drawbox=x='mod(t*4,640)':y=300:w=26:h=6:color=white@0.8:t=fill,format=yuv420p" \
  -c:v libx264 -profile:v main -preset veryslow -tune stillimage -crf 34 -g 50 -c:a aac -b:a 16k -ac 1 -movflags +faststart -map_metadata -1 film.mp4
