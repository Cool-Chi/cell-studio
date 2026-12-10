/**
 * Pure TypeScript CIF 1.1 parser for crystal structures.
 *
 * Supports:
 * - CIF 1.1 tokenization: UTF-8 BOM stripping, CRLF/LF, `#` comments,
 *   `'...'` / `"..."` quoted strings, and line-initial `;...;` multiline blocks.
 * - Multi-`data_` block scanning (selects first valid structure block + warning).
 * - Uncertainty stripping (`5.8742(12)` -> `5.8742`) and ion-charge element stripping.
 * - Right-handed VASP row-vector lattice construction from (a, b, c, alpha, beta, gamma).
 * - Fractional coordinates (`_atom_site_fract_x/y/z`) with Cartesian fallback
 *   (`_atom_site_Cartn_x/y/z` converted via M1 `cartToFrac`).
 * - Pure-math affine symmetry operator parser (zero `eval` / `new Function`).
 * - Symmetry expansion, silent Wyckoff special-position deduplication,
 *   cross-row duplicate-site merge warning, and disordered/partial-occupancy protection.
 */
import {
  cartToFrac,
  det3,
  micDistance,
  normalizeElementSymbol,
  wrapFrac,
} from '../core';
import type { AtomSite, Mat3, StructureState, Vec3 } from '../core';
import { IoParseError } from './errors';
import type { IoWarning, StructureImportResult } from './types';

interface CifToken {
  readonly kind: 'data' | 'loop' | 'tag' | 'value';
  readonly value: string;
  readonly line: number;
}

interface CifLoop {
  readonly tags: readonly string[];
  readonly rows: readonly { readonly values: readonly string[]; readonly line: number }[];
}

interface CifBlock {
  readonly name: string;
  readonly line: number;
  readonly tags: Map<string, { readonly value: string; readonly line: number }>;
  readonly loops: CifLoop[];
}

export interface AffineSymOp {
  readonly matrix: Mat3;
  readonly translation: Vec3;
}

const DEDUP_TOL_ANG = 0.05;
const ZERO_SNAP = 1e-14;
const DEG_TO_RAD = Math.PI / 180;

function snapZero(x: number): number {
  return Math.abs(x) < ZERO_SNAP || x === 0 ? 0 : x;
}

function cosDegExact(deg: number): number {
  if (Math.abs(deg - 90) < 1e-12) return 0;
  if (Math.abs(deg - 60) < 1e-12) return 0.5;
  if (Math.abs(deg - 120) < 1e-12) return -0.5;
  return snapZero(Math.cos(deg * DEG_TO_RAD));
}

function sinDegExact(deg: number): number {
  if (Math.abs(deg - 90) < 1e-12) return 1;
  return snapZero(Math.sin(deg * DEG_TO_RAD));
}

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v';
}

/**
 * Tokenize CIF 1.1 text into structured tokens with 1-based line numbers.
 */
