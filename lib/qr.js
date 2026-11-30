// QR codes, written here so nothing is downloaded or loaded from outside the extension.
//   qrEncode(text)      → { size, get(x, y) }  (byte mode, error correction M, versions 1–40)
//   qrDecode(imageData) → text or null          (screenshots and clean images: finds the three
//                                                finder patterns, samples the grid, fixes errors
//                                                with Reed–Solomon and reads the data)
// Pure logic, no DOM: works in pages, the service worker and Node tests.

// ---------- tables (ISO/IEC 18004), error-correction levels in order L, M, Q, H ----------

const ECC_PER_BLOCK = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
const NUM_BLOCKS = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];
const FORMAT_BITS = [1, 0, 3, 2]; // L, M, Q, H as written in the format field
const ECL = { L: 0, M: 1, Q: 2, H: 3 };

// ---------- GF(256) with polynomial 0x11D ----------

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a, b) => (a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0);
const pow2 = (n) => EXP[((n % 255) + 255) % 255];

function rsDivisor(degree) {
  const r = new Array(degree).fill(0);
  r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      r[j] = mul(r[j], root);
      if (j + 1 < degree) r[j] ^= r[j + 1];
    }
    root = mul(root, 2);
  }
  return r;
}

function rsRemainder(data, divisor) {
  const r = new Array(divisor.length).fill(0);
  for (const b of data) {
    const f = b ^ r.shift();
    r.push(0);
    for (let i = 0; i < divisor.length; i++) r[i] ^= mul(divisor[i], f);
  }
  return r;
}

/** data bytes + `nsym` Reed–Solomon ECC bytes (as QR codes use them). */
export function rsEncode(data, nsym) {
  return [...data, ...rsRemainder(data, rsDivisor(nsym))];
}

/** Correct a block in place (data + ECC bytes). Returns false when there are too many errors. */
export function rsCorrect(block, nsym) {
  const n = block.length;
  const S = [];
  let bad = false;
  for (let i = 0; i < nsym; i++) {
    let y = 0;
    const x = pow2(i);
    for (const c of block) y = mul(y, x) ^ c;
    S.push(y);
    if (y) bad = true;
  }
  if (!bad) return true;
  // Berlekamp–Massey: error locator Λ (lowest degree first)
  let C = [1];
  let B = [1];
  let L = 0;
  let m = 1;
  let b = 1;
  for (let k = 0; k < nsym; k++) {
    let d = S[k];
    for (let i = 1; i <= L; i++) d ^= mul(C[i] || 0, S[k - i]);
    if (d === 0) { m++; continue; }
    const coef = div(d, b);
    const next = C.slice();
    while (next.length < B.length + m) next.push(0);
    for (let i = 0; i < B.length; i++) next[i + m] ^= mul(coef, B[i]);
    if (2 * L <= k) {
      B = C;
      L = k + 1 - L;
      b = d;
      m = 1;
    } else {
      m++;
    }
    C = next;
  }
  if (2 * L > nsym) return false;
  const evalLow = (p, x) => { let y = 0; for (let i = p.length - 1; i >= 0; i--) y = mul(y, x) ^ p[i]; return y; };
  // Ω = S·Λ mod x^nsym
  const omega = new Array(nsym).fill(0);
  for (let i = 0; i < nsym; i++) for (let j = 0; j <= i && j < C.length; j++) omega[i] ^= mul(C[j], S[i - j]);
  const deriv = C.map((c, i) => (i % 2 ? c : 0)).slice(1); // Λ'(x) in GF(2^m)
  let found = 0;
  for (let j = 0; j < n; j++) {
    const p = n - 1 - j; // degree of this byte
    const xinv = pow2(-p);
    if (evalLow(C, xinv) !== 0) continue;
    const den = evalLow(deriv, xinv);
    if (!den) return false;
    block[j] ^= mul(pow2(p), div(evalLow(omega, xinv), den));
    found++;
  }
  if (found !== L) return false;
  for (let i = 0; i < nsym; i++) {
    let y = 0;
    const x = pow2(i);
    for (const c of block) y = mul(y, x) ^ c;
    if (y) return false;
  }
  return true;
}

