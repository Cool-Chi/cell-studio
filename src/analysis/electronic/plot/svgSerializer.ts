/**
 * Standalone lossless XML SVG serializer for VASP electronic structure plots,
 * guaranteeing 1:1 geometric parity with the interactive SVG canvas (ADR-035)
 * and Publication Light / high-DPI PNG rasterization compatibility (ADR-039).
 *
 * Pure TypeScript: zero React, DOM, Three.js, Node, or WASM dependencies.
 */
import {
  computeSubscriptFontSize,
  fmt2,
  MAJOR_TICK_LEN,
  MINOR_TICK_LEN,
  parseAxisTitleSegments,
  round2,
} from './scalesAndTicks';
import type {
  PlotAxisBreakLayout,
  PlotAxisBreakMark,
  PlotLayoutResult,
  PlotRect,
  PlotThemeColors,
} from './types';

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderAxisTitleContentXml(title: string, axisTitleFontSize: number): string {
  const segments = parseAxisTitleSegments(title);
  if (segments.length === 0) return '';
  if (!segments.some((seg) => seg.subscript)) {
    return escapeXml(title);
  }
  const subFontSize = computeSubscriptFontSize(axisTitleFontSize);
  const subDy = round2(axisTitleFontSize * 0.24);
  let out = '';
  let inSubscript = false;
  for (const seg of segments) {
    if (seg.subscript) {
      const dyAttr = inSubscript ? '' : ` dy="${fmt2(subDy)}"`;
      out += `<tspan font-size="${subFontSize}"${dyAttr}>${escapeXml(seg.text)}</tspan>`;
      inSubscript = true;
    } else if (inSubscript) {
      out += `<tspan dy="${fmt2(-subDy)}">${escapeXml(seg.text)}</tspan>`;
      inSubscript = false;
    } else {
      out += escapeXml(seg.text);
    }
  }
  return out;
}

function appendBreakMarksSvg(
  parts: string[],
  panelGroupAttr: string,
  frame: PlotRect,
  isVerticalEnergyAxis: boolean,
  axisBreak: PlotAxisBreakLayout,
  breakMarks: readonly PlotAxisBreakMark[],
  colors: PlotThemeColors,
): void {
  if (!axisBreak.enabled || breakMarks.length === 0) return;

  parts.push(`<g data-panel="${escapeXml(panelGroupAttr)}">`);
  // Interior subtle dashed boundary guides across the break interval
  if (isVerticalEnergyAxis) {
    parts.push(
      `<line x1="${fmt2(frame.x)}" y1="${fmt2(axisBreak.breakCoordStart)}" x2="${fmt2(frame.x + frame.width)}" y2="${fmt2(axisBreak.breakCoordStart)}" stroke="${escapeXml(colors.gridLine)}" stroke-width="0.9" stroke-dasharray="3 3" />`,
    );
    parts.push(
      `<line x1="${fmt2(frame.x)}" y1="${fmt2(axisBreak.breakCoordEnd)}" x2="${fmt2(frame.x + frame.width)}" y2="${fmt2(axisBreak.breakCoordEnd)}" stroke="${escapeXml(colors.gridLine)}" stroke-width="0.9" stroke-dasharray="3 3" />`,
    );
  } else {
    parts.push(
      `<line x1="${fmt2(axisBreak.breakCoordStart)}" y1="${fmt2(frame.y)}" x2="${fmt2(axisBreak.breakCoordStart)}" y2="${fmt2(frame.y + frame.height)}" stroke="${escapeXml(colors.gridLine)}" stroke-width="0.9" stroke-dasharray="3 3" />`,
    );
    parts.push(
      `<line x1="${fmt2(axisBreak.breakCoordEnd)}" y1="${fmt2(frame.y)}" x2="${fmt2(axisBreak.breakCoordEnd)}" y2="${fmt2(frame.y + frame.height)}" stroke="${escapeXml(colors.gridLine)}" stroke-width="0.9" stroke-dasharray="3 3" />`,
    );
  }

  // Standard physics journal double-slash (//) frame break marks
  for (const m of breakMarks) {
    if (m.orientation === 'vertical-axis') {
      if (colors.background !== null) {
        parts.push(
          `<line x1="${fmt2(m.x)}" y1="${fmt2(m.y - 3)}" x2="${fmt2(m.x)}" y2="${fmt2(m.y + 3)}" stroke="${escapeXml(colors.background)}" stroke-width="3" />`,
        );
      }
      parts.push(
        `<line x1="${fmt2(m.x - 4.5)}" y1="${fmt2(m.y - 2.6 + 2.8)}" x2="${fmt2(m.x + 4.5)}" y2="${fmt2(m.y - 2.6 - 2.8)}" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1.5" stroke-linecap="round" />`,
      );
      parts.push(
        `<line x1="${fmt2(m.x - 4.5)}" y1="${fmt2(m.y + 2.6 + 2.8)}" x2="${fmt2(m.x + 4.5)}" y2="${fmt2(m.y + 2.6 - 2.8)}" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1.5" stroke-linecap="round" />`,
      );
    } else {
      if (colors.background !== null) {
        parts.push(
          `<line x1="${fmt2(m.x - 3)}" y1="${fmt2(m.y)}" x2="${fmt2(m.x + 3)}" y2="${fmt2(m.y)}" stroke="${escapeXml(colors.background)}" stroke-width="3" />`,
        );
      }
      parts.push(
        `<line x1="${fmt2(m.x - 2.6 - 2.8)}" y1="${fmt2(m.y + 4.5)}" x2="${fmt2(m.x - 2.6 + 2.8)}" y2="${fmt2(m.y - 4.5)}" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1.5" stroke-linecap="round" />`,
      );
      parts.push(
        `<line x1="${fmt2(m.x + 2.6 - 2.8)}" y1="${fmt2(m.y + 4.5)}" x2="${fmt2(m.x + 2.6 + 2.8)}" y2="${fmt2(m.y - 4.5)}" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1.5" stroke-linecap="round" />`,
      );
    }
  }
  parts.push('</g>');
}

