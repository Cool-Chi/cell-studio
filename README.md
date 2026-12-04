# CellStudio

[繁體中文](#繁體中文) | [English](#english) | [Live PWA (GitHub Pages)](https://cool-chi.github.io/cell-studio/)

---

## 繁體中文

CellStudio 是給 VASP 計算材料研究使用的跨平台晶體結構檢視與互動編輯器，採純前端 Web App 與離線 PWA 架構，可在 Windows 桌面與行動裝置瀏覽器流暢執行。

- **線上 PWA**：https://cool-chi.github.io/cell-studio/

### 目前已完成功能（v0.8.0）

- **多格式互通與專案存檔（POSCAR / CONTCAR / CIF / XYZ / `.cellstudio.json`）**
  - 完整支援 VASP 4/5 格式、三種縮放因子（正數、負數目標體積、三軸獨立縮放）、非連續重複元素、Fortran `D` 科學記號、`Selective dynamics` 行尾註解，以及 `CONTCAR` 尾端速度截斷。
  - 匯入支援自動格式偵測、CIF 1.1 對稱展開與 `Cartn` 退回、標準／Extended XYZ 讀寫、`.cellstudio.json` 完整工作區還原（含視角、晶面與向量場），且檔案選擇器不設 `accept` 限制以確保行動裝置可選取無副檔名 `POSCAR` / `CONTCAR`。
  - 匯出 `POSCAR` 固定採用 Unix `LF`（`\n`）且無 BOM，第 2 行正規化為 `1.0` 並清理 `-0.0`；元素順序與原檔不同時主動提示核對 `POTCAR`。
- **3D 檢視、量測、配位多面體與密勒指數晶面**
  - 提供 Ball & Stick、Space-Fill、Stick 顯示模式、正交／透視投影切換、實空間與倒空間軸向對齊（`±a, ±b, ±c, ±a*, ±b*, ±c*`）及 2D `AxisGizmo`。
  - 支援跨週期邊界鍵長與鍵角量測、重疊射線點選消歧、自訂元素對成鍵截斷、雙通道半透明配位多面體（含 Baur 畸變指數 $\Delta d$），以及多組 `(hkl)` 密勒指數晶面剖切與半透明渲染。
- **圖形化編輯、表面切層建模（Slab Builder）與 3D 向量場**
  - 支援多原子選取（元素／分數切層／非正交 MIC 半徑）、位點置換、刪除空位、新增間隙原子、相對位移、`Selective dynamics`（`T`/`F`）、`Wrap [0, 1)`，以及一般 $3 \times 3$ 整數矩陣擴胞。
  - 支援 `(hkl)` 表面切層建模器（自動旋轉對齊 $+z$ 相容 VASP `IDIPOL = 3`、正交化 $c$ 軸、終止面候選偵測、真空層設定與底層固定）及 3D 向量場（`MAGMOM` 壓縮展開、三欄向量表、MIC 弛豫位移差）。
  - 內建 50 步不可變 Undo / Redo 與超過 `2000` 顆原子自動關閉鍵結／多面體防護。
- **空間群分析與高解析度 PNG 出圖**
  - 透過 `@spglib/moyo-wasm` 在本機離線辨識 230 種空間群、Wyckoff 等效軌道、一鍵 `Select Equivalent` 與 Conventional / Primitive 晶胞標準化；並支援最高 4K 透明／白底／畫布背景 PNG 出圖。
- **M7 精密儀器設計系統與雙語介面（`en` / `zh-TW`）**
  - 採用 Gallery Porcelain（淺色）與 Obsidian Instrument（深色）雙主題、IBM Plex Sans / Mono 排版與 `tabular-nums` 數據對齊，並於頂部導覽列支援即時 `EN / 繁中` 切換。

### 不在範圍內的功能

- `CHGCAR` / `LOCPOT` / `ELFCAR` 三維體積資料與等值面渲染
- 粉末 X 光繞射（XRD）模擬

### 快速開始

需求：Node.js 20+（CI 使用 Node.js 22）。

```bash
npm install
npm run dev
```

執行完整靜態檢查、單元測試與建置（Windows PowerShell 請使用 `npm.cmd run check`）：

```bash
npm run check   # tsc --noEmit && vitest run && vite build (22 test files, 186 tests)
```

---

## English

CellStudio is a cross-platform crystal structure viewer and interactive editor for VASP workflows. Built as a client-side Web App and offline-capable PWA, it runs on both Windows desktop and mobile browsers without a backend server.

- **Live PWA**: https://cool-chi.github.io/cell-studio/

### Features (v0.8.0)

- **Multi-Format I/O & Project Archive (`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`)**
  - Parses VASP 4/5 files, positive/negative-volume/per-axis scaling factors, non-contiguous species blocks, Fortran `D` exponents, `Selective dynamics` comments, and trailing `CONTCAR` velocity blocks.
  - Supports automatic format detection, CIF 1.1 symmetry expansion, standard/Extended XYZ, and `.cellstudio.json` workspace snapshots (restoring camera pose, lattice planes, and vector overlays), with an unrestricted file input for extensionless mobile `POSCAR` / `CONTCAR` files.
  - Exports Unix `LF`, BOM-free `POSCAR` files with `1.0` scale normalization, `-0.0` cleanup, and `POTCAR` species-order change warnings.
- **3D Visualization, Measurement, Polyhedra & Miller Lattice Planes**
  - Ball & Stick, Space-Fill, and Stick styles; Orthographic/Perspective switching; crystallographic axis presets (`±a, ±b, ±c, ±a*, ±b*, ±c*`); cross-PBC distance/angle measurement; raycast hit disambiguation; two-pass translucent coordination polyhedra (with Baur distortion $\Delta d$); and `(hkl)` Miller-index lattice planes.
- **Interactive Editing, Surface Slab Builder & 3D Vector Overlays**
  - Multi-atom & batch selection (element, fractional slice, non-orthogonal MIC radius), site substitution, vacancy deletion, interstitial insertion, relative shifts, `Selective dynamics` flags, `[0, 1)` wrapping, and $3 \times 3$ integer supercells.
  - `(hkl)` Surface Slab Builder ($SO(3)$ alignment to $+z$ for VASP `IDIPOL = 3`, $c$-axis orthogonalization, termination detection, vacuum padding, and fixed bottom layers) plus 3D vector overlays (`MAGMOM`, 3-column tables, and MIC relaxation displacement diffs).
  - 50-step immutable Undo/Redo history and automatic `> 2000`-atom performance guards.
- **Space-Group Symmetry & Publication PNG Snapshots**
  - Offline client-side `@spglib/moyo-wasm` detection (230 space groups, Wyckoff orbits, `Select Equivalent`, Conventional / Primitive standardization) and up to 4K PNG export with transparent/white/canvas backgrounds.
- **M7 Precision Instrument Design System & Bilingual UI (`en` / `zh-TW`)**
  - Dual Light (Gallery Porcelain) and Dark (Obsidian Instrument) themes, IBM Plex Sans / Mono with `tabular-nums`, and instant `EN / 繁中` switching in the header.

### Out of Scope

- `CHGCAR` / `LOCPOT` / `ELFCAR` volumetric isosurface rendering
- Powder XRD simulation

### Getting Started

Requires Node.js 20+.

```bash
npm install
npm run dev
```

Run type-checking, unit tests, and production build (use `npm.cmd run check` on Windows PowerShell):

```bash
npm run check   # tsc --noEmit && vitest run && vite build (22 test files, 186 tests)
```
