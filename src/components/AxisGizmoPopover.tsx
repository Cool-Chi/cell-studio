import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import {
  Bookmark,
  Check,
  Clipboard,
  ClipboardPaste,
  Copy,
  FlipHorizontal2,
  Layers,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { CameraSnapshotState } from '../io';
import { copyTextToClipboard, readTextFromClipboard } from '../platform';
import {
  applyClipboardCameraView,
  applyEulerOrQuaternionToCameraState,
  cameraStateToQuaternion,
  parseCameraViewClipboard,
  quaternionToEulerDeg,
  serializeCameraViewClipboard,
  type AxisPreset,
  type CameraEulerDeg,
  type CameraStepAxis,
} from '../viewer';
import type { CameraViewBookmarkSlots } from '../hooks/workspaceTabs';
import { SegmentedControl } from './ui/SegmentedControl';

export interface AxisGizmoLiveSyncHandle {
  syncEulerFromLiveCamera: (euler: CameraEulerDeg) => void;
}

export interface AxisGizmoPopoverProps {
  readonly open: boolean;
  readonly isBottomSheetMode: boolean;
  readonly isCompactLandscape: boolean;
  readonly hasMobileBottomBar: boolean;
  readonly tabCount: number;
  readonly bookmarks: CameraViewBookmarkSlots;
  readonly liveSyncRef?: Ref<AxisGizmoLiveSyncHandle>;
  readonly getCameraState: () => CameraSnapshotState | null;
  readonly onApplyCameraState: (next: CameraSnapshotState) => void;
  readonly onStepRotate: (axis: CameraStepAxis, angleDeg: number) => CameraSnapshotState | null;
  readonly onAlignAxis: (preset: AxisPreset) => void;
  readonly onFlip180: () => CameraSnapshotState | null;
  readonly onSaveBookmark: (slotIndex: 0 | 1 | 2) => boolean;
  readonly onApplyBookmark: (slotIndex: 0 | 1 | 2) => boolean;
  readonly onClearBookmark: (slotIndex: 0 | 1 | 2) => void;
  readonly onApplyAllTabs: () => number;
  readonly onClose: () => void;
}

const STEP_ANGLES = [-90, -15, -5, 5, 15, 90] as const;
const NEGATIVE_AXES: readonly AxisPreset[] = ['-a', '-b', '-c'];
const BOOKMARK_INDICES: readonly (0 | 1 | 2)[] = [0, 1, 2];

function formatDeg(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return (Object.is(rounded, -0) ? 0 : rounded).toFixed(1);
}

export function AxisGizmoPopover({
  open,
  isBottomSheetMode,
  isCompactLandscape,
  hasMobileBottomBar,
  tabCount,
  bookmarks,
  liveSyncRef,
  getCameraState,
  onApplyCameraState,
  onStepRotate,
  onAlignAxis,
  onFlip180,
  onSaveBookmark,
  onApplyBookmark,
  onClearBookmark,
  onApplyAllTabs,
  onClose,
}: AxisGizmoPopoverProps) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputXRef = useRef<HTMLInputElement | null>(null);
  const inputYRef = useRef<HTMLInputElement | null>(null);
  const inputZRef = useRef<HTMLInputElement | null>(null);
  const focusedAxisRef = useRef<'x' | 'y' | 'z' | null>(null);
  const lastValidEulerRef = useRef<CameraEulerDeg>({ x: 0, y: 0, z: 0 });

  const [stepAxis, setStepAxis] = useState<CameraStepAxis>('yaw');
  const [eulerError, setEulerError] = useState<string | null>(null);
  const [clipboardNotice, setClipboardNotice] = useState<{
    readonly tone: 'ok' | 'err';
    readonly text: string;
  } | null>(null);
  const [manualPasteOpen, setManualPasteOpen] = useState(false);
  const [manualPasteText, setManualPasteText] = useState('');
  const [copiedFlag, setCopiedFlag] = useState(false);

  const writeEulerInputsIfUnfocused = useCallback((euler: CameraEulerDeg) => {
    lastValidEulerRef.current = euler;
    if (focusedAxisRef.current !== 'x' && inputXRef.current) {
      inputXRef.current.value = formatDeg(euler.x);
    }
    if (focusedAxisRef.current !== 'y' && inputYRef.current) {
      inputYRef.current.value = formatDeg(euler.y);
    }
    if (focusedAxisRef.current !== 'z' && inputZRef.current) {
      inputZRef.current.value = formatDeg(euler.z);
    }
  }, []);

  useImperativeHandle(
    liveSyncRef,
    () => ({
      syncEulerFromLiveCamera(euler: CameraEulerDeg) {
        if (!open) return;
        writeEulerInputsIfUnfocused(euler);
      },
    }),
    [open, writeEulerInputsIfUnfocused],
  );

  const syncFromLiveCamera = useCallback(() => {
    const state = getCameraState();
    if (!state) return;
    const euler = quaternionToEulerDeg(cameraStateToQuaternion(state));
    writeEulerInputsIfUnfocused(euler);
  }, [getCameraState, writeEulerInputsIfUnfocused]);

  useEffect(() => {
    if (!open) {
      setManualPasteOpen(false);
      setManualPasteText('');
      setEulerError(null);
      setClipboardNotice(null);
      return;
    }
    syncFromLiveCamera();
  }, [open, syncFromLiveCamera]);

  // Close on outside pointerdown
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest('[data-testid="axis-gizmo-button"]')
      ) {
        return;
      }
      onClose();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [open, onClose]);

  const commitEulerInputs = useCallback(() => {
    const rawX = inputXRef.current?.value.trim() ?? '';
    const rawY = inputYRef.current?.value.trim() ?? '';
    const rawZ = inputZRef.current?.value.trim() ?? '';
    const x = Number(rawX);
    const y = Number(rawY);
    const z = Number(rawZ);

    if (
      rawX === '' ||
      rawY === '' ||
      rawZ === '' ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(z)
    ) {
      setEulerError(t('gizmo.invalidEuler'));
      const fallback = lastValidEulerRef.current;
      if (inputXRef.current) inputXRef.current.value = formatDeg(fallback.x);
      if (inputYRef.current) inputYRef.current.value = formatDeg(fallback.y);
      if (inputZRef.current) inputZRef.current.value = formatDeg(fallback.z);
      return;
    }

    const current = getCameraState();
    if (!current) return;
    setEulerError(null);
    const next = applyEulerOrQuaternionToCameraState(current, { x, y, z });
    onApplyCameraState(next);
    const normalized = quaternionToEulerDeg(cameraStateToQuaternion(next));
    lastValidEulerRef.current = normalized;
    if (inputXRef.current) inputXRef.current.value = formatDeg(normalized.x);
    if (inputYRef.current) inputYRef.current.value = formatDeg(normalized.y);
    if (inputZRef.current) inputZRef.current.value = formatDeg(normalized.z);
  }, [getCameraState, onApplyCameraState, t]);

  const handleStepClick = useCallback(
    (deg: number) => {
      const next = onStepRotate(stepAxis, deg);
      if (next) {
        writeEulerInputsIfUnfocused(quaternionToEulerDeg(cameraStateToQuaternion(next)));
      }
      setEulerError(null);
    },
    [onStepRotate, stepAxis, writeEulerInputsIfUnfocused],
  );

  const handleAxisAlignClick = useCallback(
    (preset: AxisPreset) => {
      onAlignAxis(preset);
      setEulerError(null);
      syncFromLiveCamera();
    },
    [onAlignAxis, syncFromLiveCamera],
  );

  const handleFlipClick = useCallback(() => {
    const next = onFlip180();
    if (next) {
      writeEulerInputsIfUnfocused(quaternionToEulerDeg(cameraStateToQuaternion(next)));
    }
    setEulerError(null);
  }, [onFlip180, writeEulerInputsIfUnfocused]);

  const handleCopyView = useCallback(async () => {
    const current = getCameraState();
    if (!current) return;
    const serialized = serializeCameraViewClipboard(current);
    const ok = await copyTextToClipboard(serialized);
    if (ok) {
      setCopiedFlag(true);
      setClipboardNotice({ tone: 'ok', text: t('gizmo.copiedNotice') });
      window.setTimeout(() => setCopiedFlag(false), 1600);
    } else {
      setClipboardNotice({ tone: 'err', text: t('gizmo.copyFailedNotice') });
    }
  }, [getCameraState, t]);

  const applyRawPasteText = useCallback(
    (raw: string): boolean => {
      const parsed = parseCameraViewClipboard(raw);
      if (!parsed) {
        setClipboardNotice({ tone: 'err', text: t('gizmo.pasteInvalidNotice') });
        return false;
      }
      const current = getCameraState();
      if (!current) return false;
      const next = applyClipboardCameraView(current, parsed);
      onApplyCameraState(next);
      writeEulerInputsIfUnfocused(quaternionToEulerDeg(cameraStateToQuaternion(next)));
      setClipboardNotice({ tone: 'ok', text: t('gizmo.pastedNotice') });
      setManualPasteOpen(false);
      setManualPasteText('');
      return true;
    },
    [getCameraState, onApplyCameraState, t, writeEulerInputsIfUnfocused],
  );

  const handlePasteView = useCallback(async () => {
    const raw = await readTextFromClipboard();
    if (raw === null) {
      setManualPasteOpen(true);
      setClipboardNotice({ tone: 'err', text: t('gizmo.pasteFallbackHint') });
      return;
    }
    applyRawPasteText(raw);
  }, [applyRawPasteText, t]);

  const handleBookmarkApply = useCallback(
    (idx: 0 | 1 | 2) => {
      if (onApplyBookmark(idx)) {
        syncFromLiveCamera();
        setClipboardNotice({
          tone: 'ok',
          text: t('gizmo.bookmarkApplied', { slot: idx + 1 }),
        });
      }
    },
    [onApplyBookmark, syncFromLiveCamera, t],
  );

  const handleBookmarkSave = useCallback(
    (idx: 0 | 1 | 2) => {
      if (onSaveBookmark(idx)) {
        setClipboardNotice({
          tone: 'ok',
          text: t('gizmo.bookmarkSaved', { slot: idx + 1 }),
        });
      }
    },
    [onSaveBookmark, t],
  );

  if (!open) return null;

  const positionClass = isCompactLandscape
    ? hasMobileBottomBar
      ? 'bottom-38 left-3'
      : 'bottom-26 left-3'
    : isBottomSheetMode
      ? 'bottom-26 left-3 [transform:translate3d(0,calc(-1*var(--mobile-sheet-inset,0px)-var(--mobile-gizmo-toolbar-gap,48px)),0)]'
      : 'bottom-28 left-4';

  const stepAxisOptions = [
    { value: 'yaw' as const, label: t('gizmo.axisYaw') },
    { value: 'pitch' as const, label: t('gizmo.axisPitch') },
    { value: 'roll' as const, label: t('gizmo.axisRoll') },
  ];

  return (
    <div
      ref={panelRef}
      id="axis-gizmo-popover"
      role="dialog"
      aria-label={t('gizmo.popoverAria')}
      data-testid="axis-gizmo-popover"
      data-no-drawer-swipe="true"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className={`absolute z-30 w-[min(312px,calc(100vw-1.5rem))] max-h-[min(76dvh,560px)] overflow-y-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-[var(--color-text)] shadow-lg ${positionClass}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2">
        <span className="text-[length:var(--text-sm)] font-semibold tracking-tight text-[var(--color-text)]">
          {t('gizmo.popoverTitle')}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('gizmo.closeAria')}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Euler X / Y / Z (deg) */}
      <div className="border-t border-[var(--color-border)] py-2.5">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]">
            {t('gizmo.eulerLabel')}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {([
            { axis: 'x' as const, label: 'X', ref: inputXRef },
            { axis: 'y' as const, label: 'Y', ref: inputYRef },
            { axis: 'z' as const, label: 'Z', ref: inputZRef },
          ] as const).map(({ axis, label, ref }) => (
            <label
              key={axis}
              className="flex items-center gap-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 py-1 focus-within:border-[var(--color-accent)]"
            >
              <span className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text-muted)]">
                {label}
              </span>
              <input
                ref={ref}
                type="text"
                inputMode="decimal"
                defaultValue="0.0"
                data-testid={`gizmo-euler-${axis}`}
                aria-label={t('gizmo.eulerAxisAria', { axis: label })}
                onFocus={() => {
                  focusedAxisRef.current = axis;
                }}
                onBlur={() => {
                  if (focusedAxisRef.current === axis) {
                    focusedAxisRef.current = null;
                  }
                  commitEulerInputs();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitEulerInputs();
                  }
                }}
                className="w-full min-w-0 bg-transparent text-right font-mono text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] focus:outline-none"
              />
            </label>
          ))}
        </div>
        {eulerError && (
          <p className="mt-1 text-[length:var(--text-sm)] text-[var(--color-danger)]" role="status">
            {eulerError}
          </p>
        )}
      </div>

      {/* Step nudge (Yaw / Pitch / Roll) */}
      <div className="border-t border-[var(--color-border)] py-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]">
            {t('gizmo.stepLabel')}
          </span>
          <SegmentedControl
            size="sm"
            value={stepAxis}
            options={stepAxisOptions}
            onChange={setStepAxis}
            ariaLabel={t('gizmo.stepAxisAria')}
          />
        </div>
        <div className="grid grid-cols-6 gap-1">
          {STEP_ANGLES.map((deg) => (
            <button
              key={deg}
              type="button"
              data-testid={`gizmo-step-${deg}`}
              onClick={() => handleStepClick(deg)}
              className="inline-flex min-h-8 items-center justify-center rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-1 font-mono text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)] whitespace-nowrap"
            >
              {deg > 0 ? `+${deg}` : `${deg}`}
            </button>
          ))}
        </div>
      </div>

      {/* Negative axes & 180 flip */}
      <div className="border-t border-[var(--color-border)] py-2.5">
        <div className="grid grid-cols-4 gap-1.5">
          {NEGATIVE_AXES.map((preset) => (
            <button
              key={preset}
              type="button"
              data-testid={`gizmo-axis-${preset}`}
              onClick={() => handleAxisAlignClick(preset)}
              className="inline-flex min-h-9 items-center justify-center rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)] whitespace-nowrap"
            >
              {preset}
            </button>
          ))}
          <button
            type="button"
            data-testid="gizmo-flip-180"
            onClick={handleFlipClick}
            title={t('gizmo.flip180Title')}
            className="inline-flex min-h-9 items-center justify-center gap-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)] whitespace-nowrap"
          >
            <FlipHorizontal2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">180°</span>
          </button>
        </div>
      </div>

      {/* Copy / Paste full camera view (angle + zoom) */}
      <div className="border-t border-[var(--color-border)] py-2.5">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="gizmo-copy-view"
            onClick={() => void handleCopyView()}
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-sm)] font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)] whitespace-nowrap"
          >
            {copiedFlag ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{t('gizmo.copyView')}</span>
          </button>
          <button
            type="button"
            data-testid="gizmo-paste-view"
            onClick={() => void handlePasteView()}
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-sm)] font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)] whitespace-nowrap"
          >
            <ClipboardPaste className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('gizmo.pasteView')}</span>
          </button>
        </div>

        {manualPasteOpen && (
          <div data-testid="gizmo-manual-paste" className="mt-2 flex flex-col gap-1.5">
            <textarea
              rows={2}
              value={manualPasteText}
              onChange={(e) => setManualPasteText(e.target.value)}
              placeholder={t('gizmo.manualPastePlaceholder')}
              aria-label={t('gizmo.manualPasteAria')}
              className="w-full resize-none rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 py-1.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setManualPasteOpen(false);
                  setManualPasteText('');
                }}
                className="inline-flex min-h-8 items-center rounded-md px-2 text-[length:var(--text-sm)] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)]"
              >
                {t('gizmo.cancelManualPaste')}
              </button>
              <button
                type="button"
                data-testid="gizmo-manual-paste-apply"
                onClick={() => applyRawPasteText(manualPasteText)}
                className="inline-flex min-h-8 items-center gap-1 rounded-md bg-[var(--color-accent)] px-2.5 text-[length:var(--text-sm)] font-medium text-[var(--color-on-accent)] transition-opacity hover:opacity-90"
              >
                <Clipboard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('gizmo.applyManualPaste')}</span>
              </button>
            </div>
          </div>
        )}

        {clipboardNotice && (
          <p
            role="status"
            data-testid="gizmo-clipboard-notice"
            className={`mt-1.5 text-[length:var(--text-sm)] ${
              clipboardNotice.tone === 'err'
                ? 'text-[var(--color-danger)]'
                : 'text-[var(--color-text-muted)]'
            }`}
          >
            {clipboardNotice.text}
          </p>
        )}
      </div>

      {/* 3 workspace-shared memory bookmarks */}
      <div className="border-t border-[var(--color-border)] py-2.5">
        <div className="mb-1.5 flex items-center gap-1.5 text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]">
          <Bookmark className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('gizmo.bookmarksLabel')}</span>
        </div>
        <div className="flex flex-col gap-1">
          {BOOKMARK_INDICES.map((idx) => {
            const saved = bookmarks[idx] !== null;
            return (
              <div key={idx} className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid={`gizmo-bookmark-apply-${idx}`}
                  disabled={!saved}
                  onClick={() => handleBookmarkApply(idx)}
                  className="inline-flex min-h-8 flex-1 items-center justify-between rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="tabular-nums font-medium">
                    {t('gizmo.bookmarkSlot', { slot: idx + 1 })}
                  </span>
                  <span className="text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                    {saved ? t('gizmo.bookmarkApply') : t('gizmo.bookmarkEmpty')}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid={`gizmo-bookmark-save-${idx}`}
                  onClick={() => handleBookmarkSave(idx)}
                  title={saved ? t('gizmo.bookmarkOverwriteAria', { slot: idx + 1 }) : t('gizmo.bookmarkSaveAria', { slot: idx + 1 })}
                  aria-label={saved ? t('gizmo.bookmarkOverwriteAria', { slot: idx + 1 }) : t('gizmo.bookmarkSaveAria', { slot: idx + 1 })}
                  className="inline-flex min-h-8 items-center justify-center rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] whitespace-nowrap"
                >
                  {saved ? <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> : t('gizmo.bookmarkSave')}
                </button>
                {saved && (
                  <button
                    type="button"
                    data-testid={`gizmo-bookmark-clear-${idx}`}
                    onClick={() => onClearBookmark(idx)}
                    title={t('gizmo.bookmarkClearAria', { slot: idx + 1 })}
                    aria-label={t('gizmo.bookmarkClearAria', { slot: idx + 1 })}
                    className="inline-flex min-h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-danger)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Apply to all 3D tabs */}
      <div className="border-t border-[var(--color-border)] pt-2.5">
        <button
          type="button"
          data-testid="gizmo-apply-all-tabs"
          disabled={tabCount <= 1}
          onClick={() => {
            onApplyAllTabs();
          }}
          className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md bg-[var(--color-accent)] px-3 text-[length:var(--text-sm)] font-medium text-[var(--color-on-accent)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)]"
        >
          <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('gizmo.applyAllTabs')}</span>
        </button>
        {tabCount <= 1 && (
          <p className="mt-1 text-center text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
            {t('gizmo.singleTabHint')}
          </p>
        )}
      </div>
    </div>
  );
}