// ---------- layout shared by the encoder and the decoder ----------

function rawDataModules(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const na = Math.floor(ver / 7) + 2;
    r -= (25 * na - 10) * na - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}

const dataCodewords = (ver, ecl) => Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ecl][ver] * NUM_BLOCKS[ecl][ver];

function alignmentPositions(ver) {
  if (ver === 1) return [];
  const size = ver * 4 + 17;
  const na = Math.floor(ver / 7) + 2;
  const step = Math.floor((ver * 8 + na * 3 + 5) / (na * 4 - 4)) * 2;
  const r = [6];
  for (let pos = size - 7; r.length < na; pos -= step) r.splice(1, 0, pos);
  return r;
}

/** Which modules belong to fixed patterns (finder, timing, alignment, format, version). */
function functionMap(ver) {
  const size = ver * 4 + 17;
  const fn = new Uint8Array(size * size);
  const mark = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) fn[y * size + x] = 1; };
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
  }
  const al = alignmentPositions(ver);
  const last = al.length - 1;
  for (let i = 0; i < al.length; i++) {
    for (let j = 0; j < al.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(al[i] + dx, al[j] + dy);
    }
  }
  for (let i = 0; i < 9; i++) { mark(8, i); mark(i, 8); }
  for (let i = 0; i < 8; i++) { mark(size - 1 - i, 8); mark(8, size - 1 - i); }
  if (ver >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      mark(a, b);
      mark(b, a);
    }
  }
  return fn;
}

