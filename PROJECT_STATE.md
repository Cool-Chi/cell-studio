# PROJECT_STATE.md: CellStudio

- **專案名稱**：CellStudio（Repo：`cell-studio`）
- **目前版本**：`v1.3.0`（尚未打標推送，待基準文檔遷移與發版前內容調整完成後正式發布）
- **當前階段**：`v1.3.0` Phase 0 至 Phase 5 與第二輪治理工具升級已完成並併入 `main`（分支 `feat/v1.3-band-unfolding` 凍結保留，待基準文檔遷移與正式發版）
- **現行實測基準（易變統計數字唯一彙整處，其餘文件僅引用此處）**：`src/` **284 檔**、`tests/` **109 檔**（`vitest run` **87 個測試檔、763 項測試**全數通過，`npm run guard` 0 違規 / 0 循環依賴，主包 `< 500 kB` 且 0 警告）
- **最後更新**：2026-12-17

---

## 1. 已定案之技術與架構決策
- **跨平台架構**：純前端 Web App + PWA（TypeScript + Vite + React 19 + Three.js + Tailwind CSS v4 + `vite-plugin-pwa`），透過 `src/platform/`（`handleTypes.ts`、`handleErrors.ts`、`types.ts`、`webTypes.ts`、`webPlatform.ts`、`index.ts`）統一收斂全站剪貼簿、Blob 下載、檔案／目錄句柄挑選器與 `PlatformStorage`（`PLATFORM_STORAGE_ADAPTER`），預留未來桌面封裝（如 Tauri）之替換邊界。
- **分層隔離與零循環依賴**：`src/core/`、`src/viewer/`、`src/editor/`、`src/io/`、`src/analysis/`、`src/platform/`（僅 `webPlatform.ts` 接觸 Web 宿主 API，零反向匯入 `src/project/`）與 `src/project/` 純無頭模組零 React/Three.js/DOM/Node/WASM 依賴；`src/hooks/` 嚴格零匯入 `src/components/`，其下 `project/`、`electronic/`、`viewport/`、`analysis/` 23 支控制器子模組嚴格零 React 依賴；全專案維持 0 執行期循環依賴與 0 型別循環依賴；所有 `@spglib/moyo-wasm` 呼叫隔離於 `src/symmetry/` 並採動態按需載入；`src/motion/` 僅透過 DOM `ref` 操作合成層屬性且零 React re-render。
- **數學慣例**：全面採用 VASP 列向量慣例（$\mathbf{r} = \mathbf{f}\mathbf{A}$），非正交晶胞一律以自適應 MIC（$\ge 27$ 影像）搜尋，定量分析層獨立採用動態格層 Periodic Image Shell Search（含 `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 病態晶胞防護）。
- **對稱性引擎**：整合 `@spglib/moyo-wasm` v0.22.3（`moyo_wasm_bg.wasm` 由 PWA Workbox 預快取以支援完全離線運作）。

---

## 2. 里程碑路線圖（Roadmap）

### 歷史里程碑總覽（`M1`–`M10.8.4`，`v0.1.0`–`v0.13.3`，詳細規格已封存於 `docs/archive/`）

| 里程碑 | 版本 | 歸檔規格書 | 核心交付摘要 | 測試規模 |
|---|---|---|---|---|
| **M1** | `v0.1.0` | `docs/archive/M1_SPEC.md` | 無頭核心引擎：`core/`（VASP 4/5 解析與 LF 匯出、自適應 MIC、操作與 $3\times 3$ 擴胞） | 4 檔 / 75 案例 |
| **M2** | `v0.2.0` | `docs/archive/M2_SPEC.md` | 跨平台 3D 檢視器＋PWA：`CrystalViewport`、`AxisGizmo`、Cell List 成鍵與量測 | - |
| **M3** | `v0.3.0` | `docs/archive/M3_SPEC.md` | 圖形化互動編輯器：50 步不可變 Undo/Redo、批次選取、SD 旗標、Export/POTCAR 警告 | - |
| **M4** | `v0.4.0` | `docs/archive/M4_SPEC.md` | 配位多面體（3D 凸包＋雙通道透明）、`@spglib/moyo-wasm` 對稱性分析與 4K PNG 出圖 | 14 檔 / 140 案例 |
| **M5** | `v0.5.0` | `docs/archive/M5_SPEC.md` | 多格式互通（CIF 1.1 / XYZ / `.cellstudio.json`）與相機狀態序列化 | 18 檔 / 161 案例 |
| **M6** | `v0.6.0` | `docs/archive/M6_SPEC.md` | `(hkl)` 密勒晶面、`(hkl)` 表面切層（對齊 $+z$）與 3D 向量場圖層 | 21 檔 / 179 案例 |
| **M7** | `v0.7.0` | `docs/archive/M7_SPEC.md` | 前端設計系統（Porcelain/Obsidian Token、原語元件）、Hooks 拆解與 GitHub Pages 子路徑 PWA | 21 檔 / 179 案例 |
| **i18n & Docs** | `v0.8.0` | - | 零依賴 `en` / `zh-TW` 雙語字典、4 份基準文檔體系與 `AGENTS.md` 路由表 | 22 檔 / 186 案例 |
| **M8** | `v0.9.0` | `docs/archive/M8_SPEC.md` | 行動裝置體驗與多晶體分頁工作區（共用單一 WebGL Context、三段抽屜與觸控拾取） | - |
| **M8.5** | `v0.9.7` | `docs/archive/M8_5_SPEC.md` | 零 Re-render 物理微動效層（`src/motion/`：阻尼彈簧、液態指示條、圓形主題擴散、磁吸抽屜） | 27 檔 / 235 案例 |
| **M9** | `v0.10.x` | `docs/archive/M9_SPEC.md` | 定量晶體結構分析（$a_{\text{pc}}$、Shannon $t/\mu$、$D/\sigma^2/\phi$）、12 分頁上限與批次基準總表 | 31 檔 / 255 案例 |
| **M9.5** | `v0.10.x` | `docs/archive/M9_5_SPEC.md` | 視覺渲染升級（4 著色風格、描邊、景深霧）、三套色盤與三層元素配色、多面體優先模式 | 34 檔 / 277 案例 |
| **M9.7** | `v0.10.x` | `docs/archive/M9_7_SPEC.md` | 專案檔案樹、零依賴惰性 ZIP（`ZIP64`）、IndexedDB 快取與突破 12 分頁批次分析 | 37 檔 / 304 案例 |
| **M9.9** | `v0.10.9` | `docs/archive/M9_9_SPEC.md` | 三層混合化學鍵引擎（Cordero/Shannon/ECoN）、Boundary Mode 2、3D 分段虛線鍵與規則表 UI | 38 檔 / 329 案例 |
| **M10** | `v0.11.0` | `docs/archive/M10_SPEC.md` | VASP 能帶與 DOS 無頭解析（串流 `PROCAR`）＋期刊級 SVG/300–600 DPI PNG 繪圖工作區 | 45 檔 / 370 案例 |
| **M10.5–10.5.2** | `v0.11.5–11.6` | `docs/archive/M10_5_SPEC.md` | 階段語意電子群組、原生句柄持久化與 `handle-lazy`、IndexedDB v2 二進位快取、雙引擎動態同步 | 49 檔 / 406 案例 |
| **M10.7** | `v0.12.4` | `docs/archive/M10_7_SPEC.md` | 雙視圖統一、Zen 模式、`2.5x` 向量放大鏡、左滑關閉抽屜手勢、分層 `ErrorBoundary` 與 i18n Phase 3 | 51 檔 / 438 案例 |
| **M10.8** | `v0.13.0` | `docs/archive/M10_8_SPEC.md` | 雙軸 `DeviceProfile`（桌面／平板／觸控筆／行動四態面板）、`>= 36px` 觸控熱區與多指自癒 | 55 檔 / 473 案例 |
| **M10.8.1** | `v0.13.1` | - | 固定側欄平滑滑動、`[-8, +8]` eV 能量視窗、真實串流進度與原生句柄 Write-Through 電子快取秒開 | 55 檔 / 481 案例 |
| **M10.8.2** | `v0.13.2` | - | 單一雙向智慧 `[3D \| Band & DOS]` 切換、單擊直接開固定分頁、頂列原地進度條與 DOS 軸預設 `120` | 55 檔 / 485 案例 |
| **M10.8.3** | `v0.13.2` | - | 多面體樣式自動啟用／收回、PWA `prompt` 更新檢測、全域色盤跨分頁選擇性同步與通知自動淡出 | 57 檔 / 503 案例 |
| **M10.8.4** | `v0.13.3` | - | 分離 `CONTCAR` 首次載入與切分頁資訊提示閘門、移除電子面板冗餘群組下拉與回退版號對齊 | 57 檔 / 507 案例 |

### v1.0.0 系統強化：跨平台抽象、非同步一致性、動態分包、模組拆解與高價值測試（v1.0.0 Hardening Phase 1 / Phase 2 / Phase 3）`[已完成 · v1.0.0]`
- 規格書：`docs/archive/V1_0_HARDENING_SPEC.md`（稽核帳本：`docs/archive/V1_AUDIT_LEDGER.md`）
- [x] **Phase 1（架構邊界與非同步一致性防線）**：建立 `src/platform/`（`types.ts`、`webTypes.ts`、`webPlatform.ts`）統一收斂剪貼簿、Blob 下載、檔案與目錄句柄挑選器、`localStorage` 與 Service Worker 註冊橋接並新增 `tests/platform/webPlatform.test.ts`；將 `warningBannerLogic.ts` 移入 `src/hooks/` 達成 `src/hooks/` 零匯入 `src/components/`（`A1-01`）；完整落實 `DW-01`–`DW-08` 與 `A4-01`–`A4-05`（`BatchAnalysisModal` `onOpenProjectNode`＋`openNodeSeqRef`、電子載入中止回滾與出錯清空、Write-Through 快取世代守衛、冷啟動 `hydrate()` `importSeqRef` 防護、`ProjectFolderWatcher.stop()` 中止在途手動同步、`handleSetGroupOverride` 合併與 `handleExportSuccess` 同步更新 `editorRef.current.isDirty`、`webglcontextlost` 恢復與離屏畫布歸零、`neighborSearch` `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 病態扁平晶胞鉗制，以及 PWA 更新 `'error'`/`'offline'`＋`SKIP_WAITING`/`controllerchange`＋`5000ms` 重設＋`anyTabDirty` 確認攔截與 `allowNextUnloadOnce()`）
- [x] **Phase 2（動態分包、T1 巨型檔案拆解與渲染防線）**：`vite.config.ts` 新增 `manualChunks` 切分 9 組 vendor／領域 chunk、`src/symmetry/moyoAdapter.ts` 改採動態 `import()` 按需載入 WASM、`App.tsx` 與 `WorkspaceModalsHost.tsx` 以 `React.lazy` 延遲載入 3D／電子畫布與 10 個對話框；拆解 `App.tsx`、`InspectorPanel`、`ProjectTreeSidebar`、`ElectronicPlotCanvas`、`ElectronicControlPanel` 與 `CrystalViewport`（新增 `RightPanelShell`、`WorkspaceBannerStack`、`WorkspaceModalsHost`、`useWorkspacePanelSlices`、`useWorkspaceChromeLayout`、`useWorkspaceModalControls`、`useProjectElectronicBridge`、`project/*`、`electronic/sections/*`、`ElectronicCanvasTopBar`、`ElectronicEmptyState`、`usePlotMobileFlip`、`usePlotPointerLoupe`、`ViewportMaterials`、`ViewportSnapshotExporter`、`ViewportPicking`），清除無用骨架檔；7 大核心 Hooks 全面以 `useMemo` 穩定回傳參照並配合 `InspectorPanel`（5 Slices）與 `ProjectTreeSidebar`（4 Slices）之 `React.memo` 達成無關更新零重繪（`A3-03`）
- [x] **Sub-phase 3A(高價值測試補齊,圖示漂移修正與 4 份基準文檔同步)**:建立零依賴測試轉接層 `tests/helpers/deferred.ts` 與 `tests/helpers/reactHookHarness.ts`(驅動真實 React 19 `react-dom/client` + `act` 並採檔案層級 DOM shim 隔離),新增 5 組高價值測試檔(`tests/project/handleStorage.test.ts`,`tests/hooks/electronicWorkspaceConcurrency.test.ts`,`tests/hooks/projectWorkspaceResilience.test.ts`,`tests/hooks/workspaceMemoAndTabs.test.ts`,`tests/analysis/physicsBoundaries.test.ts`,共 +20 項真實交錯／物理邊界測試,消解 `A5-03`);修正 `ADR-009` 與檔案樹圖示檔名漂移(`A4-09`,對齊 `public/icons/app-icon-*.png`)並同步 4 份基準文檔至 `v1.0.0`(零修改 `src/` 與版號設定檔)
- [x] **Sub-phase 3B（本地最終封版與雙路徑總檢）**：同步 `package.json`、`vite.config.ts`（`__APP_VERSION__`）與 `src/hooks/appVersionController.ts`（`FALLBACK_APP_VERSION`）版號至 `1.0.0`（含版本斷言測試），歸檔 `V1_0_HARDENING_SPEC.md` 與 `V1_AUDIT_LEDGER.md` 至 `docs/archive/`，完成預設 `/` 與 `VITE_BASE_PATH=/cell-studio/` 雙路徑 `npm run check`、PWA 預快取稽核與 6+2 靜態紅線掃描
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）雙路徑 100% 通過（**63 個測試檔、542 項測試**全數通過，設計系統 6 項靜態掃描與架構分層隔離掃描皆 0 違規）

