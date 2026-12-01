# Uploading Keyhaven to the stores

Everything each store form asks for, in order. Texts to paste are in `listing-en.md`,
`listing-bn.md` and `permissions.md`; images are in `images/`.

Before you start: `npm run verify && npm run build`. That builds `dist/keyhaven-chrome.zip`,
`dist/keyhaven-edge.zip` and `dist/keyhaven-firefox.zip`.

## Release notes for 0.10.1 (paste where a store asks "What's new")

> Google Drive sync now works out of the box. English is the default language for new installs
> (Bangla is one click away). Fixed "1 weak passwords" in the weekly reminder.

Bangla:

> Google Drive sync এখন সরাসরি কাজ করে। নতুন install-এ ভাষা শুরুতে English (বাংলা এক ক্লিকে)।
> সাপ্তাহিক রিমাইন্ডারে "1 weak passwords" লেখা ঠিক করা হয়েছে।

---

## 1. Chrome Web Store

Developer Dashboard → **New item** (or the existing item → **Package** → **Upload new package**)
→ `dist/keyhaven-chrome.zip`.

### Store listing tab

| Field | Value |
|---|---|
| Name / summary | Taken from the package (`Keyhaven: Password Manager & 2FA Authenticator` and the short description). |
| Description | "Description" from `listing-en.md`. Add Bangla with **Add language → বাংলা** and paste from `listing-bn.md`. |
| Category | Productivity → Tools |
| Language | English (+ Bengali) |
| Store icon | `icons/icon128.png` |
| Screenshots (1280×800) | `images/en/1-vault.png` … `5-setup-recovery-key.png` (Bangla page: `images/bn/`) |
| Small promo tile (440×280) | `images/promo-440x280.png` |
| Marquee (1400×560) | `images/marquee-1400x560.png` |
| Official URL | none |
| Homepage URL | `https://github.com/mahfuz4223/keyhaven` |
| Support URL | `https://github.com/mahfuz4223/keyhaven/issues` |
| Mature content | No |

### Privacy practices tab

| Field | Value |
|---|---|
| Single purpose | "Single purpose" from `permissions.md` |
| Permission justifications | One box per permission: copy the "Why Keyhaven needs it" column of `permissions.md` (including `https://*/*` for host permissions) |
| Are you using remote code? | **No, I am not using remote code** |
| Data usage | Tick **Authentication information**, **Personally identifiable information** and **Financial and payment information** (saved cards and bank details) only |
| Certifications | Tick all three (not sold, not used for unrelated purposes, not used for creditworthiness) |
| Privacy policy URL | `https://mahfuz4223.github.io/keyhaven/privacy.html` |

### Distribution tab

Free, Public, all regions.

### Test instructions tab (for reviewers)

> No account is needed. On first run, choose any master password of 12 characters or more and write
> down the recovery key shown. To test autofill, add a login for any HTTPS site and click the Keyhaven
> icon in its password field. Google Drive sync is optional (Settings → Sync).

Press **Submit for review**.

### After the item has its store ID: connect Google Drive

1. Copy the item ID (32 letters) from the top of the item's page in the Developer Dashboard.
   The redirect address is `https://<that-id>.chromiumapp.org/`.
2. Google Cloud Console → APIs & Services → Credentials → the OAuth client
   `205354292202-o91h…apps.googleusercontent.com` → **Authorized redirect URIs** → add that address → Save.
3. OAuth consent screen: set **Publishing status** to **In production**. In "Testing" only the listed
   test users can sign in. Scope used: `.../auth/drive.appdata` only.
4. Install from the store, click "Connect Google Drive" in the store copy and check that it signs in.

---

## 2. Microsoft Edge Add-ons

Partner Center → Edge → **Create new extension** → `dist/keyhaven-edge.zip`.

| Field | Value |
|---|---|
| Availability | Public, all markets |
| Category | Productivity |
| Privacy policy | Yes → `https://mahfuz4223.github.io/keyhaven/privacy.html` |
| Website / support | `https://github.com/mahfuz4223/keyhaven` / `.../issues` |
| Description (en, bn) | "Description" from `listing-en.md` / `listing-bn.md` |
| Search terms | "Edge search terms" from `listing-en.md` |
| Logo (300×300) | `icons/icon128.png` scaled up, or leave it to the package icon |
| Small promo tile (440×280) | `images/promo-440x280.png` |
| Screenshots | same as Chrome |
| Notes for certification | test instructions above + "Permissions: see store/permissions.md in the source repo" |

Edge gives the add-on its own ID. Once it has one, add
`https://<edge-id>.chromiumapp.org/` to the Google OAuth client too (same steps as Chrome).

---

## 3. Firefox Add-ons (AMO)

addons.mozilla.org → Developer Hub → **Submit a New Add-on** → On this site →
`dist/keyhaven-firefox.zip`.

| Field | Value |
|---|---|
| Source code | **Yes**: upload a zip of the git repo (`git archive -o keyhaven-src.zip HEAD`). Needed because of the minified hash-wasm file. |
| Name | Keyhaven: Password Manager & 2FA Authenticator |
| Add-on URL | `keyhaven` |
| Summary | "Firefox summary" from `listing-en.md` |
| Description | "Description" from `listing-en.md` |
| Categories | Privacy & Security |
| Support email / site | `https://github.com/mahfuz4223/keyhaven/issues` |
| License | MIT |
| Privacy policy | Paste `PRIVACY.md` (or link https://mahfuz4223.github.io/keyhaven/privacy.html) |
| Notes to reviewer | Paste `firefox-review-notes.md` |
| Screenshots | `images/en/*.png` |

Google Drive sign-in on Firefox uses a different redirect address than Chrome
(`https://<hash>.extensions.allizom.org/`, made from the add-on id). To get it: open
`about:debugging` → This Firefox → Keyhaven → **Inspect**, run `browser.identity.getRedirectURL()`
in the console, and add the result to the OAuth client's redirect URIs.

---

## 4. After all three are live

- `git tag v0.10.1 && git push origin main v0.10.1`. The release workflow builds the zips and
  publishes them with SHA-256 sums.
- Add the store links to `README.md`.
