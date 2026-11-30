// Help page: FAQ, links, version and the local error log. Works while the vault is locked.
import { t, translateDom, setLang, getLang } from '../lib/i18n.js';
import { installErrorLog, readErrorLog, clearErrorLog, formatErrorLog } from '../lib/errorlog.js';

installErrorLog('help');

const $ = (s) => document.querySelector(s);

function browserName() {
  const m = navigator.userAgent.match(/(Firefox|Edg|Chrome)\/([\d.]+)/);
  return m ? `${m[1] === 'Edg' ? 'Edge' : m[1]} ${m[2]}` : navigator.userAgent.slice(0, 60);
}

async function paintLog() {
  const list = await readErrorLog();
  $('#log').textContent = list.length ? formatErrorLog(list) : t('কোনো সমস্যা জমা নেই।');
  $('#copyLog').disabled = !list.length;
  $('#clearLog').disabled = !list.length;
}

const say = (text) => { $('#logStatus').textContent = text; };

$('#copyLog').addEventListener('click', async () => {
  const list = await readErrorLog();
  const text = `SecureVault ${chrome.runtime.getManifest().version} / ${browserName()}\n${formatErrorLog(list)}`;
  await navigator.clipboard.writeText(text);
  say(t('{n}টা সারি কপি হয়েছে।', { n: list.length }));
});

$('#clearLog').addEventListener('click', async () => {
  await clearErrorLog();
  await paintLog();
  say(t('Error log মুছে ফেলা হয়েছে।'));
});

$('#langPick').addEventListener('change', (ev) => {
  setLang(ev.target.value);
  location.reload();
});

$('#langPick').value = getLang();
translateDom();
$('#version').textContent = chrome.runtime.getManifest().version;
$('#browser').textContent = browserName();
paintLog();