/** The data modules in reading order (two-column zigzag from the bottom right). */
function dataOrder(ver, fn) {
  const size = ver * 4 + 17;
  const order = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!fn[y * size + x]) order.push(y * size + x);
      }
    }
  }
  return order;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function formatWord(ecl, mask) {
  const data = (FORMAT_BITS[ecl] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function versionWord(ver) {
  let rem = ver;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (ver << 12) | rem;
}

// Coordinates [x, y] of the 15 format bits, both copies.
function formatCoords(size) {
  const a = [];
  const b = [];
  for (let i = 0; i <= 5; i++) a.push([8, i]);
  a.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) a.push([14 - i, 8]);
  for (let i = 0; i < 8; i++) b.push([size - 1 - i, 8]);
  for (let i = 8; i < 15; i++) b.push([8, size - 15 + i]);
  return [a, b];
}

function blockLayout(ver, ecl) {
  const numBlocks = NUM_BLOCKS[ecl][ver];
  const eccLen = ECC_PER_BLOCK[ecl][ver];
  const raw = Math.floor(rawDataModules(ver) / 8);
  const numShort = numBlocks - (raw % numBlocks);
  const shortLen = Math.floor(raw / numBlocks);
  return { numBlocks, eccLen, raw, numShort, shortLen };
}

// ---------- encoder ----------

function charCountBits(mode, ver) {
  const i = ver <= 9 ? 0 : ver <= 26 ? 1 : 2;
  return { 1: [10, 12, 14], 2: [9, 11, 13], 4: [8, 16, 16], 8: [8, 10, 12] }[mode][i];
}

/** Encode text (UTF-8, byte mode). Returns { size, version, get(x, y) → true for dark }. */
export function qrEncode(text, { ecl: eclName = 'M' } = {}) {
  const ecl = ECL[eclName] ?? 1;
  const bytes = new TextEncoder().encode(String(text));
  let ver = 1;
  for (; ver <= 40; ver++) if (4 + charCountBits(4, ver) + bytes.length * 8 <= dataCodewords(ver, ecl) * 8) break;
  if (ver > 40) throw new Error('QR_TOO_LONG');

  const bits = [];
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  put(4, 4);
  put(bytes.length, charCountBits(4, ver));
  for (const b of bytes) put(b, 8);
  const cap = dataCodewords(ver, ecl) * 8;
  put(0, Math.min(4, cap - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  // Split into blocks, add ECC, interleave.
  const { numBlocks, eccLen, numShort, shortLen } = blockLayout(ver, ecl);
  const divisor = rsDivisor(eccLen);
  const blocks = [];
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const len = shortLen - eccLen + (i < numShort ? 0 : 1);
    const dat = data.slice(k, k + len);
    k += len;
    const ecc = rsRemainder(dat, divisor);
    if (i < numShort) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  const codewords = [];
  for (let i = 0; i < blocks[0].length; i++) {
    for (let j = 0; j < blocks.length; j++) if (i !== shortLen - eccLen || j >= numShort) codewords.push(blocks[j][i]);
  }

  const size = ver * 4 + 17;
  const fn = functionMap(ver);
  const base = new Uint8Array(size * size);
  const set = (x, y, on) => { base[y * size + x] = on ? 1 : 0; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, d !== 2 && d !== 4);
      }
    }
  }
  const al = alignmentPositions(ver);
  const last = al.length - 1;
  for (let i = 0; i < al.length; i++) {
    for (let j = 0; j < al.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  if (ver >= 7) {
    const vw = versionWord(ver);
    for (let i = 0; i < 18; i++) {
      const on = ((vw >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, on);
      set(b, a, on);
    }
  }
  const order = dataOrder(ver, fn);
  codewords.forEach((cw, i) => {
    for (let k = 0; k < 8; k++) {
      const idx = order[i * 8 + k];
      if (idx !== undefined) base[idx] = (cw >>> (7 - k)) & 1;
    }
  });

  const [fa, fb] = formatCoords(size);
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const m = base.slice();
    for (const idx of order) if (MASKS[mask](idx % size, Math.floor(idx / size))) m[idx] ^= 1;
    const fw = formatWord(ecl, mask);
    for (let i = 0; i < 15; i++) {
      const on = (fw >>> i) & 1;
      m[fa[i][1] * size + fa[i][0]] = on;
      m[fb[i][1] * size + fb[i][0]] = on;
    }
    m[(size - 8) * size + 8] = 1; // always-dark module
    const score = penalty(m, size);
    if (score < bestScore) { bestScore = score; best = m; }
  }
  return { size, version: ver, get: (x, y) => x >= 0 && y >= 0 && x < size && y < size && best[y * size + x] === 1 };
}

function penalty(m, size) {
  let score = 0;
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (const horiz of [true, false]) {
      let run = 0;
      let prev = -1;
      for (let i = 0; i < size; i++) {
        const v = horiz ? m[y * size + i] : m[i * size + y];
        if (v === prev) run++; else { if (run >= 5) score += run - 2; run = 1; prev = v; }
      }
      if (run >= 5) score += run - 2;
    }
    for (let x = 0; x < size; x++) {
      dark += m[y * size + x];
      if (x < size - 1 && y < size - 1) {
        const v = m[y * size + x];
        if (v === m[y * size + x + 1] && v === m[(y + 1) * size + x] && v === m[(y + 1) * size + x + 1]) score += 3;
      }
    }
  }
  return score + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
}

/** SVG markup (dark modules as one path) with a 4-module quiet zone. */
export function qrSvg(text, { scale = 4, ecl = 'M' } = {}) {
  const q = qrEncode(text, { ecl });
  const n = q.size + 8;
  let d = '';
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.get(x, y)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n * scale}" height="${n * scale}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

// ---------- decoder ----------

/** Grayscale image → { w, h, bits: Uint8Array (1 = dark) }, using one of a few thresholds. */
function binarize(img, method) {
  const { width: w, height: h, data } = img;
  const lum = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    const a = data[p + 3] / 255;
    // transparent pixels count as white (a QR PNG with a transparent background)
    lum[i] = Math.round((data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) * a + 255 * (1 - a));
  }
  const bits = new Uint8Array(w * h);
  if (method === 'global') {
    const hist = new Array(256).fill(0);
    for (const v of lum) hist[v]++;
    // Otsu
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0;
    let wB = 0;
    let best = 0;
    let thr = 128;
    for (let i = 0; i < 256; i++) {
      wB += hist[i];
      if (!wB) continue;
      const wF = lum.length - wB;
      if (!wF) break;
      sumB += i * hist[i];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) ** 2;
      if (between > best) { best = between; thr = i; }
    }
    for (let i = 0; i < lum.length; i++) bits[i] = lum[i] <= thr ? 1 : 0;
  } else {
    // Local mean over a large window (integral image): copes with uneven backgrounds.
    const r = Math.max(8, Math.floor(Math.min(w, h) / 16));
    const integ = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += lum[y * w + x];
        integ[(y + 1) * (w + 1) + x + 1] = integ[y * (w + 1) + x + 1] + row;
      }
    }
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r);
        const x1 = Math.min(w, x + r + 1);
        const s = integ[y1 * (w + 1) + x1] - integ[y0 * (w + 1) + x1] - integ[y1 * (w + 1) + x0] + integ[y0 * (w + 1) + x0];
        const mean = s / ((x1 - x0) * (y1 - y0));
        bits[y * w + x] = lum[y * w + x] < mean - 10 || lum[y * w + x] < 40 ? 1 : 0;
      }
    }
  }
  return { w, h, bits };
}

