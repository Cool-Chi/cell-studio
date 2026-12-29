import { describe, expect, it } from 'vitest';
import {
  DEFAULT_3D_IMAGE_EXPORT_PRESET,
  DEFAULT_ELECTRONIC_IMAGE_EXPORT_PRESET,
  resolveExportDimensions,
  type ImageExportAspectRatio,
  type ImageExportResolutionTier,
} from '../../src/io';

describe('Shared image export presets and dimension resolver (Phase 1 Task 3)', () => {
  it('resolves exact pixel dimensions for all 4 aspect ratios x 3 resolution tiers', () => {
    const expectedTable: ReadonlyArray<{
      readonly aspectRatio: Exclude<ImageExportAspectRatio, 'custom'>;
      readonly resolutionTier: Exclude<ImageExportResolutionTier, 'custom'>;
      readonly width: number;
      readonly height: number;
    }> = [
      { aspectRatio: '1:1', resolutionTier: 'low', width: 800, height: 800 },
      { aspectRatio: '1:1', resolutionTier: 'medium', width: 1600, height: 1600 },
      { aspectRatio: '1:1', resolutionTier: 'high', width: 3200, height: 3200 },
      { aspectRatio: '16:9', resolutionTier: 'low', width: 960, height: 540 },
      { aspectRatio: '16:9', resolutionTier: 'medium', width: 1920, height: 1080 },
      { aspectRatio: '16:9', resolutionTier: 'high', width: 3840, height: 2160 },
      { aspectRatio: '4:3', resolutionTier: 'low', width: 800, height: 600 },
      { aspectRatio: '4:3', resolutionTier: 'medium', width: 1600, height: 1200 },
      { aspectRatio: '4:3', resolutionTier: 'high', width: 3200, height: 2400 },
      { aspectRatio: '3:2', resolutionTier: 'low', width: 900, height: 600 },
      { aspectRatio: '3:2', resolutionTier: 'medium', width: 1800, height: 1200 },
      { aspectRatio: '3:2', resolutionTier: 'high', width: 3600, height: 2400 },
    ];

    for (const row of expectedTable) {
      const resolved = resolveExportDimensions({
        aspectRatio: row.aspectRatio,
        resolutionTier: row.resolutionTier,
      });
      expect(resolved).toEqual({
        width: row.width,
        height: row.height,
        wasClampedToMaxEdge: false,
      });
    }
  });

  it('clamps custom dimensions safely against NaN, zero, negatives, floats, and extremes', () => {
    expect(
      resolveExportDimensions({
        aspectRatio: 'custom',
        resolutionTier: 'custom',
        customWidth: 1440.6,
        customHeight: 900.2,
      }),
    ).toEqual({
      width: 1441,
      height: 900,
      wasClampedToMaxEdge: false,
    });

    // NaN / 0 / negative fall back to safe positive integers
    expect(
      resolveExportDimensions({
        aspectRatio: 'custom',
        resolutionTier: 'custom',
        customWidth: Number.NaN,
        customHeight: -500,
      }),
    ).toEqual({
      width: 800,
      height: 800,
      wasClampedToMaxEdge: false,
    });

    expect(
      resolveExportDimensions({
        aspectRatio: '16:9',
        resolutionTier: 'custom',
        customWidth: 0,
        customHeight: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({
      width: 960,
      height: 540,
      wasClampedToMaxEdge: false,
    });

    // Lower and upper custom bounds
    expect(
      resolveExportDimensions({
        aspectRatio: 'custom',
        resolutionTier: 'custom',
        customWidth: 12,
        customHeight: 99999,
      }),
    ).toEqual({
      width: 64,
      height: 16384,
      wasClampedToMaxEdge: false,
    });
  });

  it('proportionally clamps output dimensions to optional maxEdge while preserving aspect ratio', () => {
    // 16:9 high (3840x2160) downscaled to maxEdge 2048 -> 2048x1152
    const downscaledWide = resolveExportDimensions({
      aspectRatio: '16:9',
      resolutionTier: 'high',
      maxEdge: 2048,
    });
    expect(downscaledWide).toEqual({
      width: 2048,
      height: 1152,
      wasClampedToMaxEdge: true,
    });
    expect(downscaledWide.width / downscaledWide.height).toBeCloseTo(16 / 9, 3);

    // Portrait custom 1000x4000 clamped to maxEdge 2000 -> 500x2000
    const downscaledTall = resolveExportDimensions({
      aspectRatio: 'custom',
      resolutionTier: 'custom',
      customWidth: 1000,
      customHeight: 4000,
      maxEdge: 2000,
    });
    expect(downscaledTall).toEqual({
      width: 500,
      height: 2000,
      wasClampedToMaxEdge: true,
    });

    // Already within maxEdge -> untouched
    const withinLimit = resolveExportDimensions({
      aspectRatio: '4:3',
      resolutionTier: 'medium',
      maxEdge: 2048,
    });
    expect(withinLimit).toEqual({
      width: 1600,
      height: 1200,
      wasClampedToMaxEdge: false,
    });
  });

  it('exports expected 3D (1:1 low png) and electronic (16:9 low png) default presets', () => {
    expect(DEFAULT_3D_IMAGE_EXPORT_PRESET).toEqual({
      aspectRatio: '1:1',
      resolutionTier: 'low',
      format: 'png',
    });
    expect(resolveExportDimensions(DEFAULT_3D_IMAGE_EXPORT_PRESET)).toEqual({
      width: 800,
      height: 800,
      wasClampedToMaxEdge: false,
    });

    expect(DEFAULT_ELECTRONIC_IMAGE_EXPORT_PRESET).toEqual({
      aspectRatio: '16:9',
      resolutionTier: 'low',
      format: 'png',
    });
    expect(resolveExportDimensions(DEFAULT_ELECTRONIC_IMAGE_EXPORT_PRESET)).toEqual({
      width: 960,
      height: 540,
      wasClampedToMaxEdge: false,
    });
  });
});
