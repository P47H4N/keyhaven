// "What's new": highlights of the installed version (lib/whatsnew.js), in the user's language.
import { t, translateDom, setLang, getLang } from '../lib/i18n.js';
import { notesFor } from '../lib/whatsnew.js';
import { installErrorLog } from '../lib/errorlog.js';

installErrorLog('whatsnew');

const $ = (s) => document.querySelector(s);
const version = chrome.runtime.getManifest().version;

$('#title').textContent = t('SecureVault {v}-এ নতুন কী আছে', { v: version });
for (const line of notesFor(version, getLang()) || [t('এই সংস্করণে ছোটখাটো উন্নতি ও বাগ ঠিক করা হয়েছে।')]) {
  const li = document.createElement('li');
  li.textContent = line;
  $('#notes').append(li);
}

$('#openVault').addEventListener('click', () => {
  location.href = chrome.runtime.getURL('options/options.html');
});
$('#langPick').addEventListener('change', (ev) => {
  setLang(ev.target.value);
  location.reload();
});
$('#langPick').value = getLang();
translateDom();
