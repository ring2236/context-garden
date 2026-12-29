#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
app="${1:-$PWD/build/Context Garden.app}"
res="$app/Contents/Resources"
mkdir -p "$res/Sources/Extension" "$res/Web" "$app/Contents/MacOS"
cp Info.plist "$app/Contents/"
cp App.icns LICENSE "$res/"
cp Sources/{garden.py,organizer.py,config.example.ini,reader.py,host.py,extension-id.txt} "$res/Sources/"
cp Extension/{capture.js,common.js,manifest.json,popup.html,popup.js,worker.js} "$res/Sources/Extension/"
cp Web/{index.html,icons.js,brand.svg,LUCIDE-LICENSE.txt,garden.js,bloom.js,insights.js,garden.css} "$res/Web/"
swiftc -swift-version 5 -target arm64-apple-macos13.0 -module-cache-path "$PWD/build/ModuleCache" -O Sources/main.swift -o "$app/Contents/MacOS/Garden"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict "$app"
