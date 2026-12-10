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

### M1：無頭核心引擎（Core Engine + Unit Tests） `[已完成 · v0.1.0]`
- 規格書：`docs/archive/M1_SPEC.md`
- [x] 初始化專案設定（`package.json`, `tsconfig.json`, `vitest` 配置與 `npm run check`）
- [x] `src/core/types.ts`、`src/core/errors.ts`、`src/core/elements.ts`（Z=1–118 與 POTCAR 後綴正規化）
- [x] `src/core/math.ts`（3×3 矩陣、Direct/Cartesian 轉換、非正交自適應 MIC 與鄰居搜尋）
- [x] `src/core/poscarParser.ts` 與 `src/core/poscarWriter.ts`（涵蓋 VASP 4/5、負體積縮放、CONTCAR 速度截斷、LF 無 BOM 匯出與 POTCAR 異動偵測）
- [x] `src/core/operations.ts`（置換、刪除、新增、Wrap、固定旗標、一般 $3\times 3$ 矩陣擴胞）
- [x] `tests/core/` 全數通過（4 個測試檔、75 個案例、11 組 fixtures）

### M2：跨平台 3D 檢視器（3D Viewer + PWA） `[已完成 · v0.2.0]`
- 規格書：`docs/archive/M2_SPEC.md`
- [x] Phase 0：React 19 + Three.js + Tailwind CSS v4 + `lucide-react` + `vite-plugin-pwa` 與純 Node `zlib` PWA 圖示
- [x] Phase 1（`src/viewer/` + `tests/viewer/`）：3D Cell List 成鍵、CPK 配色、實例量測、雙投影與軸向相機數學、3 組內建示範結構
- [x] Phase 2（`src/renderer/` + `src/components/`）：`CrystalViewport`（`InstancedMesh` 重建與 `computeBoundingSphere()`、無縫 Ortho/Persp、Tap-vs-Drag 拾取）、DPR＋Painter's Algorithm `AxisGizmo`、響應式介面與 `HitDisambiguationMenu` 視窗鉗制

### M3：圖形化互動編輯器（Interactive Editor） `[已完成 · v0.3.0]`
- 規格書：`docs/archive/M3_SPEC.md`
- [x] Phase 1（`src/editor/` + `src/viewer/` + `tests/editor/`）：純 TS 不可變 Undo/Redo 狀態機（上限 50 步、`cleanState` 衍生 `isDirty`）、元素／分數切層／MIC 半徑批次選取、跨邊界幾何中心與重疊檢查、`showBonds`／`showSelectiveDynamics`／`isSelected`／`isFixed` 投影擴充
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：`InstancedMesh` 批次選取外環、單一合併 `LineSegments` SD 鎖定標記、響應式 `EditorToolbar`、`AtomEditSection`、`BatchSelectModal`、`AddAtomModal`、`SupercellModal`、`ExportModal`（POTCAR 異動警告與無副檔名 `LF` 下載）、鍵盤快捷鍵與 `isDirty` 防護

### M4：進階視覺化、對稱性分析與高解析出圖（Polyhedra, Symmetry & Snapshot） `[已完成 · v0.4.0]`
- 規格書：`docs/archive/M4_SPEC.md`
- [x] Phase 0：安裝並實測 `@spglib/moyo-wasm` v0.22.3（確認列串接 `basis` 慣例），更新 `vite.config.ts` PWA Workbox 預快取 `.wasm`
- [x] Phase 1（`src/viewer/` + `src/symmetry/` + 測試）：純 TS 3D 凸包（`convexHull3d.ts`，外向法向與共面對角線過濾）、跨 PBC 完整配位多面體與 Baur 畸變指數（`polyhedra.ts`，Auto-Detect 排除 Group 1/2 中心並優先讀取 `customCutoffs`）、`moyoAdapter.ts` 與純 TS `selectEquivalentSites`／`buildStandardizedStructure`
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：雙通道半透明多面體渲染（Two-Pass Convex Transparency）、GPU 安全鉗制之高解析 PNG `captureSnapshot`（含無底圓透明 `AxisGizmo` 離屏合成）、`PolyhedraSection`、`SymmetryPanel`（延遲載入＋300ms 防抖）、`Select Equivalent` 與 `SnapshotModal`
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（14 個測試檔、140 個案例全數通過，PWA SW 收錄 `moyo_wasm_bg.wasm`）

### M5：多格式互通（CIF / XYZ）與專案存檔（Multi-Format I/O & Project Archive） `[已完成 · v0.5.0]`
- 規格書：`docs/archive/M5_SPEC.md`
- [x] Phase 1（`src/io/` + `tests/io/`）：純 TS 無頭格式自動偵測（`detectFormat.ts`）、CIF 1.1 詞法解析與安全純數學仿射對稱展開／P1 匯出（`cifParser.ts` / `cifWriter.ts`，含 `Cartn` 退回、Wyckoff 靜默去重、重複列合併與部分佔位防呆）、標準／Extended XYZ 讀寫與自動包圍盒（`xyzParser.ts` / `xyzWriter.ts`）、`.cellstudio.json`（`ProjectArchiveV1`）序列化與執行期校驗（`projectArchive.ts`）
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：`CrystalViewport` / `ViewportCanvasHandle` 相機狀態讀寫（`getCameraState` / `setCameraState`）、`WarningBanner` 支援 `IoWarning`、`ImportModal` 支援 XYZ 真空緩衝且維持無 `accept` 限制、`ExportModal` 四格式分頁（`POSCAR` / `CIF (P1)` / `XYZ` / `Project (.cellstudio.json)` 且匯出成功觸發 `markClean()`）、`App.tsx` 統一匯入分流與 `pendingCameraStateRef` 防 `resetView()` 覆蓋視角還原
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（18 個測試檔、161 個案例全數通過，PWA SW 預快取建置正常）

### M6：密勒指數晶面、表面切層與 3D 向量場（Lattice Planes, Slab Builder & Vector Overlay） `[已完成 · v0.6.0]`
- 規格書：`docs/archive/M6_SPEC.md`
- [x] Phase 1（`src/viewer/` + `src/editor/` + `src/io/` + 測試）：`(hkl)` 12 稜交點與 CCW 凸多邊形（`latticePlane.ts`）、2D 高斯約化＋Bézout＋$SO(3)$ 對齊 $+z$ 切層與終止面／底層固定（`slabBuilder.ts`）、`MAGMOM` 壓縮展開／三欄表／MIC 弛豫位移差向量場（`vectorField.ts`）、以及 `ProjectArchiveV1` 向後相容保存 `latticePlanes` / `vectorOverlay` / `vectorField`
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：抽離 `PolyhedraLayer.ts`、新增 `LatticePlaneLayer.ts` 與雙 `InstancedMesh` `VectorFieldLayer.ts` 並瘦身 `CrystalViewport.ts`（含 `captureSnapshot` 自動合成）、新增 `LatticePlaneSection` / `VectorOverlaySection` / `SlabBuilderModal` 與分層 `useMemo` 效能隔離及 `AtomSite.id` 向量場生命週期管理
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（21 個測試檔、179 個案例全數通過，PWA SW 預快取建置正常）

