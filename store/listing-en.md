# Store listing (English)

**Name:** SecureVault: Password Manager & Authenticator

**Short description (max 132 chars):**
Encrypted, local password manager with passkeys and 2FA codes. No server, no tracking. Bangla & English.

**Category:** Productivity (Chrome) / Privacy & Security (Firefox, Edge)

**Description:**

SecureVault keeps your passwords, passkeys and 2-step codes in an encrypted vault on your own
computer, locked by one master password. There is no SecureVault server and no tracking.

WHY SECUREVAULT
• Strong encryption: AES-256-GCM, master password stretched with Argon2id.
• Safe autofill: only on the exact HTTPS site you saved, only when you click, and never into hidden
  or covered fields (protects against clickjacking tricks).
• Look-alike site warning: alerts you on addresses like paypa1.com.
• Built-in authenticator: TOTP, HOTP and Steam codes, QR scan, import from Google Authenticator,
  Aegis, 2FAS and Bitwarden.
• Passkeys: create and use passkeys stored in your vault.
• Security check: weak, reused, old and breached passwords (Have I Been Pwned, k-anonymity).
• Never lose your vault: 24-word recovery key, encrypted backups, 30-day trash, printable
  emergency kit, emergency access codes for trusted people.
• Sync without our server: Google Drive hidden app folder or any cloud folder. The file is always encrypted.
• Family vault and one-item sharing, also without a server.
• Import from Chrome, Edge, Firefox, Bitwarden, LastPass and 1Password.
• Bangla and English.

PRIVACY
Nothing is collected. The only network requests are the optional breach check (first 5 characters
of a hash) and Google Drive sync if you turn it on. Open source, MIT licensed.

Privacy policy: https://github.com/mahfuz4223/securevault/blob/main/PRIVACY.md
Source code: https://github.com/mahfuz4223/securevault

## Images to upload

| Asset | Size | Suggested content |
|---|---|---|
| Icon | 128×128 | `icons/icon128.png` |
| Screenshot 1 | 1280×800 | Vault: all items with masked usernames |
| Screenshot 2 | 1280×800 | Autofill dropdown on a login form |
| Screenshot 3 | 1280×800 | 2FA code tab |
| Screenshot 4 | 1280×800 | Security check report |
| Screenshot 5 | 1280×800 | Setup: the 24-word recovery key |
| Small promo tile | 440×280 | `store/images/promo-440x280.png` |
| Marquee (optional) | 1400×560 | `store/images/marquee-1400x560.png` |

The screenshots are ready in `store/images/en/` (English) and `store/images/bn/` (Bangla), numbered in the
order above. They come from a demo vault with made-up `*.example` sites: `npm run store-images` makes them again.
