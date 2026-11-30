# Keyhaven — Chrome পাসওয়ার্ড সুরক্ষা Extension (v0.10)

Chrome-এর নিজের পাসওয়ার্ড সেভিং বন্ধ করে master password দিয়ে লক করা, পুরোপুরি local ও AES-256 encrypted একটা vault।
কোনো সার্ভার নেই, কোনো analytics নেই। বাইরের লাইব্রেরি শুধু একটা: Argon2id-এর জন্য [hash-wasm](https://github.com/Daninet/hash-wasm) (MIT, `lib/vendor`-এ হুবহু রাখা)।

> **English:** see the main [README](../README.md). Keyhaven is a Chrome, Edge and Firefox extension that keeps your passwords in a local vault,
> encrypted with AES-256-GCM and locked by a master password (Argon2id). No server, no analytics.
> Security model: [SECURITY.md](../SECURITY.md) · Privacy: [PRIVACY.md](../PRIVACY.md) ·
> Contributing: [CONTRIBUTING.md](../CONTRIBUTING.md) · License: [MIT](../LICENSE)

## Chrome-এ চালানো (Developer mode)

1. Chrome-এ `chrome://extensions` খুলুন।
2. ওপরে ডানে **Developer mode** চালু করুন।
3. **Load unpacked** চেপে এই repo-র ফোল্ডারটা (যেখানে `manifest.json` আছে) বাছুন।
4. সেটআপ পেজ নিজে থেকে খুলবে: master password → recovery key লিখে রাখা → Chrome থেকে import।

কোড বদলালে `chrome://extensions`-এ Keyhaven-এর ↻ (reload) বাটন চাপুন।

## কী কী আছে (PRD-এর P0)

| ID | ফিচার | কোথায় |
|---|---|---|
| F1 | Master password (১২+ অক্ষর, strength meter) | `options/`, `lib/vault.js` |
| F2 | ২৪ শব্দের recovery key, একবারই দেখানো | `lib/wordlist.js`, `lib/vault.js` |
| F3 | Lock / unlock, ভুল হলে ১, ২, ৪, ৮… সেকেন্ড অপেক্ষা | `background/service-worker.js` |
| F4 | Auto-lock: নিষ্ক্রিয়তা (১–৬০ মিনিট, ডিফল্ট ৫), ব্রাউজার বন্ধ, Win+L | service worker (`alarms`, `idle`, `storage.session`) |
| F5 | Chrome-এর পাসওয়ার্ড সেভিং বন্ধ, অবস্থা ড্যাশবোর্ডে | `chrome.privacy` |
| F6 | Chrome CSV import + CSV ও Chrome-এর কপি মোছার গাইড | `lib/csv.js`, Import পেজ |
| F7 | Entry যোগ / এডিট / মোছা / সার্চ | Vault পেজ, popup |
| F8 | Autofill: শুধু হুবহু একই সাইট, শুধু HTTPS, ক্লিক করলেই | `content/content.js`, `lib/domain.js` |
| F9 | লগইনের পর "সেভ করবেন?" বার | `content/content.js` |
| F10 | Password generator (`crypto.getRandomValues`) | `lib/generator.js` |

### v0.9-এ যোগ হয়েছে: আরও ধরনের আইটেম, ফাইল, ফ্রেম ও passkey তালিকা
| ফিচার | কী করে | কোথায় |
|---|---|---|
| **নতুন আইটেম** | SSH key, API key / টোকেন, Wi-Fi (ফোনে যোগ দেওয়ার QR-সহ), সফটওয়্যার লাইসেন্স, ক্রিপ্টো ওয়ালেট, ব্যাংক / bKash / Nagad / Rocket / Upay। ঠিকানা-পরিচয়ে NID, জন্ম তারিখ, পাসপোর্ট। নতুন আইটেমের ফর্মে "আরও ধরন…" থেকে বাছুন | `lib/itemtypes.js` (এক schema থেকে যাচাই, তালিকা, ফর্ম, popup-এর বিস্তারিত) |
| **খুব গোপন ফিল্ড** | ওয়ালেটের seed phrase, তার passphrase ও private key popup বা ভল্ট পেজেও যায় না; দেখতে বা কপি করতে আবার master password লাগে | `entry:reveal` |
| **ফাইল সংযুক্তি** | যেকোনো আইটেমে ছোট ফাইল (প্রতিটা ২ MB পর্যন্ত, আইটেমে ১০টা, মোট ২৫ MB), ভল্টের ভেতরেই encrypted, তাই sync, ব্যাকআপ ও ট্র্যাশেও যায় (শেয়ারে যায় না) | `lib/attachments.js` |
| **2FA ব্যাকআপ কোড** | প্রতিটা authenticator অ্যাকাউন্টে সাইটের দেওয়া এককালীন কোড, ব্যবহার হলে টিক; তালিকায় "ব্যাকআপ N" | `lib/itemtypes.js` `cleanRecoveryCodes` |
| **"পাসওয়ার্ড আপডেট করবেন?"** | পাসওয়ার্ড বদলানোর ফর্মে (বর্তমান + নতুন + আবার) নতুনটা ধরে; ইউজারনেম না থাকলে পুরোনো পাসওয়ার্ড দিয়ে ঠিক লগইনটা খুঁজে আপডেট করে, পুরোনোটা history-তে যায় | `content/content.js` `passwordChange`, `background/together.js` `accountFor` |
| **সাইটের পাসওয়ার্ড নিয়ম** | নতুন পাসওয়ার্ড বানানোর সময় ঘরের `passwordrules`, `minlength`/`maxlength` আর ছোট একটা সাইট-তালিকা মেনে চলে, তাই প্রথমবারেই সাইট নেয় | `lib/pwrules.js` |
| **ফ্রেমের ভেতরে autofill** | ব্যাংক, পেমেন্ট বা SSO-র iframe-এও তালিকা আসে, মেলানো হয় ফ্রেমের নিজের ঠিকানার সাথে (চারপাশের পেজের সাথে কখনো না)। বসানোর আগে ব্রাউজারকে জিজ্ঞেস করে ফ্রেমটা সত্যিই দেখা যাচ্ছে কিনা (IntersectionObserver v2) | `content/guard.js` `frameVisible` |
| **লগইন ঘরের তালিকায় passkey** | সাইট conditional mediation চাইলে (`autocomplete="username webauthn"`) Keyhaven-এর passkey লগইন ঘরের নিচের তালিকাতেই আসে, এক ক্লিকে সাইন-ইন | service worker `cs:passkeyUse` |
| **সাপ্তাহিক মনে করানো** | চালু করলে (বন্ধ থাকে) সপ্তাহে একবার notification: কয়টা ফাঁস/দুর্বল পাসওয়ার্ড, সাথে ঠিক করার বাটন। লক থাকলেও চলে, শুধু সংখ্যা রাখে | `lib/nudge.js`, `background/health.js` |

### v0.2-এ যোগ হয়েছে
- **ইউজারনেম আধা-লুকানো** (`ra•••@gmail.com`, `•••123`) popup, vault পেজ ও ওয়েবসাইটের লগইন লিস্টে। সেটিংসে "লিস্টে পুরো ইউজারনেম দেখান" দিয়ে বদলানো যায়।
- **নতুন popup:** সার্চ, "এই সাইটে" অংশ, আইটেম খুললে বিস্তারিত (দেখুন/কপি/সাইট খুলুন/বসান), popup থেকেই যোগ ও এডিট, জেনারেটর, নিচে ট্যাব বার। কীবোর্ড: `/` সার্চ, ↑↓ লিস্টে চলা, Enter খোলা, Esc ফেরত।
- **F11 Clipboard auto-clear:** কপি করা পাসওয়ার্ড ৩০ সেকেন্ড (বা সেটিংসে বাছাই করা সময়) পর মুছে যায়, popup বন্ধ থাকলেও (offscreen document দিয়ে)।
- **F12 নিরাপত্তা পরীক্ষা:** স্কোর, দুর্বল ও একাধিক সাইটে একই পাসওয়ার্ডের তালিকা, এক ক্লিকে বদলানো।
- **F14 Encrypted ব্যাকআপ ও রিস্টোর:** `.khvault` ফাইল, master password দিয়ে লক করা; রিস্টোরে কিছু মোছে না, নতুনগুলো যোগ করে।

### v0.7-এ যোগ হয়েছে: একসাথে (পরিবার ও শেয়ার)
ভল্ট পেজের নতুন "পরিবার ও শেয়ার" অংশে।

| ফিচার | কী করে | কোথায় |
|---|---|---|
| **জরুরি অ্যাক্সেস** | বিশ্বাসী কয়েকজনকে একটা করে কোড দিন (যেমন ৩ জনকে, যেকোনো ২ জন একসাথে হলেই চলবে)। আপনি অসুস্থ হলে বা master password ও recovery key দুটোই হারালে, তাঁরা লক পেজের "জরুরি কোড দিয়ে খুলুন" থেকে নতুন master password দিতে পারবেন। একজন একা কিছু পারবেন না, আর আপনার কম্পিউটার বা ব্যাকআপ ফাইলও লাগবে। প্রতিটা কোড আলাদা পাতায় প্রিন্ট হয়; টাইপের ভুল ধরা পড়ে; ব্যবহার হলে বা নতুন বানালে পুরোনো কোড অকেজো হয় | `lib/shamir.js`, `lib/emergency.js` |
| **একটা আইটেম শেয়ার** | এডিটরের "শেয়ার করুন": আইটেমটা নতুন ৬-শব্দের পাসফ্রেজে লক হয়ে `khshare1:…` লেখা বা `.khshare` ফাইল হয়। লেখা একভাবে, শব্দগুলো অন্যভাবে (ফোনে) পাঠান। মেয়াদ ১ / ৭ / ৩০ দিন বা মেয়াদ ছাড়া। আগের পাসওয়ার্ড ও passkey যায় না | `lib/share.js` |
| **পরিবার-ভল্ট** | Wi-Fi, Netflix, বিলের পাসওয়ার্ড পরিবারের সাথে শেয়ার। একটা encrypted `.khfamily` ফাইল, যেটা শেয়ার করা Google Drive / OneDrive ফোল্ডারে থাকে; কোনো সার্ভার নেই। সদস্য যোগ: তাঁর আমন্ত্রণ কোড পেস্ট করে ৬টা শব্দ ফোনে মিলিয়ে নিন। আইটেম পরিবারে দিতে এডিটরে "কোথায় রাখবেন" বদলান। পরিবারের আইটেম autofill, popup, সার্চ সবখানে চলে। কাউকে বাদ দিলে নতুন চাবি তৈরি হয় | `lib/family.js`, `options/together.js` |
| **Vault format 3** | পরিবারের চাবি আর জরুরি অ্যাক্সেস vault-এ থাকে, তাই v0.5 এমন vault খোলে না (নষ্ট না করার জন্য)। সব কম্পিউটারে আগে আপডেট করুন | `lib/migrate.js` |

**জানা সীমা:** পরিবার-ভল্ট শুধু Chrome/Edge-এ (ফাইল খোলার API লাগে), আর ফাইলটা sync হয় ভল্ট পেজ খোলা থাকলে। শেয়ারের মেয়াদ Keyhaven মানে, কিন্তু যিনি পেলেন তাঁর কাছে কপি থাকে। পরিবারের সদস্যরা সবাই আইটেম বদলাতে ও সদস্য যোগ করতে পারেন, তাই শুধু ভরসার মানুষদের রাখুন।

### v0.5-এ যোগ হয়েছে: ভরসা ও নিরাপত্তা
| ফিচার | কী করে | কোথায় |
|---|---|---|
| **Clickjacking থেকে সুরক্ষা** | DEF CON 33-এ দেখানো কৌশলগুলো আটকায়। কোনো parent দিয়ে লুকানো ঘরে (opacity, filter, clip-path, ছোট করে, পর্দার বাইরে সরিয়ে) কিছু বসায় না। ঘরের ওপরে অন্য কিছু থাকলে বসায় না। Keyhaven-এর লিস্টে ক্লিক তখনই গোনা হয়, যখন সেটা আসল ক্লিক, লিস্ট পুরো দেখা যাচ্ছে, আর অন্তত ৩৫০ ms ধরে পর্দায় আছে | `content/guard.js` |
| **আক্রমণ পরীক্ষার পেজ** | ১৭টা কৌশল চালিয়ে দেখে; সব PASS হতে হবে: `node tools/preview/server.mjs` চালিয়ে `http://localhost:5178/tools/preview/attacks.html` খুলুন | `tools/preview/attacks.html` |
| **প্যানিক লক** | popup-এর "প্যানিক লক": পুরোপুরি লক, clipboard মোছা, Keyhaven-এর সব ট্যাব ও উইন্ডো বন্ধ। কীবোর্ড শর্টকাট `chrome://extensions/shortcuts`-এ নিজে দিন (Chrome ৪টার বেশি শর্টকাট আগে থেকে দিতে দেয় না) | service worker `panicLock` |
| **ট্র্যাশ** | মোছা আইটেম ৩০ দিন ট্র্যাশে থাকে, ফেরত আনা যায়। ট্র্যাশ encrypted, শুধু এই কম্পিউটারে; মোছা sync-এ আগের মতোই যায়, ফেরত আনলে sync-এও ফেরত আসে | `lib/trash.js`, ভল্ট পেজের "ট্র্যাশ" |
| **আপনা-আপনি ব্যাকআপ** | প্রতিদিন / ৭ / ১৪ / ৩০ দিন পরপর `Downloads/Keyhaven`-এ encrypted `.khvault` ফাইল, vault লক থাকলেও; শেষ ৫টা রাখে। ৩০ দিনের বেশি ব্যাকআপ না হলে সতর্ক করে | service worker `autoBackup`, ব্যাকআপ পেজ |
| **জরুরি কিট** | এক পাতার প্রিন্ট: recovery key, ফেরত আনার ধাপ, ব্যাকআপ কোথায়। সেটআপে শব্দসহ, পরে ব্যাকআপ পেজ থেকে খালি কিট | `options/options.js` `printKit` |
| **Vault format version** | নতুন version-এর vault পুরোনো extension খোলে না বা নষ্ট করে না; পুরোনো vault unlock-এর সময় আপগ্রেড হয়, আর কম iteration থাকলে নতুন করে wrap হয় | `lib/migrate.js` |
| **SECURITY.md ও CI** | কী encrypted, কোথায় থাকে, কী থেকে বাঁচায় না; GitHub Actions-এ প্রতি push-এ test ও build | `SECURITY.md`, `.github/workflows/ci.yml` |

### নতুন (v0.4-এর পরে): Passkey
| ফিচার | কী করে | কোথায় |
|---|---|---|
| **Passkey সেভ** | কোনো সাইট `navigator.credentials.create()` চাইলে Keyhaven-এর নিজের উইন্ডো খোলে: "সেভ করুন" চাপলে ES256 (P-256) key pair বানিয়ে private key vault-এ encrypted রাখে, সাইটে যায় শুধু public key ("none" attestation)। আগের লগইন থাকলে তার সাথেই রাখা যায় | `lib/passkey.js`, service worker `passkeyRequest`, `passkey/` |
| **Passkey দিয়ে সাইন-ইন** | `navigator.credentials.get()`-এ ওই সাইটের passkey থাকলে উইন্ডোতে অ্যাকাউন্ট বেছে সাইন-ইন। Vault লক থাকলে উইন্ডোতেই unlock | একই |
| **ব্রাউজারের নিজেরটাও চলে** | Keyhaven-এ passkey না থাকলে, ES256 না চাইলে, security key চাইলে, বা উইন্ডোতে "অন্য ডিভাইস" চাপলে ব্রাউজারের নিজের passkey dialog আগের মতোই চলে। সেটিংসে পুরোটা বন্ধ করা যায় | `content/passkey-page.js` |
| **নিরাপত্তা** | সিদ্ধান্ত হয় extension-এর আলাদা উইন্ডোতে, তাই পেজ তার ওপর কিছু আঁকতে বা ক্লিক করাতে পারে না (clickjacking)। rpId শুধু পেজের নিজের ডোমেইন বা তার parent, `co.uk`/`github.io`-এর মতো public suffix কখনো না। Private key কখনো service worker-এর বাইরে যায় না, ভল্ট পেজও পায় না | service worker, `lib/passkey.js` |

**জানা সীমা:** iframe-এর ভেতরের passkey অনুরোধ এখনো ব্রাউজারের কাছেই যায়। লগইন ঘরের তালিকায় passkey (conditional mediation) v0.9 থেকে Keyhaven দেখায়, তবে ওই সাইটের passkey Keyhaven-এ থাকলে তখন ব্রাউজারের নিজের passkey তালিকা আসে না। Sign count সব সময় ০ (sync হওয়া passkey-র নিয়ম মেনে)। Vault লক থাকলে কোন সাইটে passkey আছে তা জানতে `pkIndex`-এ সাইটের salted hash রাখা হয়।

### v0.4-এ যোগ হয়েছে: আলাদা Authenticator (Google Authenticator-এর মতো)
| ফিচার | কী করে | কোথায় |
|---|---|---|
| **2FA কোড ট্যাব** | popup-এ নতুন "2FA কোড" ট্যাব আর ভল্ট পেজে "2FA কোড" অংশ: সব অ্যাকাউন্টের চলমান কোড, বাকি সেকেন্ডের রিং, শেষ ৫ সেকেন্ডে পরের কোড, ক্লিক করলেই কপি (clipboard আপনা-আপনি মোছে), সার্চ, প্রিয়, টেনে সাজানো | `lib/authenticator.js` |
| **QR স্ক্যান** | popup-এ "এই পেজের QR স্ক্যান করুন" (খোলা ট্যাবের ছবি থেকে), ভল্ট পেজে "স্ক্রিন থেকে স্ক্যান", ছবি টেনে আনা/বাছা/Ctrl+V। QR পড়া ও বানানো extension-এর নিজের কোডে, কিছু ডাউনলোড বা বাইরে পাঠানো হয় না | `lib/qr.js` |
| **Google Authenticator থেকে আনা ও সেখানে নেওয়া** | `otpauth-migration://` export QR (একাধিক QR-এর ব্যাচসহ) পড়ে; উল্টো দিকে Google Authenticator-এ স্ক্যান করার transfer QR বানায় | `lib/otp.js` |
| **অন্য অ্যাপ** | Aegis, 2FAS, andOTP (পাসওয়ার্ড ছাড়া export), Bitwarden JSON, আর `otpauth://` লিংকের তালিকা; export: প্রতিটা অ্যাকাউন্টের QR বা `.txt` লিংক ফাইল | `lib/otp.js` |
| **TOTP, HOTP, Steam Guard** | SHA-1/256/512, ৬–১০ সংখ্যা, যেকোনো সময়-সীমা; কাউন্টার-ভিত্তিক কোড; Steam-এর ৫ অক্ষরের কোড; ঘড়ি ভুল থাকলে সংশোধন (± সেকেন্ড) | `lib/otp.js` |
| **সাইটে বসানো** | `Alt+Shift+O` / ডান-ক্লিক / OTP ঘরের লিস্ট এখন authenticator অ্যাকাউন্টও দেখায় — যুক্ত লগইনের সাইটে বা অ্যাকাউন্টে লেখা সাইটে | service worker `codesForPage` |
| **লগইন থেকে আনা** | যেসব লগইনে 2FA secret আছে, এক ক্লিকে সেগুলো authenticator-এ (লগইনের সাথে যুক্ত অবস্থায়) | `otp:fromLogins` |
| **নিরাপত্তা** | অ্যাকাউন্টগুলো ভল্টের সাধারণ আইটেম (`type: "otp"`), তাই encrypted, sync ও ব্যাকআপ হয়। popup/পেজ শুধু কোড পায়; গোপন key, QR বা export দেখাতে আবার master password লাগে | `lib/vault.js`, service worker |

### v0.3-এ যোগ হয়েছে
| ফিচার | কী করে | কোথায় |
|---|---|---|
| **TOTP / 2FA কোড** | লগইনে 2FA secret (Base32 বা `otpauth://` লিংক) রাখা যায়; popup ও ভল্ট পেজে চলমান ৬ সংখ্যার কোড, কপি বাটন, আর ওয়েবসাইটের OTP ঘরে বসানো | `lib/totp.js` (RFC 6238, Web Crypto) |
| **Subdomain অপশন** | প্রতিটা লগইনে "সব subdomain-এও বসান"। ডিফল্ট আগের মতো হুবহু মিল। `github.io`, `co.uk`-এর মতো শেয়ার করা ডোমেইনে কখনো চলে না | `lib/domain.js` |
| **একাধিক URL** | এক লগইনে কয়েকটা ঠিকানা | `lib/domain.js`, এডিটর |
| **বাংলা / English** | সেটিংস বা পেজের ওপরের ভাষা বাছাই; popup, ভল্ট পেজ, ওয়েবসাইটের বক্স, ডান-ক্লিক মেনু সব বদলায় | `lib/i18n.js`, `lib/i18n-en.js` |
| **Secure Notes, কার্ড, ঠিকানা** | নতুন আইটেমের ধরন; checkout ও ঠিকানার ফর্মে ক্লিক করে বসানো | `lib/vault.js`, `content/content.js` |
| **Custom field, ট্যাগ, প্রিয়** | যেকোনো আইটেমে নিজের ফিল্ড (গোপন রাখা যায়), ট্যাগ দিয়ে ফিল্টার, প্রিয় আইটেম ওপরে | `lib/editor.js` |
| **Password history** | পাসওয়ার্ড বদলালে আগেরটা (শেষ ২০টা) থেকে যায়, এডিটরে দেখা/কপি করা যায় | `lib/vault.js` |
| **PIN দিয়ে দ্রুত unlock** | ৪–১২ সংখ্যার PIN; ৫ বার ভুল, ব্রাউজার বন্ধ, বা নির্দিষ্ট সময় (ডিফল্ট ১২ ঘণ্টা) পেরোলে master password লাগবে | service worker |
| **Windows Hello** | একই দ্রুত unlock, WebAuthn দিয়ে; signature service worker নিজে যাচাই করে (ES256 / RS256) | `options/options.js`, service worker |
| **পুরোনো পাসওয়ার্ড** | নিরাপত্তা পরীক্ষায় বেশি দিন না বদলানো পাসওয়ার্ডের তালিকা (৩ মাস – ২ বছর, সেটিংসে) | service worker `health` |
| **নকল সাইটের সতর্কতা** | `paypa1.com`, `paypall.com`, `paypal.com.evil.net`, `paypal-secure.com` ধরনের ঠিকানায় লগইন ফর্ম থাকলে সতর্ক করে; "এই সাইট ঠিক আছে" চাপলে আর দেখায় না | `lib/phish.js` |
| **কীবোর্ড শর্টকাট** | `Ctrl+Shift+L` লগইন, `Alt+Shift+O` 2FA কোড, `Alt+Shift+G` পাসওয়ার্ড বানানো, `Alt+Shift+S` popup | `manifest.json` `commands` |
| **ডান-ক্লিক মেনু** | যেকোনো লেখার ঘরে: লগইন / 2FA কোড / শক্ত পাসওয়ার্ড | `contextMenus` |
| **সাইন-আপে পাসওয়ার্ড সাজেস্ট** | নতুন অ্যাকাউন্টের ফর্মে পাসওয়ার্ড ঘরে ক্লিক করলে এলোমেলো পাসওয়ার্ড বসানোর প্রস্তাব (পাসওয়ার্ড + confirm দুই ঘরেই) | `content/content.js` |
| **আরও import** | Chrome/Edge, Firefox, Bitwarden, LastPass, 1Password CSV — ফরম্যাট নিজে চিনে নেয়; Bitwarden/LastPass-এর নোট, ট্যাগ, 2FA, ফিল্ডও আসে | `lib/csv.js` |
| **ফোল্ডার sync** | সার্ভার ছাড়া: Google Drive / OneDrive / Dropbox ফোল্ডারে একটা encrypted ফাইল; প্রতিটা আইটেম আলাদা করে মেলায় (নতুনটা জেতে, মোছা আইটেম ফেরত আসে না) | `lib/sync.js`, ভল্ট পেজের Sync |
| **Edge ও Firefox build** | `npm run build` → `dist/chrome`, `dist/edge`, `dist/firefox` ও zip | `tools/build.mjs` |

**দ্রুত unlock-এর আপস (জেনে রাখুন):** PIN বা Windows Hello চালু থাকলে, auto-lock-এর পর vault-এর চাবি মুছে না ফেলে ব্রাউজারের RAM-এ (`storage.session`) রেখে দেওয়া হয়, যাতে PIN দিয়ে খোলা যায়। ডিস্কে কিছু লেখা হয় না, ব্রাউজার বন্ধ হলেই মুছে যায়। Popup-এর "পুরোপুরি লক করুন" চাপলে চাবিও মুছে যায়। PIN বা Hello চালু না করলে আগের মতোই লক হলে চাবি মুছে যায়।

**Sync কীভাবে:** দুই কম্পিউটারে একই vault (একই data key) থাকে। দ্বিতীয় কম্পিউটারে সেটআপের সময় "Sync ফাইল থেকে শুরু করুন", বা আগে থেকে vault থাকলে "আগের sync ফাইল বাছুন" → দুটো মিলিয়ে এক হয় (তখন থেকে প্রথমটার master password ও recovery key)। মুছে ফেলা আইটেমের শুধু id আর সময় (tombstone) এক বছর রাখা হয়। Sync চলে শুধু ভল্ট পেজ খোলা থাকলে (Chrome-এর File System Access API service worker থেকে চলে না)।

**Firefox:** service worker-এর বদলে background page; `offscreen` নেই, তাই clipboard সরাসরি মোছে। Firefox-এ ফোল্ডার sync চলে না (File System Access API নেই), আর `chrome://` লিংকের বাটনগুলো কাজ করবে না। Firefox MV3-এ সাইটের অনুমতি (`https://*/*`) ইনস্টলের পর `about:addons` থেকে নিজে চালু করতে হতে পারে।

## নিরাপত্তার নকশা

- একটা র‍্যান্ডম 256-bit **data key** সব entry encrypt করে (AES-256-GCM, প্রতিবার নতুন 12-byte IV)।
- Data key দুইবার "wrap" করে রাখা: master password থেকে **Argon2id** (64 MiB memory, 3 pass, 16-byte salt) দিয়ে, আর recovery key থেকে। পুরোনো vault (PBKDF2) পরের unlock-এ নিজে থেকেই Argon2id-এ চলে যায়।
- প্রতিটা ciphertext তার কাজের সাথে বাঁধা (AES-GCM AAD), তাই এক জায়গার ciphertext অন্য জায়গায় বসালে খোলে না। ফাইলে লেখা KDF মান সীমার বাইরে হলে সেই ফাইল বাতিল হয়।
- `chrome.storage.local`-এ শুধু ciphertext থাকে। Unlock অবস্থায় data key থাকে service worker-এর মেমোরিতে ও `chrome.storage.session`-এ (শুধু RAM, ব্রাউজার বন্ধ হলে মুছে যায়, content script পড়তে পারে না)। এটা দরকার কারণ MV3 service worker কিছুক্ষণ পর পর বন্ধ হয়ে যায়।
- Content script কোনো পাসওয়ার্ড রাখে না। Fill করার মুহূর্তে service worker নিজে পেজের ঠিকানা (sender URL) মিলিয়ে একটা entry দেয়।
- Popup / vault পেজ ছাড়া কেউ entry-র তালিকা বা অন্য সাইটের পাসওয়ার্ড চাইতে পারে না।
- `innerHTML` বা `eval` কোথাও নেই। Page UI closed Shadow DOM-এ।

### PRD থেকে যেখানে আলাদা
- **Host permission `https://*/*` লাগছে।** PRD-এর ছোট permission তালিকায় (`activeTab`) পেজে login ফর্ম চেনা ও সেভের প্রস্তাব (F9) সম্ভব না। Web Store রিভিউতে এর justification লিখতে হবে।
- **Chrome-এর পুরোনো পাসওয়ার্ড এক ক্লিকে মোছা:** PRD বলেছিল extension এটা পারে না। আসলে `chrome.browsingData.removePasswords` আছে, তাই import-এর পর একটা বাটন দেওয়া হয়েছে (ঐচ্ছিক `browsingData` permission, ক্লিক করলেই চাওয়া হয়, কাজ শেষে ফেরত দেওয়া হয়)। এটা আসল Chrome-এ এখনো পরীক্ষা করা হয়নি।

## টেস্ট ও মান যাচাই

প্রথমবার `npm ci` চালান (শুধু dev টুল: ESLint, TypeScript, Puppeteer; extension-এ এগুলো যায় না)।

| কমান্ড | কী করে |
|---|---|
| `npm test` | Unit test (Node-এর নিজের test runner), service worker-এর message handler-সহ (`tests/fake-chrome.js`-এর নকল `chrome.*` দিয়ে) |
| `npm run coverage` | একই test, `lib/`-এর coverage-এর ন্যূনতম সীমাসহ (lines 95%, branches 80%, functions 90%) |
| `npm run e2e` | `dist/chrome` বানিয়ে আসল Chrome-এ (Chrome for Testing) চালায়: সেটআপ, সেভ, autofill, অন্য সাইটে না বসানো, লক/আনলক, আর `tests/e2e/fixtures`-এর ৭টা লগইন পেজ (clickjacking-সহ); v0.9: iframe-এ বসানো ও স্বচ্ছ ফ্রেমে না বসানো, পাসওয়ার্ড বদলানোর ফর্ম, `passwordrules`, লগইন ঘরের তালিকায় passkey |
| `npm run lint` | ESLint |
| `npm run typecheck` | `lib/`-এর JSDoc type check (`tsc --checkJs`) |
| `npm run check` | manifest / package / CHANGELOG-এর version মেলে কি না, bn/en locale key, vendored hash-wasm npm-এর সাথে হুবহু কি না, পেজের ফাইলগুলো আছে কি না |
| `npm run verify` | check + lint + typecheck + coverage একসাথে |

CI (`.github/workflows/ci.yml`) প্রতি push ও PR-এ এগুলো সব চালায়, e2e-সহ।

```powershell
npm test
```

Crypto round-trip, ভুল password, recovery, IV, autofill-এর সাইট মেলানো (`paypa1.com`, `paypal.com.evil.net` বাদ), subdomain ও একাধিক URL, নকল সাইট চেনা, TOTP (RFC 6238-এর test vector), Chrome/Firefox/Bitwarden/LastPass/1Password CSV, কার্ড/ঠিকানা/নোট, password history, sync merge, ১,০০০ entry import, generator।

UI ব্রাউজারে দেখার জন্য একটা preview আছে, যেটা আসল service worker কোডকে নকল `chrome.*` API দিয়ে চালায়:

```powershell
node tools/preview/server.mjs
```

তারপর `http://localhost:5178/options/options.html` বা `http://localhost:5178/popup/popup.html` খুলুন। (Preview-এর ডেটা ব্রাউজারের localStorage-এ থাকে, encrypted অবস্থায়।)

## Release ও Store

1. `CHANGELOG.md`-এর "Unreleased" অংশকে নতুন version বানান, আর `manifest.json`, `package.json`-এ একই version দিন (`npm version <x.y.z> --no-git-tag-version` package দুটো বদলায়)।
2. `npm run verify && npm run e2e`
3. `git tag v<x.y.z>` আর push করুন। `.github/workflows/release.yml` Chrome, Edge ও Firefox zip, `SHA256SUMS.txt` আর CHANGELOG থেকে নোট নিয়ে GitHub Release বানায়।

Build deterministic: একই সোর্স থেকে যেকোনো OS-এ হুবহু একই zip হয় (ফাইল সাজানো, এক তারিখ, LF line ending), তাই যে কেউ নিজে build করে release-এর SHA-256 মিলিয়ে দেখতে পারেন।

Store-এ জমা দেওয়ার সব কিছু `store/`-এ: বাংলা ও ইংরেজি listing, প্রতিটা permission-এর কারণ (`store/permissions.md`), Firefox reviewer-এর নোট, আর ছবি (`store/images/`: প্রতি ভাষায় ১২৮০×৮০০-এর ৫টা screenshot, ৪৪০×২৮০ promo, ১৪০০×৫৬০ marquee)। ছবি নতুন করে বানাতে: `npm run store-images` (বানানো ডেমো ডেটা দিয়ে)। Privacy policy: `PRIVACY.md`।

## Edge ও Firefox

```powershell
npm run build
```

`dist/chrome`, `dist/edge`, `dist/firefox` ফোল্ডার আর প্রতিটার zip বানায়। Edge-এ `edge://extensions` → Developer mode → Load unpacked → `dist/edge`। Firefox-এ `about:debugging#/runtime/this-firefox` → Load Temporary Add-on → `dist/firefox/manifest.json`।

## এখনো যা আসল ব্রাউজারে স্বয়ংক্রিয় পরীক্ষায় নেই
সেটআপ, সেভ, autofill (iframe-সহ), লক/আনলক, পাসওয়ার্ড আপডেট, passkey তালিকা আর সাহায্য পেজ এখন আসল Chrome-এ `npm run e2e` দিয়ে পরীক্ষা হয়। বাকিগুলো এখনো হাতে দেখতে হয়: কীবোর্ড শর্টকাট ও ডান-ক্লিক মেনু, extension পেজ থেকে Windows Hello (Chrome সংস্করণ অনুযায়ী আটকে যেতে পারে), extension পেজ থেকে Google Drive ফোল্ডারে sync ফাইল লেখা, সাপ্তাহিক notification, ফাইল সংযুক্তি ডাউনলোড, আর পুরো Firefox build (Firefox-এ IntersectionObserver v2 নেই, তাই সেখানে iframe-এ কিছু বসানো হয় না)।
