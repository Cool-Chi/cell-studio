# CellStudio Pre-Phase 6 最終健檢總檢核報告（唯讀審計）

- **審計日期**：2026-12-12
- **審計基準**：`v1.0.6` 現行程式碼庫（對照 `docs/PHASE0_AUDIT_REPORT.md` `v1.0.1` 基準）
- **原始碼規模**：`src/` 共 **255** 檔（Phase 0 為 179 檔），`tests/` 共 **88** 檔（66 個測試檔，582 項測試）
- **審計性質**：嚴格唯讀健檢，未改動任何既有程式碼、測試、設定或基準文檔

---

## 1. 目標達成度與 Phase 0 前後對照

### 1.1 Phase 1A–5C 拆解標的體積對照

> 判定標準：邏輯子檔 `> 550` 行標記為「略胖（需評估）」，邏輯子檔 `< 80` 行標記為「過碎」；純向後相容轉匯出門面（Facade）另行標註，不計為過度碎片化。

| Phase | 原巨檔（Phase 0 行數） | 現主檔／門面（行數） | 子目錄與子檔分布（行數） | 超 550 行 / 低 80 行檢核 |
|---|---|---:|---|---|
| 3B | `src/analysis/electronic/plotLayout.ts` (3722) | `plotLayout.ts` (314) | `src/analysis/electronic/plot/` 8 檔：`bandGeometry.ts` (663)、`scalesAndTicks.ts` (661)、`dosGeometry.ts` (612)、`types.ts` (460)、`svgSerializer.ts` (452)、`hitTesting.ts` (398)、`stageAndMagnifier.ts` (354)、`paletteAndStyle.ts` (247) | **3 檔 > 550**（`bandGeometry` 663、`scalesAndTicks` 661、`dosGeometry` 612）；0 檔 < 80 |
| 5A | `src/hooks/useProjectWorkspace.ts` (2652) | `useProjectWorkspace.ts` (396) | `src/hooks/project/` 6 檔：`projectFileAccess.ts` (504)、`projectImportFlow.ts` (491)、`projectWorkspaceHelpers.ts` (427)、`projectLifecycleFlow.ts` (399)、`projectWorkspaceTypes.ts` (362)、`projectLiveSync.ts` (236) | 全數位於 236–504 行，**健康** |
| 5B | `src/hooks/useElectronicWorkspace.ts` (2650) | `useElectronicWorkspace.ts` (371) | `src/hooks/electronic/` 6 檔：`electronicGroupLoader.ts` (495)、`electronicLoadHelpers.ts` (492)、`electronicStashParser.ts` (492)、`electronicWorkspaceTypes.ts` (476)、`electronicSessionActions.ts` (433)、`electronicPlotPrefs.ts` (431) | 全數位於 371–495 行，**健康** |
| 4A | `src/project/projectStorage.ts` (1716) | `projectStorage.ts` (74, 純門面) | `src/project/storage/` 6 檔：`idbProjectStore.ts` (536)、`idbElectronicCache.ts` (343)、`idbConnection.ts` (329)、`cachePolicy.ts` (317)、`storageTypes.ts` (233)、`memoryBackend.ts` (93) | 子檔全數位於 93–536 行；門面 74 行屬刻意相容殼層 |
| 3C | `src/components/electronic/ElectronicPlotCanvas.tsx` (1709) | `ElectronicPlotCanvas.tsx` (400) | `src/components/electronic/` 7 檔：`PlotDosSvgLayer.tsx` (371)、`useElectronicPlotLayout.ts` (334)、`PlotBandSvgLayer.tsx` (306)、`PlotSvgStage.tsx` (220)、`PlotLegendAndCursorLayer.tsx` (209)、`PlotCrosshairHud.tsx` (181)、`PlotLoupeOverlay.tsx` (56) | **1 檔 < 80**（`PlotLoupeOverlay.tsx` 56 行，單一獨立觸控筆放大鏡浮層，語意合理） |
| 4C | `src/project/electronicGrouping.ts` (1539) | `electronicGrouping.ts` (23, 純門面) | `src/project/grouping/` 5 檔：`groupAssembly.ts` (404)、`groupBuilder.ts` (343)、`stageClassifier.ts` (308)、`materialLookup.ts` (268)、`materialContainer.ts` (263) | 子檔全數位於 263–404 行，**健康**；門面 23 行屬相容殼層 |
| 3D | `src/components/AnalysisPanel.tsx` (1434) | `AnalysisPanel.tsx` (321) | `src/components/analysis/` 7 檔：`AnalysisOctahedraSection.tsx` (304)、`AnalysisBondsSection.tsx` (250)、`AnalysisReferenceSection.tsx` (223)、`AnalysisToleranceSection.tsx` (207)、`AnalysisLatticeSection.tsx` (182)、`analysisFormatters.ts` (144)、`AnalysisSectionPrimitives.tsx` (128) | 全數位於 128–304 行，**健康** |
| 3A | `src/i18n/en.ts` (1312) / `zh-TW.ts` (1297) | `en.ts` (17) / `zh-TW.ts` (18, 純門面) | `src/i18n/locales/{en,zh-TW}/` 各 7 檔：89–321 行 | 全數位於 89–321 行，**健康** |
| 5C | `src/hooks/useViewportSettings.ts` (1305) | `useViewportSettings.ts` (341) | `src/hooks/viewport/` 4 檔：`viewportActions.ts` (400)、`viewportSettingsRules.ts` (353)、`viewportColorStorage.ts` (214)、`viewportSettingsTypes.ts` (198) | 全數位於 198–400 行，**健康** |
| 4B | `src/project/liveFolderSync.ts` (1268) | `liveFolderSync.ts` (46, 純門面) | `src/project/sync/` 4 檔：`folderWatcher.ts` (557)、`activeProbe.ts` (473)、`diffEngine.ts` (329)、`syncTypes.ts` (157) | **1 檔 > 550**（`folderWatcher.ts` 557 行，僅超標 7 行，內聚狀態機無須再拆） |
| 5C | `src/hooks/useStructureAnalysis.ts` (1139) | `useStructureAnalysis.ts` (333) | `src/hooks/analysis/` 4 檔：`referenceLoader.ts` (361)、`structureAnalysisActions.ts` (248)、`structureAnalysisHelpers.ts` (236)、`structureAnalysisTypes.ts` (185) | 全數位於 185–361 行，**健康** |
| 4C | `src/project/projectScanner.ts` (1113) | `projectScanner.ts` (36, 純門面) | `src/project/scanner/` 3 檔：`directoryWalker.ts` (521)、`treeBuilder.ts` (393)、`fileClassifier.ts` (231) | 全數位於 231–521 行，**健康** |

