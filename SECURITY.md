# SecureVault security model

This page explains what SecureVault protects, how it does it, and what it can't protect against.
Every claim points to the code, so you can check it yourself.

## Reporting a problem

If you find a security bug, please don't open a public issue. Report it privately through
GitHub's "Report a vulnerability" button on the repository (Security → Advisories). Please include the steps to
reproduce it. We aim to reply within 7 days.

## What never leaves your computer

- **No SecureVault server and no analytics.** The extension makes only two kinds of network requests, and both are optional:
  - The **leaked password check** sends only the first 5 hex characters of each password's SHA-1 hash to
    `api.pwnedpasswords.com` (k-anonymity). The full hash and the password never leave (`lib/breach.js`).
  - The **hacked sites list** downloads the public breach catalogue from `haveibeenpwned.com/api/v3/breaches`.
    Nothing about your vault is sent.
- **Sync and backups** are files that you put in your own folder or Downloads. They hold only the encrypted vault.

## How the vault is encrypted

| Piece | How | Code |
|---|---|---|
| Data key | 256 random bits (`crypto.getRandomValues`). It encrypts all items with AES-256-GCM, using a fresh 96-bit IV each time | `lib/crypto.js`, `lib/vault.js` |
| Master password | Argon2id (64 MiB memory, 3 passes, 4 lanes) with a 16-byte salt. The result wraps (encrypts) the data key. Vaults from v0.7 and earlier (PBKDF2-SHA256, 600,000 iterations) are re-wrapped with Argon2id on the next unlock | `wrapWithPassword` in `lib/vault.js`, `kekFromKdf` in `lib/crypto.js` |
| Recovery key | 24 words, 192 random bits, 100,000 iterations. It wraps the same data key a second time | `lib/wordlist.js`, `lib/vault.js` |
| Associated data (AAD) | Every AES-GCM box is bound to what it is (`vault-data`, `wrap-password`, `wrap-recovery`, `wrap-emergency`, `trash`, `breach-cache`). A box moved into another box's place fails its tag check, even under the same key. Boxes written before v0.8 have no AAD and still open | `AAD` in `lib/vault.js` |
| KDF parameter bounds | Parameters read from storage, a backup or a sync file must be in range (PBKDF2 1,000–10,000,000 iterations; Argon2id 8 MiB–1 GiB, 1–20 passes, 1–16 lanes), or the file is refused with `KDF_PARAMS`. A tampered file can't freeze or crash the browser | `checkKdf` in `lib/crypto.js` |
| Stored on disk | Only ciphertext, salts and KDF parameters (`chrome.storage.local`) | — |
| Vault format version | Stored in each record. A vault made by a newer SecureVault is refused, never rewritten. Older vaults are upgraded, and weaker key wrapping (PBKDF2, or no AAD) is redone with Argon2id when you unlock. v4 vaults (Argon2id / AAD) are refused by v0.7 | `lib/migrate.js` |
| Trash | Deleted items are kept 30 days, encrypted with the same data key, on this computer only | `lib/trash.js` |

All crypto uses the browser's Web Crypto API, except Argon2id, which Web Crypto does not offer. It comes from [hash-wasm](https://github.com/Daninet/hash-wasm) (MIT), vendored unchanged in `lib/vendor/` (v4.13.0). Running its WebAssembly needs `'wasm-unsafe-eval'` in the extension's CSP. SecureVault has no crypto code of its own.

## Where secrets live while unlocked

- **The data key is held only by the service worker.** It sits in `chrome.storage.session`, which lives in RAM and is cleared when the browser closes. The service worker also keeps a non-extractable `CryptoKey`.
- **Very secret fields need the master password again (v0.9).** A crypto wallet's seed phrase, its passphrase and private key are not even sent to the popup or vault page with the item. Seeing or copying them needs the master password (`entry:reveal`).
- **Attachments (v0.9)** are stored inside the encrypted vault data, so they are encrypted with the data key like everything else. Their contents leave the service worker only when you open or save a file.
- **Pages get as little as they need.** The popup and vault page receive an item only when you open it. Web pages receive one login only at the moment of filling, and only when the site matches. Authenticator secrets and passkey private keys never leave the service worker. Showing a 2FA secret or exporting it needs the master password again.
- **Auto-lock** happens after idle time (1–60 minutes), when Windows locks, and when the browser closes.
- **Quick unlock with PIN or Windows Hello is a trade-off.** When it is on, auto-lock keeps the data key in session RAM so the PIN can open the vault again. The key is never written to disk. "Lock completely" and **panic lock** wipe it.
- **Panic lock** locks completely, clears the clipboard and closes every SecureVault tab and window. It is in the popup, and you can give it a shortcut at `chrome://extensions/shortcuts`.

## Autofill rules