function ratioOk(c) {
  const total = c[0] + c[1] + c[2] + c[3] + c[4];
  if (total < 7) return false;
  const m = total / 7;
  const v = m * 0.7;
  return Math.abs(c[0] - m) < v && Math.abs(c[1] - m) < v && Math.abs(c[2] - 3 * m) < 3 * v && Math.abs(c[3] - m) < v && Math.abs(c[4] - m) < v;
}

/** Walk out from (x, y) along (dx, dy) through a finder's dark–light–dark bands. Returns [center, c] or null. */
function crossCheck(img, x, y, dx, dy, expectTotal) {
  const { w, h, bits } = img;
  const at = (i) => {
    const xx = x + dx * i;
    const yy = y + dy * i;
    return xx < 0 || yy < 0 || xx >= w || yy >= h ? -1 : bits[yy * w + xx];
  };
  if (at(0) !== 1) return null;
  const maxRun = expectTotal;
  const c = [0, 0, 0, 0, 0];
  let i = 0;
  while (at(i) === 1) { c[2]++; i--; if (c[2] > maxRun) return null; }
  const negCenter = i;
  while (at(i) === 0) { c[1]++; i--; if (c[1] > maxRun) return null; }
  while (at(i) === 1) { c[0]++; i--; if (c[0] > maxRun) return null; }
  i = 1;
  while (at(i) === 1) { c[2]++; i++; if (c[2] > maxRun * 2) return null; }
  const posCenter = i;
  while (at(i) === 0) { c[3]++; i++; if (c[3] > maxRun) return null; }
  while (at(i) === 1) { c[4]++; i++; if (c[4] > maxRun) return null; }
  if (!c[0] || !c[1] || !c[3] || !c[4]) return null;
  if (!ratioOk(c)) return null;
  const total = c.reduce((a, b) => a + b, 0);
  if (5 * Math.abs(total - expectTotal) >= 3 * expectTotal) return null;
  return [(negCenter + posCenter) / 2, total];
}

