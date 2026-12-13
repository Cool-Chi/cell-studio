import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  writePoscar as realWritePoscar,
  type StructureState,
} from '../../src/core';
import {
  serializeProjectArchive as realSerializeProjectArchive,
  writeCif as realWriteCif,
  writeXyz as realWriteXyz,
  type CameraSnapshotState,
} from '../../src/io';
import { DEFAULT_VIEWER_SETTINGS, loadSampleStructure } from '../../src/viewer';
import { flushMicrotasks } from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

const {
  writePoscarSpy,
  writeCifSpy,
  writeXyzSpy,
  serializeProjectArchiveSpy,
  downloadTextFileSpy,
  copyTextToClipboardSpy,
} = vi.hoisted(() => ({
  writePoscarSpy: vi.fn(),
  writeCifSpy: vi.fn(),
  writeXyzSpy: vi.fn(),
  serializeProjectArchiveSpy: vi.fn(),
  downloadTextFileSpy: vi.fn(),
  copyTextToClipboardSpy: vi.fn(),
}));

vi.mock('../../src/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/core')>();
  writePoscarSpy.mockImplementation((...args: Parameters<typeof actual.writePoscar>) =>
    actual.writePoscar(...args),
  );
  return {
    ...actual,
    writePoscar: (...args: Parameters<typeof actual.writePoscar>) => writePoscarSpy(...args),
  };
});

vi.mock('../../src/io', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/io')>();
  writeCifSpy.mockImplementation((...args: Parameters<typeof actual.writeCif>) =>
    actual.writeCif(...args),
  );
  writeXyzSpy.mockImplementation((...args: Parameters<typeof actual.writeXyz>) =>
    actual.writeXyz(...args),
  );
  serializeProjectArchiveSpy.mockImplementation(
    (...args: Parameters<typeof actual.serializeProjectArchive>) =>
      actual.serializeProjectArchive(...args),
  );
  return {
    ...actual,
    writeCif: (...args: Parameters<typeof actual.writeCif>) => writeCifSpy(...args),
    writeXyz: (...args: Parameters<typeof actual.writeXyz>) => writeXyzSpy(...args),
    serializeProjectArchive: (...args: Parameters<typeof actual.serializeProjectArchive>) =>
      serializeProjectArchiveSpy(...args),
  };
});

vi.mock('../../src/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/platform')>();
  copyTextToClipboardSpy.mockResolvedValue(true);
  return {
    ...actual,
    downloadTextFile: downloadTextFileSpy,
    copyTextToClipboard: copyTextToClipboardSpy,
  };
});

import {
  ExportModal,
  serializeActiveExportFormat,
  type ExportSerializers,
} from '../../src/components/ExportModal';

interface FakeNodeLike {
  readonly tagName?: string;
  readonly childNodes?: readonly FakeNodeLike[];
  readonly nodeValue?: string | null;
  readonly textContent?: string;
}

function getReactProps(node: FakeNodeLike): Record<string, unknown> | null {
  const record = node as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key.startsWith('__reactProps$')) {
      return (record[key] as Record<string, unknown>) ?? null;
    }
  }
  return null;
}

