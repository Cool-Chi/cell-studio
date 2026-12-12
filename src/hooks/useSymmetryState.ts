import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { StructureState } from '../core';
import { setSelectedAtomIds, type EditorState } from '../editor';
import {
  DEFAULT_SYMPREC,
  SYMMETRY_AUTO_ATOM_LIMIT,
  buildStandardizedStructure,
  moyoSymmetryEngine,
  selectEquivalentSites,
  type SymmetryAnalysisResult,
  type WyckoffOrbit,
} from '../symmetry';
import { useI18n } from '../i18n';

export interface UseSymmetryStateParams {
  readonly structure: StructureState;
  readonly editorRef: MutableRefObject<EditorState>;
  readonly setEditor: Dispatch<SetStateAction<EditorState>>;
  readonly runEdit: (
    actionLabel: string,
    transform: (s: StructureState) => StructureState,
  ) => boolean;
  readonly onClearLastPickedAtom: () => void;
  readonly onStandardizeCameraReset: (atomCount: number) => void;
  readonly onOperationError: Dispatch<SetStateAction<string | null>>;
}

export interface UseSymmetryStateReturn {
  readonly symprec: number;
  readonly setSymprec: Dispatch<SetStateAction<number>>;
  readonly setSymmetryTabActive: Dispatch<SetStateAction<boolean>>;
  readonly symmetryAnalysis: SymmetryAnalysisResult | null;
  readonly isSymmetryAnalyzing: boolean;
  readonly isSymmetryCacheFresh: boolean;
  readonly isSelectingEquivalent: boolean;
  readonly isStandardizing: boolean;
  readonly symmetryError: string | null;
  readonly resetSymmetryState: (nextSymprec?: number) => void;
  readonly hydrateSymmetryState: (
    nextStructure: StructureState,
    nextSymprec: number,
    nextAnalysis: SymmetryAnalysisResult | null,
  ) => void;
  readonly handleAnalyzeSymmetryManual: () => void;
  readonly handleSelectWyckoffOrbit: (orbit: WyckoffOrbit) => void;
  readonly handleSelectEquivalent: () => Promise<void>;
  readonly handleStandardizeCell: (mode: 'conventional' | 'primitive') => Promise<void>;
}

