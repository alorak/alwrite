// Interface texts. English is the source; a missing translation is a type error.

import { useSyncExternalStore } from "react";

const en = {
  open: "Open", openFile: "Open document", newDocument: "New document", save: "Save", saveAs: "Save as…", pageSetup: "Page setup…", closeDocument: "Close document", print: "Print", settings: "Settings", more: "More",
  about: "About alwrite", close: "Close", cancel: "Cancel", untitled: "Untitled", pages: "Pages", loading: "Opening document…", retry: "Try again",
  edit: "Edit", view: "View", modeHint: "Switch between viewing and editing", unsaved: "Unsaved changes",
  outline: "Outline", outlineEmpty: "Headings of the document appear here.", togglePane: "Show or hide the outline",
  review: "Comments and changes", reviewEmpty: "Nothing here yet. Select some text to comment on it, or track changes while you write.", showChanges: "Show deleted and added text", resolved: "Resolved", unknownAuthor: "Unknown",
  textEffects: "Text effects", letterOutline: "Outline", shadow: "Shadow", emboss: "Embossed", imprint: "Engraved", lineNumbers: "Line numbers", lineNumbersNone: "None", lineNumbersContinuous: "Continuous", lineNumbersPage: "Restart on each page", lineNumbersSection: "Restart in each section",
  trackChanges: "Track changes while writing", addComment: "Add comment", commentHint: "Select text first.", commentPlaceholder: "Write a comment…", replyPlaceholder: "Write an answer…", reply: "Answer", editComment: "Edit", deleteComment: "Delete", resolveComment: "Resolve", reopenComment: "Reopen",
  allChanges: "All changes", acceptAll: "Accept all changes", rejectAll: "Reject all changes", previousChange: "Previous change", nextChange: "Next change",
  author: "Your name", authorTitle: "What is your name?", authorHint: "It stands next to your comments and tracked changes, for everyone who opens the document.", continue: "Continue",
  changeInsert: "Added", changeDelete: "Deleted", changeReplace: "Replaced", changeMoved: "Moved", changeFormat: "Formatting changed", changeParagraph: "Paragraph break", changeTable: "Table or section",
  chartTitle: "Chart title", chartIncrease: "Increase", chartDecrease: "Decrease", chartTotal: "Total",
  zoomIn: "Zoom in", zoomOut: "Zoom out", fitWidth: "Fit page width", zoomLevel: "Zoom level", page: "Page {0} of {1}",
  welcomeEyebrow: "SIMPLE · FAST · LOCAL", welcomeTitle: "Open your document,\nstart writing.",
  welcomeText: "Read and edit DOCX, DOC and ODT files. No other office program is needed, and your documents stay on your computer.",
  welcomeDrop: "You can also drop files here", recent: "Recent documents", clearRecent: "Clear list", missing: "The file is no longer there: {0}", dropHere: "Drop to open",
  find: "Find", findPlaceholder: "Search in document", replacePlaceholder: "Replace with", replace: "Replace", replaceAll: "Replace all", matchCase: "Match case", wholeWord: "Whole words",
  matches: "{0} of {1}", noMatches: "No matches", previous: "Previous", next: "Next", replaced: "{0} matches replaced",
  saved: "Saved: {0}", saveFailed: "Could not save: {0}", openFailed: "Could not open {0}: {1}",
  errorPassword: "The document is password protected.", errorEncryption: "It is locked with a kind of encryption alwrite does not know. Remove the password in the program it was made with.",
  openDocuments: "Open documents", documentCount: "{0} documents",
  wordCount: "Word count", pageCount: "Pages", words: "Words", characters: "Characters (with spaces)", charactersNoSpaces: "Characters (no spaces)", paragraphs: "Paragraphs", selection: "Selection", wholeDocument: "Document", countWords: "{0} words", countCharacters: "{0} characters", wordCountHint: "Tables, text boxes, footnotes and endnotes count, headers and footers do not. Neither does text deleted with changes tracked.",
  symbols: "Symbols", symbolMenu: "Symbol…", symbolsHint: "Click a symbol to insert it where the caret is.", symbolInserted: "Inserted: {0}", symbolRefused: "Nothing can be inserted here.", symbolsRecent: "Used lately", symbolsCommon: "Common", symbolsCurrency: "Currency", symbolsMath: "Mathematics", symbolsArrows: "Arrows", symbolsShapes: "Shapes", symbolsGreek: "Greek letters", symbolsLetters: "Other letters",
  columns: "Columns", columnsOne: "One", columnsTwo: "Two", columnsThree: "Three", columnsLine: "Line between", pageBorder: "Page border", borderNone: "None", borderThin: "Thin line", borderThick: "Thick line", borderDouble: "Double line", borderDashed: "Dashed line",
  passwordMenu: "Set password…", passwordMenuChange: "Change or remove password…", passwordSet: "Set password", passwordChange: "Change password", passwordRemove: "Remove password", passwordNew: "New password", passwordAgain: "Password again", passwordDifferent: "The two are not the same.", passwordSetText: "The document only opens with this password, in other programs too. Nobody can recover it if it is forgotten.", passwordAdded: "The password takes effect when the document is saved.", passwordRemoved: "The password is gone once the document is saved.",
  passwordTitle: "Password needed", passwordText: "“{0}” is locked with a password.", passwordWrong: "That password does not open “{0}”. Capital letters matter.", password: "Password", showPassword: "Show the password",
  secretNotice: "This document has a password. Saving keeps the same password.",
  repairedNotice: "The file was damaged or could not be read completely. What could be saved from it is shown; saving creates a new file and leaves the original alone.",
  errorDamaged: "The file is damaged or incomplete.", errorRtf: "This is an RTF file. alwrite opens DOCX, DOC and ODT.",
  errorUnknown: "This is not a DOCX, DOC or ODT document.", errorTooLarge: "The document is too large.",
  errorEditor: "The document could not be displayed.",
  lossTitle: "Some parts of this document are not shown", lossIntro: "The original file stays as it is. Not carried over: {0}.",
  lossComments: "comments", lossChanges: "the history of tracked changes", lossObjects: "drawn shapes and embedded objects", lossEquations: "equations (shown as text)",
  lossCharts: "charts", lossImages: "some pictures", lossFormatting: "part of the formatting",
  protectedParts: "This document is protected. Only the parts its author left open can be changed.",
  protectedForms: "This document is protected. Only its form fields can be filled in.",
  protectedRead: "This document is protected and can only be read.",
  protectedPassword: "Lifting the protection takes the password of whoever set it, in the program it was made with.",
  trackedNotice: "Changes to this document are to be tracked. That needs your name; without it, what you type goes in unmarked.", enterName: "Enter name",
  stopProtection: "Remove protection", stopProtectionFailed: "The protection could not be removed: {0}",
  docNotice: "Opened from the old DOC format. Changes are saved as DOCX; the original file is kept.",
  odtSaveTitle: "How should the ODT document be saved?", odtSaveText: "DOCX keeps everything you see here. ODT keeps the original format but simplifies some details.",
  saveAsDocx: "Save as DOCX", saveAsOdt: "Keep ODT", recommended: "Recommended", odtLosses: "Saved as ODT. Not kept: {0}.",
  closeTitle: "Save the changes?", closeText: "“{0}” has unsaved changes. They will be lost if you don't save them.", dontSave: "Don't save",
  changedTitle: "The file was changed by another program", changedText: "“{0}” is different from when you opened it. Saving now replaces those changes.", overwrite: "Replace",
  readOnlyTitle: "This document cannot be saved in its place", readOnlyText: "The app that “{0}” came from does not let it be changed, or the file is gone. You can keep your version as a new document.",
  recoverTitle: "Unsaved work was recovered", recoverText: "alwrite did not close properly last time. These documents had unsaved changes:", recoverOpen: "Open recovered", recoverDiscard: "Discard",
  recoveredName: "{0} (recovered)",
  printing: "Preparing to print…", printFailed: "Could not print: {0}",
  exportPdf: "Export as PDF…", exporting: "Creating the PDF…", exported: "PDF saved: {0}", exportFailed: "The PDF could not be saved: {0}",
  settingsEyebrow: "PREFERENCES", language: "Language", system: "System", theme: "Appearance", themeLight: "Light", themeDark: "Dark",
  openMode: "Open documents for", openModeHint: "You can switch at any time with the button at the top.", general: "General", assistant: "Assistant",
  aiTitle: "Assistant", aiOpen: "Open the assistant", aiIntro: "Ask about the document or say what to change. Nothing changes until you accept it.",
  aiExampleSummary: "Summarise this document", aiExampleFix: "Fix spelling and grammar", aiExampleFormal: "Make the text more formal",
  aiPlaceholder: "Ask or describe a change…", aiSend: "Send", aiStop: "Stop", aiClear: "New conversation", aiThinking: "Thinking…", aiReading: "Reading the document…",
  aiSetup: "Set up the assistant", aiSetupText: "Choose a provider first. A model that runs on your own computer works as well.",
  aiPrivacy: "What you ask and the text of the document are sent to {0}.",
  aiApply: "Accept", aiReject: "Reject", aiApplied: "Accepted", aiRejected: "Rejected", aiApplyFailed: "Could not be applied: {0}", aiStale: "The document has changed since; ask again.",
  aiChanges: "{0} suggested changes", aiChange: "1 suggested change", aiSelection: "Selected text is included", aiViewMode: "Switched to editing to apply the change.",
  aiRefused: "The model declined this request.", aiCut: "The answer was cut off because it became too long.", aiFailed: "The assistant did not answer: {0}", aiInvalid: "The model suggested a change that cannot be read. Try again or use a more capable model.",
  aiOpReplace: "Change text", aiOpInsert: "New paragraph", aiOpDelete: "Delete paragraph", aiOpStyle: "Style", aiOpFormat: "Formatting", aiOpInsertRow: "New row", aiOpDeleteRow: "Delete row", aiOpInsertTable: "New table", aiOpDeleteTable: "Delete table",
  aiShow: "Show in the document", aiStopped: "Stopped.", aiLocal: "local", aiModelsFound: "{0} models found",
  aiProvider: "Provider", aiProviderOff: "Off", aiProviderOpenai: "OpenAI compatible (local or cloud)", aiModel: "Model", aiModelsLoad: "List models", aiKey: "API key", aiKeySaved: "A key is saved. Leave empty to keep it.",
  aiKeyOptional: "Only if the server asks for one", aiKeyRemove: "Remove key", aiBaseUrl: "Server address", aiBaseUrlHint: "Ollama: http://localhost:11434/v1 · LM Studio: http://localhost:1234/v1 · vLLM: http://localhost:8000/v1",
  aiKeyNote: "The key is stored on this computer in a file only you can read. It is sent to this address only.", aiSaved: "Settings saved",
  aiFallbackNote: "If the model declines a request for safety reasons, Anthropic may answer it with another Claude model.",
  aiReport: "Report this answer", aiReportText: "Is the answer offensive, harmful or misleading? Your report goes to the developer of alwrite. The answer is only included if you add it.", aiReportSend: "Write a report",
  privacy: "Privacy policy",
  aboutText: "Opens and edits DOCX, DOC and ODT documents on macOS, Windows and Linux.", version: "Version {0}", website: "Website", showLicenses: "Licences", licenses: "Editor: docx-editor.dev (Apache-2.0). Fonts: Carlito, Caladea, Liberation, Noto and others under their open licences.",
  browserOnly: "This works in the desktop app only.",
};

