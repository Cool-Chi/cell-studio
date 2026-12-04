import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { getElementColor, type HitCandidate } from '../viewer';

export interface HitDisambiguationMenuProps {
  readonly candidates: readonly HitCandidate[];
  readonly anchorX: number;
  readonly anchorY: number;
  readonly onSelect: (candidate: HitCandidate) => void;
  readonly onClose: () => void;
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
  candidates,
  anchorX,
  anchorY,
  onSelect,
  onClose,
}: HitDisambiguationMenuProps) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState(() =>
    clampPosition(anchorX, anchorY, ESTIMATED_WIDTH, ESTIMATED_HEIGHT),
  );

  // Clamp accurately using rendered menu dimensions to guarantee zero edge clipping
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos(clampPosition(anchorX, anchorY, rect.width, rect.height));
  }, [anchorX, anchorY, candidates.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (menuRef.current && target instanceof Node && !menuRef.current.contains(target)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [onClose]);

  if (candidates.length <= 1) return null;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={t('disambiguation.menuAria')}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className="fixed z-40 w-68 overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] shadow-xl"
    >
      <div className="flex items-center justify-between border-b border-[var(--color-border)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4]">
        <span className="font-semibold text-[var(--color-text)]">{t('disambiguation.title')}</span>
        <span className="tabular-nums text-[var(--color-text-muted)]">
          {t('disambiguation.hits', { count: candidates.length })}
        </span>
      </div>
      <ul className="max-h-60 divide-y divide-[var(--color-border)] overflow-y-auto">
        {candidates.map((cand) => (
          <li key={cand.instanceKey}>
            <button
              type="button"
              role="menuitem"
              onClick={() => onSelect(cand)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[length:var(--text-sm)] leading-[1.4] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:bg-[var(--color-surface-hover)] focus-visible:outline-none"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                    style={{ backgroundColor: getElementColor(cand.element) }}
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
              <span className="shrink-0 tabular-nums text-[var(--color-text-muted)]">
                {cand.cameraDistance.toFixed(1)} Å
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
