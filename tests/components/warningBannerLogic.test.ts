import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_INFO_AUTO_DISMISS_MS,
  INITIAL_INFO_WARNINGS_GATE_STATE,
  buildNoticeSignature,
  createNoticeAutoDismissController,
  partitionStructureNotices,
  reduceInfoWarningsGate,
  shouldTriggerInfoWarningsBanner,
} from '../../src/components/warningBannerLogic';

describe('warningBannerLogic notice partitioning and auto-dismiss controller (M10.8.3)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('partitions CONTCAR/XYZ info-only notices separately from persistent parser warnings', () => {
    const mixed = [
      { code: 'VELOCITY_BLOCK_STRIPPED', message: 'Stripped trailing velocity block.' },
      { code: 'MISSING_ELEMENT_FALLBACK', message: 'Inferred element names from comment.' },
      { code: 'XYZ_GENERATED_BBOX', message: 'Generated bounding box.' },
    ];

    const { infoOnlyWarnings, persistentWarnings } = partitionStructureNotices(mixed);
    expect(infoOnlyWarnings.map((w) => w.code)).toEqual([
      'VELOCITY_BLOCK_STRIPPED',
      'XYZ_GENERATED_BBOX',
    ]);
    expect(persistentWarnings.map((w) => w.code)).toEqual(['MISSING_ELEMENT_FALLBACK']);
    expect(buildNoticeSignature(infoOnlyWarnings)).toBe(
      'VELOCITY_BLOCK_STRIPPED:Stripped trailing velocity block.\nXYZ_GENERATED_BBOX:Generated bounding box.',
    );
    expect(buildNoticeSignature([])).toBe('');
  });

  it('auto-dismisses after 3.5 seconds when undisturbed', () => {
    const controller = createNoticeAutoDismissController();
    const onExpire = vi.fn();

    controller.resetAndStart(DEFAULT_INFO_AUTO_DISMISS_MS, onExpire);
    vi.advanceTimersByTime(3499);
    expect(onExpire).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
    controller.clear();
  });

  it('pauses on mouse pointer enter and resumes remaining time on mouse pointer leave', () => {
    const controller = createNoticeAutoDismissController();
    const onExpire = vi.fn();

    controller.resetAndStart(3500, onExpire);
    vi.advanceTimersByTime(1500);
    controller.handlePointerEnter('mouse');
    expect(controller.isPaused()).toBe(true);

    // Staying hovered indefinitely must not expire the notice
    vi.advanceTimersByTime(10_000);
    expect(onExpire).not.toHaveBeenCalled();
    expect(controller.getRemainingMs()).toBe(2000);

    // Leaving with mouse resumes the remaining ~2000ms
    controller.handlePointerLeave('mouse');
    expect(controller.isPaused()).toBe(false);
    vi.advanceTimersByTime(1999);
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('ignores touch and pen pointer events so mobile taps never permanently stall auto-dismiss', () => {
    const controller = createNoticeAutoDismissController();
    const onExpire = vi.fn();

    controller.resetAndStart(3500, onExpire);
    vi.advanceTimersByTime(500);
    controller.handlePointerEnter('touch');
    controller.handlePointerEnter('pen');
    expect(controller.isPaused()).toBe(false);

    vi.advanceTimersByTime(3000);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('pauses on keyboard focus or expanded detail panel and resets stale locks on a new notice', () => {
    const controller = createNoticeAutoDismissController();
    const onExpireFirst = vi.fn();
    const onExpireSecond = vi.fn();

    controller.resetAndStart(3500, onExpireFirst);
    vi.advanceTimersByTime(1000);
    controller.setExpanded(true);
    controller.setFocused(true);
    expect(controller.isPaused()).toBe(true);

    vi.advanceTimersByTime(10_000);
    expect(onExpireFirst).not.toHaveBeenCalled();

    // Closing details alone still stays paused while focused
    controller.setExpanded(false);
    expect(controller.isPaused()).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(onExpireFirst).not.toHaveBeenCalled();

    // Starting a brand-new notice clears any lingering hover/focus/expanded locks
    controller.resetAndStart(3500, onExpireSecond);
    expect(controller.isPaused()).toBe(false);
    vi.advanceTimersByTime(3500);
    expect(onExpireSecond).toHaveBeenCalledTimes(1);
    expect(onExpireFirst).not.toHaveBeenCalled();
  });
});

describe('warningBannerLogic info-only notice gate (M10.8.4 CONTCAR tab/view switch fix)', () => {
  const contcarWarnings = [
    { code: 'VELOCITY_BLOCK_STRIPPED', message: 'Stripped trailing velocity block.' },
  ];
  const contcarSignature = buildNoticeSignature(contcarWarnings);

  it('starts suppressed before any fresh file load', () => {
    expect(INITIAL_INFO_WARNINGS_GATE_STATE).toEqual({
      loadNoticeKey: 0,
      eligible: false,
    });
    expect(
      shouldTriggerInfoWarningsBanner({
        signature: contcarSignature,
        suppressed: !INITIAL_INFO_WARNINGS_GATE_STATE.eligible,
      }),
    ).toBe(false);
  });

  it('enables info notices once on fresh load and keeps them suppressed across tab switch, duplicate, and close fallback', () => {
    // 1. Fresh CONTCAR load via import or project tree first open
    const afterFreshLoad = reduceInfoWarningsGate(INITIAL_INFO_WARNINGS_GATE_STATE, {
      type: 'hydrate',
      isFreshLoad: true,
    });
    expect(afterFreshLoad).toEqual({ loadNoticeKey: 1, eligible: true });
    expect(
      shouldTriggerInfoWarningsBanner({
        signature: contcarSignature,
        suppressed: !afterFreshLoad.eligible,
      }),
    ).toBe(true);

    // 2. Auto-dismiss or manual close consumes eligibility
    const afterDismiss = reduceInfoWarningsGate(afterFreshLoad, { type: 'dismiss' });
    expect(afterDismiss).toEqual({ loadNoticeKey: 1, eligible: false });

    // 3. Switching to another open CONTCAR tab (hydrate without isFreshLoad) stays suppressed
    const afterSwitchTab = reduceInfoWarningsGate(afterDismiss, { type: 'hydrate' });
    expect(afterSwitchTab).toEqual({ loadNoticeKey: 1, eligible: false });
    expect(
      shouldTriggerInfoWarningsBanner({
        signature: contcarSignature,
        suppressed: !afterSwitchTab.eligible,
      }),
    ).toBe(false);

    // 4. Duplicating an open CONTCAR tab or closing a sibling tab back to CONTCAR stays suppressed
    const afterDuplicate = reduceInfoWarningsGate(afterSwitchTab, {
      type: 'hydrate',
      isFreshLoad: false,
    });
    expect(afterDuplicate).toEqual({ loadNoticeKey: 1, eligible: false });
  });

  it('immediately suppresses an active mid-countdown notice when switching tabs or leaving 3D for Band & DOS', () => {
    const active = reduceInfoWarningsGate(INITIAL_INFO_WARNINGS_GATE_STATE, {
      type: 'fresh-load',
    });
    expect(active.eligible).toBe(true);

    // Switching tabs mid-countdown clears eligibility immediately
    const switchedMidCountdown = reduceInfoWarningsGate(active, { type: 'hydrate' });
    expect(switchedMidCountdown).toEqual({ loadNoticeKey: 1, eligible: false });

    // Leaving 3D view for Band & DOS clears eligibility so returning to 3D does not re-pop
    const reloaded = reduceInfoWarningsGate(switchedMidCountdown, { type: 'fresh-load' });
    expect(reloaded).toEqual({ loadNoticeKey: 2, eligible: true });

    const leftForElectronic = reduceInfoWarningsGate(reloaded, { type: 'leave-3d-view' });
    expect(leftForElectronic).toEqual({ loadNoticeKey: 2, eligible: false });
    expect(
      shouldTriggerInfoWarningsBanner({
        signature: contcarSignature,
        suppressed: !leftForElectronic.eligible,
      }),
    ).toBe(false);
  });

  it('re-triggers once with an incremented loadNoticeKey on explicit disk reload or replace re-import while keeping persistent warnings independent', () => {
    const firstLoad = reduceInfoWarningsGate(INITIAL_INFO_WARNINGS_GATE_STATE, {
      type: 'fresh-load',
    });
    const dismissed = reduceInfoWarningsGate(firstLoad, { type: 'dismiss' });
    const explicitReload = reduceInfoWarningsGate(dismissed, { type: 'fresh-load' });

    expect(explicitReload).toEqual({ loadNoticeKey: 2, eligible: true });
    expect(
      shouldTriggerInfoWarningsBanner({
        signature: contcarSignature,
        suppressed: !explicitReload.eligible,
      }),
    ).toBe(true);

    // Persistent warnings partition independently of the info-only gate
    const mixed = [
      ...contcarWarnings,
      { code: 'MISSING_ELEMENT_FALLBACK', message: 'Inferred element names from comment.' },
    ];
    const { persistentWarnings } = partitionStructureNotices(mixed);
    expect(persistentWarnings).toHaveLength(1);
    expect(persistentWarnings[0]?.code).toBe('MISSING_ELEMENT_FALLBACK');
  });
});
