import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ResolvedFermiResult } from '../../../analysis/electronic';
import type {
  ElectronicFermiMode,
  ElectronicLoadedFileItem,
} from '../../../hooks';
import { useI18n } from '../../../i18n';
import {
  buildElectronicGroups,
  collectCalculationNodes,
  findProjectNodeById,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type ProjectIndex,
  type ProjectTreeNode,
} from '../../../project';
import {
  Button,
  CollapsibleSection,
  SegmentedControl,
  type SegmentedControlOption,
} from '../../ui';

const OVERRIDE_AUTO_VALUE = '__auto__';
const OVERRIDE_NONE_VALUE = '__none__';

function getParentPrefix(relativePath: string): string {
  const slash = relativePath.lastIndexOf('/');
  return slash >= 0 ? relativePath.slice(0, slash) : '';
}

function isNodeInsideContainer(
  node: ProjectTreeNode,
  activeGroup: ElectronicGroup,
  projectIndex: ProjectIndex,
): boolean {
  if (activeGroup.containerNodeId) {
    const containerNode = findProjectNodeById(
      projectIndex.rootNodes,
      activeGroup.containerNodeId,
    );
    if (containerNode) {
      if (node.id === containerNode.id) return true;
      if (!containerNode.relativePath) return true;
      return node.relativePath.startsWith(`${containerNode.relativePath}/`);
    }
  }
  const anchorId =
    activeGroup.bandNodeId ??
    activeGroup.dosNodeId ??
    activeGroup.scfNodeId ??
    activeGroup.relaxNodeId;
  const anchorNode = anchorId
    ? findProjectNodeById(projectIndex.rootNodes, anchorId)
    : null;
  if (!anchorNode) return false;
  const anchorParent = getParentPrefix(anchorNode.relativePath);
  if (!anchorParent) return getParentPrefix(node.relativePath) === '';
  return (
    node.relativePath === anchorParent ||
    node.relativePath.startsWith(`${anchorParent}/`)
  );
}

