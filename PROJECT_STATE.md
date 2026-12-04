# PROJECT_STATE.md — CellStudio

- **專案名稱**：CellStudio（Repo：`cell-studio`）
- **目前版本**：`v0.7.0`（M1–M7 開發、自動化驗證與 GitHub Pages 線上實機 PWA 驗收全數通過）
- **當前階段**：`feat/i18n-and-component-index` 分支進行中 — 已完成元件索引、雙語介面（Phase 1–2）與重構基準文檔體系
- **最後更新**：2026-12-04

---

## 1. 已定案之技術與架構決策
- **跨平台架構**：純前端 Web App + PWA（TypeScript + Vite + React 19 + Three.js + Tailwind CSS v4 + `vite-plugin-pwa`），預留未來以 Tauri 封裝 Windows 桌面版之彈性。
- **分層隔離**：`src/core/`、`src/viewer/`、`src/editor/` 零 React/Three.js/DOM/Node/WASM 依賴；所有 `@spglib/moyo-wasm` 呼叫隔離於 `src/symmetry/`。
- **數學慣例**：全面採用 VASP 列向量慣例（$\mathbf{r} = \mathbf{f}\mathbf{A}$），非正交晶胞一律以自適應 MIC（$\ge 27$ 影像）搜尋。
- **對稱性引擎**：整合 `@spglib/moyo-wasm` v0.22.3（`moyo_wasm_bg.wasm` 由 PWA Workbox 預快取以支援完全離線運作）。

---

## 2. 里程碑路線圖（Roadmap）

### M1：無頭核心引擎（Core Engine + Unit Tests）— `[已完成 · v0.1.0]`
- 規格書：`docs/archive/M1_SPEC.md`
- [x] 初始化專案設定（`package.json`, `tsconfig.json`, `vitest` 配置與 `npm run check`）
- [x] `src/core/types.ts`、`src/core/errors.ts`、`src/core/elements.ts`（Z=1–118 與 POTCAR 後綴正規化）
- [x] `src/core/math.ts`（3×3 矩陣、Direct/Cartesian 轉換、非正交自適應 MIC 與鄰居搜尋）
- [x] `src/core/poscarParser.ts` 與 `src/core/poscarWriter.ts`（涵蓋 VASP 4/5、負體積縮放、CONTCAR 速度截斷、LF 無 BOM 匯出與 POTCAR 異動偵測）
- [x] `src/core/operations.ts`（置換、刪除、新增、Wrap、固定旗標、一般 $3\times 3$ 矩陣擴胞）
- [x] `tests/core/` 全數通過（4 個測試檔、75 個案例、11 組 fixtures）

### M2：跨平台 3D 檢視器（3D Viewer + PWA）— `[已完成 · v0.2.0]`
- 規格書：`docs/archive/M2_SPEC.md`
- [x] Phase 0：React 19 + Three.js + Tailwind CSS v4 + `lucide-react` + `vite-plugin-pwa` 與純 Node `zlib` PWA 圖示
- [x] Phase 1（`src/viewer/` + `tests/viewer/`）：3D Cell List 成鍵、CPK 配色、實例量測、雙投影與軸向相機數學、3 組內建示範結構
- [x] Phase 2（`src/renderer/` + `src/components/`）：`CrystalViewport`（`InstancedMesh` 重建與 `computeBoundingSphere()`、無縫 Ortho/Persp、Tap-vs-Drag 拾取）、DPR＋Painter's Algorithm `AxisGizmo`、響應式介面與 `HitDisambiguationMenu` 視窗鉗制

### M3：圖形化互動編輯器（Interactive Editor）— `[已完成 · v0.3.0]`
- 規格書：`docs/archive/M3_SPEC.md`
- [x] Phase 1（`src/editor/` + `src/viewer/` + `tests/editor/`）：純 TS 不可變 Undo/Redo 狀態機（上限 50 步、`cleanState` 衍生 `isDirty`）、元素／分數切層／MIC 半徑批次選取、跨邊界幾何中心與重疊檢查、`showBonds`／`showSelectiveDynamics`／`isSelected`／`isFixed` 投影擴充
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：`InstancedMesh` 批次選取外環、單一合併 `LineSegments` SD 鎖定標記、響應式 `EditorToolbar`、`AtomEditSection`、`BatchSelectModal`、`AddAtomModal`、`SupercellModal`、`ExportModal`（POTCAR 異動警告與無副檔名 `LF` 下載）、鍵盤快捷鍵與 `isDirty` 防護

