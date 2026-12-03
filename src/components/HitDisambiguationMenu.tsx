import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getElementColor, type HitCandidate } from '../viewer';

export interface HitDisambiguationMenuProps {
  readonly candidates: readonly HitCandidate[];
  readonly anchorX: number;
  readonly anchorY: number;
  readonly onSelect: (candidate: HitCandidate) => void;
  readonly onClose: () => void;
}

const VIEWPORT_MARGIN = 12;
const ESTIMATED_WIDTH = 256;
const ESTIMATED_HEIGHT = 220;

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
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (candidates.length <= 1) return null;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Overlapping atom candidates"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className="fixed z-40 w-64 overflow-hidden rounded-lg border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5 text-[11px] font-semibold text-slate-600 dark:border-slate-800 dark:text-slate-300">
        <span>Select Overlapping Atom</span>
        <span className="font-mono text-[10px] font-normal text-slate-400">
          {candidates.length} hits
        </span>
      </div>
      <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
        {candidates.map((cand) => (
          <li key={cand.instanceKey}>
            <button
              type="button"
              role="menuitem"
              onClick={() => onSelect(cand)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-sky-50 focus-visible:bg-sky-50 focus-visible:outline-none dark:hover:bg-slate-800 dark:focus-visible:bg-slate-800"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                    style={{ backgroundColor: getElementColor(cand.element) }}
                    aria-hidden="true"
                  />
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {cand.element}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    #{cand.atomIndex + 1}
                  </span>
                </div>
                <div className="truncate font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                  ({cand.frac[0].toFixed(2)}, {cand.frac[1].toFixed(2)}, {cand.frac[2].toFixed(2)})
                </div>
              </div>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {cand.cameraDistance.toFixed(1)} Å
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
