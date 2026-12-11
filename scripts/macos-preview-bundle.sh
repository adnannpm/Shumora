#!/usr/bin/env bash
set -euo pipefail

[[ "$(uname -m)" == arm64 ]]
version="$(node -p 'require("./package.json").version')"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
binary=src-tauri/target/release/shumora-tauri
[[ "$(lipo -archs "$binary")" == arm64 ]]
bundle="$PWD/preview/Shumora.app"
contents="$bundle/Contents"
install -d "$contents/MacOS" "$contents/Resources"
install -m 755 "$binary" "$contents/MacOS/shumora-tauri"

iconset="$(mktemp -d)/Shumora.iconset"
trap 'rm -rf -- "$(dirname "$iconset")"' EXIT
mkdir "$iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" resources/icons/icon.png --out "$iconset/icon_${size}x${size}.png" >/dev/null
  doubled="$((size * 2))"
  sips -z "$doubled" "$doubled" resources/icons/icon.png --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$contents/Resources/Shumora.icns"
cat > "$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDisplayName</key><string>Shumora</string>
  <key>CFBundleIdentifier</key><string>dev.piworkspace.desktop.tauri-preview</string>
  <key>CFBundleName</key><string>Shumora</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>shumora-tauri</string>
  <key>CFBundleIconFile</key><string>Shumora.icns</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
plutil -lint "$contents/Info.plist"
# CI uses an ad-hoc signature, not an Apple Developer ID or distribution identity.
codesign --force --sign - "$bundle"
codesign --verify --strict "$bundle"
ditto -c -k --keepParent "$bundle" "preview/Shumora-preview-macos-arm64.zip"