### v1.0.1 收尾微調：輔助 Hook 參照穩定化、真實元件重繪探針與 DW-04／DW-06 回歸補強（v1.0.1 Polish）`[已完成]`
- [x] **輔助 Hook 參照穩定化與事件回呼解構依賴（`A3-03` 補完）**：`src/hooks/useAppVersionCheck.ts`、`src/hooks/useWorkspaceModalControls.ts` 與 `src/hooks/useProjectElectronicBridge.ts` 最終回傳物件全面以 `useMemo` 穩定化；`src/App.tsx` 之 `handleRequestApplyUpdate` / `handleConfirmDiscardAndUpdate` 解構依賴穩定 `applyUpdate`，`src/components/WorkspaceModalsHost.tsx` 之 `handleCheckForUpdates` 解構依賴穩定 `checkForUpdates`，確保 `WorkspaceBannerStack` 與 `WorkspaceModalsHost` 之 `React.memo` 實質生效
- [x] **同幀覆寫重載防呆與 Hook 級回歸測試補齊（維持 63 測試檔，+3 項測試）**：
  - `tests/hooks/workspaceMemoAndTabs.test.ts`（搭配 `tests/helpers/reactHookHarness.ts` 補齊 `dataset` / `createElementNS`）：以 `React.Profiler` 掛載真實 `WorkspaceBannerStack` 與 `WorkspaceModalsHost` 進行正反對照（無關更新 0 次冗餘重繪、目標屬性變更精準 +1 次重繪），同步驗證 3 組輔助 Hook 與解構回呼嚴格參照穩定
  - `tests/hooks/projectWorkspaceResilience.test.ts`：補齊 DW-04 `reconnectHandle()` 於等待權限授權期間遭並發新專案匯入或 `clearProject()` 取代之競態回歸測試
  - `tests/hooks/electronicWorkspaceConcurrency.test.ts`（並於 `useElectronicWorkspace.ts` / `useProjectElectronicBridge.ts` 補上 `ignoreStoredOverride: true` 防止同幀過期 `groupOverridesRef` 回套）：補齊 DW-06 `handleSetGroupOverride` 合併既有另端覆寫與 `handleResetGroupOverride` 還原之完整 Hook 級回歸測試