> 附註：Phase 1 另抽出 3 個跨層共用微型輔助（`src/platform/handleErrors.ts` 43 行、`src/io/formatHelpers.ts` 40 行、`src/motion/pointerCapture.ts` 23 行），皆為解循環依賴或消除重複的刻意最小模組。

### 1.2 現行 `src/` Top 20 最大檔案

| # | 檔案路徑 | 行數 | 位元組 (KB) | 是否屬於已知待拆 / 刻意保留 |
|---:|---|---:|---:|---|
| 1 | `src/renderer/CrystalViewport.ts` | 1963 | 68.3 | **已知待拆（Phase 6 唯一目標）** |
| 2 | `src/App.tsx` | 1097 | 42.7 | 刻意保留（頂層編排殼層，單一視圖匯流排） |
| 3 | `src/hooks/useEditorSession.ts` | 992 | 32.0 | 刻意保留（單一結構編輯工作階段狀態機） |
| 4 | `src/io/cifParser.ts` | 958 | 28.1 | 刻意保留（內聚 CIF 1.1 詞法與對稱展開） |
| 5 | `src/viewer/sceneBuilder.ts` | 955 | 30.4 | 刻意保留（單一無頭 3D 場景建置管線） |
| 6 | `src/viewer/bondDetection.ts` | 945 | 28.4 | 刻意保留（三層混合化學鍵與 Boundary Mode 2 引擎） |
| 7 | `src/motion/useMagneticSheet.ts` | 922 | 29.9 | 刻意保留（內聚底部抽屜物理彈簧手勢機） |
| 8 | `src/hooks/workspaceTabs.ts` | 906 | 28.0 | 刻意保留（純 TS 多晶體分頁不可變狀態機） |
| 9 | `src/project/zipReader.ts` | 862 | 26.3 | 刻意保留（零依賴惰性 ZIP64 解析器） |
| 10 | `src/components/ExportModal.tsx` | 835 | 30.8 | 刻意保留（四格式匯出對話框） |
| 11 | `src/components/ImportModal.tsx` | 835 | 29.7 | 刻意保留（結構與專案雙模匯入對話框） |
| 12 | `src/components/BatchAnalysisModal.tsx` | 798 | 30.1 | 刻意保留（批次基準總表對話框） |
| 13 | `src/components/AppHeader.tsx` | 783 | 29.4 | 刻意保留（單列響應式頂部導覽列） |
| 14 | `src/hooks/useWorkspaceTabs.ts` | 765 | 24.3 | 刻意保留（多分頁 React 橋接 Hook） |
| 15 | `src/editor/slabBuilder.ts` | 758 | 22.3 | 刻意保留（Bezout / SO(3) 表面切層演算法） |
| 16 | `src/components/InspectorPanel.tsx` | 757 | 33.1 | 刻意保留（5-Slice `React.memo` 右側面板外殼） |
| 17 | `src/project/electronicPairing.ts` | 740 | 23.2 | 刻意保留（跨目錄能帶與 DOS 評分自動配對） |
| 18 | `src/io/projectArchive.ts` | 734 | 22.3 | 刻意保留（受 `ADR-03` 舊檔相容紅線保護） |
| 19 | `src/components/project/ProjectTreeFileView.tsx` | 694 | 29.3 | 刻意保留（專案檔案樹視圖元件） |
| 20 | `src/components/MathFormulaView.tsx` | 688 | 21.5 | 刻意保留（零依賴數學公式排版元件） |

---