export function useSymmetryState({
  structure,
  editorRef,
  setEditor,
  runEdit,
  onClearLastPickedAtom,
  onStandardizeCameraReset,
  onOperationError,
}: UseSymmetryStateParams): UseSymmetryStateReturn {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const [symprec, setSymprec] = useState<number>(DEFAULT_SYMPREC);
  const [symmetryTabActive, setSymmetryTabActive] = useState<boolean>(false);
  const [symmetryAnalysis, setSymmetryAnalysis] = useState<SymmetryAnalysisResult | null>(null);
  const [symmetryResultKey, setSymmetryResultKey] = useState<{
    readonly structure: StructureState;
    readonly symprec: number;
  } | null>(null);
  const [isSymmetryAnalyzing, setIsSymmetryAnalyzing] = useState<boolean>(false);
  const [isSelectingEquivalent, setIsSelectingEquivalent] = useState<boolean>(false);
  const [isStandardizing, setIsStandardizing] = useState<boolean>(false);
  const [symmetryError, setSymmetryError] = useState<string | null>(null);

  const symprecRef = useRef<number>(symprec);
  symprecRef.current = symprec;
  const isSelectingEquivalentRef = useRef<boolean>(isSelectingEquivalent);
  isSelectingEquivalentRef.current = isSelectingEquivalent;
  const isStandardizingRef = useRef<boolean>(isStandardizing);
  isStandardizingRef.current = isStandardizing;
  const generationRef = useRef<number>(0);
  const analysisSeqRef = useRef<number>(0);
  const symmetryCacheRef = useRef<{
    readonly structure: StructureState;
    readonly symprec: number;
    readonly result: SymmetryAnalysisResult;
  } | null>(null);

  useEffect(() => {
    return () => {
      generationRef.current += 1;
      analysisSeqRef.current += 1;
    };
  }, []);

  const resetSymmetryState = useCallback((nextSymprec?: number) => {
    generationRef.current += 1;
    analysisSeqRef.current += 1;
    symmetryCacheRef.current = null;
    isSelectingEquivalentRef.current = false;
    isStandardizingRef.current = false;
    setSymmetryAnalysis(null);
    setSymmetryResultKey(null);
    setSymmetryError(null);
    setIsSymmetryAnalyzing(false);
    setIsSelectingEquivalent(false);
    setIsStandardizing(false);
    if (nextSymprec !== undefined) {
      symprecRef.current = nextSymprec;
      setSymprec(nextSymprec);
    }
  }, []);

  const hydrateSymmetryState = useCallback(
    (
      nextStructure: StructureState,
      nextSymprec: number,
      nextAnalysis: SymmetryAnalysisResult | null,
    ) => {
      generationRef.current += 1;
      analysisSeqRef.current += 1;
      symprecRef.current = nextSymprec;
      isSelectingEquivalentRef.current = false;
      isStandardizingRef.current = false;
      setSymprec(nextSymprec);
      setSymmetryAnalysis(nextAnalysis);
      setSymmetryError(null);
      setIsSymmetryAnalyzing(false);
      setIsSelectingEquivalent(false);
      setIsStandardizing(false);
      if (nextAnalysis !== null) {
        symmetryCacheRef.current = {
          structure: nextStructure,
          symprec: nextSymprec,
          result: nextAnalysis,
        };
        setSymmetryResultKey({ structure: nextStructure, symprec: nextSymprec });
      } else {
        symmetryCacheRef.current = null;
        setSymmetryResultKey(null);
      }
    },
    [],
  );

  // Dual-key (structureRef, symprec) cached symmetry analysis with generation + ref race guard
  const ensureSymmetryAnalysis = useCallback(
    async (
      reqStructure: StructureState,
      reqSymprec: number,
      reqGen: number,
    ): Promise<SymmetryAnalysisResult> => {
      const cached = symmetryCacheRef.current;
      if (cached && cached.structure === reqStructure && cached.symprec === reqSymprec) {
        if (
          generationRef.current === reqGen &&
          editorRef.current.current === reqStructure &&
          symprecRef.current === reqSymprec
        ) {
          setSymmetryAnalysis(cached.result);
          setSymmetryResultKey({ structure: reqStructure, symprec: reqSymprec });
          setSymmetryError(null);
        }
        return cached.result;
      }

      const result = await moyoSymmetryEngine.analyze(reqStructure, reqSymprec);
      if (
        generationRef.current === reqGen &&
        editorRef.current.current === reqStructure &&
        symprecRef.current === reqSymprec
      ) {
        symmetryCacheRef.current = { structure: reqStructure, symprec: reqSymprec, result };
        setSymmetryAnalysis(result);
        setSymmetryResultKey({ structure: reqStructure, symprec: reqSymprec });
        setSymmetryError(null);
      }
      return result;
    },
    [editorRef],
  );

  const runSymmetryAnalysis = useCallback(
    async (reqStructure: StructureState, reqSymprec: number) => {
      const reqGen = generationRef.current;
      const analysisSeq = ++analysisSeqRef.current;
      setIsSymmetryAnalyzing(true);
      setSymmetryError(null);
      try {
        await ensureSymmetryAnalysis(reqStructure, reqSymprec, reqGen);
      } catch (err) {
        if (
          generationRef.current === reqGen &&
          analysisSeqRef.current === analysisSeq &&
          editorRef.current.current === reqStructure &&
          symprecRef.current === reqSymprec
        ) {
          setSymmetryError(
            err instanceof Error ? err.message : tRef.current('runtime.spaceGroupFailed'),
          );
        }
      } finally {
        if (analysisSeqRef.current === analysisSeq) {
          setIsSymmetryAnalyzing(false);
        }
      }
    },
    [editorRef, ensureSymmetryAnalysis],
  );

  const isSymmetryCacheFresh =
    symmetryAnalysis !== null &&
    symmetryResultKey !== null &&
    symmetryResultKey.structure === structure &&
    symmetryResultKey.symprec === symprec;

  // Debounced auto-analysis when Symmetry tab is open and atom count <= 500
  useEffect(() => {
    if (!symmetryTabActive || isSymmetryCacheFresh) return;
    if (structure.atoms.length > SYMMETRY_AUTO_ATOM_LIMIT) {
      return;
    }
    const reqStructure = structure;
    const reqSymprec = symprec;
    const timer = window.setTimeout(() => {
      void runSymmetryAnalysis(reqStructure, reqSymprec);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [symmetryTabActive, isSymmetryCacheFresh, structure, symprec, runSymmetryAnalysis]);

  const handleAnalyzeSymmetryManual = useCallback(() => {
    void runSymmetryAnalysis(editorRef.current.current, symprecRef.current);
  }, [editorRef, runSymmetryAnalysis]);

  const handleSelectWyckoffOrbit = useCallback(
    (orbit: WyckoffOrbit) => {
      onClearLastPickedAtom();
      setEditor((prev) => setSelectedAtomIds(prev, orbit.atomIds));
    },
    [onClearLastPickedAtom, setEditor],
  );

  const handleSelectEquivalent = useCallback(async () => {
    if (isSelectingEquivalentRef.current) return;
    const reqGen = generationRef.current;
    const reqStructure = editorRef.current.current;
    const reqSymprec = symprecRef.current;
    const seedIds = new Set(editorRef.current.selectedAtomIds);
    if (seedIds.size === 0) return;

    isSelectingEquivalentRef.current = true;
    setIsSelectingEquivalent(true);
    onOperationError(null);
    try {
      const analysis = await ensureSymmetryAnalysis(reqStructure, reqSymprec, reqGen);
      // Discard stale async result if tab, structure, or tolerance changed in flight
      if (
        generationRef.current !== reqGen ||
        editorRef.current.current !== reqStructure ||
        symprecRef.current !== reqSymprec
      ) {
        return;
      }
      const eqIds = selectEquivalentSites(reqStructure, analysis, seedIds);
      setEditor((prev) =>
        prev.current === reqStructure ? setSelectedAtomIds(prev, eqIds) : prev,
      );
    } catch (err) {
      if (
        generationRef.current === reqGen &&
        editorRef.current.current === reqStructure &&
        symprecRef.current === reqSymprec
      ) {
        onOperationError(
          err instanceof Error ? err.message : tRef.current('runtime.equivalentSitesFailed'),
        );
      }
    } finally {
      if (generationRef.current === reqGen) {
        isSelectingEquivalentRef.current = false;
        setIsSelectingEquivalent(false);
      }
    }
  }, [editorRef, onOperationError, ensureSymmetryAnalysis, setEditor]);

  const handleStandardizeCell = useCallback(
    async (mode: 'conventional' | 'primitive') => {
      if (isStandardizingRef.current) return;
      const reqGen = generationRef.current;
      const reqStructure = editorRef.current.current;
      const reqSymprec = symprecRef.current;

      isStandardizingRef.current = true;
      setIsStandardizing(true);
      setSymmetryError(null);
      onOperationError(null);
      try {
        const std = await moyoSymmetryEngine.standardize(reqStructure, mode, reqSymprec);
        // Discard stale async result if tab, structure, or tolerance changed in flight
        if (
          generationRef.current !== reqGen ||
          editorRef.current.current !== reqStructure ||
          symprecRef.current !== reqSymprec
        ) {
          return;
        }
        const label =
          mode === 'conventional'
            ? tRef.current('history.standardizeConventional')
            : tRef.current('history.standardizePrimitive');
        const ok = runEdit(label, (s) => buildStandardizedStructure(s, std, mode));
        if (ok) {
          const atomCount = editorRef.current.current.atoms.length;
          onStandardizeCameraReset(atomCount);
        }
      } catch (err) {
        if (
          generationRef.current === reqGen &&
          editorRef.current.current === reqStructure &&
          symprecRef.current === reqSymprec
        ) {
          setSymmetryError(
            err instanceof Error ? err.message : tRef.current('runtime.standardizeCellFailed'),
          );
        }
      } finally {
        if (generationRef.current === reqGen) {
          isStandardizingRef.current = false;
          setIsStandardizing(false);
        }
      }
    },
    [editorRef, onOperationError, runEdit, onStandardizeCameraReset],
  );

  return useMemo(
    () => ({
      symprec,
      setSymprec,
      setSymmetryTabActive,
      symmetryAnalysis,
      isSymmetryAnalyzing,
      isSymmetryCacheFresh,
      isSelectingEquivalent,
      isStandardizing,
      symmetryError,
      resetSymmetryState,
      hydrateSymmetryState,
      handleAnalyzeSymmetryManual,
      handleSelectWyckoffOrbit,
      handleSelectEquivalent,
      handleStandardizeCell,
    }),
    [
      symprec,
      symmetryAnalysis,
      isSymmetryAnalyzing,
      isSymmetryCacheFresh,
      isSelectingEquivalent,
      isStandardizing,
      symmetryError,
      resetSymmetryState,
      hydrateSymmetryState,
      handleAnalyzeSymmetryManual,
      handleSelectWyckoffOrbit,
      handleSelectEquivalent,
      handleStandardizeCell,
    ],
  );
}