- [x] **基準文檔與版號同步**:更新 `docs/DECISIONS.md`(ADR-060 補註回退版號已隨 `v1.0.x` 發行版號對齊;ADR-064 補註三組輔助 Hook 與解構回呼穩定化;ADR-065 補註 `reconnectHandle()` 競態與 `ignoreStoredOverride` 同幀防護)與 `PROJECT_STATE.md`,並同步 `package.json`,`vite.config.ts`(`__APP_VERSION__`)與 `src/hooks/appVersionController.ts`(`FALLBACK_APP_VERSION`)版號至 `1.0.1`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）預設 `/` 與 `VITE_BASE_PATH=/cell-studio/` 雙路徑 100% 通過（**63 個測試檔、545 項測試**全數通過，設計系統 6 項靜態掃描 0 違規）

### `v1.0.*`–`v1.1.0` 程式碼健檢、除錯與模組化重構（Phase 1A–6B）`[已完成 · 已於 v1.1.0 正式封版]`
- 歸檔審計報告：`docs/archive/PHASE0_AUDIT_REPORT.md`（Phase 0 唯讀盤點基準）、`docs/archive/PRE_PHASE6_AUDIT_REPORT.md`（Pre-Phase 6 總檢核與戰前測繪）
- [x] **Phase 1A / 1B（依賴解環、跨平台收斂與死碼清除）**：新增純型別契約 `src/platform/handleTypes.ts` 與葉節點錯誤守衛 `src/platform/handleErrors.ts`，徹底消除 `src/platform/` ↔ `src/project/` 4 檔型別循環（全專案 0 執行期循環、0 型別循環）；實作 `PlatformStorage` 並將 `useViewportSettings`、`useElectronicWorkspace` 與 `I18nContext` 全面收斂經 `src/platform/`；抽出 `src/io/formatHelpers.ts` 與 `src/motion/pointerCapture.ts` 消除重複邏輯；移除 Phase 0 盤點之 11 項死碼、廢棄元件桶檔、元件層舊過渡轉匯出檔與廢棄空佔位元件
- [x] **Phase 2A / 2B（StrictMode 修復、非同步防線與底層解析防呆）**：修復 `ViewportCanvas.tsx` React 19 StrictMode 相機快照遺失（`consumedCameraForTokenRef`）；補齊全域拖放、`useSymmetryState`、`useStructureAnalysis` 外部基準 `useEffect` cleanup、`useProjectElectronicBridge` 重載、`ImportModal`、`VectorOverlaySection`、`ElectronicExportModal` 與 `appVersionController`（`inFlightCheckPromise` 去重與全路徑 `disposed` 守衛）非同步競態防線；清除 React `setState` updater 內 IndexedDB／`localStorage`／通知副作用；強化 `idbConnection.ts` `onversionchange`/`onclose` 斷線自癒、`handleStorage.ts` `PERMISSION_DENIED` 分類、`zipReader.ts`（`MAX_ZIP_INFLATE_BYTES = 256 MB`）、`eigenvalParser.ts`（`MAX_EIGENVAL_ENTRIES = 5_000_000`）、`procarParser.ts`（`MAX_PROCAR_*` 上限）與 `doscarParser.ts` 截斷檢核；新增共用 `src/hooks/useCopyFeedback.ts` 與 3 支新回歸測試檔（`phase2aComponentGuards`、`phase2aHookGuards`、`useCopyFeedback`）
- [x] **Phase 3A / 3B（i18n 領域拆解、電子繪圖幾何與面板元件模組化）**：將 `src/i18n/{en,zh-TW}.ts` 拆為 `locales/{en,zh-TW}/` 各 7 支領域子字典（`common`、`viewer`、`analysis`、`electronic`、`project`、`modals`、`runtime`）並維持門面聚合；將 `src/analysis/electronic/plotLayout.ts`（3722 行）拆為 `plot/` 8 支無頭子模組（門面收斂至 315 行）；將 `ElectronicPlotCanvas.tsx`（1709 行）拆為 `useElectronicPlotLayout.ts` 與 `layers/` 5 支子圖層（主元件收斂至 401 行）；將 `AnalysisPanel.tsx`（1434 行）拆為 `analysis/` 5 個 `React.memo` 區段子元件＋`AnalysisSectionPrimitives.tsx`＋`analysisFormatters.ts`（主元件收斂至 322 行）
- [x] **Phase 4A / 4B（`src/project/` 四大子系統拆解）**：將 `projectStorage.ts`（1716 行）、`liveFolderSync.ts`（1268 行）、`electronicGrouping.ts`（1539 行）與 `projectScanner.ts`（1113 行）拆分為 `storage/`（6 檔）、`sync/`（4 檔）、`grouping/`（5 檔）與 `scanner/`（3 檔），原頂層檔保留為向後相容純門面，明確區隔純無頭模組與 IDB／FS 宿主邊界
- [x] **Phase 5A / 5B / 5C（四大核心 Hook 零 React 控制器重構）**：將 `useProjectWorkspace.ts`（2652 行）、`useElectronicWorkspace.ts`（2650 行）、`useViewportSettings.ts`（1305 行）與 `useStructureAnalysis.ts`（1139 行）重構為 `src/hooks/{project,electronic,viewport,analysis}/` 共 20 支嚴格零 React 子模組＋Refs/Setters `runtimeCtx`＋單次 `useMemo` 穩定控制器架構（4 支頂層 Hook 全數收斂至 334–396 行）
- [x] **Phase 5.5（Pre-Phase 6 審計收斂與橋接競態補強）**：移除電子元件目錄 0 引用孤兒桶檔與未使用轉匯出；於 `src/platform/index.ts` 匯出單一 `PLATFORM_STORAGE_ADAPTER` 並統一檔名分類引用；修復 `useProjectElectronicBridge.ts` 切視圖 `openNodeSeqRef` 防晚到結構拉回 3D 與重連 `onSuperseded` 抑制 DW-04 誤報通知；`BatchAnalysisModal` 重開時同步清空 `copyError`
- [x] **Phase 6A / 6B(`CrystalViewport` 無環拆解與 4 份基準文檔全面同步歸檔)**:將 `src/renderer/CrystalViewport.ts`(1963 行)拆解為 470 行協調器＋8 支無環 `Viewport*.ts` 子模組(新增 `ViewportCameraController`,`ViewportSceneMeshes`,`ViewportSceneVisuals`,`ViewportMeasurementOverlay`,`ViewportRenderLoop`,與既有 `ViewportPicking`,`ViewportMaterials`,`ViewportSnapshotExporter` 協作),確立 `applyLightingRig` 初始化時序防護,零 GC Scratch 池與軟體 WebGL `fenceSync` 於 `handleContextLost()`／`dispose()` 釋放契約;同步 4 份基準文檔(`ARCHITECTURE.md`,`COMPONENTS.md`,`DECISIONS.md` 增補 `ADR-067`–`ADR-069`,`PROJECT_STATE.md`)並將兩份審計報告歸檔至 `docs/archive/`
- [x] **UX 體驗精進（基於 `v1.1.0`）**：專案新匯入改為僅於單一根資料夾列時展開根目錄、子資料夾全收合（保留冷啟動 `hydrate()` 展開狀態還原）；`AppHeader` 於 `3D` 視圖全層級將 `Snapshot` 常駐於中央 3D 工具區並於 `compact`/`medium` 將 `Import`/`Export` 轉為純圖標按鈕（保留 `Export` `primary` 樣式與 `>= 36px` 觸控熱區）；`useTactilePress` 支援行動端可逆滑出復原／滑回重壓與真實祖先捲動取消＋同步 `el.click()` 去重觸發；`SnapshotModal` 改為開啟即自動呈現與 `140ms` 防抖＋`previewSeqRef` 序號丟棄之即時預覽，並於「高清方形（`2048×2048`）」前新增「標準方形（`1024×1024`）」預設
- [x] **實測驗證規模**：`src/` 共 **259 檔**、`tests/` 共 **95 檔**（`vitest run` 實測 **73 個測試檔、627 項測試**全數通過）

