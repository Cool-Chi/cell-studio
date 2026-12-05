import type { ReactNode } from 'react';
import type {
  FormulaStep,
  ResolvedShannonRadius,
  StructureAnalysisReport,
} from '../analysis';

interface MFracProps {
  readonly num: ReactNode;
  readonly den: ReactNode;
}

function MFrac({ num, den }: MFracProps) {
  return (
    <span className="mx-1 inline-flex flex-col items-center align-middle leading-[1.2]">
      <span className="px-1 pb-0.5 text-center whitespace-nowrap">{num}</span>
      <span
        aria-hidden="true"
        className="h-px w-full min-w-4 bg-current opacity-80"
      />
      <span className="px-1 pt-0.5 text-center whitespace-nowrap">{den}</span>
    </span>
  );
}

interface MRootProps {
  readonly index?: ReactNode;
  readonly children: ReactNode;
}

function MRoot({ index, children }: MRootProps) {
  return (
    <span className="mx-0.5 inline-flex items-stretch align-middle">
      <span className="relative inline-flex items-end pr-0.5 select-none" aria-hidden="true">
        {index && (
          <span className="mr-[-3px] mb-2.5 self-start text-[length:var(--text-sm)] leading-none not-italic">
            {index}
          </span>
        )}
        <svg
          viewBox="0 0 12 24"
          className="h-full w-3 shrink-0 self-stretch text-current"
          preserveAspectRatio="none"
          fill="none"
        >
          <path
            d="M1 14 L4 22 L11 1.5 L12 1.5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="inline-flex items-center border-t border-current pt-0.5 pr-1 pl-0.5">
        {children}
      </span>
    </span>
  );
}

interface MSumProps {
  readonly lower: ReactNode;
  readonly upper?: ReactNode;
}

function MSum({ lower, upper }: MSumProps) {
  return (
    <span className="mx-1 inline-flex flex-col items-center align-middle leading-none">
      {upper && (
        <span className="text-[length:var(--text-sm)] leading-none not-italic">{upper}</span>
      )}
      <span className="text-[length:var(--text-heading)] leading-[1.05] font-normal not-italic">
        ∑
      </span>
      <span className="text-[length:var(--text-sm)] leading-none not-italic">{lower}</span>
    </span>
  );
}

interface MVarProps {
  readonly symbol: string;
  readonly sub?: ReactNode;
  readonly sup?: ReactNode;
  readonly upright?: boolean;
}

function MVar({ symbol, sub, sup, upright = false }: MVarProps) {
  return (
    <span className="inline-flex items-baseline whitespace-nowrap">
      <span className={upright ? 'not-italic' : 'italic'}>{symbol}</span>
      {sub && (
        <sub className="ml-px text-[length:var(--text-sm)] leading-none not-italic">
          {sub}
        </sub>
      )}
      {sup && (
        <sup className="ml-px text-[length:var(--text-sm)] leading-none not-italic">
          {sup}
        </sup>
      )}
    </span>
  );
}

function MOverbar({ children }: { readonly children: ReactNode }) {
  return (
    <span className="inline-block border-t border-current pt-px leading-[1.05] italic">
      {children}
    </span>
  );
}

function MOp({ children }: { readonly children: ReactNode }) {
  return <span className="mx-1 not-italic">{children}</span>;
}

function formatSigned(value: number, digits: number): string {
  const fixed = value.toFixed(digits);
  return value >= 0 ? `+${fixed}` : fixed;
}

function renderSiteWeightedTerms(members: readonly ResolvedShannonRadius[]): ReactNode {
  return (
    <span className="inline-flex items-center whitespace-nowrap">
      {members.map((member, index) => (
        <span key={member.element} className="inline-flex items-center">
          {index > 0 && <MOp>+</MOp>}
          <span>
            {member.count} × {(member.radius ?? 0).toFixed(4)}
          </span>
        </span>
      ))}
    </span>
  );
}

interface RenderedFormulaContent {
  readonly labelNode: ReactNode;
  readonly valueText: string;
  readonly symbolic: ReactNode;
  readonly substitution: ReactNode | null;
}

