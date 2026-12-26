# alwrite gizlilik politikası

[English](PRIVACY.md) · **Türkçe**

Android, macOS, Windows ve Linux'taki alwrite (`com.alorak.alwrite`) uygulaması için geçerlidir. Yürürlük tarihi: 26 Aralık 2026.

**Kısaca:** alwrite'ta hesap, reklam ve kullanım ölçümü yoktur; geliştiricisine senden hiçbir şey ulaşmaz. Belgelerin cihazından yalnızca yapay zekâ asistanını kurup ona bir ileti gönderirsen çıkar.

## Cihazında kalanlar

- **Belgeler.** alwrite senin seçtiğin dosyaları açar ve seçtiğin yere kaydeder. Hiçbir yere yüklemez. Google Drive gibi bir bulut hizmetinden dosya seçersen dosyayı o hizmetin kendi uygulaması, kendi gizlilik politikasına göre taşır.
- **Taslaklar.** Bir belgede kaydedilmemiş değişiklik varken alwrite, çökme sonrasında kurtarabilmek için kendi özel alanında bir kopya tutar. Belgeyi kaydettiğinde ya da değişiklikleri atarak kapattığında kopya silinir.
- **Ayarlar, son açılan dosyaların listesi ve Android'de açık dosyaların listesi.** Son açılanları uygulama içinden temizleyebilirsin.
- Girdiysen **asistanın API anahtarları.** Uygulamanın özel alanında durur ve yalnızca ait oldukları hizmete gönderilir.

Android'de bunların hiçbiri bulut yedeklerine ve yeni cihaza aktarıma girmez. Uygulamayı kaldırdığında silinirler.

## Yapay zekâ asistanı

Ayarlardan bir hizmet seçip gerekiyorsa kendi anahtarını girene kadar asistan kapalıdır. Seçenekler: Claude (Anthropic), Gemini (Google) ya da OpenAI protokolünü konuşan herhangi bir sunucu; kendi sunucun da olabilir.

Asistana ileti gönderdiğinde alwrite bu iletiyi, o ana kadarki konuşmayı ve açık belgenin metnini cihazından doğrudan seçtiğin hizmete gönderir. Bunlar geliştiricinin herhangi bir sunucusundan geçmez. Model listesini yüklediğinde hizmete yalnızca anahtarın gider. Kendi sunucun için `http://` ile başlayan bir adres girmediğin sürece bağlantı şifrelidir. Hizmetin verilerle ne yapacağını kendi koşulları ve oradaki hesabın belirler:

- [Anthropic](https://www.anthropic.com/legal/privacy)
- [Google](https://policies.google.com/privacy)
- diğer durumlarda girdiğin sunucuyu işleten

Asistanı istediğin zaman ayarlardan kapatabilir, anahtarı silebilirsin.

## Yanıt bildirme

Asistanın bir yanıtını bildirmek istediğinde alwrite tarayıcını ya da e-posta uygulamanı açar; bildirimi orada kendin yazarsın. Yanıt metni bildirime eklenmez ve sen göndermeden hiçbir şey gitmez.

## Android'deki izinler

alwrite'ın tek izni internet erişimidir ve bunu yalnızca asistan kullanır. Depolama alanının tümünü değil, yalnızca açtığın dosyaları okur.

## Çocuklar

alwrite çocuklara yönelik değildir ve hiç kimseden bilerek veri toplamaz.

## Değişiklikler ve iletişim

Politikadaki değişiklikler bu sayfada yayımlanır; [geçmişinde](https://github.com/alorak/alwrite/commits/main/PRIVACY.tr.md) bütün sürümleri görülür. Soruların için [GitHub'da bir konu aç](https://github.com/alorak/alwrite/issues) (herkese açıktır) ya da uygulamanın Google Play sayfasındaki geliştirici iletişim adresine yaz.