### `v1.2.0` 多專案工作區、雙軌側欄、唯讀檔案檢視器與能帶／DOS 多分頁（Phase 1–5）`[已完成 · Phase 1–5]`
- 規格書：`docs/V1_2_SPEC.md`
- [x] **Phase 1（IndexedDB v3 多專案註冊表、命名空間隔離與動態快取配額）**：升級 `cellstudio-project-cache` 至 **v3**（新增 `projects` 註冊表 store 與無損 v1/v2 舊專案遷移、`files` 採 `projectId::relativePath` 命名空間鍵並相容無前綴舊鍵）；實作跨專案動態全域總配額（結構／輕量檔上限 `min(max(1, N)*50 MB, 250 MB, 25% 剩餘配額)`、電子二進位快取上限 `min(max(1, N)*80 MB, 320 MB, 25% 剩餘配額)`、單筆 `<= 30 MB`）與三階段 LRU 淘汰（永不淘汰 `projects`/`meta`/`handles`）；新增 `tests/project/cachePolicy.test.ts` 並擴充 `projectStorage.test.ts`
- [x] **Phase 2(`Overview / Files` 雙軌專案側欄與 Compact Folders 階層總覽)**:新增無頭 `src/project/grouping/overviewTreeBuilder.ts` 與 `src/components/project/ProjectOverviewTreeView.tsx`,下線舊扁平 `ProjectElectronicGroupList.tsx`;整合 ADR-040 電子群組,純 3D 容器與可切換之輔助目錄(`conv`/`test`)為單鏈壓縮階層總覽樹,支援視圖感知點擊,同目錄 `CONTCAR` ⇄ `POSCAR` 切換,專案基準釘選與底部常駐 `Batch Analysis (N)`;`ProjectTreeFileView.tsx` 改為忠實呈現 `rawRootNodes` 原始目錄瀏覽;新增 `tests/project/overviewTreeBuilder.test.ts`
- [x] **Phase 3（內建唯讀專案文字檔檢視器與多專案切換 UI）**：新增無頭唯讀讀取引擎 `src/hooks/project/projectFileReader.ts`（`<= 2 MB` 全文、`> 2 MB` 切片 `Head 128 KB` / `Tail 256 KB`，`OUTCAR`/`OSZICAR` 預設 `Tail`，零寫入 IndexedDB 或記憶體快取、含 `AbortSignal` 與世代防護）；新增 `React.lazy`＋獨立 `ErrorBoundary` 隔離之 `ProjectFileViewerModal.tsx` 與 `ProjectFileViewerContent.tsx`（`22px` 固定行高虛擬捲動、`Ctrl/Cmd+F` 捕獲搜尋、複製與「在 3D 開啟」捷徑）；升級 `ProjectConnectionBar.tsx` 內建多專案下拉切換器、單專案快取用量／清除／兩步移除與全域總用量條；新增 `tests/hooks/projectFileReader.test.ts` 與 `tests/components/projectPhase3UiLogic.test.ts`
- [x] **Phase 4（能帶／DOS 多分頁、4 槽位 RAM 熱快取池與跨專案會話快照隔離）**：新增無頭 `src/hooks/electronic/electronicTabs.ts`（每分頁獨立繪圖參數與 `fermiOverride`、散檔拖放與專案共存路由 `resolveStandaloneDropAction`）與 `src/hooks/project/projectWorkspaceSessions.ts`（每專案獨立保存 3D 分頁＋相機快照、電子分頁、分頁順序與獨立 `tabGroups` 及主視圖，首匯新專案初始化乾淨 `CsPbBr3` 預設 3D 分頁＋0 電子分頁，移除含未存檔結構專案確認攔截，背景專案納入全域 `anyTabDirty`）；`WorkspaceTabBar` 升級為 `3D` 與 `Band & DOS` 雙視圖共用分頁列；`useElectronicWorkspace` 內建 `MAX_ELECTRONIC_HOT_CACHE = 4` 槽位 RAM LRU 熱快取池；新增 `tests/hooks/electronicTabs.test.ts` 與 `tests/hooks/projectWorkspaceSessions.test.ts`
- [x] **Phase 5(跨裝置整合邊界修補,孤兒鍵清理與 4 份基準文檔同步)**:補齊切換專案／清除快取即時逐出前專案 RAM 電子熱池與跨專案移除一致回落排序(`selectNextFallbackProjectId`);強化 `ProjectFileViewerModal` `<ModalShell isTextInput>` IME 定錨與 `.catch(...)` 錯誤恢復,`ProjectConnectionBar` 下拉選單 `data-no-drawer-swipe`＋`touch-pan-y overscroll-contain`＋窄欄截斷與高頻按鈕 `>= 36px` 觸控熱區;清除 16 組零引用 `electronic.*` 雙語鍵與內部死碼匯出;全面同步 `ARCHITECTURE.md`,`COMPONENTS.md`,`DECISIONS.md`(`ADR-070`–`ADR-074`)與 `PROJECT_STATE.md`
- [x] **分頁列進階升級(16 分頁上限,鍵盤導覽,零 Re-render 拖動排序與語意分頁群組)**:將 `MAX_WORKSPACE_TABS` 與 `MAX_ELECTRONIC_TABS` 調升至 `16`;新增零依賴無頭群組引擎 `src/hooks/tabGroups.ts`(3D `groupId` 與電子 `tabGroupId` 獨立隔離,連續化重排,空群組自動清理與跨專案會話快照整合),ADR-015 零重渲染拖動排序 Hook `src/motion/useTabDragReorder.ts`(搭配 `useExpandingTabs.seedFlipOffset` FLIP 補位,桌面 `>= 6px` 拖曳與觸控雙階段長按 `250ms` 拖動／`750ms` 開分組選單,支援拖入／拖出相鄰群組)與 `src/components/WorkspaceTabGroupMenus.tsx`;升級 `WorkspaceTabBar.tsx` 支援標準 `tablist` `ArrowLeft`/`ArrowRight` 可見分頁導覽(跳過收合群組,首尾停駐不循環),`src/index.css` 6 組雙主題語意變數(`--tab-group-1`..`--tab-group-6`)與 `2px` 連續底部色條(收合含使用中分頁群組保留當前畫布,新建群組立即彈出改名選色氣泡,`>= 36px` 觸控熱區);補齊雙語語系檔與 `tests/hooks/tabGroups.test.ts`,`tests/motion/useTabDragReorder.test.ts` 等完整單元測試
- [x] **UI 修復與操作體驗強化(5 項整合修復)**:將 `WorkspaceTabGroupMenus` 群組管理氣泡與分頁情境選單改為 `createPortal(..., document.body)` 頂層掛載(`z-[60]`,視口四邊夾限,`>= 36px` 觸控熱區,點擊外部／`Esc`／切視圖／切專案自動關閉)以徹底解決遭 `CameraControlBar` 遮擋;移除 `AppHeader` 頂部右側與 `More` 選單重複 `Import` 按鈕(維持雙視圖右側 `0px` 位移);精簡 `WorkspaceTabBar` 尾端操作並將「複製至新分頁」移入 3D 專屬右鍵／長按情境選單(支援複製指定 3D 分頁);修正 `useExpandingTabs` 僅於 `activeTabId` 實際變更時自動捲動並於群組展開／收合時以 `useLayoutEffect`＋`computeCompensatedScrollLeft` 鎖定群組標題水平位置;新增 `src/hooks/usePersistedSectionState.ts`(經 `PLATFORM_STORAGE_ADAPTER` 與 ADR-068 純更新器持久化 `cellstudio.panelSections.v1`),僅記憶手動切換區段並保留未操作區段之智慧預設,接入 `ControlPanel`(7 區),`AnalysisPanel`(5 區)與 `ElectronicControlPanel`(4 區)並補齊單元測試
- [x] **頂部列路徑雙層顯示與四級空間優先外顯**:將 `formatLeafStructureFolder`(剝離結構檔名後取末兩層資料夾)與 `formatLeafGroupName`(取末兩層群組路徑,同步用於 `AppHeader` 與 `ElectronicCanvasTopBar`,完整路徑留存於 `title`)升級為末兩層顯示並解除桌面直屏路徑隱藏限制;將 `deviceProfile.ts` `headerTier` 擴充為四級斷點(`compact < 520` / `narrow 520–679` / `medium 680–999` / `wide >= 1000`),在桌面直屏(`720×1280`)與平板直向以精簡 `3D | Band` 騰出空間使化學式,末兩層路徑與全數工具鈕直接外顯且不渲染空的 `More` 按鈕,同時維持極窄手機零溢位,`ADR-051` `>= 36px` 觸控熱區與 `ADR-057` 雙視圖切換右側 `0px` 位移
- [x] **實測驗證規模**：`src/` 共 **269 檔**、`tests/` 共 **105 檔**（`vitest run` 實測 **83 個測試檔、713 項測試**全數通過，`npm run guard` 0 違規、`vite build` 主包 `< 500 kB` 且 0 警告）

