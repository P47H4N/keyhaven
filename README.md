<div align="center">

<img src="icons/icon128.png" width="96" height="96" alt="Keyhaven logo">

# Keyhaven

### 🔐 The password manager that never phones home.

**Free, open-source password manager + 2FA authenticator + passkeys for Chrome, Edge and Firefox.**
No account. No server. No analytics. Your vault never leaves your computer unless you put it somewhere yourself.

**[➕ Add to Chrome — it's free](https://chromewebstore.google.com/detail/keyhaven-password-manager/gbmahpdkmanilkmhblnfkemcdjdoodhf)** · Works in Edge too · [Product page](https://ztooly.com/keyhaven/)

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/gbmahpdkmanilkmhblnfkemcdjdoodhf?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/keyhaven-password-manager/gbmahpdkmanilkmhblnfkemcdjdoodhf)
[![Chrome Web Store users](https://img.shields.io/chrome-web-store/users/gbmahpdkmanilkmhblnfkemcdjdoodhf?label=users)](https://chromewebstore.google.com/detail/keyhaven-password-manager/gbmahpdkmanilkmhblnfkemcdjdoodhf)
[![CI](https://github.com/mahfuz4223/keyhaven/actions/workflows/ci.yml/badge.svg)](https://github.com/mahfuz4223/keyhaven/actions/workflows/ci.yml)
[![CodeQL](https://github.com/mahfuz4223/keyhaven/actions/workflows/codeql.yml/badge.svg)](https://github.com/mahfuz4223/keyhaven/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/mahfuz4223/keyhaven?label=release)](https://github.com/mahfuz4223/keyhaven/releases/latest)
[![Stars](https://img.shields.io/github/stars/mahfuz4223/keyhaven?style=flat&logo=github)](https://github.com/mahfuz4223/keyhaven/stargazers)
![Manifest V3](https://img.shields.io/badge/manifest-v3-success)
![Languages](https://img.shields.io/badge/UI-English%20%7C%20বাংলা-orange)

[Install from Chrome Web Store](https://chromewebstore.google.com/detail/keyhaven-password-manager/gbmahpdkmanilkmhblnfkemcdjdoodhf) · [Website](https://mahfuz4223.github.io/keyhaven/) · [Features](#features) · [Install](#install) · [Compare](#how-does-it-compare) · [Security model](#security-model) · [FAQ](#faq) · [Contributing](#contributing) · [বাংলা গাইড](docs/README.bn.md)

<img src="store/images/en/1-vault.png" width="720" alt="Keyhaven vault page">

**If Keyhaven is useful to you, please ⭐ star the repo — it is the main way other people find it.**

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

### Chrome (recommended)

Install Keyhaven from the **[Chrome Web Store](https://chromewebstore.google.com/detail/keyhaven-password-manager/gbmahpdkmanilkmhblnfkemcdjdoodhf)**, then pin it to the toolbar. The setup page opens:
choose a master password, write down your recovery key, and import your existing passwords.

### Microsoft Edge

Open the [Chrome Web Store listing](https://chromewebstore.google.com/detail/keyhaven-password-manager/gbmahpdkmanilkmhblnfkemcdjdoodhf) in Edge, click **Allow extensions from other stores** when Edge asks,
then **Add to Chrome**.

### Firefox

Not on Firefox Add-ons yet. Build it from source (see below).

### From source

Prefer to build it yourself? Builds are reproducible, so you can compare your zip with the
`SHA256SUMS.txt` of each [release](https://github.com/mahfuz4223/keyhaven/releases).

#### Chrome / Edge (unpacked)

1. Clone the repository:
   ```bash
   git clone https://github.com/mahfuz4223/keyhaven.git
   ```
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the repository folder (the one containing `manifest.json`).
4. The setup page opens: choose a master password, write down your recovery key, and import your existing passwords.

#### Firefox (temporary add-on)

```bash
npm ci
npm run build:firefox
```

Then open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → `dist/firefox/manifest.json`.
On Firefox you may need to grant site access (`https://*/*`) from `about:addons`.

> **Requirements:** Chrome / Edge 120+, or a recent Firefox with Manifest V3 support.

## How does it compare?

| | **Keyhaven** | Bitwarden | 1Password | LastPass | KeePassXC |
|---|:---:|:---:|:---:|:---:|:---:|
| Free, no paid tier needed | ✅ | Free tier | ❌ | Free tier | ✅ |
| Open source | ✅ MIT | ✅ | ❌ | ❌ | ✅ |
| Works without an account | ✅ | ❌ | ❌ | ❌ | ✅ |
| No company server holds your vault | ✅ | Self-host option | ❌ | ❌ | ✅ |
| Runs entirely in the browser extension | ✅ | ✅ | ✅ | ✅ | Needs desktop app |
| Built-in 2FA codes (TOTP) | ✅ | Paid | ✅ | Separate app | ✅ |
| Passkeys | ✅ | ✅ | ✅ | ✅ | ✅ |

<sub>Based on each product's public documentation at the time of writing. Spot something outdated? Open a pull request.</sub>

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

## FAQ

<details><summary><b>If there is no server, how do I use my passwords on another computer?</b></summary>

Turn on sync and point it at any folder your cloud drive already syncs (Google Drive, OneDrive, Dropbox), or
connect Google Drive directly. Keyhaven writes an encrypted file there; the other computer reads it. The cloud
provider only ever sees ciphertext.
</details>

<details><summary><b>What happens if I forget my master password?</b></summary>

Use the 24‑word recovery key you wrote down during setup (it is also on the printable emergency kit). Without
the master password *and* the recovery key, nobody — including the Keyhaven developers — can open the vault.
</details>

<details><summary><b>Can I move from Chrome, Bitwarden, LastPass or 1Password?</b></summary>

Yes. Export a CSV from your current manager and import it in Keyhaven. 2FA accounts can be imported from Google
Authenticator, Aegis, 2FAS, andOTP and Bitwarden.
</details>

<details><summary><b>Has it been audited?</b></summary>

Not by a third party yet. The code is small, has no framework, ships one vendored dependency, and is covered
by unit, coverage-gated and end‑to‑end tests plus CodeQL. Reviews are very welcome — see [SECURITY.md](SECURITY.md).
</details>

<details><summary><b>Is it really free?</b></summary>

Yes, MIT-licensed, with no paid tier, ads or tracking.
</details>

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

Good first steps:

- ⭐ **Star the repo** and share it with someone who still keeps passwords in a notebook.
- 🌍 **Translate** — add a folder under [`_locales/`](_locales) (see `en/messages.json`).
- 🐞 **Report bugs** with the [bug template](https://github.com/mahfuz4223/keyhaven/issues/new/choose).
- 🔍 **Review the crypto** in [`lib/crypto.js`](lib/crypto.js) and tell us what you find.

See [CHANGELOG.md](CHANGELOG.md) for release history.

## Star history

<a href="https://star-history.com/#mahfuz4223/keyhaven&Date">
  <img src="https://api.star-history.com/svg?repos=mahfuz4223/keyhaven&type=Date" width="600" alt="Star history chart">
</a>

## Acknowledgements

- [hash-wasm](https://github.com/Daninet/hash-wasm) by Dani Biró — Argon2id implementation (MIT).

## License

Keyhaven is released under the [MIT License](LICENSE).
