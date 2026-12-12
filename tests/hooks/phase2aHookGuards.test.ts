import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StructureState } from '../../src/core';
import { createEditorState } from '../../src/editor';
import { useEditorSession, useSymmetryState } from '../../src/hooks';
import { moyoSymmetryEngine, type SymmetryAnalysisResult } from '../../src/symmetry';
import { loadSampleStructure } from '../../src/viewer';
import { createDeferred, flushMicrotasks } from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

const SAMPLE_POSCAR_A = [
  'CELL_A',
  '1.0',
  '5.0 0.0 0.0',
  '0.0 5.0 0.0',
  '0.0 0.0 5.0',
  'Cu',
  '1',
  'Direct',
  '0.0 0.0 0.0',
].join('\n');

const SAMPLE_POSCAR_B = [
  'CELL_B',
  '1.0',
  '6.0 0.0 0.0',
  '0.0 6.0 0.0',
  '0.0 0.0 6.0',
  'Pb',
  '1',
  'Direct',
  '0.5 0.5 0.5',
].join('\n');

function makeLargeStructure(atomCount: number): StructureState {
  const atoms = Array.from({ length: atomCount }, (_, idx) => ({
    id: `large-atom-${idx}`,
    element: 'Cu',
    rawLabel: 'Cu',
    frac: [
      ((idx % 10) + 0.5) / 10,
      ((Math.floor(idx / 10) % 10) + 0.5) / 10,
      ((Math.floor(idx / 100) % 10) + 0.5) / 10,
    ] as const,
  }));
  return {
    comment: 'Large cell',
    lattice: [
      [20, 0, 0],
      [0, 20, 0],
      [0, 0, 20],
    ],
    atoms,
    hasSelectiveDynamics: false,
    originalCoordMode: 'Direct',
    warnings: [],
  };
}

function makeFakeSymmetryResult(): SymmetryAnalysisResult {
  return {
    spaceGroupNumber: 221,
    internationalSymbol: 'Pm-3m',
    hallNumber: 517,
    hallSymbol: '-P 4 2 3',
    crystalSystem: 'Cubic',
    pearsonSymbol: 'cP5',
    symprec: 1e-2,
    operationCount: 48,
    orbits: [],
    atomOrbitIds: [],
  };
}

function createDropEvent(file: File): Event {
  let prevented = false;
  return {
    type: 'drop',
    get defaultPrevented() {
      return prevented;
    },
    preventDefault() {
      prevented = true;
    },
    dataTransfer: {
      types: ['Files'],
      files: [file] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
    },
  } as unknown as Event;
}

