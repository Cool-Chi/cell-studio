/**
 * Pure TypeScript headless manager for per-project isolated workspace snapshots
 * and cross-project global dirty tab tracking (v1.2 Phase 4, ADR-066, ADR-067).
 *
 * Architecture invariant: strictly zero React, DOM, Three.js, Node.js, or WASM imports.
 */
import type { ColorPaletteId, ThemeMode } from '../../viewer';
import {
  createEmptyElectronicTabsState,
  type ElectronicTabsState,
} from '../electronic/electronicTabs';
import {
  countDirtyWorkspaceTabs,
  createDefaultWorkspaceTab,
  createInitialWorkspaceTabsState,
  hasAnyDirtyTab,
  syncWorkspaceColorPalette,
  syncWorkspaceTheme,
  type WorkspaceTabsState,
} from '../workspaceTabs';

/** Memory session key reserved for unbound standalone files when no project is active. */
export const STANDALONE_PROJECT_SESSION_KEY = '__standalone__';

export type WorkspaceMainView = '3d' | 'electronic';

export interface ProjectWorkspaceSession {
  readonly projectKey: string;
  readonly tabs3D: WorkspaceTabsState;
  readonly tabsElectronic: ElectronicTabsState;
  readonly activeCanvasView: WorkspaceMainView;
}

export interface PendingRemoveProjectInfo {
  readonly projectId: string;
  readonly projectName: string;
  readonly dirtyTabCount: number;
}

export function resolveProjectSessionKey(projectId: string | null | undefined): string {
  const trimmed = typeof projectId === 'string' ? projectId.trim() : '';
  return trimmed.length > 0 ? trimmed : STANDALONE_PROJECT_SESSION_KEY;
}

/**
 * Q4 initialization policy:
 * First import or switching to a project without an in-memory session snapshot
 * initializes with a fresh default sample (`CsPbBr3`) 3D tab, 0 electronic tabs,
 * and `'3d'` main canvas view.
 */
export function createFreshProjectSession(
  projectKey: string,
  options?: {
    readonly theme?: ThemeMode;
    readonly colorPalette?: ColorPaletteId;
  },
): ProjectWorkspaceSession {
  const defaultTab = createDefaultWorkspaceTab({
    theme: options?.theme,
    colorPalette: options?.colorPalette,
  });
  return {
    projectKey: resolveProjectSessionKey(projectKey),
    tabs3D: createInitialWorkspaceTabsState(defaultTab),
    tabsElectronic: createEmptyElectronicTabsState(),
    activeCanvasView: '3d',
  };
}

export function saveProjectSession(
  sessions: ReadonlyMap<string, ProjectWorkspaceSession>,
  session: ProjectWorkspaceSession,
): Map<string, ProjectWorkspaceSession> {
  const next = new Map(sessions);
  next.set(resolveProjectSessionKey(session.projectKey), {
    ...session,
    projectKey: resolveProjectSessionKey(session.projectKey),
  });
  return next;
}

export function deleteProjectSession(
  sessions: ReadonlyMap<string, ProjectWorkspaceSession>,
  projectKey: string,
): Map<string, ProjectWorkspaceSession> {
  const resolvedKey = resolveProjectSessionKey(projectKey);
  if (!sessions.has(resolvedKey)) {
    return new Map(sessions);
  }
  const next = new Map(sessions);
  next.delete(resolvedKey);
  return next;
}

function countDirtyTabsInSession(
  session: ProjectWorkspaceSession | undefined,
  liveActive3DDirty?: boolean,
): number {
  if (!session) return 0;
  return countDirtyWorkspaceTabs(session.tabs3D, liveActive3DDirty);
}

/**
 * Deterministically resolve the next active fallback project ID after removing
 * `removedProjectId`, matching IndexedDB and memory backend `listProjects()` ordering
 * (`lastOpenedAt` desc -> `createdAt` desc -> `projectId` asc).
 */
