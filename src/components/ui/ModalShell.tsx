import { useId, type FormEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useModalMotion } from '../../motion';
import { Button } from './Button';

export type ModalShellSize = 'sm' | 'md' | 'lg' | 'wide' | 'xl';

export interface ModalShellProps {
  readonly open?: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly subtitle?: string;
  readonly subHeader?: ReactNode;
  readonly children: ReactNode;
  readonly footerLeading?: ReactNode;
  readonly secondaryActions?: ReactNode;
  readonly primaryAction?: ReactNode;
  readonly size?: ModalShellSize;
  readonly isTextInput?: boolean;
  readonly closeOnBackdrop?: boolean;
  readonly closeOnEscape?: boolean;
  readonly closeLabel?: string;
  readonly onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  readonly bodyClassName?: string;
}

const SIZE_CLASSES: Record<ModalShellSize, string> = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  wide: 'sm:max-w-[960px]',
  xl: 'sm:max-w-6xl',
};

export function ModalShell({
  open = true,
  onClose,
  title,
  subtitle,
  subHeader,
  children,
  footerLeading,
  secondaryActions,
  primaryAction,
  size = 'md',
  isTextInput = false,
  closeOnBackdrop = true,
  closeOnEscape = true,
  closeLabel = 'Close dialog',
  onSubmit,
  bodyClassName = '',
}: ModalShellProps) {
  const titleId = useId();
  const subtitleId = useId();

  const {
    isRendered,
    scrimRef,
    imeWrapperRef,
    setPanelElement,
    handleBackdropPointerDown,
    handleBackdropClick,
  } = useModalMotion({
    open,
    isTextInput,
    closeOnBackdrop,
    closeOnEscape,
    onClose,
  });

  if (!isRendered) return null;

  const hasFooter = Boolean(footerLeading || secondaryActions || primaryAction);

  const panelClassName = `${
    open ? 'pointer-events-auto' : 'pointer-events-none'
  } flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] shadow-2xl outline-none sm:max-h-[90dvh] sm:rounded-xl`;

  const content = (
    <>
      <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--color-border)] px-5 py-3.5">
        <div className="min-w-0 flex-1">
          <h2
            id={titleId}
            className="text-[length:var(--text-heading)] font-semibold leading-[1.35] tracking-[-0.015em] text-[var(--color-text)]"
          >
            {title}
          </h2>
          {subtitle && (
            <p
              id={subtitleId}
              className="mt-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
            >
              {subtitle}
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          onClick={onClose}
          aria-label={closeLabel}
          className="modal-shell-close-btn -mr-1 -mt-0.5"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {subHeader && (
        <div className="shrink-0 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-5 py-2">
          {subHeader}
        </div>
      )}

      <div
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 text-[length:var(--text-body)] leading-[1.5] ${
          hasFooter ? '' : 'pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-4'
        } ${bodyClassName}`.trim()}
      >
        {children}
      </div>

      {hasFooter && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] bg-[var(--color-surface)] px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3">
          <div className="min-w-0 flex-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            {footerLeading}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {secondaryActions}
            {primaryAction}
          </div>
        </div>
      )}
    </>
  );

  return (
    <div
      ref={scrimRef}
      aria-hidden={!open || undefined}
      className={`fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-[rgba(7,8,10,0.58)] p-0 sm:items-center sm:p-4 ${
        open ? '' : 'pointer-events-none'
      }`.trim()}
      onPointerDown={handleBackdropPointerDown}
      onClick={handleBackdropClick}
    >
      {/* Separate GPU wrapper for mobile IME first-frame anchoring so it never fights enter/exit scale */}
      <div
        ref={imeWrapperRef}
        className={`pointer-events-none flex w-full justify-center ${SIZE_CLASSES[size]}`}
      >
        {onSubmit ? (
          <form
            ref={setPanelElement}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={subtitle ? subtitleId : undefined}
            tabIndex={-1}
            onSubmit={onSubmit}
            className={panelClassName}
          >
            {content}
          </form>
        ) : (
          <div
            ref={setPanelElement}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={subtitle ? subtitleId : undefined}
            tabIndex={-1}
            className={panelClassName}
          >
            {content}
          </div>
        )}
      </div>
    </div>
  );
}
