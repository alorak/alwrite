# Mimari

alwrite, belgeyi Word gibi sayfa sayfa gösteren ve gerektiğinde düzenleyen bir Tauri uygulamasıdır. Hedefi, bir ofis paketi kurmadan DOCX, DOC ve ODT açabilmektir.

## Temel kararlar

| Karar | Gerekçe |
| --- | --- |
| Sayfa düzeni ve düzenleme için `@docx-editor.dev` 2.46.0 | Word'ün sayfa düzenini tarayıcıda kuran, Apache-2.0 lisanslı bir motor. Sürüm sabittir, çünkü bazı iç işaretlerine dayanıyoruz (aşağıda) |
| Tek düzenleme biçimi DOCX | DOC ve ODT açılırken DOCX'e çevrilir. Böylece tek bir düzenleyici, tek bir kaydetme yolu vardır |
| Dönüştürücüler TypeScript, dış program yok | LibreOffice istememek işin amacı. Aynı kod bütün sistemlerde ve testlerde çalışır |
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

- `compat.ts`: motorun takıldığı DOCX dosyalarını açarken düzeltir, kaydederken geri alır: Türkçe Word'ün stil kimlikleri (`Balk1` → `Heading1`), dosyada olmayan parçalara bağlantılar, boş üst/alt bilgi, Mac için Word'ün `mv:*` ipuçları.
- `protection.ts`: Word'de belge korunup bazı bölümleri herkese açık bırakılabilir. Motor bunu bilmez; belge açıkken korunan yerler kilitli içerik denetimine sarılır, kaydederken özgün koruma geri konur. Parola hiçbir zaman aşılmaz.
- `crypto.ts`: parolalı belgeler. DOCX [MS-OFFCRYPTO], DOC (RC4) ve ODT (AES) okunur; DOCX ve ODT aynı parolayla AES-256 ile geri yazılır. Taslaklar da şifrelidir. Parola yalnızca belge açıkken bellekte durur. Bilinmeyenler: ODT'de Blowfish, DOC'ta XOR.
- `recover.ts`: kesik ZIP, eksik parça, bozuk XML, DTD ve 90 düzeyden derin iç içelik. Kurtarılan belge özgün dosyanın üzerine yazılmaz. Motor yine de açamazsa belge kendi okuyucumuzla baştan yazılır (`rebuildDocx`).
- `scripts/patch-editor.mjs`: `npm install` sonrasında motorda Word'den ayrılan yerleri düzeltir. Motorun sürümü değişip kod uymazsa kurulum durur.
- `doc-read.ts`: Word 97–2003 ikili biçimi [MS-DOC]. Kutusu `ole.ts`, çizimleri `escher.ts`. Uzun satır özellikleri ayrı `Data` akışındadır.
- `doc-old.ts`: Word 6/95 dosyalarından yalnızca metin.
- DOC ve ODT'de yorumlar ve izlenen değişiklikler modeldeki `Comment` ve `Tracked` ile taşınır.
- Satır numaraları ODT'de belgenin tek ayarıdır. Bölümler arasındaki fark, numarasız ya da baştan sayan paragraflarla yazılır; aralık ve uzaklık numaralı ilk bölümden alınır.
- Bozuk dosya uygulamayı düşürmez: isteğe bağlı parçalar `optional()` içinde okunur, kalan hatalar `FormatError` olur.

## Ön yüz (`src/`)

| Dosya | Görev |
| --- | --- |
| `documents.ts` | Açık belgeler, kaydetme, taslaklar, "başka program değiştirdi" sorusu |
| `actions.ts` | Menü, kısayol ve düğmelerin ortak eylemleri |
| `platform.ts` | Rust ile konuşan tek dosya; tarayıcıda da çalışan karşılıkları vardır |
| `android.ts` | Düzenleyicinin dokunmatik ekran ve ekran klavyesiyle çalışması için gerekenler |
| `components/DocumentView.tsx` | Bir belgenin düzenleyicisi, araç çubuğu ve bölmeleri |
| `components/PrintView.tsx` | Yazdırma ve PDF |
| `components/ReviewPane.tsx`, `review.ts`, `tracking.ts` | Yorumlar ve izlenen değişiklikler |
| `line-numbers.ts`, `effects.ts` | Satır numaraları ve yazı efektleri |
| `sections.ts`, `word-count.ts` | Sütunlar ve sayfa kenarlığı; sözcük sayısı |
| `charts/` | Grafikler |
| `page-breaks.ts` | WebKit'in sayfa sonu karakterini kutu olarak çizmesini önleyen boş yazı tipi |
| `styles.css` | alpdf'in tasarım dili; roller `--al-*`, motorunkiler `--doc-*` |

### Grafikler, yorumlar ve değişiklikler

