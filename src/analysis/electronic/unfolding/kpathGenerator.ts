/**
 * VASP explicit Reciprocal KPOINTS generator (PBE & Hybrid/HSE06) and parser
 * with embedded `# CellStudio-Unfold v1` round-trip metadata comments.
 *
 * Output strictly enforces Unix LF line endings and zero BOM.
 */
import type { Mat3, Vec3 } from '../../../core/types';
import {
  extractFloats,
  normalizeKLabel,
  parseVaspFloat,
  stripBom,
} from '../fermiAndReciprocal';
import {
  deduplicateSupercellKPoints,
  foldPrimitiveKPoint,
  samplePrimitiveKPath,
  validateTransformMatrix,
} from './unfoldingMath';
import {
  UnfoldingError,
  type ExplicitKpointEntry,
  type GeneratedUnfoldingKpointsResult,
  type GenerateUnfoldingKpointsOptions,
  type ParsedExplicitKpoints,
  type UnfoldingKPathVertex,
  type UnfoldingKpointsMetadata,
} from './types';

const METADATA_PREFIX = '# CellStudio-Unfold v1';

function cleanZero(x: number): number {
  return Math.abs(x) < 1e-12 ? 0 : x;
}

function formatCoord(x: number): string {
  return cleanZero(x).toFixed(8).padStart(12, ' ');
}

function formatWeight(w: number): string {
  const clean = cleanZero(w);
  if (Math.abs(clean - Math.round(clean)) < 1e-9) {
    return `${Math.round(clean).toFixed(1)}`.padStart(6, ' ');
  }
  return clean.toFixed(6).padStart(10, ' ');
}

function formatMetaNumber(x: number): string {
  const clean = cleanZero(x);
  if (Math.abs(clean - Math.round(clean)) < 1e-9) {
    return String(Math.round(clean));
  }
  return Number(clean.toFixed(6)).toString();
}

function toAsciiKLabel(label: string): string {
  const trimmed = label.trim();
  if (trimmed === 'Γ' || trimmed.toLowerCase() === 'gamma') return 'G';
  // Strip characters that would interfere with metadata token delimiters
  return trimmed.replace(/[\s|:;=#]/g, '') || 'K';
}

/**
 * Serialize `# CellStudio-Unfold v1 M=... nseg=... path=...` header comment line.
 * Continuous sub-chains are separated by `;` and vertices within a chain by `|`.
 */
export function formatUnfoldingMetadataLine(
  transformMatrix: Mat3,
  pointsPerSegment: number,
  vertices: readonly UnfoldingKPathVertex[],
  scfCount?: number,
): string {
  const mStr = transformMatrix
    .map((row) => row.map((v) => String(Math.round(v))).join(','))
    .join(';');

  const chains: string[] = [];
  let currentChain: string[] = [];

  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i]!;
    if (i > 0 && v.breakBefore && currentChain.length > 0) {
      chains.push(currentChain.join('|'));
      currentChain = [];
    }
    const label = toAsciiKLabel(v.label);
    const coords = `${formatMetaNumber(v.frac[0])},${formatMetaNumber(v.frac[1])},${formatMetaNumber(v.frac[2])}`;
    currentChain.push(`${label}:${coords}`);
  }
  if (currentChain.length > 0) {
    chains.push(currentChain.join('|'));
  }

  const base = `${METADATA_PREFIX} M=${mStr} nseg=${Math.floor(pointsPerSegment)} path=${chains.join(';')}`;
  if (scfCount !== undefined && scfCount > 0) {
    return `${base} scf=${scfCount}`;
  }
  return base;
}

/**
 * Parse `# CellStudio-Unfold v1 M=... nseg=... path=...` metadata from line 1 of KPOINTS.
 * Returns null if the comment does not contain valid CellStudio unfolding metadata.
 */
