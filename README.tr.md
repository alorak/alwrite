<p align="center">
  <img src="src-tauri/icons/icon.svg" width="96" alt="alwrite simgesi">
</p>

<h1 align="center">alwrite</h1>

<p align="center"><a href="README.md">English</a> · <b>Türkçe</b></p>

<p align="center">
  macOS, Windows, Linux ve Android'de <b>DOCX</b>, <b>DOC</b> ve <b>ODT</b> belgelerini açar ve düzenler.<br>
  Microsoft Office ya da LibreOffice gerekmez. Belgeleriniz cihazınızda kalır.
</p>

<p align="center">
  <img src="docs/images/editor.tr.png" width="860" alt="alwrite'ta açık bir rapor: başlıklar, grafik, izlenen bir değişiklik ve yorumlar">
</p>

## Özellikler

- Word'deki gibi gerçek sayfalar: üst ve alt bilgi, dipnot, tablo, resim, grafik, sayfa numarası
- Yorumlar ve izlenen değişiklikler sayfanın yanında: yorum yazıp yanıtlayın, değişiklikleri kabul ya da reddedin, yazdıklarınızı izletin
- Sütundan yüzeye, ağaç haritasına ve şelaleye grafikler, verileri değiştirilebilir; satır numaraları ve yazı efektleri
- Belge düzenlemeye hazır açılır. Okumak için **Görüntüle** modu vardır, istenirse varsayılan yapılır
- Sekmelerde birden çok belge, başlıklar bölmesi, arama, yakınlaştırma, sayfa yapısı, sütunlar, sayfa kenarlığı, yazdırma ve PDF olarak dışa aktarma
- Belgenin ya da seçimin sözcük ve karakter sayısı; simgeler ve özel karakterler
- DOCX aynı dosyaya kaydedilir, ODT istenirse ODT kalır
- Çökme sonrası kaydedilmemiş işi kurtarır
- İsteğe bağlı **yapay zekâ asistanı**: değişiklik önerir, her birini siz onaylar ya da reddedersiniz
- Açık ve koyu tema, Türkçe ve İngilizce arayüz

<p align="center">
  <img src="docs/images/tabs.tr.png" width="860" alt="Koyu temada sekmelerde dört belge: DOCX, DOC ve öndeki ODT">
</p>

## Kurulum

Paketi [Releases](https://github.com/alorak/alwrite/releases) sayfasından indirin.

| Sistem | Paket | İlk açılış |
| --- | --- | --- |
| **macOS** 14+, Apple Silicon ve Intel | `.dmg` | Apple onaylı değildir: **Sistem Ayarları → Gizlilik ve Güvenlik → Yine de Aç** |
| **Windows** 10/11 x64 | `-setup.exe` | İmzasızdır, SmartScreen uyarabilir: **Ek bilgi → Yine de çalıştır** |
| **Ubuntu** 24.04+, **Debian** 13+, x86_64 | `.deb` | `sudo apt install ./alwrite_*_amd64.deb` |

**Android** 8 ve üzeri telefon ve tabletler: Google Play için hazırlanıyor. O zamana kadar [Android app](https://github.com/alorak/alwrite/actions/workflows/android.yml) işinin her çalışmasında denemelik, test anahtarıyla imzalı bir APK bulunur.

## Dosya biçimleri

| Biçim | Açma | Kaydetme |
| --- | --- | --- |
| **DOCX** (DOCM, DOTX, DOTM) | Evet | Aynı dosyaya |
| **ODT** | Evet | DOCX (önerilir) ya da ODT; alwrite ilk seferde sorar |
| **DOC** (Word 97–2003) | Evet | Yeni bir DOCX olarak; eski dosya hiç değişmez |

DOC ve ODT dosyaları açılırken dönüştürülür. Metin, stiller, listeler, tablolar, resimler, notlar, üst ve alt bilgiler, sayfa düzeni, yorumlar ve izlenen değişiklikler taşınır. Çizim şekilleri taşınmaz, denklemler metne dönüşür; belgede varsa alwrite bunu söyler. Word 6/95 dosyaları düz metin olarak açılır.

Parolayla kilitli belgeler parolasıyla açılır ve aynı parolayla kaydedilir. Parola koymak, değiştirmek ve kaldırmak da mümkündür. Bozuk dosyaların kurtarılabilen kısmı açılır; kaydedince yeni bir dosya oluşur.

## Yapay zekâ asistanı

Asistan, **Ayarlar**'da bir sağlayıcı seçene kadar kapalıdır: Claude, Gemini ya da Ollama ve LM Studio gibi yerel olanlar dahil OpenAI protokolünü konuşan herhangi bir sunucu. Kendi API anahtarınızı kullanırsınız. Anahtar bilgisayarınızda, yalnızca kendi kullanıcı hesabınızın okuyabildiği bir dosyada, Android'de uygulamanın özel alanında durur.

Mesaj gönderdiğinizde açık belgenin metni seçtiğiniz sağlayıcıya gider. Asistan kullanılmadıkça alwrite hiçbir ağ bağlantısı kurmaz. Ayrıntısı [gizlilik politikasında](PRIVACY.tr.md).

## Kısayollar

Windows ve Linux'ta <kbd>⌘</kbd> yerine <kbd>Ctrl</kbd> kullanın.

| İşlem | Kısayol |
| --- | --- |
| Yeni, aç, kapat | <kbd>⌘N</kbd> <kbd>⌘O</kbd> <kbd>⌘W</kbd> |
| Kaydet, farklı kaydet | <kbd>⌘S</kbd> <kbd>⇧⌘S</kbd> |
| Bul, yazdır | <kbd>⌘F</kbd> <kbd>⌘P</kbd> |
| PDF olarak dışa aktar | <kbd>⇧⌘P</kbd> |
| Düzenleme ve görüntüleme arasında geçiş | <kbd>⇧⌘E</kbd> |
| Yakınlaştır, uzaklaştır, gerçek boyut | <kbd>⌘+</kbd> <kbd>⌘-</kbd> <kbd>⌘0</kbd> |

## Geliştirme

Node.js 24, Rust ve [Tauri önkoşulları](https://v2.tauri.app/start/prerequisites/) gerekir.

```bash
npm ci
npm run dev
```

Ayrıntılar: [mimari](docs/mimari.md), [geliştirme ve sürüm çıkarma](docs/gelistirme.md), [Google Play](docs/google-play.md).

## Lisans

[MIT](LICENSE). Düzenleyici [docx-editor.dev](https://www.docx-editor.dev) (Apache-2.0). Kullanılan bütün bileşenler **Yardım → Hakkında → Lisanslar** bölümündedir.
