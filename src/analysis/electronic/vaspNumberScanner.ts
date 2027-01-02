/**
 * Headless zero-regex Uint8Array streaming line splitter and ASCII numeric scanner
 * for VASP electronic structure files (DOSCAR, PROCAR).
 *
 * Pure leaf module: zero React, Three.js, DOM, Node, Worker, or WASM dependencies.
 *
 * Precision guarantee:
 * - Fast path uses Clinger's exact IEEE-754 Float64 theorem: when the parsed decimal
 *   mantissa has <= 15 significant digits (exact integer < 2^53) and the net base-10
 *   exponent lies in [-22, 22] (all powers 10^0..10^22 are exact in Float64), a single
 *   hardware multiply or divide produces a bit-for-bit identical result to `Number()`.
 * - Rare extreme exponents (e.g. Fortran omitted-E `0.1234-105`) or >15-digit mantissas
 *   fall back to native `Number()` on the single normalized ASCII token, preserving
 *   exact 0-ULP parity across the entire IEEE-754 domain.
 */

const SHARED_UTF8_DECODER = new TextDecoder('utf-8');
const SHARED_UTF8_ENCODER = new TextEncoder();

/** Exact powers of 10 representable with zero rounding error in IEEE-754 Float64. */
const POW10_EXACT: readonly number[] = [
  1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11,
  1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
];

const DEFAULT_CARRY_CAPACITY = 4096;
const DEFAULT_ROW_BUFFER_CAPACITY = 128;

export type ByteLineCallback = (bytes: Uint8Array, start: number, end: number) => void;

/** Encode a JavaScript string to UTF-8 bytes using a shared encoder instance. */
export function encodeUtf8(text: string): Uint8Array {
  return SHARED_UTF8_ENCODER.encode(text);
}

/** Decode a small UTF-8 byte range `[start, end)` into a JavaScript string. */
export function decodeUtf8Slice(bytes: Uint8Array, start: number, end: number): string {
  if (start >= end) return '';
  return SHARED_UTF8_DECODER.decode(bytes.subarray(start, end));
}

/** Return true for ASCII whitespace bytes (` `, `\t`, `\r`, `\n`, `\v`, `\f`). */
export function isAsciiWhitespace(b: number): boolean {
  return b === 32 || b === 9 || b === 13 || b === 10 || b === 11 || b === 12;
}

/** Return true for ASCII word bytes `[A-Za-z0-9_]` (for regex `\b` parity). */
export function isAsciiWordByte(b: number): boolean {
  return (
    (b >= 48 && b <= 57) ||
    (b >= 65 && b <= 90) ||
    (b >= 97 && b <= 122) ||
    b === 95
  );
}

/** Advance `start` past leading ASCII whitespace within `[start, end)`. */
export function skipLeadingAsciiWhitespace(bytes: Uint8Array, start: number, end: number): number {
  let p = start;
  while (p < end && isAsciiWhitespace(bytes[p]!)) {
    p++;
  }
  return p;
}

/** Retract `end` past trailing ASCII whitespace within `[start, end)`. */
export function trimTrailingAsciiWhitespace(bytes: Uint8Array, start: number, end: number): number {
  let e = end;
  while (e > start && isAsciiWhitespace(bytes[e - 1]!)) {
    e--;
  }
  return e;
}

/**
 * Reusable streaming `Uint8Array` line splitter.
 *
 * - Strips a leading UTF-8 BOM (`0xEF 0xBB 0xBF`), even when split across chunks.
 * - Handles `\n`, `\r\n` (including `\r` / `\n` split across chunk boundaries), and standalone `\r`.
 * - Zero-copy for lines contained within a single chunk; copies only cross-chunk residual
 *   bytes into a reusable auto-growing scratch buffer.
 */
export class ByteLineScanner {
  private carry: Uint8Array;
  private carryLen = 0;
  private pendingCR = false;
  private bomResolved = false;
  private bomMatched = 0;

  constructor(initialCarryCapacity = DEFAULT_CARRY_CAPACITY) {
    this.carry = new Uint8Array(Math.max(64, initialCarryCapacity));
  }

  private ensureCarryCapacity(required: number): void {
    if (required <= this.carry.byteLength) return;
    let nextCap = this.carry.byteLength;
    while (nextCap < required) {
      nextCap *= 2;
    }
    const next = new Uint8Array(nextCap);
    if (this.carryLen > 0) {
      next.set(this.carry.subarray(0, this.carryLen), 0);
    }
    this.carry = next;
  }

