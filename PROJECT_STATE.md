# PROJECT_STATE.md: CellStudio

- **專案名稱**：CellStudio（Repo：`cell-studio`）
- **目前版本**：`v1.0.1`（`v1.0.1` 收尾微調、回歸測試、基準文檔與三處版號常數已全數對齊 `1.0.1`）
- **當前階段**：`v1.0.1` 正式封版發布
- **最後更新**：2026-12-10

---

## 1. 已定案之技術與架構決策
- **跨平台架構**：純前端 Web App + PWA（TypeScript + Vite + React 19 + Three.js + Tailwind CSS v4 + `vite-plugin-pwa`），並已建立 `src/platform/` 跨平台 I/O 抽象層以預留未來桌面封裝（如 Tauri）之替換邊界。
- **分層隔離**：`src/core/`、`src/viewer/`、`src/editor/`、`src/io/`、`src/analysis/`、`src/platform/`（僅 `webPlatform.ts` 接觸 Web 宿主 API）與 `src/project/` 核心模組零 React/Three.js/DOM/Node/WASM 依賴；`src/hooks/` 嚴格零匯入 `src/components/`；所有 `@spglib/moyo-wasm` 呼叫隔離於 `src/symmetry/` 並採動態按需載入；`src/motion/` 僅透過 DOM `ref` 操作合成層屬性且零 React re-render。
- **數學慣例**：全面採用 VASP 列向量慣例（$\mathbf{r} = \mathbf{f}\mathbf{A}$），非正交晶胞一律以自適應 MIC（$\ge 27$ 影像）搜尋，定量分析層獨立採用動態格層 Periodic Image Shell Search（含 `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 病態晶胞防護）。
- **對稱性引擎**：整合 `@spglib/moyo-wasm` v0.22.3（`moyo_wasm_bg.wasm` 由 PWA Workbox 預快取以支援完全離線運作）。

---

## 2. 里程碑路線圖（Roadmap）

### 歷史里程碑總覽（`M1`–`M10.8.4`，`v0.1.0`–`v0.13.3`，詳細規格已封存於 `docs/archive/`）

| 里程碑 | 版本 | 歸檔規格書 | 核心交付摘要 | 測試規模 |
|---|---|---|---|---|
| **M1** | `v0.1.0` | `docs/archive/M1_SPEC.md` | 無頭核心引擎：`core/`（VASP 4/5 解析與 LF 匯出、自適應 MIC、操作與 $3\times 3$ 擴胞） | 4 檔 / 75 案例 |
| **M2** | `v0.2.0` | `docs/archive/M2_SPEC.md` | 跨平台 3D 檢視器＋PWA：`CrystalViewport`、`AxisGizmo`、Cell List 成鍵與量測 | — |
| **M3** | `v0.3.0` | `docs/archive/M3_SPEC.md` | 圖形化互動編輯器：50 步不可變 Undo/Redo、批次選取、SD 旗標、Export/POTCAR 警告 | — |
| **M4** | `v0.4.0` | `docs/archive/M4_SPEC.md` | 配位多面體（3D 凸包＋雙通道透明）、`@spglib/moyo-wasm` 對稱性分析與 4K PNG 出圖 | 14 檔 / 140 案例 |
| **M5** | `v0.5.0` | `docs/archive/M5_SPEC.md` | 多格式互通（CIF 1.1 / XYZ / `.cellstudio.json`）與相機狀態序列化 | 18 檔 / 161 案例 |
| **M6** | `v0.6.0` | `docs/archive/M6_SPEC.md` | `(hkl)` 密勒晶面、`(hkl)` 表面切層（對齊 $+z$）與 3D 向量場圖層 | 21 檔 / 179 案例 |
| **M7** | `v0.7.0` | `docs/archive/M7_SPEC.md` | 前端設計系統（Porcelain/Obsidian Token、原語元件）、Hooks 拆解與 GitHub Pages 子路徑 PWA | 21 檔 / 179 案例 |
| **i18n & Docs** | `v0.8.0` | — | 零依賴 `en` / `zh-TW` 雙語字典、4 份基準文檔體系與 `AGENTS.md` 路由表 | 22 檔 / 186 案例 |
| **M8** | `v0.9.0` | `docs/archive/M8_SPEC.md` | 行動裝置體驗與多晶體分頁工作區（共用單一 WebGL Context、三段抽屜與觸控拾取） | — |
| **M8.5** | `v0.9.7` | `docs/archive/M8_5_SPEC.md` | 零 Re-render 物理微動效層（`src/motion/`：阻尼彈簧、液態指示條、圓形主題擴散、磁吸抽屜） | 27 檔 / 235 案例 |
| **M9** | `v0.10.x` | `docs/archive/M9_SPEC.md` | 定量晶體結構分析（$a_{\text{pc}}$、Shannon $t/\mu$、$D/\sigma^2/\phi$）、12 分頁上限與批次基準總表 | 31 檔 / 255 案例 |
| **M9.5** | `v0.10.x` | `docs/archive/M9_5_SPEC.md` | 視覺渲染升級（4 著色風格、描邊、景深霧）、三套色盤與三層元素配色、多面體優先模式 | 34 檔 / 277 案例 |
| **M9.7** | `v0.10.x` | `docs/archive/M9_7_SPEC.md` | 專案檔案樹、零依賴惰性 ZIP（`ZIP64`）、IndexedDB 快取與突破 12 分頁批次分析 | 37 檔 / 304 案例 |
| **M9.9** | `v0.10.9` | `docs/archive/M9_9_SPEC.md` | 三層混合化學鍵引擎（Cordero/Shannon/ECoN）、Boundary Mode 2、3D 分段虛線鍵與規則表 UI | 38 檔 / 329 案例 |
| **M10** | `v0.11.0` | `docs/archive/M10_SPEC.md` | VASP 能帶與 DOS 無頭解析（串流 `PROCAR`）＋期刊級 SVG/300–600 DPI PNG 繪圖工作區 | 45 檔 / 370 案例 |
| **M10.5–10.5.2** | `v0.11.5–11.6` | `docs/archive/M10_5_SPEC.md` | 階段語意電子群組、原生句柄持久化與 `handle-lazy`、IndexedDB v2 二進位快取、雙引擎動態同步 | 49 檔 / 406 案例 |
| **M10.7** | `v0.12.4` | `docs/archive/M10_7_SPEC.md` | 雙視圖統一、Zen 模式、`2.5x` 向量放大鏡、左滑關閉抽屜手勢、分層 `ErrorBoundary` 與 i18n Phase 3 | 51 檔 / 438 案例 |
| **M10.8** | `v0.13.0` | `docs/archive/M10_8_SPEC.md` | 雙軸 `DeviceProfile`（桌面／平板／觸控筆／行動四態面板）、`>= 36px` 觸控熱區與多指自癒 | 55 檔 / 473 案例 |
| **M10.8.1** | `v0.13.1` | — | 固定側欄平滑滑動、`[-8, +8]` eV 能量視窗、真實串流進度與原生句柄 Write-Through 電子快取秒開 | 55 檔 / 481 案例 |
| **M10.8.2** | `v0.13.2` | — | 單一雙向智慧 `[3D \| Band & DOS]` 切換、單擊直接開固定分頁、頂列原地進度條與 DOS 軸預設 `120` | 55 檔 / 485 案例 |
| **M10.8.3** | `v0.13.2` | — | 多面體樣式自動啟用／收回、PWA `prompt` 更新檢測、全域色盤跨分頁選擇性同步與通知自動淡出 | 57 檔 / 503 案例 |
| **M10.8.4** | `v0.13.3` | — | 分離 `CONTCAR` 首次載入與切分頁資訊提示閘門、移除電子面板冗餘群組下拉與回退版號對齊 | 57 檔 / 507 案例 |

### v1.0.0 系統強化：跨平台抽象、非同步一致性、動態分包、模組拆解與高價值測試（v1.0.0 Hardening Phase 1 / Phase 2 / Phase 3）`[已完成 · v1.0.0]`
- 規格書：`docs/archive/V1_0_HARDENING_SPEC.md`（稽核帳本：`docs/archive/V1_AUDIT_LEDGER.md`）
- [x] **Phase 1（架構邊界與非同步一致性防線）**：建立 `src/platform/`（`types.ts`、`webTypes.ts`、`webPlatform.ts`）統一收斂剪貼簿、Blob 下載、檔案與目錄句柄挑選器、`localStorage` 與 Service Worker 註冊橋接並新增 `tests/platform/webPlatform.test.ts`；將 `warningBannerLogic.ts` 移入 `src/hooks/` 達成 `src/hooks/` 零匯入 `src/components/`（`A1-01`）；完整落實 `DW-01`–`DW-08` 與 `A4-01`–`A4-05`（`BatchAnalysisModal` `onOpenProjectNode`＋`openNodeSeqRef`、電子載入中止回滾與出錯清空、Write-Through 快取世代守衛、冷啟動 `hydrate()` `importSeqRef` 防護、`ProjectFolderWatcher.stop()` 中止在途手動同步、`handleSetGroupOverride` 合併與 `handleExportSuccess` 同步更新 `editorRef.current.isDirty`、`webglcontextlost` 恢復與離屏畫布歸零、`neighborSearch` `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 病態扁平晶胞鉗制，以及 PWA 更新 `'error'`/`'offline'`＋`SKIP_WAITING`/`controllerchange`＋`5000ms` 重設＋`anyTabDirty` 確認攔截與 `allowNextUnloadOnce()`）
- [x] **Phase 2（動態分包、T1 巨型檔案拆解與渲染防線）**：`vite.config.ts` 新增 `manualChunks` 切分 9 組 vendor／領域 chunk、`src/symmetry/moyoAdapter.ts` 改採動態 `import()` 按需載入 WASM、`App.tsx` 與 `WorkspaceModalsHost.tsx` 以 `React.lazy` 延遲載入 3D／電子畫布與 10 個對話框；拆解 `App.tsx`、`InspectorPanel`、`ProjectTreeSidebar`、`ElectronicPlotCanvas`、`ElectronicControlPanel` 與 `CrystalViewport`（新增 `RightPanelShell`、`WorkspaceBannerStack`、`WorkspaceModalsHost`、`useWorkspacePanelSlices`、`useWorkspaceChromeLayout`、`useWorkspaceModalControls`、`useProjectElectronicBridge`、`project/*`、`electronic/sections/*`、`ElectronicCanvasTopBar`、`ElectronicEmptyState`、`usePlotMobileFlip`、`usePlotPointerLoupe`、`ViewportMaterials`、`ViewportSnapshotExporter`、`ViewportPicking`），清除無用骨架檔；7 大核心 Hooks 全面以 `useMemo` 穩定回傳參照並配合 `InspectorPanel`（5 Slices）與 `ProjectTreeSidebar`（4 Slices）之 `React.memo` 達成無關更新零重繪（`A3-03`）
- [x] **Sub-phase 3A（高價值測試補齊、圖示漂移修正與 4 份基準文檔同步）**：建立零依賴測試轉接層 `tests/helpers/deferred.ts` 與 `tests/helpers/reactHookHarness.ts`（驅動真實 React 19 `react-dom/client` + `act` 並採檔案層級 DOM shim 隔離），新增 5 組高價值測試檔（`tests/project/handleStorage.test.ts`、`tests/hooks/electronicWorkspaceConcurrency.test.ts`、`tests/hooks/projectWorkspaceResilience.test.ts`、`tests/hooks/workspaceMemoAndTabs.test.ts`、`tests/analysis/physicsBoundaries.test.ts`，共 +20 項真實交錯／物理邊界測試，消解 `A5-03`）；修正 `ADR-09` 與檔案樹圖示檔名漂移（`A4-09`，對齊 `public/icons/app-icon-*.png`）並同步 4 份基準文檔至 `v1.0.0`（零修改 `src/` 與版號設定檔）
- [x] **Sub-phase 3B（本地最終封版與雙路徑總檢）**：同步 `package.json`、`vite.config.ts`（`__APP_VERSION__`）與 `src/hooks/appVersionController.ts`（`FALLBACK_APP_VERSION`）版號至 `1.0.0`（含版本斷言測試），歸檔 `V1_0_HARDENING_SPEC.md` 與 `V1_AUDIT_LEDGER.md` 至 `docs/archive/`，完成預設 `/` 與 `VITE_BASE_PATH=/cell-studio/` 雙路徑 `npm run check`、PWA 預快取稽核與 6+2 靜態紅線掃描
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）雙路徑 100% 通過（**63 個測試檔、542 項測試**全數通過，設計系統 6 項靜態掃描與架構分層隔離掃描皆 0 違規）

