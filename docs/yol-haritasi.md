# Yol haritası

Word ile karşılaştırma, 26 Aralık 2026. Kaynaklar: Microsoft'un [özellik tablosu](https://support.microsoft.com/en-us/word/word-features-comparison-word-for-the-web-vs-desktop), düzenleme motorunun [uyumluluk sayfası](https://www.docx-editor.dev/docx-compatibility) ve alwrite'ta açılan örnek belgeler.

Amaç Word'ün tamamı değil: başka bir ofis programı olmadan her belgeyi **doğru görmek** ve **rahatça düzenlemek**. Sıralama buna göre.

## Bugünkü durum

| Alan | Var | Eksik |
| --- | --- | --- |
| Dosya | DOCX, DOC, ODT; parolalı, korumalı ve bozuk belgeler; parola koyma ve kaldırma; PDF; son belgeler; kurtarma | Şablonlar, RTF, düz metin |
| Yazı | Yazı tipi, boyut, renk, bağlantı, biçim boyacısı, yazı efektleri, simgeler | Yazım denetimi, gizli yazı |
| Paragraf | Stiller, listeler, girinti, aralık | Stil oluşturup değiştirmek, heceleme |
| Sayfa | Boyut, kenar boşluğu, bölüm sonu, üst ve alt bilgi, filigran, satır numaraları, sütunlar, sayfa kenarlığı | Farklı genişlikte sütun, resimli kenarlık |
| Nesne | Tablo, resim, metin kutusu, denklem gösterimi, grafikler ve verileri | Yeni grafik ve denklem ekleme, SmartArt ve şekil düzenleme |
| Başvuru | İçindekiler, dipnot, son not, yer imi | Resim ve tablo yazısı, çapraz başvuru, kaynakça, dizin |
| İnceleme | Yorumlar, değişiklik izleme, kabul ve ret, yapay zekâ önerileri, sözcük sayısı | Belge karşılaştırma |
| Posta | – | Adres mektup birleştirme, zarf ve etiket |
| Ortak çalışma | – | Aynı anda düzenleme, sürüm geçmişi |

Görünmeyen parçalar dosyada durur ve kaydedince kaybolmaz.

## Motorun ücretli paketi

Yorum, değişiklik izleme, grafik çizimi, yazım denetimi ve heceleme motorun ücretli paketindedir: ayda 500 dolar, tek ürün için. Koşulları açık kaynaklı bir uygulamaya uymuyor görünüyor; kesin yanıtı satıcı verir. Öneri: **bu paketi kullanmamak**.

Motorun açık lisanslı (Apache-2.0) kısmında yazım denetimi, heceleme, inceleme ve çizim için bağlantı noktaları var. Bunlara kendi modüllerimizi yazabiliriz. Ücretli paketin kodu, kaynağı görülebilse de örnek alınmaz.

## Aşamalar

Büyüklük: K küçük, O orta, B büyük.

### 1. Belgede ne varsa görünsün (bitti)

| İş | Büyüklük | Not |
| --- | --- | --- |
| ✓ Grafikleri çizmek | O | Yüzey grafikleri ve yeni türler (ağaç haritası, şelale) dahil; verileri değiştirilebilir. Harita türü çizilmez |
| ✓ Yorumları yan bölmede göstermek | O | Yazar, tarih, yanıtlar; tıklayınca yerine gider |
| ✓ Silinen metni göstermek | O | İzlenen değişiklikler görünür ya da son hâli görünür |
| ✓ DOC ve ODT'deki yorum ve değişiklikler | O | Dönüştürürken taşınır |
| ✓ Satır numaraları ve yazı efektleri | K | Hukuk ve tez belgelerinde geçer |

### 2. Günlük yazım (bitti)

| İş | Büyüklük | Not |
| --- | --- | --- |
| ✓ Sözcük ve karakter sayısı | K | Seçim için de |
| ✓ Simge ve özel karakter ekleme | K | |
| ✓ Sütun sayısı ve sayfa kenarlığı | K | |
| ✓ Parola koymak ve kaldırmak | K | DOCX ve ODT |

### 3. Tez ve rapor

| İş | Büyüklük | Not |
| --- | --- | --- |
| Resim ve tablo yazıları, bunların dizini | O | "Tablo 3" kendiliğinden numaralanır |
| Çapraz başvuru | O | "bkz. Tablo 3" |
| Stil oluşturmak ve değiştirmek | O | |
| Denklem ekleme ve düzenleme | O | |
| Heceleme | O | Sözlük lisansları denetlenmeli |
| Kaynakça ve atıf | B | Word'ün kaynak listesiyle uyumlu |

### 4. Birlikte inceleme

| İş | Büyüklük | Not |
| --- | --- | --- |
| ✓ Yorum yazmak, yanıtlamak, çözmek | O | |
| ✓ Değişiklikleri kabul ve reddetmek | O | |
| ✓ Yazarken değişiklikleri izlemek | B | |
| İki belgeyi karşılaştırmak | B | |

### 5. Uzun vade

Şimdilik istenmiyor, ileride yeniden bakılacak.

| İş | Büyüklük | Not |
| --- | --- | --- |
| Yazım denetimi | O | Sistemin sözlüğüyle. Türkçe desteği üç sistemde ayrı ayrı denenmeli |
| Yeni belge şablonları | K | Mektup, özgeçmiş, tutanak |

### 6. İstek gelirse

Adres mektup birleştirme, SmartArt ve şekil düzenleme, RTF, dizin, sürüm geçmişi.

## Yapılmayacaklar

- **Makro çalıştırmak:** güvenlik riski. Makrolar dosyada korunur.
- **Aynı anda ortak düzenleme:** sunucu ister; alwrite yerel kalır.
- **ActiveX, imza satırı, gömülü ses ve video:** kullanımı az, bakımı ağır.

## Her aşamada

- Dosyayı bozmamak her özellikten önce gelir: örnek belgeler açılıp kaydedilerek karşılaştırılır.
- macOS'ta denenen, Windows ve Linux'ta da denenir.
- Android düzeltmeleri masaüstündeki aşamadan sonra gelir.
