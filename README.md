<div align="center">

<img src="icons/icon128.png" width="96" height="96" alt="Keyhaven logo">

# Keyhaven

**A local-first, encrypted password manager for Chrome, Edge and Firefox.**
No account. No server. No analytics. Your vault never leaves your computer unless you put it somewhere yourself.

[![CI](https://github.com/mahfuz4223/keyhaven/actions/workflows/ci.yml/badge.svg)](https://github.com/mahfuz4223/keyhaven/actions/workflows/ci.yml)
[![CodeQL](https://github.com/mahfuz4223/keyhaven/actions/workflows/codeql.yml/badge.svg)](https://github.com/mahfuz4223/keyhaven/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Version](https://img.shields.io/badge/version-0.10.0-informational)
![Manifest V3](https://img.shields.io/badge/manifest-v3-success)
![Languages](https://img.shields.io/badge/UI-English%20%7C%20বাংলা-orange)

[Features](#features) · [Install](#install) · [Security model](#security-model) · [Development](#development) · [Contributing](#contributing) · [বাংলা গাইড](docs/README.bn.md)

<img src="store/images/en/1-vault.png" width="720" alt="Keyhaven vault page">

</div>

---

## Why Keyhaven?

Most password managers ask you to trust their cloud. Keyhaven takes the opposite route: everything is encrypted
on your device with **AES-256-GCM**, the key is derived from your master password with **Argon2id**, and the
only place your data lives is the browser's own storage (plus any backup or sync file *you* choose to write).

- **Zero servers.** There is no Keyhaven backend to breach, subpoena or shut down.
- **Small, auditable codebase.** Plain JavaScript, no framework, one runtime dependency
  ([hash-wasm](https://github.com/Daninet/hash-wasm) for Argon2id, vendored unchanged).
- **Hardened autofill.** Exact-origin matching, HTTPS only, click to fill, and protection against
  the clickjacking tricks shown at DEF CON 33.
- **Bilingual.** Full English and Bangla (বাংলা) interface.

## Features

<table>
<tr><td width="50%" valign="top">

**Vault**
- Logins, secure notes, cards, addresses, identities (NID, passport)
- SSH keys, API tokens, Wi‑Fi (with join QR), software licenses, crypto wallets, bank & mobile wallets (bKash, Nagad, Rocket, Upay)
- Encrypted file attachments, custom fields, tags, favorites
- Password history and a 30‑day trash
- "Very secret" fields (seed phrases, private keys) that need the master password again to reveal

</td><td width="50%" valign="top">

**Autofill & capture**
- Fill only on the exact site, HTTPS only, on click
- Works inside iframes, matched against the frame's own origin
- "Save this login?" and "Update password?" prompts
- Strong password suggestions that respect `passwordrules`, `minlength` / `maxlength`
- Lookalike-domain (phishing) warnings
- Keyboard shortcuts and right‑click menu

</td></tr>
<tr><td valign="top">

**Authenticator & passkeys**
- Built-in TOTP / HOTP / Steam Guard authenticator
- Scan QR codes from the page, screen, file or clipboard
- Import from Google Authenticator, Aegis, 2FAS, andOTP, Bitwarden
- Store 2FA backup codes
- Create and use **passkeys** (ES256), including in the login field dropdown

</td><td valign="top">

**Safety net**
- 24‑word recovery key and printable emergency kit
- Encrypted backups (`.khvault`), on demand or automatic
- Serverless sync through any cloud folder (Google Drive, OneDrive, Dropbox)
- Family vault and one-off encrypted sharing
- Emergency access with threshold codes (e.g. any 2 of 3 trusted people)
- Security check: weak, reused, old and breached passwords

</td></tr>
<tr><td valign="top">

**Unlock & lock**
- Master password (Argon2id), PIN or Windows Hello quick unlock
- Auto-lock on idle, browser close or OS lock
- Panic lock: wipe keys and clipboard, close all Keyhaven tabs
- Clipboard auto-clear

</td><td valign="top">

**Import**
- Chrome / Edge, Firefox, Bitwarden, LastPass and 1Password CSV
- Turns off the browser's own password saving and helps you delete the old copy

</td></tr>
</table>

<p align="center">
  <img src="store/images/en/2-autofill.png" width="32%" alt="Autofill">
  <img src="store/images/en/3-two-factor-codes.png" width="32%" alt="Two-factor codes">
  <img src="store/images/en/4-security-check.png" width="32%" alt="Security check">
</p>

## Install

Keyhaven is not yet published on the browser stores. Install it from source, or download the
Chrome / Edge / Firefox zips from [GitHub Releases](https://github.com/mahfuz4223/keyhaven/releases) when available.

### Chrome / Edge (from source)

1. Clone the repository:
   ```bash
   git clone https://github.com/mahfuz4223/keyhaven.git
   ```
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the repository folder (the one containing `manifest.json`).
4. The setup page opens: choose a master password, write down your recovery key, and import your existing passwords.

### Firefox

```bash
npm ci
npm run build:firefox
```

Then open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → `dist/firefox/manifest.json`.
On Firefox you may need to grant site access (`https://*/*`) from `about:addons`.

> **Requirements:** Chrome / Edge 120+, or a recent Firefox with Manifest V3 support.

## Security model

| | |
|---|---|
| **Encryption** | Every item is encrypted with a random 256‑bit data key using AES‑256‑GCM and a fresh 12‑byte IV. |
| **Key derivation** | The data key is wrapped twice: by a key derived from the master password with Argon2id (64 MiB, 3 passes, 16‑byte salt), and by the 24‑word recovery key. |
| **Context binding** | Each ciphertext is bound to its purpose through AES‑GCM associated data, so it cannot be moved elsewhere. |
| **Storage** | Only ciphertext is written to disk. While unlocked, the data key lives in the background worker's memory and `storage.session` (RAM only). |
| **Content scripts** | Hold no secrets. The background worker checks the sender's URL and hands over a single matching entry at fill time. |
| **UI hardening** | No `innerHTML`, no `eval`; in-page UI is rendered in a closed Shadow DOM. |

Read the full threat model, including what Keyhaven **does not** protect against, in [SECURITY.md](SECURITY.md).
What data is stored and where is described in [PRIVACY.md](PRIVACY.md).

**Found a vulnerability?** Please report it privately via
[GitHub Security Advisories](https://github.com/mahfuz4223/keyhaven/security/advisories/new). Do not open a public issue.

## Development

Requires **Node.js 22+**. Dev tools (ESLint, TypeScript, Puppeteer) are never shipped in the extension.

```bash
npm ci
npm test            # unit tests (Node's built-in test runner)
npm run verify      # version/locale checks + lint + typecheck + coverage
npm run e2e         # builds and runs end-to-end tests in real Chrome
npm run build       # dist/chrome, dist/edge, dist/firefox + zips
```

| Command | What it does |
|---|---|
| `npm test` | Unit tests, including the service worker's message handlers against a fake `chrome.*` API |
| `npm run coverage` | Tests with coverage gates for `lib/` (lines 95 %, branches 80 %, functions 90 %) |
| `npm run lint` | ESLint |
| `npm run typecheck` | JSDoc type checking with `tsc --checkJs` |
| `npm run check` | Version consistency, locale keys, vendored dependency integrity, page assets |
| `npm run e2e` | Setup, save, autofill, lock/unlock, iframes, clickjacking fixtures, passkeys — in Chrome for Testing |
| `npm run build` | Deterministic builds for Chrome, Edge and Firefox |

**UI preview without installing:** `node tools/preview/server.mjs` runs the real background code against a
fake `chrome.*` API. Open `http://localhost:5178/options/options.html` or `/popup/popup.html`.
An attack test page lives at `/tools/preview/attacks.html` — every check must pass.

### Project layout

```
background/   service worker: vault state, messaging, menus, sync, WebAuthn
content/      content scripts: form detection, autofill, clickjacking guard, passkey bridge
lib/          core logic: crypto, vault, OTP, CSV import, sync, sharing, i18n
popup/        toolbar popup
options/      vault page, settings, setup, family & sharing
passkey/      passkey approval window
pages/        help and "what's new"
_locales/     English and Bangla strings
tests/        unit tests and end-to-end tests
tools/        build, checks, icons, store images, preview server
store/        store listings, permission justifications, screenshots
```

### Reproducible builds

Builds are deterministic: the same source produces byte-identical zips on any OS. Each
[release](https://github.com/mahfuz4223/keyhaven/releases) ships `SHA256SUMS.txt`, so you can build it
yourself and verify the hashes.

## Contributing

Contributions are welcome — bug reports, translations, tests and code. Please read
[CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md) first.
For larger changes, open an issue to discuss the idea before sending a pull request.

See [CHANGELOG.md](CHANGELOG.md) for release history.

## Acknowledgements

- [hash-wasm](https://github.com/Daninet/hash-wasm) by Dani Biró — Argon2id implementation (MIT).

## License

Keyhaven is released under the [MIT License](LICENSE).