### M4：進階視覺化、對稱性分析與高解析出圖（Polyhedra, Symmetry & Snapshot）— `[已完成 · v0.4.0]`
- 規格書：`docs/archive/M4_SPEC.md`
- [x] Phase 0：安裝並實測 `@spglib/moyo-wasm` v0.22.3（確認列串接 `basis` 慣例），更新 `vite.config.ts` PWA Workbox 預快取 `.wasm`
- [x] Phase 1（`src/viewer/` + `src/symmetry/` + 測試）：純 TS 3D 凸包（`convexHull3d.ts`，外向法向與共面對角線過濾）、跨 PBC 完整配位多面體與 Baur 畸變指數（`polyhedra.ts`，Auto-Detect 排除 Group 1/2 中心並優先讀取 `customCutoffs`）、`moyoAdapter.ts` 與純 TS `selectEquivalentSites`／`buildStandardizedStructure`
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：雙通道半透明多面體渲染（Two-Pass Convex Transparency）、GPU 安全鉗制之高解析 PNG `captureSnapshot`（含無底圓透明 `AxisGizmo` 離屏合成）、`PolyhedraSection`、`SymmetryPanel`（延遲載入＋300ms 防抖）、`Select Equivalent` 與 `SnapshotModal`
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（14 個測試檔、140 個案例全數通過，PWA SW 收錄 `moyo_wasm_bg.wasm`）

### M5：多格式互通（CIF / XYZ）與專案存檔（Multi-Format I/O & Project Archive）— `[已完成 · v0.5.0]`
- 規格書：`docs/archive/M5_SPEC.md`
- [x] Phase 1（`src/io/` + `tests/io/`）：純 TS 無頭格式自動偵測（`detectFormat.ts`）、CIF 1.1 詞法解析與安全純數學仿射對稱展開／P1 匯出（`cifParser.ts` / `cifWriter.ts`，含 `Cartn` 退回、Wyckoff 靜默去重、重複列合併與部分佔位防呆）、標準／Extended XYZ 讀寫與自動包圍盒（`xyzParser.ts` / `xyzWriter.ts`）、`.cellstudio.json`（`ProjectArchiveV1`）序列化與執行期校驗（`projectArchive.ts`）
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：`CrystalViewport` / `ViewportCanvasHandle` 相機狀態讀寫（`getCameraState` / `setCameraState`）、`WarningBanner` 支援 `IoWarning`、`ImportModal` 支援 XYZ 真空緩衝且維持無 `accept` 限制、`ExportModal` 四格式分頁（`POSCAR` / `CIF (P1)` / `XYZ` / `Project (.cellstudio.json)` 且匯出成功觸發 `markClean()`）、`App.tsx` 統一匯入分流與 `pendingCameraStateRef` 防 `resetView()` 覆蓋視角還原
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（18 個測試檔、161 個案例全數通過，PWA SW 預快取建置正常）

### M6：密勒指數晶面、表面切層與 3D 向量場（Lattice Planes, Slab Builder & Vector Overlay）— `[已完成 · v0.6.0]`
- 規格書：`docs/archive/M6_SPEC.md`
- [x] Phase 1（`src/viewer/` + `src/editor/` + `src/io/` + 測試）：`(hkl)` 12 稜交點與 CCW 凸多邊形（`latticePlane.ts`）、2D 高斯約化＋Bézout＋$SO(3)$ 對齊 $+z$ 切層與終止面／底層固定（`slabBuilder.ts`）、`MAGMOM` 壓縮展開／三欄表／MIC 弛豫位移差向量場（`vectorField.ts`）、以及 `ProjectArchiveV1` 向後相容保存 `latticePlanes` / `vectorOverlay` / `vectorField`
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：抽離 `PolyhedraLayer.ts`、新增 `LatticePlaneLayer.ts` 與雙 `InstancedMesh` `VectorFieldLayer.ts` 並瘦身 `CrystalViewport.ts`（含 `captureSnapshot` 自動合成）、新增 `LatticePlaneSection` / `VectorOverlaySection` / `SlabBuilderModal` 與分層 `useMemo` 效能隔離及 `AtomSite.id` 向量場生命週期管理
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（21 個測試檔、179 個案例全數通過，PWA SW 預快取建置正常）

