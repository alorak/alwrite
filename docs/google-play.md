# Google Play'de yayımlama

Mağaza metinleri ve görseller `store/` klasöründedir. Buradaki kurallar 26 Aralık 2026'da Google'ın kendi sayfalarından okundu; bağlantılar en alttadır. Play Console'daki adlar zamanla değişebilir.

## 1. Yükleme anahtarı

Bu anahtarı yalnızca siz oluşturur ve saklarsınız. Parola kimseyle paylaşılmaz, depoya konmaz.

```bash
keytool -genkeypair -v -keystore ~/alwrite-upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

`keytool` Android Studio ile gelir: `/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/keytool`. Dosyayı ve parolayı parola yöneticinizde yedekleyin. Asıl imza anahtarını Google saklar (Play App Signing); yükleme anahtarı kaybolursa Console'dan sıfırlanabilir.

## 2. GitHub gizli değerleri

Depoda **Settings → Secrets and variables → Actions → New repository secret**:

| Ad | Değer |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | `base64 -i ~/alwrite-upload.jks` çıktısı |
| `ANDROID_KEYSTORE_PASSWORD` | anahtar deposunun parolası |
| `ANDROID_KEY_ALIAS` | `upload` |
| `ANDROID_KEY_PASSWORD` | anahtarın parolası; depo parolasıyla aynıysa boş bırakın |

Anahtar yalnızca sürüm etiketlerinde ve elle başlatılan çalıştırmalarda kullanılır, pull request'ler onu görmez. Gizli değerler yoksa paketler hata ayıklama anahtarıyla imzalanır: denenebilir ama Play kabul etmez.

## 3. Paketi alma

Etiket gönderilince ya da **Actions → Android app → Run workflow** ile çalışan iş, `alwrite-android` adıyla iki dosya bırakır. Play'e `.aab` yüklenir; `.apk` doğrudan telefona kurup denemek içindir. Gizli değerler yokken her çalıştırma başka bir hata ayıklama anahtarı üretir; yeni APK'yı kurmadan önce eskisini kaldırmak gerekir.

Sürüm kodu `package.json` sürümünden gelir: `ana × 1000000 + ara × 1000 + düzeltme`, yani 0.2.0 için 2000. Play aynı kodu iki kez almaz; her yükleme için sürümü yükseltin.

## 4. Play Console

1. **Create app**: ad `alwrite: DOCX, DOC, ODT aç`, varsayılan dil Türkçe ya da İngilizce, tür *App*, ücret *Free*. Ücretsiz bir uygulama sonradan ücretli yapılamaz. İlk yüklemeyle `com.alorak.alwrite` kimliği kalıcı olur.
2. **App content** bildirimleri:

| Bölüm | Yanıt |
| --- | --- |
| Privacy policy | `https://github.com/alorak/alwrite/blob/main/PRIVACY.md` |
| Ads | Yok |
| App access | Bütün işlevler özel erişim olmadan kullanılabilir. Not: "The optional AI assistant needs the user's own API key; everything else works without it." |
| Content rating | Anketi doldurun; tür *Utility, Productivity, Communication, or Other*. Şiddet, cinsellik, kumar, kullanıcılar arası iletişim, konum paylaşımı yok |
| Target audience | 18 ve üzeri önerilir; 13 yaş altını seçmek ek kurallar getirir |
| Data safety | Aşağıda |
| Government, financial, health | Hiçbiri değil |

3. **Store presence → Main store listing**: metinler `store/tr-TR` ve `store/en-US` içinde, simge `store/icon.png`, öne çıkan görsel (`feature.png`), telefon (`phone-*.png`) ve tablet (`tablet-*.png`, 7 ve 10 inç alanlarının ikisine de) ekran görüntüleri aynı klasörlerde. Kategori *Productivity*. İletişim e-postası herkese görünür; bunun için ayrı bir adres seçebilirsiniz. Kişisel hesaplarda yasal ad ve ülke de görünür.
4. **Testing → Internal testing**: `.aab` dosyasını yükleyin, kendinizi testçi ekleyin, telefonunuzda deneyin.
5. Hesabınız **kişisel** ve **13 Kasım 2023'ten sonra** açıldıysa: **Closed testing** ile en az 12 testçi 14 gün kesintisiz katılmış olmalı, ardından panodan **Apply for production** istenir. Eski ve kurumsal hesaplarda bu adım yoktur.
6. **Production → Create new release**: aynı paketi seçin, ülkeleri belirleyin, incelemeye gönderin.

## Veri güvenliği formu

Google'ın tanımında "toplama", verinin cihazdan çıkarılmasıdır; cihazda işlenen veri sayılmaz. alwrite'ta geliştiriciye hiçbir veri gelmez. Asistan ise kullanıcının isteğiyle, kullanıcının kendi hesabıyla seçtiği hizmete belge metni gönderir.

Tartışmaya yer bırakmayan yanıt bunu beyan etmektir:

| Soru | Yanıt |
| --- | --- |
| Does your app collect or share any of the required user data types? | Yes |
| Is all of the user data collected by your app encrypted in transit? | Yes. Kullanıcı kendi sunucusu için `http://` adresi girerse şifreleme olmaz; varsayılan hizmetlerin hepsi `https` kullanır |
| Do you provide a way for users to request that their data is deleted? | No. Geliştiricide silinecek veri yoktur |
| Account creation | My app does not allow users to create an account |
| Veri türleri | **Files and docs**, **Other in-app messages** (asistana yazılanlar) |
| Collected / Shared | Collected. *Shared* işaretlenmez: aktarımı kullanıcı kendi başlatır ve bekler |
| Processed ephemerally | No |
| Required or optional | Users can choose whether this data is collected |
| Purpose | App functionality |

Form sizin beyanınızdır; göndermeden önce [tanımları](https://support.google.com/googleplay/android-developer/answer/10787469) okuyup katıldığınızdan emin olun.

## Yaklaşan tarihler

- 1 Şubat 2027: 16 KB bellek sayfası desteği olmayan güncellemeler yayımlanamaz. Paketlerimiz uygundur; `scripts/check-android.sh` her derlemede denetler.
- Ağustos 2027: hedef API 37 olmalı. Bu düzeyde evdeki bir sunucuya bağlanmak ayrı bir izin ister; `src-tauri/gen/android/app/build.gradle.kts` içindeki nota bakın.

## Kaynaklar

[Hedef API](https://support.google.com/googleplay/android-developer/answer/11926878) · [16 KB sayfalar](https://developer.android.com/guide/practices/page-sizes) · [Yeni kişisel hesaplarda test](https://support.google.com/googleplay/android-developer/answer/14151465) · [Uygulama oluşturma](https://support.google.com/googleplay/android-developer/answer/9859152) · [İmza](https://support.google.com/googleplay/android-developer/answer/9842756) · [Bildirimler](https://support.google.com/googleplay/android-developer/answer/9859455) · [Veri güvenliği](https://support.google.com/googleplay/android-developer/answer/10787469) · [Görseller](https://support.google.com/googleplay/android-developer/answer/9866151) · [Hesapta görünen bilgiler](https://support.google.com/googleplay/android-developer/answer/13628312) · [Yapay zekâ içeriği](https://support.google.com/googleplay/android-developer/answer/13985936)
