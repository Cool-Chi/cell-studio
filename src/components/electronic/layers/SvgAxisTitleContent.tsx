import { Fragment, memo } from 'react';
import {
  computeSubscriptFontSize,
  parseAxisTitleSegments,
} from '../../../analysis/electronic';

export interface SvgAxisTitleContentProps {
  readonly title: string;
  readonly fontSize: number;
}

/**
 * Renders parsed axis title text with `<tspan>` subscripts (`fontSize >= 13`)
 * 100% isomorphic with `src/analysis/electronic/plot/svgSerializer.ts`.
 */
export const SvgAxisTitleContent = memo(function SvgAxisTitleContent({
  title,
  fontSize,
}: SvgAxisTitleContentProps) {
  const segments = parseAxisTitleSegments(title);
  if (segments.length === 0) {
    return null;
  }
  if (!segments.some((seg) => seg.subscript)) {
    return <>{title}</>;
  }

  const subFontSize = computeSubscriptFontSize(fontSize);
  const subDy = Math.round(fontSize * 0.24 * 100) / 100;
  let inSubscript = false;

  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.subscript) {
          const dy = inSubscript ? undefined : subDy;
          inSubscript = true;
          return (
            <tspan key={`sub-${idx}`} fontSize={subFontSize} dy={dy}>
              {seg.text}
            </tspan>
          );
        }
        if (inSubscript) {
          inSubscript = false;
          return (
            <tspan key={`txt-${idx}`} dy={-subDy}>
              {seg.text}
            </tspan>
          );
        }
        return <Fragment key={`raw-${idx}`}>{seg.text}</Fragment>;
      })}
    </>
  );
});
