# CellStudio

[繁體中文](#繁體中文) | [English](#english)

---

## 繁體中文

CellStudio 是給 VASP 計算材料研究使用的跨平台晶體結構檢視與互動編輯器，採純前端 Web App 與 PWA 架構，可在 Windows 桌面與行動裝置瀏覽器離線執行。

### 目前已完成功能（v0.4.0）

- **POSCAR / CONTCAR 解析與安全匯出**
  - 支援 VASP 4/5 格式、三種縮放因子（正數、負數目標體積、三軸獨立縮放）、非連續重複元素、Fortran `D` 科學記號、`Selective dynamics` 行尾註解，以及自動截斷 `CONTCAR` 尾端速度與 Predictor-Corrector 區塊。
  - 匯出固定採用 Unix `LF`（`\n`）且無 BOM，第 2 行正規化為 `1.0` 並清理 `-0.0`；元素種類或排列順序與原檔不同時，畫面會主動提示核對 `POTCAR`。
- **3D 檢視、量測與配位多面體**
  - 提供 Ball & Stick、Space-Fill、Stick 三種顯示模式，以及正交（Orthographic）與透視（Perspective）無縫切換、實空間與倒空間軸向對齊（`±a, ±b, ±c, ±a*, ±b*, ±c*`）和 2D 方向指示器（`AxisGizmo`）。
  - 支援跨週期邊界的鍵長與鍵角量測、重疊射線點選消歧選單，以及各元素對自訂成鍵截斷距離。
  - 支援半透明配位多面體（雙通道渲染與外稜線顯示）、跨邊界完整配位補全、自動排除 Group 1/2 中心的規則偵測，以及多面體體積與 Baur 鍵長畸變指數（$\Delta d$）計算。
- **圖形化互動編輯**
  - 支援多原子選取（含行動端單指多選模式、依元素／分數座標切層／非正交 MIC 半徑批次選取），點選任一週期影像時會同步高亮該物理原子的所有影像。
  - 提供位點置換、刪除空位、新增間隙原子（含跨邊界幾何中點填入與過近重疊警告）、單點座標與批次相對位移、`Selective dynamics`（`T`/`F`）設定與視覺標記、`Wrap [0, 1)`，以及 $n_a \times n_b \times n_c$ 與一般 $3 \times 3$ 整數矩陣擴胞。
  - 內建 50 步不可變 Undo / Redo 歷史紀錄與未匯出變更（`Modified`）防護。
- **空間群與 Wyckoff 對稱性分析**
  - 透過 `@spglib/moyo-wasm` 在本機離線辨識 230 種空間群、列出 Wyckoff 等效軌道、一鍵選取全部對稱等效位點（`Select Equivalent`），並支援可撤銷的 Conventional / Primitive 晶胞標準化。
- **高解析度 PNG 出圖**
  - 支援最高 4K（依 GPU 上限自動鉗制）、透明／白底／畫布背景匯出，並可選合成高對比離屏座標軸與量測標籤。

### 目前不在範圍內的功能

- `CHGCAR` / `LOCPOT` / `ELFCAR` 三維體積資料與等值面渲染
- 粉末 X 光繞射（XRD）模擬
- CIF / XSF / XYZ 檔案解析器

### 快速開始

需求：Node.js 20+。

```bash
npm install
npm run dev
```

執行完整靜態檢查、單元測試與建置（Windows PowerShell 請使用 `npm.cmd run check`）：

```bash
npm run check   # tsc --noEmit && vitest run && vite build
```

### 專案架構

資料流採單向不可變設計：`src/editor/` → `src/core/` → `src/viewer/` → `src/renderer/`。

- `src/core/`：純 TypeScript 無頭引擎，負責晶格矩陣運算（列向量慣例 $\mathbf{r} = \mathbf{f}\mathbf{A}$）、非正交 MIC、`POSCAR`/`CONTCAR` 讀寫與不可變結構操作。
- `src/editor/`：純 TypeScript 編輯狀態機（Undo/Redo、選取清洗、批次篩選與跨邊界幾何輔助）。
- `src/viewer/`：純 TypeScript 視覺資料投影（3D Cell List 成鍵、CPK 配色、3D 凸包與配位多面體）。
- `src/symmetry/`：`@spglib/moyo-wasm` 隔離適配層與對稱等效選取／標準化輔助。
- `src/renderer/`：Three.js 渲染器（`CrystalViewport`）與 2D `AxisGizmo`。
- `src/components/`：桌面與行動裝置響應式 React 介面。
- `tests/`：Vitest 自動化測試（目前共 14 個測試檔、140 項測試）。

---

## English

CellStudio is a cross-platform crystal structure viewer and interactive editor for VASP workflows. Built as a client-side Web App and offline-capable PWA, it runs on both Windows desktop and mobile browsers without a backend server.

### Features (v0.4.0)

- **VASP POSCAR / CONTCAR I/O**
  - Parses VASP 4 and VASP 5 files, handling positive/negative-volume/per-axis scaling factors, non-contiguous species blocks, Fortran `D` exponents, `Selective dynamics` inline comments, and trailing `CONTCAR` velocity / predictor-corrector blocks.
  - Exports Unix `LF` (`\n`), BOM-free files with normalized scaling factor `1.0` and `-0.0` cleanup, and flags `speciesOrderChanged` with a `POTCAR` verification warning whenever species composition or order changes.
- **3D Visualization, Measurement & Coordination Polyhedra**
  - Ball & Stick, Space-Fill, and Stick styles; seamless Orthographic/Perspective switching; crystallographic axis presets (`±a, ±b, ±c, ±a*, ±b*, ±c*`); and a DPR-scaled `AxisGizmo`.
  - Cross-PBC bond distance and angle measurement, overlapping raycast disambiguation menu, and per-pair custom bond cutoffs.
  - Two-pass translucent coordination polyhedra with outer edges, periodic boundary completion, auto-detected center–ligand rules (excluding Group 1/2 centers by default), polyhedron volume, and Baur distortion index ($\Delta d$).
- **Interactive Editing**
  - Multi-atom selection (including touch-friendly multi-select mode and batch selection by element, fractional slice, or non-orthogonal MIC radius), synchronizing highlights across all periodic images of each physical atom.
  - Site substitution, vacancy deletion, interstitial insertion (with periodic centroid helper and MIC overlap warning), single-atom and batch relative shifts, `Selective dynamics` (`T`/`F`) editing and markers, coordinate wrapping to `[0, 1)`, and diagonal or general $3 \times 3$ integer supercell transformations.
  - 50-step immutable Undo/Redo history with unsaved-change (`Modified`) guards.
- **Space-Group & Wyckoff Symmetry Analysis**
  - Offline client-side symmetry detection via `@spglib/moyo-wasm` (230 space groups, Wyckoff orbits, one-click `Select Equivalent` expansion, and undoable Conventional / Primitive cell standardization).
- **High-Resolution PNG Snapshots**
  - Exports up to 4K (safely clamped to GPU limits) with transparent, white, or canvas backgrounds, plus optional high-contrast offscreen `AxisGizmo` and measurement overlays.

### Out of Scope

- `CHGCAR` / `LOCPOT` / `ELFCAR` volumetric data and isosurface rendering
- Powder XRD simulation
- CIF / XSF / XYZ parsers

### Getting Started

Requires Node.js 20+.

```bash
npm install
npm run dev
```

Run type-checking, unit tests, and production build (use `npm.cmd run check` on Windows PowerShell):

```bash
npm run check   # tsc --noEmit && vitest run && vite build
```

### Architecture

Unidirectional immutable data flow: `src/editor/` → `src/core/` → `src/viewer/` → `src/renderer/`.

- `src/core/`: Headless TypeScript engine (row-vector convention $\mathbf{r} = \mathbf{f}\mathbf{A}$, non-orthogonal MIC, POSCAR/CONTCAR parser & writer, immutable structure operations). Zero React/Three.js/DOM/WASM dependencies.
- `src/editor/`: Headless Undo/Redo state machine, selection filters, and periodic geometry helpers.
- `src/viewer/`: Headless scene projection (3D cell-list bonding, CPK palette, 3D convex hull, coordination polyhedra).
- `src/symmetry/`: Isolated `@spglib/moyo-wasm` adapter and pure symmetry editing helpers.
- `src/renderer/`: Three.js `CrystalViewport` and 2D `AxisGizmo`.
- `src/components/`: Responsive React UI for desktop and mobile.
- `tests/`: Vitest test suite (14 test files, 140 tests).
