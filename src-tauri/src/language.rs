//! Texts outside the page: menus, dialogs and errors. The page decides the
//! language (src/i18n.ts) and passes it on through set_language.

use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicUsize, Ordering},
};

use tauri::{AppHandle, Manager};

#[cfg(desktop)]
use crate::menu;

const LANGUAGES: [&str; 2] = ["en", "tr"];

/// Index into LANGUAGES and into every row of TEXTS.
static CURRENT: AtomicUsize = AtomicUsize::new(0);

#[rustfmt::skip]
const TEXTS: &[[&str; 2]] = &[
    // Menu bar
    ["About alwrite", "alwrite Hakkında"],
    ["About", "Hakkında"],
    ["Settings…", "Ayarlar…"],
    ["Hide alwrite", "alwrite'ı Gizle"],
    ["Hide Others", "Diğerlerini Gizle"],
    ["Show All", "Tümünü Göster"],
    ["Quit alwrite", "alwrite'tan Çık"],
    ["Quit", "Çık"],
    ["File", "Dosya"],
    ["New", "Yeni"],
    ["Open…", "Aç…"],
    ["Close", "Kapat"],
    ["Save", "Kaydet"],
    ["Save As…", "Farklı Kaydet…"],
    ["Export as PDF…", "PDF Olarak Dışa Aktar…"],
    ["Page Setup…", "Sayfa Yapısı…"],
    ["Password…", "Parola…"],
    ["Print…", "Yazdır…"],
    ["Edit", "Düzen"],
    ["Undo", "Geri Al"],
    ["Redo", "Yinele"],
    ["Cut", "Kes"],
    ["Copy", "Kopyala"],
    ["Paste", "Yapıştır"],
    ["Select All", "Tümünü Seç"],
    ["Find…", "Bul…"],
    ["View", "Görünüm"],
    ["Edit or View", "Düzenle veya Görüntüle"],
    ["Zoom In", "Yakınlaştır"],
    ["Zoom Out", "Uzaklaştır"],
    ["Actual Size", "Gerçek Boyut"],
    ["Fit Width", "Genişliğe Sığdır"],
    ["Assistant", "Asistan"],
    ["Word Count…", "Sözcük Sayısı…"],
    ["Full Screen", "Tam Ekran"],
    ["Window", "Pencere"],
    ["Minimize", "Simge Durumuna Küçült"],
    ["Zoom", "Büyüt"],
    ["Help", "Yardım"],
    // Dialogs, files and links
    ["Documents", "Belgeler"],
    ["The file is no longer available.", "Dosya artık kullanılamıyor."],
    ["The file could not be read: {0}", "Dosya okunamadı: {0}"],
    ["The file could not be written: {0}", "Dosya yazılamadı: {0}"],
    ["Invalid data to save.", "Geçersiz kayıt verisi."],
    ["Invalid address.", "Geçersiz adres."],
    ["Addresses of this kind are not opened.", "Bu tür adresler açılmıyor."],
    ["The print window could not be opened.", "Yazdırma penceresi açılamadı."],
    ["The PDF could not be created.", "PDF oluşturulamadı."],
    // Assistant
    ["The assistant is not set up.", "Asistan ayarlanmamış."],
    ["The address of the service is not valid.", "Hizmetin adresi geçerli değil."],
    ["The service could not be reached: {0}", "Hizmete ulaşılamadı: {0}"],
];

/// The English text in the current language.
pub fn t(english: &'static str) -> &'static str {
    TEXTS
        .iter()
        .find(|row| row[0] == english)
        .map_or(english, |row| row[CURRENT.load(Ordering::Relaxed)])
}

/// Like t(), with "{0}" replaced by the value.
pub fn fill(english: &'static str, value: &dyn std::fmt::Display) -> String {
    t(english).replace("{0}", &value.to_string())
}

fn position(language: &str) -> Option<usize> {
    LANGUAGES.iter().position(|known| *known == language.trim())
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join("language"))
}

/// The menus exist before the page does, so they start in the last known language.
pub fn restore(app: &AppHandle) {
    let saved = file(app).and_then(|path| fs::read_to_string(path).ok());
    if let Some(index) = saved.as_deref().and_then(position) {
        CURRENT.store(index, Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn set_language(app: AppHandle, language: String) -> Result<(), String> {
    let index = position(&language).ok_or("unknown language")?;
    if CURRENT.swap(index, Ordering::Relaxed) == index {
        return Ok(());
    }
    if let Some(path) = file(&app) {
        let folder = path.parent().map_or(Ok(()), fs::create_dir_all);
        if let Err(error) = folder.and_then(|()| fs::write(&path, &language)) {
            eprintln!("Saving the language failed: {error}");
        }
    }
    #[cfg(desktop)]
    menu::build(&app)
        .and_then(|menu| app.set_menu(menu))
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_text_is_translated_with_its_value() {
        for [english, turkish] in TEXTS {
            assert!(!turkish.is_empty(), "{english}");
            assert_eq!(
                english.contains("{0}"),
                turkish.contains("{0}"),
                "{english}"
            );
        }
    }

    #[test]
    fn every_text_used_in_the_code_is_in_the_table() {
        let sources = [
            include_str!("ai.rs"),
            include_str!("files.rs"),
            include_str!("files/android.rs"),
            include_str!("files/desktop.rs"),
            include_str!("links.rs"),
            include_str!("menu.rs"),
            include_str!("print.rs"),
            include_str!("print/android.rs"),
            include_str!("print/linux.rs"),
            include_str!("print/macos.rs"),
            include_str!("print/windows.rs"),
        ];
        for source in sources {
            for call in ["t(\"", "fill(\""] {
                for (at, _) in source.match_indices(call) {
                    if source[..at].ends_with(|c: char| c.is_alphanumeric() || c == '_' || c == '.')
                    {
                        continue;
                    }
                    let text = source[at + call.len()..].split('"').next().unwrap();
                    assert!(TEXTS.iter().any(|row| row[0] == text), "{text}");
                }
            }
        }
    }

    #[test]
    fn only_known_languages_are_accepted() {
        assert_eq!(position("tr\n"), Some(1));
        assert_eq!(position("xx"), None);
    }
}