  private appendCarrySlice(src: Uint8Array, start: number, end: number): void {
    const addLen = end - start;
    if (addLen <= 0) return;
    this.ensureCarryCapacity(this.carryLen + addLen);
    this.carry.set(src.subarray(start, end), this.carryLen);
    this.carryLen += addLen;
  }

  private appendCarryByte(b: number): void {
    this.ensureCarryCapacity(this.carryLen + 1);
    this.carry[this.carryLen++] = b;
  }

  /** Feed one byte chunk and invoke `onLine(bytes, start, end)` for each completed line. */
  feed(chunk: Uint8Array, onLine: ByteLineCallback): void {
    const len = chunk.byteLength;
    if (len === 0) return;

    let pos = 0;

    // Resolve optional UTF-8 BOM (0xEF 0xBB 0xBF) across arbitrary chunk boundaries
    while (!this.bomResolved && pos < len) {
      const b = chunk[pos]!;
      if (this.bomMatched === 0) {
        if (b === 0xef) {
          this.bomMatched = 1;
          pos++;
        } else {
          this.bomResolved = true;
        }
      } else if (this.bomMatched === 1) {
        if (b === 0xbb) {
          this.bomMatched = 2;
          pos++;
        } else {
          this.appendCarryByte(0xef);
          this.bomMatched = 0;
          this.bomResolved = true;
        }
      } else {
        if (b === 0xbf) {
          pos++;
          this.bomMatched = 0;
          this.bomResolved = true;
        } else {
          this.appendCarryByte(0xef);
          this.appendCarryByte(0xbb);
          this.bomMatched = 0;
          this.bomResolved = true;
        }
      }
    }

    if (!this.bomResolved || pos >= len) return;

    // Consume trailing '\n' of a '\r\n' pair split across chunk boundary
    if (this.pendingCR) {
      this.pendingCR = false;
      if (chunk[pos] === 10 /* '\n' */) {
        pos++;
        if (pos >= len) return;
      }
    }

    let segStart = pos;
    while (pos < len) {
      const b = chunk[pos]!;
      if (b === 10 /* '\n' */ || b === 13 /* '\r' */) {
        if (this.carryLen > 0) {
          if (pos > segStart) {
            this.appendCarrySlice(chunk, segStart, pos);
          }
          const emitLen = this.carryLen;
          this.carryLen = 0;
          onLine(this.carry, 0, emitLen);
        } else {
          onLine(chunk, segStart, pos);
        }
        pos++;
        if (b === 13 /* '\r' */) {
          if (pos < len) {
            if (chunk[pos] === 10 /* '\n' */) {
              pos++;
            }
          } else {
            this.pendingCR = true;
          }
        }
        segStart = pos;
      } else {
        pos++;
      }
    }

    if (segStart < len) {
      this.appendCarrySlice(chunk, segStart, len);
    }
  }

  /** Flush any remaining unterminated final line at EOF. */
  flush(onLine: ByteLineCallback): void {
    if (!this.bomResolved) {
      if (this.bomMatched >= 1) this.appendCarryByte(0xef);
      if (this.bomMatched >= 2) this.appendCarryByte(0xbb);
      this.bomMatched = 0;
      this.bomResolved = true;
    }
    this.pendingCR = false;
    if (this.carryLen > 0) {
      const emitLen = this.carryLen;
      this.carryLen = 0;
      onLine(this.carry, 0, emitLen);
    }
  }
}

/**
 * Reusable pre-allocated `Float64Array` row scratch buffer for zero-allocation numeric row parsing.
 */
export class VaspFloatRowBuffer {
  data: Float64Array;
  length = 0;

  constructor(initialCapacity = DEFAULT_ROW_BUFFER_CAPACITY) {
    this.data = new Float64Array(Math.max(16, initialCapacity));
  }

  reset(): void {
    this.length = 0;
  }

  push(value: number): void {
    if (this.length >= this.data.length) {
      const next = new Float64Array(this.data.length * 2);
      next.set(this.data, 0);
      this.data = next;
    }
    this.data[this.length++] = value;
  }
}