function findFinders(img) {
  const { w, h, bits } = img;
  const found = [];
  const step = Math.max(1, Math.floor(h / 600));
  for (let y = 0; y < h; y += step) {
    // runs on this row
    const runs = [];
    let start = 0;
    for (let x = 1; x <= w; x++) {
      if (x === w || bits[y * w + x] !== bits[y * w + start]) {
        runs.push([bits[y * w + start], start, x - start]);
        start = x;
      }
    }
    for (let i = 0; i + 4 < runs.length; i++) {
      if (runs[i][0] !== 1) continue;
      const c = [runs[i][2], runs[i + 1][2], runs[i + 2][2], runs[i + 3][2], runs[i + 4][2]];
      if (!ratioOk(c)) continue;
      const total = c.reduce((a, b) => a + b, 0);
      const cx0 = Math.floor(runs[i + 2][1] + runs[i + 2][2] / 2);
      const v = crossCheck(img, cx0, y, 0, 1, total);
      if (!v) continue;
      const cy = Math.floor(y + v[0]);
      const hz = crossCheck(img, cx0, cy, 1, 0, total);
      if (!hz) continue;
      const cx = cx0 + hz[0];
      const module = (v[1] + hz[1]) / 14;
      const near = found.find((f) => Math.abs(f.x - cx) <= Math.max(2, f.m) && Math.abs(f.y - (y + v[0])) <= Math.max(2, f.m) && Math.abs(f.m - module) <= Math.max(1, f.m * 0.5));
      if (near) {
        const n = near.count;
        near.x = (near.x * n + cx) / (n + 1);
        near.y = (near.y * n + y + v[0]) / (n + 1);
        near.m = (near.m * n + module) / (n + 1);
        near.count++;
      } else {
        found.push({ x: cx, y: y + v[0], m: module, count: 1 });
      }
    }
  }
  return found;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Possible (topLeft, topRight, bottomLeft) triples, best first. */
function finderTriples(found) {
  const cands = found.filter((f) => f.count >= (f.m >= 2 ? 2 : 1)).sort((a, b) => b.count - a.count).slice(0, 15);
  const out = [];
  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      for (let k = j + 1; k < cands.length; k++) {
        const p = [cands[i], cands[j], cands[k]];
        const ms = p.map((f) => f.m);
        if (Math.max(...ms) / Math.min(...ms) > 1.6) continue;
        const d = [[dist(p[1], p[2]), 0], [dist(p[0], p[2]), 1], [dist(p[0], p[1]), 2]].sort((a, b) => b[0] - a[0]);
        const tl = p[d[0][1]];
        const others = p.filter((_, idx) => idx !== d[0][1]);
        const a = dist(tl, others[0]);
        const b = dist(tl, others[1]);
        if (Math.min(a, b) < 7 * Math.min(...ms)) continue;
        const sideErr = Math.abs(a - b) / Math.max(a, b);
        const hypErr = Math.abs(d[0][0] - Math.hypot(a, b)) / d[0][0];
        if (sideErr > 0.25 || hypErr > 0.15) continue;
        let [tr, bl] = others;
        const cross = (tr.x - tl.x) * (bl.y - tl.y) - (tr.y - tl.y) * (bl.x - tl.x);
        if (cross < 0) [tr, bl] = [bl, tr];
        out.push({ tl, tr, bl, score: sideErr + hypErr });
      }
    }
  }
  return out.sort((a, b) => a.score - b.score).slice(0, 6);
}

/** 3×3 majority filter: removes speckles (photos of screens, JPEG noise). */
function smooth(img) {
  const { w, h, bits } = img;
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += bits[(y + dy) * w + x + dx];
      out[y * w + x] = n >= 5 ? 1 : 0;
    }
  }
  return { w, h, bits: out };
}

function sampleGrid(img, { tl, tr, bl }, size) {
  const { w, h, bits } = img;
  const span = size - 7;
  const ux = (tr.x - tl.x) / span;
  const uy = (tr.y - tl.y) / span;
  const vx = (bl.x - tl.x) / span;
  const vy = (bl.y - tl.y) / span;
  const d = Math.floor(Math.hypot(ux, uy) / 4); // sample offset inside a module
  const grid = new Uint8Array(size * size);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const u = c + 0.5 - 3.5;
      const v = r + 0.5 - 3.5;
      const x = Math.floor(tl.x + u * ux + v * vx);
      const y = Math.floor(tl.y + u * uy + v * vy);
      // majority of the module's centre pixels
      let dark = 0;
      let seen = 0;
      for (let dy = -d; dy <= d; dy += d || 1) {
        for (let dx = -d; dx <= d; dx += d || 1) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          seen++;
          dark += bits[yy * w + xx];
        }
      }
      grid[r * size + c] = seen && dark * 2 > seen ? 1 : 0;
    }
  }
  return grid;
}

function readFormat(grid, size) {
  const [fa, fb] = formatCoords(size);
  let best = null;
  for (const coords of [fa, fb]) {
    let word = 0;
    coords.forEach(([x, y], i) => { if (grid[y * size + x]) word |= 1 << i; });
    for (let ecl = 0; ecl < 4; ecl++) {
      for (let mask = 0; mask < 8; mask++) {
        let diff = formatWord(ecl, mask) ^ word;
        let n = 0;
        while (diff) { n += diff & 1; diff >>>= 1; }
        if (!best || n < best.n) best = { ecl, mask, n };
      }
    }
  }
  return best && best.n <= 3 ? best : null;
}