## 2. Phase 2A／2B 修復存活複查（防回歸核心）

| # | 檢核項目 | 現址 `file:line` | 關鍵機制核實 | 狀態 |
|---:|---|---|---|---|
| 1 | `ViewportCanvas.tsx` StrictMode 相機還原 | `src/components/ViewportCanvas.tsx:106-109, 199, 211-227` | `consumedCameraForTokenRef` 記錄已消費 `cameraResetToken` 與相機快照；effect cleanup 重置 `lastCameraResetTokenRef` 後，StrictMode 二次掛載重播原快照而不退回預設視角。 | **完整存活** |
| 2 | `hooks/project/*` & `useProjectWorkspace.ts`（DW-04 / DW-05 / ZIP 錯誤 / StrictMode updater） | `src/hooks/project/projectLifecycleFlow.ts:77-125, 184-187, 232-235, 260-277, 345-365`<br>`src/hooks/project/projectImportFlow.ts:217-219, 268, 310, 381, 436`<br>`src/hooks/project/projectLiveSync.ts:42-50, 63-83, 207-208`<br>`src/hooks/project/projectWorkspaceHelpers.ts:382-402` | (a) `importSeqRef` 保護 `hydrateProject` 與 `reconnectHandle`（同時比對 `persistedHandleRecordRef === record`），所有匯入與 `clearProject` 皆遞增序號；(b) `stopStaleWatcher` 無條件呼叫 `watcher.stop()`；(c) ZIP 還原失敗經 `handleZipRestoreFailure` 與 `resolveZipRestoreErrorMessage` 顯式分流 `ENTRY_NOT_FOUND`/`NotFoundError` 與 `ZipReaderError`；(d) `persistUiPatch` 皆於 React `setState` updater 之外執行。 | **完整存活** |
| 3 | `hooks/electronic/*` & `useElectronicWorkspace.ts`（DW-02 / DW-03 / DW-06 / StrictMode updater） | `src/hooks/electronic/electronicGroupLoader.ts:51-73, 109-127, 185-201, 224-236, 246-249, 289-297, 349, 375-376, 395-401, 476-485`<br>`src/hooks/electronic/electronicLoadHelpers.ts:404-492`<br>`src/hooks/electronic/electronicStashParser.ts:431-462`<br>`src/hooks/electronic/electronicSessionActions.ts:374-384`<br>`src/hooks/useProjectElectronicBridge.ts:260-263, 285-288` | (a) DW-02：`AbortSignal` 貫穿 `parseProcarStream`，取消時 `restoreCommittedSessionSnapshot` 回滾，失敗時 `clearLoadedPayloadForError` 清空舊曲線；(b) DW-03：`tryReadGuardedElectronicCache` 與 `writeThroughGuardedElectronicCache` 檢查 `hasPathMutatedSince` 並於成功寫穿後 `markPathsRevalidated`；(c) DW-06：`loadOptions?.ignoreStoredOverride` 完整保留並由 bridge 傳遞；(d) `savePersistedElectronicPlotPrefs` 移至 `setPlotSettings` updater 之外執行。 | **完整存活** |
| 4 | `hooks/viewport/*` & `useViewportSettings.ts`（三層 `useMemo` / StrictMode updater / 跨分頁色盤） | `src/hooks/useViewportSettings.ts:141-207`<br>`src/hooks/viewport/viewportActions.ts:242-284, 312-323, 350-354`<br>`src/hooks/viewport/viewportSettingsRules.ts:245-253`<br>`src/hooks/workspaceTabs.ts:655-689` | (a) 三層 `useMemo` 隔離完整保留（Tier 1 `sceneSettings`/`sceneData`、Tier 2 `latticePlaneGeoKey`/`latticePlanesData`、Tier 3 `vectorFieldRenderData`）；(b) `pruneVectorFieldForStructure` 觸發之 `onInfoNotice` 與所有 `saveGlobal*` 皆於 updater 外呼叫；(c) `buildHydratedViewportSettings` 與 `syncWorkspaceColorPalette` 皆尊重 `hasCustomColorPalette` 不覆寫自訂分頁。 | **完整存活** |
| 5 | `hooks/analysis/*` & `useStructureAnalysis.ts`（外部基準載入競態） | `src/hooks/useStructureAnalysis.ts:196-250`<br>`src/hooks/analysis/referenceLoader.ts:327-361` | 外部基準載入 `useEffect` 之早退分支（`L206`, `L215`）與 cleanup（`L238-240`）皆遞增 `loadSeqRef.current += 1`；`referenceLoader.ts` 每次狀態提交前皆以 `isCurrent()` 驗序。 | **完整存活** |
| 6 | `project/storage/*` & `project/sync/*`（IDB 自癒 / DW-05 `stop()` 中止排隊 `manual`） | `src/project/storage/idbConnection.ts:101-118`<br>`src/project/sync/folderWatcher.ts:394-403, 444, 462, 488, 508`<br>`src/project/sync/activeProbe.ts:153, 171, 177, 238, 314, 360, 403, 431, 467` | (a) `idbConnection.ts` 於 `onversionchange` / `onclose` 清除 `dbPromise` 與 `cachedFileSizesByPath` 並關閉連線達成自癒；(b) `folderWatcher.stop()` 置 `stopped = true` 並清空 `pendingRequest`，所有非同步節點與 `activeProbe.ts` 均以 `isStopped()` 閘門中止。 | **完整存活** |

