import { describe, expect, it } from 'vitest';
import {
  ByteLineScanner,
  VaspFloatRowBuffer,
  decodeUtf8Slice,
  encodeUtf8,
  scanIonRowPrefix,
  scanVaspDecimalFloats,
  scanVaspFloats,
  skipLeadingAsciiWhitespace,
  trimTrailingAsciiWhitespace,
} from '../../../src/analysis/electronic/vaspNumberScanner';

function splitBytesWithChunkSize(bytes: Uint8Array, chunkSize: number): string[] {
  const scanner = new ByteLineScanner(32);
  const lines: string[] = [];
  const onLine = (buf: Uint8Array, start: number, end: number) => {
    lines.push(decodeUtf8Slice(buf, start, end));
  };
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    scanner.feed(bytes.subarray(offset, Math.min(offset + chunkSize, bytes.byteLength)), onLine);
  }
  scanner.flush(onLine);
  return lines;
}

describe('vaspNumberScanner', () => {
  it('strips UTF-8 BOM even when split across 1-byte or 2-byte chunks and preserves non-BOM 0xEF prefixes', () => {
    const withBom = new Uint8Array([
      0xef, 0xbb, 0xbf,
      ...encodeUtf8('line1\r\nline2\nline3'),
    ]);

    for (const chunkSize of [1, 2, 3, 7, 13, 23, withBom.byteLength]) {
      expect(splitBytesWithChunkSize(withBom, chunkSize)).toEqual(['line1', 'line2', 'line3']);
    }

    // Non-BOM byte sequence starting with 0xEF must be preserved intact (not dropped)
    const nonBom = new Uint8Array([0xef, 0x41, 0x0a, 0x42]);
    const rawLines: Uint8Array[] = [];
    const scanner = new ByteLineScanner();
    for (let i = 0; i < nonBom.byteLength; i++) {
      scanner.feed(nonBom.subarray(i, i + 1), (buf, start, end) => {
        rawLines.push(buf.slice(start, end));
      });
    }
    scanner.flush((buf, start, end) => {
      rawLines.push(buf.slice(start, end));
    });
    expect(rawLines.map((arr) => Array.from(arr))).toEqual([
      [0xef, 0x41],
      [0x42],
    ]);
  });

  it('handles LF, CRLF, and standalone CR across 7/13/23-byte chunk boundaries and auto-grows carry buffer', () => {
    const longLine = `  ${'1.2500 '.repeat(800)}9.5000`;
    const mixed = [
      'header-one\r\n',
      'header-two\n',
      'standalone-cr-line\r',
      'after-cr-line\r\n',
      `${longLine}\r\n`,
      'final-unterminated-line',
    ].join('');
    const bytes = encodeUtf8(mixed);

    const expected = [
      'header-one',
      'header-two',
      'standalone-cr-line',
      'after-cr-line',
      longLine,
      'final-unterminated-line',
    ];

    for (const chunkSize of [1, 7, 13, 23]) {
      expect(splitBytesWithChunkSize(bytes, chunkSize)).toEqual(expected);
    }

    // Exact boundary where '\r' is last byte of chunk 1 and '\n' is first byte of chunk 2
    const crlfSplit = encodeUtf8('alpha\r\nbeta\r\ngamma\n');
    const crPos = crlfSplit.indexOf(13);
    const scanner = new ByteLineScanner();
    const out: string[] = [];
    const onLine = (b: Uint8Array, s: number, e: number) => out.push(decodeUtf8Slice(b, s, e));
    scanner.feed(crlfSplit.subarray(0, crPos + 1), onLine);
    scanner.feed(crlfSplit.subarray(crPos + 1), onLine);
    scanner.flush(onLine);
    expect(out).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('matches native JS Number() bit-for-bit across Clinger fast path and extreme exponent / long mantissa fallback', () => {
    // Pairs of [raw VASP token, canonical JS Number string oracle]
    const samples: ReadonlyArray<readonly [string, string]> = [
      ['0', '0'],
      ['-0', '-0'],
      ['0.00000000', '0'],
      ['-0.00000000', '-0'],
      ['0.1', '0.1'],
      ['0.2', '0.2'],
      ['0.3', '0.3'],
      ['-0.12345678', '-0.12345678'],
      ['123456789012345', '123456789012345'],
      ['1.23456789012345e-12', '1.23456789012345e-12'],
      ['9.99999999999999E+21', '9.99999999999999e+21'],
      ['1.2345D-04', '1.2345e-04'],
      ['-7.8901d+02', '-7.8901e+02'],
      ['1.23D+02', '1.23e+02'],
      ['0.1234-105', '0.1234e-105'],
      ['-1.2345+102', '-1.2345e+102'],
      ['.500+102', '0.500e+102'],
      ['.500-100', '0.500e-100'],
      ['1.-99', '1.e-99'],
      // >15 significant digits (triggers exact Number() fallback)
      ['0.1234567890123456789', '0.1234567890123456789'],
      ['3.14159265358979323846', '3.14159265358979323846'],
      // Subnormal & near-limit exponents (triggers exact Number() fallback)
      ['5e-324', '5e-324'],
      ['2.2250738585072014e-308', '2.2250738585072014e-308'],
      ['1.7976931348623157e+308', '1.7976931348623157e+308'],
      // Trailing zeros beyond 15 digits
      ['1.500000000000000000', '1.5'],
      ['15000000000000000', '15000000000000000'],
    ];

    const rowBuf = new VaspFloatRowBuffer(16);
    for (const [raw, oracleStr] of samples) {
      const bytes = encodeUtf8(`  ${raw}  `);
      const count = scanVaspFloats(bytes, 0, bytes.byteLength, rowBuf);
      expect(count).toBe(1);
      const expected = Number(oracleStr);
      expect(Object.is(rowBuf.data[0], expected)).toBe(true);
    }
  });

  it('splits glued signed numbers without false omitted-E merges and auto-grows row scratch buffer', () => {
    const rowBuf = new VaspFloatRowBuffer(16);

    const glued1 = encodeUtf8('-0.123-0.456+0.789');
    expect(scanVaspFloats(glued1, 0, glued1.byteLength, rowBuf)).toBe(3);
    expect(Array.from(rowBuf.data.subarray(0, 3))).toEqual([-0.123, -0.456, 0.789]);

    const gluedLine6 = encodeUtf8('  10.0000-10.0000  301  1.5000  1.0000');
    expect(scanVaspFloats(gluedLine6, 0, gluedLine6.byteLength, rowBuf)).toBe(5);
    expect(Array.from(rowBuf.data.subarray(0, 5))).toEqual([10, -10, 301, 1.5, 1]);

    // Omitted-E float immediately followed by glued negative float
    const mixed = encodeUtf8('0.1234-105-0.2500  .500-100');
    expect(scanVaspFloats(mixed, 0, mixed.byteLength, rowBuf)).toBe(3);
    expect(Object.is(rowBuf.data[0], Number('0.1234e-105'))).toBe(true);
    expect(Object.is(rowBuf.data[1], -0.25)).toBe(true);
    expect(Object.is(rowBuf.data[2], Number('0.500e-100'))).toBe(true);

    // Integer followed by glued negative float (integers must never consume omitted-E)
    const intGlued = encodeUtf8('10000-10.5');
    expect(scanVaspFloats(intGlued, 0, intGlued.byteLength, rowBuf)).toBe(2);
    expect(Array.from(rowBuf.data.subarray(0, 2))).toEqual([10000, -10.5]);

    // Decimal-only scan skips plain integers like DECIMAL_FLOAT_RE
    const decOnly = encodeUtf8('123  0.250-0.500  999  0.1234-105');
    expect(scanVaspDecimalFloats(decOnly, 0, decOnly.byteLength, rowBuf)).toBe(3);
    expect(rowBuf.data[0]).toBe(0.25);
    expect(rowBuf.data[1]).toBe(-0.5);
    expect(Object.is(rowBuf.data[2], Number('0.1234e-105'))).toBe(true);

    // Buffer auto-growth beyond initial 16 capacity
    const manyCols = encodeUtf8(Array.from({ length: 70 }, (_, i) => (i * 0.25).toFixed(2)).join(' '));
    expect(scanVaspFloats(manyCols, 0, manyCols.byteLength, rowBuf)).toBe(70);
    expect(rowBuf.data[69]).toBe(69 * 0.25);
  });

  it('scans PROCAR ion row prefixes including glued negative and positive weights', () => {
    const rowBuf = new VaspFloatRowBuffer(16);

    const spaced = encodeUtf8('  12   0.100  0.200  0.300');
    const s1 = skipLeadingAsciiWhitespace(spaced, 0, spaced.byteLength);
    const e1 = trimTrailingAsciiWhitespace(spaced, s1, spaced.byteLength);
    const p1 = scanIonRowPrefix(spaced, s1, e1);
    expect(p1).not.toBeNull();
    expect(p1!.ionOneBased).toBe(12);
    expect(scanVaspDecimalFloats(spaced, p1!.nextPos, e1, rowBuf)).toBe(3);
    expect(Array.from(rowBuf.data.subarray(0, 3))).toEqual([0.1, 0.2, 0.3]);

    const gluedNeg = encodeUtf8('  1-0.001  0.250-0.125');
    const s2 = skipLeadingAsciiWhitespace(gluedNeg, 0, gluedNeg.byteLength);
    const e2 = trimTrailingAsciiWhitespace(gluedNeg, s2, gluedNeg.byteLength);
    const p2 = scanIonRowPrefix(gluedNeg, s2, e2);
    expect(p2).not.toBeNull();
    expect(p2!.ionOneBased).toBe(1);
    expect(scanVaspDecimalFloats(gluedNeg, p2!.nextPos, e2, rowBuf)).toBe(3);
    expect(Array.from(rowBuf.data.subarray(0, 3))).toEqual([-0.001, 0.25, -0.125]);

    const gluedPos = encodeUtf8('2+0.500 0.000');
    const p3 = scanIonRowPrefix(gluedPos, 0, gluedPos.byteLength);
    expect(p3).not.toBeNull();
    expect(p3!.ionOneBased).toBe(2);
    expect(scanVaspDecimalFloats(gluedPos, p3!.nextPos, gluedPos.byteLength, rowBuf)).toBe(2);
    expect(Array.from(rowBuf.data.subarray(0, 2))).toEqual([0.5, 0]);

    // Invalid prefixes must return null
    const badDecimal = encodeUtf8('1.500 0.200');
    expect(scanIonRowPrefix(badDecimal, 0, badDecimal.byteLength)).toBeNull();
    const badAlpha = encodeUtf8('1abc 0.200');
    expect(scanIonRowPrefix(badAlpha, 0, badAlpha.byteLength)).toBeNull();
  });
});