export type TextKey = keyof typeof en;

const tr: Record<TextKey, string> = {
  open: "Aç", openFile: "Belge aç", newDocument: "Yeni belge", save: "Kaydet", saveAs: "Farklı kaydet…", pageSetup: "Sayfa düzeni…", closeDocument: "Belgeyi kapat", print: "Yazdır", settings: "Ayarlar", more: "Diğer",
  about: "alwrite Hakkında", close: "Kapat", cancel: "Vazgeç", untitled: "Adsız", pages: "Sayfalar", loading: "Belge açılıyor…", retry: "Yeniden dene",
  edit: "Düzenle", view: "Görüntüle", modeHint: "Görüntüleme ve düzenleme arasında geç", unsaved: "Kaydedilmemiş değişiklik var",
  outline: "Anahat", outlineEmpty: "Belgenin başlıkları burada görünür.", togglePane: "Anahattı göster veya gizle",
  review: "Yorumlar ve değişiklikler", reviewEmpty: "Henüz bir şey yok. Yorum eklemek için metin seç ya da yazarken değişiklikleri izle.", showChanges: "Silinen ve eklenen metni göster", resolved: "Çözüldü", unknownAuthor: "Bilinmiyor",
  textEffects: "Yazı efektleri", letterOutline: "Dış çizgi", shadow: "Gölge", emboss: "Kabartma", imprint: "Oyma", lineNumbers: "Satır numaraları", lineNumbersNone: "Yok", lineNumbersContinuous: "Kesintisiz", lineNumbersPage: "Her sayfada baştan", lineNumbersSection: "Her bölümde baştan",
  trackChanges: "Yazarken değişiklikleri izle", addComment: "Yorum ekle", commentHint: "Önce metin seç.", commentPlaceholder: "Yorum yaz…", replyPlaceholder: "Yanıt yaz…", reply: "Yanıtla", editComment: "Düzenle", deleteComment: "Sil", resolveComment: "Çöz", reopenComment: "Yeniden aç",
  allChanges: "Bütün değişiklikler", acceptAll: "Bütün değişiklikleri kabul et", rejectAll: "Bütün değişiklikleri reddet", previousChange: "Önceki değişiklik", nextChange: "Sonraki değişiklik",
  author: "Adın", authorTitle: "Adın ne?", authorHint: "Yorumlarının ve izlenen değişikliklerinin yanında, belgeyi açan herkese görünür.", continue: "Devam",
  changeInsert: "Eklendi", changeDelete: "Silindi", changeReplace: "Değiştirildi", changeMoved: "Taşındı", changeFormat: "Biçimi değişti", changeParagraph: "Paragraf sonu", changeTable: "Tablo veya bölüm",
  chartTitle: "Grafik başlığı", chartIncrease: "Artış", chartDecrease: "Azalış", chartTotal: "Toplam",
  zoomIn: "Yakınlaştır", zoomOut: "Uzaklaştır", fitWidth: "Genişliğe sığdır", zoomLevel: "Yakınlaştırma", page: "Sayfa {0} / {1}",
  welcomeEyebrow: "SADE · HIZLI · YEREL", welcomeTitle: "Belgeni aç,\nyazmaya başla.",
  welcomeText: "DOCX, DOC ve ODT dosyalarını oku ve düzenle. Başka bir ofis programı gerekmez, belgelerin bilgisayarında kalır.",
  welcomeDrop: "Dosyaları buraya da sürükleyebilirsin", recent: "Son belgeler", clearRecent: "Listeyi temizle", missing: "Dosya artık yerinde değil: {0}", dropHere: "Açmak için bırak",
  find: "Bul", findPlaceholder: "Belgede ara", replacePlaceholder: "Yeni metin", replace: "Değiştir", replaceAll: "Tümünü değiştir", matchCase: "Büyük/küçük harf", wholeWord: "Tam sözcük",
  matches: "{0} / {1}", noMatches: "Sonuç yok", previous: "Önceki", next: "Sonraki", replaced: "{0} eşleşme değiştirildi",
  saved: "Kaydedildi: {0}", saveFailed: "Kaydedilemedi: {0}", openFailed: "{0} açılamadı: {1}",
  errorPassword: "Belge parola korumalı.", errorEncryption: "alwrite'ın tanımadığı bir şifrelemeyle kilitlenmiş. Parolasını oluşturulduğu programda kaldır.",
  openDocuments: "Açık belgeler", documentCount: "{0} belge",
  wordCount: "Sözcük sayısı", pageCount: "Sayfa", words: "Sözcük", characters: "Karakter (boşluklu)", charactersNoSpaces: "Karakter (boşluksuz)", paragraphs: "Paragraf", selection: "Seçim", wholeDocument: "Belge", countWords: "{0} sözcük", countCharacters: "{0} karakter", wordCountHint: "Tablolar, metin kutuları, dipnotlar ve son notlar sayılır; üst ve alt bilgiler sayılmaz. Değişiklik izlenirken silinen metin de sayılmaz.",
  symbols: "Simgeler", symbolMenu: "Simge…", symbolsHint: "İmlecin olduğu yere eklemek için bir simgeye tıkla.", symbolInserted: "Eklendi: {0}", symbolRefused: "Buraya bir şey eklenemiyor.", symbolsRecent: "Son kullanılanlar", symbolsCommon: "Sık kullanılanlar", symbolsCurrency: "Para birimleri", symbolsMath: "Matematik", symbolsArrows: "Oklar", symbolsShapes: "Şekiller", symbolsGreek: "Yunan harfleri", symbolsLetters: "Diğer harfler",
  columns: "Sütunlar", columnsOne: "Bir", columnsTwo: "İki", columnsThree: "Üç", columnsLine: "Araya çizgi", pageBorder: "Sayfa kenarlığı", borderNone: "Yok", borderThin: "İnce çizgi", borderThick: "Kalın çizgi", borderDouble: "Çift çizgi", borderDashed: "Kesikli çizgi",
  passwordMenu: "Parola koy…", passwordMenuChange: "Parolayı değiştir veya kaldır…", passwordSet: "Parola koy", passwordChange: "Parolayı değiştir", passwordRemove: "Parolayı kaldır", passwordNew: "Yeni parola", passwordAgain: "Parola (yeniden)", passwordDifferent: "İki parola aynı değil.", passwordSetText: "Belge, diğer programlarda da yalnızca bu parolayla açılır. Unutulan parolayı kimse geri getiremez.", passwordAdded: "Parola, belge kaydedilince geçerli olur.", passwordRemoved: "Belge kaydedilince parola kalkar.",
  passwordTitle: "Parola gerekiyor", passwordText: "“{0}” parolayla kilitli.", passwordWrong: "Bu parola “{0}” belgesini açmadı. Büyük küçük harf önemlidir.", password: "Parola", showPassword: "Parolayı göster",
  secretNotice: "Bu belgenin parolası var. Kaydedince aynı parola korunur.",
  repairedNotice: "Dosya bozuktu veya tamamı okunamadı. Kurtarılabilen kısmı gösteriliyor; kaydedince yeni bir dosya oluşur, özgün dosyaya dokunulmaz.",
  errorDamaged: "Dosya hasarlı veya eksik.", errorRtf: "Bu bir RTF dosyası. alwrite DOCX, DOC ve ODT açar.",
  errorUnknown: "Bu bir DOCX, DOC veya ODT belgesi değil.", errorTooLarge: "Belge çok büyük.",
  errorEditor: "Belge görüntülenemedi.",
  lossTitle: "Bu belgenin bazı bölümleri gösterilmiyor", lossIntro: "Özgün dosya olduğu gibi kalır. Aktarılmayanlar: {0}.",
  lossComments: "yorumlar", lossChanges: "değişiklik izleme geçmişi", lossObjects: "çizilmiş şekiller ve gömülü nesneler", lossEquations: "denklemler (metin olarak görünür)",
  lossCharts: "grafikler", lossImages: "bazı resimler", lossFormatting: "biçimlendirmenin bir bölümü",
  protectedParts: "Bu belge korumalı. Yalnızca hazırlayanın açık bıraktığı bölümler değiştirilebilir.",
  protectedForms: "Bu belge korumalı. Yalnızca form alanları doldurulabilir.",
  protectedRead: "Bu belge korumalı, yalnızca okunabilir.",
  protectedPassword: "Korumayı kaldırmak için, hazırlayanın parolasıyla belgenin yapıldığı program gerekir.",
  trackedNotice: "Bu belgede değişikliklerin izlenmesi isteniyor. Bunun için adın gerekli; yoksa yazdıkların işaretlenmeden belgeye girer.", enterName: "Adını yaz",
  stopProtection: "Korumayı kaldır", stopProtectionFailed: "Koruma kaldırılamadı: {0}",
  docNotice: "Eski DOC biçiminden açıldı. Değişiklikler DOCX olarak kaydedilir, özgün dosya korunur.",
  odtSaveTitle: "ODT belgesi nasıl kaydedilsin?", odtSaveText: "DOCX burada gördüğün her şeyi korur. ODT özgün biçimi korur ama bazı ayrıntıları sadeleştirir.",
  saveAsDocx: "DOCX olarak kaydet", saveAsOdt: "ODT olarak kalsın", recommended: "Önerilen", odtLosses: "ODT olarak kaydedildi. Korunmayanlar: {0}.",
  closeTitle: "Değişiklikler kaydedilsin mi?", closeText: "“{0}” belgesinde kaydedilmemiş değişiklikler var. Kaydetmezsen kaybolur.", dontSave: "Kaydetme",
  changedTitle: "Dosya başka bir program tarafından değiştirilmiş", changedText: "“{0}” açtığından beri değişmiş. Şimdi kaydedersen o değişikliklerin yerine geçer.", overwrite: "Üzerine yaz",
  readOnlyTitle: "Bu belge yerine kaydedilemiyor", readOnlyText: "“{0}” belgesinin geldiği uygulama değiştirilmesine izin vermiyor ya da dosya artık yok. Kendi sürümünü yeni bir belge olarak saklayabilirsin.",
  recoverTitle: "Kaydedilmemiş çalışman kurtarıldı", recoverText: "alwrite geçen sefer düzgün kapanmadı. Şu belgelerde kaydedilmemiş değişiklikler vardı:", recoverOpen: "Kurtarılanları aç", recoverDiscard: "Sil",
  recoveredName: "{0} (kurtarıldı)",
  printing: "Yazdırmaya hazırlanıyor…", printFailed: "Yazdırılamadı: {0}",
  exportPdf: "PDF olarak dışa aktar…", exporting: "PDF hazırlanıyor…", exported: "PDF kaydedildi: {0}", exportFailed: "PDF kaydedilemedi: {0}",
  settingsEyebrow: "TERCİHLER", language: "Dil", system: "Sistem", theme: "Görünüm", themeLight: "Açık", themeDark: "Koyu",
  openMode: "Belgeleri şunun için aç", openModeHint: "Üstteki düğmeyle istediğin an değiştirebilirsin.", general: "Genel", assistant: "Asistan",
  aiTitle: "Asistan", aiOpen: "Asistanı aç", aiIntro: "Belge hakkında soru sor veya neyin değişeceğini söyle. Sen onaylamadan hiçbir şey değişmez.",
  aiExampleSummary: "Bu belgeyi özetle", aiExampleFix: "Yazım ve dil bilgisi hatalarını düzelt", aiExampleFormal: "Metni daha resmi yap",
  aiPlaceholder: "Sor veya bir değişiklik anlat…", aiSend: "Gönder", aiStop: "Durdur", aiClear: "Yeni konuşma", aiThinking: "Düşünüyor…", aiReading: "Belge okunuyor…",
  aiSetup: "Asistanı kur", aiSetupText: "Önce bir sağlayıcı seç. Kendi bilgisayarında çalışan bir model de olur.",
  aiPrivacy: "Sorduğun şey ve belgenin metni {0} adresine gönderilir.",
  aiApply: "Kabul et", aiReject: "Reddet", aiApplied: "Kabul edildi", aiRejected: "Reddedildi", aiApplyFailed: "Uygulanamadı: {0}", aiStale: "Belge bu arada değişti, yeniden sor.",
  aiChanges: "{0} değişiklik önerisi", aiChange: "1 değişiklik önerisi", aiSelection: "Seçili metin eklenecek", aiViewMode: "Değişikliği uygulamak için düzenlemeye geçildi.",
  aiRefused: "Model bu isteği yanıtlamayı reddetti.", aiCut: "Yanıt çok uzadığı için yarıda kesildi.", aiFailed: "Asistan yanıt vermedi: {0}", aiInvalid: "Modelin önerdiği değişiklik okunamadı. Yeniden dene veya daha yetenekli bir model seç.",
  aiOpReplace: "Metni değiştir", aiOpInsert: "Yeni paragraf", aiOpDelete: "Paragrafı sil", aiOpStyle: "Stil", aiOpFormat: "Biçimlendirme", aiOpInsertRow: "Yeni satır", aiOpDeleteRow: "Satırı sil", aiOpInsertTable: "Yeni tablo", aiOpDeleteTable: "Tabloyu sil",
  aiShow: "Belgede göster", aiStopped: "Durduruldu.", aiLocal: "yerel", aiModelsFound: "{0} model bulundu",
  aiProvider: "Sağlayıcı", aiProviderOff: "Kapalı", aiProviderOpenai: "OpenAI uyumlu (yerel veya bulut)", aiModel: "Model", aiModelsLoad: "Modelleri listele", aiKey: "API anahtarı", aiKeySaved: "Kayıtlı bir anahtar var. Değişmesin istersen boş bırak.",
  aiKeyOptional: "Yalnızca sunucu istiyorsa", aiKeyRemove: "Anahtarı sil", aiBaseUrl: "Sunucu adresi", aiBaseUrlHint: "Ollama: http://localhost:11434/v1 · LM Studio: http://localhost:1234/v1 · vLLM: http://localhost:8000/v1",
  aiKeyNote: "Anahtar bu bilgisayarda, yalnızca senin okuyabildiğin bir dosyada durur. Yalnızca bu adrese gönderilir.", aiSaved: "Ayarlar kaydedildi",
  aiFallbackNote: "Model bir isteği güvenlik gerekçesiyle reddederse Anthropic onu başka bir Claude modeliyle yanıtlayabilir.",
  aiReport: "Bu yanıtı bildir", aiReportText: "Yanıt rahatsız edici, zararlı veya yanıltıcı mı? Bildirimin alwrite'ın geliştiricisine gider. Yanıt metni yalnızca sen eklersen gönderilir.", aiReportSend: "Bildirim yaz",
  privacy: "Gizlilik politikası",
  aboutText: "macOS, Windows ve Linux'ta DOCX, DOC ve ODT belgelerini açar ve düzenler.", version: "Sürüm {0}", website: "Web sitesi", showLicenses: "Lisanslar", licenses: "Düzenleyici: docx-editor.dev (Apache-2.0). Yazı tipleri: Carlito, Caladea, Liberation, Noto ve diğerleri, kendi açık lisanslarıyla.",
  browserOnly: "Bu yalnızca masaüstü uygulamasında çalışır.",
};

