<p align="center">
  <img src="src-tauri/icons/icon.svg" width="96" alt="alwrite icon">
</p>

<h1 align="center">alwrite</h1>

<p align="center"><b>English</b> · <a href="README.tr.md">Türkçe</a></p>

<p align="center">
  Opens and edits <b>DOCX</b>, <b>DOC</b> and <b>ODT</b> documents on macOS, Windows, Linux and Android.<br>
  No Microsoft Office or LibreOffice needed. Your documents stay on your device.
</p>

<p align="center">
  <img src="docs/images/editor.png" width="860" alt="A document open in alwrite, with its toolbar and headings">
</p>

## Features

- Real pages as in Word: headers, footers, footnotes, tables, pictures, charts and page numbers
- Comments and tracked changes beside the page; a click leads to their place, and deleted text can be shown or hidden
- Opens ready to edit. A **View** mode for reading, which can also be the default
- Several documents in tabs, headings pane, find, zoom, page setup, printing and PDF export
- Saves into the same DOCX file, and keeps ODT files as ODT if you want
- Recovers unsaved work after a crash
- Optional **AI assistant**: it suggests changes, and you accept or reject each one
- Light and dark theme, English and Turkish

## Installation

Download the package from [Releases](https://github.com/alorak/alwrite/releases).

| System | Package | First launch |
| --- | --- | --- |
| **macOS** 14+, Apple Silicon and Intel | `.dmg` | Not notarized: **System Settings → Privacy & Security → Open Anyway** |
| **Windows** 10/11 x64 | `-setup.exe` | Unsigned, so SmartScreen may warn: **More info → Run anyway** |
| **Ubuntu** 24.04+, **Debian** 13+, x86_64 | `.deb` | `sudo apt install ./alwrite_*_amd64.deb` |

**Android** 8+ phones and tablets: on its way to Google Play. Until then every run of [Android app](https://github.com/alorak/alwrite/actions/workflows/android.yml) has an APK to try, signed with a test key.

## File formats

| Format | Open | Save |
| --- | --- | --- |
| **DOCX** (DOCM, DOTX, DOTM) | Yes | Into the same file |
| **ODT** | Yes | As DOCX (recommended) or ODT; alwrite asks the first time |
| **DOC** (Word 97–2003) | Yes | As a new DOCX; the old file is never changed |

DOC and ODT files are converted when they open. Text, styles, lists, tables, pictures, notes, headers and page layout are carried over. Drawn shapes, comments and the history of tracked changes are not, and equations become text; alwrite says so when a document has them. In DOCX files, comments, changes and charts can be seen but not yet edited, and what you type is not tracked. Word 6/95 files open as plain text.

Documents locked with a password open with it and are saved with the same password. A damaged file opens with what can be recovered from it, and saving that creates a new file.

## AI assistant

The assistant is off until you choose a provider in **Settings**: Claude, Gemini, or any server that speaks the OpenAI protocol, including local ones such as Ollama and LM Studio. You use your own API key. It is kept on your computer, in a file only your user account can read, and on Android in the private storage of the app.

When you send a message, the text of the open document goes to the provider you chose. Without the assistant alwrite makes no network connections. More in the [privacy policy](PRIVACY.md).

## Shortcuts

Use <kbd>Ctrl</kbd> instead of <kbd>⌘</kbd> on Windows and Linux.

| Action | Shortcut |
| --- | --- |
| New, open, close | <kbd>⌘N</kbd> <kbd>⌘O</kbd> <kbd>⌘W</kbd> |
| Save, save as | <kbd>⌘S</kbd> <kbd>⇧⌘S</kbd> |
| Find, print | <kbd>⌘F</kbd> <kbd>⌘P</kbd> |
| Export as PDF | <kbd>⇧⌘P</kbd> |
| Switch between editing and viewing | <kbd>⇧⌘E</kbd> |
| Zoom in, out, actual size | <kbd>⌘+</kbd> <kbd>⌘-</kbd> <kbd>⌘0</kbd> |

## Development

Needs Node.js 24, Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
npm ci
npm run dev
```

More in Turkish: [architecture](docs/mimari.md), [development and releases](docs/gelistirme.md) and [Google Play](docs/google-play.md).

## License

[MIT](LICENSE). The editor is [docx-editor.dev](https://www.docx-editor.dev) (Apache-2.0). **Help → About → Licences** lists everything alwrite is made with.