---

## 3. 漏網之魚與重構殘留掃描

### 3.1 重構衍生死碼與未使用轉匯出

- **全站函式／常數／類別宣告死碼**：**0 項**（Phase 0 盤點之 11 項死碼已全數清除；受 `ADR-03`、`ADR-63` 與 `src/core/` 唯讀契約保護者均已排除）。
- **殘留孤兒門面與未使用轉匯出**：

| 類型 | 位置 (`file:line`) | 未使用符號 | 說明 |
|---|---|---|---|
| 孤兒門面檔 | `src/components/electronic/index.ts:1-4` | 整檔 0 引用 | 僅轉匯出 3 個電子結構元件，全 `src/` 與 `tests/` 均直接引用具名檔案，無任何匯入者。 |
| 未使用值轉匯出 | `src/i18n/index.ts:5` | `LOCALE_STORAGE_KEY` | 僅於 `src/i18n/I18nContext.tsx` 內部使用，對外轉匯出 0 引用。 |
| 未使用值匯出 | `src/hooks/electronic/electronicPlotPrefs.ts:37` | `PLATFORM_STORAGE_ADAPTER` | 僅於同檔內部使用，0 外部匯入（且與 `viewportColorStorage.ts:21` 重複）。 |
| Phase 1–5 門面未使用純型別轉匯出 | `src/analysis/electronic/plotLayout.ts:37,38,44`<br>`src/hooks/useProjectWorkspace.ts:64`<br>`src/project/electronicGrouping.ts:13`<br>`src/project/liveFolderSync.ts:12,14`<br>`src/project/projectStorage.ts:22` | `BandCrosshairHit`, `DosCrosshairHit`, `PlotExtremumMarker`, `ProjectImportStatus`, `StageFileEvidence`, `FileSystemChangeType`, `FileSystemObserverConstructorLike`, `CachePlanTier` | 來源檔與門面檔合計皆 0 外部引用（另有 `src/components/ui/index.ts` 13 個元件 `*Props`/`*Size` 型別轉匯出，屬 UI 元件庫對外契約可保留）。 |

### 3.2 `src/platform/` 旁路與跨子目錄重複邏輯

- **`src/platform/` 旁路掃描**：**0 違規**。全 `src/` 中所有 `localStorage`、`navigator.clipboard`、`showDirectoryPicker`、`showOpenFilePicker` 存取皆 100% 收斂於 `src/platform/webPlatform.ts` 與型別檔 `src/platform/{handleTypes,webTypes}.ts`。
- **跨子目錄殘留重複邏輯**：

| 重複項目 | 位置清單 (`file:line`) | 評估 |
|---|---|---|
| CONTCAR / POSCAR 檔名判定 | `src/hooks/project/projectWorkspaceHelpers.ts:201, 214`（`isContcarFileName`/`isPoscarFileName`）vs `src/project/scanner/fileClassifier.ts:72, 85`（`isContcarName`/`isPoscarName`） | 明確重複；`src/hooks/analysis/referenceLoader.ts:3-4` 已直接自 `../../project` 匯入，建議統一改用。 |
| 瀏覽器儲存介面轉接器 | `src/hooks/electronic/electronicPlotPrefs.ts:37-41` vs `src/hooks/viewport/viewportColorStorage.ts:21-25`（兩份完全相同之 `PLATFORM_STORAGE_ADAPTER`） | 明確重複；可抽至 `src/platform/` 或共用輕量 helper。 |
| `useLatestRef` Hook | `src/hooks/useElectronicWorkspace.ts:83-87` vs `src/hooks/useViewportSettings.ts:74-78` | 5 行微型 Hook 重複定義，可選收斂。 |
| BOM 剝離 / 事件迴圈讓出 / 檔名淨化 | `stripUtf8Bom`/`stripBom` 4 處（`projectWorkspaceHelpers.ts:32`, `electronicLoadHelpers.ts:204`, `fermiAndReciprocal.ts:51`, `io/detectFormat.ts:11`）；`yieldToEventLoop` 3 處（`procarParser.ts:546`, `BatchAnalysisModal.tsx:72`, `projectWorkspaceHelpers.ts:26`）；`sanitizeFileStem`/`sanitizeFilenameBase` 3 處（`SnapshotModal.tsx:61`, `ElectronicExportModal.tsx:38`, `analysisFormatters.ts:42`） | 3–6 行微型函式且跨無頭引擎與 UI 邊界，刻意保留以避免無謂耦合。 |

### 3.3 未拆中大型檔（9 檔）深水複檢

