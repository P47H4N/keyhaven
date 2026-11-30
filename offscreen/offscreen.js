// Offscreen document: replaces the clipboard contents with an empty string.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== 'offscreen:clear') return;
  const onCopy = (e) => {
    e.clipboardData.setData('text/plain', '');
    e.preventDefault();
  };
  const t = document.getElementById('t');
  t.value = ' ';
  t.select();
  document.addEventListener('copy', onCopy);
  const ok = document.execCommand('copy');
  document.removeEventListener('copy', onCopy);
  sendResponse({ ok });
});
