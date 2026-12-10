import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  appVersionController,
  type AppUpdateStatus,
  type AppVersionSnapshot,
} from './appVersionController';

export interface UseAppVersionCheckResult extends AppVersionSnapshot {
  readonly checkForUpdates: () => Promise<AppUpdateStatus>;
  readonly applyUpdate: () => Promise<void>;
  readonly dismissBanner: () => void;
}

export function useAppVersionCheck(): UseAppVersionCheckResult {
  const snapshot = useSyncExternalStore(
    appVersionController.subscribe,
    appVersionController.getSnapshot,
    appVersionController.getSnapshot,
  );

  const checkForUpdates = useCallback(() => appVersionController.checkForUpdates(), []);
  const applyUpdate = useCallback(() => appVersionController.applyUpdate(), []);
  const dismissBanner = useCallback(() => appVersionController.dismissBanner(), []);

  return useMemo<UseAppVersionCheckResult>(
    () => ({
      ...snapshot,
      checkForUpdates,
      applyUpdate,
      dismissBanner,
    }),
    [snapshot, checkForUpdates, applyUpdate, dismissBanner],
  );
}