Motorun ücretsiz sürümü bunları dosyada korur ama göstermez. Açık lisanslı kısmındaki bağlantı noktalarına kendi modüllerimiz takılıdır; ücretli paket kullanılmaz ve örnek alınmaz.

- **Grafikler.** `read.ts` dosyada kayıtlı değerleri okur, `draw.ts` bunları şekil ve yazıya çevirir, `format.ts` sayı biçimlerini uygular, `index.ts` sonucu motora verir. Motor çizimi kırpmaz; eksenin dışında kalan kısmı `draw.ts` keser. Yüzeyler `surface.ts`, yeni Word grafikleri (`chartex`) `read-new.ts` ve `tree.ts` içindedir. Calibri yazıların genişliği `widths.ts`'ten gelir (`scripts/chart-widths.py`): motor yazı tipini sonradan ve başka bir adla yükler, sistemde Calibri de olmayabilir.
- **Yorumlar ve değişiklikler.** Motor listeyi her tuşta ister. `review.ts` belge ağacının değişmeyen parçalarının aynı nesne kalmasına dayanır: işaretli paragraflara dokunulmadıysa önceki yanıtı verir. Metin kutuları dosyada iki kez durduğundan eski Word için olan kopya sayılmaz.
- İzleme açıkken düzenleyici motorun öneri kipinde çalışır; ad bir kez sorulur. Belge izleme istiyor ve ad yoksa uyarı çıkar. Yazdırma ve PDF ekranda görünen hâli verir.
- **Satır numaraları.** Motor çizmez. `line-numbers.ts` hazır sayfa düzeninden sayar ve sayıyı satıra `data-line-number` olarak yazar; görüntü CSS'ten gelir, metne girmez. Word ilk sayının bir eksiğini saklar.
- **Yazı efektleri.** `effects.ts` motorun okuma ve çizme yerine `patch-editor.mjs` ile takılır. Yansıma WebKit'in PDF'inde siyah kutuya dönüştüğü için kâğıtta ters çevrilmiş harflerle çizilir. Bulanık gölge ve parlama, Chromium'un (Windows, Android) PDF'inde macOS Önizleme'de dolu kutu göründüğü için harflerin arkasına resim olarak konur.
- **Sütunlar ve sayfa kenarlığı.** Motor ikisini de çizer ama değiştirmez. `sections.ts`, motorun bölüm komutuna `patch-editor.mjs` ile eklenen `section` alanını kullanır; satır numaraları da oradan yazılır. Sütunlar imlecin bölümüne, kenarlık bütün belgeye uygulanır.
- **Sözcük sayısı.** `word-count.ts` Word gibi boşluklardan böler, izlenerek silinen metni saymaz. Ağacın değişmeyen paragrafları yeniden sayılmaz.

### Yazdırma ve PDF

Motorun ücretsiz sürümünde yazdırma yoktur. Belge gizli ikinci bir düzenleyicide açılır, `data-docx-layout-pending` işareti kalkana kadar beklenir, sayfalar tek tek kopyalanır ve yalnızca bu kopyalar basılır. Kopya, kâğıttan 1 px kısadır; yoksa yuvarlama her sayfadan sonra boş sayfa üretir. macOS'ta `WKWebView` yazdırması Rust'tan başlatılır, diğerlerinde `window.print()` kullanılır.

PDF aynı kopyalardan üretilir; web görünümü pencere açmadan dosyaya "yazdırır": macOS'ta `NSPrintSaveJob`, Windows'ta `PrintToPdf`, Linux'ta GTK'nin "Print to File" yazıcısı. Dosyanın yerini Rust sorar, sayfa yalnızca adını öğrenir. PDF önce geçici klasörde oluşur, sonra hedefe yazılır. Kopyalarda bitişik harfler ayrılır, yoksa macOS'un PDF'inde "Defter" sözcüğü "DePer" olarak kopyalanır.

## Kabuk (`src-tauri/src/`)

| Dosya | Görev |
| --- | --- |
| `files.rs`, `files/` | Okuma, güvenli yazma, son dosyalar, taslaklar; bilgisayar ve Android ayrı |
| `ai.rs` | Sağlayıcı ayarları, anahtar, akışlı istekler |
| `menu.rs`, `language.rs` | Menü ve sistem dili |
| `print.rs`, `print/` | Yazdırma ve PDF |
| `native.rs` | Android'de Kotlin tarafına giden yol |
| `links.rs` | Yalnızca `http`, `https` ve `mailto` bağlantılarını dışarıda açar |

- Sayfa dosya yolu bilmez ve isteyemez; Rust'ın verdiği numaralarla çalışır.
- Kaydetme önce aynı klasörde yeni bir dosyaya yazar, sonra yerine koyar. Yarım kalmış dosya oluşmaz.
- Dosya açıldıktan sonra başka bir program değiştirdiyse üzerine yazmadan önce sorulur.
- Kaydedilmemiş iş 20 saniye sonra taslak olarak saklanır ve çökmeden sonra geri sunulur.