| 檔案 | 複檢結果（非同步競態／洩漏／未捕捉 Promise／邊界） | 發現細節 (`file:line`) |
|---|---|---|
| `src/hooks/useProjectElectronicBridge.ts` | **發現 2 項輕量非同步競態** | (1) `L384-418, 435-457`：`handleOpenProjectNode` 遞增 `openNodeSeqRef`，但 `handleChangeMainView('electronic')` / `handlePlotElectronicNode` / `handleSelectElectronicGroup` 未遞增 `openNodeSeqRef`；若使用者點擊大型結構節點後立刻切至 `Band & DOS`，結構讀完後 `L407 setMainView('3d')` 會把使用者強制拉回 3D 視圖。<br>(2) `L162-174`：當 `reconnectProjectHandle()` 因 DW-04 遭併發匯入或 `clearProject` 取代而回傳 `false` 時，`L171` 仍會觸發 `onInfoNotice(t('projectTree.reconnectFailedNotice'))`，可能覆寫新專案的通知。 |
| `src/components/BatchAnalysisModal.tsx` | 1 項極輕微狀態殘留（無崩潰風險） | `L158-165, 369-371`：對話框重開重置區塊未清除 `copyError`（僅在 `useExitPresence` 150ms 退場動畫期間迅速重開時才可能短暫殘留）。 |
| `src/components/ExportModal.tsx` | 無 Bug（1 項效能備註） | `L147-247`：每次掛載與屬性變動皆同步序列化全部 4 種格式（POSCAR/CIF/XYZ/JSON）；因 `WorkspaceModalsHost.tsx:289` 採懶掛載，標準晶胞無感，僅對 `> 2000` 原子大胞略有開窗延遲。 |
| `src/App.tsx` | **通過** | 頂層編排、快捷鍵、視圖常駐與錯誤邊界正常，無事件或計時器洩漏。 |
| `src/hooks/useEditorSession.ts` | **通過** | Undo/Redo 不可變狀態機與所有編輯動作無競態、無洩漏。 |
| `src/hooks/useWorkspaceTabs.ts` & `src/hooks/workspaceTabs.ts` | **通過** | 分頁上限 12、髒分頁關閉保護、色盤同步與相機快照保存完整。 |
| `src/components/ImportModal.tsx` | **通過** | 檔案挑選、剪貼簿貼上、拖放與專案匯入 Promise 皆具 `try/catch` 與卸載保護。 |
| `src/components/InspectorPanel.tsx` | **通過** | 5-Slice `React.memo` 隔離完整，無未清理副作用。 |

---

## 4. 架構邊界、靜態紅線與分包體積實測

### 4.1 依賴圖與分層隔離矩陣

| 檢核項目 | 實測結果 |
|---|---|
| 執行期（Value）循環依賴 | **0**（TypeScript Compiler AST Tarjan SCC 全量掃描） |
| 型別與混合（Type-only + Value）循環依賴 | **0**（Phase 0 遺留之 4 檔型別 SCC 已由 `src/platform/handleTypes.ts` 徹底歸零） |
| `src/hooks/{project,electronic,viewport,analysis}/*` 零 `react` 依賴 | **通過（0 違規）** |
| `src/hooks/` 零匯入 `src/components/` | **通過（0 違規）** |
| `src/platform/` 零匯入 `src/project/` | **通過（0 違規）** |
| 無頭層（`core`/`editor`/`io`/`viewer`/`analysis/*`）零 React/Three/DOM/Node/WASM | **通過（0 違規）** |
| `src/core/` 唯讀穩定檢核 | **通過**：8 檔（`elements.ts` 87、`errors.ts` 31、`index.ts` 7、`math.ts` 284、`operations.ts` 276、`poscarParser.ts` 336、`poscarWriter.ts` 136、`types.ts` 92）與 Phase 0 基準完全一致 |

### 4.2 `npm run check` 與設計系統 6 項靜態紅線

| 項目 | 實測結果 |
|---|---|
| `tsc --noEmit` | **通過（0 errors）** |
| `vitest run` | **通過（66 test files / 582 tests passed，0 failed）** |
| `vite build` | **建置成功**（1846 modules，PWA precache 35 entries / 3763.05 KiB），**但觸發 `> 500 kB` chunk 警告** |
| 紅線 1：零 `transition-all` / `transition: all` | **0 命中** |
| 紅線 2：零 `< 13px` 文字（含電子結構 SVG `fontSize` / `font-size`） | **0 命中** |
| 紅線 3：零硬編碼 Tailwind `slate` / `sky` / `emerald` 色票 | **0 命中** |
| 紅線 4：零嵌套圓角卡片與裝飾性膠囊 | **0 命中**（全站 28 處 `rounded-full` 逐一核實均為元素色點、滑桿軌道/圓柄、放大鏡外框、拖曳把手或量測點序號） |
| 紅線 5：零 em-dash (`—`) 與帶空白 en-dash (` – `) | **0 命中** |
| 紅線 6：`<input type="file">` 零 `accept=` 與 `showOpenFilePicker` 零 `types` 過濾 | **0 命中**（`src/platform/webPlatform.ts:97-100` 僅傳 `{ id, multiple: false }`） |

### 4.3 `vite build` 分包體積與 `manualChunks` 漏網實測

