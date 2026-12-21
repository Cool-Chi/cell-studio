/**
 * Exact physical and binary-format constants from VASP `constant.inc` and `wave.F`.
 *
 * Pure headless leaf module: zero external dependencies.
 */

/** Bohr radius in Angstrom (VASP constant.inc: AUTOA). */
export const VASP_AUTOA = 0.529177249;

/** Rydberg energy in eV (VASP constant.inc: RYTOEV). */
export const VASP_RYTOEV = 13.605826;

/** 2 * pi (VASP constant.inc: TPI). */
export const VASP_TPI = 2 * Math.PI;

/** hbar^2 / (2 * m_e) in eV * Angstrom^2 (VASP constant.inc: HSQDTM). */
export const VASP_HSQDTM = VASP_RYTOEV * VASP_AUTOA * VASP_AUTOA;

/**
 * Secondary inverse kinetic-energy factor from WaveTrans (`c = 0.262465831`),
 * used strictly as a +/-1 sphere-boundary fallback when `VASP_HSQDTM` produces
 * a single-vector rounding discrepancy against `WAVECAR` `nplws`.
 */
export const WAVETRANS_INV_HSQDTM = 0.262465831;

/** Corresponding fallback hbar^2 / (2 * m_e) = 1 / WAVETRANS_INV_HSQDTM. */
export const WAVETRANS_FALLBACK_HSQDTM = 1 / WAVETRANS_INV_HSQDTM;

/** VASP WAVECAR precision record tags (Record 0, float64 index 2). */
export const WAVECAR_RTAG_SINGLE = 45200 as const;
export const WAVECAR_RTAG_DOUBLE = 45210 as const;
export const WAVECAR_RTAG_VASP5_SINGLE = 53300 as const;
export const WAVECAR_RTAG_VASP5_DOUBLE = 53310 as const;

/** Defensive upper bounds guarding against corrupt headers / OOM allocation. */
export const MAX_WAVECAR_RECL_BYTES = 512 * 1024 * 1024;
export const MAX_WAVECAR_KPTS = 100_000;
export const MAX_WAVECAR_BANDS = 100_000;
export const MAX_WAVECAR_ENTRIES = 5_000_000;
export const MAX_WAVECAR_NPLW = 10_000_000;
export const MAX_WAVECAR_ENCUT_EV = 100_000;

/** Default fractional k-point periodic wrap matching tolerance. */
export const DEFAULT_K_MATCH_TOLERANCE = 1e-5;

/** Residual threshold above which an inferred supercell matrix M emits a warning. */
export const NON_INTEGER_MATRIX_RESIDUAL_THRESHOLD = 0.05;

/** Default relative energy window around E_F (eV) for band unfolding pruning. */
export const DEFAULT_UNFOLD_ENERGY_WINDOW_REL: readonly [number, number] = [-12, 12];