## Android

Sayfa, dönüştürücüler ve asistan bilgisayardakiyle aynıdır. `lib.rs` iki ayrı başlangıç kurar: menü, pencere ve tek kopya işleri yalnızca bilgisayarda derlenir. Android projesi `src-tauri/gen/android` içindedir; bir kez üretilmiş, sonra elle değiştirilmiştir.

- **Dosyalar.** Android'de yol yoktur. Diğer uygulamalar `content://` adresleri verir ve okuma, bazen yazma hakkını ödünç bırakır. Adresleri yalnızca `files/android.rs` bilir, sayfa yine numara görür. Baytlar uygulamanın önbelleğindeki geçici bir dosyayla `DocumentsPlugin.kt`'ye geçer.
- **Kaydetme.** Hedef dosya yerinde yazılır, çünkü yeni dosyayı yerine koymanın yolu yoktur. Bu yüzden önce taslak saklanır. Yazma hakkı yoksa (çoğu e-posta eki) yer sorulur. Değişiklik denetimi yalnızca cihazın kendi depolamasında yapılır; bulut uygulamaları saati sonradan düzeltir ve boşuna uyarı çıkarırdı.
- **Son dosyalar.** Listeye yalnızca hakkı kalıcı olan dosyalar girer; listeden düşenin hakkı geri verilir.
- **Tek pencere.** `launchMode="singleTask"`: dışarıdan gelen belge açık uygulamada sekme olur.
- **Arka planda kapanma.** Uygulama ekrandan çıkarken taslaklar ve açık dosyaların listesi (`session.json`) yazılır. Android uygulamayı bitirip geri getirirse belgeler kaydedilmemiş değişiklikleriyle, sormadan geri gelir. Uygulama başka yoldan kapandıysa taslaklar masaüstündeki gibi sorulur.
- **PDF.** `WebView`'ın yazdırma bağdaştırıcısı doğrudan sürülür ve bir dosyaya yazar. Gereken iki sınıfın kurucuları SDK'da gizlidir, bu yüzden `PdfPrint.kt` `android.print` paketindedir.
- **Klavye.** Motor, yazılanı bir kare sonra çizer; ekran klavyesi ise hemen okur ve sözcükleri bozar. `android.ts` çizimi aynı olayın içinde bitirir. Metin dışına dokunmak klavyeyi açmaz, uzun basış Android'in kendi seçim menüsünü açar.
- **Yazı boyu.** Web görünümü 8 pikselden küçük yazıyı büyütür; sayfanın tamamı telefona sığdığında satırlar hesaplanandan geniş çizilir ve imleç kayardı. `MainActivity.kt` bu alt sınırı ve sistemin yazı ölçeğini kapatır.
- **Bayt aktarımı.** Android'in web görünümü istek gövdesini uygulamaya vermez; belgeler sayfadan base64 olarak gider.
- **Asistan.** Sertifikalar uygulamanın içindedir (`webpki-root-certs`). Anahtarlar özel alanda durur; `allowBackup` kapalı ve `data_extraction_rules.xml` her şeyi dışarıda bırakır.

## Yapay zekâ asistanı (`src/ai/`)

Asistan belgeyi değiştirmez, öneri yapar. Model bir araç çağrısıyla değişiklik listesi döndürür, `edits.ts` bunları doğrular, `diff.ts` farkı gösterir. Kabul edilenler tek bir geri alma adımı olarak uygulanır. Kararlar bir sonraki mesajda modele bildirilir.

- Konuşma geçmişi yalnızca eklenerek büyür. Önbellek ve düşünme blokları için gereklidir.
- Varsayılan model `claude-opus-5-6`'dır ve Ayarlar'dan değişir.
- Anahtar, sağlayıcı ve sunucu adresiyle birlikte saklanır. Adres değişirse eski anahtar yeni adrese gitmez.

## Bilinen sınırlar

- DOC ve ODT'den çizim şekilleri, WordArt ve karakter aralığı taşınmaz.
- ODT'ye kaydederken Word 2010'un yazı efektleri (parlama, yansıma, geçişli dolgu) kaybolur; dış çizgi, gölge, kabartma ve oyma kalır.
- Harita grafikleri çizilmez.
- Bol resimli belgeler çok bellek kullanır (altı büyük belgede 2,7 GB ölçüldü).
- Pencereye bırakılan dosyanın yolu bilinmez, bu yüzden Kaydet yer sorar.
- Kendini güncelleme yoktur; Android'de Play günceller.
- Android'de uzun belgeler çok bellek ister (97 sayfalık metin açıkken sayfa süreci 520 MB ölçüldü).
