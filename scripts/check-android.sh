#!/usr/bin/env bash
# Checks what Google Play asks of the packages: check-android.sh <folder with the aab and apk>
set -euo pipefail
tools=$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1)
apk=$(ls "$1"/*.apk) aab=$(ls "$1"/*.aab)
fail() { echo "FAILED: $1"; exit 1; }

"$tools/aapt2" dump badging "$apk" | grep -E "^(package|minSdk|targetSdk|uses-permission|native-code|launchable)" | tee /dev/stderr > /tmp/badging
grep -q "name='com.alorak.alwrite'" /tmp/badging || fail "wrong identifier"
grep -q "targetSdkVersion:'36'" /tmp/badging || fail "wrong target"
# The last one belongs to AndroidX and only guards the app's own messages.
others=$(grep "^uses-permission" /tmp/badging | grep -vE "android.permission.INTERNET|DYNAMIC_RECEIVER_NOT_EXPORTED" || true)
[ -z "$others" ] || fail "unexpected permission: $others"
for abi in arm64-v8a armeabi-v7a x86_64; do
  unzip -l "$aab" | grep -q "base/lib/$abi/libalwrite_lib.so" || fail "no library for $abi"
done

# Libraries have to start on 16 KB pages, inside the package and inside themselves.
"$tools/zipalign" -c -P 16 4 "$apk" || fail "the package is not aligned to 16 KB"
libs=$(mktemp -d)
unzip -q "$apk" 'lib/*' -d "$libs"
while read -r lib; do
  readelf -lW "$lib" | awk '$1 == "LOAD" { print $NF }' | while read -r align; do
    [ $((align)) -ge 16384 ] || fail "$lib is aligned to $align"
  done
done < <(find "$libs" -path '*64*' -name '*.so')
"$tools/apksigner" verify --print-certs "$apk" | head -3
ls -l "$1"
