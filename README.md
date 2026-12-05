# CellStudio

[繁體中文](#繁體中文) | [English](#english) | [Live PWA (GitHub Pages)](https://cool-chi.github.io/cell-studio/)

---

## 繁體中文

CellStudio 是給 VASP 計算材料研究使用的跨平台晶體結構檢視與互動編輯器，採純前端 Web App 與離線 PWA 架構，可在 Windows 桌面與行動裝置瀏覽器流暢執行。

- **線上 PWA**：https://cool-chi.github.io/cell-studio/

### 目前已完成功能（v0.10.0）

- **多格式互通與專案存檔（POSCAR / CONTCAR / CIF / XYZ / `.cellstudio.json`）**
  - 完整支援 VASP 4/5 格式、三種縮放因子（正數、負數目標體積、三軸獨立縮放）、非連續重複元素、Fortran `D` 科學記號、`Selective dynamics` 行尾註解，以及 `CONTCAR` 尾端速度截斷。
  - 匯入支援自動格式偵測、CIF 1.1 對稱展開與 `Cartn` 退回、標準／Extended XYZ 讀寫、`.cellstudio.json` 完整工作區還原（含視角、晶面與向量場），且檔案選擇器不設 `accept` 限制以確保行動裝置可選取無副檔名 `POSCAR` / `CONTCAR`。
  - 匯出 `POSCAR` 固定採用 Unix `LF`（`\n`）且無 BOM，第 2 行正規化為 `1.0` 並清理 `-0.0`；元素順序與原檔不同時主動提示核對 `POTCAR`。
- **多晶體分頁工作區（Multi-Crystal Workspace Tabs）**
  - 支援同時開啟最多 12 個獨立晶體分頁（如塊材與表面切層、摻雜序列對照），完整隔離各分頁的編輯歷史、顯示設定、多面體／晶面／向量場與 3D 相機姿態，並支援一鍵複製分頁與跨分頁未存檔防呆。
  - 全程共用單一 WebGL Context，切換分頁無縫還原視角且避免行動裝置 GPU 記憶體溢出。
- **3D 檢視、量測、配位多面體與密勒指數晶面**
  - 提供 Ball & Stick、Space-Fill、Stick 顯示模式、正交／透視投影切換、實空間與倒空間軸向對齊（`±a, ±b, ±c, ±a*, ±b*, ±c*`）及 2D `AxisGizmo`。
  - 支援跨週期邊界鍵長與鍵角量測、重疊射線點選消歧、自訂元素對成鍵截斷、雙通道半透明配位多面體（含 Baur 畸變指數 $\Delta d$），以及多組 `(hkl)` 密勒指數晶面剖切與半透明渲染。
- **結構定量分析與跨分頁批次對照（Structure Analysis & Batch Benchmark）**
  - 右側檢視面板提供 `檢視 / 顯示 / 分析 / 對稱性` 四分頁架構；「分析」分頁可即時計算基準對照體積與三軸變化（$\Delta V\%$、$\Delta a/\Delta b/\Delta c\%$）、智慧偵測化學式單位數 $Z$ 與擬立方晶格常數 $a_{\mathrm{pc}} = (V/Z)^{1/3}$。
  - 內建 Shannon (1976) 離子半徑表（含 Sn / Mn 價態預設與自訂半徑覆寫），自動計算鈣鈦礦容忍因子 $t$ 與八面體因子 $\mu$，並提供元素對鍵長／陽離子間距三模式（相鄰自適應、共價半徑、固定截斷）、$BX_6$ 八面體 Baur 畸變指數 $D$、鍵角變異數 $\sigma^2$、傾角 $\phi$ 與 3D 原子一鍵高亮聯動，以及類 LaTeX 數學公式展開檢視。
  - 內建跨分頁批次對照表（`BatchAnalysisModal`，支援多達 12 個分頁凍結左欄橫向比對），並可一鍵複製 Markdown 報表或匯出 UTF-8 CSV。
- **圖形化編輯、表面切層建模（Slab Builder）與 3D 向量場**
  - 支援多原子選取（元素／分數切層／非正交 MIC 半徑）、位點置換、刪除空位、新增間隙原子、相對位移、`Selective dynamics`（`T`/`F`）、`Wrap [0, 1)`，以及一般 $3 \times 3$ 整數矩陣擴胞。
  - 支援 `(hkl)` 表面切層建模器（自動旋轉對齊 $+z$ 相容 VASP `IDIPOL = 3`、正交化 $c$ 軸、終止面候選偵測、真空層設定與底層固定）及 3D 向量場（`MAGMOM` 壓縮展開、三欄向量表、MIC 弛豫位移差）。
  - 內建 50 步不可變 Undo / Redo 與超過 `2000` 顆原子自動關閉鍵結／多面體防護。
- **空間群分析與高解析度 PNG 出圖**
  - 透過 `@spglib/moyo-wasm` 在本機離線辨識 230 種空間群、Wyckoff 等效軌道、一鍵 `Select Equivalent` 與 Conventional / Primitive 晶胞標準化；並支援最高 4K 透明／白底／畫布背景 PNG 出圖。
- **行動裝置體驗最佳化與物理交互微動效**
  - 行動端提供三段式抽屜（收合／半高／展開）搭配 3D 視口動態重框、橫屏自動切換右側欄、頂部寬裕觸控熱區與 `More` 選單、以及 3D 觸控拾取容差強化（多指防誤觸＋小原子近鄰補救）。
  - 內建零依賴純 TypeScript 阻尼彈簧核心（`src/motion/`），實現液態分段指示器、按鈕按壓微沉與滑出取消、原生 View Transitions 圓形擴散主題切換、行動端虛擬鍵盤（IME）首幀定錨彈窗、分頁 FLIP 彈簧重排與三段式抽屜跟手磁吸，全面支援 `prefers-reduced-motion` 降級。
- **精密儀器設計系統與雙語介面（`en` / `zh-TW`）**
  - 採用 Gallery Porcelain（淺色）與 Obsidian Instrument（深色）雙主題、IBM Plex Sans / Mono 排版與 `tabular-nums` 數據對齊，並支援即時 `EN / 繁中` 切換。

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
npm run check   # tsc --noEmit && vitest run && vite build (31 test files, 255 tests)
```

---

## English

CellStudio is a cross-platform crystal structure viewer and interactive editor for VASP workflows. Built as a client-side Web App and offline-capable PWA, it runs on both Windows desktop and mobile browsers without a backend server.

- **Live PWA**: https://cool-chi.github.io/cell-studio/

### Features (v0.10.0)

- **Multi-Format I/O & Project Archive (`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`)**
  - Parses VASP 4/5 files, positive/negative-volume/per-axis scaling factors, non-contiguous species blocks, Fortran `D` exponents, `Selective dynamics` comments, and trailing `CONTCAR` velocity blocks.
  - Supports automatic format detection, CIF 1.1 symmetry expansion, standard/Extended XYZ, and `.cellstudio.json` workspace snapshots (restoring camera pose, lattice planes, and vector overlays), with an unrestricted file input for extensionless mobile `POSCAR` / `CONTCAR` files.
  - Exports Unix `LF`, BOM-free `POSCAR` files with `1.0` scale normalization, `-0.0` cleanup, and `POTCAR` species-order change warnings.
- **Multi-Crystal Workspace Tabs**
  - Open up to 12 independent crystal tabs simultaneously (e.g., bulk vs. slab or doping series benchmarks) with isolated Undo/Redo histories, display settings, overlays, and camera poses, plus one-click tab duplication and unsaved-changes guards.
  - Shares a single WebGL context across all tabs for seamless switching without mobile GPU memory bloat.
- **3D Visualization, Measurement, Polyhedra & Miller Lattice Planes**
  - Ball & Stick, Space-Fill, and Stick styles; Orthographic/Perspective switching; crystallographic axis presets (`±a, ±b, ±c, ±a*, ±b*, ±c*`); cross-PBC distance/angle measurement; raycast hit disambiguation; two-pass translucent coordination polyhedra (with Baur distortion $\Delta d$); and `(hkl)` Miller-index lattice planes.
- **Quantitative Structure Analysis & Cross-Tab Batch Benchmark**
  - 4-tab Inspector (`Inspect / Display / Analysis / Symmetry`) featuring live reference-tab lattice & volume deltas ($\Delta V\%$, $\Delta a/\Delta b/\Delta c\%$), smart formula-unit $Z$ detection, and pseudocubic lattice constant $a_{\mathrm{pc}} = (V/Z)^{1/3}$.
  - Built-in Shannon (1976) ionic radii (with Sn/Mn oxidation-state presets and custom radius overrides) for Goldschmidt tolerance factor $t$ and octahedral factor $\mu$, 3-mode pairwise bond & cation distances (adaptive neighbor, covalent radii, fixed cutoff), $BX_6$ octahedral distortion $D$, bond-angle variance $\sigma^2$, tilt angle $\phi$ with 3D atom selection linkage, and LaTeX-style formula breakdowns.
  - Wide cross-tab comparison table (`BatchAnalysisModal`, up to 12 tabs with sticky-left metric column) plus one-click Markdown report copy and UTF-8 CSV export.
- **Interactive Editing, Surface Slab Builder & 3D Vector Overlays**
  - Multi-atom & batch selection (element, fractional slice, non-orthogonal MIC radius), site substitution, vacancy deletion, interstitial insertion, relative shifts, `Selective dynamics` flags, `[0, 1)` wrapping, and $3 \times 3$ integer supercells.
  - `(hkl)` Surface Slab Builder ($SO(3)$ alignment to $+z$ for VASP `IDIPOL = 3`, $c$-axis orthogonalization, termination detection, vacuum padding, and fixed bottom layers) plus 3D vector overlays (`MAGMOM`, 3-column tables, and MIC relaxation displacement diffs).
  - 50-step immutable Undo/Redo history and automatic `> 2000`-atom performance guards.
- **Space-Group Symmetry & Publication PNG Snapshots**
  - Offline client-side `@spglib/moyo-wasm` detection (230 space groups, Wyckoff orbits, `Select Equivalent`, Conventional / Primitive standardization) and up to 4K PNG export with transparent/white/canvas backgrounds.
- **Mobile-First Ergonomics & Physics-Driven Micro-Interactions**
  - Mobile 3-stage bottom sheet (`collapsed / half / full`) with live 3D viewport reframing, automatic landscape side-docking, touch-friendly header targets with an accessible overflow menu, and enhanced 3D touch picking (multi-touch guard and small-atom hit assist).
  - Zero-dependency pure TypeScript spring engine (`src/motion/`) powering liquid segmented indicators, slide-out cancel tactile presses, native View Transitions radial theme switching, mobile IME-anchored modals, FLIP tab reflow, and magnetic sheet snapping with full `prefers-reduced-motion` fallbacks.
- **Precision Instrument Design System & Bilingual UI (`en` / `zh-TW`)**
  - Dual Light (Gallery Porcelain) and Dark (Obsidian Instrument) themes, IBM Plex Sans / Mono with `tabular-nums`, and instant `EN / 繁中` switching.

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
npm run check   # tsc --noEmit && vitest run && vite build (31 test files, 255 tests)
```