describe('Phase 2A hook lifecycle and async guards', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  describe('useEditorSession global window drop error handling and sequence guard', () => {
    it('catches unreadable dropped file rejection and surfaces error via onOperationError', async () => {
      const onOperationError = vi.fn();
      const onWindowDropFile = vi.fn();

      const mounted = await renderHook(() =>
        useEditorSession({
          onWindowDropFile,
          onClearTransientViewport: vi.fn(),
          onNewStructureViewportReset: vi.fn(),
          onProjectArchiveViewportRestore: vi.fn(),
          onLargeEditViewportGuard: vi.fn(),
          onResetSymmetryForLoad: vi.fn(),
          onCloseImportModal: vi.fn(),
          onOpenAddAtomWithFrac: vi.fn(),
          onParseError: vi.fn(),
          onOperationError,
          onInfoNotice: vi.fn(),
        }),
      );

      const unreadableFile = {
        name: 'broken_folder',
        text: () => Promise.reject(new Error('NotReadableError: cannot read directory')),
        slice: () => ({
          arrayBuffer: () => Promise.reject(new Error('NotReadableError: cannot read directory')),
        }),
      } as unknown as File;

      await act(async () => {
        window.dispatchEvent(createDropEvent(unreadableFile));
        await flushMicrotasks(8);
      });

      expect(onWindowDropFile).not.toHaveBeenCalled();
      expect(onOperationError).toHaveBeenCalledWith('NotReadableError: cannot read directory');

      await mounted.unmount();
    });

    it('discards stale drop results when a newer drop or session hydration occurs first', async () => {
      const onOperationError = vi.fn();
      const onWindowDropFile = vi.fn();

      const mounted = await renderHook(() =>
        useEditorSession({
          onWindowDropFile,
          onClearTransientViewport: vi.fn(),
          onNewStructureViewportReset: vi.fn(),
          onProjectArchiveViewportRestore: vi.fn(),
          onLargeEditViewportGuard: vi.fn(),
          onResetSymmetryForLoad: vi.fn(),
          onCloseImportModal: vi.fn(),
          onOpenAddAtomWithFrac: vi.fn(),
          onParseError: vi.fn(),
          onOperationError,
          onInfoNotice: vi.fn(),
        }),
      );

      const slowDrop = createDeferred<string>();
      const fastDrop = createDeferred<string>();

      const fileA = {
        name: 'POSCAR_A',
        text: () => slowDrop.promise,
        slice: () => ({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }),
      } as unknown as File;
      const fileB = {
        name: 'POSCAR_B',
        text: () => fastDrop.promise,
        slice: () => ({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }),
      } as unknown as File;

      await act(async () => {
        window.dispatchEvent(createDropEvent(fileA));
        window.dispatchEvent(createDropEvent(fileB));
        await flushMicrotasks(4);
      });

      await act(async () => {
        fastDrop.resolve(SAMPLE_POSCAR_B);
        await flushMicrotasks(6);
      });
      expect(onWindowDropFile).toHaveBeenCalledTimes(1);
      expect(onWindowDropFile).toHaveBeenCalledWith(SAMPLE_POSCAR_B, 'POSCAR_B');

      // Resolving the older drop afterwards must be discarded
      await act(async () => {
        slowDrop.resolve(SAMPLE_POSCAR_A);
        await flushMicrotasks(6);
      });
      expect(onWindowDropFile).toHaveBeenCalledTimes(1);
      expect(onOperationError).not.toHaveBeenCalled();

      // Hydrating session mid-drop also invalidates in-flight drop
      const tabSwitchDrop = createDeferred<string>();
      const fileC = {
        name: 'POSCAR_C',
        text: () => tabSwitchDrop.promise,
        slice: () => ({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }),
      } as unknown as File;

      await act(async () => {
        window.dispatchEvent(createDropEvent(fileC));
        await flushMicrotasks(4);
        mounted.result.current.hydrateEditorSession({
          editor: createEditorState(loadSampleStructure('mg-hcp')),
          sourceLabel: 'Mg',
          activeSampleId: 'mg-hcp',
          ioWarnings: [],
          cameraState: null,
          isFreshLoad: false,
        });
        tabSwitchDrop.resolve(SAMPLE_POSCAR_A);
        await flushMicrotasks(6);
      });
      expect(onWindowDropFile).toHaveBeenCalledTimes(1);

      await mounted.unmount();
    });
  });

  describe('useSymmetryState analysis sequence guard', () => {
    it('resets isSymmetryAnalyzing to false when structure changes to >500 atoms mid-flight', async () => {
      const smallStructure = loadSampleStructure('cspbbr3');
      const largeStructure = makeLargeStructure(520);
      const editorRef = { current: createEditorState(smallStructure) };
      const analyzeDeferred = createDeferred<SymmetryAnalysisResult>();
      const analyzeSpy = vi
        .spyOn(moyoSymmetryEngine, 'analyze')
        .mockImplementation(() => analyzeDeferred.promise);

      try {
        const mounted = await renderHook(
          ({ structure }) =>
            useSymmetryState({
              structure,
              editorRef,
              setEditor: vi.fn(),
              runEdit: vi.fn(() => true),
              onClearLastPickedAtom: vi.fn(),
              onStandardizeCameraReset: vi.fn(),
              onOperationError: vi.fn(),
            }),
          {
            initialProps: { structure: smallStructure },
          },
        );

        await act(async () => {
          mounted.result.current.setSymmetryTabActive(true);
          mounted.result.current.handleAnalyzeSymmetryManual();
          await flushMicrotasks(4);
        });
        expect(mounted.result.current.isSymmetryAnalyzing).toBe(true);

        // Structure changes to >500 atoms while analysis is in flight (no new auto-analysis starts)
        editorRef.current = createEditorState(largeStructure);
        await mounted.rerender({ structure: largeStructure });

        await act(async () => {
          analyzeDeferred.resolve(makeFakeSymmetryResult());
          await flushMicrotasks(8);
        });

        // Must clear spinner without writing stale result from smallStructure
        expect(mounted.result.current.isSymmetryAnalyzing).toBe(false);
        expect(mounted.result.current.symmetryAnalysis).toBeNull();

        await mounted.unmount();
      } finally {
        analyzeSpy.mockRestore();
      }
    });

    it('keeps isSymmetryAnalyzing true until the latest overlapping analysis finishes', async () => {
      const structure = loadSampleStructure('cspbbr3');
      const editorRef = { current: createEditorState(structure) };
      const firstDeferred = createDeferred<SymmetryAnalysisResult>();
      const secondDeferred = createDeferred<SymmetryAnalysisResult>();
      let callIndex = 0;
      const analyzeSpy = vi
        .spyOn(moyoSymmetryEngine, 'analyze')
        .mockImplementation(() => {
          callIndex += 1;
          return callIndex === 1 ? firstDeferred.promise : secondDeferred.promise;
        });

      try {
        const mounted = await renderHook(() =>
          useSymmetryState({
            structure,
            editorRef,
            setEditor: vi.fn(),
            runEdit: vi.fn(() => true),
            onClearLastPickedAtom: vi.fn(),
            onStandardizeCameraReset: vi.fn(),
            onOperationError: vi.fn(),
          }),
        );

        await act(async () => {
          mounted.result.current.handleAnalyzeSymmetryManual();
          mounted.result.current.handleAnalyzeSymmetryManual();
          await flushMicrotasks(4);
        });
        expect(mounted.result.current.isSymmetryAnalyzing).toBe(true);

        // First analysis completes early: second is still running so analyzing stays true
        await act(async () => {
          firstDeferred.resolve(makeFakeSymmetryResult());
          await flushMicrotasks(6);
        });
        expect(mounted.result.current.isSymmetryAnalyzing).toBe(true);

        // Second analysis completes: analyzing clears cleanly
        await act(async () => {
          secondDeferred.resolve(makeFakeSymmetryResult());
          await flushMicrotasks(6);
        });
        expect(mounted.result.current.isSymmetryAnalyzing).toBe(false);

        await mounted.unmount();
      } finally {
        analyzeSpy.mockRestore();
      }
    });
  });
});