### `v1.3.0` 超胞能帶反折疊（Band Unfolding，Phase 0 至 Phase 5）`[開發與文檔同步完成 · 待本地治理優化後封版]`
- 規格書：`docs/V1_3_SPEC.md`（暫留待正式封版歸檔至 `docs/archive/`）
- [x] **Phase 0（架構整備）**：建立 `feat/v1.3-band-unfolding` 分支與 `docs/V1_3_SPEC.md`，配置 Vite ES Module Worker（`worker: { format: 'es' }`）與 `scripts/verify-guards.mjs` `src/workers/` 隔離守門規則
- [x] **Phase 1（無頭反折疊核心與幽靈態過濾）**：實作 `src/analysis/electronic/unfolding/*`（支援 VASP `WAVECAR` `45200/45210`、`ISPIN=1/2`、`SOC`、`Gamma-only` `x/z` 實半網格切片、反轉迴圈零 3D 網格 $O(N_{\text{pw}})$ 展開、$\mathbf{M}$ 自動偵測／反推、前後處理 `KPOINTS` 含 `# CellStudio-Unfold v1` 註解與 Hybrid `IBZKPT` 拼接及 Bravais 高對稱預設），並於 `bandGap.ts` 加入光譜權重門檻過濾幽靈能帶
- [x] **Phase 2（專案 `WAVECAR` 隔離、三源切片與 Web Worker）**：建立 `CalculationBundle.wavecarFile`（掃描期零 `getFile()`、不進 `bundle.files`／`rawRootNodes`／IDB `files`、防止 `scf`/`relax` 誤升 Primary）；擴充 `openProjectBinarySource` 三源 $O(1)$ 切片（含 ZIP `METHOD_STORE` `resolveLocalEntryDataRange`）、`diffEngine.ts` `WAVECAR` 失效放行與 `electronicCacheCodec.ts` 向後相容壓縮權重快取；實作 `src/workers/bandUnfolding.worker.ts` 搭配 `unfoldingWorkerClient.ts`（`collectUnfoldingTransferables` 零複製傳輸、完成／取消即 `terminate()`、無 Worker 自動降級）
- [x] **Phase 3（100% 向量 SVG 散點與單源同構匯出）**：實作 `plot/unfoldGeometry.ts` 量化雙弧複合 `<path>` 分桶（`MAX_UNFOLD_PATH_BUCKETS = 56 < 60` 節點）、三色模式（含 `primToSuperKIndex` 對齊超胞 `PROCAR` 投影混色）、`buildElectronicPlotInputsAndOptions` 單源同構驅動即時 2.5x 放大鏡與出版白底匯出，以及 `hitTesting.ts` 幽靈能帶過濾吸附與 `PlotCrosshairHud` 單行 `P` 值顯示
- [x] **Phase 4（工作區整合、雙 UI 入口與全雙語同步）**：串接 `useElectronicWorkspace` / `electronicTabs`（16 分頁與 4 槽 RAM 熱池）／IDB Cache-First 秒開、切換專案／分頁安全取消；新增前處理 `UnfoldingKpointsModal`（`WorkspaceModalsHost` 12 延遲對話框之一，聯動 `SupercellModal` 與 `ViewportEditorBars`）與後處理 `ElectronicUnfoldingSection`（納入 `ElectronicControlPanel` 五大摺疊區段），並同步 `en` / `zh-TW` 各 4 支語系檔（`electronic`、`modals`、`project`、`runtime`）
- [x] **Phase 5(收尾驗證與基準文檔同步)**:補齊電子分頁切換／關閉即時中止 Worker 防跨分頁寫入回歸測試,完成 `docs/ARCHITECTURE.md`,`docs/COMPONENTS.md` 與 `docs/DECISIONS.md`(增補 `ADR-075` 至 `ADR-077`)基準文檔同步
- [x] **實測驗證規模**：`src/` 共 **284 檔**、`tests/` 共 **109 檔**（`vitest run` 實測 **87 個測試檔、763 項測試**全數通過，`npm run guard` 0 違規）

