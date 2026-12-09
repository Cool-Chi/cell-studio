import { memo, useMemo, useState } from 'react';
import { Activity, FolderTree, Search, Upload, X } from 'lucide-react';
import { useI18n } from '../../i18n';
import type { ElectronicGroup } from '../../project';
import { Button, Switch } from '../ui';

export interface ElectronicEmptyStateProps {
  readonly electronicGroups: readonly ElectronicGroup[];
  readonly onSelectFilesClick: () => void;
  readonly onSelectGroup: (group: ElectronicGroup) => void;
}

export const ElectronicEmptyState = memo(function ElectronicEmptyState({
  electronicGroups,
  onSelectFilesClick,
  onSelectGroup,
}: ElectronicEmptyStateProps) {
  const { t } = useI18n();
  const [groupSearch, setGroupSearch] = useState('');
  const [showAuxiliaryGroups, setShowAuxiliaryGroups] = useState(false);

  const primaryElectronicGroups = useMemo(
    () => electronicGroups.filter((group) => group.tier === 'primary'),
    [electronicGroups],
  );
  const auxiliaryElectronicGroups = useMemo(
    () => electronicGroups.filter((group) => group.tier === 'auxiliary'),
    [electronicGroups],
  );

  const visibleElectronicGroups = useMemo(() => {
    const pool = showAuxiliaryGroups ? electronicGroups : primaryElectronicGroups;
    const trimmed = groupSearch.trim().toLowerCase();
    if (!trimmed) return pool;
    return pool.filter((group) => {
      return (
        group.displayName.toLowerCase().includes(trimmed) ||
        group.sourceSummary.toLowerCase().includes(trimmed) ||
        (group.variantSuffix !== null && group.variantSuffix.toLowerCase().includes(trimmed))
      );
    });
  }, [electronicGroups, primaryElectronicGroups, showAuxiliaryGroups, groupSearch]);

  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
      <div className="mx-auto my-auto flex w-full max-w-xl flex-col gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-[var(--color-accent)]">
            <Activity className="h-5 w-5 shrink-0" aria-hidden="true" />
            <h1 className="text-[length:var(--text-lg)] font-semibold leading-[1.3] text-[var(--color-text)]">
              {t('electronic.emptyTitle')}
            </h1>
          </div>
          <p className="text-[length:var(--text-body)] leading-[1.55] text-[var(--color-text-muted)]">
            {t('electronic.emptyDesc')}
          </p>
        </div>

        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface)] p-5">
          <Button variant="primary" size="md" onClick={onSelectFilesClick}>
            <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('electronic.selectFiles')}</span>
          </Button>
          <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
            {t('electronic.dropHint')}
          </p>
        </div>

        {electronicGroups.length > 0 && (
          <div
            data-testid="electronic-empty-groups-list"
            className="space-y-2.5 border-t border-[var(--color-border)] pt-4"
          >
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]">
                {t('electronic.projectGroupsTitle')}
              </p>
              <span className="shrink-0 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                {t('electronic.groupCountSummary', {
                  shown: visibleElectronicGroups.length,
                  total: showAuxiliaryGroups
                    ? electronicGroups.length
                    : primaryElectronicGroups.length,
                })}
              </span>
            </div>

            {/* Live keyword filter */}
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-text-muted)]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={groupSearch}
                onChange={(e) => setGroupSearch(e.target.value)}
                placeholder={t('electronic.groupSearchPlaceholder')}
                aria-label={t('electronic.groupSearchAria')}
                className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] pl-8 pr-7 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
              {groupSearch && (
                <button
                  type="button"
                  onClick={() => setGroupSearch('')}
                  aria-label={t('projectTree.clearSearchAria')}
                  className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Un-truncated scrollable list of all matching electronic groups */}
            <div className="max-h-[300px] overflow-y-auto divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
              {visibleElectronicGroups.length === 0 ? (
                <p className="px-2 py-4 text-center text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
                  {t('electronic.noGroupMatches')}
                </p>
              ) : (
                visibleElectronicGroups.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => onSelectGroup(group)}
                    aria-label={t('electronic.loadGroupAria', { name: group.displayName })}
                    className="flex min-h-11 w-full flex-col gap-0.5 px-2.5 py-2 text-left text-[length:var(--text-body)] leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                  >
                    <div className="flex w-full items-baseline justify-between gap-3">
                      <span className="inline-flex min-w-0 flex-1 items-center gap-2">
                        <FolderTree
                          className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                          aria-hidden="true"
                        />
                        <span
                          title={group.displayName}
                          className="truncate text-[length:var(--text-body)] font-medium"
                        >
                          {group.displayName}
                        </span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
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
                        className="w-full truncate pl-6 font-mono text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]"
                      >
                        {group.sourceSummary}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>

            {/* Auxiliary calculations (SCF / Bulk) toggle */}
            {auxiliaryElectronicGroups.length > 0 && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  {t('projectTree.showAuxiliaryCount', {
                    count: auxiliaryElectronicGroups.length,
                  })}
                </span>
                <Switch
                  checked={showAuxiliaryGroups}
                  onChange={setShowAuxiliaryGroups}
                  ariaLabel={t('projectTree.showAuxiliaryToggle')}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