function tokenizeCif(content: string): CifToken[] {
  const clean = (content.charCodeAt(0) === 0xfeff ? content.slice(1) : content).replace(
    /\r\n?/g,
    '\n',
  );
  const lines = clean.split('\n');
  const tokens: CifToken[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const lineNumber = i + 1;

    // CIF 1.1 multiline semicolon text block: starts with `;` at column 0.
    if (line.startsWith(';')) {
      const startLine = lineNumber;
      const chunks: string[] = [line.slice(1)];
      i += 1;
      let closed = false;
      while (i < lines.length) {
        const nextLine = lines[i]!;
        if (nextLine.startsWith(';')) {
          closed = true;
          i += 1;
          break;
        }
        chunks.push(nextLine);
        i += 1;
      }
      if (!closed) {
        throw new IoParseError(
          'cif',
          'UNTERMINATED_SEMICOLON_BLOCK',
          'Unterminated semicolon multiline text block',
          startLine,
        );
      }
      tokens.push({ kind: 'value', value: chunks.join('\n'), line: startLine });
      continue;
    }

    let pos = 0;
    const len = line.length;
    while (pos < len) {
      while (pos < len && isWhitespace(line[pos]!)) {
        pos += 1;
      }
      if (pos >= len) {
        break;
      }

      const ch = line[pos]!;
      if (ch === '#') {
        break; // Comment to end of line
      }

      if (ch === "'" || ch === '"') {
        const quote = ch;
        pos += 1;
        const start = pos;
        let closeIdx = -1;
        while (pos < len) {
          if (line[pos] === quote && (pos + 1 === len || isWhitespace(line[pos + 1]!))) {
            closeIdx = pos;
            pos += 1;
            break;
          }
          pos += 1;
        }
        if (closeIdx === -1) {
          throw new IoParseError(
            'cif',
            'UNTERMINATED_QUOTE',
            `Unterminated ${quote === "'" ? 'single' : 'double'}-quoted string`,
            lineNumber,
          );
        }
        tokens.push({ kind: 'value', value: line.slice(start, closeIdx), line: lineNumber });
        continue;
      }

      const start = pos;
      while (pos < len && !isWhitespace(line[pos]!)) {
        pos += 1;
      }
      const raw = line.slice(start, pos);
      const lower = raw.toLowerCase();

      if (lower.startsWith('data_')) {
        tokens.push({ kind: 'data', value: raw.slice(5), line: lineNumber });
      } else if (lower === 'loop_') {
        tokens.push({ kind: 'loop', value: lower, line: lineNumber });
      } else if (lower === 'global_' || lower === 'stop_' || lower.startsWith('save_')) {
        // Ignore CIF dictionary control directives cleanly
      } else if (raw.startsWith('_')) {
        tokens.push({ kind: 'tag', value: lower, line: lineNumber });
      } else {
        tokens.push({ kind: 'value', value: raw, line: lineNumber });
      }
    }

    i += 1;
  }

  return tokens;
}

/**
 * Group CIF tokens into `data_` blocks with scalar tag maps and loops.
 */
function parseBlocks(tokens: readonly CifToken[]): CifBlock[] {
  const blocks: CifBlock[] = [];
  let current: CifBlock | null = null;

  const ensureBlock = (line: number): CifBlock => {
    if (!current) {
      current = { name: '', line, tags: new Map(), loops: [] };
      blocks.push(current);
    }
    return current;
  };

  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx]!;
    if (tok.kind === 'data') {
      current = { name: tok.value, line: tok.line, tags: new Map(), loops: [] };
      blocks.push(current);
      idx += 1;
      continue;
    }

    if (tok.kind === 'loop') {
      const block = ensureBlock(tok.line);
      idx += 1;
      const loopTags: string[] = [];
      while (idx < tokens.length && tokens[idx]!.kind === 'tag') {
        loopTags.push(tokens[idx]!.value);
        idx += 1;
      }
      if (loopTags.length === 0) {
        throw new IoParseError('cif', 'EMPTY_LOOP_HEADER', 'loop_ has no column tags', tok.line);
      }

      const rows: { values: string[]; line: number }[] = [];
      while (idx < tokens.length && tokens[idx]!.kind === 'value') {
        const rowLine = tokens[idx]!.line;
        const values: string[] = [];
        for (let c = 0; c < loopTags.length; c++) {
          if (idx >= tokens.length || tokens[idx]!.kind !== 'value') {
            throw new IoParseError(
              'cif',
              'MALFORMED_LOOP_ROW',
              `Incomplete loop row (expected ${loopTags.length} values, got ${values.length})`,
              rowLine,
            );
          }
          values.push(tokens[idx]!.value);
          idx += 1;
        }
        rows.push({ values, line: rowLine });
      }

      block.loops.push({ tags: loopTags, rows });
      continue;
    }

    if (tok.kind === 'tag') {
      const block = ensureBlock(tok.line);
      idx += 1;
      if (idx < tokens.length && tokens[idx]!.kind === 'value') {
        block.tags.set(tok.value, { value: tokens[idx]!.value, line: tokens[idx]!.line });
        idx += 1;
      }
      continue;
    }

    // Stray value token outside a tag or loop: advance safely.
    idx += 1;
  }

  return blocks;
}

/**
 * Parse a CIF numeric field, stripping experimental uncertainty parentheses like `5.8742(12)`.
 */
