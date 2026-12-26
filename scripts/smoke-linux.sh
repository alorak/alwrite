#!/usr/bin/env bash
# Starts the installed package on a virtual screen and checks the path a user takes
# from the file manager: launch -> argument -> page -> editor -> saving. Then a second
# launch, unsaved changes, recovery and quitting. Runs with settings of its own.
# Needs: xvfb openbox wmctrl xdotool imagemagick dbus poppler-utils
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${SMOKE_SESSION:-}" ]; then
  exec env SMOKE_SESSION=1 xvfb-run -a -s "-screen 0 1360x920x24" dbus-run-session -- bash "$0"
fi

scratch=$(mktemp -d)
export XDG_DATA_HOME="$scratch/data" XDG_CONFIG_HOME="$scratch/config" XDG_CACHE_HOME="$scratch/cache"
rm -rf smoke; mkdir smoke
trap 'pkill -x alwrite || true; rm -rf "$scratch"' EXIT
for kind in docx doc odt; do cp "tests/fixtures/rapor.$kind" "smoke/first.$kind"; done
cp tests/fixtures/rapor.docx "smoke/ikinci ğ.docx"; cp tests/fixtures/yenilikler.docx smoke/

shot() { import -window root "smoke/$1.png" || true; }
fail() { echo "FAILED: $1"; shot failure; tail -n 20 smoke/app.log; exit 1; }
processes() { pgrep -xc alwrite || true; }
process_count_is() { [ "$(processes)" = "$1" ]; }
has_one_window() { [ "$(xdotool search --onlyvisible --name 'alwrite$' 2>/dev/null | wc -l)" = 1 ]; }
has_window() { [ "$(xdotool search --onlyvisible --name 'alwrite$' 2>/dev/null | wc -l)" -ge 1 ]; }
recent() { grep -q "$1" "$XDG_CONFIG_HOME/com.alorak.alwrite/recent.json" 2>/dev/null; }
contains() { node scripts/docx-text.mjs "$1" 2>/dev/null | grep -q "$2"; }
added() { node scripts/docx-text.mjs "$1" --added 2>/dev/null | grep -q "$2"; }
has_draft() { ls "$XDG_DATA_HOME"/com.alorak.alwrite/drafts/*.docx >/dev/null 2>&1; }
wait_for() {
  local what=$1; shift
  for _ in $(seq 1 60); do
    if "$@"; then echo "ok: $what"; return 0; fi
    sleep 1
  done
  fail "$what"
}

for type in application/vnd.openxmlformats-officedocument.wordprocessingml.document application/msword application/vnd.oasis.opendocument.text; do
  grep -q "^MimeType=.*$type" /usr/share/applications/alwrite.desktop || fail "association with $type"
done

openbox >/dev/null 2>&1 &
sleep 1
alwrite smoke/first.docx >smoke/app.log 2>&1 &         # file launches the app
wait_for "window" has_window
wait_for "the document is open" xdotool search --name '^first.docx'
sleep 8; shot docx
timeout 20 alwrite smoke/first.doc || fail "second launch did not end"
sleep 5; shot doc
timeout 20 alwrite smoke/first.odt || fail "second launch did not end"
sleep 5; shot odt
# A relative name from another folder reaches the running app.
(cd smoke && timeout 20 alwrite "ikinci ğ.docx") || fail "second launch did not end"
wait_for "the file is known" recent "ikinci"
wait_for "one process" process_count_is 1
wait_for "one window" has_one_window
sleep 5

# The caret stands at the start of the document on the screen.
wmctrl -a alwrite; sleep 1
xdotool type --delay 60 "SMOKE "; sleep 1; xdotool key ctrl+s
wait_for "typed text is in the file" contains "smoke/ikinci ğ.docx" SMOKE
shot saved
cmp tests/fixtures/rapor.docx smoke/first.docx || fail "another file was changed"

# The dialog suggests the name and the folder of the document.
pdf="smoke/ikinci ğ.pdf"
xdotool key ctrl+shift+p; sleep 4; shot pdf-dialog; xdotool key Return; sleep 4
[ -s "$pdf" ] || xdotool key alt+s
wait_for "a PDF is written" test -s "$pdf"
pdfinfo "$pdf" | grep -E "^(Title|Pages|Page size)"
[ "$(pdfinfo "$pdf" | awk '/^Pages/ { print $2 }')" = 2 ] || fail "the PDF does not have 2 pages"
pdftotext "$pdf" - | grep -q "SMOKE" || fail "the PDF lacks the text"
shot pdf-saved

# Only for looking at.
xdotool key ctrl+p; sleep 6; shot print; xdotool key Escape; sleep 2
xdotool key ctrl+comma; sleep 2; shot settings; xdotool key Escape; sleep 1
xdotool key ctrl+o; sleep 3; shot open-dialog; xdotool key Escape; sleep 1
xdotool key F11; sleep 2; shot fullscreen; xdotool key F11; sleep 2

# Unsaved work is asked about, and survives an app that is killed.
timeout 20 alwrite smoke/first.docx || fail "second launch did not end"
wait_for "the open document came to the front" xdotool search --name '^first.docx'
sleep 1; wmctrl -a alwrite; sleep 1
xdotool type --delay 60 "DRAFT "; sleep 1
xdotool key ctrl+q; sleep 4; shot unsaved
process_count_is 1 || fail "quit without asking about unsaved changes"
xdotool key Escape
wait_for "a draft is kept" has_draft
pkill -9 -x alwrite; sleep 2
alwrite >>smoke/app.log 2>&1 &
wait_for "window after a crash" has_window
sleep 6; shot recovery
xdotool key Return                                      # The usual answer opens the draft.
wait_for "the recovered document is open" xdotool search --name '^first .recovered.'
sleep 3; shot recovered
cmp tests/fixtures/rapor.docx smoke/first.docx || fail "unsaved text reached the file"

# With nothing unsaved the app just ends.
pkill -x alwrite; sleep 2; rm -rf "$XDG_DATA_HOME/com.alorak.alwrite/drafts"
alwrite smoke/first.odt >>smoke/app.log 2>&1 &
wait_for "window" has_window
sleep 6; wmctrl -a alwrite; sleep 1; xdotool key ctrl+q
wait_for "quit ends the app" process_count_is 0

# Charts, comments, tracked changes, line numbers and text effects, on the screen and on paper.
alwrite smoke/yenilikler.docx >>smoke/app.log 2>&1 &
wait_for "window" has_window
sleep 8; wmctrl -a alwrite; sleep 1; shot features
xdotool mousemove 1229 194 click 1; sleep 2; shot name  # "Enter name", at the right end of the notice
xdotool type --delay 60 "Smoke"; xdotool key Return; sleep 2
xdotool type --delay 60 "TRACKED "; sleep 1; xdotool key ctrl+s
wait_for "what is typed is a tracked change" added smoke/yenilikler.docx "Smoke: TRACKED"
shot tracked
xdotool key ctrl+End; sleep 3; shot charts
xdotool key ctrl+shift+p; sleep 4; xdotool key Return; sleep 4
[ -s smoke/yenilikler.pdf ] || xdotool key alt+s
wait_for "a PDF is written" test -s smoke/yenilikler.pdf
[ "$(pdfinfo smoke/yenilikler.pdf | awk '/^Pages/ { print $2 }')" = 2 ] || fail "the PDF does not have 2 pages"
for words in TRACKED Marmara Yans; do pdftotext smoke/yenilikler.pdf - | grep -q "$words" || fail "the PDF lacks $words"; done
for page in 1 2; do pdftoppm -r 80 -f $page -l $page -singlefile -png smoke/yenilikler.pdf "smoke/paper-$page"; done