function parseNormalizedTokenFallback(
  bytes: Uint8Array,
  start: number,
  end: number,
  expCharPos: number,
  expSignPos: number,
): number {
  let token: string;
  if (expSignPos >= 0) {
    // Insert 'e' before Fortran omitted-E exponent sign (e.g. "0.1234-105" -> "0.1234e-105")
    token = `${decodeUtf8Slice(bytes, start, expSignPos)}e${decodeUtf8Slice(bytes, expSignPos, end)}`;
  } else if (expCharPos >= 0) {
    // Normalize Fortran 'D' / 'd' exponent marker to 'e'
    token = `${decodeUtf8Slice(bytes, start, expCharPos)}e${decodeUtf8Slice(bytes, expCharPos + 1, end)}`;
  } else {
    token = decodeUtf8Slice(bytes, start, end);
  }
  return Number(token);
}

function scanVaspNumbersInternal(
  bytes: Uint8Array,
  start: number,
  end: number,
  out: VaspFloatRowBuffer,
  requireDecimal: boolean,
): number {
  out.length = 0;
  let p = start;

  while (p < end) {
    const first = bytes[p]!;
    if (
      !(first >= 48 && first <= 57) &&
      first !== 45 /* '-' */ &&
      first !== 43 /* '+' */ &&
      first !== 46 /* '.' */
    ) {
      p++;
      continue;
    }

    const tokenStart = p;
    let negative = false;
    if (first === 45 /* '-' */) {
      negative = true;
      p++;
    } else if (first === 43 /* '+' */) {
      p++;
    }

    if (p >= end) break;

    const b0 = bytes[p]!;
    const startsWithDigit = b0 >= 48 && b0 <= 57;
    const startsWithDotDigit =
      b0 === 46 /* '.' */ && p + 1 < end && bytes[p + 1]! >= 48 && bytes[p + 1]! <= 57;
    if (!startsWithDigit && !startsWithDotDigit) {
      p = tokenStart + 1;
      continue;
    }

    let mantissa = 0;
    let sigDigits = 0;
    let extraIntDigits = 0;
    let hasIntDigits = false;
    let needsFallback = false;

    while (p < end) {
      const d = bytes[p]! - 48;
      if (d < 0 || d > 9) break;
      hasIntDigits = true;
      if (sigDigits === 0) {
        if (d !== 0) {
          mantissa = d;
          sigDigits = 1;
        }
      } else if (sigDigits < 15) {
        mantissa = mantissa * 10 + d;
        sigDigits++;
      } else {
        if (d !== 0) {
          needsFallback = true;
        }
        extraIntDigits++;
      }
      p++;
    }

    let hasDot = false;
    let fracDigitsUsed = 0;
    if (p < end && bytes[p] === 46 /* '.' */) {
      if (hasIntDigits || (p + 1 < end && bytes[p + 1]! >= 48 && bytes[p + 1]! <= 57)) {
        hasDot = true;
        p++;
        while (p < end) {
          const d = bytes[p]! - 48;
          if (d < 0 || d > 9) break;
          if (sigDigits === 0) {
            if (d !== 0) {
              mantissa = d;
              sigDigits = 1;
            }
            fracDigitsUsed++;
          } else if (sigDigits < 15) {
            mantissa = mantissa * 10 + d;
            sigDigits++;
            fracDigitsUsed++;
          } else if (d !== 0) {
            needsFallback = true;
          }
          p++;
        }
      }
    }

    // Decimal-only mode (matches DECIMAL_FLOAT_RE): skip plain integers without a decimal point
    if (requireDecimal && !hasDot) {
      continue;
    }

    let explicitExp = 0;
    let expOverflow = false;
    let expCharPos = -1;
    let expSignPos = -1;

    if (p < end) {
      const eb = bytes[p]!;
      if (
        eb === 101 /* 'e' */ ||
        eb === 69 /* 'E' */ ||
        eb === 100 /* 'd' */ ||
        eb === 68 /* 'D' */
      ) {
        const saveP = p;
        p++;
        let expNeg = false;
        if (p < end && (bytes[p] === 45 /* '-' */ || bytes[p] === 43 /* '+' */)) {
          expNeg = bytes[p] === 45;
          p++;
        }
        let expDigits = 0;
        let expAbs = 0;
        while (p < end) {
          const d = bytes[p]! - 48;
          if (d < 0 || d > 9) break;
          expDigits++;
          if (expAbs < 10000) {
            expAbs = expAbs * 10 + d;
          } else {
            expOverflow = true;
          }
          p++;
        }
        if (expDigits > 0) {
          explicitExp = expNeg ? -expAbs : expAbs;
          if (eb === 100 || eb === 68) {
            expCharPos = saveP;
          }
        } else {
          // Backtrack: exponent marker not followed by digits
          p = saveP;
        }
      } else if (hasDot && (eb === 45 /* '-' */ || eb === 43 /* '+' */)) {
        // Fortran omitted-E exponent: [+-]\d{2,3}(?![\d.]) on decimal mantissas only
        const expStart = p;
        let q = p + 1;
        let expAbs = 0;
        let expDigits = 0;
        while (q < end) {
          const d = bytes[q]! - 48;
          if (d < 0 || d > 9) break;
          expDigits++;
          if (expDigits <= 3) {
            expAbs = expAbs * 10 + d;
          }
          q++;
        }
        if (
          (expDigits === 2 || expDigits === 3) &&
          (q >= end || bytes[q] !== 46 /* '.' */)
        ) {
          explicitExp = eb === 45 ? -expAbs : expAbs;
          expSignPos = expStart;
          p = q;
        }
      }
    }

    let val: number;
    if (sigDigits === 0) {
      val = negative ? -0 : 0;
    } else {
      const e10 = explicitExp + extraIntDigits - fracDigitsUsed;
      if (!needsFallback && !expOverflow && e10 >= -22 && e10 <= 22) {
        if (e10 === 0) {
          val = negative ? -mantissa : mantissa;
        } else if (e10 > 0) {
          const scaled = mantissa * POW10_EXACT[e10]!;
          val = negative ? -scaled : scaled;
        } else {
          const scaled = mantissa / POW10_EXACT[-e10]!;
          val = negative ? -scaled : scaled;
        }
      } else {
        val = parseNormalizedTokenFallback(bytes, tokenStart, p, expCharPos, expSignPos);
      }
    }

    if (Number.isFinite(val)) {
      out.push(val);
    }
  }

  return out.length;
}