export function selectNextFallbackProjectId(
  registeredProjects: readonly {
    readonly projectId: string;
    readonly lastOpenedAt: number;
    readonly createdAt?: number;
  }[],
  removedProjectId: string,
): string | null {
  const remaining = registeredProjects
    .filter((entry) => entry.projectId !== removedProjectId)
    .sort((a, b) => {
      if (b.lastOpenedAt !== a.lastOpenedAt) {
        return b.lastOpenedAt - a.lastOpenedAt;
      }
      const createdDiff = (b.createdAt ?? 0) - (a.createdAt ?? 0);
      if (createdDiff !== 0) {
        return createdDiff;
      }
      return a.projectId.localeCompare(b.projectId);
    });
  return remaining[0]?.projectId ?? null;
}

/**
 * Counts unsaved 3D tabs belonging to `targetProjectId`, inspecting live active tabs
 * when targeting the currently active project and stored memory snapshots otherwise.
 */
export function countDirtyTabsForProject(
  sessions: ReadonlyMap<string, ProjectWorkspaceSession>,
  targetProjectId: string,
  activeProjectKey: string,
  activeTabs3D: WorkspaceTabsState,
  liveActive3DDirty: boolean,
): number {
  const targetKey = resolveProjectSessionKey(targetProjectId);
  const currentKey = resolveProjectSessionKey(activeProjectKey);
  if (targetKey === currentKey) {
    return countDirtyWorkspaceTabs(activeTabs3D, liveActive3DDirty);
  }
  return countDirtyTabsInSession(sessions.get(targetKey));
}

/**
 * Returns `true` if ANY background project session (including `'__standalone__'`)
 * currently holds an unsaved 3D tab.
 */
export function hasBackgroundDirtyTabs(
  sessions: ReadonlyMap<string, ProjectWorkspaceSession>,
  activeProjectKey: string,
): boolean {
  const currentKey = resolveProjectSessionKey(activeProjectKey);
  for (const [key, session] of sessions.entries()) {
    if (key === currentKey) continue;
    if (hasAnyDirtyTab(session.tabs3D)) {
      return true;
    }
  }
  return false;
}

/**
 * Cross-project global dirty aggregator (ADR-066): scans both the live active
 * workspace and all in-memory background project snapshots to guard `beforeunload`
 * and PWA updates.
 */
export function hasGlobalAnyDirtyTab(
  sessions: ReadonlyMap<string, ProjectWorkspaceSession>,
  activeProjectKey: string,
  activeTabs3D: WorkspaceTabsState,
  liveActive3DDirty: boolean,
): boolean {
  if (hasAnyDirtyTab(activeTabs3D, liveActive3DDirty)) {
    return true;
  }
  return hasBackgroundDirtyTabs(sessions, activeProjectKey);
}

export function syncThemeAcrossProjectSessions(
  sessions: ReadonlyMap<string, ProjectWorkspaceSession>,
  theme: ThemeMode,
  excludeProjectKey?: string,
): Map<string, ProjectWorkspaceSession> {
  const excluded =
    excludeProjectKey !== undefined ? resolveProjectSessionKey(excludeProjectKey) : null;
  const next = new Map<string, ProjectWorkspaceSession>();
  for (const [key, session] of sessions.entries()) {
    if (excluded !== null && key === excluded) {
      next.set(key, session);
      continue;
    }
    const nextTabs3D = syncWorkspaceTheme(session.tabs3D, theme);
    next.set(
      key,
      nextTabs3D === session.tabs3D ? session : { ...session, tabs3D: nextTabs3D },
    );
  }
  return next;
}

export function syncColorPaletteAcrossProjectSessions(
  sessions: ReadonlyMap<string, ProjectWorkspaceSession>,
  palette: ColorPaletteId,
  excludeProjectKey?: string,
): Map<string, ProjectWorkspaceSession> {
  const excluded =
    excludeProjectKey !== undefined ? resolveProjectSessionKey(excludeProjectKey) : null;
  const next = new Map<string, ProjectWorkspaceSession>();
  for (const [key, session] of sessions.entries()) {
    if (excluded !== null && key === excluded) {
      next.set(key, session);
      continue;
    }
    const nextTabs3D = syncWorkspaceColorPalette(session.tabs3D, palette);
    next.set(
      key,
      nextTabs3D === session.tabs3D ? session : { ...session, tabs3D: nextTabs3D },
    );
  }
  return next;
}