/**
 * Serialize a PlotLayoutResult into a self-contained, valid XML SVG string
 * suitable for direct lossless .svg download or offscreen Canvas PNG rasterization.
 */
export function buildStandaloneSvgString(layout: PlotLayoutResult): string {
  const { width, height } = layout.viewBox;
  const { colors, fonts } = layout;
  const parts: string[] = [];

  parts.push('<?xml version="1.0" encoding="UTF-8"?>');
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">`,
  );
  parts.push(
    `<style>` +
      `.cs-txt{font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;}` +
      `.cs-num{font-variant-numeric:tabular-nums;}` +
      `</style>`,
  );

  // Defs: ClipPaths + Gap Arrowhead
  parts.push('<defs>');
  if (layout.bandPanel) {
    const f = layout.bandPanel.frame;
    const rectEls = layout.bandPanel.clipRects
      .map(
        (r) =>
          `<rect x="${fmt2(r.x)}" y="${fmt2(r.y)}" width="${fmt2(r.width)}" height="${fmt2(r.height)}" />`,
      )
      .join('');
    parts.push(
      `<clipPath id="${escapeXml(layout.bandPanel.clipId)}">${rectEls}</clipPath>`,
    );
    parts.push(
      `<clipPath id="${escapeXml(layout.bandPanel.outerClipId)}"><rect x="${fmt2(f.x)}" y="${fmt2(f.y)}" width="${fmt2(f.width)}" height="${fmt2(f.height)}" /></clipPath>`,
    );
  }
  if (layout.dosPanel) {
    const rectEls = layout.dosPanel.clipRects
      .map(
        (r) =>
          `<rect x="${fmt2(r.x)}" y="${fmt2(r.y)}" width="${fmt2(r.width)}" height="${fmt2(r.height)}" />`,
      )
      .join('');
    parts.push(
      `<clipPath id="${escapeXml(layout.dosPanel.clipId)}">${rectEls}</clipPath>`,
    );
  }
  parts.push(
    `<marker id="cs-gap-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">` +
      `<path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="${escapeXml(colors.gapAccent)}" />` +
      `</marker>`,
  );
  parts.push('</defs>');

  // Optional background rect (omitted for transparent export)
  if (colors.background !== null) {
    parts.push(
      `<rect x="0" y="0" width="${width}" height="${height}" fill="${escapeXml(colors.background)}" />`,
    );
  }

  // Band Panel
  if (layout.bandPanel) {
    const bp = layout.bandPanel;
    const f = bp.frame;
    parts.push(`<g data-panel="band">`);

    // Clipped plot interior (dual-rect when axisBreak.enabled)
    parts.push(`<g clip-path="url(#${escapeXml(bp.clipId)})">`);

    // High-symmetry vertical dashed lines
    for (const tick of bp.kTicks) {
      if (tick.x <= f.x + 0.5 || tick.x >= f.x + f.width - 0.5) continue;
      parts.push(
        `<line x1="${fmt2(tick.x)}" y1="${fmt2(f.y)}" x2="${fmt2(tick.x)}" y2="${fmt2(f.y + f.height)}" stroke="${escapeXml(colors.gridLine)}" stroke-width="1" stroke-dasharray="4 3" />`,
      );
    }

    // E_F = 0 horizontal dashed line
    if (bp.fermiY !== null) {
      parts.push(
        `<line x1="${fmt2(f.x)}" y1="${fmt2(bp.fermiY)}" x2="${fmt2(f.x + f.width)}" y2="${fmt2(bp.fermiY)}" stroke="${escapeXml(colors.fermiLine)}" stroke-width="1.2" stroke-dasharray="5 4" />`,
      );
    }

    // Fatband ribbons
    for (const rib of bp.fatbandRibbons) {
      parts.push(
        `<polygon points="${escapeXml(rib.points)}" fill="${escapeXml(rib.fill)}" fill-opacity="${fmt2(rib.opacity)}" stroke="none" />`,
      );
    }

    // Plain or base band curves (batched compound paths)
    for (const curve of bp.batchedCurves) {
      const dashAttr = curve.dashed ? ' stroke-dasharray="5 3"' : '';
      const opAttr = curve.opacity < 1 ? ` stroke-opacity="${fmt2(curve.opacity)}"` : '';
      parts.push(
        `<path d="${escapeXml(curve.d)}" fill="none" stroke="${escapeXml(curve.stroke)}" stroke-width="${fmt2(curve.strokeWidth)}" stroke-linejoin="round" stroke-linecap="round"${dashAttr}${opAttr} />`,
      );
    }

    // Colorline segments (quantized batched paths)
    for (const batch of bp.batchedColorlinePaths) {
      const dashAttr = batch.dashed ? ' stroke-dasharray="5 3"' : '';
      parts.push(
        `<path d="${escapeXml(batch.d)}" fill="none" stroke="${escapeXml(batch.stroke)}" stroke-width="${fmt2(batch.strokeWidth)}" stroke-linejoin="round" stroke-linecap="round"${dashAttr} />`,
      );
    }

    // Unfolded band scatter dots (quantized double-arc compound paths, low -> high opacity)
    if (bp.batchedUnfoldDots) {
      for (const batch of bp.batchedUnfoldDots) {
        parts.push(
          `<path d="${escapeXml(batch.d)}" fill="${escapeXml(batch.fill)}" fill-opacity="${fmt2(batch.fillOpacity)}" stroke="none" />`,
        );
      }
    }

    parts.push('</g>');

    // VBM / CBM markers and Band Gap arrow (clipped only to outer frame so arrow crosses axis break cleanly)
    if (bp.gapAnnotation) {
      const ga = bp.gapAnnotation;
      parts.push(`<g clip-path="url(#${escapeXml(bp.outerClipId)})">`);
      parts.push(
        `<line x1="${fmt2(ga.arrowX1)}" y1="${fmt2(ga.arrowY1)}" x2="${fmt2(ga.arrowX2)}" y2="${fmt2(ga.arrowY2)}" stroke="${escapeXml(colors.gapAccent)}" stroke-width="1.4" stroke-dasharray="4 3" marker-end="url(#cs-gap-arrow)" />`,
      );
      parts.push(
        `<circle cx="${fmt2(ga.vbm.x)}" cy="${fmt2(ga.vbm.y)}" r="4.5" fill="${escapeXml(colors.vbmFill)}" stroke="${escapeXml(colors.gapAccent)}" stroke-width="2" />`,
      );
      parts.push(
        `<circle cx="${fmt2(ga.cbm.x)}" cy="${fmt2(ga.cbm.y)}" r="4.5" fill="${escapeXml(colors.cbmFill)}" stroke="${escapeXml(colors.gapAccent)}" stroke-width="1.6" />`,
      );
      parts.push(
        `<text class="cs-txt cs-num" x="${fmt2(ga.labelX)}" y="${fmt2(ga.labelY)}" text-anchor="${ga.labelAnchor}" font-size="${fonts.annotation}" font-weight="600" fill="${escapeXml(colors.gapAccent)}">${escapeXml(ga.labelText)}</text>`,
      );
      parts.push('</g>');
    }

    // Full 4-side box frame
    parts.push(
      `<rect x="${fmt2(f.x)}" y="${fmt2(f.y)}" width="${fmt2(f.width)}" height="${fmt2(f.height)}" fill="none" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1.4" />`,
    );

    appendBreakMarksSvg(parts, 'band-axis-break', f, true, layout.axisBreak, bp.breakMarks, colors);

    // Inward Y ticks (left and right) + left numeric labels
    for (const tick of bp.yTicks) {
      const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
      parts.push(
        `<line x1="${fmt2(f.x)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
      );
      parts.push(
        `<line x1="${fmt2(f.x + f.width)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + f.width - len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
      );
      if (tick.isMajor && tick.label) {
        parts.push(
          `<text class="cs-txt cs-num" x="${fmt2(f.x - 10)}" y="${fmt2(tick.coord + fonts.tick * 0.35)}" text-anchor="end" font-size="${fonts.tick}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
        );
      }
    }

    // High-symmetry K ticks (bottom and top inward) + labels
    for (const tick of bp.kTicks) {
      parts.push(
        `<line x1="${fmt2(tick.x)}" y1="${fmt2(f.y + f.height)}" x2="${fmt2(tick.x)}" y2="${fmt2(f.y + f.height - MAJOR_TICK_LEN)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
      );
      parts.push(
        `<line x1="${fmt2(tick.x)}" y1="${fmt2(f.y)}" x2="${fmt2(tick.x)}" y2="${fmt2(f.y + MAJOR_TICK_LEN)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
      );
      parts.push(
        `<text class="cs-txt" x="${fmt2(tick.x)}" y="${fmt2(f.y + f.height + fonts.tick + 8)}" text-anchor="middle" font-size="${fonts.tick}" font-weight="500" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
      );
    }

    // Rotated Y energy axis title
    parts.push(
      `<text class="cs-txt" x="${fmt2(bp.energyTitleX)}" y="${fmt2(bp.energyTitleY)}" text-anchor="middle" font-size="${fonts.axisTitle}" font-weight="500" fill="${escapeXml(colors.textPrimary)}" transform="rotate(-90 ${fmt2(bp.energyTitleX)} ${fmt2(bp.energyTitleY)})">${renderAxisTitleContentXml(bp.energyAxisTitle, fonts.axisTitle)}</text>`,
    );

    parts.push('</g>');
  }

  // DOS Panel
  if (layout.dosPanel) {
    const dp = layout.dosPanel;
    const f = dp.frame;
    const isVertical = dp.orientation === 'vertical';
    parts.push(`<g data-panel="dos">`);

    // Clipped plot interior
    parts.push(`<g clip-path="url(#${escapeXml(dp.clipId)})">`);

    // Zero DOS mirror axis for ISPIN=2
    if (dp.isSpinPolarizedMirrored) {
      if (isVertical) {
        parts.push(
          `<line x1="${fmt2(dp.zeroDosCoord)}" y1="${fmt2(f.y)}" x2="${fmt2(dp.zeroDosCoord)}" y2="${fmt2(f.y + f.height)}" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1" />`,
        );
      } else {
        parts.push(
          `<line x1="${fmt2(f.x)}" y1="${fmt2(dp.zeroDosCoord)}" x2="${fmt2(f.x + f.width)}" y2="${fmt2(dp.zeroDosCoord)}" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1" />`,
        );
      }
    }

    // E_F = 0 reference dashed line
    if (dp.fermiLineCoord !== null) {
      if (isVertical) {
        parts.push(
          `<line x1="${fmt2(f.x)}" y1="${fmt2(dp.fermiLineCoord)}" x2="${fmt2(f.x + f.width)}" y2="${fmt2(dp.fermiLineCoord)}" stroke="${escapeXml(colors.fermiLine)}" stroke-width="1.2" stroke-dasharray="5 4" />`,
        );
      } else {
        parts.push(
          `<line x1="${fmt2(dp.fermiLineCoord)}" y1="${fmt2(f.y)}" x2="${fmt2(dp.fermiLineCoord)}" y2="${fmt2(f.y + f.height)}" stroke="${escapeXml(colors.fermiLine)}" stroke-width="1.2" stroke-dasharray="5 4" />`,
        );
      }
    }

    // DOS area fills first, then crisp strokes with orbital line style patterns
    for (const s of dp.series) {
      if (s.fillPath && s.fillOpacity > 0) {
        parts.push(
          `<path d="${escapeXml(s.fillPath)}" fill="${escapeXml(s.fill)}" fill-opacity="${fmt2(s.fillOpacity)}" stroke="none" />`,
        );
      }
    }
    for (const s of dp.series) {
      if (!s.strokePath) continue;
      const resolvedDash = s.strokeDasharray ?? (s.dashed ? '5 3' : undefined);
      const dashAttr = resolvedDash ? ` stroke-dasharray="${escapeXml(resolvedDash)}"` : '';
      parts.push(
        `<path d="${escapeXml(s.strokePath)}" fill="none" stroke="${escapeXml(s.stroke)}" stroke-width="${fmt2(s.strokeWidth)}" stroke-linejoin="round" stroke-linecap="round"${dashAttr} />`,
      );
    }

    parts.push('</g>');

    // Full 4-side box frame
    parts.push(
      `<rect x="${fmt2(f.x)}" y="${fmt2(f.y)}" width="${fmt2(f.width)}" height="${fmt2(f.height)}" fill="none" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1.4" />`,
    );

    appendBreakMarksSvg(
      parts,
      'dos-axis-break',
      f,
      isVertical,
      layout.axisBreak,
      dp.breakMarks,
      colors,
    );

    if (isVertical) {
      // Energy axis is vertical (Y)
      for (const tick of dp.energyTicks) {
        const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
        parts.push(
          `<line x1="${fmt2(f.x)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        parts.push(
          `<line x1="${fmt2(f.x + f.width)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + f.width - len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        if (dp.showEnergyTickLabels && tick.isMajor && tick.label) {
          parts.push(
            `<text class="cs-txt cs-num" x="${fmt2(f.x - 10)}" y="${fmt2(tick.coord + fonts.tick * 0.35)}" text-anchor="end" font-size="${fonts.tick}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
          );
        }
      }
      // DOS axis is horizontal (X)
      for (const tick of dp.dosTicks) {
        const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
        parts.push(
          `<line x1="${fmt2(tick.coord)}" y1="${fmt2(f.y + f.height)}" x2="${fmt2(tick.coord)}" y2="${fmt2(f.y + f.height - len)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        parts.push(
          `<line x1="${fmt2(tick.coord)}" y1="${fmt2(f.y)}" x2="${fmt2(tick.coord)}" y2="${fmt2(f.y + len)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        if (tick.isMajor && tick.label) {
          parts.push(
            `<text class="cs-txt cs-num" x="${fmt2(tick.coord)}" y="${fmt2(f.y + f.height + fonts.tick + 8)}" text-anchor="middle" font-size="${fonts.tick}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
          );
        }
      }
      parts.push(
        `<text class="cs-txt" x="${fmt2(dp.dosTitleX)}" y="${fmt2(dp.dosTitleY)}" text-anchor="middle" font-size="${fonts.axisTitle}" font-weight="500" fill="${escapeXml(colors.textPrimary)}">${renderAxisTitleContentXml(dp.dosAxisTitle, fonts.axisTitle)}</text>`,
      );
      if (dp.energyAxisTitle) {
        parts.push(
          `<text class="cs-txt" x="${fmt2(dp.energyTitleX)}" y="${fmt2(dp.energyTitleY)}" text-anchor="middle" font-size="${fonts.axisTitle}" font-weight="500" fill="${escapeXml(colors.textPrimary)}" transform="rotate(-90 ${fmt2(dp.energyTitleX)} ${fmt2(dp.energyTitleY)})">${renderAxisTitleContentXml(dp.energyAxisTitle, fonts.axisTitle)}</text>`,
        );
      }
    } else {
      // Horizontal standalone DOS: Energy on X, DOS on Y
      for (const tick of dp.energyTicks) {
        const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
        parts.push(
          `<line x1="${fmt2(tick.coord)}" y1="${fmt2(f.y + f.height)}" x2="${fmt2(tick.coord)}" y2="${fmt2(f.y + f.height - len)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        parts.push(
          `<line x1="${fmt2(tick.coord)}" y1="${fmt2(f.y)}" x2="${fmt2(tick.coord)}" y2="${fmt2(f.y + len)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        if (tick.isMajor && tick.label) {
          parts.push(
            `<text class="cs-txt cs-num" x="${fmt2(tick.coord)}" y="${fmt2(f.y + f.height + fonts.tick + 8)}" text-anchor="middle" font-size="${fonts.tick}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
          );
        }
      }
      for (const tick of dp.dosTicks) {
        const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
        parts.push(
          `<line x1="${fmt2(f.x)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        parts.push(
          `<line x1="${fmt2(f.x + f.width)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + f.width - len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        if (tick.isMajor && tick.label) {
          parts.push(
            `<text class="cs-txt cs-num" x="${fmt2(f.x - 10)}" y="${fmt2(tick.coord + fonts.tick * 0.35)}" text-anchor="end" font-size="${fonts.tick}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
          );
        }
      }
      if (dp.energyAxisTitle) {
        parts.push(
          `<text class="cs-txt" x="${fmt2(dp.energyTitleX)}" y="${fmt2(dp.energyTitleY)}" text-anchor="middle" font-size="${fonts.axisTitle}" font-weight="500" fill="${escapeXml(colors.textPrimary)}">${renderAxisTitleContentXml(dp.energyAxisTitle, fonts.axisTitle)}</text>`,
        );
      }
      parts.push(
        `<text class="cs-txt" x="${fmt2(dp.dosTitleX)}" y="${fmt2(dp.dosTitleY)}" text-anchor="middle" font-size="${fonts.axisTitle}" font-weight="500" fill="${escapeXml(colors.textPrimary)}" transform="rotate(-90 ${fmt2(dp.dosTitleX)} ${fmt2(dp.dosTitleY)})">${renderAxisTitleContentXml(dp.dosAxisTitle, fonts.axisTitle)}</text>`,
      );
    }

    parts.push('</g>');
  }

  // Legend
  if (layout.legend.visible && layout.legend.items.length > 0) {
    const leg = layout.legend;
    const rowH = Math.max(20, Math.round(fonts.legend * 1.48));
    parts.push('<g data-panel="legend">');
    parts.push(
      `<rect x="${fmt2(leg.x)}" y="${fmt2(leg.y)}" width="${fmt2(leg.width)}" height="${fmt2(leg.height)}" rx="3" fill="${escapeXml(colors.legendBg)}" fill-opacity="0.92" stroke="${escapeXml(colors.legendBorder)}" stroke-width="1" />`,
    );
    for (let i = 0; i < leg.items.length; i++) {
      const item = leg.items[i]!;
      const cy = leg.y + 6 + (i + 0.5) * rowH;
      if (item.kind === 'swatch') {
        parts.push(
          `<rect x="${fmt2(leg.x + 10)}" y="${fmt2(cy - 5)}" width="14" height="10" rx="1.5" fill="${escapeXml(item.color)}" fill-opacity="0.72" stroke="${escapeXml(item.color)}" stroke-width="1" />`,
        );
      } else {
        if (item.showFillBacking) {
          parts.push(
            `<rect x="${fmt2(leg.x + 9)}" y="${fmt2(cy - 4)}" width="16" height="8" rx="1" fill="${escapeXml(item.color)}" fill-opacity="0.22" stroke="none" />`,
          );
        }
        const resolvedDash =
          item.strokeDasharray ?? (item.dashed ? '4 2.5' : undefined);
        const dashAttr = resolvedDash
          ? ` stroke-dasharray="${escapeXml(resolvedDash)}"`
          : '';
        parts.push(
          `<line x1="${fmt2(leg.x + 9)}" y1="${fmt2(cy)}" x2="${fmt2(leg.x + 25)}" y2="${fmt2(cy)}" stroke="${escapeXml(item.color)}" stroke-width="2.2" stroke-linecap="round"${dashAttr} />`,
        );
      }
      parts.push(
        `<text class="cs-txt" x="${fmt2(leg.x + 31)}" y="${fmt2(cy + fonts.legend * 0.35)}" font-size="${fonts.legend}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(item.label)}</text>`,
      );
    }
    parts.push('</g>');
  }

  parts.push('</svg>');
  return parts.join('\n');
}