### v1.0.1 收尾微調：輔助 Hook 參照穩定化、真實元件重繪探針與 DW-04／DW-06 回歸補強（v1.0.1 Polish）`[已完成]`
- [x] **輔助 Hook 參照穩定化與事件回呼解構依賴（`A3-03` 補完）**：`src/hooks/useAppVersionCheck.ts`、`src/hooks/useWorkspaceModalControls.ts` 與 `src/hooks/useProjectElectronicBridge.ts` 最終回傳物件全面以 `useMemo` 穩定化；`src/App.tsx` 之 `handleRequestApplyUpdate` / `handleConfirmDiscardAndUpdate` 解構依賴穩定 `applyUpdate`，`src/components/WorkspaceModalsHost.tsx` 之 `handleCheckForUpdates` 解構依賴穩定 `checkForUpdates`，確保 `WorkspaceBannerStack` 與 `WorkspaceModalsHost` 之 `React.memo` 實質生效
- [x] **同幀覆寫重載防呆與 Hook 級回歸測試補齊（維持 63 測試檔，+3 項測試）**：
  - `tests/hooks/workspaceMemoAndTabs.test.ts`（搭配 `tests/helpers/reactHookHarness.ts` 補齊 `dataset` / `createElementNS`）：以 `React.Profiler` 掛載真實 `WorkspaceBannerStack` 與 `WorkspaceModalsHost` 進行正反對照（無關更新 0 次冗餘重繪、目標屬性變更精準 +1 次重繪），同步驗證 3 組輔助 Hook 與解構回呼嚴格參照穩定
  - `tests/hooks/projectWorkspaceResilience.test.ts`：補齊 DW-04 `reconnectHandle()` 於等待權限授權期間遭並發新專案匯入或 `clearProject()` 取代之競態回歸測試
  - `tests/hooks/electronicWorkspaceConcurrency.test.ts`（並於 `useElectronicWorkspace.ts` / `useProjectElectronicBridge.ts` 補上 `ignoreStoredOverride: true` 防止同幀過期 `groupOverridesRef` 回套）：補齊 DW-06 `handleSetGroupOverride` 合併既有另端覆寫與 `handleResetGroupOverride` 還原之完整 Hook 級回歸測試
