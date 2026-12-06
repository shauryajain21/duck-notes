#!/bin/zsh
# Builds "Duck Notes.app" into mac/build/ (needs only the Xcode Command Line Tools).
#   zsh mac/build.sh            # build
#   zsh mac/build.sh --install  # build and copy to ~/Applications
#   zsh mac/build.sh --url https://your-notes.up.railway.app   # bake in your server (skips the first-launch question)
#   zsh mac/build.sh --zip      # also make build/Duck-Notes-mac.zip for a GitHub release
set -e
INSTALL=0; ZIP=0; SERVER=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --install) INSTALL=1 ;;
    --zip) ZIP=1 ;;
    --url) SERVER="$2"; shift ;;
  esac
  shift
done
cd "${0:a:h}"
BUILD=build
APP="$BUILD/Duck Notes.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

python3 make-icon.py "$BUILD" >/dev/null
cp "$BUILD/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
cp Info.plist "$APP/Contents/Info.plist"
[[ -n "$SERVER" ]] && plutil -insert NotesServerURL -string "$SERVER" "$APP/Contents/Info.plist"

swiftc -O -target arm64-apple-macos13.0 -framework AppKit -framework WebKit -framework Security \
  Notes.swift -o "$BUILD/Notes-arm64"
swiftc -O -target x86_64-apple-macos13.0 -framework AppKit -framework WebKit -framework Security \
  Notes.swift -o "$BUILD/Notes-x86_64"
lipo -create "$BUILD/Notes-arm64" "$BUILD/Notes-x86_64" -output "$APP/Contents/MacOS/Notes"
rm "$BUILD/Notes-arm64" "$BUILD/Notes-x86_64"

codesign --force --deep --sign - "$APP" >/dev/null 2>&1
echo "Built $PWD/$APP"

if [[ $ZIP == 1 ]]; then
  rm -f "$BUILD/Duck-Notes-mac.zip"
  ditto -c -k --keepParent "$APP" "$BUILD/Duck-Notes-mac.zip"
  echo "Zipped $PWD/$BUILD/Duck-Notes-mac.zip"
fi

if [[ $INSTALL == 1 ]]; then
  mkdir -p ~/Applications
  rm -rf ~/Applications/"My Notes.app" ~/Applications/"Duck Notes.app"   # older builds were called My Notes
  cp -R "$APP" ~/Applications/"Duck Notes.app"
  echo "Installed to ~/Applications/Duck Notes.app"
fi
