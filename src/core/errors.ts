/** Fatal error raised while parsing a POSCAR/CONTCAR file. */
export class PoscarParseError extends Error {
  /** 1-based line number where the problem was detected. */
  readonly lineNumber: number;

  constructor(message: string, lineNumber: number) {
    super(`Line ${lineNumber}: ${message}`);
    this.name = 'PoscarParseError';
    this.lineNumber = lineNumber;
  }
}

export type StructureErrorCode =
  | 'INDEX_OUT_OF_RANGE'
  | 'SINGULAR_MATRIX'
  | 'INVALID_SUPERCELL_MATRIX'
  | 'UNKNOWN_ELEMENT'
  | 'INVALID_ARGUMENT'
  | 'EMPTY_STRUCTURE'
  | 'SUPERCELL_COUNT_MISMATCH';

/** Fatal error raised by math helpers, structure operations or the writer. */
export class StructureOperationError extends Error {
  readonly code: StructureErrorCode;

  constructor(code: StructureErrorCode, message: string) {
    super(message);
    this.name = 'StructureOperationError';
    this.code = code;
  }
}