- [x] **基準文檔與版號同步**：更新 `docs/DECISIONS.md`（ADR-60 補註回退版號已隨 `v1.0.x` 發行版號對齊；ADR-64 補註三組輔助 Hook 與解構回呼穩定化；ADR-65 補註 `reconnectHandle()` 競態與 `ignoreStoredOverride` 同幀防護）與 `PROJECT_STATE.md`，並同步 `package.json`、`vite.config.ts`（`__APP_VERSION__`）與 `src/hooks/appVersionController.ts`（`FALLBACK_APP_VERSION`）版號至 `1.0.1`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）預設 `/` 與 `VITE_BASE_PATH=/cell-studio/` 雙路徑 100% 通過（**63 個測試檔、545 項測試**全數通過，設計系統 6 項靜態掃描 0 違規）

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
├── PROJECT_STATE.md
├── README.md
├── index.html
├── package.json
├── package-lock.json
├── tsconfig.json
├── vite.config.ts
├── docs/
│   ├── ARCHITECTURE.md
│   ├── COMPONENTS.md
│   ├── DECISIONS.md
│   ├── DESIGN_SYSTEM.md
│   ├── PLAYBOOKS.md
│   └── archive/    (M1_SPEC.md~M10_8_SPEC.md, V1_0_HARDENING_SPEC.md, V1_AUDIT_LEDGER.md 歷史規格與稽核封存)
├── public/
│   └── icons/ (app-icon-192x192.png, app-icon-512x512.png, app-icon-maskable-512x512.png)
├── src/
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   ├── vite-env.d.ts
│   ├── analysis/   (M9 定量結構分析 structure/ 含 MAX_ANALYSIS_SHELL_HALF_WIDTH=24 + M10/M10.8.1 無頭 VASP 電子結構解析與 SVG 繪圖幾何 electronic/)
│   ├── core/       (M1 無頭核心引擎，唯讀穩定)
│   ├── editor/     (M3/M6 純 TS 編輯狀態、Undo/Redo、批次選取、輔助與 Slab Builder)
│   ├── hooks/      (M7–v1.0.1 7 大核心＋3 大輔助參照穩定 Hooks、deviceProfile/useDeviceProfile、appVersionController/useAppVersionCheck、warningBannerLogic、useWorkspaceChromeLayout、useWorkspaceModalControls、useProjectElectronicBridge、workspaceTabs 與雙視圖隔離快捷鍵；零匯入 src/components/)
│   ├── i18n/       (零依賴 en / zh-TW 雙語字典與 I18nProvider)
│   ├── io/         (M5/M6/M9.5/M9.9 純 TS 多格式 CIF/XYZ/.cellstudio.json 互通與專案存檔)
│   ├── motion/     (M8.5/M10.7/M10.8 無頭物理彈簧引擎、雙軸捲動讓步 useTactilePress、液態切換、圓形主題擴散、IME 定錨、底部磁吸抽屜與左右雙向覆蓋抽屜滑動關閉 useSwipeDismissDrawer)
│   ├── platform/   (v1.0.0 跨平台 I/O 抽象層：types, webTypes, webPlatform，零 React/Three/WASM 依賴)
│   ├── project/    (M9.7–v1.0.0 惰性串流 ZIP、階段語意電子群組與雙向配對、原生句柄持久化與並發限流、雙引擎動態資料夾同步與 stop() 嚴格中止、無頭專案掃描器與 IndexedDB v2 二進位快取)
│   ├── symmetry/   (M4/v1.0.0 @spglib/moyo-wasm 隔離適配、動態 WASM 載入與對稱操作)
│   ├── viewer/     (M2–M9.9 純 TS 三層混合鍵結引擎、Boundary Mode 2 補齊、三套色盤、多面體優先篩選、3D 凸包、配位多面體、(hkl) 晶面與向量場)
│   ├── renderer/   (M2–v1.0.0 CrystalViewport 協調器＋ViewportMaterials、ViewportSnapshotExporter、ViewportPicking、PolyhedraLayer、LatticePlaneLayer、VectorFieldLayer、renderingMath 與 AxisGizmo)
│   └── components/ (M2–v1.0.1 跨平台響應式 React UI：RightPanelShell、React.memo WorkspaceBannerStack 與 WorkspaceModalsHost（10 個 React.lazy Modals）、useWorkspacePanelSlices、AppHeader、ErrorBoundary、React.memo InspectorPanel（5 Slices）與 ProjectTreeSidebar（4 Slices＋project/*）、electronic/（含 sections/*、ElectronicCanvasTopBar、ElectronicEmptyState、usePlotMobileFlip、usePlotPointerLoupe）、MathFormulaView、BondRulesSection、ElementColorSection、AnalysisPanel、BatchAnalysisModal 與 ui/ 原語含 DualRangeSlider)
└── tests/
    ├── analysis/   (10 test files, 60 tests: structure 3 files/15 tests + electronic 6 files/40 tests + physicsBoundaries 1 file/5 tests)
    ├── components/ (3 test files, 26 tests: appHeaderLayout, electronicPlotInteraction, warningBannerLogic)
    ├── core/       (4 test files, 75 tests, 11 fixtures)
    ├── editor/     (4 test files, 28 tests)
    ├── helpers/    (zero-dependency test utilities: deferred.ts, reactHookHarness.ts)
    ├── hooks/      (10 test files, 82 tests: appVersionController, deviceProfile, electronicColors, electronicWorkspaceConcurrency, projectWorkspaceResilience, useElectronicWorkspacePrefs, useStructureAnalysis, useViewportSettings, workspaceMemoAndTabs, workspaceTabs)
    ├── i18n/       (1 test file, 7 tests)
    ├── io/         (4 test files, 25 tests, 8 fixtures)
    ├── motion/     (4 test files, 48 tests: spring, phase2, phase3, useSwipeDismissDrawer)
    ├── platform/   (1 test file, 8 tests: webPlatform)
    ├── project/    (8 test files, 78 tests: zipReader, projectScanner, projectStorage, electronicPairing, electronicGrouping, electronicCacheCodec, liveFolderSync, handleStorage)
    ├── renderer/   (3 test files, 28 tests: AxisGizmo, renderingMath, crystalViewportPointer)
    ├── symmetry/   (2 test files, 6 tests)
    └── viewer/     (9 test files, 74 tests: bondDetection, sceneBuilder, polyhedra, cpkPalette, convexHull3d, latticePlane, vectorField, measurement, cameraMath)
```

---

## 4. 下一步行動（Next Actions）
1. 驗證 GitHub Pages（`/cell-studio/`）部署之 `v1.0.1` 正式版 PWA 更新流程與跨裝置實機體驗。
2. 後續功能迭代以 `v1.0.1` 基準文檔與 `src/platform/` 邊界為起點，必要時規劃桌面原生封裝（如 Tauri）。