---

## 3. 目前檔案結構

```text
cell-studio/
├── .agent/
│   └── skills/     (cellstudio-backport-and-release, gemini-frontend-design)
├── .github/
│   └── workflows/
│       └── deploy.yml
├── .gitattributes
├── .gitignore
├── AGENTS.md
├── CHANGELOG.md
├── PROJECT_STATE.md
├── README.md
├── index.html
├── package.json
├── package-lock.json
├── tsconfig.json
├── vite.config.ts
├── scripts/
│   └── verify-guards.mjs
├── docs/
│   ├── ARCHITECTURE.md
│   ├── COMPONENTS.md
│   ├── DECISIONS.md
│   ├── DESIGN_SYSTEM.md
│   ├── PLAYBOOKS.md
│   ├── V1_3_SPEC.md
│   └── archive/    (M1_SPEC.md~M10_8_SPEC.md, V1_0_HARDENING_SPEC.md, V1_AUDIT_LEDGER.md, V1_2_SPEC.md, PHASE0_AUDIT_REPORT.md, PRE_PHASE6_AUDIT_REPORT.md)
├── public/
│   └── icons/ (app-icon-192x192.png, app-icon-512x512.png, app-icon-maskable-512x512.png)
├── src/            (284 files)
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   ├── vite-env.d.ts
│   ├── analysis/   (35 files: structure/ 9 檔含 MAX_ANALYSIS_SHELL_HALF_WIDTH=24 + electronic/ 25 檔含 unfolding/ 8 支無頭反折疊核心、plot/ 9 支無頭 SVG 繪圖子模組與 OOM/截斷防呆 + index.ts)
│   ├── core/       (8 files: M1 無頭核心引擎，唯讀穩定)
│   ├── editor/     (6 files: 純 TS 編輯狀態、Undo/Redo、批次選取、輔助與 Slab Builder)
│   ├── hooks/      (46 files: 7 大核心＋3 大輔助參照穩定 Hooks、四大零 React 控制器子目錄 project/ 8 檔（含 projectFileReader、projectWorkspaceSessions）・electronic/ 9 檔（含 electronicTabs、unfoldingWorkerClient、electronicUnfoldingActions）・viewport/ 4 檔・analysis/ 4 檔、tabGroups 無頭群組與重排引擎、usePersistedSectionState 折疊區段持久化、deviceProfile/useDeviceProfile、appVersionController/useAppVersionCheck、warningBannerLogic、useCopyFeedback、workspaceTabs 與雙視圖隔離快捷鍵；零匯入 src/components/)
│   ├── i18n/       (19 files: locales/{en,zh-TW}/ 各 7 支領域子字典＋en/zh-TW 門面、I18nContext（經 src/platform/ 儲存）、types 與 index)
│   ├── io/         (10 files: 純 TS 多格式 CIF/XYZ/.cellstudio.json 互通、專案存檔與 formatHelpers.ts)
│   ├── motion/     (13 files: 零 Re-render 物理彈簧、pointerCapture.ts、useTabDragReorder（拖動排序與觸控雙階段長按）、行動端可逆觸控按壓與真實捲動取消 useTactilePress、液態切換、圓形主題擴散、IME 定錨、底部磁吸抽屜與雙向 useSwipeDismissDrawer)
│   ├── platform/   (6 files: handleTypes, handleErrors, types, webTypes, webPlatform, index 含 PlatformStorage / PLATFORM_STORAGE_ADAPTER；零反向依賴 src/project/，全專案 0 循環依賴)
│   ├── project/    (29 files: storage/ 6 檔（IDB v3 多專案註冊表＋動態配額三階段 LRU）＋sync/ 4 檔（diffEngine 放行 WAVECAR）＋grouping/ 6 檔（含 overviewTreeBuilder）＋scanner/ 3 檔（含 rawRootNodes 與 CalculationBundle.wavecarFile 隔離）＋對應相容門面、zipReader（256 MB 保護＋METHOD_STORE 偏移切片）、handleStorage、electronicPairing、electronicCacheCodec（向後相容壓縮反折疊權重）、types 與 index)
│   ├── symmetry/   (4 files: @spglib/moyo-wasm 唯一隔離適配、動態 WASM 載入與對稱操作)
│   ├── viewer/     (13 files: 純 TS 三層混合鍵結引擎、Boundary Mode 2 補齊、三套色盤、多面體優先篩選、3D 凸包、配位多面體、(hkl) 晶面與向量場)
│   ├── workers/    (2 files: bandUnfolding.worker.ts 薄 ES Module 執行緒封裝與專屬型別／傳輸契約；零 UI/Three.js 依賴)
│   ├── renderer/   (15 files: CrystalViewport 協調器＋8 支無環 Viewport*.ts 子模組（CameraController, SceneMeshes, SceneVisuals, MeasurementOverlay, Picking, RenderLoop, Materials, SnapshotExporter）、三大圖層（Polyhedra, LatticePlane, VectorField）、renderingMath 與 AxisGizmo)
│   └── components/ (74 files: RightPanelShell、React.memo WorkspaceBannerStack 與 WorkspaceModalsHost（12 個 React.lazy Modals 含 UnfoldingKpointsModal 與 ProjectFileViewerModal）、useWorkspacePanelSlices、AppHeader、WorkspaceTabBar（雙視圖共用＋鍵盤導覽＋拖動排序＋分頁群組）與 WorkspaceTabGroupMenus、ErrorBoundary、React.memo InspectorPanel（5 Slices）與 ProjectTreeSidebar（4 Slices＋project/ 4 檔：ProjectConnectionBar、ProjectOverviewTreeView、ProjectTreeFileView、ProjectFileViewerContent）、analysis/ 7 檔、electronic/ 19 檔（含 ElectronicUnfoldingSection）、ui/ 8 檔含 DualRangeSlider)
└── tests/          (109 files: 87 test files / 763 tests + 2 helpers + 20 fixtures)
    ├── analysis/   (12 test files, 85 tests: structure 3 files/15 tests + electronic 8 files/65 tests 含 unfolding 與 unfoldGeometry + physicsBoundaries 1 file/5 tests)
    ├── components/ (6 test files, 61 tests: appHeaderLayout, electronicPlotInteraction, exportModal, phase2aComponentGuards, projectPhase3UiLogic, warningBannerLogic)
    ├── core/       (4 test files, 75 tests, 12 fixtures)
    ├── editor/     (4 test files, 28 tests: helpers, history, selection, slabBuilder)
    ├── helpers/    (2 utility files: deferred.ts, reactHookHarness.ts)
    ├── hooks/      (19 test files, 163 tests: appVersionController, deviceProfile, electronicColors, electronicTabs, electronicUnfoldingWorkspace, electronicWorkspaceConcurrency, phase2aHookGuards, projectFileReader, projectWorkspaceResilience, projectWorkspaceSessions, tabGroups, unfoldingWorkerClient, useCopyFeedback, useElectronicWorkspacePrefs, usePersistedSectionState, useStructureAnalysis, useViewportSettings, workspaceMemoAndTabs, workspaceTabs)
    ├── i18n/       (1 test file, 8 tests)
    ├── io/         (4 test files, 25 tests, 8 fixtures)
    ├── motion/     (7 test files, 59 tests: phase2, phase3, spring, useExpandingTabsScroll, useSwipeDismissDrawer, useTabDragReorder, useTactilePress)
    ├── platform/   (1 test file, 9 tests: webPlatform)
    ├── project/    (10 test files, 108 tests: cachePolicy, electronicCacheCodec, electronicGrouping, electronicPairing, handleStorage, liveFolderSync, overviewTreeBuilder, projectScanner, projectStorage, zipReader)
    ├── renderer/   (8 test files, 62 tests: axisGizmo, crystalViewportPointer, renderingMath, viewportCameraController, viewportMaterialsAndSnapshot, viewportPicking, viewportRenderLoop, viewportSceneMeshes)
    ├── symmetry/   (2 test files, 6 tests: moyoAdapter, operations)
    └── viewer/     (9 test files, 74 tests: bondDetection, cameraMath, convexHull3d, cpkPalette, latticePlane, measurement, polyhedra, sceneBuilder, vectorField)
```

---

## 4. 下一步行動（Next Actions）
1. **本機端 `v1.3.0` 本地治理優化與正式封版準備**：雙路徑總檢已通過且主包 `385.37 kB < 500 kB`（`bandUnfolding.worker` 已納入 Workbox 預快取），待本地治理優化後依 `backport-and-release` 流程歸檔 `docs/V1_3_SPEC.md` 至 `docs/archive/`、同步三處版號與版號測試至 `1.3.0`、補齊繁體中文 `CHANGELOG.md` `v1.3.0` 區段、`--no-ff` 合併回 `main` 並推送 `v1.3.0` Tag 至 `origin`（保留 `feat/v1.3-band-unfolding` 分支）。
2. **後續維護與跨平台演進**:以無環分層架構(`src/platform/`,`src/workers/`,`src/hooks/{project,electronic,viewport,analysis}/`,`src/project/{storage,sync,grouping,scanner}/`,`src/renderer/Viewport*.ts`)與 `ADR-001`–`ADR-077` 為基準推進後續迭代,必要時以 `src/platform/` 邊界無縫接入桌面原生封裝(如 Tauri).
