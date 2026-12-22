# PROJECT_STATE 歷史里程碑檢查清單歸檔 (`PROJECT_STATE_ARCHIVE.md`)

> 本檔保存自 `PROJECT_STATE.md` 瘦身遷移 (M5) 移出之已完成里程碑細部檢查清單 (`v1.0.0` ~ `v1.3.0`), 僅供歷史查考; 歷史測試規模詳見 `CHANGELOG.md` 與 git 歷史.

---

## v1.0.0 系統強化 (Phase 1~3)

- 規格書: `docs/archive/V1_0_HARDENING_SPEC.md` (稽核帳本: `docs/archive/V1_AUDIT_LEDGER.md`)
- [x] **Phase 1 (架構邊界與非同步一致性防線)**: 建立 `src/platform/` (`types.ts`, `webTypes.ts`, `webPlatform.ts`) 統一收斂剪貼簿, Blob 下載, 檔案與目錄句柄挑選器, `localStorage` 與 Service Worker 註冊橋接並新增 `tests/platform/webPlatform.test.ts`; 將 `warningBannerLogic.ts` 移入 `src/hooks/` 達成 `src/hooks/` 零匯入 `src/components/` (`A1-01`); 完整落實 `DW-01`~`DW-08` 與 `A4-01`~`A4-05` (`BatchAnalysisModal` `onOpenProjectNode` + `openNodeSeqRef`, 電子載入中止回滾與出錯清空, Write-Through 快取世代守衛, 冷啟動 `hydrate()` `importSeqRef` 防護, `ProjectFolderWatcher.stop()` 中止在途手動同步, `handleSetGroupOverride` 合併與 `handleExportSuccess` 同步更新 `editorRef.current.isDirty`, `webglcontextlost` 恢復與離屏畫布歸零, `neighborSearch` `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 病態扁平晶胞鉗制, 以及 PWA 更新 `'error'`/`'offline'` + `SKIP_WAITING`/`controllerchange` + `5000ms` 重設 + `anyTabDirty` 確認攔截與 `allowNextUnloadOnce()`).
- [x] **Phase 2 (動態分包, T1 巨型檔案拆解與渲染防線)**: `vite.config.ts` 新增 `manualChunks` 切分 9 組 vendor/領域 chunk, `src/symmetry/moyoAdapter.ts` 改採動態 `import()` 按需載入 WASM, `App.tsx` 與 `WorkspaceModalsHost.tsx` 以 `React.lazy` 延遲載入 3D/電子畫布與 10 個對話框; 拆解 `App.tsx`, `InspectorPanel`, `ProjectTreeSidebar`, `ElectronicPlotCanvas`, `ElectronicControlPanel` 與 `CrystalViewport`, 清除無用骨架檔; 7 大核心 Hooks 全面以 `useMemo` 穩定回傳參照並配合 `InspectorPanel` (5 Slices) 與 `ProjectTreeSidebar` (4 Slices) 之 `React.memo` 達成無關更新零重繪 (`A3-03`).
- [x] **Sub-phase 3A (高價值測試補齊, 圖示漂移修正與 4 份基準文件同步)**: 建立零依賴測試轉接層 `tests/helpers/deferred.ts` 與 `tests/helpers/reactHookHarness.ts` (驅動真實 React 19 `react-dom/client` + `act` 並採檔案層級 DOM shim 隔離), 新增 5 組高價值測試檔 (`tests/project/handleStorage.test.ts`, `tests/hooks/electronicWorkspaceConcurrency.test.ts`, `tests/hooks/projectWorkspaceResilience.test.ts`, `tests/hooks/workspaceMemoAndTabs.test.ts`, `tests/analysis/physicsBoundaries.test.ts`, 消解 `A5-03`); 修正 `ADR-009` 與檔案樹圖示檔名漂移 (`A4-09`, 對齊 `public/icons/app-icon-*.png`) 並同步 4 份基準文件至 `v1.0.0`.
- [x] **Sub-phase 3B (本地最終封版與雙路徑總檢)**: 同步 `package.json`, `vite.config.ts` (`__APP_VERSION__`) 與 `src/hooks/appVersionController.ts` (`FALLBACK_APP_VERSION`) 版號至 `1.0.0`, 歸檔 `V1_0_HARDENING_SPEC.md` 與 `V1_AUDIT_LEDGER.md` 至 `docs/archive/`, 完成預設 `/` 與 `VITE_BASE_PATH=/cell-studio/` 雙路徑 `npm run check`, PWA 預快取稽核與 6+2 靜態紅線掃描.

## v1.0.1 收尾微調 (Polish)

- [x] **輔助 Hook 參照穩定化與事件回呼解構依賴 (`A3-03` 補完)**: `src/hooks/useAppVersionCheck.ts`, `src/hooks/useWorkspaceModalControls.ts` 與 `src/hooks/useProjectElectronicBridge.ts` 最終回傳物件全面以 `useMemo` 穩定化; `src/App.tsx` 之 `handleRequestApplyUpdate` / `handleConfirmDiscardAndUpdate` 解構依賴穩定 `applyUpdate`, `src/components/WorkspaceModalsHost.tsx` 之 `handleCheckForUpdates` 解構依賴穩定 `checkForUpdates`, 確保 `WorkspaceBannerStack` 與 `WorkspaceModalsHost` 之 `React.memo` 實質生效.
- [x] **同幀覆寫重載防呆與 Hook 級回歸測試補齊**:
  - `tests/hooks/workspaceMemoAndTabs.test.ts` (搭配 `tests/helpers/reactHookHarness.ts` 補齊 `dataset` / `createElementNS`): 以 `React.Profiler` 掛載真實 `WorkspaceBannerStack` 與 `WorkspaceModalsHost` 進行正反對照, 同步驗證 3 組輔助 Hook 與解構回呼嚴格參照穩定.
  - `tests/hooks/projectWorkspaceResilience.test.ts`: 補齊 DW-04 `reconnectHandle()` 於等待權限授權期間遭並發新專案匯入或 `clearProject()` 取代之競態回歸測試.
  - `tests/hooks/electronicWorkspaceConcurrency.test.ts` (並於 `useElectronicWorkspace.ts` / `useProjectElectronicBridge.ts` 補上 `ignoreStoredOverride: true` 防止同幀過期 `groupOverridesRef` 回套): 補齊 DW-06 `handleSetGroupOverride` 合併既有另端覆寫與 `handleResetGroupOverride` 還原之完整 Hook 級回歸測試.
- [x] **基準文件與版號同步**: 更新 `docs/DECISIONS.md` (ADR-060, ADR-064, ADR-065) 與 `PROJECT_STATE.md`, 並同步三處版號至 `1.0.1`.

## v1.1.0 程式碼健檢, 除錯與模組化重構 (Phase 1A~6B)

- 歸檔審計報告: `docs/archive/PHASE0_AUDIT_REPORT.md`, `docs/archive/PRE_PHASE6_AUDIT_REPORT.md`
- [x] **Phase 1A / 1B (依賴解環, 跨平台收斂與死碼清除)**: 新增純型別契約 `src/platform/handleTypes.ts` 與葉節點錯誤守衛 `src/platform/handleErrors.ts`, 徹底消除 `src/platform/` 與 `src/project/` 4 檔型別循環 (全專案 0 執行期循環, 0 型別循環); 實作 `PlatformStorage` 並將 `useViewportSettings`, `useElectronicWorkspace` 與 `I18nContext` 全面收斂經 `src/platform/`; 抽出 `src/io/formatHelpers.ts` 與 `src/motion/pointerCapture.ts`; 移除 Phase 0 盤點之 11 項死碼與廢棄過渡檔.
- [x] **Phase 2A / 2B (StrictMode 修復, 非同步防線與底層解析防呆)**: 修復 `ViewportCanvas.tsx` React 19 StrictMode 相機快照遺失 (`consumedCameraForTokenRef`); 補齊全域拖放, `useSymmetryState`, `useStructureAnalysis`, `useProjectElectronicBridge`, `ImportModal`, `VectorOverlaySection`, `ElectronicExportModal` 與 `appVersionController` (`inFlightCheckPromise` 去重與 `disposed` 守衛) 非同步競態防線; 清除 React `setState` updater 內 I/O 副作用; 強化 `idbConnection.ts` 斷線自癒, `handleStorage.ts` `PERMISSION_DENIED` 分類, `zipReader.ts` (`MAX_ZIP_INFLATE_BYTES = 256 MB`), `eigenvalParser.ts` (`MAX_EIGENVAL_ENTRIES = 5_000_000`), `procarParser.ts` 與 `doscarParser.ts` 截斷檢核; 新增 `src/hooks/useCopyFeedback.ts` 與 3 支新回歸測試檔.
- [x] **Phase 3A / 3B (i18n 領域拆解, 電子繪圖幾何與面板元件模組化)**: 拆解 `src/i18n/{en,zh-TW}.ts` 為 `locales/{en,zh-TW}/` 各 7 支領域子字典; 拆解 `plotLayout.ts` 為 `plot/` 8 支無頭子模組; 拆解 `ElectronicPlotCanvas.tsx` 為 `useElectronicPlotLayout.ts` 與 `layers/` 5 支子圖層; 拆解 `AnalysisPanel.tsx` 為 `analysis/` 5 個 `React.memo` 區段子元件.
- [x] **Phase 4A / 4B (`src/project/` 四大子系統拆解)**: 將 `projectStorage.ts`, `liveFolderSync.ts`, `electronicGrouping.ts` 與 `projectScanner.ts` 拆分為 `storage/`, `sync/`, `grouping/` 與 `scanner/`, 原頂層檔保留為向後相容純門面.
- [x] **Phase 5A / 5B / 5C (四大核心 Hook 零 React 控制器重構)**: 將 `useProjectWorkspace.ts`, `useElectronicWorkspace.ts`, `useViewportSettings.ts` 與 `useStructureAnalysis.ts` 重構為 `src/hooks/{project,electronic,viewport,analysis}/` 共 20 支嚴格零 React 子模組 + Refs/Setters `runtimeCtx` + 單次 `useMemo` 穩定控制器架構.
- [x] **Phase 5.5 (Pre-Phase 6 審計收斂與橋接競態補強)**: 移除電子元件目錄 0 引用孤兒桶檔; 於 `src/platform/index.ts` 匯出單一 `PLATFORM_STORAGE_ADAPTER`; 修復 `useProjectElectronicBridge.ts` 切視圖 `openNodeSeqRef` 防晚到結構拉回 3D 與重連 `onSuperseded` 抑制 DW-04 誤報通知; `BatchAnalysisModal` 重開時同步清空 `copyError`.
- [x] **Phase 6A / 6B (`CrystalViewport` 無環拆解與基準文件歸檔)**: 將 `src/renderer/CrystalViewport.ts` 拆解為協調器 + 8 支無環 `Viewport*.ts` 子模組, 確立 `applyLightingRig` 初始化時序防護, 零 GC Scratch 池與軟體 WebGL `fenceSync` 釋放契約; 增補 `ADR-067`~`ADR-069` 並歸檔兩份審計報告.
- [x] **UX 體驗精進 (基於 `v1.1.0`)**: 專案新匯入僅於單一根資料夾列時展開根目錄; `AppHeader` 於 3D 視圖常駐 `Snapshot` 並於 `compact`/`medium` 轉為純圖標按鈕; `useTactilePress` 支援行動端可逆滑出復原與真實祖先捲動取消; `SnapshotModal` 改為開啟即自動呈現與 `140ms` 防抖 + `previewSeqRef` 即時預覽, 並新增 `1024x1024` 標準方形預設.

## v1.2.0 多專案工作區, 雙軌側欄, 唯讀檔案檢視器與能帶/DOS 多分頁 (Phase 1~5)

- 規格書: `docs/archive/V1_2_SPEC.md`
- [x] **Phase 1 (IndexedDB v3 多專案註冊表, 命名空間隔離與動態快取配額)**: 升級 `cellstudio-project-cache` 至 v3 (`projects` 註冊表, `projectId::relativePath` 命名空間鍵, 無損 v1/v2 遷移), 實作跨專案動態全域總配額與三階段 LRU 淘汰; 新增 `tests/project/cachePolicy.test.ts`.
- [x] **Phase 2 (`Overview / Files` 雙軌專案側欄與 Compact Folders 階層總覽)**: 新增 `overviewTreeBuilder.ts` 與 `ProjectOverviewTreeView.tsx`, 下線舊扁平 `ProjectElectronicGroupList.tsx`; `ProjectTreeFileView.tsx` 忠實呈現 `rawRootNodes`; 新增 `tests/project/overviewTreeBuilder.test.ts`.
- [x] **Phase 3 (內建唯讀專案文字檔檢視器與多專案切換 UI)**: 新增 `projectFileReader.ts` (`<= 2 MB` 全文, `> 2 MB` Head 128 KB / Tail 256 KB, `OUTCAR`/`OSZICAR` 預設 Tail, 零寫入快取) 與 `React.lazy` + 獨立 `ErrorBoundary` 之 `ProjectFileViewerModal.tsx` (`22px` 虛擬捲動, `Ctrl/Cmd+F`); 升級 `ProjectConnectionBar.tsx` 多專案切換與快取管理.
- [x] **Phase 4 (能帶/DOS 多分頁, 4 槽位 RAM 熱快取池與跨專案會話快照隔離)**: 新增 `electronicTabs.ts` 與 `projectWorkspaceSessions.ts`; `WorkspaceTabBar` 升級為雙視圖共用分頁列; `useElectronicWorkspace` 內建 `MAX_ELECTRONIC_HOT_CACHE = 4` 槽位 RAM LRU 熱快取池.
- [x] **Phase 5 (跨裝置整合邊界修補, 孤兒鍵清理與基準文件同步)**: 補齊切專案/清快取逐出熱池與 `selectNextFallbackProjectId`; 強化 `ProjectFileViewerModal` IME 定錨與 `ProjectConnectionBar` 觸控熱區; 清除 16 組零引用雙語鍵; 增補 `ADR-070`~`ADR-074`.
- [x] **分頁列進階升級**: `MAX_WORKSPACE_TABS` 與 `MAX_ELECTRONIC_TABS` 調升至 16; 新增 `tabGroups.ts`, `useTabDragReorder.ts` 與 `WorkspaceTabGroupMenus.tsx`; 升級 `WorkspaceTabBar.tsx` `tablist` 鍵盤導覽與 6 組雙主題群組語意變數.
- [x] **UI 修復與操作體驗強化 (5 項整合修復)**: `WorkspaceTabGroupMenus` 改採 `createPortal(..., document.body)` 頂層掛載; 移除重複 `Import` 按鈕; 精簡 `WorkspaceTabBar` 尾端操作; 修正 `useExpandingTabs` 自動捲動與補償捲動; 新增 `usePersistedSectionState.ts` 記憶手動切換區段.
- [x] **頂部列路徑雙層顯示與四級空間優先外顯**: `formatLeafStructureFolder` 與 `formatLeafGroupName` 升級為末兩層顯示; `deviceProfile.ts` `headerTier` 擴充為四級斷點 (`compact`/`narrow`/`medium`/`wide`), 維持極窄手機零溢位與雙視圖右側 `0px` 位移.

## v1.3.0 超胞能帶反折疊 (Band Unfolding, Phase 0~5)

- 規格書: `docs/archive/V1_3_SPEC.md`
- [x] **Phase 0 (架構整備)**: 建立 `feat/v1.3-band-unfolding` 分支與 `V1_3_SPEC.md`, 配置 Vite ES Module Worker (`worker: { format: 'es' }`) 與 `scripts/verify-guards.mjs` `src/workers/` 隔離守門規則.
- [x] **Phase 1 (無頭反折疊核心與幽靈態過濾)**: 實作 `src/analysis/electronic/unfolding/*` (支援 VASP `WAVECAR` `45200/45210`, `ISPIN=1/2`, `SOC`, `Gamma-only` 實半網格切片, 反轉迴圈零 3D 網格展開, M 矩陣自動偵測/反推, 前後處理 `KPOINTS` 含 `# CellStudio-Unfold v1` 註解與 Hybrid `IBZKPT` 拼接), 並於 `bandGap.ts` 加入光譜權重門檻過濾幽靈能帶.
- [x] **Phase 2 (專案 `WAVECAR` 隔離, 三源切片與 Web Worker)**: 建立 `CalculationBundle.wavecarFile` (掃描期零 `getFile()`, 不進 `bundle.files`/`rawRootNodes`/IDB `files`, 防止 `scf`/`relax` 誤升 Primary); 擴充 `openProjectBinarySource` 三源 O(1) 切片, `diffEngine.ts` `WAVECAR` 失效放行與 `electronicCacheCodec.ts` 向後相容壓縮權重快取; 實作 `bandUnfolding.worker.ts` 搭配 `unfoldingWorkerClient.ts` (零複製傳輸, 完成/取消即 `terminate()`, 無 Worker 自動降級).
- [x] **Phase 3 (100% 向量 SVG 散點與單源同構匯出)**: 實作 `plot/unfoldGeometry.ts` 量化雙弧複合 `<path>` 分桶 (`MAX_UNFOLD_PATH_BUCKETS = 56 < 60` 節點), 三色模式, `buildElectronicPlotInputsAndOptions` 單源同構驅動即時 2.5x 放大鏡與出版白底匯出, 以及 `hitTesting.ts` 幽靈能帶過濾吸附與 `PlotCrosshairHud` 單行 `P` 值顯示.
- [x] **Phase 4 (工作區整合, 雙 UI 入口與全雙語同步)**: 串接 `useElectronicWorkspace` / `electronicTabs` / IDB Cache-First 秒開與切換安全取消; 新增前處理 `UnfoldingKpointsModal` 與後處理 `ElectronicUnfoldingSection`, 並同步 `en` / `zh-TW` 各 4 支語系檔.
- [x] **Phase 5 (收尾驗證與基準文件同步)**: 補齊電子分頁切換/關閉即時中止 Worker 防跨分頁寫入回歸測試, 完成 `ARCHITECTURE.md`, `COMPONENTS.md` 與 `DECISIONS.md` (`ADR-075`~`ADR-077`) 基準文件同步.