function buildRenderedFormula(
  step: FormulaStep,
  report: StructureAnalysisReport,
): RenderedFormulaContent | null {
  const { lattice, referenceComparison: ref, perovskite, octahedral } = report;

  switch (step.key) {
    case 'delta_volume': {
      if (!ref) return null;
      return {
        labelNode: (
          <span>
            Δ<MVar symbol="V" /> / <MVar symbol="V" sub="0" />
          </span>
        ),
        valueText: `${formatSigned(ref.relativeVolumeChangePct, 2)}%`,
        symbolic: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MFrac
              num={
                <span>
                  Δ<MVar symbol="V" />
                </span>
              }
              den={<MVar symbol="V" sub="0" />}
            />
            <MOp>=</MOp>
            <MFrac
              num={
                <span>
                  <MVar symbol="V" sub="cur" />
                  <MOp>−</MOp>
                  <MVar symbol="V" sub="ref" />
                </span>
              }
              den={<MVar symbol="V" sub="ref" />}
            />
            <MOp>×</MOp>
            <span>100%</span>
          </span>
        ),
        substitution: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MFrac
              num={
                <span>
                  {lattice.volume.toFixed(4)}
                  <MOp>−</MOp>
                  {ref.referenceVolume.toFixed(4)}
                </span>
              }
              den={<span>{ref.referenceVolume.toFixed(4)}</span>}
            />
            <MOp>×</MOp>
            <span>100%</span>
            <MOp>=</MOp>
            <span>{formatSigned(ref.relativeVolumeChangePct, 2)}%</span>
          </span>
        ),
      };
    }

    case 'delta_axes': {
      if (!ref) return null;
      return {
        labelNode: (
          <span>
            Δ<MVar symbol="a" />, Δ<MVar symbol="b" />, Δ<MVar symbol="c" />
          </span>
        ),
        valueText: `${formatSigned(ref.deltaA, 3)} / ${formatSigned(ref.deltaB, 3)} / ${formatSigned(ref.deltaC, 3)} Å`,
        symbolic: (
          <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="inline-flex items-center whitespace-nowrap">
              Δ<MVar symbol="a" />
              <MOp>=</MOp>
              <MVar symbol="a" sub="cur" />
              <MOp>−</MOp>
              <MVar symbol="a" sub="ref" />
            </span>
            <span className="inline-flex items-center whitespace-nowrap">
              Δ<MVar symbol="b" />
              <MOp>=</MOp>
              <MVar symbol="b" sub="cur" />
              <MOp>−</MOp>
              <MVar symbol="b" sub="ref" />
            </span>
            <span className="inline-flex items-center whitespace-nowrap">
              Δ<MVar symbol="c" />
              <MOp>=</MOp>
              <MVar symbol="c" sub="cur" />
              <MOp>−</MOp>
              <MVar symbol="c" sub="ref" />
            </span>
          </span>
        ),
        substitution: (
          <span className="inline-flex flex-col gap-0.5">
            <span className="whitespace-nowrap">
              Δ<MVar symbol="a" />
              <MOp>=</MOp>
              {lattice.a.toFixed(4)} − {ref.referenceA.toFixed(4)} = {formatSigned(ref.deltaA, 4)} Å (
              {formatSigned(ref.relativeDeltaAPct, 2)}%)
            </span>
            <span className="whitespace-nowrap">
              Δ<MVar symbol="b" />
              <MOp>=</MOp>
              {lattice.b.toFixed(4)} − {ref.referenceB.toFixed(4)} = {formatSigned(ref.deltaB, 4)} Å (
              {formatSigned(ref.relativeDeltaBPct, 2)}%)
            </span>
            <span className="whitespace-nowrap">
              Δ<MVar symbol="c" />
              <MOp>=</MOp>
              {lattice.c.toFixed(4)} − {ref.referenceC.toFixed(4)} = {formatSigned(ref.deltaC, 4)} Å (
              {formatSigned(ref.relativeDeltaCPct, 2)}%)
            </span>
          </span>
        ),
      };
    }

    case 'delta_apc': {
      if (!ref) return null;
      return {
        labelNode: (
          <span>
            Δ<MVar symbol="a" sub="pc" />
          </span>
        ),
        valueText: `${formatSigned(ref.deltaPseudocubicA, 4)} Å`,
        symbolic: (
          <span className="inline-flex items-center whitespace-nowrap">
            Δ<MVar symbol="a" sub="pc" />
            <MOp>=</MOp>
            <MVar symbol="a" sub="pc,cur" />
            <MOp>−</MOp>
            <MVar symbol="a" sub="pc,ref" />
          </span>
        ),
        substitution: (
          <span className="inline-flex items-center whitespace-nowrap">
            <span>{lattice.pseudocubicA.toFixed(4)}</span>
            <MOp>−</MOp>
            <span>{ref.referencePseudocubicA.toFixed(4)}</span>
            <MOp>=</MOp>
            <span>
              {formatSigned(ref.deltaPseudocubicA, 4)} Å (
              {formatSigned(ref.relativeDeltaPseudocubicAPct, 2)}%)
            </span>
          </span>
        ),
      };
    }

    case 'formula_units_z': {
      const symbolic =
        lattice.zSource === 'abx3-nb' ? (
          <span className="inline-flex items-center whitespace-nowrap">
            <MVar symbol="Z" />
            <MOp>=</MOp>
            <MVar symbol="N" sub="B" />
            <span className="ml-1.5 text-[var(--color-text-muted)]">(ABX₃)</span>
          </span>
        ) : lattice.zSource === 'gcd' ? (
          <span className="inline-flex items-center whitespace-nowrap">
            <MVar symbol="Z" />
            <MOp>=</MOp>
            <span className="not-italic">gcd</span>
            <span>
              (&#123;<MVar symbol="N" sub="i" />&#125;)
            </span>
          </span>
        ) : (
          <span className="inline-flex items-center whitespace-nowrap">
            <MVar symbol="Z" />
            <MOp>=</MOp>
            <span>{lattice.formulaUnitsZ}</span>
          </span>
        );

      return {
        labelNode: <MVar symbol="Z" />,
        valueText: String(lattice.formulaUnitsZ),
        symbolic,
        substitution:
          lattice.zSource === 'manual' ? null : (
            <span className="inline-flex items-center whitespace-nowrap">
              <MVar symbol="Z" />
              <MOp>=</MOp>
              <span>{lattice.formulaUnitsZ}</span>
            </span>
          ),
      };
    }

    case 'pseudocubic_a': {
      return {
        labelNode: <MVar symbol="a" sub="pc" />,
        valueText: `${lattice.pseudocubicA.toFixed(4)} Å`,
        symbolic: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MVar symbol="a" sub="pc" />
            <MOp>=</MOp>
            <MRoot index="3">
              <MFrac num={<MVar symbol="V" />} den={<MVar symbol="Z" />} />
            </MRoot>
          </span>
        ),
        substitution: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MRoot index="3">
              <MFrac
                num={<span>{lattice.volume.toFixed(4)}</span>}
                den={<span>{lattice.formulaUnitsZ}</span>}
              />
            </MRoot>
            <MOp>=</MOp>
            <span>{lattice.pseudocubicA.toFixed(4)} Å</span>
          </span>
        ),
      };
    }

    case 'r_A_eff':
    case 'r_B_eff':
    case 'r_X_eff': {
      const site = step.key === 'r_A_eff' ? 'A' : step.key === 'r_B_eff' ? 'B' : 'X';
      const effValue =
        site === 'A' ? perovskite.rAEff : site === 'B' ? perovskite.rBEff : perovskite.rXEff;
      const totalCount = perovskite.siteCounts[site];
      const members = perovskite.resolvedRadii.filter((m) => m.site === site);
      if (effValue === null || members.length === 0 || totalCount <= 0) return null;

      return {
        labelNode: <MVar symbol="r" sub={`${site},eff`} />,
        valueText: `${effValue.toFixed(4)} Å`,
        symbolic: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MVar symbol="r" sub={`${site},eff`} />
            <MOp>=</MOp>
            <MFrac
              num={
                <span className="inline-flex items-center">
                  <MSum lower={<MVar symbol="i" />} />
                  <MVar symbol="n" sub="i" />
                  <span className="mx-0.5">·</span>
                  <MVar symbol="r" sub="i" />
                </span>
              }
              den={<MVar symbol="N" sub={site} />}
            />
          </span>
        ),
        substitution: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MFrac num={renderSiteWeightedTerms(members)} den={<span>{totalCount}</span>} />
            <MOp>=</MOp>
            <span>{effValue.toFixed(4)} Å</span>
          </span>
        ),
      };
    }

    case 'tolerance_factor': {
      if (
        perovskite.toleranceFactor === null ||
        perovskite.rAEff === null ||
        perovskite.rBEff === null ||
        perovskite.rXEff === null
      ) {
        return null;
      }
      return {
        labelNode: <MVar symbol="t" />,
        valueText: perovskite.toleranceFactor.toFixed(4),
        symbolic: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MVar symbol="t" />
            <MOp>=</MOp>
            <MFrac
              num={
                <span className="inline-flex items-center">
                  <MVar symbol="r" sub="A,eff" />
                  <MOp>+</MOp>
                  <MVar symbol="r" sub="X,eff" />
                </span>
              }
              den={
                <span className="inline-flex items-center">
                  <MRoot>2</MRoot>
                  <span>(</span>
                  <MVar symbol="r" sub="B,eff" />
                  <MOp>+</MOp>
                  <MVar symbol="r" sub="X,eff" />
                  <span>)</span>
                </span>
              }
            />
          </span>
        ),
        substitution: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MFrac
              num={
                <span>
                  {perovskite.rAEff.toFixed(4)} + {perovskite.rXEff.toFixed(4)}
                </span>
              }
              den={
                <span className="inline-flex items-center">
                  <MRoot>2</MRoot>
                  <span>
                    ({perovskite.rBEff.toFixed(4)} + {perovskite.rXEff.toFixed(4)})
                  </span>
                </span>
              }
            />
            <MOp>=</MOp>
            <span>{perovskite.toleranceFactor.toFixed(4)}</span>
          </span>
        ),
      };
    }

    case 'octahedral_factor': {
      if (
        perovskite.octahedralFactor === null ||
        perovskite.rBEff === null ||
        perovskite.rXEff === null
      ) {
        return null;
      }
      return {
        labelNode: <MVar symbol="μ" />,
        valueText: perovskite.octahedralFactor.toFixed(4),
        symbolic: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MVar symbol="μ" />
            <MOp>=</MOp>
            <MFrac
              num={<MVar symbol="r" sub="B,eff" />}
              den={<MVar symbol="r" sub="X,eff" />}
            />
          </span>
        ),
        substitution: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MFrac
              num={<span>{perovskite.rBEff.toFixed(4)}</span>}
              den={<span>{perovskite.rXEff.toFixed(4)}</span>}
            />
            <MOp>=</MOp>
            <span>{perovskite.octahedralFactor.toFixed(4)}</span>
          </span>
        ),
      };
    }

    case 'distortion_index_d': {
      if (octahedral.overall.meanD === null) return null;
      return {
        labelNode: <MVar symbol="D" />,
        valueText: octahedral.overall.meanD.toFixed(5),
        symbolic: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MVar symbol="D" />
            <MOp>=</MOp>
            <MFrac num={<span>1</span>} den={<span>6</span>} />
            <MSum
              lower={
                <span>
                  <MVar symbol="i" />=1
                </span>
              }
              upper="6"
            />
            <MFrac
              num={
                <span>
                  |<MVar symbol="l" sub="i" />
                  <MOp>−</MOp>
                  <MOverbar>l</MOverbar>|
                </span>
              }
              den={<MOverbar>l</MOverbar>}
            />
          </span>
        ),
        substitution: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MOverbar>D</MOverbar>
            <MOp>=</MOp>
            <span>
              {octahedral.overall.meanD.toFixed(5)} (n = {octahedral.overall.validCount})
            </span>
          </span>
        ),
      };
    }

    case 'bond_angle_variance': {
      if (octahedral.overall.meanSigma2 === null) return null;
      return {
        labelNode: <MVar symbol="σ" sup="2" />,
        valueText: `${octahedral.overall.meanSigma2.toFixed(2)} °²`,
        symbolic: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MVar symbol="σ" sup="2" />
            <MOp>=</MOp>
            <MFrac num={<span>1</span>} den={<span>11</span>} />
            <MSum
              lower={
                <span>
                  <MVar symbol="i" />=1
                </span>
              }
              upper="12"
            />
            <span>
              (<MVar symbol="α" sub="i" />
              <MOp>−</MOp>
              90°)
              <sup className="ml-px text-[length:var(--text-sm)] leading-none not-italic">2</sup>
            </span>
          </span>
        ),
        substitution: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MOverbar>σ</MOverbar>
            <sup className="ml-px text-[length:var(--text-sm)] leading-none not-italic">2</sup>
            <MOp>=</MOp>
            <span>
              {octahedral.overall.meanSigma2.toFixed(2)} °² (n = {octahedral.overall.validCount})
            </span>
          </span>
        ),
      };
    }

    case 'octahedral_tilt_phi': {
      if (
        octahedral.tiltOverall.meanTiltDeg === null ||
        octahedral.tiltOverall.meanAngleDeg === null
      ) {
        return null;
      }
      return {
        labelNode: <MVar symbol="φ" />,
        valueText: `${octahedral.tiltOverall.meanTiltDeg.toFixed(2)}°`,
        symbolic: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MVar symbol="φ" />
            <MOp>=</MOp>
            <MFrac
              num={
                <span>
                  180°
                  <MOp>−</MOp>
                  <MVar symbol="θ" sub="B-X-B′" />
                </span>
              }
              den={<span>2</span>}
            />
          </span>
        ),
        substitution: (
          <span className="inline-flex items-center whitespace-nowrap">
            <MFrac
              num={
                <span>
                  180.00°
                  <MOp>−</MOp>
                  {octahedral.tiltOverall.meanAngleDeg.toFixed(2)}°
                </span>
              }
              den={<span>2</span>}
            />
            <MOp>=</MOp>
            <span>
              {octahedral.tiltOverall.meanTiltDeg.toFixed(2)}° (n = {octahedral.tiltOverall.count})
            </span>
          </span>
        ),
      };
    }

    default:
      return null;
  }
}

