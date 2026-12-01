# Store listing (বাংলা)

**নাম:** Keyhaven: পাসওয়ার্ড ম্যানেজার ও 2FA অথেনটিকেটর

**ছোট বর্ণনা (১৩২ অক্ষরের মধ্যে):**
আপনার কম্পিউটারেই encrypted পাসওয়ার্ড, passkey ও 2FA কোড। কোনো সার্ভার নেই, কোনো ট্র্যাকিং নেই। বাংলা ও English।

**বর্ণনা:**

Keyhaven আপনার পাসওয়ার্ড, passkey আর ২-ধাপের কোড আপনার নিজের কম্পিউটারে একটা encrypted
ভল্টে রাখে, একটা master password দিয়ে লক করা। Keyhaven-এর কোনো সার্ভার নেই, কোনো ট্র্যাকিং নেই।

কেন Keyhaven
• শক্ত encryption: AES-256-GCM, master password-এ Argon2id।
• নিরাপদ autofill: শুধু হুবহু সেই HTTPS সাইটে, শুধু আপনি ক্লিক করলে; লুকানো বা ঢাকা ঘরে কখনো না।
• নকল সাইটের সতর্কতা: paypa1.com-এর মতো ঠিকানায় সাবধান করে।
• নিজস্ব authenticator: TOTP, HOTP, Steam কোড, QR স্ক্যান, Google Authenticator / Aegis / 2FAS / Bitwarden থেকে আনা।
• Passkey: ভল্টেই passkey বানানো ও ব্যবহার।
• সাইটের নিয়ম মেনে পাসওয়ার্ড বানানো, আর পাসওয়ার্ড বদলালে "Update password?"।
• শুধু লগইন না: কার্ড, পরিচয়, নোট, SSH key, API key, Wi-Fi (join QR সহ), software licence, crypto wallet আর ব্যাংক / মোবাইল ব্যাংকিং (bKash, Nagad, Rocket, Upay)।
• Encrypted ফাইল সংযুক্তি: আইটেমের সাথে ছোট ফাইল (NID স্ক্যান, recovery-code PDF)।
• সুরক্ষিত ঘর: wallet-এর seed phrase দেখতে বা কপি করতে আবার master password লাগে।
• নিরাপত্তা পরীক্ষা: দুর্বল, একই, পুরোনো ও ফাঁস হওয়া পাসওয়ার্ড (Have I Been Pwned, k-anonymity), চাইলে সাপ্তাহিক রিমাইন্ডার।
• ভল্ট হারাবে না: ২৪ শব্দের recovery key, encrypted ব্যাকআপ, ৩০ দিনের ট্র্যাশ, জরুরি কিট, বিশ্বাসী মানুষের জন্য জরুরি কোড।
• আমাদের সার্ভার ছাড়াই sync: Google Drive-এর লুকানো ফোল্ডার বা যেকোনো cloud ফোল্ডার; ফাইল সব সময় encrypted।
• পরিবার-ভল্ট ও একটা আইটেম শেয়ার, এটাও সার্ভার ছাড়া।
• Chrome, Edge, Firefox, Bitwarden, LastPass, 1Password থেকে import।

গোপনীয়তা
কিছুই সংগ্রহ করা হয় না। বাইরে যায় শুধু ঐচ্ছিক breach চেক (hash-এর প্রথম ৫ অক্ষর) আর আপনি চালু করলে Google Drive sync। Open source, MIT লাইসেন্স।

Privacy policy: https://mahfuz4223.github.io/keyhaven/privacy.html
Source code: https://github.com/mahfuz4223/keyhaven
Support: https://github.com/mahfuz4223/keyhaven/issues