### M7：前端設計系統與架構重構（Design System & UI Overhaul） `[已完成 · v0.7.0]`
- 規格書：`docs/archive/M7_SPEC.md`
- [x] Phase 0（`index.html`、`src/index.css`）：載入 `IBM Plex Sans` / `IBM Plex Mono`、`CellStudio | VASP Crystal Editor` 標題、`#0B0D10` `theme-color`、Gallery Porcelain (Light) / Obsidian Instrument (Dark) 全套語意 Token、3 級內文字號（`>= 13px`）與 `prefers-reduced-motion`
- [x] Phase 1（`src/hooks/`、`src/App.tsx`、`src/renderer/`）：自 `App.tsx` 拆解 `useViewportSettings`、`useEditorSession`、`useSymmetryState`、`useKeyboardShortcuts`，完整保留三層 `useMemo` 隔離、`pendingCameraStateRef`、`editorRef` 競態防護與 `isDirty` 攔截；同步 `CrystalViewport.ts` 與 `AxisGizmo.ts` 雙主題畫布與線框底色
- [x] Phase 2（`src/components/ui/`）：建立零外部依賴設計系統原語（`Button`、`SegmentedControl`、`Switch`、`ModalShell`、`SectionHeader`、`SliderField`）
- [x] Phase 3–5B（`src/components/`）：單行 `AppHeader`、左上角 `CameraControlBar`、底部置中統一浮動工具塢與上下文 Selection Action Bar、無巢狀卡片 `InspectorPanel` / `ControlPanel` / `SymmetryPanel` / `AtomEditSection` / 圖層子面板，以及全 7 個 Modal 全面遷移至 `ModalShell`（嚴格保留 `ImportModal` 無 `accept` 限制）
- [x] Phase 6 與部署準備：全站靜態規範掃描 0 違規、跨視口截圖審查（`docs/screenshots/`）與細捲軸／空貼上防呆精修、支援 `VITE_BASE_PATH` 子路徑 PWA 建置與 `.github/workflows/deploy.yml`
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（21 個測試檔、179 個案例全數通過，PWA SW 預快取收錄 `moyo_wasm_bg.wasm`）

### 多語言介面與基準文檔重構（`feat/i18n-and-component-index`） `[已完成 · v0.8.0]`
- [x] 元件索引：掃描 `src/App.tsx` 與 `src/components/` 建立 `docs/COMPONENTS.md`
- [x] i18n Phase 1–2：建立零依賴 `src/i18n/`（`en` / `zh-TW`）、`AppHeader` 切換鈕、外殼／側欄面板／全 7 個 Modal 接線與 `tests/i18n/i18n.test.ts`（22 個測試檔、186 個案例通過）
- [x] 基準文檔與路由升級：封存 `M1`–`M7` 規格至 `docs/archive/`，新增 `ARCHITECTURE.md`、`DECISIONS.md`、`DESIGN_SYSTEM.md`、`PLAYBOOKS.md`，升級 `AGENTS.md` 按需路由表，並更新 `README.md`
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（22 個測試檔、186 個案例全數通過，PWA SW 預快取收錄 `moyo_wasm_bg.wasm`）

### M8：行動裝置體驗優化與多晶體分頁工作區（Mobile UX & Multi-Crystal Tabs） `[已完成 · v0.9.0]`
- 規格書：`docs/archive/M8_SPEC.md`
- [x] Phase 1（`workspaceTabs.ts`、`useWorkspaceTabs.ts`、`WorkspaceTabBar.tsx`、`ImportModal.tsx`）：最多 8 分頁獨立狀態與相機快照還原、單一 WebGL Context 共用、`beforeunload` 全分頁防護與雙語文案
- [x] Phase 2（`InspectorPanel.tsx`、`EditorToolbar.tsx`、`ViewportCanvas.tsx`、`CameraControlBar.tsx`）：行動端三段式抽屜（`collapsed / half / full`）與 `ResizeObserver` 真實視口重框、橫屏短螢幕右側停靠守衛、行動端相機 `Axes` 收合
- [x] Phase 3（`CrystalViewport.ts`、`AppHeader.tsx`、`ModalShell.tsx`）：6/12px 觸控拾取門檻、多指守衛與 `10px` 觸控補救、`< 640px` `>= 36px` 熱區與無障礙 `More` 選單、`ModalShell` 虛擬鍵盤頭尾鎖定與 `decimal`/`numeric` `inputMode`

### M8.5：物理交互與微動效（Tactile Motion & Fluid Transitions） `[已完成 · v0.9.7]`
- 規格書：`docs/archive/M8_5_SPEC.md`
- [x] Phase 1（`src/motion/` + `Button` + `SegmentedControl` + `InspectorPanel` Tabs）：無頭二階阻尼彈簧核心、`useTactilePress`（44px 滑出取消與 70ms 橫滑讓步）、`useLiquidIndicator`（雙邊緣拉伸與像素級 `clip-path` 反色裁切）及 `tests/motion/spring.test.ts`
- [x] Phase 2（`radialThemeTransition.ts` + `useImeAnchor.ts` + `useModalMotion.ts`）：原生 View Transitions 圓形擴散主題切換（同步重繪 WebGL）、全站彈窗與彈出選單非對稱進退場、行動端 IME 首幀定錨與焦點陷阱及 `tests/motion/phase2.test.ts`
- [x] Phase 3（`useExpandingTabs.ts` + `useMagneticSheet.ts` + 工具列收尾）：分頁 1.05× 擴張與 FLIP 彈簧補位、雙向 32px 溢位遮罩、行動端抽屜三段跟手磁吸與 `tests/motion/phase3.test.ts`
- [x] 實機測試與渲染收尾優化（`v0.9.6–v0.9.7`）：主題轉場移除 `rAF` 死鎖、抽屜單一持久結構與 `setViewOffset` 3D 視口平滑重框（含均衡下滑收合）、`EditorToolbar` 無捲軸滾輪橫滑／桌面微箭頭／漸層遮罩、`CrystalViewport` `PMREM` 環境光照復原與補光降級、`AxisGizmo` 防溢位安全半徑與線性深度透明度（AI Studio 端 `npm run check` 27 個測試檔、235 項測試全數通過）