function formatNodeOptionLabel(node: ProjectTreeNode): string {
  return node.relativePath || node.name || '.';
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface ElectronicSourceFermiSectionProps {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly groupName: string | null;
  readonly groupId: string | null;
  readonly activeGroupProp: ElectronicGroup | null;
  readonly projectIndex: ProjectIndex | null;
  readonly electronicGroups: readonly ElectronicGroup[];
  readonly groupOverrides: Readonly<Record<string, ElectronicGroupOverride>>;
  readonly loadedFiles: readonly ElectronicLoadedFileItem[];
  readonly uncachedFiles: readonly ElectronicLoadedFileItem[];
  readonly resolvedFermi: ResolvedFermiResult;
  readonly fermiMode: ElectronicFermiMode;
  readonly manualEFermi: number | null;
  readonly onSetFermiMode: (mode: ElectronicFermiMode) => void;
  readonly onSetManualEFermi: (value: number | null) => void;
  readonly onSetGroupOverride?: (
    groupId: string,
    override: ElectronicGroupOverride,
  ) => void;
  readonly onResetGroupOverride?: (groupId: string) => void;
  readonly onTriggerAddFiles: () => void;
  readonly onClearWorkspace: () => void;
}

export const ElectronicSourceFermiSection = memo(function ElectronicSourceFermiSection({
  expanded,
  onToggle,
  groupName,
  groupId,
  activeGroupProp,
  projectIndex,
  electronicGroups,
  groupOverrides,
  loadedFiles,
  uncachedFiles,
  resolvedFermi,
  fermiMode,
  manualEFermi,
  onSetFermiMode,
  onSetManualEFermi,
  onSetGroupOverride,
  onResetGroupOverride,
  onTriggerAddFiles,
  onClearWorkspace,
}: ElectronicSourceFermiSectionProps) {
  const { t } = useI18n();
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [manualFermiInput, setManualFermiInput] = useState('');

  useEffect(() => {
    if (manualEFermi !== null) {
      setManualFermiInput(String(manualEFermi));
    }
  }, [manualEFermi]);

  const fermiOptions = useMemo<readonly SegmentedControlOption<ElectronicFermiMode>[]>(
    () => [
      { value: 'auto', label: t('electronic.fermiModeAuto') },
      { value: 'vbm', label: t('electronic.fermiModeVbm') },
      { value: 'manual', label: t('electronic.fermiModeManual') },
    ],
    [t],
  );

  const activeGroup = useMemo<ElectronicGroup | null>(() => {
    if (activeGroupProp) {
      const matched = electronicGroups.find((g) => g.id === activeGroupProp.id);
      return matched ?? activeGroupProp;
    }
    if (groupId) {
      return electronicGroups.find((g) => g.id === groupId) ?? null;
    }
    return null;
  }, [electronicGroups, activeGroupProp, groupId]);

  const baseAutoGroup = useMemo<ElectronicGroup | null>(() => {
    if (!projectIndex || !activeGroup) return null;
    const autoList = buildElectronicGroups(projectIndex);
    return autoList.find((g) => g.id === activeGroup.id) ?? null;
  }, [projectIndex, activeGroup]);

  const activeOverride = activeGroup ? groupOverrides[activeGroup.id] : undefined;
  const hasActiveOverride =
    activeOverride !== undefined &&
    (activeOverride.bandNodeId !== undefined ||
      activeOverride.dosNodeId !== undefined ||
      activeOverride.fermiNodeId !== undefined);

  const overrideCandidates = useMemo(() => {
    if (!projectIndex || !activeGroup) {
      return {
        bandSame: [] as ProjectTreeNode[],
        bandOther: [] as ProjectTreeNode[],
        dosSame: [] as ProjectTreeNode[],
        dosOther: [] as ProjectTreeNode[],
        fermiSame: [] as ProjectTreeNode[],
        fermiOther: [] as ProjectTreeNode[],
      };
    }

    const allCalcs = collectCalculationNodes(projectIndex.rootNodes).filter(
      (node) => node.calculation !== null,
    );
    const bandSame: ProjectTreeNode[] = [];
    const bandOther: ProjectTreeNode[] = [];
    const dosSame: ProjectTreeNode[] = [];
    const dosOther: ProjectTreeNode[] = [];
    const fermiSame: ProjectTreeNode[] = [];
    const fermiOther: ProjectTreeNode[] = [];

    for (const node of allCalcs) {
      const calc = node.calculation;
      if (!calc) continue;
      const inContainer = isNodeInsideContainer(node, activeGroup, projectIndex);

      if (calc.roleFlags.hasBand || node.id === activeOverride?.bandNodeId) {
        (inContainer ? bandSame : bandOther).push(node);
      }
      if (calc.roleFlags.hasDos || node.id === activeOverride?.dosNodeId) {
        (inContainer ? dosSame : dosOther).push(node);
      }
      const hasFermiSource =
        calc.roleFlags.hasDos ||
        calc.roleFlags.hasEnergy ||
        calc.files.some((f) => {
          const upper = f.name.toUpperCase();
          return upper === 'OUTCAR' || upper === 'DOSCAR';
        });
      if (hasFermiSource || node.id === activeOverride?.fermiNodeId) {
        (inContainer ? fermiSame : fermiOther).push(node);
      }
    }

    return { bandSame, bandOther, dosSame, dosOther, fermiSame, fermiOther };
  }, [projectIndex, activeGroup, activeOverride]);

  const resolveAutoNodeLabel = useCallback(
    (nodeId: string | null | undefined): string => {
      if (!nodeId || !projectIndex) return t('electronic.overrideAutoNone');
      const node = findProjectNodeById(projectIndex.rootNodes, nodeId);
      if (!node) return t('electronic.overrideAutoNone');
      return t('electronic.overrideAutoOption', { label: formatNodeOptionLabel(node) });
    },
    [projectIndex, t],
  );

  const handleOverrideFieldChange = useCallback(
    (field: 'bandNodeId' | 'dosNodeId' | 'fermiNodeId', rawValue: string) => {
      if (!activeGroup || !onSetGroupOverride) return;
      const current = groupOverrides[activeGroup.id] ?? {};
      const next: {
        bandNodeId?: string | null;
        dosNodeId?: string | null;
        fermiNodeId?: string | null;
      } = { ...current };

      if (rawValue === OVERRIDE_AUTO_VALUE) {
        delete next[field];
      } else if (rawValue === OVERRIDE_NONE_VALUE) {
        next[field] = null;
      } else {
        next[field] = rawValue;
      }

      if (
        next.bandNodeId === undefined &&
        next.dosNodeId === undefined &&
        next.fermiNodeId === undefined
      ) {
        onResetGroupOverride?.(activeGroup.id);
        return;
      }
      onSetGroupOverride(activeGroup.id, next);
    },
    [activeGroup, groupOverrides, onSetGroupOverride, onResetGroupOverride],
  );

  const handleManualFermiCommit = () => {
    const parsed = Number.parseFloat(manualFermiInput.trim());
    if (Number.isFinite(parsed)) {
      onSetManualEFermi(parsed);
      onSetFermiMode('manual');
    }
  };

  const bandSelectValue =
    activeOverride?.bandNodeId === undefined
      ? OVERRIDE_AUTO_VALUE
      : activeOverride.bandNodeId === null
        ? OVERRIDE_NONE_VALUE
        : activeOverride.bandNodeId;
  const dosSelectValue =
    activeOverride?.dosNodeId === undefined
      ? OVERRIDE_AUTO_VALUE
      : activeOverride.dosNodeId === null
        ? OVERRIDE_NONE_VALUE
        : activeOverride.dosNodeId;
  const fermiSelectValue =
    activeOverride?.fermiNodeId === undefined
      ? OVERRIDE_AUTO_VALUE
      : activeOverride.fermiNodeId === null
        ? OVERRIDE_NONE_VALUE
        : activeOverride.fermiNodeId;

  const refEnergyPrefix = resolvedFermi.source === 'vbm' ? 'E_VBM' : 'E_F';
  const sourceSummaryText =
    resolvedFermi.eFermi !== null
      ? `${refEnergyPrefix} ${resolvedFermi.eFermi.toFixed(2)} eV`
      : loadedFiles.length > 0
        ? String(loadedFiles.length)
        : undefined;

  return (
    <CollapsibleSection
      title={t('electronic.sourceAndFermiSection')}
      summary={sourceSummaryText}
      expanded={expanded}
      onToggle={onToggle}
    >
      <div className="space-y-3">
        {groupName && (
          <div className="flex items-baseline justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4]">
            <span className="shrink-0 text-[var(--color-text-muted)]">
              {t('electronic.activeGroupLabel')}
            </span>
            <span
              title={groupName}
              className="min-w-0 truncate font-medium text-[var(--color-text)]"
            >
              {groupName}
            </span>
          </div>
        )}

        {/* Collapsible Manual Pairing Override Sub-Section */}
        {activeGroup && projectIndex && onSetGroupOverride && (
          <div className="border-y border-[var(--color-border)] py-2">
            <button
              type="button"
              onClick={() => setOverrideOpen((prev) => !prev)}
              aria-expanded={overrideOpen}
              data-testid="electronic-override-pairing-toggle"
              className="flex w-full items-center justify-between gap-2 text-left text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <span className="min-w-0 truncate">{t('electronic.overrideToggle')}</span>
              <span className="inline-flex shrink-0 items-center gap-1.5">
                {hasActiveOverride && (
                  <span className="text-[var(--color-accent)]">
                    {t('projectTree.manualOverrideMarker')}
                  </span>
                )}
                {overrideOpen ? (
                  <ChevronUp className="h-3.5 w-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                )}
              </span>
            </button>

            {overrideOpen && (
              <div className="mt-2.5 space-y-2.5">
                {/* Band Source */}
                <div className="space-y-1">
                  <label
                    htmlFor="override-band-select"
                    className="block text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                  >
                    {t('electronic.overrideBandLabel')}
                  </label>
                  <select
                    id="override-band-select"
                    value={bandSelectValue}
                    onChange={(e) => handleOverrideFieldChange('bandNodeId', e.target.value)}
                    className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                  >
                    <option value={OVERRIDE_AUTO_VALUE}>
                      {resolveAutoNodeLabel(baseAutoGroup?.bandNodeId)}
                    </option>
                    <option value={OVERRIDE_NONE_VALUE}>
                      {t('electronic.overrideDisableOption')}
                    </option>
                    {overrideCandidates.bandSame.length > 0 && (
                      <optgroup label={t('electronic.overrideGroupSameMaterial')}>
                        {overrideCandidates.bandSame.map((node) => (
                          <option key={node.id} value={node.id}>
                            {formatNodeOptionLabel(node)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {overrideCandidates.bandOther.length > 0 && (
                      <optgroup label={t('electronic.overrideGroupOtherProject')}>
                        {overrideCandidates.bandOther.map((node) => (
                          <option key={node.id} value={node.id}>
                            {formatNodeOptionLabel(node)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>

                {/* DOS Source */}
                <div className="space-y-1">
                  <label
                    htmlFor="override-dos-select"
                    className="block text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                  >
                    {t('electronic.overrideDosLabel')}
                  </label>
                  <select
                    id="override-dos-select"
                    value={dosSelectValue}
                    onChange={(e) => handleOverrideFieldChange('dosNodeId', e.target.value)}
                    className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                  >
                    <option value={OVERRIDE_AUTO_VALUE}>
                      {resolveAutoNodeLabel(baseAutoGroup?.dosNodeId)}
                    </option>
                    <option value={OVERRIDE_NONE_VALUE}>
                      {t('electronic.overrideDisableOption')}
                    </option>
                    {overrideCandidates.dosSame.length > 0 && (
                      <optgroup label={t('electronic.overrideGroupSameMaterial')}>
                        {overrideCandidates.dosSame.map((node) => (
                          <option key={node.id} value={node.id}>
                            {formatNodeOptionLabel(node)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {overrideCandidates.dosOther.length > 0 && (
                      <optgroup label={t('electronic.overrideGroupOtherProject')}>
                        {overrideCandidates.dosOther.map((node) => (
                          <option key={node.id} value={node.id}>
                            {formatNodeOptionLabel(node)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>

                {/* Fermi Level Source */}
                <div className="space-y-1">
                  <label
                    htmlFor="override-fermi-select"
                    className="block text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                  >
                    {t('electronic.overrideFermiLabel')}
                  </label>
                  <select
                    id="override-fermi-select"
                    value={fermiSelectValue}
                    onChange={(e) => handleOverrideFieldChange('fermiNodeId', e.target.value)}
                    className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                  >
                    <option value={OVERRIDE_AUTO_VALUE}>
                      {resolveAutoNodeLabel(baseAutoGroup?.fermiNodeId)}
                    </option>
                    <option value={OVERRIDE_NONE_VALUE}>
                      {t('electronic.overrideDisableOption')}
                    </option>
                    {overrideCandidates.fermiSame.length > 0 && (
                      <optgroup label={t('electronic.overrideGroupSameMaterial')}>
                        {overrideCandidates.fermiSame.map((node) => (
                          <option key={node.id} value={node.id}>
                            {formatNodeOptionLabel(node)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {overrideCandidates.fermiOther.length > 0 && (
                      <optgroup label={t('electronic.overrideGroupOtherProject')}>
                        {overrideCandidates.fermiOther.map((node) => (
                          <option key={node.id} value={node.id}>
                            {formatNodeOptionLabel(node)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>

                {onResetGroupOverride && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!hasActiveOverride}
                    onClick={() => onResetGroupOverride(activeGroup.id)}
                    className="w-full justify-center"
                  >
                    <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('electronic.overrideReset')}</span>
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {loadedFiles.length > 0 ? (
          <ul className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)] text-[length:var(--text-sm)] leading-[1.4]">
            {loadedFiles.map((file) => (
              <li
                key={`${file.role}:${file.path}`}
                className="flex items-center justify-between gap-2 py-1.5"
              >
                <span
                  title={file.path}
                  className="min-w-0 flex-1 truncate font-mono text-[var(--color-text)]"
                >
                  {file.path}
                </span>
                {file.sizeKnown !== false && file.size > 0 && (
                  <span className="shrink-0 font-mono text-[var(--color-text-muted)] tabular-nums">
                    {formatByteSize(file.size)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
            {t('electronic.dropHint')}
          </p>
        )}

        {uncachedFiles.length > 0 && (
          <div className="flex items-start gap-2 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              {t('electronic.uncachedNotice', {
                names: uncachedFiles.map((f) => f.name).join(', '),
              })}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={onTriggerAddFiles}
            className="min-w-0 flex-1 justify-center"
          >
            <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('electronic.addFiles')}</span>
          </Button>
          {(loadedFiles.length > 0 || uncachedFiles.length > 0) && (
            <Button variant="ghost" size="sm" onClick={onClearWorkspace} className="shrink-0">
              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('electronic.clearWorkspace')}</span>
            </Button>
          )}
        </div>

        {/* Reference Fermi Level Sub-group */}
        <div className="space-y-2 border-t border-[var(--color-border)] pt-2.5">
          <div className="flex items-baseline justify-between gap-2 text-[length:var(--text-sm)]">
            <span className="font-medium text-[var(--color-text)]">
              {t('electronic.fermiSection')}
            </span>
            <span className="font-mono font-medium text-[var(--color-text)] tabular-nums">
              {resolvedFermi.eFermi !== null
                ? `${resolvedFermi.eFermi.toFixed(4)} eV`
                : t('electronic.fermiUnavailable')}
            </span>
          </div>

          <SegmentedControl
            options={fermiOptions}
            value={fermiMode}
            onChange={onSetFermiMode}
            ariaLabel={t('electronic.fermiModeAria')}
            size="sm"
            fullWidth
          />

          {fermiMode === 'manual' && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="decimal"
                value={manualFermiInput}
                onChange={(e) => setManualFermiInput(e.target.value)}
                onBlur={handleManualFermiCommit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleManualFermiCommit();
                }}
                placeholder={t('electronic.fermiManualPlaceholder')}
                aria-label={t('electronic.fermiManualAria')}
                className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] tabular-nums focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
              <Button variant="secondary" size="sm" onClick={handleManualFermiCommit}>
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>eV</span>
              </Button>
            </div>
          )}

          {resolvedFermi.sourceLabel && (
            <div className="flex items-baseline justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4]">
              <span className="shrink-0 text-[var(--color-text-muted)]">
                {t('electronic.fermiSourceLabel')}
              </span>
              <span
                title={resolvedFermi.sourceLabel}
                className="max-w-[190px] truncate font-mono text-[var(--color-text-muted)]"
              >
                {resolvedFermi.sourceLabel}
              </span>
            </div>
          )}

          {resolvedFermi.nonScfWarning && (
            <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]">
              {t('electronic.fermiNonScfWarning')}
            </p>
          )}
        </div>
      </div>
    </CollapsibleSection>
  );
});
