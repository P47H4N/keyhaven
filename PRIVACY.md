# SecureVault Privacy Policy

_Last updated: 29 November 2026. Applies to SecureVault 0.8 and later for Chrome, Edge and Firefox._

**Short version:** SecureVault has no server and no analytics. Your vault is encrypted on your
computer with a key made from your master password, and nobody else — including the people who
make SecureVault — can read it. The only network requests are the optional ones listed below.

## What SecureVault stores, and where

| Data | Where | Encrypted? |
|---|---|---|
| Logins, passwords, passkeys, 2FA secrets and backup codes, notes, cards, addresses, SSH and API keys, Wi-Fi, licences, wallets, bank details, attached files, custom fields, trash | `chrome.storage.local` on your computer | Yes — AES-256-GCM with a random data key; the data key is wrapped with your master password (Argon2id) and your recovery key |
| The unlocked data key | Browser memory and `chrome.storage.session` (RAM only, cleared when the browser closes) | — |
| Settings (language, auto-lock time, etc.) | `chrome.storage.local` | No — they contain no secrets |
| Breach-check results | `chrome.storage.local` | Yes |
| Counts for the weekly reminder (how many passwords are leaked / weak / reused / old, and when the last reminder was shown) | `chrome.storage.local` | No — only numbers, never a password, site or username. Kept only so the optional reminder can work while the vault is locked |
| Local error log (see below) | `chrome.storage.local` | No — it never contains passwords, usernames or URLs |
| Backup / sync / share / family files you choose to make | Wherever you save them (Downloads, a cloud folder, Google Drive) | Yes, always |

SecureVault does **not** collect, sell, rent, or transfer any of this data to its developers or to
third parties. There are no ads, no trackers, no usage statistics and no crash reporting.

## Network requests

SecureVault only talks to these services, and only for the reason given:

| Service | When | What is sent |
|---|---|---|
| Have I Been Pwned — `api.pwnedpasswords.com` | Breach check of your saved passwords (automatic after unlock; can be turned off in Settings) | Only the **first 5 characters of the SHA-1 hash** of each password (k-anonymity). Never the password, the full hash, the username or the site. |
| Have I Been Pwned — `haveibeenpwned.com/api/v3/breaches` | Breached-site list, at most once a day | Nothing about you; the whole public list is downloaded. |
| Google — `accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com` | Only if you turn on Google Drive sync | Your already-encrypted vault file, stored in Drive's hidden app folder (`drive.appdata` scope — SecureVault cannot see your other Drive files). Google sees an encrypted blob, never your data. |

Websites you visit receive what you ask SecureVault to fill (for example your username and
password on a login page whose address exactly matches the saved login), and the public key of a
passkey you create for that site.

## Permissions

Each permission and why it is needed is listed in [`store/permissions.md`](store/permissions.md).

## Local error log

When something fails, SecureVault keeps the last 100 error messages (error code, the extension
page or module, time, browser version) in `chrome.storage.local`. It never leaves your computer.
You can view, copy or clear it from **Settings → Help → Error log**, and paste it into a bug report
if you choose to.

## Your control

- **Export / delete:** you can export an encrypted backup at any time, and uninstalling the
  extension deletes everything it stored in the browser. Files you saved elsewhere are yours to delete.
- **Lost master password:** we cannot recover it. Use your recovery key or emergency codes.

## Children

SecureVault is not directed at children under 13 and does not knowingly collect any data from anyone.

## Changes

Changes to this policy are recorded in this file's history and in [`CHANGELOG.md`](CHANGELOG.md).

## Contact

Open an issue at <https://github.com/mahfuz4223/securevault/issues>, or for security problems
follow [`SECURITY.md`](SECURITY.md).
