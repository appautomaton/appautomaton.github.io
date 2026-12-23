#!/bin/bash
# making/shot.sh <url> <out.png> <w> <h> [budget ms]   One quiet headless picture of a local page.
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --mute-audio --use-mock-keychain --password-store=basic --no-first-run --disable-extensions --hide-scrollbars --use-angle=metal --enable-logging=stderr --user-data-dir="$(mktemp -d)" --force-device-scale-factor=${6:-1} --window-size=$3,$4 --virtual-time-budget=${5:-4000} --screenshot="$2" "$1" 2>&1 | grep -E 'CONSOLE|ERROR:.*gl' | sed 's/.*CONSOLE[^"]*"/  "/' | head -8
