// Store images: five 1280×800 screenshots per language plus the 440×280 and 1400×560 promo tiles.
//   npm run store-images        → store/images/{en,bn}/*.png and store/images/promo-*.png
// Uses a throw-away demo vault with made-up sites (*.example), never real data.
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { launchExtension, send, setupVault, sleep, waitForShadowButtons } from '../tests/e2e/harness.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT = `${ROOT}store/images/`;
const VIEW = { width: 1280, height: 800 };
const MASTER = 'demo vault for store images 2026';

execFileSync(process.execPath, [`${ROOT}tools/build.mjs`, 'chrome'], { stdio: 'inherit' });

const LOGINS = [
  { title: 'Northwind Bank', username: 'rina.akter@mail.example', password: 'k7#Vq2!mZp9@Lw4s', url: 'https://bank.northwind.example/' },
  { title: 'Contoso Mail', username: 'rina.akter', password: 'summer2024', url: 'https://mail.contoso.example/' },
  { title: 'Fabrikam Shop', username: 'rina.akter@mail.example', password: 'summer2024', url: 'https://shop.fabrikam.example/' },
  { title: 'Tailspin Travel', username: '01712345678', password: 'Q8$wn!3hRz&uT1pE', url: 'https://tailspin.example/' },
  { title: 'Adatum Cloud', username: 'rina@adatum.example', password: 'Lp4%cX9@vB2!nM7q', url: 'https://cloud.adatum.example/', favorite: true },
  { title: 'Litware Forum', username: 'rina_a', password: 'abc12345', url: 'https://forum.litware.example/' },
  { title: 'Wingtip Mobile Wallet', username: '01898765432', password: 'D3!rT8#qWz6&yN1v', url: 'https://wallet.wingtip.example/' },
];
const OTPS = [
  'otpauth://totp/Northwind%20Bank:rina?secret=JBSWY3DPEHPK3PXP&issuer=Northwind%20Bank',
  'otpauth://totp/Contoso%20Mail:rina?secret=KRSXG5CTMVRXEZLU&issuer=Contoso%20Mail',
  'otpauth://totp/Adatum%20Cloud:rina?secret=GEZDGNBVGY3TQOJQ&issuer=Adatum%20Cloud',
  'otpauth://totp/Tailspin:rina?secret=MFRGGZDFMZTWQ2LK&issuer=Tailspin',
];
const SITE_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Northwind Bank: Sign in</title>
<style>
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: linear-gradient(135deg, #0f3d3e, #1f5f4a); min-height: 100vh; display: grid; place-items: center; }
  .card { background: #fff; width: 380px; padding: 36px 34px; border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,.25); }
  h1 { margin: 0 0 4px; font-size: 24px; color: #0f3d3e; } p { margin: 0 0 22px; color: #667; }
  label { display: block; font-size: 13px; font-weight: 600; color: #334; margin: 14px 0 6px; }
  input { width: 100%; box-sizing: border-box; height: 44px; border: 1px solid #ccd; border-radius: 10px; padding: 0 12px; font-size: 15px; }
  button { margin-top: 22px; width: 100%; height: 46px; border: 0; border-radius: 10px; background: #1f5f4a; color: #fff; font-size: 16px; font-weight: 600; }
</style></head><body>
<form class="card"><h1>Northwind Bank</h1><p>Sign in to online banking</p>
<label for="user">Email</label><input id="user" name="email" type="email" autocomplete="username">
<label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password">
<button type="submit">Sign in</button></form></body></html>`;

async function shoot(lang) {
  const dir = `${OUT}${lang}/`;
  mkdirSync(dir, { recursive: true });
  const { browser, extPage, sitePage, errors } = await launchExtension({ viewport: VIEW });
  try {
    const lead = await extPage('pages/help.html');
    await lead.evaluate((l) => localStorage.setItem('svLang', l), lang);
    await lead.close();

    const { page } = await setupVault(extPage, MASTER, {
      onRecoveryWords: async (p) => { await sleep(300); await p.screenshot({ path: `${dir}5-setup-recovery-key.png` }); },
    });
    await send(page, 'setSettings', { language: lang, autoBreachCheck: false, whatsNew: false });
    for (const e of LOGINS) await send(page, 'save', { entry: { type: 'login', ...e } });
    await send(page, 'otp:import', { texts: OTPS });
    await page.close();

    const vault = await extPage('options/options.html');
    await sleep(800);
    await vault.screenshot({ path: `${dir}1-vault.png` });
    await vault.goto(vault.url().replace(/#.*$/, '') + '#otp');
    await vault.reload();
    await sleep(1200);
    await vault.screenshot({ path: `${dir}3-two-factor-codes.png` });
    await vault.goto(vault.url().replace(/#.*$/, '') + '#health');
    await vault.reload();
    await sleep(1500);
    await vault.screenshot({ path: `${dir}4-security-check.png` });
    await vault.close();

    const site = await sitePage('https://bank.northwind.example/', SITE_HTML);
    await site.focus('#user');
    await waitForShadowButtons(site, 'item');
    await sleep(400);
    await site.screenshot({ path: `${dir}2-autofill.png` });
    await site.close();

    if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`);
    console.log(`${lang}: 5 screenshots in store/images/${lang}/`);
  } finally {
    await browser.close();
  }
}

async function promos() {
  const icon = readFileSync(`${ROOT}icons/icon128.png`).toString('base64');
  const { browser } = await launchExtension();
  try {
    for (const [w, h, name, big] of [[440, 280, 'promo-440x280.png', false], [1400, 560, 'marquee-1400x560.png', true]]) {
      const page = await browser.newPage();
      await page.setViewport({ width: w, height: h });
      await page.setContent(`<!doctype html><html><body style="margin:0;width:${w}px;height:${h}px;display:flex;align-items:center;gap:${big ? 48 : 22}px;
        padding:0 ${big ? 110 : 34}px;box-sizing:border-box;font-family:system-ui,sans-serif;color:#fff;
        background:radial-gradient(circle at 20% 20%, #2b7a5f, #123f33 70%)">
        <img src="data:image/png;base64,${icon}" style="width:${big ? 200 : 104}px;height:${big ? 200 : 104}px;flex:none;filter:drop-shadow(0 10px 24px rgba(0,0,0,.35))">
        <div><div style="font-size:${big ? 72 : 34}px;font-weight:800;letter-spacing:-.02em">SecureVault</div>
        <div style="font-size:${big ? 34 : 17}px;opacity:.92;margin-top:${big ? 10 : 4}px;line-height:1.3">${big ? 'Your passwords, passkeys and 2FA codes,<br>locked on your own computer.' : 'Passwords, passkeys &amp; 2FA,<br>locked on your own computer.'}</div>
        ${big ? '<div style="font-size:24px;opacity:.75;margin-top:22px">No server · No tracking · Open source · বাংলা &amp; English</div>' : ''}</div>
      </body></html>`);
      await page.screenshot({ path: `${OUT}${name}` });
      await page.close();
    }
    console.log('promo tiles in store/images/');
  } finally {
    await browser.close();
  }
}

mkdirSync(OUT, { recursive: true });
await shoot('en');
await shoot('bn');
await promos();
