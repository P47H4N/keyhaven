// Shamir's secret sharing over GF(256) (the AES field, polynomial x^8 + x^4 + x^3 + x + 1).
// split() turns a secret into `total` shares; any `threshold` of them give it back, fewer
// reveal nothing about it. Pure logic, no chrome.* calls, unit-testable.

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x ^= (x << 1) ^ (x & 0x80 ? 0x1b : 0); // multiply by the generator 3
    x &= 0xff;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a, b) => {
  if (!b) throw new Error('SHAMIR_DIV0');
  return a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0;
};

/**
 * @param {Uint8Array} secret
 * @param {number} total     shares to make (2–10)
 * @param {number} threshold shares needed (2–total)
 * @returns {{ x: number, y: Uint8Array }[]} x = 1…total
 */
export function split(secret, total, threshold, random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  if (!(threshold >= 2 && total >= threshold && total <= 10)) throw new Error('SHAMIR_PARAMS');
  const shares = Array.from({ length: total }, (_, i) => ({ x: i + 1, y: new Uint8Array(secret.length) }));
  for (let b = 0; b < secret.length; b++) {
    // A random polynomial of degree threshold-1 whose value at 0 is the secret byte.
    const coeffs = [secret[b], ...random(threshold - 1)];
    for (const s of shares) {
      let v = 0;
      for (let c = coeffs.length - 1; c >= 0; c--) v = mul(v, s.x) ^ coeffs[c]; // Horner
      s.y[b] = v;
    }
  }
  return shares;
}

/** Lagrange interpolation at x = 0. Shares must have distinct x values and equal lengths. */
export function combine(shares) {
  if (!Array.isArray(shares) || shares.length < 2) throw new Error('SHAMIR_PARAMS');
  const xs = shares.map((s) => s.x);
  if (new Set(xs).size !== xs.length || xs.some((x) => !(x >= 1 && x <= 255))) throw new Error('SHAMIR_PARAMS');
  const len = shares[0].y.length;
  if (shares.some((s) => s.y.length !== len)) throw new Error('SHAMIR_PARAMS');
  const out = new Uint8Array(len);
  for (let i = 0; i < shares.length; i++) {
    let num = 1;
    let den = 1;
    for (let j = 0; j < shares.length; j++) {
      if (i === j) continue;
      num = mul(num, xs[j]);          // (0 - xj) = xj in GF(2^8)
      den = mul(den, xs[i] ^ xs[j]);  // (xi - xj)
    }
    const coef = div(num, den);
    for (let b = 0; b < len; b++) out[b] ^= mul(shares[i].y[b], coef);
  }
  return out;
}