### M9：定量晶體結構分析與跨分頁批次基準總表（Structure Analysis & Batch Benchmark）`[已完成]`
- 規格書：`docs/M9_SPEC.md`
- [x] Phase 1（`src/analysis/structure/` + `tests/analysis/`）：純 TS 無頭定量分析引擎（動態格層 Periodic Image Shell Search、Shannon 1976 離子半徑與 Sn/Mn 口徑預設、$ABX_3$ 偵測與 $t/\mu$ 計算、偽立方 $a_{\text{pc}}$ 與 $Z = N_B$ 推算、兩層截斷成對鍵長與陽離子間距、八面體 $D/\sigma^2/\phi$ 與 3D `atomIds`、單結構與批次 Markdown／ASCII CSV 報表格式化）與 3 份黃金基準測試（14 項測試）
- [x] Phase 2（`useStructureAnalysis.ts` + `InspectorPanel.tsx` 4 分頁 + `AnalysisPanel.tsx` + `i18n`）：跨分頁共用基準與香農半徑設定、分頁獨立 $Z$/截斷覆寫、純文字四分頁液態切換、六大分區科學儀表介面、點擊八面體／橋接明細 3D 高亮選取與完整中英雙語字典
- [x] Phase 3（`BatchAnalysisModal.tsx` + `ModalShell` `xl` + `MAX_WORKSPACE_TABS = 12` + 4 份基準文檔同步）：擴充工作區分頁上限至 12、新增寬版 12 欄首欄固定批次基準總表（全域同步 Reference Tab、局部切換批次截斷模式、點擊列切換分頁並自動關閉、複製 Markdown 與下載 `cellstudio-batch-analysis.csv`），並同步更新 `ARCHITECTURE.md`、`COMPONENTS.md`、`DECISIONS.md` 與 `PROJECT_STATE.md`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**31 個測試檔、255 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M9.5：視覺美學渲染升級、元素配色系統、多面體優先模式與介面重整（Visual Rendering & Display UX）`[已完成]`
- 規格書：`docs/M9_5_SPEC.md`
- [x] Phase 1（`src/viewer/` + `src/io/projectArchive.ts` + `src/hooks/` + `tests/`）：三套內建色盤（`cpk` / `vesta` / `muted`）與 `Palette < Global < Per-Tab` 三層元素配色解析、擴充 `ViewerSettings` 與 `'polyhedral'` 多面體優先篩選、自動偵測多面體留空 `colorHex` 跟隨中心色、`localStorage` 全域配色持久化、多晶體分頁快照與 `.cellstudio.json` 向後相容序列化
- [x] Phase 2（`src/renderer/` + `src/components/ViewportCanvas.tsx` + `tests/renderer/renderingMath.test.ts`）：原子／化學鍵／多面體統一四種著色風格（`standard` / `glossy` / `matte` / `toon`＋程式動態 4 階 `DataTexture`）、原子＋化學鍵 `BackSide` 輪廓描邊、動態 `depthCueing` 霧效、方案 A 螢幕空間等像素選取／量測純輪廓（量測優先覆蓋）與高解析 PNG 同步（按解析度縮放輪廓、透明背景隔離霧效、白底自動切換白霧與深墨描邊）
- [x] Phase 3（`ElementColorSection.tsx` + `CollapsibleSection` + `ControlPanel.tsx` + `InspectorPanel.tsx` + `App.tsx` + `src/i18n/` + 4 份基準文檔同步）：新增元素配色器（3 段液態色盤、全域開關、`>= 36px` 原生色票、純文字來源狀態與作用域重設）、將 `Display` 分頁重整為 6 個純 CSS Grid 平滑折疊區塊（2×2 著色與顯示模式控制、多面體空規則導覽提示）、全站 10 個元件同步三層元素色點、極簡化行動底部列即時狀態（選取數／即時鍵長鍵角，閒置留白）、補齊雙語文案並同步 `ARCHITECTURE.md`、`COMPONENTS.md`、`DECISIONS.md` 與 `PROJECT_STATE.md`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**34 個測試檔、277 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M9.7：專案檔案樹系統、惰性壓縮檔匯入與批次分析聯動（Project File Tree, Lazy ZIP & Batch Linkage）`[已完成]`
- 規格書：`docs/M9_7_SPEC.md`
- [x] Phase 1（`src/project/` + `tests/project/`）：零依賴惰性 ZIP 讀取器（`zipReader.ts`，僅讀 EOCD＋Central Directory、`STORED`/`DEFLATE` 按需解壓、支援 `ZIP64` 與 `Uint8Array` / `Blob`）與無頭專案掃描器（`projectScanner.ts`，忽略黑名單 `WAVECAR`/`CHGCAR`/`vasprun.xml` 等大檔、計算目錄啟發式識別、非空 `CONTCAR` 優先、`POSCAR`/`CONTCAR` 合併計算節點）
- [x] Phase 2（`src/project/projectStorage.ts` + `src/hooks/useProjectWorkspace.ts` + `src/hooks/workspaceTabs.ts` + `src/hooks/useWorkspaceTabs.ts` + `WorkspaceTabBar.tsx` + `tests/`）：IndexedDB `cellstudio-project-cache` 雙 Object Store 輕量快取（單檔 `<= 2 MB`、主結構優先、總上限 `50 MB` 超限降級）、單一可覆寫斜體 VS Code 預覽分頁狀態機與自動釘選升級（雙擊、結構編輯、`Pin` 鈕），支援還原時自動替換未改動預設範例分頁
- [x] Phase 3（`ProjectTreeSidebar.tsx` + `AppHeader.tsx` + `ImportModal.tsx` + `App.tsx` + `src/i18n/`）：可收合左側桌面檔案樹側欄與行動端左側全高抽屜（搜尋／過濾／多選／專案基準星號釘選／展開切換 `CONTCAR` 與 `POSCAR`）、`ImportModal` 單檔／專案分段切換與全畫布 `.zip` 拖放自動路由、跨平台檔案輸入零 `accept` 限制
- [x] Phase 4（`useStructureAnalysis.ts` + `AnalysisPanel.tsx` + `InspectorPanel.tsx` + `ProjectTreeSidebar.tsx` + `BatchAnalysisModal.tsx` + `App.tsx` + 4 份基準文檔同步）：結構分析頁分組 Reference（專案基準自動對齊、同資料夾 `POSCAR`、已開啟分頁）、`BatchAnalysisModal` 雙來源（已開啟分頁／專案選取節點，突破 12 分頁上限並以每 8 節點分段解析防主執行緒卡頓）、自動前置未選中之專案基準、批次內局部覆寫基準與跳過提示，並同步更新 `ARCHITECTURE.md`、`COMPONENTS.md`、`DECISIONS.md` 與 `PROJECT_STATE.md`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**37 個測試檔、304 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M9.9：三層混合化學鍵判定引擎、Boundary Mode 2、3D 分段虛線鍵與鍵結規則表 UI（Chemical Bonding Engine & Bond Rules UI）`[已完成 · v0.10.9]`
- [x] Phase 1（`src/viewer/bondChemistry.ts`、`src/viewer/bondDetection.ts`、`src/viewer/sceneBuilder.ts`、`src/viewer/types.ts`、`src/io/projectArchive.ts`、`src/hooks/useViewportSettings.ts`、`tests/`）：純無頭 Cordero (2008) 共價半徑／Pauling 電負度／Shannon 護欄常數表、動態格層週期掃描與三層混合偵測引擎（極性過濾＋Hoppe ECoN 首殼層＋次殼層中點上限夾限）、VESTA Boundary Mode 2 單向配體補齊與純非金屬分子 BFS（上限 64 顆，排除類金屬）、結構編輯自動協調與 `.cellstudio.json` 向後相容持久化
- [x] Phase 2（`src/renderer/renderingMath.ts`、`src/renderer/CrystalViewport.ts`、`src/viewer/polyhedra.ts`、`tests/renderer/renderingMath.test.ts`、`tests/viewer/polyhedra.test.ts`）：單一 `InstancedMesh` 批次渲染實線雙半鍵與偶數分段（`6` / `8` 段）3D 實體虛線鍵（支援全部 4 種材質風格、防縫隙外輪廓描邊、景深霧效、Context 復原與高解析 PNG 出圖同步）、邊界補齊原子拾取與方案 A 選取／量測高光相容，以及配位多面體動態多層鄰居搜尋、鍵結上限與 Boundary Mode 2 同步
- [x] Phase 3（`src/components/BondRulesSection.tsx`、`src/components/ControlPanel.tsx`、`src/components/PolyhedraSection.tsx`、`src/components/InspectorPanel.tsx`、`src/App.tsx`、`src/hooks/useViewportSettings.ts`、`src/i18n/` + 4 份基準文檔同步）：於 `Display` 分頁移除舊版 `bondTolerance` 滑桿與 `Pair cutoffs` UI，新增預設展開之「化學鍵規則」雙列髮絲線規則表（邊界配體補齊開關、重新自動偵測、元素色點與 `Pb-Br` 標籤、`0 <= min < max <= 10` 防呆、實線／虛線切換、刪除與防重複新增元素對列），同步 `PolyhedraSection` 自動偵測／新增預填／一鍵同步鍵結上限並移除重複邊界開關，同步更新 `ARCHITECTURE.md`、`COMPONENTS.md`、`DECISIONS.md` 與 `PROJECT_STATE.md`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**38 個測試檔、329 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M10：VASP 電子結構分析與出版級能帶／態密度繪圖工作區（Band Structure & DOS Workspace）`[已完成 · v0.11.0]`
- 規格書：`docs/M10_SPEC.md`
- [x] Phase 1（`src/analysis/electronic/` + `tests/analysis/electronic/`）：純 TS 無頭解析與計算引擎（倒晶格距離校正與 Line-mode `KPOINTS` 斷點偵測、`OUTCAR` 尾端 $E_F$ 提取與跨目錄優先序、`EIGENVAL` / 串流 `PROCAR`（扁平 `Float32Array`＋Fortran 負號防呆＋`AbortSignal`） / `DOSCAR`（總態密度＋分波 PDOS＋高斯展寬）與直接／間接帶隙及 `ISPIN=2` 雙自旋帶隙演算法），新增 5 個測試檔、20 項測試
- [x] Phase 2（`src/project/` + `src/hooks/useElectronicWorkspace.ts` + `src/components/AppHeader.tsx` + `src/components/ProjectTreeSidebar.tsx` + `src/components/electronic/` + `src/App.tsx`）：惰性 ZIP 串流解壓（`extractZipEntryStream`）與 `256 KB` 滑動尾窗讀取（`extractZipEntryTailText`）、三層級 IndexedDB 快取（嚴禁 `PROCAR`/`OUTCAR`、單檔 `<= 4 MB` 輕量電子檔）、跨目錄自動配對（`electronicPairing.ts`）、雙軌工作區 Hook（專案樹／散檔增量補拖＋M9.5 色盤即時連動）、主畫布 `3D / Band & DOS` 切換（常駐單一 WebGL Context）與側欄一鍵繪圖入口
- [x] Phase 3（`src/analysis/electronic/plotLayout.ts` + `src/components/electronic/ElectronicPlotCanvas.tsx` + `src/components/electronic/PlotCrosshairHud.tsx` + `tests/analysis/electronic/plotLayout.test.ts`）：零依賴無頭 SVG 期刊級版面引擎（並排聯圖 72%/28% 共 Y 軸／單能帶／單 DOS、能量視窗剔除、Colorline 漸層著色與 Fatband 粗細映射、`ISPIN=2` 鏡像 DOS 與實虛線區分、VBM/CBM 帶隙箭頭、強制字級 `>= 13` 與同源 XML 序列化）與桌機懸停／行動觸控十字游標前 3 大軌域權重 HUD
- [x] Phase 4（`src/components/electronic/ElectronicControlPanel.tsx` + `src/components/electronic/ElectronicExportModal.tsx` + `src/App.tsx` + `src/i18n/` + 4 份基準文檔同步）：完整電子結構右側面板與行動端三段抽屜（資料來源與費米能階、帶隙摘要一鍵複製、版面與座標軸／高斯展寬／線寬／填充透明度／寬高比／字級、軌域與自旋樣式連動 M9.5 色盤）、出版級匯出對話框（預設 Publication Light 純白出版底色、無損 SVG 與 300/600 DPI 離屏 PNG、即時預覽），並同步更新 `ARCHITECTURE.md`、`COMPONENTS.md`、`DECISIONS.md` 與 `PROJECT_STATE.md`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**45 個測試檔、370 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M10.5：電子結構智慧群組、原生句柄持久化、二進位快取與動態資料夾同步（Smart Electronic Grouping, Native Handle Cache & Live Folder Sync）`[已完成 · v0.11.5]`
- 規格書：`docs/M10_5_SPEC.md`
- [x] Phase 1（`src/project/electronicGrouping.ts` + `types.ts` + `projectScanner.ts` + `electronicPairing.ts` + `tests/project/electronicGrouping.test.ts`）：階段語意電子群組引擎（`band`/`dos`/`scf`/`relax`/`conv`/`generic` 辨識、嚴格排除 `conv`/`test`、Primary／Auxiliary 雙層級、多變體共享 `scf`/`relax` 回退、無碰撞 `displayName` 與手動覆寫 `applyManualGroupOverride`），完整覆蓋 `VASP_CsPbBr3/` 黃金樹、扁平目錄、多變體與任務優先測試
- [x] Phase 2（`src/project/electronicCacheCodec.ts` + `src/project/handleStorage.ts` + `src/project/projectStorage.ts` + `src/project/projectScanner.ts` + `tests/project/electronicCacheCodec.test.ts` + `tests/project/projectStorage.test.ts`）：結構化二進位 `Float64Array`/`Float32Array` 編解碼、IndexedDB `cellstudio-project-cache` v1 升級 v2（新增 `handles` 與 `electronic_cache`、30/80 MB＋25% 剩餘空間 LRU 配額、`cacheMode: 'handle-light'`）與 `scanDirectoryHandle` 黑名單短路（不呼叫 `getFile()`）、`<4 KB` `KPOINTS` Line-mode 偵測及 `skippedErrorCount` 容錯
- [x] Phase 3（`src/project/liveFolderSync.ts` + `src/hooks/useProjectWorkspace.ts` + `src/hooks/useElectronicWorkspace.ts` + `tests/project/liveFolderSync.test.ts`）：雙引擎 `ProjectFolderWatcher`（`FileSystemObserver` 路徑黑名單過濾＋`400ms` 防抖與 `errored`/`unknown` 自動降級、前景 `focus`/`visibilitychange` `3000ms` 節流、全平台 `syncNow()` 含 `.zip` 指紋檢查）、純函式 `diffProjectSnapshots`、背景靜默同步保留展開／勾選／基準／持久化 `groupOverrides`、權限失效降回 `'prompt'`、非中斷 `staleActiveResource` 判定與 Handle 零複製串流／非 Handle `electronic_cache` 讀寫
- [x] Phase 4（`ProjectTreeSidebar.tsx` + `ElectronicPlotCanvas.tsx` + `ElectronicControlPanel.tsx` + `ImportModal.tsx` + `App.tsx` + `src/i18n/` + 4 份基準文檔同步）：側欄連線狀態與手動同步／`prompt` 恢復連線列、頂部 `檔案樹 / 電子結構群組` 雙視圖切換（切入能帶視圖自動聯動並保留手動切回）、零截斷可搜尋電子群組清單（`B D P` 純文字標記＋輔助計算開關）、控制面板群組快切與同容器優先分組手動配對覆寫、脫離文檔流之頂部非中斷磁碟異動提示條（檔案移除僅顯示忽略按鈕）、原生目錄／`.zip` 句柄與 `onDrop` `getAsFileSystemHandle()` 優先匯入（全站 `<input>` 零 `accept=`）、補齊中英雙語鍵值並同步 4 份基準文檔
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**49 個測試檔、406 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M10.5.1 / M10.5.2：行動端原生句柄懶載入與 Android 前景 `active-only` 輕量同步`[已完成 · v0.11.6]`
- [x] M10.5.1（`src/project/projectStorage.ts`、`handleStorage.ts`、`projectScanner.ts`、`src/hooks/useProjectWorkspace.ts`）：原生句柄匯入全面改採 `cacheMode: 'handle-lazy'`（跳過首次預提取，改採按需讀取與 read-through 單檔快取）、導入目錄掃描並發上限（`DIR_WALK_CONCURRENCY = 6`）與句柄讀取並發限流器（`DEFAULT_HANDLE_READ_CONCURRENCY = 4`）、補齊延遲 0-byte `CONTCAR` 讀取時自動回退同目錄 `POSCAR`，消除手機端句柄耗盡與首次掛載卡頓
- [x] M10.5.2（`src/project/liveFolderSync.ts`、`src/hooks/useProjectWorkspace.ts`、`tests/project/liveFolderSync.test.ts`）：Engine B 前景 `focus`/`visibilitychange` 同步對原生目錄句柄改採 `scope: 'active-only'`（`ACTIVE_PROBE_CONCURRENCY = 4`，僅輕量探測 0–6 個使用中檔案並於全量同步進行時讓路），避免行動端切回 App 重複全樹掃描

