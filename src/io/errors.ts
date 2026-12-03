/**
 * Structured error types for M5 multi-format I/O parsers and archive loader.
 */
import type { ImportFormat } from './types';

export class IoParseError extends Error {
  readonly format: ImportFormat;
  readonly code: string;
  readonly lineNumber?: number;

  constructor(
    format: ImportFormat,
    code: string,
    message: string,
    lineNumber?: number,
  ) {
    super(lineNumber !== undefined ? `[${format.toUpperCase()} line ${lineNumber}] ${message}` : `[${format.toUpperCase()}] ${message}`);
    this.name = 'IoParseError';
    this.format = format;
    this.code = code;
    this.lineNumber = lineNumber;
    Object.setPrototypeOf(this, IoParseError.prototype);
  }
}
