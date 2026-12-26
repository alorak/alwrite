#!/usr/bin/env bash
# Starts the built app on a real Mac and checks the path a user takes from Finder:
# launch -> file event -> page -> editor -> saving. What is typed must reach the file.
# Uses the settings of the current user; meant for CI.
set -euo pipefail
[ -n "${CI:-}" ] || { echo "This ends page processes of other apps as well; it is meant for CI."; exit 1; }
cd "$(dirname "$0")/.."
app="${1:-$PWD/src-tauri/target/universal-apple-darwin/release/bundle/macos/alwrite.app}"
rm -rf smoke; mkdir smoke
for kind in docx doc odt; do cp "tests/fixtures/rapor.$kind" "smoke/first.$kind"; done
cp tests/fixtures/rapor.docx "smoke/ikinci ğ.docx"; cp tests/fixtures/yenilikler.docx smoke/

codesign --verify --deep --strict "$app"
lipo -archs "$app/Contents/MacOS/alwrite"
plutil -extract CFBundleDocumentTypes json -o - "$app/Contents/Info.plist"; echo

shot() {
  screencapture -x "smoke/$1.png" || return 0
  swift scripts/screen-text.swift "smoke/$1.png" 2>&1 | tail -1 > "smoke/$1.txt" || true
  echo "screen $1: $(cut -c1-300 "smoke/$1.txt")"
}
fail() { echo "FAILED: $1"; shot failure; exit 1; }
# sees <name> <words>: takes pictures until the words are on the screen.
sees() {
  for _ in $(seq 1 12); do
    shot "$1"
    if grep -qiE "$2" "smoke/$1.txt"; then echo "ok: $1"; return 0; fi
    sleep 2
  done
  fail "$1 does not show $2"
}
keys() { osascript -e 'tell application "System Events" to tell process "alwrite"' -e 'set frontmost to true' -e 'delay 1' "$@" -e 'end tell'; }

open -a "$app" smoke/first.docx           # file launches the app
sees docx "Yapılacaklar|Yapilacaklar"
open -a "$app" smoke/first.doc            # files reach the running app
sees doc "original (file|document)|old Word|\.docx"
open -a "$app" smoke/first.odt; sleep 5; shot odt
open -a "$app" "smoke/ikinci ğ.docx"; sleep 6

# The page has the focus, and the caret stands at the start of the document.
keys -e 'keystroke "SMOKE "' -e 'delay 1' -e 'keystroke "s" using command down'
for _ in $(seq 1 20); do
  if node scripts/docx-text.mjs "smoke/ikinci ğ.docx" | grep -q "SMOKE"; then saved=1; break; fi
  sleep 1
done
[ "${saved:-}" = 1 ] || fail "typed text did not reach the file"
echo "ok: typed text is in the file"; shot saved
cmp tests/fixtures/rapor.docx smoke/first.docx || fail "another file was changed"

pgrep -x alwrite >/dev/null
open -n -a "$app"; sleep 5                # Not even a forced second copy stays.
test "$(pgrep -x alwrite | wc -l | tr -d ' ')" = 1 || fail "a second copy is running"

test "$(osascript -e 'tell application "System Events" to count windows of process "alwrite"')" = 1 || fail "more than one window"
echo "ok: one process with one window"

# The dialog suggests the name and the folder of the document.
pdf="smoke/ikinci ğ.pdf"
keys -e 'keystroke "p" using {command down, shift down}' -e 'delay 4'; shot pdf-dialog
keys -e 'key code 36'
for _ in $(seq 1 30); do [ -s "$pdf" ] && break; sleep 1; done
[ -s "$pdf" ] || fail "no PDF was written"
swift scripts/pdf-text.swift "$pdf" | tee smoke/pdf.txt
grep -q "^2 pages:.*SMOKE.*Defter" smoke/pdf.txt || fail "the PDF is not complete"
echo "ok: a PDF is written"; shot pdf-saved

# File > Print shows the native macOS panel.
keys -e 'keystroke "p" using command down'
sees print "Copies|Printer|Paper Size"
keys -e 'key code 53'; sleep 2

# Charts, comments, tracked changes, line numbers and text effects, on the screen and on paper.
open -a "$app" smoke/yenilikler.docx
sees features "Comments and changes"
keys -e 'keystroke "p" using {command down, shift down}' -e 'delay 4' -e 'key code 36'
for _ in $(seq 1 30); do [ -s smoke/yenilikler.pdf ] && break; sleep 1; done
[ -s smoke/yenilikler.pdf ] || fail "no PDF of the new features"
swift scripts/pdf-text.swift smoke/yenilikler.pdf | tee smoke/pdf.txt
grep -q "^2 pages:.*Marmara" smoke/pdf.txt || fail "the PDF of the new features is not complete"
echo "ok: charts and effects are on paper"

keys -e 'keystroke "," using command down'; sleep 2; shot settings; keys -e 'key code 53'; sleep 1
osascript -e 'tell application "System Events" to tell appearance preferences to set dark mode to true' || true
sleep 3; shot dark
osascript -e 'tell application "System Events" to tell appearance preferences to set dark mode to false' || true

# macOS may end the page process at any time; the app has to come back by itself.
pkill -f com.apple.WebKit.WebContent || true
sleep 8; shot recovered

# Unsaved work is asked about, and survives an app that is killed.
open -a "$app" smoke/first.docx; sleep 6
keys -e 'keystroke "DRAFT "'; sleep 1
keys -e 'keystroke "q" using command down'
sees unsaved "Save|Don"
keys -e 'key code 53'; sleep 25  # Drafts are written after 20 seconds.
pkill -9 -x alwrite; sleep 2
open -a "$app"
sees draft "Restore|recover|unsaved|Open"
cmp tests/fixtures/rapor.docx smoke/first.docx || fail "unsaved text reached the file"
pkill -x alwrite || true