export function parseUnfoldingMetadataComment(
  commentLine: string,
): UnfoldingKpointsMetadata | null {
  const trimmed = stripBom(commentLine).trim();
  if (!trimmed.startsWith(METADATA_PREFIX)) {
    return null;
  }

  const rest = trimmed.slice(METADATA_PREFIX.length).trim();
  const mMatch = rest.match(/\bM=([^\s]+)/);
  const nsegMatch = rest.match(/\bnseg=(\d+)/);
  const pathMatch = rest.match(/\bpath=([^\s]+)/);
  const scfMatch = rest.match(/\bscf=(\d+)/);

  if (!mMatch || !nsegMatch || !pathMatch) {
    return null;
  }

  // Parse 3x3 integer matrix M
  const rowTokens = mMatch[1]!.split(';');
  if (rowTokens.length !== 3) return null;
  const parsedRows: [number, number, number][] = [];
  for (const rowToken of rowTokens) {
    const colTokens = rowToken.split(',');
    if (colTokens.length !== 3) return null;
    const nums = colTokens.map((t) => parseVaspFloat(t));
    if (nums.some((n) => n === null)) return null;
    parsedRows.push([nums[0]!, nums[1]!, nums[2]!]);
  }

  let validMatrix: Mat3;
  try {
    validMatrix = validateTransformMatrix([
      parsedRows[0]!,
      parsedRows[1]!,
      parsedRows[2]!,
    ]).matrix;
  } catch {
    return null;
  }

  const pointsPerSegment = Number(nsegMatch[1]);
  if (!Number.isSafeInteger(pointsPerSegment) || pointsPerSegment < 1) {
    return null;
  }

  // Parse path chains separated by ';', vertices separated by '|'
  const chainStrings = pathMatch[1]!.split(';').filter((s) => s.length > 0);
  const vertices: UnfoldingKPathVertex[] = [];

  for (let c = 0; c < chainStrings.length; c++) {
    const vertexTokens = chainStrings[c]!.split('|').filter((s) => s.length > 0);
    if (vertexTokens.length < 2) return null;

    for (let v = 0; v < vertexTokens.length; v++) {
      const token = vertexTokens[v]!;
      const colonIdx = token.indexOf(':');
      if (colonIdx <= 0) return null;
      const rawLabel = token.slice(0, colonIdx);
      const coordParts = token.slice(colonIdx + 1).split(',');
      if (coordParts.length !== 3) return null;
      const fx = parseVaspFloat(coordParts[0]!);
      const fy = parseVaspFloat(coordParts[1]!);
      const fz = parseVaspFloat(coordParts[2]!);
      if (fx === null || fy === null || fz === null) return null;

      vertices.push({
        label: normalizeKLabel(rawLabel) || rawLabel,
        frac: [cleanZero(fx), cleanZero(fy), cleanZero(fz)],
        ...(c > 0 && v === 0 ? { breakBefore: true } : {}),
      });
    }
  }

  if (vertices.length < 2) return null;

  const scfCount = scfMatch ? Number(scfMatch[1]) : undefined;

  return {
    version: 1,
    transformMatrix: validMatrix,
    pointsPerSegment,
    vertices,
    ...(scfCount !== undefined && Number.isSafeInteger(scfCount) && scfCount > 0
      ? { scfCount }
      : {}),
  };
}

/**
 * Parse an explicit VASP KPOINTS or IBZKPT file (including embedded CellStudio-Unfold metadata).
 * Returns null if the file is Line-mode or automatic Monkhorst-Pack/Gamma mesh (nkpts === 0).
 */