function collectElements(
  root: FakeNodeLike,
  predicate: (node: FakeNodeLike, props: Record<string, unknown> | null) => boolean,
): Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> {
  const found: Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> = [];
  const walk = (node: FakeNodeLike) => {
    const props = getReactProps(node);
    if (predicate(node, props)) {
      found.push({ node, props });
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return found;
}

function readAllText(root: FakeNodeLike): string {
  const parts: string[] = [];
  const walk = (node: FakeNodeLike) => {
    if (typeof node.nodeValue === 'string') {
      parts.push(node.nodeValue);
    } else if (
      (!node.childNodes || node.childNodes.length === 0) &&
      typeof node.textContent === 'string' &&
      node.textContent.length > 0
    ) {
      parts.push(node.textContent);
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return parts.join('');
}

function createSampleCameraSnapshot(): CameraSnapshotState {
  return {
    projection: 'orthographic',
    position: [10, 10, 10],
    target: [2.9, 2.9, 2.9],
    up: [0, 1, 0],
    orthoHalfHeight: 6,
    fov: 45,
  };
}

describe('serializeActiveExportFormat (pure on-demand dispatcher)', () => {
  it('invokes only the requested serializer for each of the 4 export formats', () => {
    const structure = loadSampleStructure('cspbbr3');
    const serializers: ExportSerializers = {
      writePoscar: vi.fn((...args: Parameters<typeof realWritePoscar>) => realWritePoscar(...args)),
      writeCif: vi.fn((...args: Parameters<typeof realWriteCif>) => realWriteCif(...args)),
      writeXyz: vi.fn((...args: Parameters<typeof realWriteXyz>) => realWriteXyz(...args)),
      serializeProjectArchive: vi.fn(
        (...args: Parameters<typeof realSerializeProjectArchive>) =>
          realSerializeProjectArchive(...args),
      ),
    };

    // 1. POSCAR only
    const poscar = serializeActiveExportFormat(
      {
        format: 'poscar',
        structure,
        comment: 'CsPbBr3 test',
        coordMode: 'Direct',
        mergeSpecies: true,
        speciesLabel: 'rawLabel',
        precision: 12,
        includeSelectiveDynamics: false,
        fallbackError: 'poscar failed',
      },
      serializers,
    );
    expect(poscar.ok).toBe(true);
    if (poscar.ok && poscar.format === 'poscar') {
      expect(poscar.content).not.toContain('\r\n');
      expect(poscar.content.startsWith('\uFEFF')).toBe(false);
      expect(Number(poscar.content.split('\n')[1]?.trim())).toBe(1);
      expect(poscar.poscarResult.speciesOrder).toEqual(['Cs', 'Pb', 'Br']);
    }
    expect(serializers.writePoscar).toHaveBeenCalledTimes(1);
    expect(serializers.writeCif).not.toHaveBeenCalled();
    expect(serializers.writeXyz).not.toHaveBeenCalled();
    expect(serializers.serializeProjectArchive).not.toHaveBeenCalled();

    // 2. CIF only
    const cif = serializeActiveExportFormat(
      {
        format: 'cif',
        structure,
        blockName: ' my block! ',
        precision: 8,
        fallbackError: 'cif failed',
      },
      serializers,
    );
    expect(cif.ok).toBe(true);
    if (cif.ok) {
      expect(cif.content).toContain('data_my_block_');
    }
    expect(serializers.writePoscar).toHaveBeenCalledTimes(1);
    expect(serializers.writeCif).toHaveBeenCalledTimes(1);
    expect(serializers.writeXyz).not.toHaveBeenCalled();
    expect(serializers.serializeProjectArchive).not.toHaveBeenCalled();

    // 3. XYZ only
    const xyz = serializeActiveExportFormat(
      {
        format: 'xyz',
        structure,
        extended: true,
        precision: 8,
        comment: 'CsPbBr3 xyz',
        fallbackError: 'xyz failed',
      },
      serializers,
    );
    expect(xyz.ok).toBe(true);
    if (xyz.ok) {
      expect(xyz.content).toContain('Lattice=');
    }
    expect(serializers.writePoscar).toHaveBeenCalledTimes(1);
    expect(serializers.writeCif).toHaveBeenCalledTimes(1);
    expect(serializers.writeXyz).toHaveBeenCalledTimes(1);
    expect(serializers.serializeProjectArchive).not.toHaveBeenCalled();

    // 4. Project archive (.cellstudio.json) only
    const project = serializeActiveExportFormat(
      {
        format: 'project',
        savedAt: '2026-12-12T00:00:00.000Z',
        sourceLabel: 'CsPbBr3.vasp',
        baseStructure: structure,
        structure,
        viewerSettings: DEFAULT_VIEWER_SETTINGS,
        vectorField: null,
        cameraSnapshot: createSampleCameraSnapshot(),
        symprec: 1e-3,
        fallbackError: 'project failed',
      },
      serializers,
    );
    expect(project.ok).toBe(true);
    if (project.ok) {
      const parsed = JSON.parse(project.content) as Record<string, unknown>;
      expect(parsed.schemaVersion).toBe(1);
      expect(parsed.appName).toBe('CellStudio');
      expect(parsed.sourceLabel).toBe('CsPbBr3.vasp');
    }
    expect(serializers.writePoscar).toHaveBeenCalledTimes(1);
    expect(serializers.writeCif).toHaveBeenCalledTimes(1);
    expect(serializers.writeXyz).toHaveBeenCalledTimes(1);
    expect(serializers.serializeProjectArchive).toHaveBeenCalledTimes(1);
  });

  it('returns structured error without invoking other serializers when active serializer throws', () => {
    const emptyStructure: StructureState = {
      ...loadSampleStructure('cspbbr3'),
      atoms: [],
    };
    const serializers: ExportSerializers = {
      writePoscar: vi.fn((...args: Parameters<typeof realWritePoscar>) => realWritePoscar(...args)),
      writeCif: vi.fn(),
      writeXyz: vi.fn(),
      serializeProjectArchive: vi.fn(),
    };

    const res = serializeActiveExportFormat(
      {
        format: 'poscar',
        structure: emptyStructure,
        comment: 'Empty',
        coordMode: 'Direct',
        mergeSpecies: true,
        speciesLabel: 'rawLabel',
        precision: 12,
        includeSelectiveDynamics: false,
        fallbackError: 'fallback error',
      },
      serializers,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.format).toBe('poscar');
      expect(res.error).toContain('zero atoms');
    }
    expect(serializers.writePoscar).toHaveBeenCalledTimes(1);
    expect(serializers.writeCif).not.toHaveBeenCalled();
    expect(serializers.writeXyz).not.toHaveBeenCalled();
    expect(serializers.serializeProjectArchive).not.toHaveBeenCalled();
  });
});

describe('ExportModal on-demand serialization behavior', () => {
  beforeEach(() => {
    installTestDomGlobals();
    writePoscarSpy.mockClear();
    writeCifSpy.mockClear();
    writeXyzSpy.mockClear();
    serializeProjectArchiveSpy.mockClear();
    downloadTextFileSpy.mockReset();
    copyTextToClipboardSpy.mockReset();
    copyTextToClipboardSpy.mockResolvedValue(true);
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('serializes only the active format on open, option edits, filename edits, and tab switches', async () => {
    const structure = loadSampleStructure('cspbbr3');
    const onExportSuccess = vi.fn();
    const onClose = vi.fn();

    const mounted = await renderReactTree(
      createElement(ExportModal, {
        open: true,
        structure,
        baseStructure: structure,
        viewerSettings: DEFAULT_VIEWER_SETTINGS,
        vectorField: null,
        symprec: 1e-3,
        sourceLabel: 'CsPbBr3.vasp',
        getCameraState: () => createSampleCameraSnapshot(),
        onExportSuccess,
        onClose,
      }),
    );

    // On initial mount (default tab = POSCAR), ONLY writePoscar runs
    expect(writePoscarSpy).toHaveBeenCalledTimes(1);
    expect(writeCifSpy).toHaveBeenCalledTimes(0);
    expect(writeXyzSpy).toHaveBeenCalledTimes(0);
    expect(serializeProjectArchiveSpy).toHaveBeenCalledTimes(0);

    // Editing POSCAR filename must NOT re-trigger writePoscar or any other serializer
    const poscarFilenameInputs = collectElements(
      mounted.container,
      (node, props) => node.tagName === 'INPUT' && props?.value === 'POSCAR',
    );
    expect(poscarFilenameInputs.length).toBe(1);
    await act(async () => {
      (poscarFilenameInputs[0]!.props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'POSCAR_custom' },
      });
    });
    expect(writePoscarSpy).toHaveBeenCalledTimes(1);
    expect(writeCifSpy).toHaveBeenCalledTimes(0);
    expect(writeXyzSpy).toHaveBeenCalledTimes(0);
    expect(serializeProjectArchiveSpy).toHaveBeenCalledTimes(0);

    // Changing a POSCAR serialization option (comment) re-invokes ONLY writePoscar
    const poscarCommentInputs = collectElements(
      mounted.container,
      (node, props) => node.tagName === 'INPUT' && props?.value === structure.comment,
    );
    expect(poscarCommentInputs.length).toBe(1);
    await act(async () => {
      (poscarCommentInputs[0]!.props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'CsPbBr3 updated comment' },
      });
    });
    expect(writePoscarSpy).toHaveBeenCalledTimes(2);
    expect(writeCifSpy).toHaveBeenCalledTimes(0);
    expect(writeXyzSpy).toHaveBeenCalledTimes(0);
    expect(serializeProjectArchiveSpy).toHaveBeenCalledTimes(0);

    // Downloading POSCAR exports active content with updated filename
    const downloadBtns = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node).includes('Download file'),
    );
    expect(downloadBtns.length).toBe(1);
    await act(async () => {
      (downloadBtns[0]!.props?.onClick as () => void)();
    });
    expect(downloadTextFileSpy).toHaveBeenCalledTimes(1);
    const [poscarContent, poscarFilename] = downloadTextFileSpy.mock.calls[0] as [string, string];
    expect(poscarFilename).toBe('POSCAR_custom');
    expect(poscarContent).not.toContain('\r\n');
    expect(Number(poscarContent.split('\n')[1]?.trim())).toBe(1);
    expect(poscarContent.split('\n')[0]).toBe('CsPbBr3 updated comment');
    expect(onExportSuccess).toHaveBeenCalledTimes(1);

    // Switch to CIF tab -> ONLY writeCif runs
    const cifTabBtns = collectElements(
      mounted.container,
      (node, props) => node.tagName === 'BUTTON' && props?.role === 'radio' && readAllText(node).includes('CIF'),
    );
    expect(cifTabBtns.length).toBe(1);
    await act(async () => {
      (cifTabBtns[0]!.props?.onClick as () => void)();
    });
    expect(writePoscarSpy).toHaveBeenCalledTimes(2);
    expect(writeCifSpy).toHaveBeenCalledTimes(1);
    expect(writeXyzSpy).toHaveBeenCalledTimes(0);
    expect(serializeProjectArchiveSpy).toHaveBeenCalledTimes(0);
    expect(readAllText(mounted.container)).toContain('data_cellstudio_structure');

    // Switch to XYZ tab -> ONLY writeXyz runs
    const xyzTabBtns = collectElements(
      mounted.container,
      (node, props) => node.tagName === 'BUTTON' && props?.role === 'radio' && readAllText(node).includes('XYZ'),
    );
    expect(xyzTabBtns.length).toBe(1);
    await act(async () => {
      (xyzTabBtns[0]!.props?.onClick as () => void)();
    });
    expect(writePoscarSpy).toHaveBeenCalledTimes(2);
    expect(writeCifSpy).toHaveBeenCalledTimes(1);
    expect(writeXyzSpy).toHaveBeenCalledTimes(1);
    expect(serializeProjectArchiveSpy).toHaveBeenCalledTimes(0);

    // Copy XYZ content triggers clipboard + onExportSuccess
    const copyBtns = collectElements(
      mounted.container,
      (node, props) =>
        node.tagName === 'BUTTON' &&
        typeof props?.['aria-label'] === 'string' &&
        props['aria-label'].toLowerCase().includes('copy'),
    );
    expect(copyBtns.length).toBe(1);
    await act(async () => {
      (copyBtns[0]!.props?.onClick as () => void)();
      await flushMicrotasks(4);
    });
    expect(copyTextToClipboardSpy).toHaveBeenCalledTimes(1);
    expect(onExportSuccess).toHaveBeenCalledTimes(2);

    // Switch to Project tab -> ONLY serializeProjectArchive runs
    const projectTabBtns = collectElements(
      mounted.container,
      (node, props) =>
        node.tagName === 'BUTTON' &&
        props?.role === 'radio' &&
        readAllText(node).includes('Project'),
    );
    expect(projectTabBtns.length).toBe(1);
    await act(async () => {
      (projectTabBtns[0]!.props?.onClick as () => void)();
    });
    expect(writePoscarSpy).toHaveBeenCalledTimes(2);
    expect(writeCifSpy).toHaveBeenCalledTimes(1);
    expect(writeXyzSpy).toHaveBeenCalledTimes(1);
    expect(serializeProjectArchiveSpy).toHaveBeenCalledTimes(1);
    expect(readAllText(mounted.container)).toContain('"schemaVersion": 1');

    await mounted.unmount();
  });

  it('preserves POTCAR speciesOrderChanged warning when POSCAR species order differs from original', async () => {
    const base = loadSampleStructure('cspbbr3');
    // Reverse atom order so speciesOrder changes from [Cs, Pb, Br] to [Br, Pb, Cs]
    const reordered: StructureState = {
      ...base,
      atoms: [...base.atoms].reverse(),
    };

    const mounted = await renderReactTree(
      createElement(ExportModal, {
        open: true,
        structure: reordered,
        baseStructure: base,
        viewerSettings: DEFAULT_VIEWER_SETTINGS,
        vectorField: null,
        symprec: 1e-3,
        sourceLabel: 'POSCAR',
        getCameraState: () => null,
        onExportSuccess: vi.fn(),
        onClose: vi.fn(),
      }),
    );

    const text = readAllText(mounted.container);
    expect(text).toContain('POTCAR');
    expect(text).toContain('Order changed');
    expect(writePoscarSpy).toHaveBeenCalledTimes(1);
    expect(writeCifSpy).toHaveBeenCalledTimes(0);
    expect(writeXyzSpy).toHaveBeenCalledTimes(0);
    expect(serializeProjectArchiveSpy).toHaveBeenCalledTimes(0);

    await mounted.unmount();
  });
});