### M10.7：全站深度 UI/UX 梳理、雙視圖統一、行動雙工體驗、物理微動效與 i18n Phase 3`[已完成 · v0.12.4]`
- 規格書：`docs/M10_7_SPEC.md`
- [x] Phase 1（`src/project/electronicGrouping.ts`、`src/components/AppHeader.tsx`、`WarningBanner.tsx`、`ElectronicPlotCanvas.tsx`、`src/hooks/useKeyboardShortcuts.ts`、`src/App.tsx`、`src/i18n/`、`tests/project/electronicGrouping.test.ts`）：新增 `findElectronicGroupForStructureNode` / `findPrimaryStructureNodeForElectronicGroup` 同材料雙向互跳、雙視圖上下文頂部列與單一主匯出 CTA 路由、保留頂部列之純淨展示模式（Zen Mode，`F` 切換且進出還原側欄）、跨視圖 `WarningBanner`（能帶視圖隱藏 3D 解析警示，`infoNotice` `3500ms` 自動消失＋懸停／聚焦暫停＋`useExitPresence`）與雙視圖快捷鍵嚴格隔離
- [x] Phase 2（`src/components/AnalysisPanel.tsx`、`InspectorPanel.tsx`、`ControlPanel.tsx`、`ElectronicControlPanel.tsx`、`ElectronicPlotCanvas.tsx`、`src/hooks/useElectronicWorkspace.ts`、`tests/hooks/useElectronicWorkspacePrefs.test.ts`）：`AnalysisPanel` 5 大區段全面遷移至 `CollapsibleSection` 附等寬純文字 `summary`（全部收合／展開、記憶手動開合＋智慧預設）、`ControlPanel` 預設僅展開 `geometry` 與 `bondRules`、`ElectronicControlPanel` 移除重複主匯出鈕並重排高頻區段、新增 `lockEnergyWindow` 立即捕獲鎖定與 `cellstudio-electronic-plot-prefs-v1` `localStorage` 持久化（重設預設一併清除）、`ElectronicPlotCanvas` 行動端壓縮為單行 `h-10` 橫滑緊湊列
- [x] Phase 3 與實機精修（`v0.12.0–v0.12.4`：`src/motion/useSwipeDismissDrawer.ts`、`src/components/ProjectTreeSidebar.tsx`、`ErrorBoundary.tsx`、`ShortcutsModal.tsx`、`AppHeader.tsx`、`ElectronicPlotCanvas.tsx`、`PlotCrosshairHud.tsx`、`src/analysis/electronic/plotLayout.ts`、`src/App.tsx`、`src/hooks/*.ts`、`src/i18n/`、`tests/` + 4 份基準文檔同步）：零 Re-render GPU 左滑關閉側欄手勢（`6px` 起手與大拇指弧線 `0.85` 水平鎖定、按鈕／節點列／遮罩全域起手與捕獲階段合成 `click` 攔截、右拉 `<= 12px` 阻尼、`30%` 距離／`-0.45 px/ms` 速度結算與 `ReducedMotion` 降級）、「純即時 `ResizeObserver` 管線」（桌面／直立大視口 `width >= 768px` 如 `1080×1920`、橫屏短螢幕、以及行動抽屜收合態 `collapsed`：強制 `active: false`、`plotTransformCss: 'none'`、`hudHidden: false`、`availableHeightPx = innerHeightPx` 即時重算比例）與「直向行動抽屜展開重框管線」（僅於展開／拖曳／過渡態啟用 `phase === 'frame'` 60fps 純 GPU 跟手縮放並 `.cancel()` 執行中動畫、展開／收合雙向定錨與點擊切換檔位 `240ms` WAAPI `Element.animate` FLIP 無縫比例變形並在收合完成後歸位 `none`、`<= 1px` `ResizeObserver` 防干擾守衛）嚴格隔離、直立 `half` 態調升至 `min(48dvh, 440px)`、`2.5×` 視口級 `fixed` 向量放大鏡（頂部空間不足自動左右對側閃避防手指遮擋）、`ElectronicControlPanel` 標題同步顯示配對結構化學式（含二進位快取命中自動解析）並移除重複切換器、`PlotCrosshairHud` 全尺寸嚴格單行化（行動端隱藏路徑點與投影態 `#N`、`ISPIN=2` DOS 總和簡寫與整數百分比軌域讀值）、`staleActiveResource` 橫幅 `useExitPresence`（`180ms/140ms`）與 `3D ⇄ Band & DOS` `150ms` 純 `opacity` 淡入（嚴守 ADR-38）、四分區獨立 `ErrorBoundary`、單頁四組 `ShortcutsModal`、完整 i18n Phase 3 並同步 4 份基準文檔
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**51 個測試檔、438 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M10.8：跨裝置全面優化與輸入能力自適應升級（Multi-Device Architecture, Tablet/Hybrid UX & Input Resilience）`[已完成 · v0.13.0]`
- 規格書：`docs/archive/M10_8_SPEC.md`
- [x] Phase 1（`src/hooks/deviceProfile.ts`、`src/hooks/useDeviceProfile.ts`、`src/hooks/index.ts`、`src/motion/useSwipeDismissDrawer.ts`、`src/motion/useTactilePress.ts`、`tests/hooks/deviceProfile.test.ts`、`tests/motion/useSwipeDismissDrawer.test.ts`、`tests/motion/spring.test.ts`）：純無頭雙軸裝置與輸入能力決策引擎 `resolveDeviceProfile`（解耦 `inputProfile` 與 `deviceClass`，確保電腦直立窄視窗與平板恆走 `desktop-resize` Pipeline A）、`useDeviceProfile()` 與 `<html>` `data-*` 語意屬性同步、`useSwipeDismissDrawer` 擴充支援 `side?: 'left' | 'right'` 與右緣 `20px` 邊緣保護、`useTactilePress` 升級雙軸 `Math.hypot(dx, dy) > touchSlop` 捲動讓步
- [x] Phase 2（`src/App.tsx`、`src/components/AppHeader.tsx`、`ProjectTreeSidebar.tsx`、`InspectorPanel.tsx`、`ElectronicControlPanel.tsx`、`ElectronicPlotCanvas.tsx`、`src/i18n/`、`tests/components/appHeaderLayout.test.ts`）：全站接入 `useDeviceProfile()` 統一四態右側面板（`docked` / `overlay-drawer` / `compact-landscape` / `bottom-sheet`）與雙態左側專案樹（統一右側寬度 `344px`、分離 `docked`/`overlay` 開合記憶與左右覆蓋抽屜互斥、專案快取僅於 `docked` 自動展開）、`AppHeader` 三級防溢位收納（`compact` / `medium` / `full`，確保 `Import`/`Export`/面板開關永不溢出）、移除衝突 `md:` 顯隱類別並以 `plotPipeline` 與 `headerTier` 徹底解耦能帶雙管線與單行 `h-10` 緊湊列
- [x] Phase 3 收尾（`src/components/ProjectTreeSidebar.tsx`、`WorkspaceTabBar.tsx`、`CameraControlBar.tsx`、`EditorToolbar.tsx`、`ElectronicControlPanel.tsx`、`ElectronicPlotCanvas.tsx`、`ui/ModalShell.tsx`、`src/index.css`、`src/App.tsx`、`src/renderer/CrystalViewport.ts`、`src/i18n/`、`tests/components/electronicPlotInteraction.test.ts`、`tests/renderer/crystalViewportPointer.test.ts` + 4 份基準文檔同步）：`supportsHoverReveal` 驅動專案樹節點動作鈕顯隱（無精細指標時柔和 75% 常駐）、全域 `[data-touch-targets="true"]` 放大滑桿／對話框關閉鈕／分頁列／側欄／相機控制條／工具塢／軌域通道列熱區至 `>= 36px`、全裝置活躍預覽分頁一律提供單鍵 `Pin` 釘選鈕、`ElectronicPlotCanvas` 分離 `pen`（即時懸停十字準星＋長按 `-36px` 微距放大鏡）與 `touch`（`-104px` 防遮擋放大鏡＋輕點繪圖框外空白區 `< 8px` 清除準星）、`CrystalViewport` 補齊過期多指自癒／`visibilitychange` 指標清理／`handleResize` 動態 DPR 同步，並同步更新 `ARCHITECTURE.md`、`COMPONENTS.md`、`DECISIONS.md` 與 `PROJECT_STATE.md`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**55 個測試檔、473 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M10.8.1：電子圖表精修、固定側欄滑動動效、真實串流進度與重開免同步秒開電子快取（Plot Polish, Docked Rail Motion, True Progress & Instant Electronic Cache）`[已完成 · v0.13.1]`
- [x] Phase 1（`src/analysis/electronic/plotLayout.ts`、`src/components/electronic/ElectronicPlotCanvas.tsx`、`src/components/electronic/ElectronicControlPanel.tsx`、`src/components/InspectorPanel.tsx`、`src/components/ProjectTreeSidebar.tsx`、`src/App.tsx`、`src/i18n/`、`tests/analysis/electronic/plotLayout.test.ts`）：修復直立 `mobile-sheet-flip` 收合態 `PlotCrosshairHud` 遮擋橫軸問題（保留 `48px` 淨空並維持單調回收與 WAAPI FLIP）、能量視窗導入預設 `[-8, +8]` eV 對稱精細軌道與標題列 `Auto` 旁 `±8 eV / 完整範圍` 切換（超界自動展開、超界切回自動重設為預設 Auto `-4 ~ +4 eV`），並為 `docked` 固定側欄（左側專案樹與右側檢視／電子面板）加入無擠壓平滑滑動展開／收合動效（手機 `compact-landscape` 維持原狀並支援 `prefers-reduced-motion`）
- [x] Phase 2 收尾（`src/project/handleStorage.ts`、`src/analysis/electronic/procarParser.ts`、`src/project/electronicCacheCodec.ts`、`src/project/projectStorage.ts`、`src/project/projectScanner.ts`、`src/project/liveFolderSync.ts`、`src/hooks/useProjectWorkspace.ts`、`src/hooks/useElectronicWorkspace.ts`、`src/components/ProjectTreeSidebar.tsx`、`src/components/electronic/ElectronicPlotCanvas.tsx`、`src/components/BatchAnalysisModal.tsx`、`src/App.tsx`、`src/index.css`、`src/i18n/`、`tests/` + 4 份基準文檔同步）：新增單次解析回傳真實 `totalBytes` 之 `openHandleFileStreamWithMeta()`、`PROCAR` `55ms` 節流進度與無頭 `setTimeout(0)` 讓步、`scanDirectoryHandle`／`ProjectFolderWatcher` 真實掃描與同步計數、移除寫死 `25%` 假進度並新增 GPU `.progress-indeterminate-bar` 不定進度條；全面開放原生句柄 Write-Through＋Cache-First 二進位 `electronic_cache`（含 `structureFormula`、穩定群組路徑鍵、`sourcePaths` 同步 Diff 精準失效）、未快取 `prompt` 句柄內聯「恢復連線」橫幅（授權後自動重載），且 `hydrate()` 與 `reconnectHandle()` 於已有快取索引時跳過阻塞式全量重掃直啟監看器，同步更新 4 份基準文檔至 `v0.13.1`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**55 個測試檔、481 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M10.8.2：雙向智慧視圖切換、電子圖表進度條原地替換、DOS 軸預設調整與單擊開新分頁（Smart View Toggle, In-Place Plot Progress, DOS Axis Default & Pinned Single-Click Tabs）`[已完成 · v0.13.2]`
- [x] **方案 A：單一雙向智慧 `[3D | 能帶與 DOS]` 切換、0px 位置鎖定與末層名稱**（`src/components/AppHeader.tsx`、`src/components/electronic/ElectronicPlotCanvas.tsx`、`src/App.tsx`）：移除獨立跨視圖跳轉鈕（含行動 `More` 選單項）；寬屏下將僅 3D 顯示之 `Snapshot` 移至中央 `Inspect / Measure` 旁，並將 `[3D | Band & DOS]` 鎖定於右側 `Import` 緊鄰左側（雙視圖 0px 水平位移）；`App.tsx` `handleChangeMainView` 實現雙向同材料智慧連動（`3D -> 能帶` 快取優先自動載入對應群組，`能帶 -> 3D` 聚焦已開分頁或開固定新分頁）；新增 `formatLeafGroupName` / `formatLeafStructureFolder` 僅顯示末層名稱並於 `title` 保留完整路徑
- [x] **單擊專案節點一律開啟固定新分頁**（`src/hooks/workspaceTabs.ts`、`src/hooks/useWorkspaceTabs.ts`、`src/components/WorkspaceTabBar.tsx`、`src/components/ProjectTreeSidebar.tsx`、`src/App.tsx`）：移除斜體預覽分頁、`Pin` 鈕與重複 `+` 按鈕；僅開啟未改動預設 `CsPbBr3` 範例分頁時首次單擊就地替換為正式固定分頁，後續單擊皆開啟正式新分頁（已開則聚焦，達 12 分頁上限則提示不覆寫）
- [x] **電子圖表進度條固定頂列原地替換**（`src/components/electronic/ElectronicPlotCanvas.tsx`）：移除頂列上方獨立進度區塊，鎖定頂列固定高度（寬屏 `h-11`／中窄屏 `h-10`），載入中原地替換為階段／檔名／真實百分比（或 GPU 不定動畫）與取消鈕，涵蓋空態與 Zen Mode 載入且 0px 垂直跳動
- [x] **DOS 軸預設 `120`（`10..200` 固定滑桿＋跨群組保留）與能量視窗單鈕狀態切換**（`src/hooks/useElectronicWorkspace.ts`、`src/components/electronic/ElectronicControlPanel.tsx`、`src/i18n/`）：預設 `dosMax: 120`、滑桿固定 `10..200` 整數刻度（`step=1`）保留 `Auto` 峰值適配並跨群組保留使用者設定；能量視窗標題列合併為單一 `Full range / Auto` 狀態切換鈕（`resolveEnergyWindowActionMode`）；同步更新單元測試與 4 份基準文檔至 `v0.13.2`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**55 個測試檔、485 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M10.8.3：多面體樣式自動啟用、PWA 版本更新檢測、全域配色同步修復與系統提示自動淡出修復（Polyhedral Style Auto-Enable, PWA Version Update Check, Global Palette Sync & Notice Auto-Dismiss Fix）`[已完成 · v0.13.2]`
- [x] **3D 多面體顯示樣式自動啟用與條件式收回**（`src/hooks/useViewportSettings.ts`、`src/hooks/workspaceTabs.ts`、`src/hooks/useWorkspaceTabs.ts`、`src/App.tsx`）：新增純狀態機 `applyDisplayStyleTransition` 與每分頁暫態旗標 `polyhedraAutoEnabled`；切換至 `'polyhedral'` 時自動設 `showPolyhedra: true` 並自動偵測（或重新啟用既有停用規則）；若為自動開啟且期間未手動干預多面體開關或規則，切離至球棍等樣式時自動收回隱藏，手動開啟或手動接管則完整保留
- [x] **PWA Prompt 模式版本更新檢測（`v0.13.2`）**（`vite.config.ts`、`src/vite-env.d.ts`、`src/main.tsx`、`src/hooks/appVersionController.ts`、`src/hooks/useAppVersionCheck.ts`、`src/components/ShortcutsModal.tsx`、`src/App.tsx`）：於 `vite.config.ts` 僅注入編譯期 `__APP_VERSION__ = '0.13.2'` 與 `registerType: 'prompt'`（不更動 `VITE_BASE_PATH`、`manifest` 與 `.wasm` 預快取）；新增純可測 PWA 更新控制器、頂部非中斷浮動更新橫幅（與磁碟異動橫幅堆疊不重疊），並於 `ShortcutsModal` 底部髮絲區呈現版本號 `v0.13.2`、「檢查更新」按鈕與五態即時雙語回饋（`checking` / `up-to-date` / `update-available` / `offline` / `unsupported`）
- [x] **全域基礎色盤與元素色跨分頁選擇性同步修復**（`src/hooks/useViewportSettings.ts`、`src/hooks/workspaceTabs.ts`、`src/hooks/useWorkspaceTabs.ts`、`src/App.tsx`）：持久化 `globalColorPalette`（`localStorage` 鍵 `cellstudio.globalColorPalette.v1`）並追蹤每分頁 `hasCustomColorPalette`；開啟「全域預設」切換基礎色盤（`CPK / VESTA / Muted`）時透過 `syncWorkspaceColorPalette` 同步未手動覆寫過色盤之已開分頁與後續新分頁，單獨覆寫過色盤或個別元素色之分頁維持獨立設定（嚴守 ADR-23 `Palette < Global < Per-Tab`）；重構全域元素色突變脫離 `setSettings` updater 消除 React 19 StrictMode 競態
- [x] **系統提示與 `CONTCAR` 載入提示穩定自動淡出修復**（`src/components/warningBannerLogic.ts`、`src/components/WarningBanner.tsx`、`src/App.tsx`）：建立可直測 `createNoticeAutoDismissController` 與 `partitionStructureNotices`，移除 `onDismissInfoNotice` 不穩定依賴並以 `pointerType === 'mouse'` 嚴格限制懸停暫停（杜絕行動端觸控卡死）；將 `VELOCITY_BLOCK_STRIPPED` 與 `XYZ_GENERATED_BBOX` 等資訊型解析提示拆分至獨立 `3500ms` 自動淡出通道（由 `warningsKey = structureKey` 與簽章驅動，支援連續 `CONTCAR` 載入重觸發與 `150ms` 淡出），結構警告與錯誤維持常駐
- [x] **單元測試、雙語同步與 4 份基準文檔更新**：補齊 `useViewportSettings.test.ts`、`workspaceTabs.test.ts`、`appVersionController.test.ts` 與 `warningBannerLogic.test.ts` 並同步 `en.ts` / `zh-TW.ts` 及 4 份基準文檔至 `v0.13.2`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**57 個測試檔、503 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