export function parseCifNumber(raw: string, fieldName: string, lineNumber?: number): number {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '?' || trimmed === '.') {
    throw new IoParseError(
      'cif',
      'MISSING_NUMERIC_VALUE',
      `Missing numeric value for ${fieldName}: "${raw}"`,
      lineNumber,
    );
  }
  const cleaned = trimmed
    .replace(/\(\d+\)(?=(?:[eEdD][+-]?\d+)?$)/, '')
    .replace(/[dD]/g, 'e');
  const value = Number(cleaned);
  if (!Number.isFinite(value)) {
    throw new IoParseError(
      'cif',
      'INVALID_NUMBER',
      `Invalid numeric value for ${fieldName}: "${raw}"`,
      lineNumber,
    );
  }
  return value;
}

/**
 * Build a right-handed VASP row-vector lattice matrix A from cell lengths (Å) and angles (deg).
 */
export function buildRightHandedLattice(
  a: number,
  b: number,
  c: number,
  alpha: number,
  beta: number,
  gamma: number,
  lineNumber?: number,
): Mat3 {
  if (a <= 0 || b <= 0 || c <= 0) {
    throw new IoParseError(
      'cif',
      'INVALID_CELL_PARAMETERS',
      `Cell lengths must be positive (got a=${a}, b=${b}, c=${c})`,
      lineNumber,
    );
  }
  if (alpha <= 0 || alpha >= 180 || beta <= 0 || beta >= 180 || gamma <= 0 || gamma >= 180) {
    throw new IoParseError(
      'cif',
      'INVALID_CELL_PARAMETERS',
      `Cell angles must lie in (0, 180) degrees (got alpha=${alpha}, beta=${beta}, gamma=${gamma})`,
      lineNumber,
    );
  }

  const cosA = cosDegExact(alpha);
  const cosB = cosDegExact(beta);
  const cosG = cosDegExact(gamma);
  const sinG = sinDegExact(gamma);

  if (sinG <= 1e-8) {
    throw new IoParseError(
      'cif',
      'DEGENERATE_CELL',
      `Degenerate cell angle gamma=${gamma}° (sin(gamma) <= 1e-8)`,
      lineNumber,
    );
  }

  const cx = c * cosB;
  const cy = (c * (cosA - cosB * cosG)) / sinG;
  const czSq = c * c - cx * cx - cy * cy;
  if (!Number.isFinite(czSq) || czSq <= 1e-10) {
    throw new IoParseError(
      'cif',
      'DEGENERATE_CELL',
      `Cell angles (${alpha}°, ${beta}°, ${gamma}°) cannot form a valid 3D lattice`,
      lineNumber,
    );
  }
  const cz = Math.sqrt(czSq);

  const lattice: Mat3 = [
    [snapZero(a), 0, 0],
    [snapZero(b * cosG), snapZero(b * sinG), 0],
    [snapZero(cx), snapZero(cy), snapZero(cz)],
  ];

  if (det3(lattice) <= 0) {
    throw new IoParseError(
      'cif',
      'DEGENERATE_CELL',
      'Constructed lattice does not have positive right-handed volume',
      lineNumber,
    );
  }
  return lattice;
}

/**
 * Strip CIF oxidation states and site-label suffixes, then normalize with M1 element table.
 */
