# Privacy policy of alwrite

**English** · [Türkçe](PRIVACY.tr.md)

Applies to the app alwrite (`com.alorak.alwrite`) on Android, macOS, Windows and Linux. In force since 26 December 2026.

**In short:** alwrite has no accounts, no ads and no analytics, and its developer receives nothing from you. Your documents leave your device only if you set up the AI assistant and send it a message.

## What stays on your device

- **Documents.** alwrite opens the files you choose and saves them where you choose. They are not uploaded anywhere. If you pick a file from a cloud service such as Google Drive, that service's own app moves it, under its own privacy policy.
- **Drafts.** While a document has unsaved changes, alwrite keeps a copy in its private storage to recover it after a crash. The copy is deleted when you save the document, or close it and discard the changes.
- **Settings, the list of recent files and, on Android, the list of open files.** You can clear the recent files in the app.
- **API keys of the assistant**, if you enter any. They are stored in the app's private storage and are sent only to the service they belong to.

On Android these are left out of cloud backups and of transfers to a new device. Uninstalling the app deletes them.

## The AI assistant

The assistant is off until you choose a service in the settings and, where needed, enter your own key: Claude (Anthropic), Gemini (Google), or any server that speaks the OpenAI protocol, including one of your own.

When you send the assistant a message, alwrite sends that message, the conversation so far and the text of the open document from your device directly to the service you chose. They do not pass through any server of the developer. When you load the list of models, only your key goes to the service. The connection is encrypted, unless you enter an `http://` address of a server of your own. What the service does with the data is governed by its own terms and your account there:

- [Anthropic](https://www.anthropic.com/legal/privacy)
- [Google](https://policies.google.com/privacy)
- otherwise the operator of the server you entered

You can turn the assistant off and delete a key in the settings at any time.

## Reporting an answer

If you report an answer of the assistant, alwrite opens your browser or mail app, where you write the report yourself. The answer is not added to it, and nothing is sent until you send it there.

## Permissions on Android

alwrite has one permission: internet access, used only by the assistant. It reads only the files you open, never your storage as a whole.

## Children

alwrite is not directed at children and does not knowingly collect data from anyone.

## Changes and contact

Changes to this policy appear on this page; its [history](https://github.com/alorak/alwrite/commits/main/PRIVACY.md) shows every version. Questions: [open an issue](https://github.com/alorak/alwrite/issues) (public), or write to the developer contact shown on the app's Google Play page.
