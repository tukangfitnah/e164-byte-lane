// Fastest Phone Normalizer: one pass over the input bytes.
// Each line is scanned once; its digits land in a small fixed array,
// then the prefix, calling-code, trunk and length rules decide the
// answer, which is written straight into a preallocated output buffer.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

// Calling-code rows as flat triples: code, has-trunk-0 flag, and a
// national-length bitmask where bit L is set when a national number
// may have L digits. The 46 rows of the bounty table, in table order.
const ROWS = [
  1, 0, 1024, 20, 1, 1792, 27, 1, 512, 30, 0, 1024, 31, 1, 512,
  32, 1, 768, 33, 1, 512, 34, 0, 512, 39, 0, 4032, 40, 1, 512,
  41, 1, 512, 44, 1, 1536, 45, 0, 256, 46, 1, 896, 47, 0, 256,
  48, 0, 512, 49, 1, 4032, 51, 1, 768, 52, 0, 1024, 55, 1, 3072,
  56, 0, 512, 60, 1, 1792, 61, 1, 512, 64, 1, 1792, 65, 0, 256,
  66, 1, 768, 81, 1, 1536, 82, 1, 1792, 84, 1, 1536, 86, 1, 3072,
  90, 1, 1024, 91, 1, 1024, 92, 1, 1536, 94, 1, 512, 212, 1, 512,
  234, 1, 1280, 254, 1, 512, 351, 0, 512, 353, 1, 896, 380, 1, 512,
  420, 0, 512, 852, 0, 256, 886, 1, 768, 966, 1, 512, 971, 1, 768,
  972, 1, 768,
];

// Lookup by the first three digits: a one-digit code fills a hundred
// slots, a two-digit code ten, a three-digit code one. No code in the
// table begins with another, so the fills never collide. A slot holds
// code length in bits 0-1, the trunk flag in bit 2, and the length
// mask above that; zero means no such calling code.
const TABLE = new Uint16Array(1000);
for (let r = 0; r < ROWS.length; r += 3) {
  const code = ROWS[r];
  const len = code < 10 ? 1 : code < 100 ? 2 : 3;
  const info = len | (ROWS[r + 1] << 2) | (ROWS[r + 2] << 3);
  const span = len === 1 ? 100 : len === 2 ? 10 : 1;
  TABLE.fill(info, code * span, code * span + span);
}

const name = readdirSync("/input")[0];
const buf = readFileSync("/input/" + name);
const n = buf.length;
// Answers are shorter than the input on any realistic mix; the
// buffer still grows on demand (a file of empty lines would need
// eight output bytes per input byte).
let out = Buffer.allocUnsafe(n + 1024);
const digits = new Uint8Array(64);
let o = 0;
let i = 0;

function writeInvalid() {
  out[o] = 73; out[o + 1] = 78; out[o + 2] = 86; out[o + 3] = 65;
  out[o + 4] = 76; out[o + 5] = 73; out[o + 6] = 68; out[o + 7] = 10;
  o += 8;
}

// Validate an extension tail starting at buf[p] (a letter or #).
// Returns the index just past the tail (the LF, or n) when the tail
// is a well-formed extension, and -1 when it is not.
function extensionEnd(p) {
  const c = buf[p] | 32;
  if (buf[p] === 35 || c === 120) {
    p++; // "#" or "x"
  } else if (c === 101) { // "ext", "ext." or "extension"
    if ((buf[p + 1] | 32) !== 120 || (buf[p + 2] | 32) !== 116) return -1;
    if ((buf[p + 3] | 32) === 101 && (buf[p + 4] | 32) === 110 &&
        (buf[p + 5] | 32) === 115 && (buf[p + 6] | 32) === 105 &&
        (buf[p + 7] | 32) === 111 && (buf[p + 8] | 32) === 110) {
      p += 9;
    } else {
      p += 3;
      if (buf[p] === 46) p++; // the dot of "ext."
    }
  } else {
    return -1;
  }
  while (buf[p] === 32 || buf[p] === 9) p++;
  let count = 0;
  while (buf[p] >= 48 && buf[p] <= 57) { p++; count++; }
  if (count < 1 || count > 6) return -1;
  while (buf[p] === 32 || buf[p] === 9) p++;
  if (buf[p] === 13) p++; // CR of a CR LF line end
  return p >= n || buf[p] === 10 ? p : -1;
}

while (i < n) {
  if (o + 16 > out.length) {
    const bigger = Buffer.allocUnsafe(out.length * 2 + 64);
    out.copy(bigger, 0, 0, o);
    out = bigger;
  }
  let nd = 0;
  let plus = 0;
  let bad = 0;
  // Scan the number part of one line.
  for (;;) {
    if (i >= n) break;
    const c = buf[i];
    if (c === 10) { i++; break; }
    if (c >= 48 && c <= 57) {
      if (nd < 64) digits[nd] = c - 48;
      nd++;
      i++;
    } else if (c === 43) { // +
      if (plus || nd > 0) bad = 1;
      plus = 1;
      i++;
      if (bad) break;
    } else if (c === 32 || c === 9 || c === 45 || c === 46 ||
               c === 47 || c === 40 || c === 41) {
      i++; // noise: space, tab, hyphen, dot, slash, brackets
    } else if (c === 13 && buf[i + 1] === 10) {
      i += 2; // CR LF line end
      break;
    } else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 35) {
      const end = extensionEnd(i);
      if (end < 0) bad = 1;
      else i = end < n ? end + 1 : end;
      break;
    } else {
      bad = 1; // any other character
      break;
    }
  }
  if (bad) {
    // Nothing later in the line can rescue it; skip past its LF.
    while (i < n && buf[i] !== 10) i++;
    if (i < n) i++;
    writeInvalid();
    continue;
  }
  if (nd === 0 || nd > 17) { writeInvalid(); continue; }

  let s = 0; // index of the calling code within digits
  if (!plus) {
    if (digits[0] === 0) {
      if (digits[1] === 0) s = 2;
      else if (digits[1] === 1 && digits[2] === 1) s = 3;
      else { writeInvalid(); continue; }
    } else if (nd === 10 && digits[0] >= 2) {
      // Ten digits with no prefix: a North American national number.
      out[o++] = 43;
      out[o++] = 49;
      for (let k = 0; k < 10; k++) out[o++] = digits[k] + 48;
      out[o++] = 10;
      continue;
    }
  }
  const m = nd - s;
  if (m < 8 || m > 14) { writeInvalid(); continue; }
  const info = TABLE[digits[s] * 100 + digits[s + 1] * 10 + digits[s + 2]];
  if (!info) { writeInvalid(); continue; }
  const codeLen = info & 3;
  let nat = s + codeLen;
  if ((info & 4) && digits[nat] === 0) nat++; // drop one trunk 0
  const natLen = nd - nat;
  if (!((info >> 3) & (1 << natLen))) { writeInvalid(); continue; }
  const firstNat = digits[nat];
  if (digits[s] === 1) {
    if (firstNat < 2) { writeInvalid(); continue; }
  } else if (firstNat === 0 && !(digits[s] === 3 && digits[s + 1] === 9)) {
    writeInvalid(); // only Italy (+39) keeps a leading 0
    continue;
  }
  out[o++] = 43;
  for (let k = s; k < s + codeLen; k++) out[o++] = digits[k] + 48;
  for (let k = nat; k < nd; k++) out[o++] = digits[k] + 48;
  out[o++] = 10;
}

writeFileSync("/output/" + name.slice(0, -2) + "out", out.subarray(0, o));
