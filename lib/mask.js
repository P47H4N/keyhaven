// Hide most of a username so someone looking at the screen can't read the account.
//   rakib.hasan@gmail.com → ra•••@gmail.com
//   01711000123           → •••123
//   darkssc               → da•••
export function maskUsername(value) {
  const s = String(value ?? '');
  if (!s) return '';
  const at = s.indexOf('@');
  if (at > 0) return `${s.slice(0, Math.min(2, at))}•••${s.slice(at)}`;
  if (/^\+?[\d\s-]{6,}$/.test(s)) return `•••${s.replace(/\D/g, '').slice(-3)}`;
  return s.length <= 3 ? `${s[0]}••` : `${s.slice(0, 2)}•••`;
}
