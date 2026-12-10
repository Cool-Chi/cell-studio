import { memo, useMemo } from 'react';
import { Search, X } from 'lucide-react';
import { useI18n } from '../../i18n';
import type { ElectronicGroup } from '../../project';
import { Switch } from '../ui';

export interface ProjectElectronicGroupListProps {
  readonly electronicGroups: readonly ElectronicGroup[];
  readonly activeElectronicGroupId: string | null;
  readonly electronicSearch: string;
  readonly showAuxiliaryGroups: boolean;
  readonly isOverlayMode: boolean;
  readonly onChangeElectronicSearch: (value: string) => void;
  readonly onChangeShowAuxiliaryGroups: (value: boolean) => void;
  readonly onSelectElectronicGroup?: (group: ElectronicGroup) => void;
  readonly onCloseOverlay: () => void;
}

export const ProjectElectronicGroupList = memo(function ProjectElectronicGroupList({
  electronicGroups,
  activeElectronicGroupId,
  electronicSearch,
  showAuxiliaryGroups,
  isOverlayMode,
  onChangeElectronicSearch,
  onChangeShowAuxiliaryGroups,
  onSelectElectronicGroup,
  onCloseOverlay,
}: ProjectElectronicGroupListProps) {
  const { t } = useI18n();

  const primaryElectronicGroups = useMemo(
    () => electronicGroups.filter((g) => g.tier === 'primary'),
    [electronicGroups],
  );
  const auxiliaryElectronicGroups = useMemo(
    () => electronicGroups.filter((g) => g.tier === 'auxiliary'),
    [electronicGroups],
  );

  const visibleElectronicGroups = useMemo(() => {
    const pool = showAuxiliaryGroups ? electronicGroups : primaryElectronicGroups;
    const trimmed = electronicSearch.trim().toLowerCase();
    if (!trimmed) return pool;
    return pool.filter((group) => {
      return (
        group.displayName.toLowerCase().includes(trimmed) ||
        group.sourceSummary.toLowerCase().includes(trimmed) ||
        (group.variantSuffix !== null && group.variantSuffix.toLowerCase().includes(trimmed))
      );
    });
  }, [electronicGroups, primaryElectronicGroups, showAuxiliaryGroups, electronicSearch]);

  return (
    <div
      data-testid="project-electronic-groups-view"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* Electronic Group Live Search */}
      <div className="shrink-0 border-b border-[var(--color-border)] px-3 py-2">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-text-muted)]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={electronicSearch}
            onChange={(e) => onChangeElectronicSearch(e.target.value)}
            placeholder={t('projectTree.electronicSearchPlaceholder')}
            aria-label={t('projectTree.electronicSearchAria')}
            className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] pl-8 pr-7 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          />
          {electronicSearch && (
            <button
              type="button"
              onClick={() => onChangeElectronicSearch('')}
              aria-label={t('projectTree.clearSearchAria')}
              className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Complete Un-truncated Scrollable Electronic Groups List */}
      <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto divide-y divide-[var(--color-border)]">
        {visibleElectronicGroups.length === 0 ? (
          <p className="px-3 py-6 text-center text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {electronicGroups.length === 0
              ? t('projectTree.noElectronicGroups')
              : t('projectTree.noElectronicMatches')}
          </p>
        ) : (
          visibleElectronicGroups.map((group) => {
            const isActiveGroup = group.id === activeElectronicGroupId;
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => {
                  onSelectElectronicGroup?.(group);
                  if (isOverlayMode) {
                    onCloseOverlay();
                  }
                }}
                aria-current={isActiveGroup ? 'true' : undefined}
                className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                  isActiveGroup
                    ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                    : 'text-[var(--color-text)] hover:bg-[var(--color-surface-hover)]'
                }`}
              >
                <div className="flex w-full items-baseline justify-between gap-2">
                  <span
                    title={group.displayName}
                    className={`min-w-0 flex-1 truncate text-[length:var(--text-sm)] leading-[1.4] ${
                      isActiveGroup ? 'font-semibold' : 'font-medium'
                    }`}
                  >
                    {group.displayName}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    {group.tier === 'auxiliary' && (
                      <span className="font-sans text-[var(--color-text-muted)]">
                        {t('projectTree.auxiliaryBadge')}
                      </span>
                    )}
                    {group.hasManualOverride && (
                      <span className="font-sans text-[var(--color-accent)]">
                        {t('projectTree.manualOverrideMarker')}
                      </span>
                    )}
                    {group.capabilities.hasBand && (
                      <span title={t('projectTree.capBandTitle')}>B</span>
                    )}
                    {group.capabilities.hasDos && (
                      <span title={t('projectTree.capDosTitle')}>D</span>
                    )}
                    {group.capabilities.hasProcar && (
                      <span title={t('projectTree.capProcarTitle')}>P</span>
                    )}
                  </span>
                </div>
                {group.sourceSummary && (
                  <span
                    title={group.sourceSummary}
                    className="w-full truncate font-mono text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]"
                  >
                    {group.sourceSummary}
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* Bottom Auxiliary Calculations Toggle (SCF / Bulk) */}
      {auxiliaryElectronicGroups.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            {t('projectTree.showAuxiliaryCount', {
              count: auxiliaryElectronicGroups.length,
            })}
          </span>
          <Switch
            checked={showAuxiliaryGroups}
            onChange={onChangeShowAuxiliaryGroups}
            ariaLabel={t('projectTree.showAuxiliaryToggle')}
          />
        </div>
      )}
    </div>
  );
});