### M7：前端設計系統與架構重構（Design System & UI Overhaul）— `[已完成 · v0.7.0]`
- 規格書：`docs/archive/M7_SPEC.md`
- [x] Phase 0（`index.html`、`src/index.css`）：載入 `IBM Plex Sans` / `IBM Plex Mono`、`CellStudio | VASP Crystal Editor` 標題、`#0B0D10` `theme-color`、Gallery Porcelain (Light) / Obsidian Instrument (Dark) 全套語意 Token、3 級內文字號（`>= 13px`）與 `prefers-reduced-motion`
- [x] Phase 1（`src/hooks/`、`src/App.tsx`、`src/renderer/`）：自 `App.tsx` 拆解 `useViewportSettings`、`useEditorSession`、`useSymmetryState`、`useKeyboardShortcuts`，完整保留三層 `useMemo` 隔離、`pendingCameraStateRef`、`editorRef` 競態防護與 `isDirty` 攔截；同步 `CrystalViewport.ts` 與 `AxisGizmo.ts` 雙主題畫布與線框底色
- [x] Phase 2（`src/components/ui/`）：建立零外部依賴設計系統原語（`Button`、`SegmentedControl`、`Switch`、`ModalShell`、`SectionHeader`、`SliderField`）
- [x] Phase 3–5B（`src/components/`）：單行 `AppHeader`、左上角 `CameraControlBar`、底部置中統一浮動工具塢與上下文 Selection Action Bar、無巢狀卡片 `InspectorPanel` / `ControlPanel` / `SymmetryPanel` / `AtomEditSection` / 圖層子面板，以及全 7 個 Modal 全面遷移至 `ModalShell`（嚴格保留 `ImportModal` 無 `accept` 限制）
- [x] Phase 6 與部署準備：全站靜態規範掃描 0 違規、跨視口截圖審查（`docs/screenshots/`）與細捲軸／空貼上防呆精修、支援 `VITE_BASE_PATH` 子路徑 PWA 建置與 `.github/workflows/deploy.yml`
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（21 個測試檔、179 個案例全數通過，PWA SW 預快取收錄 `moyo_wasm_bg.wasm`）

### 多語言介面與基準文檔重構（`feat/i18n-and-component-index`）— `[進行中]`
- [x] 元件索引：掃描 `src/App.tsx` 與 `src/components/` 建立 `docs/COMPONENTS.md`
- [x] i18n Phase 1–2：建立零依賴 `src/i18n/`（`en` / `zh-TW`）、`AppHeader` 切換鈕、外殼／側欄面板／全 7 個 Modal 接線與 `tests/i18n/i18n.test.ts`（22 個測試檔、186 個案例通過）
- [x] 基準文檔與路由升級：封存 `M1`–`M7` 規格至 `docs/archive/`，新增 `ARCHITECTURE.md`、`DECISIONS.md`、`DESIGN_SYSTEM.md`、`PLAYBOOKS.md`，升級 `AGENTS.md` 按需路由表
- [ ] 待辦：`src/hooks/` 動態通知字串雙語化（選做）與合併回 `main`／GitHub Pages 驗證後標記 `v0.8.0`

---

## 3. 目前檔案結構

```text
cell-studio/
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
│   ├── archive/    (M1_SPEC.md – M7_SPEC.md 歷史規格封存)
│   ├── screenshots/ (M7 Phase 6 Desktop & Mobile visual verification)
│   └── skills/
│       └── gemini-frontend-design.md
├── public/
│   └── icons/ (icon.svg, pwa-192x192.png, pwa-512x512.png, pwa-maskable-512x512.png)
├── src/
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   ├── core/       (M1 無頭核心引擎，唯讀穩定)
│   ├── editor/     (M3/M6 純 TS 編輯狀態、Undo/Redo、批次選取、輔助與 Slab Builder)
│   ├── hooks/      (M7 自 App.tsx 拆解之狀態、視口、對稱性與快捷鍵 Hooks)
│   ├── i18n/       (零依賴 en / zh-TW 雙語字典與 I18nProvider)
│   ├── io/         (M5/M6 純 TS 多格式 CIF/XYZ/.cellstudio.json 互通與專案存檔)
│   ├── symmetry/   (M4 @spglib/moyo-wasm 隔離適配與對稱操作)
│   ├── viewer/     (M2–M6 純 TS 視覺投影、3D 凸包、配位多面體、(hkl) 晶面與向量場)
│   ├── renderer/   (M2–M7 Three.js 協調器、Polyhedra/LatticePlane/VectorField 圖層、Snapshot 與 AxisGizmo)
│   └── components/ (M2–M7 跨平台響應式 React UI 與 ui/ 設計系統原語)
└── tests/
    ├── core/       (4 test files, 75 tests, 11 fixtures)
    ├── editor/     (4 test files, 28 tests)
    ├── i18n/       (1 test file, 7 tests)
    ├── io/         (4 test files, 23 tests, 8 fixtures)
    ├── symmetry/   (2 test files, 6 tests)
    └── viewer/     (7 test files, 47 tests)
```

---

## 4. 下一步行動（Next Actions）
1. 視需要將 `src/hooks/` 動態通知與復原標籤納入 `src/i18n/`（i18n Phase 3）。
2. 將 `feat/i18n-and-component-index` 合併回 `main`、推送 `origin` 並於 GitHub Pages 驗證後打上 `v0.8.0` 標籤。
