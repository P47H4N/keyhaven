// "What's new": highlights of the installed version (lib/whatsnew.js), in the user's language.
import { t, translateDom, setLang, getLang } from '../lib/i18n.js';
import { releasesFor } from '../lib/whatsnew.js';
import { installErrorLog } from '../lib/errorlog.js';

installErrorLog('whatsnew');

const $ = (s) => document.querySelector(s);
const version = chrome.runtime.getManifest().version;

// The service worker opens this page with ?from=<previous version> after an update, so the
// page lists every release the user skipped. Opened by hand (Help, Settings) it shows the current one.
const from = new URLSearchParams(location.search).get('from');
const lang = getLang();
const { fresh, older } = releasesFor(version, from, lang);

$('#title').textContent = t('Keyhaven {v}-এ নতুন কী আছে', { v: version });
if (from && from !== version) {
  $('#from').textContent = t('আপনি {old} থেকে {v}-এ আপডেট করেছেন।', { old: from, v: version });
  $('#from').hidden = false;
}

const dateFmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'bn-BD', { dateStyle: 'long' });

function releaseCard(r, showHead) {
  const card = document.createElement('section');
  card.className = 'card release';
  if (showHead) {
    const h = document.createElement('h2');
    h.textContent = t('সংস্করণ {v}', { v: r.version });
    if (r.date) {
      const d = document.createElement('time');
      d.dateTime = r.date;
      d.className = 'muted small';
      d.textContent = dateFmt.format(new Date(`${r.date}T00:00:00`));
      h.append(' ', d);
    }
    card.append(h);
  }
  const ul = document.createElement('ul');
  for (const line of r.notes) {
    const li = document.createElement('li');
    li.textContent = line;
    ul.append(li);
  }
  card.append(ul);
  return card;
}

const list = fresh.length ? fresh
  : [{ version, notes: [t('এই সংস্করণে ছোটখাটো উন্নতি ও বাগ ঠিক করা হয়েছে।')] }];
// One release: the title already names it. Several: each card says which version it is.
for (const r of list) $('#releases').append(releaseCard(r, list.length > 1));
for (const r of older) $('#older').append(releaseCard(r, true));
$('#olderBox').hidden = older.length === 0;

$('#openVault').addEventListener('click', () => {
  location.href = chrome.runtime.getURL('options/options.html');
});
$('#langPick').addEventListener('change', (ev) => {
  setLang(ev.target.value);
  location.reload();
});
$('#langPick').value = getLang();
translateDom();
