import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { usePopoverMotion } from '../motion';
import { getElementColor, type HitCandidate } from '../viewer';

export interface HitDisambiguationMenuProps {
  readonly open?: boolean;
  readonly candidates: readonly HitCandidate[];
  readonly anchorX: number;
  readonly anchorY: number;
  readonly onSelect: (candidate: HitCandidate) => void;
  readonly onClose: () => void;
  readonly resolveElementColor?: (symbol: string) => string;
}

const VIEWPORT_MARGIN = 12;
const ESTIMATED_WIDTH = 272;
const ESTIMATED_HEIGHT = 240;

function clampPosition(
  anchorX: number,
  anchorY: number,
  menuWidth: number,
  menuHeight: number,
): { left: number; top: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;

  const maxLeft = Math.max(VIEWPORT_MARGIN, vw - menuWidth - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, vh - menuHeight - VIEWPORT_MARGIN);

  return {
    left: Math.min(Math.max(anchorX + 8, VIEWPORT_MARGIN), maxLeft),
    top: Math.min(Math.max(anchorY + 8, VIEWPORT_MARGIN), maxTop),
  };
}

export function HitDisambiguationMenu({
  open = true,
  candidates,
  anchorX,
  anchorY,
  onSelect,
  onClose,
  resolveElementColor = getElementColor,
}: HitDisambiguationMenuProps) {
  const { t } = useI18n();
  const isVisible = open && candidates.length > 1;
  const { isRendered, popoverRef } = usePopoverMotion<HTMLDivElement>(isVisible);

  // Preserve last non-empty snapshot during 150ms exit fade-out so content never flashes blank
  const lastSnapshotRef = useRef<{
    candidates: readonly HitCandidate[];
    anchorX: number;
    anchorY: number;
  }>({ candidates, anchorX, anchorY });

  if (candidates.length > 1) {
    lastSnapshotRef.current = { candidates, anchorX, anchorY };
  }

  const displayCandidates =
    candidates.length > 1 ? candidates : lastSnapshotRef.current.candidates;
  const displayAnchorX =
    candidates.length > 1 ? anchorX : lastSnapshotRef.current.anchorX;
  const displayAnchorY =
    candidates.length > 1 ? anchorY : lastSnapshotRef.current.anchorY;

  const [pos, setPos] = useState(() =>
    clampPosition(displayAnchorX, displayAnchorY, ESTIMATED_WIDTH, ESTIMATED_HEIGHT),
  );

  // Clamp accurately using rendered menu dimensions to guarantee zero edge clipping
  useLayoutEffect(() => {
    if (!isRendered) return;
    const el = popoverRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos(clampPosition(displayAnchorX, displayAnchorY, rect.width, rect.height));
  }, [isRendered, popoverRef, displayAnchorX, displayAnchorY, displayCandidates.length]);

  useEffect(() => {
    if (!isVisible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const picked = displayCandidates[idx];
        if (picked) {
          e.preventDefault();
          e.stopPropagation();
          onSelect(picked);
        }
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (
        popoverRef.current &&
        target instanceof Node &&
        !popoverRef.current.contains(target)
      ) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isVisible, displayCandidates, onSelect, onClose, popoverRef]);

  if (!isRendered || displayCandidates.length <= 1) return null;

  return (
    <div
      ref={popoverRef}
      role="menu"
      aria-label={t('disambiguation.menuAria')}
      aria-hidden={!isVisible || undefined}
      data-testid="hit-disambiguation-menu"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className={`fixed z-40 w-72 origin-top-left overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] shadow-xl ${
        isVisible ? '' : 'pointer-events-none'
      }`.trim()}
    >
      <div className="flex items-center justify-between border-b border-[var(--color-border)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4]">
        <span className="font-semibold text-[var(--color-text)]">{t('disambiguation.title')}</span>
        <span className="tabular-nums text-[var(--color-text-muted)]">
          {t('disambiguation.hits', { count: displayCandidates.length })}
        </span>
      </div>
      <ul className="max-h-60 divide-y divide-[var(--color-border)] overflow-y-auto">
        {displayCandidates.map((cand, index) => (
          <li key={cand.instanceKey}>
            <button
              type="button"
              role="menuitem"
              data-testid={`disambiguation-item-${index + 1}`}
              onClick={() => onSelect(cand)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[length:var(--text-sm)] leading-[1.4] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:bg-[var(--color-surface-hover)] focus-visible:outline-none"
            >
              <div className="flex min-w-0 items-start gap-2">
                {index < 9 && (
                  <kbd
                    data-testid={`disambiguation-key-${index + 1}`}
                    className="mt-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-1 font-mono text-[length:var(--text-sm)] font-medium leading-none tabular-nums text-[var(--color-text-muted)]"
                  >
                    {index + 1}
                  </kbd>
                )}
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                      style={{ backgroundColor: resolveElementColor(cand.element) }}
                      aria-hidden="true"
                    />
                    <span className="font-semibold text-[var(--color-text)]">{cand.element}</span>
                    <span className="tabular-nums text-[var(--color-text-muted)]">
                      #{cand.atomIndex + 1}
                    </span>
                  </div>
                  <div className="truncate tabular-nums text-[var(--color-text-muted)]">
                    ({cand.frac[0].toFixed(2)}, {cand.frac[1].toFixed(2)}, {cand.frac[2].toFixed(2)})
                  </div>
                </div>
              </div>
              <span className="shrink-0 tabular-nums text-[var(--color-text-muted)]">
                {cand.cameraDistance.toFixed(1)} Å
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div
        data-testid="disambiguation-hint"
        className="border-t border-[var(--color-border)] bg-[var(--color-surface-subtle)]/70 px-3 py-1.5 text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]"
      >
        {t('disambiguation.quickPickHint')}
      </div>
    </div>
  );
}