| Chunk 產物 | 原始體積 (kB) | Gzip (kB) | 歸屬 / 備註 |
|---|---:|---:|---|
| `dist/assets/index-VdxZ0VIT.js` | **672.42** | **129.49** | **超標（> 500 kB）！觸發 Vite 警告** |
| `dist/assets/three-vendor-DXFFY9WS.js` | 488.63 | 122.19 | `manualChunks`: `three` |
| `dist/assets/react-vendor-B0jba-En.js` | 430.22 | 129.16 | `manualChunks`: `react` + `react-dom` |
| `dist/assets/i18n-C97kFhOt.js` | 131.92 | 40.99 | `manualChunks`: `/src/i18n/` |
| `dist/assets/crystal-core-NFa-cXDQ.js` | 103.67 | 37.46 | `manualChunks`: `core`/`io`/`viewer`/`editor` |
| `dist/assets/project-engine-DZFFY1LP.js` | 98.74 | 28.42 | `manualChunks`: `/src/project/` |
| `dist/assets/ElectronicPlotCanvas-BTSdLW8y.js` | 88.87 | 18.26 | Lazy 視圖元件 |
| `dist/assets/ViewportCanvas-Bi657S4-.js` | 76.90 | 21.17 | Lazy 3D 視口元件（含 `CrystalViewport.ts`） |
| `dist/assets/ElectronicControlPanel-Bryi72ie.js` | 69.82 | 12.36 | Lazy 電子控制面板 |
| `dist/assets/motion-Bx4pUhBp.js` | 39.52 | 12.54 | `manualChunks`: `/src/motion/` |
| `dist/assets/structure-analysis-B3F7qu2G.js` | 35.51 | 11.47 | `manualChunks`: `/src/analysis/structure/` |
| `dist/assets/ExportModal-3rMXfuPJ.js` | 30.91 | 4.86 | Lazy 對話框（其餘 9 個對話框皆 7–25 kB） |
| `dist/assets/dosGeometry-BDuW2UyR.js` / `plotLayout-DT6uTt22.js` | 17.16 / 13.29 | 6.20 / 5.64 | Lazy 繪圖共用片段 |
| `dist/assets/moyo_wasm_bg-BXmRUaB7.wasm` | 772.16 | 291.24 | WASM 二進位（非 JS chunk） |

**主包膨脹根因（`vite.config.ts:92-131`）**：
`manualChunks` 漏未配置電子結構引擎與 Phase 4–5 拆出之子目錄規則，且 `App.tsx` 靜態匯入 `useElectronicWorkspace` / `useProjectWorkspace` / `AnalysisPanel` / `ProjectTreeSidebar`，使以下目錄共 **1299.4 KB** 原始碼直接湧入首屏入口 `index-VdxZ0VIT.js`：
- `src/analysis/electronic/`（15 檔，**209.2 KB** 原始碼：`procarParser`、`doscarParser`、`eigenvalParser`、`fermiAndReciprocal` 等均已實測編入 `index-VdxZ0VIT.js`）
- `src/hooks/{electronic,project,viewport,analysis}/`（20 檔，**246.4 KB** 原始碼）
- `src/components/{analysis,project}/`（10 檔，**107.7 KB** 原始碼）

> 修正建議（極小改動）：於 `vite.config.ts:127-130` 增列 `electronic-engine`（`/src/analysis/electronic/` 與 `/src/hooks/electronic/`）及視需求補 `project-workspace`（`/src/hooks/project/` 與 `/src/components/project/`），即可在不改動任何業務程式碼前提下將 `index-*.js` 壓回 `~400–450 kB`（`< 500 kB`）。

---

## 5. Phase 6 戰前測繪（`src/renderer/CrystalViewport.ts`）與分級處置建議

### 5.1 `src/renderer/CrystalViewport.ts` 結構地圖（總行數：1963 行 / 68.3 KB）

