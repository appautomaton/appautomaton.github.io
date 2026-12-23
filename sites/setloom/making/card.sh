#!/bin/bash
# card.sh <address>   The picture that stands for the page when somebody shares it, and the icon for a home screen.
# Both come from the page itself: the card is its first screen, laid out for 1200 by 630.
cd "$(dirname "$0")/.." || exit 1
css=':root{--mark:884px;--cloth:500px;--tail:34px;--gutter:64px}.top,.lead,.actions,.player{display:none!important}.hero{min-height:630px;padding-top:58px}.hang-hero{top:calc(58px + var(--mark) * .22034 + var(--tail))}.hero .line{margin-top:74px;font-size:98px}'
FIRST=600 node making/tour.mjs "$1" "$TMPDIR/setloom" 1200x630@2 -css="js:document.head.append(Object.assign(document.createElement('style'), {textContent: '$css'})), 1~3600" card='js:1~200' || exit 1
bash making/shot.sh "file://$PWD/making/icon.html" public/assets/touch-icon.png 180 180 800 1
ffmpeg -v error -y -i "$TMPDIR/setloom-card.jpg" -vf "scale=1200:630:flags=lanczos" -q:v 3 -update 1 public/og-card.jpg