/**
 * Scan all VASP/Fortran floating-point and integer values from ASCII bytes `[start, end)`
 * into a reusable `VaspFloatRowBuffer` with zero regex matching.
 *
 * Semantically equivalent to `FLOAT_SCAN_RE` + `parseVaspFloat`.
 */
export function scanVaspFloats(
  bytes: Uint8Array,
  start: number,
  end: number,
  out: VaspFloatRowBuffer,
): number {
  return scanVaspNumbersInternal(bytes, start, end, out, false);
}

/**
 * Scan all VASP/Fortran decimal floating-point values (requiring `.` in the mantissa)
 * from ASCII bytes `[start, end)` into a reusable `VaspFloatRowBuffer` with zero regex matching.
 *
 * Semantically equivalent to `DECIMAL_FLOAT_RE` + `parseVaspFloat`.
 */
export function scanVaspDecimalFloats(
  bytes: Uint8Array,
  start: number,
  end: number,
  out: VaspFloatRowBuffer,
): number {
  return scanVaspNumbersInternal(bytes, start, end, out, true);
}

export interface IonRowPrefixMatch {
  readonly ionOneBased: number;
  readonly nextPos: number;
}

/**
 * Scan the leading 1-based ion index of a PROCAR ion projection row.
 *
 * Matches `^(\d+)(?:\s+|(?=[+-]))` directly on ASCII bytes `[start, end)` (assuming leading
 * whitespace has already been trimmed), supporting glued negative/positive weights such as
 * `"1-0.001"` or `"2+0.250"`. Returns `null` if the line does not start with a valid ion prefix.
 */
export function scanIonRowPrefix(
  bytes: Uint8Array,
  start: number,
  end: number,
): IonRowPrefixMatch | null {
  if (start >= end) return null;
  let p = start;
  let value = 0;
  let digits = 0;

  while (p < end) {
    const d = bytes[p]! - 48;
    if (d < 0 || d > 9) break;
    value = value * 10 + d;
    digits++;
    p++;
  }

  if (digits === 0 || !Number.isSafeInteger(value) || p >= end) {
    return null;
  }

  const sep = bytes[p]!;
  if (isAsciiWhitespace(sep)) {
    return { ionOneBased: value, nextPos: p + 1 };
  }
  if (sep === 45 /* '-' */ || sep === 43 /* '+' */) {
    // Keep cursor on the sign byte so the subsequent float scan reads the glued signed number
    return { ionOneBased: value, nextPos: p };
  }
  return null;
}
