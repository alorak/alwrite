#!/usr/bin/env bash
# Signs the package for Google Play on your own computer, so that the upload key
# never has to leave it: sign-android.sh [package.aab]
# The first run creates the key. Without a package it takes the newest one in out/.
set -euo pipefail
cd "$(dirname "$0")/.."
key="${ALWRITE_UPLOAD_KEY:-$HOME/.tauri/alwrite-play-upload.jks}"
aab="${1:-$(ls -t out/alwrite_*.aab 2>/dev/null | grep -v -- '-play.aab$' | head -1 || true)}"
[[ -f "$aab" ]] || { echo "Paket yok. Önce GitHub'daki alwrite-android dosyasını out/ klasörüne indir."; exit 1; }

# Android Studio brings the tools along.
studio="/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin"
[[ -x "$studio/jarsigner" ]] && PATH="$studio:$PATH"
jarsigner -help > /dev/null 2>&1 || { echo "jarsigner yok: Android Studio ya da bir JDK gerekli."; exit 1; }

if [[ -e "$key" ]]; then
  read -rsp "Yükleme anahtarının parolası: " UPLOAD_PASSWORD; echo
else
  echo "Yeni bir yükleme anahtarı oluşturulacak: $key"
  read -rsp "Anahtar için yeni bir parola (en az 12 karakter): " UPLOAD_PASSWORD; echo
  read -rsp "Aynı parola yeniden: " again; echo
  [[ "$UPLOAD_PASSWORD" == "$again" ]] || { echo "Parolalar aynı değil."; exit 1; }
  (( ${#UPLOAD_PASSWORD} >= 12 )) || { echo "Parola çok kısa."; exit 1; }
fi
export UPLOAD_PASSWORD
umask 077
if [[ ! -e "$key" ]]; then
  mkdir -p "$(dirname "$key")"
  keytool -genkeypair -keystore "$key" -storetype PKCS12 -storepass:env UPLOAD_PASSWORD \
    -alias upload -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=alwrite" 2> /dev/null
  echo "Anahtar oluşturuldu. Dosyayı ve parolayı yedekle."
fi

signed="${aab%.aab}-play.aab"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$aab" "$work/package.aab"
# GitHub signs with a debug key when it has no other, and Google Play takes one signature only.
zip -qd "$work/package.aab" 'META-INF/MANIFEST.MF' 'META-INF/*.SF' 'META-INF/*.RSA' 'META-INF/*.DSA' 'META-INF/*.EC' > /dev/null 2>&1 || true
jarsigner -keystore "$key" -storepass:env UPLOAD_PASSWORD "$work/package.aab" upload > "$work/log" ||
  { echo "İmzalanamadı; parola yanlış olabilir."; grep -i error "$work/log" || true; exit 1; }
jarsigner -verify "$work/package.aab" | grep -q "jar verified" || { echo "İmza doğrulanamadı."; exit 1; }
owners=$(keytool -printcert -jarfile "$work/package.aab" | grep -c "^Signer #")
[[ "$owners" == 1 ]] || { echo "Pakette $owners imza var, bir tane olmalı."; exit 1; }
mv "$work/package.aab" "$signed"
echo "Tamam: $signed Play Console'a yüklenebilir."