| # | 職責區塊 | 起迄行號 | 行數 | 核心函式與職責摘要 |
|---:|---|---|---:|---|
| 1 | 匯入、公開型別契約與內部常數 | `L1–124` | 124 | `ViewportCanvasHandle`、`MeasurementOverlayItem`、`CrystalViewportCallbacks`、`CameraTransition` |
| 2 | 實例欄位與零 GC Scratch 池 | `L125–244` | 120 | WebGL/Scene、雙相機、五燈組、共用材質/幾何、三外掛圖層、可替換 Mesh、快取狀態、Scratch 向量/矩陣、指標與排程狀態 |
| 3 | 建構子與初始化管線 | `L246–402` | 157 | `WebGLRenderer`、雙相機、五燈組、共用幾何與材質、PMREM 初始/隱藏延後、三圖層實例、`OrbitControls`、DOM/Window 事件與 `ResizeObserver` |
| 4 | 光照組、Toon 貼圖與 PMREM 環境管理 | `L404–484` | 81 | `applyLightingRig`、`rebuildToonGradientTexture`、`rebuildEnvironment` |
| 5 | 外觀主題、著色樣式與外掛圖層 Setter | `L486–550, L600–665` | 131 | `setTheme`、`setShadingStyle`、`setSilhouetteOutline`、`setDepthCueing`、`setShowUnitCell`、`setShowSelectiveDynamics`、`setPolyhedraStyle`、`setLatticePlanes*`、`setVectorField`、`getMaxRenderSize`、`getViewportSize` |
| 6 | 相機投影偏移、正交/透視切換、重置與軸向過渡 | `L556–598, L667–865, L1734–1760` | 269 | `setViewportBottomInset`、`getEffectiveVisibleHeight`、`applyCameraProjection`、`getCameraState`、`setCameraState`、`setProjection`、`resetView`、`alignToAxis`、`stepCameraTransition`（含 `setSceneData`/`setMeasurementAtoms` 入口 `L765–790`） |
| 7 | 原子與化學鍵 `InstancedMesh` 及輪廓 Mesh 建置 | `L867–991` | 125 | `rebuildAtomInstancedMesh`、`rebuildAtomOutlineMesh`、`rebuildBondInstancedMesh`、`rebuildBondOutlineMesh` |
| 8 | 晶胞、Selective Dynamics 與選取/量測高亮層 | `L993–1157` | 165 | `rebuildUnitCell`、`rebuildSelectiveDynamicsMarkers`、`rebuildHighlights` |
| 9 | 動態視覺同步（Depth Fog 與像素等寬輪廓矩陣） | `L1159–1332` | 174 | `updateDepthFogRange`、`updateOutlineMatricesForCamera`、`syncDynamicVisuals` |
| 10 | 3D 量測虛線與 2D 螢幕投影標籤 | `L1334–1442` | 109 | `rebuildMeasurementLines`、`projectToLocal`、`emitMeasurementOverlays` |
| 11 | 高解析 PNG 出圖橋接 | `L1449–1490` | 42 | `captureSnapshot` 轉呼叫既已獨立之 `ViewportSnapshotExporter.ts` |
| 12 | 指標、多指觸控自癒、Raycasting 拾取與 Resize | `L1492–1623` | 132 | `handleControls*`、`handleResize`、`handleWindowBlur`、`handlePointerDown/Cancel/Up`（整合 `ViewportPicking.ts`） |
| 13 | 可見性、WebGL Context Loss / Restore 重建 | `L1625–1717` | 93 | `handleVisibilityChange`、`handlePageShow`、`isContextUnavailable`、`releaseActiveFenceSync`、`onContextLost`/`handleContextRestored` |
| 14 | 頭燈同步、軟體 WebGL `fenceSync` 節流與按需渲染迴圈 | `L1719–1846` | 128 | `syncKeyLightWithCamera`、`afterDraw`（WebGL2 `fenceSync` + 200ms timeout + 40ms cooldown）、`requestRender` |
| 15 | 完整 GPU 資源銷毀 | `L1848–1963` | 116 | `disposeGroupChildren`、`dispose` |

### 5.2 跨區塊共享關鍵欄位與 Phase 6 建議拆解藍圖

- **高耦合共享欄位**：
  - 渲染核心：`renderer`、`scene`、`isSoftwareGl`、`disposed`、`contextLost`
  - 相機與控制：`perspCamera`、`orthoCamera`、`activeCamera`、`controls`、`projection`、`orthoHalfHeight`、`viewportBottomInset`、`transition`
  - 場景與外觀狀態：`sceneData`、`bondSegments`、`theme`、`shadingStyle`、`silhouetteOutline`、`depthCueing`、`measurementAtoms`、`selectedOutlineAtoms`、`measuredOutlineAtoms`、`lastDynamicVisualSignature`、`lastOverlaySignature`
  - 共用零 GC 物件：`scratchMat4`、`scratchVecA..D`、`scratchQuat`、`scratchScale`、`scratchColor`、`scratchOutlineParams`
- **關鍵初始化順序陷阱（Phase 6 必守）**：`L320/322` 呼叫 `applyLightingRig` 早於 `L354` 建立 `polyhedraLayer`（目前靠 `L439` `this.polyhedraLayer?.markMaterialsDirty()` 防護）；拆分光照模組時必須保留可選鏈或調整建置順序。
- **克制拆解藍圖（建議 3–4 個高內聚子模組，總體零過度抽象）**：
  1. `ViewportCameraController.ts`（~280 行）：封裝雙相機、`OrbitControls`、底部 inset 投影偏移、正交/透視切換、`getCameraState`/`setCameraState`、`resetView`、`alignToAxis` 與 `stepCameraTransition`。
  2. `ViewportSceneMeshes.ts`（~420 行）：封裝原子/鍵 `InstancedMesh`、輪廓 Mesh、晶胞、Selective Dynamics 鎖定標記、選取/量測高亮與 `updateOutlineMatricesForCamera`、`updateDepthFogRange`。
  3. `ViewportMeasurementOverlay.ts`（~160 行，可選併入 `ViewportSceneMeshes` 若避免過碎）：封裝 3D 量測虛線、`projectToLocal` 與 `emitMeasurementOverlays`。
  4. `ViewportRenderLoop.ts`（~240 行）：封裝按需 `requestRender`、軟體 WebGL `fenceSync` 節流（`afterDraw`/`releaseActiveFenceSync`）、`handleVisibilityChange`/`handlePageShow`、WebGL Context Loss/Restore 閘門與 PMREM 環境重建排程。
  - 拆解後 `CrystalViewport.ts` 本體收斂為 **~380–450 行**協調器（公開 API 簽章 100% 不變，`ViewportCanvas.tsx` 零修改）。

