import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { useI18n } from '../i18n';
import { Button } from './ui';

export interface ErrorBoundaryProps {
  readonly scopeLabel: string;
  readonly resetKey?: string | number | null;
  readonly onReset?: () => void;
  readonly className?: string;
  readonly children: ReactNode;
}

interface ErrorBoundaryLabels {
  readonly title: string;
  readonly subtitle: string;
  readonly retry: string;
  readonly showDetails: string;
  readonly hideDetails: string;
  readonly unknownError: string;
}

interface ErrorBoundaryCoreProps {
  readonly resetKey?: string | number | null;
  readonly onReset?: () => void;
  readonly className?: string;
  readonly labels: ErrorBoundaryLabels;
  readonly children: ReactNode;
}

interface ErrorBoundaryCoreState {
  readonly hasError: boolean;
  readonly error: Error | null;
  readonly detailsOpen: boolean;
}

class ErrorBoundaryCore extends Component<ErrorBoundaryCoreProps, ErrorBoundaryCoreState> {
  override state: ErrorBoundaryCoreState = {
    hasError: false,
    error: null,
    detailsOpen: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryCoreState> {
    return {
      hasError: true,
      error,
    };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error is captured in state for user-triggered technical details inspection
  }

  override componentDidUpdate(prevProps: ErrorBoundaryCoreProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({
        hasError: false,
        error: null,
        detailsOpen: false,
      });
    }
  }

  private readonly handleRetry = () => {
    this.setState({
      hasError: false,
      error: null,
      detailsOpen: false,
    });
    this.props.onReset?.();
  };

  private readonly handleToggleDetails = () => {
    this.setState((prev) => ({ detailsOpen: !prev.detailsOpen }));
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { labels, className } = this.props;
    const { error, detailsOpen } = this.state;
    const technicalSummary = error
      ? [
          error.name && error.message
            ? `${error.name}: ${error.message}`
            : error.message || error.name,
          error.stack
            ? error.stack
                .split('\n')
                .slice(1, 5)
                .map((line) => line.trim())
                .join('\n')
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      : labels.unknownError;

    return (
      <div
        role="alert"
        data-testid="error-boundary-fallback"
        className={`flex h-full min-h-[160px] w-full flex-col items-center justify-center bg-[var(--color-surface)] p-5 text-center text-[var(--color-text)] ${className ?? ''}`.trim()}
      >
        <div className="flex w-full max-w-md flex-col items-center gap-3">
          <AlertTriangle
            className="h-5 w-5 shrink-0 text-[var(--color-warning)]"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h2 className="text-[length:var(--text-heading)] font-semibold leading-[1.35] text-[var(--color-text)]">
              {labels.title}
            </h2>
            <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
              {labels.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Button
              variant="secondary"
              size="sm"
              onClick={this.handleRetry}
              data-testid="error-boundary-retry"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{labels.retry}</span>
            </Button>

            <button
              type="button"
              onClick={this.handleToggleDetails}
              aria-expanded={detailsOpen}
              data-testid="error-boundary-details-toggle"
              className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)] transition-[color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <span>{detailsOpen ? labels.hideDetails : labels.showDetails}</span>
              {detailsOpen ? (
                <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
            </button>
          </div>

          {detailsOpen && (
            <pre
              data-testid="error-boundary-details"
              className="mt-1 max-h-36 w-full overflow-auto border-t border-[var(--color-border)] pt-2.5 text-left font-mono text-[length:var(--text-sm)] leading-[1.45] whitespace-pre-wrap break-words text-[var(--color-text-muted)]"
            >
              {technicalSummary}
            </pre>
          )}
        </div>
      </div>
    );
  }
}

export function ErrorBoundary({
  scopeLabel,
  resetKey,
  onReset,
  className,
  children,
}: ErrorBoundaryProps) {
  const { t } = useI18n();
  return (
    <ErrorBoundaryCore
      resetKey={resetKey}
      onReset={onReset}
      className={className}
      labels={{
        title: t('errorBoundary.title', { scope: scopeLabel }),
        subtitle: t('errorBoundary.subtitle'),
        retry: t('errorBoundary.retry'),
        showDetails: t('errorBoundary.showDetails'),
        hideDetails: t('errorBoundary.hideDetails'),
        unknownError: t('errorBoundary.unknownError'),
      }}
    >
      {children}
    </ErrorBoundaryCore>
  );
}