export interface MathFormulaListProps {
  readonly steps: readonly FormulaStep[];
  readonly report: StructureAnalysisReport;
}

export function MathFormulaList({ steps, report }: MathFormulaListProps) {
  return (
    <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
      {steps.map((step) => {
        const rendered = buildRenderedFormula(step, report);
        if (!rendered) {
          return (
            <div key={step.key} className="space-y-1 py-2.5 text-[length:var(--text-sm)] tabular-nums">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium text-[var(--color-text)]">{step.label}</span>
                <span className="shrink-0 font-semibold text-[var(--color-text)]">
                  {step.value}
                </span>
              </div>
              <div className="overflow-x-auto text-[var(--color-text-muted)]">{step.formula}</div>
              <div className="overflow-x-auto text-[var(--color-text-muted)]">
                {step.substitution}
              </div>
            </div>
          );
        }

        return (
          <div key={step.key} className="space-y-2 py-2.5">
            <div className="flex items-baseline justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
              <span className="math-formula font-semibold text-[var(--color-text)]">
                {rendered.labelNode}
              </span>
              <span className="shrink-0 font-semibold text-[var(--color-text)]">
                {rendered.valueText}
              </span>
            </div>

            <div className="math-formula overflow-x-auto py-0.5 text-[length:var(--text-body)] text-[var(--color-text)]">
              {rendered.symbolic}
            </div>

            {rendered.substitution && (
              <div className="math-formula overflow-x-auto py-0.5 text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                {rendered.substitution}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
