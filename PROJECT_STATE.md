# PROJECT_STATE.md — CellStudio

- **專案名稱**：CellStudio（Repo：`cell-studio`）
- **目前版本**：`v0.5.0`（M1–M5 核心功能全數完成並通過自動化驗收）
- **當前階段**：M5 已結案 — 準備進入 M6 規劃與發想
- **最後更新**：2026-12-03

---

## 1. 已定案之技術與架構決策
- **跨平台架構**：純前端 Web App + PWA（TypeScript + Vite + React 19 + Three.js + Tailwind CSS v4 + `vite-plugin-pwa`），預留未來以 Tauri 封裝 Windows 桌面版之彈性。
- **分層隔離**：`src/core/`、`src/viewer/`、`src/editor/` 零 React/Three.js/DOM/Node/WASM 依賴；所有 `@spglib/moyo-wasm` 呼叫隔離於 `src/symmetry/`。
- **數學慣例**：全面採用 VASP 列向量慣例（$\mathbf{r} = \mathbf{f}\mathbf{A}$），非正交晶胞一律以自適應 MIC（$\ge 27$ 影像）搜尋。
- **對稱性引擎**：整合 `@spglib/moyo-wasm` v0.22.3（`moyo_wasm_bg.wasm` 由 PWA Workbox 預快取以支援完全離線運作）。

---

## 2. 里程碑路線圖（Roadmap）

### M1：無頭核心引擎（Core Engine + Unit Tests）— `[已完成 · v0.1.0]`
- 規格書：`docs/M1_SPEC.md`
- [x] 初始化專案設定（`package.json`, `tsconfig.json`, `vitest` 配置與 `npm run check`）
- [x] `src/core/types.ts`、`src/core/errors.ts`、`src/core/elements.ts`（Z=1–118 與 POTCAR 後綴正規化）
- [x] `src/core/math.ts`（3×3 矩陣、Direct/Cartesian 轉換、非正交自適應 MIC 與鄰居搜尋）
- [x] `src/core/poscarParser.ts` 與 `src/core/poscarWriter.ts`（涵蓋 VASP 4/5、負體積縮放、CONTCAR 速度截斷、LF 無 BOM 匯出與 POTCAR 異動偵測）
- [x] `src/core/operations.ts`（置換、刪除、新增、Wrap、固定旗標、一般 $3\times 3$ 矩陣擴胞）
- [x] `tests/core/` 全數通過（4 個測試檔、75 個案例、11 組 fixtures）

### M2：跨平台 3D 檢視器（3D Viewer + PWA）— `[已完成 · v0.2.0]`
- 規格書：`docs/M2_SPEC.md`
- [x] Phase 0：React 19 + Three.js + Tailwind CSS v4 + `lucide-react` + `vite-plugin-pwa` 與純 Node `zlib` PWA 圖示
- [x] Phase 1（`src/viewer/` + `tests/viewer/`）：3D Cell List 成鍵、CPK 配色、實例量測、雙投影與軸向相機數學、3 組內建示範結構
- [x] Phase 2（`src/renderer/` + `src/components/`）：`CrystalViewport`（`InstancedMesh` 重建與 `computeBoundingSphere()`、無縫 Ortho/Persp、Tap-vs-Drag 拾取）、DPR＋Painter's Algorithm `AxisGizmo`、響應式介面與 `HitDisambiguationMenu` 視窗鉗制

### M3：圖形化互動編輯器（Interactive Editor）— `[已完成 · v0.3.0]`
- 規格書：`docs/M3_SPEC.md`
- [x] Phase 1（`src/editor/` + `src/viewer/` + `tests/editor/`）：純 TS 不可變 Undo/Redo 狀態機（上限 50 步、`cleanState` 衍生 `isDirty`）、元素／分數切層／MIC 半徑批次選取、跨邊界幾何中心與重疊檢查、`showBonds`／`showSelectiveDynamics`／`isSelected`／`isFixed` 投影擴充
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：`InstancedMesh` 批次選取外環、單一合併 `LineSegments` SD 鎖定標記、響應式 `EditorToolbar`、`AtomEditSection`、`BatchSelectModal`、`AddAtomModal`、`SupercellModal`、`ExportModal`（POTCAR 異動警告與無副檔名 `LF` 下載）、鍵盤快捷鍵與 `isDirty` 防護