### 5.3 總體分級處置清單

| 等級 | 編號 | 位置 (`file:line`) | 問題與處置建議 |
|---|---|---|---|
| **P0（必修）** | **P0-1** | `vite.config.ts:92-131` | `manualChunks` 遺漏 `/src/analysis/electronic/` 與 Phase 4–5 新子目錄，導致首屏入口 `index-VdxZ0VIT.js` 膨脹至 **672.42 kB**（超 `500 kB` 門檻並觸發 Vite 警告）。須補齊分包規則使主包回落至 `< 500 kB`。 |
| **P1（建議順手收斂）** | **P1-1** | `src/hooks/useProjectElectronicBridge.ts:384-418, 435-457` | `handleChangeMainView('electronic')` / `handlePlotElectronicNode` / `handleSelectElectronicGroup` 未遞增 `openNodeSeqRef`，慢速開結構節點期間切至 `Band & DOS` 會被晚到回傳拉回 3D。 |
| **P1（建議順手收斂）** | **P1-2** | `src/hooks/useProjectElectronicBridge.ts:162-174` | `reconnectProjectHandle()` 遭 DW-04 併發取代回傳 `false` 時仍觸發 `reconnectFailedNotice`，建議區分失敗與遭取代（或僅於真正失敗時提示）。 |
| **P1（建議順手收斂）** | **P1-3** | `src/components/electronic/index.ts:1-4`<br>`src/i18n/index.ts:5` | 刪除 0 引用孤兒門面檔 `src/components/electronic/index.ts`；移除 `src/i18n/index.ts` 未使用之值轉匯出 `LOCALE_STORAGE_KEY`。 |
| **P1（建議順手收斂）** | **P1-4** | `src/analysis/electronic/plotLayout.ts:37,38,44`<br>`src/hooks/useProjectWorkspace.ts:64`<br>`src/project/{electronicGrouping,liveFolderSync,projectStorage}.ts` | 清理 7 個門面與來源均 0 外部引用之純型別轉匯出。 |
| **P1（建議順手收斂）** | **P1-5** | `src/hooks/project/projectWorkspaceHelpers.ts:201,214`<br>`src/hooks/electronic/electronicPlotPrefs.ts:37-41`<br>`src/hooks/viewport/viewportColorStorage.ts:21-25` | 改用 `src/project/scanner/fileClassifier.ts` 既有的 `isContcarName`/`isPoscarName`；抽共用 `PLATFORM_STORAGE_ADAPTER` 消除兩處完全重複定義。 |
| **P1（建議順手收斂）** | **P1-6** | `src/components/BatchAnalysisModal.tsx:158-165`<br>`src/hooks/useElectronicWorkspace.ts:83`<br>`src/hooks/useViewportSettings.ts:74` | `BatchAnalysisModal` 重開時一併 `setCopyError(null)`；可選將 5 行 `useLatestRef` 共用化。 |
| **刻意不修（Pass）** | **Pass-1** | `src/App.tsx` 等 Top 20 其餘 19 檔 | 屬內聚單一職責大檔或受 `ADR-03` 保護，無 Bug 或分層違規，維持克制不為拆而拆。 |
| **刻意不修（Pass）** | **Pass-2** | `plot/{bandGeometry,scalesAndTicks,dosGeometry}.ts`、`sync/folderWatcher.ts`、`PlotLoupeOverlay.tsx`、6 個相容純門面 | `557–663` 行子檔高度內聚；`PlotLoupeOverlay.tsx` (56 行) 具獨立 DOM 浮層語意；相容門面維持既有匯入路徑零破壞。 |
| **刻意不修（Pass）** | **Pass-3** | `stripBom`、`yieldToEventLoop`、`sanitizeFilenameBase`、`ExportModal.tsx:147-247` | 微型工具跨越無頭與 UI 邊界，各自保留 3–6 行優於新增跨層依賴；`ExportModal` 已有 `useExitPresence` 懶掛載保護。 |

---

## 6. 建議執行結論

**建議先執行一個微型 Phase 5.5（單一原子微調），再進入 Phase 6（`CrystalViewport.ts` 拆解）。**
理由：本次審計確認 Phase 1A–5C 之防回歸修復（6/6）、循環依賴（0）、分層隔離（0 違規）、設計系統 6 項紅線（0 命中）與 582 項測試全數綠燈，但抓出 **1 項 P0（`vite.config.ts` `manualChunks` 漏配造成 `index-*.js` 膨脹至 672.42 kB）** 與 **2 項 `useProjectElectronicBridge.ts` 輕量競態**；以 15 分鐘微型 Phase 5.5 先將主包壓回 `< 500 kB` 並清掉 P1 殘留後，即可在零警告、零技術債狀態下專注完成最終的 Phase 6。