/** What reads differently on a phone: there is no computer, and nothing to drag. */
const ANDROID: Record<Language, Partial<Record<TextKey, string>>> = {
  en: {
    welcomeText: "Read and edit DOCX, DOC and ODT files. No other office app is needed, and your documents stay where they are.",
    recoverText: "alwrite was closed before these documents were saved:",
    aiSetupText: "Choose a provider first. A model that runs on a computer in your network works as well.",
    aiProviderOpenai: "OpenAI compatible (own server or cloud)",
    aiBaseUrlHint: "The address of the computer in your network, for example Ollama: http://192.168.1.10:11434/v1",
    aiKeyNote: "The key is stored on this device where only alwrite can read it, and is left out of backups. It is sent to this address only.",
    aboutText: "Opens and edits DOCX, DOC and ODT documents on Android, macOS, Windows and Linux.", browserOnly: "This works in the app only.",
  },
  tr: {
    welcomeText: "DOCX, DOC ve ODT dosyalarını oku ve düzenle. Başka bir ofis uygulaması gerekmez, belgelerin olduğu yerde kalır.",
    recoverText: "alwrite şu belgeler kaydedilmeden kapatıldı:",
    aiSetupText: "Önce bir sağlayıcı seç. Ağındaki bir bilgisayarda çalışan model de olur.",
    aiProviderOpenai: "OpenAI uyumlu (kendi sunucun veya bulut)",
    aiBaseUrlHint: "Ağındaki bilgisayarın adresi, örneğin Ollama: http://192.168.1.10:11434/v1",
    aiKeyNote: "Anahtar bu cihazda yalnızca alwrite'ın okuyabildiği bir yerde durur ve yedeklere girmez. Yalnızca bu adrese gönderilir.",
    aboutText: "Android, macOS, Windows ve Linux'ta DOCX, DOC ve ODT belgelerini açar ve düzenler.", browserOnly: "Bu yalnızca uygulamada çalışır.",
  },
};
const onAndroid = /Android/.test(navigator.userAgent);

export const LANGUAGES = { en, tr };
export type Language = keyof typeof LANGUAGES;

export const systemLanguage = (): Language => navigator.languages.some((tag) => tag.toLowerCase().startsWith("tr")) && !/^en/i.test(navigator.language) ? "tr" : "en";

let current: Language = "en";
const listeners = new Set<() => void>();

export function setLanguage(language: Language) {
  current = language;
  document.documentElement.lang = language;
  listeners.forEach((listener) => listener());
}

export const fill = (text: string, values: (string | number)[]) => text.replace(/\{(\d)\}/g, (_, index) => String(values[Number(index)] ?? ""));
export const t = (key: TextKey, ...values: (string | number)[]) => fill((onAndroid && ANDROID[current][key]) || LANGUAGES[current][key], values);

export const formatNumber = (value: number) => new Intl.NumberFormat(current).format(value);
export const percent = (zoom: number) => new Intl.NumberFormat(current, { style: "percent" }).format(zoom);

/** Re-renders with the language; use it once near the top. */
export const useLanguage = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => current);