export function parseExplicitUnfoldingKpoints(text: string): ParsedExplicitKpoints | null {
  const lines = stripBom(text).split(/\r\n|\r|\n/);
  if (lines.length < 4) return null;

  const comment = (lines[0] ?? '').trim();
  const metadata = parseUnfoldingMetadataComment(comment);

  const countTokens = (lines[1] ?? '').trim().split(/\s+/);
  const declaredCount = Number(countTokens[0]);
  if (!Number.isSafeInteger(declaredCount) || declaredCount <= 0) {
    return null;
  }

  const modeLine = (lines[2] ?? '').trim();
  if (!modeLine) return null;
  const firstChar = modeLine.charAt(0).toUpperCase();
  if (firstChar === 'L') {
    // Line-mode KPOINTS, not explicit list
    return null;
  }

  let coordMode: 'Reciprocal' | 'Cartesian';
  if (firstChar === 'R' || firstChar === 'D') {
    coordMode = 'Reciprocal';
  } else if (firstChar === 'C' || firstChar === 'K') {
    coordMode = 'Cartesian';
  } else {
    return null;
  }

  const entries: ExplicitKpointEntry[] = [];
  let zeroWeightStartIndex = -1;

  for (let i = 3; i < lines.length && entries.length < declaredCount; i++) {
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();
    if (trimmed === '' || trimmed.startsWith('!') || trimmed.startsWith('#')) {
      continue;
    }

    const commentIdxMatch = rawLine.match(/[!#]/);
    const dataPart =
      commentIdxMatch?.index !== undefined
        ? rawLine.slice(0, commentIdxMatch.index)
        : rawLine;
    const commentPart =
      commentIdxMatch?.index !== undefined
        ? rawLine.slice(commentIdxMatch.index + 1).trim()
        : '';

    const floats = extractFloats(dataPart);
    if (floats.length < 4) {
      continue;
    }

    const weight = cleanZero(floats[3]!);
    const entryIndex = entries.length;
    if (zeroWeightStartIndex < 0 && Math.abs(weight) <= 1e-12) {
      zeroWeightStartIndex = entryIndex;
    }

    const normalizedLabel = commentPart ? normalizeKLabel(commentPart) : '';
    entries.push({
      frac: [cleanZero(floats[0]!), cleanZero(floats[1]!), cleanZero(floats[2]!)],
      weight,
      ...(normalizedLabel ? { label: normalizedLabel } : {}),
    });
  }

  if (entries.length === 0) return null;

  return {
    comment,
    metadata,
    coordMode,
    entries,
    zeroWeightStartIndex,
  };
}

/**
 * Generate a Unix LF, BOM-free VASP explicit `Reciprocal` KPOINTS file for band unfolding.
 *
 * - PBE mode (`mode = 'pbe'`, default): emits unique folded supercell k-points with
 *   `pbeWeight` (default `1.0` for VASP ICHARG=11 safety, optional `0.0`).
 * - Hybrid/HSE06 mode (`mode = 'hybrid'`): prepends weighted SCF k-points (from
 *   `scfKpoints` or `ibzkptText`) followed by deduplicated supercell unfolding points
 *   with weight `0.0`.
 */
export function generateUnfoldingKpoints(
  options: GenerateUnfoldingKpointsOptions,
): GeneratedUnfoldingKpointsResult {
  const { matrix: validM } = validateTransformMatrix(options.transformMatrix);
  const pointsPerSegment = options.pointsPerSegment ?? 20;
  const mode = options.mode ?? 'pbe';
  const deduplicate = options.deduplicate ?? true;

  const pbeWeight = options.pbeWeight ?? 1.0;
  if (!Number.isFinite(pbeWeight) || pbeWeight < 0) {
    throw new UnfoldingError(
      'INVALID_KPATH',
      `Invalid PBE k-point weight (${pbeWeight}); must be a finite non-negative number.`,
    );
  }

  const sampledPath = samplePrimitiveKPath(
    options.vertices,
    pointsPerSegment,
    options.primitiveLattice ?? null,
  );

  let rawUniqueSuper: readonly { readonly frac: Vec3; readonly label?: string }[];
  let primToUniqueSuperIndex: Int32Array;

  if (deduplicate) {
    const dedup = deduplicateSupercellKPoints(
      sampledPath.kPointsPrimFrac,
      validM,
      sampledPath.pointLabels,
    );
    rawUniqueSuper = dedup.uniqueSuperKpoints;
    primToUniqueSuperIndex = dedup.primToUniqueSuperIndex;
  } else {
    const list: Array<{ frac: Vec3; label?: string }> = [];
    primToUniqueSuperIndex = new Int32Array(sampledPath.nPrimKpoints);
    for (let i = 0; i < sampledPath.nPrimKpoints; i++) {
      const b = i * 3;
      const folded = foldPrimitiveKPoint(
        [
          sampledPath.kPointsPrimFrac[b] ?? 0,
          sampledPath.kPointsPrimFrac[b + 1] ?? 0,
          sampledPath.kPointsPrimFrac[b + 2] ?? 0,
        ],
        validM,
      );
      const label = sampledPath.pointLabels[i]?.trim() || undefined;
      list.push(label ? { frac: folded.superFolded, label } : { frac: folded.superFolded });
      primToUniqueSuperIndex[i] = i;
    }
    rawUniqueSuper = list;
  }

  let scfEntries: readonly ExplicitKpointEntry[] = [];
  if (mode === 'hybrid') {
    if (options.scfKpoints && options.scfKpoints.length > 0) {
      scfEntries = options.scfKpoints;
    } else if (options.ibzkptText) {
      const parsed = parseExplicitUnfoldingKpoints(options.ibzkptText);
      if (!parsed || parsed.entries.length === 0) {
        throw new UnfoldingError(
          'INVALID_KPATH',
          'Failed to parse SCF k-points from provided IBZKPT/KPOINTS text.',
        );
      }
      // Keep only nonzero-weight SCF points if an existing hybrid KPOINTS was supplied
      scfEntries = parsed.entries.filter((e) => Math.abs(e.weight) > 1e-12);
    }
  }

  const unfoldWeight = mode === 'hybrid' ? 0.0 : pbeWeight;
  const uniqueSuperKpoints: ExplicitKpointEntry[] = rawUniqueSuper.map((pt) => ({
    frac: pt.frac,
    weight: unfoldWeight,
    ...(pt.label ? { label: pt.label } : {}),
  }));

  const nScfKpoints = scfEntries.length;
  const totalKpoints = nScfKpoints + uniqueSuperKpoints.length;

  const metadataLine = formatUnfoldingMetadataLine(
    validM,
    pointsPerSegment,
    options.vertices,
    mode === 'hybrid' && nScfKpoints > 0 ? nScfKpoints : undefined,
  );

  const lines: string[] = [metadataLine, String(totalKpoints), 'Reciprocal'];

  for (const entry of scfEntries) {
    const suffix = entry.label ? ` ! ${toAsciiKLabel(entry.label)}` : '';
    lines.push(
      `${formatCoord(entry.frac[0])} ${formatCoord(entry.frac[1])} ${formatCoord(entry.frac[2])} ${formatWeight(entry.weight)}${suffix}`,
    );
  }

  for (const entry of uniqueSuperKpoints) {
    const suffix = entry.label ? ` ! ${toAsciiKLabel(entry.label)}` : '';
    lines.push(
      `${formatCoord(entry.frac[0])} ${formatCoord(entry.frac[1])} ${formatCoord(entry.frac[2])} ${formatWeight(entry.weight)}${suffix}`,
    );
  }

  // Strictly Unix LF, no BOM
  const content = `${lines.join('\n')}\n`;

  return {
    content,
    metadataLine,
    mode,
    nPrimKpoints: sampledPath.nPrimKpoints,
    nUniqueSuperKpoints: uniqueSuperKpoints.length,
    nScfKpoints,
    totalKpoints,
    uniqueSuperKpoints,
    primToUniqueSuperIndex,
    sampledPath,
  };
}