### M10.8.4：修復切換 CONTCAR 分頁與雙視圖重複彈出例行載入提示、移除電子面板冗餘群組下拉與基準文檔同步（CONTCAR Notice Lifecycle Fix, Electronic Panel Switcher Removal & Docs Sync）`[已完成 · v0.13.3]`
- [x] **分離結構切換與首次載入資訊提示生命週期**（`src/components/warningBannerLogic.ts`、`src/components/WarningBanner.tsx`、`src/hooks/useEditorSession.ts`、`src/hooks/useWorkspaceTabs.ts`、`src/App.tsx`）：於 `warningBannerLogic.ts` 新增無頭純狀態機 `reduceInfoWarningsGate` 與 `shouldTriggerInfoWarningsBanner`，由 `useEditorSession` 維護獨立 `loadNoticeKey` 與 `infoWarningsEligible`（僅於 `commitNewStructure`、`commitProjectArchive` 及 `isFreshLoad: true` 之新開分頁／專案首開／磁碟明確重載時啟用）；切換既有 3D 分頁、複製分頁、關閉分頁回落及從「能帶與 DOS」切回 3D 一律抑制重彈 `VELOCITY_BLOCK_STRIPPED` / `XYZ_GENERATED_BBOX` 例行提示，持久性解析警告與錯誤橫幅維持不受影響
- [x] **移除電子結構控制面板頂部「切換專案群組」下拉選單**（`src/components/electronic/ElectronicControlPanel.tsx`、`src/App.tsx`、`src/i18n/{en,zh-TW}.ts`）：移除與左側專案樹重疊之 `electronic-group-switcher` 區塊、`switchableGroups` 與冗餘 `onSelectElectronicGroup` 屬性（保留「資料來源」區段內目前群組名稱、手動能帶／DOS 配對覆寫與側欄／畫布既有切換流程），並同步清除雙語字典中未使用之 `electronic.switchGroupLabel` 與 `electronic.switchGroupAria`
- [x] **版本回退常數對齊、單元測試與 4 份基準文檔同步（`v0.13.3`）**（`src/hooks/appVersionController.ts`、`tests/hooks/appVersionController.test.ts`、`tests/components/warningBannerLogic.test.ts`）：將 `FALLBACK_APP_VERSION` 更新為 `'0.13.3'` 並抽出 `resolveAppVersion` 驗證回退行為（嚴格維持 `vite.config.ts`、`index.html` 與圖標資產零異動，留待回流後本機處理），補齊 `CONTCAR` 載入提示閘門 4 項單元測試並同步更新 `ARCHITECTURE.md`、`COMPONENTS.md`、`DECISIONS.md` 與 `PROJECT_STATE.md`
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（**57 個測試檔、507 項測試**全數通過，設計系統 6 項靜態掃描 0 命中）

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
│   ├── archive/    (M1_SPEC.md~M10_8_SPEC.md, V1_0_HARDENING_SPEC.md, V1_AUDIT_LEDGER.md 歷史規格與稽核封存)
│   └── screenshots/ (M7 Phase 6 Desktop & Mobile visual verification)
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
│   ├── hooks/      (M7–v1.0.0 7 大參照穩定核心 Hooks、deviceProfile/useDeviceProfile、appVersionController/useAppVersionCheck、warningBannerLogic、useWorkspaceChromeLayout、useWorkspaceModalControls、useProjectElectronicBridge、workspaceTabs 與雙視圖隔離快捷鍵；零匯入 src/components/)
│   ├── i18n/       (零依賴 en / zh-TW 雙語字典與 I18nProvider)
│   ├── io/         (M5/M6/M9.5/M9.9 純 TS 多格式 CIF/XYZ/.cellstudio.json 互通與專案存檔)
│   ├── motion/     (M8.5/M10.7/M10.8 無頭物理彈簧引擎、雙軸捲動讓步 useTactilePress、液態切換、圓形主題擴散、IME 定錨、底部磁吸抽屜與左右雙向覆蓋抽屜滑動關閉 useSwipeDismissDrawer)
│   ├── platform/   (v1.0.0 跨平台 I/O 抽象層：types, webTypes, webPlatform，零 React/Three/WASM 依賴)
│   ├── project/    (M9.7–v1.0.0 惰性串流 ZIP、階段語意電子群組與雙向配對、原生句柄持久化與並發限流、雙引擎動態資料夾同步與 stop() 嚴格中止、無頭專案掃描器與 IndexedDB v2 二進位快取)
│   ├── symmetry/   (M4/v1.0.0 @spglib/moyo-wasm 隔離適配、動態 WASM 載入與對稱操作)
│   ├── viewer/     (M2–M9.9 純 TS 三層混合鍵結引擎、Boundary Mode 2 補齊、三套色盤、多面體優先篩選、3D 凸包、配位多面體、(hkl) 晶面與向量場)
│   ├── renderer/   (M2–v1.0.0 CrystalViewport 協調器＋ViewportMaterials、ViewportSnapshotExporter、ViewportPicking、PolyhedraLayer、LatticePlaneLayer、VectorFieldLayer、renderingMath 與 AxisGizmo)
│   └── components/ (M2–v1.0.0 跨平台響應式 React UI：RightPanelShell、WorkspaceBannerStack、WorkspaceModalsHost（10 個 React.lazy Modals）、useWorkspacePanelSlices、AppHeader、ErrorBoundary、React.memo InspectorPanel（5 Slices）與 ProjectTreeSidebar（4 Slices＋project/*）、electronic/（含 sections/*、ElectronicCanvasTopBar、ElectronicEmptyState、usePlotMobileFlip、usePlotPointerLoupe）、MathFormulaView、BondRulesSection、ElementColorSection、AnalysisPanel、BatchAnalysisModal 與 ui/ 原語含 DualRangeSlider)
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
1. 驗證 GitHub Pages（`/cell-studio/`）部署之 `v1.0.0` 正式版 PWA 更新流程與跨裝置實機體驗。
2. 後續功能迭代以 `v1.0.0` 基準文檔與 `src/platform/` 邊界為起點，必要時規劃桌面原生封裝（如 Tauri）。