function parseCifElement(rawTypeSymbol?: string, rawLabel?: string): string {
  const isPresent = (s?: string): s is string =>
    s !== undefined && s.trim() !== '' && s.trim() !== '?' && s.trim() !== '.';

  const candidates: string[] = [];
  if (isPresent(rawTypeSymbol)) candidates.push(rawTypeSymbol.trim());
  if (isPresent(rawLabel)) candidates.push(rawLabel.trim());

  for (const candidate of candidates) {
    // Strip oxidation charges like Pb2+, Br1-, O2-, Sn+2, Cl-, Cs+, and trailing prime marks.
    const chargeStripped = candidate
      .replace(/['"]+$/, '')
      .replace(/(?:\d+[+-]|[+-]\d+|[+-])$/, '');
    const primary = normalizeElementSymbol(chargeStripped);
    if (primary.isKnown) {
      return primary.element;
    }
    // Secondary fallback for crystallographic labels with digit + disambiguation letter (e.g., O1a, Br2b).
    const disambigMatch = /^([A-Za-z]{1,2})\d+[A-Za-z]?$/.exec(chargeStripped);
    if (disambigMatch) {
      const secondary = normalizeElementSymbol(disambigMatch[1]!);
      if (secondary.isKnown) {
        return secondary.element;
      }
    }
  }

  const fallback = candidates[0];
  if (!fallback) {
    throw new IoParseError('cif', 'MISSING_ELEMENT', 'Atom site is missing both type_symbol and label');
  }
  return fallback;
}

/**
 * Parse a single linear affine coordinate expression (e.g. `-x+y+5/6`, `1/2-y`, `-0.25+2*z`)
 * without using `eval` or `new Function`.
 */
function parseAffineComponent(
  rawExpr: string,
  lineNumber?: number,
): { readonly coeffs: [number, number, number]; readonly translation: number } {
  const s = rawExpr.replace(/\s+/g, '').toLowerCase();
  if (s.length === 0) {
    throw new IoParseError('cif', 'INVALID_SYMOP', `Empty symmetry operator component in "${rawExpr}"`, lineNumber);
  }

  const coeffs: [number, number, number] = [0, 0, 0];
  let translation = 0;
  let pos = 0;
  const len = s.length;

  const readNumberToken = (): number | null => {
    const start = pos;
    let seenDigit = false;
    let seenDot = false;
    while (pos < len) {
      const ch = s[pos]!;
      if (ch >= '0' && ch <= '9') {
        seenDigit = true;
        pos += 1;
      } else if (ch === '.' && !seenDot) {
        seenDot = true;
        pos += 1;
      } else {
        break;
      }
    }
    if (!seenDigit) {
      pos = start;
      return null;
    }
    const val = Number(s.slice(start, pos));
    if (!Number.isFinite(val)) {
      throw new IoParseError('cif', 'INVALID_SYMOP', `Invalid number in symmetry operator "${rawExpr}"`, lineNumber);
    }
    return val;
  };

  while (pos < len) {
    let sign = 1;
    if (s[pos] === '+') {
      sign = 1;
      pos += 1;
    } else if (s[pos] === '-') {
      sign = -1;
      pos += 1;
    } else if (pos > 0) {
      throw new IoParseError(
        'cif',
        'INVALID_SYMOP',
        `Expected '+' or '-' before term in symmetry operator "${rawExpr}"`,
        lineNumber,
      );
    }

    if (pos >= len) {
      throw new IoParseError(
        'cif',
        'INVALID_SYMOP',
        `Trailing sign in symmetry operator "${rawExpr}"`,
        lineNumber,
      );
    }

    let factor = readNumberToken();
    if (factor !== null && pos < len && s[pos] === '/') {
      pos += 1;
      const den = readNumberToken();
      if (den === null) {
        throw new IoParseError(
          'cif',
          'INVALID_SYMOP',
          `Missing denominator after '/' in symmetry operator "${rawExpr}"`,
          lineNumber,
        );
      }
      if (den === 0) {
        throw new IoParseError(
          'cif',
          'SYMOP_DIVIDE_BY_ZERO',
          `Division by zero in symmetry operator "${rawExpr}"`,
          lineNumber,
        );
      }
      factor = factor / den;
    }

    let hadAsterisk = false;
    if (factor !== null && pos < len && s[pos] === '*') {
      hadAsterisk = true;
      pos += 1;
    }

    const ch = pos < len ? s[pos]! : '';
    const axisIndex = ch === 'x' ? 0 : ch === 'y' ? 1 : ch === 'z' ? 2 : -1;

    if (axisIndex !== -1) {
      pos += 1;
      let coeff = sign * (factor ?? 1);
      if (pos < len && s[pos] === '/') {
        pos += 1;
        const den = readNumberToken();
        if (den === null || den === 0) {
          throw new IoParseError(
            'cif',
            'INVALID_SYMOP',
            `Invalid variable divisor in symmetry operator "${rawExpr}"`,
            lineNumber,
          );
        }
        coeff /= den;
      }
      coeffs[axisIndex] += coeff;
    } else {
      if (factor === null || hadAsterisk) {
        throw new IoParseError(
          'cif',
          'INVALID_SYMOP',
          `Unexpected token '${ch || 'EOF'}' in symmetry operator "${rawExpr}"`,
          lineNumber,
        );
      }
      translation += sign * factor;
    }
  }

  return { coeffs, translation };
}

/**
 * Parse a 3-component CIF affine symmetry operation string (e.g. `'+y, -x+y, z+5/6'`).
 */
export function parseSymOp(expr: string, lineNumber?: number): AffineSymOp {
  const parts = expr.split(',');
  if (parts.length !== 3) {
    throw new IoParseError(
      'cif',
      'INVALID_SYMOP',
      `Symmetry operation must have 3 comma-separated components: "${expr}"`,
      lineNumber,
    );
  }
  const c0 = parseAffineComponent(parts[0]!, lineNumber);
  const c1 = parseAffineComponent(parts[1]!, lineNumber);
  const c2 = parseAffineComponent(parts[2]!, lineNumber);
  return {
    matrix: [c0.coeffs, c1.coeffs, c2.coeffs],
    translation: [c0.translation, c1.translation, c2.translation],
  };
}

function applySymOp(op: AffineSymOp, frac: Vec3): Vec3 {
  const [fx, fy, fz] = frac;
  return [
    op.matrix[0][0] * fx + op.matrix[0][1] * fy + op.matrix[0][2] * fz + op.translation[0],
    op.matrix[1][0] * fx + op.matrix[1][1] * fy + op.matrix[1][2] * fz + op.translation[1],
    op.matrix[2][0] * fx + op.matrix[2][1] * fy + op.matrix[2][2] * fz + op.translation[2],
  ];
}

function findAtomSiteLoop(block: CifBlock): {
  readonly loop: CifLoop;
  readonly coordMode: 'fract' | 'cartn';
  readonly xIdx: number;
  readonly yIdx: number;
  readonly zIdx: number;
  readonly typeIdx: number;
  readonly labelIdx: number;
  readonly occIdx: number;
} | null {
  for (const loop of block.loops) {
    const typeIdx = loop.tags.indexOf('_atom_site_type_symbol');
    const labelIdx = loop.tags.indexOf('_atom_site_label');
    if (typeIdx === -1 && labelIdx === -1) {
      continue;
    }

    const fx = loop.tags.indexOf('_atom_site_fract_x');
    const fy = loop.tags.indexOf('_atom_site_fract_y');
    const fz = loop.tags.indexOf('_atom_site_fract_z');
    if (fx !== -1 && fy !== -1 && fz !== -1) {
      return {
        loop,
        coordMode: 'fract',
        xIdx: fx,
        yIdx: fy,
        zIdx: fz,
        typeIdx,
        labelIdx,
        occIdx: loop.tags.indexOf('_atom_site_occupancy'),
      };
    }

    const cx = loop.tags.indexOf('_atom_site_cartn_x');
    const cy = loop.tags.indexOf('_atom_site_cartn_y');
    const cz = loop.tags.indexOf('_atom_site_cartn_z');
    if (cx !== -1 && cy !== -1 && cz !== -1) {
      return {
        loop,
        coordMode: 'cartn',
        xIdx: cx,
        yIdx: cy,
        zIdx: cz,
        typeIdx,
        labelIdx,
        occIdx: loop.tags.indexOf('_atom_site_occupancy'),
      };
    }
  }
  return null;
}

const REQUIRED_CELL_TAGS = [
  '_cell_length_a',
  '_cell_length_b',
  '_cell_length_c',
  '_cell_angle_alpha',
  '_cell_angle_beta',
  '_cell_angle_gamma',
] as const;

function hasCompleteCellTags(block: CifBlock): boolean {
  return REQUIRED_CELL_TAGS.every((tag) => block.tags.has(tag));
}

function isValidStructureBlock(block: CifBlock): boolean {
  return hasCompleteCellTags(block) && findAtomSiteLoop(block) !== null;
}

function findSymOpLoop(block: CifBlock): { readonly loop: CifLoop; readonly opIdx: number } | null {
  const preferredTags = [
    '_space_group_symop_operation_xyz',
    '_symmetry_equiv_pos_as_xyz',
  ] as const;

  for (const tag of preferredTags) {
    for (const loop of block.loops) {
      const opIdx = loop.tags.indexOf(tag);
      if (opIdx !== -1 && loop.rows.length > 0) {
        return { loop, opIdx };
      }
    }
  }
  return null;
}

function extractSpeciesBlocks(atoms: readonly AtomSite[]): string[] {
  const blocks: string[] = [];
  for (const atom of atoms) {
    if (blocks.length === 0 || blocks[blocks.length - 1] !== atom.rawLabel) {
      blocks.push(atom.rawLabel);
    }
  }
  return blocks;
}

/**
 * Parse a CIF 1.1 text document into an immutable `StructureImportResult`.
 */
export function parseCif(content: string): StructureImportResult {
  const tokens = tokenizeCif(content);
  if (tokens.length === 0) {
    throw new IoParseError('cif', 'EMPTY_CIF', 'CIF file is empty');
  }

  const blocks = parseBlocks(tokens);
  const validBlocks = blocks.filter(isValidStructureBlock);
  const warnings: IoWarning[] = [];

  if (validBlocks.length === 0) {
    const first = blocks[0];
    if (!first || !hasCompleteCellTags(first)) {
      throw new IoParseError(
        'cif',
        'MISSING_CELL_PARAMETERS',
        'CIF does not contain all six required _cell_length_* and _cell_angle_* parameters',
        first?.line,
      );
    }
    throw new IoParseError(
      'cif',
      'MISSING_ATOM_SITES',
      'CIF does not contain a valid _atom_site loop with fractional or Cartesian coordinates',
      first.line,
    );
  }

  const block = validBlocks[0];
  if (!block) {
    throw new IoParseError('cif', 'EMPTY_CIF', 'CIF file contains no valid structure data blocks');
  }
  if (validBlocks.length > 1) {
    warnings.push({
      code: 'CIF_MULTIPLE_DATA_BLOCKS',
      message: `CIF contains ${validBlocks.length} structure data blocks; loaded first block "${block.name || 'unnamed'}".`,
    });
  }

  // 1. Parse cell parameters and build right-handed VASP lattice matrix.
  const getCellTag = (tag: string): number => {
    const entry = block.tags.get(tag);
    if (!entry) {
      throw new IoParseError(
        'cif',
        'MISSING_CELL_PARAMETERS',
        `CIF is missing required cell parameter ${tag}`,
        block.line,
      );
    }
    return parseCifNumber(entry.value, tag, entry.line);
  };

  const a = getCellTag('_cell_length_a');
  const b = getCellTag('_cell_length_b');
  const c = getCellTag('_cell_length_c');
  const alpha = getCellTag('_cell_angle_alpha');
  const beta = getCellTag('_cell_angle_beta');
  const gamma = getCellTag('_cell_angle_gamma');

  const lattice = buildRightHandedLattice(a, b, c, alpha, beta, gamma, block.line);

  // 2. Parse space group metadata and affine symmetry operations.
  const sgNumberTag =
    block.tags.get('_space_group_it_number') ?? block.tags.get('_symmetry_int_tables_number');
  const sgHmTag =
    block.tags.get('_space_group_name_h-m_alt') ??
    block.tags.get('_symmetry_space_group_name_h-m') ??
    block.tags.get('_space_group_name_hall');

  const sgHmText =
    sgHmTag && sgHmTag.value.trim() !== '?' && sgHmTag.value.trim() !== '.'
      ? sgHmTag.value.trim()
      : undefined;
  let sgNumber: number | undefined;
  if (sgNumberTag && sgNumberTag.value.trim() !== '?' && sgNumberTag.value.trim() !== '.') {
    const parsedNum = Number(sgNumberTag.value.trim());
    if (Number.isFinite(parsedNum) && parsedNum >= 1) {
      sgNumber = Math.round(parsedNum);
    }
  }
  const spaceGroupHint = sgHmText ?? (sgNumber !== undefined ? `#${sgNumber}` : undefined);

  const symOpLoop = findSymOpLoop(block);
  let symOps: AffineSymOp[];
  if (symOpLoop) {
    symOps = symOpLoop.loop.rows.map((row) => {
      const opRaw = row.values[symOpLoop.opIdx];
      if (opRaw === undefined) {
        throw new IoParseError(
          'cif',
          'INVALID_SYMOP',
          'CIF symmetry operation row is missing operation expression',
          row.line,
        );
      }
      return parseSymOp(opRaw, row.line);
    });
  } else {
    symOps = [parseSymOp('x, y, z')];
    const normalizedHm = sgHmText?.replace(/\s+/g, '').toUpperCase();
    const isNonP1 =
      (sgNumber !== undefined && sgNumber > 1) ||
      (normalizedHm !== undefined && normalizedHm !== 'P1' && normalizedHm !== 'P1BAR' ? normalizedHm !== 'P1' : normalizedHm === 'P1BAR');
    if (isNonP1) {
      warnings.push({
        code: 'CIF_MISSING_SYMOPS_ASSUMED_P1',
        message: `CIF declares space group "${spaceGroupHint}" without symmetry operations; loaded sites as P1 without expansion.`,
      });
    }
  }

  // 3. Parse asymmetric-unit atom sites.
  const atomLoopInfo = findAtomSiteLoop(block);
  if (!atomLoopInfo) {
    throw new IoParseError(
      'cif',
      'MISSING_ATOM_SITES',
      'CIF does not contain a valid _atom_site loop with fractional or Cartesian coordinates',
      block.line,
    );
  }
  if (atomLoopInfo.loop.rows.length === 0) {
    throw new IoParseError('cif', 'EMPTY_ATOM_SITES', 'CIF _atom_site loop contains no atoms', block.line);
  }

  interface AsymmetricRow {
    readonly rowIndex: number;
    readonly element: string;
    readonly frac: Vec3;
    readonly occupancy: number;
  }

  const asymRows: AsymmetricRow[] = [];
  for (let r = 0; r < atomLoopInfo.loop.rows.length; r++) {
    const row = atomLoopInfo.loop.rows[r];
    if (!row) continue;
    const rawType = atomLoopInfo.typeIdx !== -1 ? row.values[atomLoopInfo.typeIdx] : undefined;
    const rawLabel = atomLoopInfo.labelIdx !== -1 ? row.values[atomLoopInfo.labelIdx] : undefined;
    const element = parseCifElement(rawType, rawLabel);

    const rawX = row.values[atomLoopInfo.xIdx];
    const rawY = row.values[atomLoopInfo.yIdx];
    const rawZ = row.values[atomLoopInfo.zIdx];
    if (rawX === undefined || rawY === undefined || rawZ === undefined) {
      throw new IoParseError(
        'cif',
        'INVALID_ATOM_COORDINATE',
        'CIF _atom_site row is missing required coordinate columns',
        row.line,
      );
    }

    const x = parseCifNumber(
      rawX,
      atomLoopInfo.coordMode === 'fract' ? '_atom_site_fract_x' : '_atom_site_Cartn_x',
      row.line,
    );
    const y = parseCifNumber(
      rawY,
      atomLoopInfo.coordMode === 'fract' ? '_atom_site_fract_y' : '_atom_site_Cartn_y',
      row.line,
    );
    const z = parseCifNumber(
      rawZ,
      atomLoopInfo.coordMode === 'fract' ? '_atom_site_fract_z' : '_atom_site_Cartn_z',
      row.line,
    );

    const frac: Vec3 =
      atomLoopInfo.coordMode === 'fract' ? [x, y, z] : cartToFrac([x, y, z], lattice);

    let occupancy = 1.0;
    if (atomLoopInfo.occIdx !== -1) {
      const rawOcc = (row.values[atomLoopInfo.occIdx] ?? '').trim();
      if (rawOcc !== '' && rawOcc !== '?' && rawOcc !== '.') {
        occupancy = parseCifNumber(rawOcc, '_atom_site_occupancy', row.line);
      }
    }

    asymRows.push({ rowIndex: r, element, frac, occupancy });
  }

  // 4. Expand symmetry operations, silently dedup Wyckoff special positions,
  //    merge cross-row same-element overlaps with warning, and protect disordered sites.
  interface ExpandedSite {
    element: string;
    frac: Vec3;
    occupancy: number;
    sourceRowIndex: number;
  }

  const accepted: ExpandedSite[] = [];
  let partialOccupancyFound = false;
  let disorderedConflictCount = 0;
  let duplicateRowMergeCount = 0;

  for (const row of asymRows) {
    if (row.occupancy < 1 - 1e-3) {
      partialOccupancyFound = true;
    }

    for (const op of symOps) {
      const candFrac = wrapFrac(applySymOp(op, row.frac));
      let matchedIndex = -1;

      for (let k = 0; k < accepted.length; k++) {
        if (micDistance(accepted[k]!.frac, candFrac, lattice).distance < DEDUP_TOL_ANG) {
          matchedIndex = k;
          break;
        }
      }

      if (matchedIndex === -1) {
        accepted.push({
          element: row.element,
          frac: candFrac,
          occupancy: row.occupancy,
          sourceRowIndex: row.rowIndex,
        });
      } else {
        const existing = accepted[matchedIndex]!;
        if (existing.element === row.element) {
          if (existing.sourceRowIndex === row.rowIndex) {
            // Normal Wyckoff special-position overlap from same asymmetric row -> silent dedup.
            continue;
          }
          // Overlapping same-element site from a different input row -> merge and warn.
          duplicateRowMergeCount += 1;
          if (row.occupancy > existing.occupancy + 1e-9) {
            accepted[matchedIndex] = {
              element: row.element,
              frac: candFrac,
              occupancy: row.occupancy,
              sourceRowIndex: row.rowIndex,
            };
          }
        } else {
          // Different elements sharing the same site (disordered/partial occupancy).
          partialOccupancyFound = true;
          disorderedConflictCount += 1;
          if (row.occupancy > existing.occupancy + 1e-9) {
            accepted[matchedIndex] = {
              element: row.element,
              frac: candFrac,
              occupancy: row.occupancy,
              sourceRowIndex: row.rowIndex,
            };
          }
        }
      }
    }
  }

  if (accepted.length === 0) {
    throw new IoParseError('cif', 'EMPTY_ATOM_SITES', 'No atoms remained after CIF expansion', block.line);
  }

  if (duplicateRowMergeCount > 0) {
    warnings.push({
      code: 'CIF_DUPLICATE_SITE_MERGED',
      message: `Merged ${duplicateRowMergeCount} duplicate same-element site${duplicateRowMergeCount === 1 ? '' : 's'} within ${DEDUP_TOL_ANG} Å from distinct CIF input rows.`,
    });
  }

  if (partialOccupancyFound) {
    const conflictDetail =
      disorderedConflictCount > 0
        ? ` Resolved ${disorderedConflictCount} overlapping disordered site${disorderedConflictCount === 1 ? '' : 's'} by keeping the higher-occupancy species.`
        : '';
    warnings.push({
      code: 'CIF_PARTIAL_OCCUPANCY',
      message: `CIF contains partially occupied or disordered sites (occupancy < 1.0).${conflictDetail}`,
    });
  }

  const atoms: AtomSite[] = accepted.map((site, idx) => ({
    id: `a${idx + 1}`,
    element: site.element,
    rawLabel: site.element,
    frac: site.frac,
  }));

  const structure: StructureState = {
    comment: block.name || 'CIF structure',
    lattice,
    atoms,
    hasSelectiveDynamics: false,
    originalCoordMode: 'Direct',
    warnings: [],
    sourceSpeciesOrder: extractSpeciesBlocks(atoms),
  };

  return {
    format: 'cif',
    structure,
    warnings,
    metadata: {
      dataBlockName: block.name || undefined,
      spaceGroupHint,
    },
  };
}
