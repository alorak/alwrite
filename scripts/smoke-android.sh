#!/usr/bin/env bash
# Installs the APK in the running emulator and walks the paths of a user: a document from
# another app, the system's own file picker, typing, saving, PDF, the back button, and
# coming back after Android has ended the app. Usage: smoke-android.sh <apk>
# Needs: adb with one device (or ANDROID_SERIAL), node, python3, poppler-utils
set -euo pipefail
cd "$(dirname "$0")/.."
app=com.alorak.alwrite
sdcard=/sdcard/Download
docx=application/vnd.openxmlformats-officedocument.wordprocessingml.document
rm -rf smoke; mkdir smoke

shot() { adb exec-out screencap -p > "smoke/$1.png" || true; }
fail() {
  echo "FAILED: $1"; shot failure; screen > smoke/failure.txt || true
  adb logcat -d -t 3000 > smoke/logcat.txt || true
  grep -E " [EF] .*(AndroidRuntime|alwrite|chromium)|Tauri|libc  *: Fatal" smoke/logcat.txt | tail -n 30; exit 1
}
# Every text on the screen with the middle of its place: x, y, kind, text.
screen() {
  adb shell uiautomator dump /sdcard/screen.xml >/dev/null 2>&1 || return 1
  adb exec-out cat /sdcard/screen.xml | python3 -c '
import html, re, sys
for node in re.findall(r"<node [^>]*>", sys.stdin.read()):
    value = lambda name: html.unescape((re.search(f" {name}=\"([^\"]*)\"", node) or ["", ""])[1])
    text = value("text") or value("content-desc")
    if text:
        a, b, c, d = map(int, re.findall(r"\d+", value("bounds")))
        print((a + c) // 2, (b + d) // 2, value("class").split(".")[-1], text.replace("\n", " "), sep="\t")'
}
sees() { screen | cut -f4 | grep -qE -- "$1"; }
wait_for() {
  local what=$1; shift
  for _ in $(seq 1 40); do
    if "$@"; then echo "ok: $what"; return 0; fi
    sleep 1
  done
  fail "$what"
}
# Taps the first thing on the screen with such a text.
tap() {
  local place=""
  for _ in $(seq 1 15); do
    place=$(screen | awk -F'\t' -v text="$1" '$4 ~ text { print $1, $2; exit }')
    [ -n "$place" ] && break
    sleep 1
  done
  [ -n "$place" ] || fail "nothing to tap: $1"
  # shellcheck disable=SC2086
  adb shell input tap $place; sleep 1
}
front() { adb shell dumpsys activity activities | grep -m1 topResumedActivity | grep -q "$1"; }
contains() { adb pull "$sdcard/$1" smoke/pulled >/dev/null 2>&1 && node scripts/docx-text.mjs smoke/pulled 2>/dev/null | grep -q "$2"; }
# The address the media store gives a file, as other apps hand it on.
address() {
  adb shell "content query --uri content://media/external/file --projection _id --where \"_display_name='$1'\"" | sed -n 's/.*_id=\([0-9]*\).*/content:\/\/media\/external\/file\/\1/p' | head -1
}
send() { # <file> <type> <rights…>
  local uri; uri=$(address "$1"); [ -n "$uri" ] || fail "no address for $1"
  adb shell am start -a android.intent.action.VIEW -d "$uri" -t "$2" "${@:3}" $app/.MainActivity >/dev/null
}

adb wait-for-device
adb uninstall $app >/dev/null 2>&1 || true
adb shell rm -f "$sdcard/smoke*"
adb install "$1" >/dev/null
for kind in docx doc odt; do adb push "tests/fixtures/rapor.$kind" "$sdcard/smoke-$kind.$kind" >/dev/null; done
adb push tests/fixtures/rapor.docx "$sdcard/smoke-yaz.docx" >/dev/null
for name in smoke-docx.docx smoke-doc.doc smoke-odt.odt smoke-yaz.docx; do
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://$sdcard/$name" >/dev/null
done
adb logcat -c
sleep 3

# Three formats, each handed over by another app.
rights=(--grant-read-uri-permission --grant-write-uri-permission)
send smoke-docx.docx $docx "${rights[@]}"
wait_for "the app is in front" front $app
wait_for "the DOCX is open" sees '^smoke-docx'
sleep 6; shot docx
send smoke-doc.doc application/msword "${rights[@]}"
wait_for "the DOC is open" sees '^smoke-doc\.doc'
sleep 4; shot doc
send smoke-odt.odt application/vnd.oasis.opendocument.text "${rights[@]}"
wait_for "the ODT is open" sees '^smoke-odt'
sleep 4; shot odt
[ "$(adb shell dumpsys activity activities | grep -c "Hist .*$app")" = 1 ] || fail "more than one window"

# Typing where the finger was, and saving into the file of the other app.
send smoke-yaz.docx $docx "${rights[@]}"
wait_for "the file to change is open" sees '^smoke-yaz'
sleep 4
tap '^(Çalışma Raporu)$'
adb shell input keyevent KEYCODE_MOVE_HOME
adb shell input text SMOKE; sleep 2; shot typing
tap '^(Save|Kaydet)$'
wait_for "typed text is in the file" contains smoke-yaz.docx SMOKE
cmp -s tests/fixtures/rapor.docx <(adb exec-out cat $sdcard/smoke-docx.docx) || fail "another file was changed"

# The system asks where the PDF goes; Android's own print service draws it.
tap '^(More|Diğer)$'; shot menu; tap '^(Export as PDF|PDF olarak)'
wait_for "the system asks for a place" front documentsui
sleep 2; shot pdf-dialog; tap '^(SAVE|Save|KAYDET|Kaydet)$'
pdf_is_there() { adb exec-out cat "$sdcard/smoke-yaz.pdf" 2>/dev/null > smoke/smoke-yaz.pdf; head -c 5 smoke/smoke-yaz.pdf | grep -q %PDF; }
wait_for "a PDF is written" pdf_is_there
sleep 1; pdf_is_there
pdfinfo smoke/smoke-yaz.pdf | grep -E "^(Title|Pages|Page size)"
[ "$(pdfinfo smoke/smoke-yaz.pdf | awk '/^Pages/ { print $2 }')" = 2 ] || fail "the PDF does not have 2 pages"
pdftotext smoke/smoke-yaz.pdf - | grep -q "SMOKE" || fail "the PDF lacks the text"

# The system's file picker.
tap '^(More|Diğer)$'; tap '^(Open document|Belge aç)$'
wait_for "the file picker is open" front documentsui
sleep 2; shot picker; adb shell input keyevent KEYCODE_BACK; wait_for "back in the app" front $app

# The back button closes what lies on top, then leaves without ending anything.
tap '^(More|Diğer)$'; tap '^(Settings|Ayarlar)'
wait_for "the settings are open" sees '^(Appearance|Görünüm)'
shot settings; adb shell input keyevent KEYCODE_BACK
settings_gone() { ! sees '^(Appearance|Görünüm)'; }
wait_for "back closes the settings" settings_gone
front $app || fail "back left the app too early"

# Turning the device keeps what was typed.
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1; sleep 4; shot landscape
sees 'SMOKE' || fail "the text is gone after turning"
adb shell settings put system user_rotation 0; sleep 3

# Android ends apps in the background as it likes. Everything comes back as it was.
type_at_start() { tap 'Çalışma Raporu$'; adb shell input keyevent KEYCODE_MOVE_HOME; adb shell input text "$1"; sleep 1; }
start_again() { adb shell am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n $app/.MainActivity >/dev/null 2>&1; }
type_at_start TASLAK
adb shell input keyevent KEYCODE_BACK; sleep 1 # The keyboard.
adb shell input keyevent KEYCODE_BACK
left() { ! front $app; }
wait_for "back leaves the app" left
sleep 5
adb shell am kill $app; sleep 1
[ -z "$(adb shell pidof $app)" ] || fail "the app was not ended"
start_again
wait_for "unsaved work is back" sees 'TASLAK'
sees '^smoke-odt' || fail "the other documents are gone"
shot restored
tap '^(Save|Kaydet)$'
wait_for "it is saved into its file" contains smoke-yaz.docx TASLAK

# Closed for good, as by swiping it away: then alwrite asks.
type_at_start YARIM
adb shell input keyevent KEYCODE_HOME; sleep 5
adb shell am force-stop $app; start_again
wait_for "unsaved work is offered" sees '^(Open recovered|Kurtarılanları aç)$'
shot recovery
