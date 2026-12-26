# Geliştirme ve sürüm çıkarma

## Kurulum

Node.js 24, kararlı Rust ve [Tauri önkoşulları](https://v2.tauri.app/start/prerequisites/) gerekir.

```bash
npm ci
npm run dev
```

`npm run web:dev` yalnızca arayüzü tarayıcıda açar. Dosya seçme ve kaydetme orada tarayıcının kendi yollarıyla çalışır.

## Denetim

```bash
npm run typecheck
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

`cargo test` için `dist` klasörü bulunmalıdır; `npm run web:build` ya da `mkdir -p dist` yeterlidir.

`scripts/smoke-*` betikleri kurulu uygulamayı bir kullanıcı gibi dener: dosyayla açma, ikinci açılış, yazma ve kaydetme, kaydedilmemiş iş sorusu, çökme sonrası kurtarma. CI için yazılmıştır; kendi bilgisayarınızda açık uygulamalarınızı ve ayarlarınızı etkiler.

macOS'ta hata ayıklama derlemesi `ALWRITE_PRINT_TO=/tam/yol.pdf` ile yazdırmayı pencere açmadan PDF'e yazar.

## Android

Android SDK (platform 36), NDK 28 ya da yenisi, JDK 17 ya da yenisi ve Rust hedefleri gerekir:

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
```

`ANDROID_HOME`, `NDK_HOME` ve `JAVA_HOME` tanımlı olmalıdır; Android Studio'nun içindeki JDK yeter.

```bash
npm run tauri -- android dev
```

```bash
npm run tauri -- android build --target aarch64 armv7 x86_64 --aab --apk
```

Çıktılar `src-tauri/gen/android/app/build/outputs` altındadır. `src-tauri/gen/android/keystore.properties` varsa (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`) yükleme anahtarıyla, yoksa hata ayıklama anahtarıyla imzalanır. `tauri android init` yeniden çalıştırılmamalıdır; elle yapılan değişiklikleri siler.

- `scripts/check-android.sh <klasör>` paketlerin Play kurallarına uyduğunu denetler.
- `scripts/sign-android.sh [aab]` paketi Google Play için bu bilgisayarda imzalar; anahtar başka yere gitmez.
- `scripts/smoke-android.sh <apk>` çalışan emülatörde uygulamayı bir kullanıcı gibi dener. Kurulu alwrite'ı ve ayarlarını siler.

`.github/workflows/android.yml` ikisini de her pull request'te çalıştırır. Bilgisayar paketlerinden ayrıdır, onların sürümünü durdurmaz.

Yayımlama adımları: [google-play.md](google-play.md).

## Paketler

| Sistem | Komut | Çıktı (`src-tauri/target/…/release/bundle`) |
| --- | --- | --- |
| macOS | `npm run build -- --target universal-apple-darwin` | `dmg/*.dmg` |
| Linux | `npm run build` | `deb/*.deb` |
| Windows | `npm run build` | `nsis/*-setup.exe` |

Android paketleri yukarıda anlatılır.

macOS'ta DMG penceresinin düzeni için Finder'a otomasyon izni istenir. İzin vermeden paketlemek için komutun başına `CI=true` yazın.

Her sistem kendi paketini üretir. `.github/workflows/desktop.yml` üçünü de her pull request'te derler, kurar, dener ve ekran görüntüleriyle birlikte saklar.

## Sürüm çıkarma

1. `package.json` ve `package-lock.json` içindeki sürümü yükseltin: `npm version 0.2.0 --no-git-tag-version`. Tauri sürümü buradan okur. `src-tauri/Cargo.toml` sürümünü de aynı yapın.
2. Değişikliği `main`'e alın.
3. Aynı numarayla etiket gönderin:

```bash
git tag v0.2.0 && git push origin v0.2.0
```

Aynı etiket Android paketlerini de üretir; bunlar sürüme eklenmez, Actions'tan alınıp Play Console'a yüklenir.

Etiket sürümle uyuşmazsa iş akışı durur. Uyuşursa paketler denenir, önce taslak bir sürüme yüklenir, hepsi tamamlanınca yayımlanır.

## İmza

Paketler imzasızdır (macOS'ta yalnızca ad-hoc imza vardır), bu yüzden ilk açılışta sistem uyarır. Uyarıyı kaldırmak için Apple Developer ve Windows kod imzalama sertifikaları gerekir. Alındığında Tauri'nin `APPLE_*` ve `bundle.windows.signCommand` ayarlarıyla iş akışına eklenir.

## Düzenleyici motorunu güncellemek

`@docx-editor.dev/*` sürümleri birlikte ve sabit yükseltilir. Yükselttikten sonra şunları deneyin: Android'de öneriyle ve otomatik düzeltmeyle yazma (`android.ts`), uzun bir belgeyi yazdırma (`data-docx-layout-pending`), koyu tema (`--doc-*`; sayfanın içi beyaz kalmalı), sayfa sonu olan bir belge.