- Autofill only works on HTTPS pages, only on the exact saved site (subdomains are opt-in per login), and never on shared domains such as `github.io` or `co.uk` (`lib/domain.js`).
- **Nothing is filled without a click.** The list under a field is drawn in a closed shadow root that the page can't read or restyle.
- **Clickjacking protection** (`content/guard.js`, since v0.5) blocks the DOM tricks shown at DEF CON 33:
  - A field hidden through any parent (opacity, `filter: opacity()`, `visibility`, `clip-path`, a tiny size, or pushed off-screen) is never filled. This stops hidden "extra" fields from silently collecting card or address data.
  - The field must be on top. An element drawn over it blocks the fill.
  - A click on SecureVault's own list counts only if it is a real (trusted) click, on our element, while our UI is fully visible, and after the list has been on screen for at least 350 ms.
  - Every case is checked by `tools/preview/attacks.html`. Run `node tools/preview/server.mjs`, then open `http://localhost:5178/tools/preview/attacks.html`. Every row must say PASS.
- **Lookalike sites** (`paypa1.com`, `paypal.com.evil.net`) trigger a warning (`lib/phish.js`).
- **Passkey decisions** are made in SecureVault's own window, which a page can't draw over (`passkey/`).
- **Passkeys in the login field's list (v0.9).** When a site asks for passkeys with conditional mediation and the vault has one for that site, the request waits (no window) until the user picks the passkey in SecureVault's own list under the field. That pick goes through the same clickjacking checks as filling a password. The page's origin must still match the request's origin. An unused request goes back to the browser after 10 minutes.
- **Iframes (v0.9).** The content script also runs in HTTPS frames, but there it only shows the fill list. Logins are matched to the **frame's own address**, never the page around it. Save offers, lookalike warnings and passkeys stay with the top page. A frame can't see whether the page around it makes it transparent or covers it, so before filling inside a frame SecureVault asks the browser (IntersectionObserver v2, `trackVisibility`) whether the field is really drawn unobscured. When the browser can't tell (Firefox has no v2), nothing is filled in frames.
- **Password rules (v0.9).** A suggested password follows the field's `passwordrules` attribute, its `minlength`/`maxlength`, and a small built-in list of sites (`lib/pwrules.js`). It never uses characters the rules leave out.

## Emergency access (v0.7)

- A fresh random 256-bit secret wraps the data key a third time (`record.emergency`), next to the master-password and recovery-key wrappings. The secret is **never stored**. It is split with Shamir's secret sharing over GF(256) into N printed codes (`lib/shamir.js`, `lib/emergency.js`).
- Any K codes plus the vault (this computer, a backup or a sync file) can set a new master password. K-1 codes reveal nothing about the secret. The codes alone open nothing, because the vault file is needed too.
- Each code carries a set id and a CRC-16, so typos, duplicates and codes from an older set are caught before anything is tried.
- Making a new set, or turning the feature off, needs the master password again and makes every older code useless. After the codes have been used once, the set is removed automatically.

## Sharing one item (v0.7)

- The item is encrypted with a new 6-word passphrase (48 random bits), using PBKDF2-SHA256 with 600,000 iterations and AES-256-GCM (`lib/share.js`). It travels as `svshare1:…` text or a `.svshare` file. Send the words by a different route.
- Only the item's current fields go. Password history, passkey private keys, ids and family membership are removed first.
- The expiry date is enforced by SecureVault, not by the cryptography. Anyone with the text and the words can still decrypt it with other software, and the receiver keeps a copy.

## Family vaults (v0.7)

- Each person has an ECDH P-256 key pair kept inside their own encrypted vault. It syncs to their other computers.
- Each family has its own 256-bit key. The `.svfamily` file stores that key once per member, wrapped with ephemeral ECDH, HKDF-SHA256 and AES-256-GCM. The file's items are encrypted with the family key (`lib/family.js`). Nothing in the file is readable without a member's private key.
- **Invite codes contain only a public key.** Before adding someone, both people compare a 6-word fingerprint by phone or in person. This defeats someone swapping the code on the way.
- **Removing a member makes a new family key**, re-encrypts the items and wraps the key only for those who stay. Leaving does the same. The removed person keeps whatever they already saw, so change the important passwords.
- **Trust inside a family:** every member with the key can add, edit and delete items and add members. The file is not signed per member. Only share a family vault with people you trust.
- Vaults that hold family data use format version 3. v0.5 and v0.6 refuse such vaults instead of dropping the family data. v0.4 and older don't check, so update every computer before using family vaults.

## What SecureVault can't protect against

- **Malware on your computer.** A keylogger or a program that reads browser memory can capture the master password or the unlocked key.
- **A weak master password.** PBKDF2 slows down guessing but can't save a short or common password. Setup requires at least 12 characters and shows a strength meter.
- **Another browser extension with broad permissions** that is itself malicious.
- **Someone using your unlocked computer** before auto-lock runs. Use a short auto-lock time, and Win+L.
- **Losing both the master password and the recovery key.** Nobody can open the vault then, including us. Print the emergency kit (Backup → Emergency kit) and turn on automatic backups.
- **Iframes on Firefox** aren't filled, because Firefox can't confirm a frame is visible (see Autofill rules).

## Not done yet

- **No independent security audit yet.** This document and the tests are the first step.
- **The recovery key and emergency codes still use PBKDF2.** They are 192+ bits of randomness, so a memory-hard KDF adds little. A recovery box made before v0.8 keeps no AAD until a new recovery key is made.
- **No rollback protection for sync files.** AAD stops boxes from being swapped, but an older copy of the whole vault can still be put back in the sync folder.