### M4：進階視覺化、對稱性分析與高解析出圖（Polyhedra, Symmetry & Snapshot）— `[已完成 · v0.4.0]`
- 規格書：`docs/M4_SPEC.md`
- [x] Phase 0：安裝並實測 `@spglib/moyo-wasm` v0.22.3（確認列串接 `basis` 慣例），更新 `vite.config.ts` PWA Workbox 預快取 `.wasm`
- [x] Phase 1（`src/viewer/` + `src/symmetry/` + 測試）：純 TS 3D 凸包（`convexHull3d.ts`，外向法向與共面對角線過濾）、跨 PBC 完整配位多面體與 Baur 畸變指數（`polyhedra.ts`，Auto-Detect 排除 Group 1/2 中心並優先讀取 `customCutoffs`）、`moyoAdapter.ts` 與純 TS `selectEquivalentSites`／`buildStandardizedStructure`
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：雙通道半透明多面體渲染（Two-Pass Convex Transparency）、GPU 安全鉗制之高解析 PNG `captureSnapshot`（含無底圓透明 `AxisGizmo` 離屏合成）、`PolyhedraSection`、`SymmetryPanel`（延遲載入＋300ms 防抖）、`Select Equivalent` 與 `SnapshotModal`
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（14 個測試檔、140 個案例全數通過，PWA SW 收錄 `moyo_wasm_bg.wasm`）

### M5：多格式互通（CIF / XYZ）與專案存檔（Multi-Format I/O & Project Archive）— `[已完成 · v0.5.0]`
- 規格書：`docs/M5_SPEC.md`
- [x] Phase 1（`src/io/` + `tests/io/`）：純 TS 無頭格式自動偵測（`detectFormat.ts`）、CIF 1.1 詞法解析與安全純數學仿射對稱展開／P1 匯出（`cifParser.ts` / `cifWriter.ts`，含 `Cartn` 退回、Wyckoff 靜默去重、重複列合併與部分佔位防呆）、標準／Extended XYZ 讀寫與自動包圍盒（`xyzParser.ts` / `xyzWriter.ts`）、`.cellstudio.json`（`ProjectArchiveV1`）序列化與執行期校驗（`projectArchive.ts`）
- [x] Phase 2（`src/renderer/` + `src/components/` + `src/App.tsx`）：`CrystalViewport` / `ViewportCanvasHandle` 相機狀態讀寫（`getCameraState` / `setCameraState`）、`WarningBanner` 支援 `IoWarning`、`ImportModal` 支援 XYZ 真空緩衝且維持無 `accept` 限制、`ExportModal` 四格式分頁（`POSCAR` / `CIF (P1)` / `XYZ` / `Project (.cellstudio.json)` 且匯出成功觸發 `markClean()`）、`App.tsx` 統一匯入分流與 `pendingCameraStateRef` 防 `resetView()` 覆蓋視角還原
- [x] `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（18 個測試檔、161 個案例全數通過，PWA SW 預快取建置正常）

---

## 3. 目前檔案結構

```text
cell-studio/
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
│   ├── M1_SPEC.md
│   ├── M2_SPEC.md
│   ├── M3_SPEC.md
│   ├── M4_SPEC.md
│   └── M5_SPEC.md
├── public/
│   └── icons/ (icon.svg, pwa-192x192.png, pwa-512x512.png, pwa-maskable-512x512.png)
├── src/
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   ├── core/       (M1 無頭核心引擎，唯讀穩定)
│   ├── editor/     (M3 純 TS 編輯狀態、Undo/Redo、批次選取與輔助)
│   ├── io/         (M5 純 TS 多格式 CIF/XYZ/.cellstudio.json 互通與專案存檔)
│   ├── symmetry/   (M4 @spglib/moyo-wasm 隔離適配與對稱操作)
│   ├── viewer/     (M2–M4 純 TS 視覺投影、3D 凸包與配位多面體)
│   ├── renderer/   (M2–M5 Three.js 渲染、雙通道多面體、Snapshot、相機狀態與 AxisGizmo)
│   └── components/ (M2–M5 跨平台響應式 React UI)
└── tests/
    ├── core/       (4 test files, 75 tests, 11 fixtures)
    ├── editor/     (3 test files, 22 tests)
    ├── io/         (4 test files, 21 tests, 8 fixtures)
    ├── symmetry/   (2 test files, 6 tests)
    └── viewer/     (5 test files, 37 tests)
```

---

## 4. 下一步行動（Next Actions）
1. 進行實機與行動裝置瀏覽器總驗收（`.cif` / `.xyz` / `Extended XYZ` / `.cellstudio.json` 拖放匯入、多格式匯出與 3D 相機視角還原）。
2. 構思並撰寫 `docs/M6_SPEC.md`（`(hkl)` 密勒指數晶面、Slab Builder、3D 原子向量場）。
