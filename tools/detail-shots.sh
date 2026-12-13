#!/bin/sh
# Renders every spot in tools/detail-shots.json with preview-map into the given folder.
out=${1:?folder}; mkdir -p "$out"
node -e "for(const [n,x,y,s] of require('./tools/detail-shots.json').spots) console.log(n,x-s/2,y-s/2,x+s/2,y+s/2)" | while read n a b c d; do
  npx tsx tools/preview-map.ts "$out/$n.png" $a $b $c $d 5 >/dev/null 2>&1 && echo "$n"
done