function readSegments(bytes, ver) {
  let pos = 0;
  const total = bytes.length * 8;
  const read = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++, pos++) v = (v << 1) | ((bytes[pos >>> 3] >>> (7 - (pos & 7))) & 1);
    return v;
  };
  const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
  const out = [];
  while (pos + 4 <= total) {
    const mode = read(4);
    if (mode === 0) break;
    if (mode === 7) { // ECI designator: skip
      const first = read(8);
      if ((first & 0xc0) === 0x80) read(8); else if ((first & 0xe0) === 0xc0) read(16);
      continue;
    }
    if (![1, 2, 4].includes(mode)) return null;
    let count = read(charCountBits(mode, ver));
    if (mode === 4) {
      if (pos + count * 8 > total) return null;
      const seg = new Uint8Array(count);
      for (let i = 0; i < count; i++) seg[i] = read(8);
      out.push(seg);
    } else if (mode === 2) {
      let s = '';
      while (count >= 2) { const v = read(11); s += ALNUM[Math.floor(v / 45)] + ALNUM[v % 45]; count -= 2; }
      if (count) s += ALNUM[read(6)];
      out.push(new TextEncoder().encode(s));
    } else {
      let s = '';
      while (count >= 3) { s += String(read(10)).padStart(3, '0'); count -= 3; }
      if (count === 2) s += String(read(7)).padStart(2, '0');
      if (count === 1) s += String(read(4));
      out.push(new TextEncoder().encode(s));
    }
  }
  const all = new Uint8Array(out.reduce((a, s) => a + s.length, 0));
  let o = 0;
  for (const s of out) { all.set(s, o); o += s.length; }
  return new TextDecoder().decode(all);
}

/** Read a sampled module grid (1 = dark). Returns the text or null. */
export function decodeGrid(grid, size) {
  const ver = (size - 17) / 4;
  if (!Number.isInteger(ver) || ver < 1 || ver > 40) return null;
  const fmt = readFormat(grid, size);
  if (!fmt) return null;
  const fn = functionMap(ver);
  const order = dataOrder(ver, fn);
  const { numBlocks, eccLen, raw, numShort, shortLen } = blockLayout(ver, fmt.ecl);
  const codewords = new Uint8Array(raw);
  for (let i = 0; i < raw * 8; i++) {
    const idx = order[i];
    let bit = grid[idx];
    if (MASKS[fmt.mask](idx % size, Math.floor(idx / size))) bit ^= 1;
    if (bit) codewords[i >>> 3] |= 1 << (7 - (i & 7));
  }
  // de-interleave
  const blocks = [];
  for (let j = 0; j < numBlocks; j++) blocks.push([]);
  let k = 0;
  for (let i = 0; i < shortLen + 1; i++) {
    for (let j = 0; j < numBlocks; j++) {
      if (i === shortLen - eccLen && j < numShort) continue; // short blocks have no byte here
      if (k < raw) blocks[j].push(codewords[k++]);
    }
  }
  const data = [];
  for (let j = 0; j < numBlocks; j++) {
    const b = blocks[j];
    if (!rsCorrect(b, eccLen)) return null;
    data.push(...b.slice(0, b.length - eccLen));
  }
  try { return readSegments(data, ver); } catch { return null; }
}

/** Find and read one QR code in an image ({ width, height, data: RGBA }). */
export function qrDecode(image) {
  for (const method of ['local', 'global', 'smooth']) {
    const img = method === 'smooth' ? smooth(binarize(image, 'local')) : binarize(image, method);
    const triples = finderTriples(findFinders(img));
    for (const tri of triples) {
      const m = (tri.tl.m + tri.tr.m + tri.bl.m) / 3;
      const est = Math.round(((dist(tri.tl, tri.tr) + dist(tri.tl, tri.bl)) / 2) / m) + 7;
      const base = Math.round((est - 17) / 4) * 4 + 17;
      for (const size of [base, base - 4, base + 4, base - 8, base + 8]) {
        if (size < 21 || size > 177) continue;
        const text = decodeGrid(sampleGrid(img, tri, size), size);
        if (text != null) return text;
      }
    }
  }
  return null;
}
