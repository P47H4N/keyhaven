# Permission justifications

Paste these into the Chrome Web Store "Privacy practices" tab, the Edge Partner Center and the
Firefox AMO reviewer notes. Every permission is used only for the reason given.

**Single purpose:** Keyhaven is a password manager: it stores logins, passkeys and 2FA codes in an
encrypted local vault and fills them into websites.

| Permission | Why Keyhaven needs it | Code |
|---|---|---|
| `storage` | Keep the encrypted vault and settings in `chrome.storage.local`, and the unlocked key in `chrome.storage.session` (RAM only). | `lib/vault.js`, service worker |
| `activeTab` | Read the current tab's address to show "logins for this site" in the popup, and capture the visible tab once when the user presses "Scan QR on this page". | `popup/popup.js` |
| `privacy` | Turn off the browser's own password saving (`privacy.services.passwordSavingEnabled`) so passwords are not stored twice, unencrypted. Asked for during setup; status shown on the dashboard. | service worker |
| `alarms` | Auto-lock after inactivity, clear the clipboard after copying, scheduled encrypted backups and Drive sync. | service worker |
| `idle` | Lock the vault when the computer locks or goes idle. | service worker |
| `scripting` | Inject the autofill script into a tab that was already open when the extension was installed or updated, so filling works without reloading the page. | service worker |
| `offscreen` | Clear the clipboard after 30 s even when the popup is closed (MV3 service workers have no clipboard access). Not used on Firefox. | `offscreen/` |
| `clipboardWrite` | Copy a password / 2FA code when the user clicks "Copy". | popup, vault page |
| `contextMenus` | Right-click menu on text fields: fill login, fill 2FA code, generate password. | service worker `setupMenus` |
| `unlimitedStorage` | Small files attached to items (an ID scan, a recovery-codes PDF, up to 2 MB each, 25 MB in all) are kept inside the encrypted vault, which can then grow beyond the default 10 MB. Nothing else is stored. | `lib/attachments.js` |
| `identity` | Sign in to Google only if the user turns on Google Drive sync (`drive.appdata` scope: a hidden app folder, no access to the user's own files). | `lib/cloud/auth.js` |
| `downloads` (optional) | Asked only when the user turns on automatic backups: saves encrypted `.khvault` files into `Downloads/Keyhaven` and removes the oldest beyond 5. | service worker `autoBackup` |
| `notifications` (optional) | Asked only when the user turns on the weekly security reminder: one notification a week with the number of leaked / weak passwords and a button to the security check. Removed again when it is turned off. | service worker `runNudge` |
| `browsingData` (optional) | Asked only when the user presses "Delete Chrome's saved passwords" after importing them; removed again right after. | `options/options.js` |
| Host permission `https://*/*` | Autofill and save prompts must work on any HTTPS login page the user has saved. Content scripts never read page content beyond form fields, never send anything off the page, and fill only on an exact address match after a real user click. HTTP pages are never filled. The autofill script also runs in HTTPS iframes (bank, payment and sign-in widgets); there it is matched to the frame's own address and fills only after the browser confirms the frame is visible. | `content/` |

## Data usage disclosures (Chrome Web Store)

- **Collected by the developer:** nothing. The form asks what the extension *handles*: tick
  "Authentication information", "Personally identifiable information" (names/addresses in the
  identity form) and "Financial and payment information" (saved cards and bank details) and state that they are stored encrypted on the device and never sent to the developer.
- Certify: not sold to third parties; not used for unrelated purposes; not used for creditworthiness.
- Privacy policy URL: `https://mahfuz4223.github.io/keyhaven/privacy.html`

## Remote code

None. All code ships in the package. `'wasm-unsafe-eval'` in the CSP is only for the bundled
Argon2id WebAssembly in `lib/vendor/hash-wasm-argon2.umd.min.js` (hash-wasm 4.13.0, MIT, unmodified).
