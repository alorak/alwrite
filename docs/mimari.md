# Mimari

alwrite, belgeyi Word gibi sayfa sayfa gösteren ve gerektiğinde düzenleyen bir Tauri uygulamasıdır. Hedefi, bir ofis paketi kurmadan DOCX, DOC ve ODT açabilmektir.

## Temel kararlar

| Karar | Gerekçe |
| --- | --- |
| Sayfa düzeni ve düzenleme için `@docx-editor.dev` 2.46.0 | Word'ün sayfa düzenini tarayıcıda kuran, Apache-2.0 lisanslı bir motor. Sürüm sabittir, çünkü bazı iç işaretlerine dayanıyoruz (aşağıda) |
| Tek düzenleme biçimi DOCX | DOC ve ODT açılırken DOCX'e çevrilir. Böylece tek bir düzenleyici, tek bir kaydetme yolu vardır |
| Dönüştürücüler TypeScript, dış program yok | LibreOffice istememek işin amacı. Aynı kod üç sistemde ve testlerde çalışır |
| Kabuk Tauri | Sistemin kendi web görünümü kullanılır, paket küçük kalır. Yapı alpdf'ten gelir |
| Yapay zekâ istekleri Rust'tan geçer | API anahtarı sayfaya hiç inmez, sayfanın ağ erişimi kapalı kalır |

## Belgenin yolu

```
dosya ─ Rust: files.rs ─ baytlar ─ formats/index.ts ─┬─ DOCX ───────────────────────────────┐
                                                     ├─ doc-read ─┐                         ├─ düzenleyici
                                                     └─ odt-read ─┴─ model.ts ─ docx-write ─┘
kaydet: düzenleyici ─ DOCX ─┬─ aynı dosya / yeni DOCX
                            └─ docx-read ─ model.ts ─ odt-write ─ ODT
```

`src/formats/model.ts` iki yönün ortak belge modelidir. Okuyucular taşıyamadıkları şeyleri `losses` kümesine yazar; arayüz kullanıcıya bunu söyler.

- `doc-read.ts`: Word 97–2003 ikili biçimi [MS-DOC]. Kutusu `ole.ts`, çizimleri `escher.ts`. Uzun satır özellikleri ayrı `Data` akışındadır.
- `doc-old.ts`: Word 6/95 dosyalarından yalnızca metin.
- Değişiklik izleme: silinenler atılır, eklenenler kalır. Sonu silinmiş paragraf bir sonrakiyle birleşir.
- Bozuk dosya uygulamayı düşürmez: isteğe bağlı parçalar `optional()` içinde okunur, kalan hatalar `FormatError` olur.

## Ön yüz (`src/`)

| Dosya | Görev |
| --- | --- |
| `documents.ts` | Açık belgeler, kaydetme, taslaklar, "başka program değiştirdi" sorusu |
| `actions.ts` | Menü, kısayol ve düğmelerin ortak eylemleri |
| `platform.ts` | Rust ile konuşan tek dosya; tarayıcıda da çalışan karşılıkları vardır |
| `components/DocumentView.tsx` | Bir belgenin düzenleyicisi, araç çubuğu ve bölmeleri |
| `components/PrintView.tsx` | Yazdırma ve PDF |
| `page-breaks.ts` | WebKit'in sayfa sonu karakterini kutu olarak çizmesini önleyen boş yazı tipi |
| `styles.css` | alpdf'in tasarım dili; roller `--al-*`, motorunkiler `--doc-*` |

### Yazdırma ve PDF

Motorun ücretsiz sürümünde yazdırma yoktur. Belge gizli ikinci bir düzenleyicide açılır, `data-docx-layout-pending` işareti kalkana kadar beklenir, sayfalar tek tek kopyalanır ve yalnızca bu kopyalar basılır. Kopya, kâğıttan 1 px kısadır; yoksa yuvarlama her sayfadan sonra boş sayfa üretir. macOS'ta `WKWebView` yazdırması Rust'tan başlatılır, diğerlerinde `window.print()` kullanılır.

PDF aynı kopyalardan üretilir; web görünümü pencere açmadan dosyaya "yazdırır": macOS'ta `NSPrintSaveJob`, Windows'ta `PrintToPdf`, Linux'ta GTK'nin "Print to File" yazıcısı. Dosyanın yerini Rust sorar, sayfa yalnızca adını öğrenir. PDF önce geçici klasörde oluşur, sonra hedefe yazılır. Kopyalarda bitişik harfler ayrılır, yoksa macOS'un PDF'inde "Defter" sözcüğü "DePer" olarak kopyalanır.

## Kabuk (`src-tauri/src/`)

| Dosya | Görev |
| --- | --- |
| `files.rs` | Okuma, güvenli yazma, son dosyalar, taslaklar |
| `ai.rs` | Sağlayıcı ayarları, anahtar, akışlı istekler |
| `menu.rs`, `language.rs` | Menü ve sistem dili |
| `print.rs`, `print/` | Yazdırma ve PDF |
| `links.rs` | Yalnızca `http`, `https` ve `mailto` bağlantılarını dışarıda açar |

- Sayfa dosya yolu bilmez ve isteyemez; Rust'ın verdiği numaralarla çalışır.
- Kaydetme önce aynı klasörde yeni bir dosyaya yazar, sonra yerine koyar. Yarım kalmış dosya oluşmaz.
- Dosya açıldıktan sonra başka bir program değiştirdiyse üzerine yazmadan önce sorulur.
- Kaydedilmemiş iş 20 saniye sonra taslak olarak saklanır ve çökmeden sonra geri sunulur.

## Yapay zekâ asistanı (`src/ai/`)

Asistan belgeyi değiştirmez, öneri yapar. Model bir araç çağrısıyla değişiklik listesi döndürür, `edits.ts` bunları doğrular, `diff.ts` farkı gösterir. Kabul edilenler tek bir geri alma adımı olarak uygulanır. Kararlar bir sonraki mesajda modele bildirilir.

- Konuşma geçmişi yalnızca eklenerek büyür. Önbellek ve düşünme blokları için gereklidir.
- Varsayılan model `claude-opus-5-6`'dır ve Ayarlar'dan değişir.
- Anahtar, sağlayıcı ve sunucu adresiyle birlikte saklanır. Adres değişirse eski anahtar yeni adrese gitmez.

## Bilinen sınırlar

- DOC ve ODT'den çizim şekilleri, WordArt ve karakter aralığı taşınmaz.
- Bol resimli belgeler çok bellek kullanır (altı büyük belgede 2,7 GB ölçüldü).
- Pencereye bırakılan dosyanın yolu bilinmez, bu yüzden Kaydet yer sorar.
- Kendini güncelleme yoktur.
