# CellStudio

[繁體中文](#繁體中文) | [English](#english) | [Live PWA (GitHub Pages)](https://cool-chi.github.io/cell-studio/)

---

## 繁體中文

CellStudio 是專為 VASP 計算材料研究設計的跨平台晶體結構檢視、編輯與電子結構分析工作站，採純前端 Web App 與離線 PWA 架構，無須後端伺服器即可於桌面、平板、混合觸控筆與行動裝置流暢運行。

- **線上 PWA**：https://cool-chi.github.io/cell-studio/

### 核心功能（v1.0.1）

- **多格式互通與專案存檔（`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`）**
  - 完整解析 VASP 4/5、三種縮放因子（正數、負數目標體積、三軸獨立縮放）、非連續重複元素、Fortran `D` 記號、`Selective dynamics` 與 `CONTCAR` 尾端速度截斷。
  - 支援自動格式偵測、CIF 1.1 對稱展開與 `Cartn` 退回、標準／Extended XYZ 讀寫，以及 `.cellstudio.json` 完整工作區快照還原（含相機視角、配色、鍵結規則、晶面與向量場）；全站檔案選擇器不設 `accept` 限制，確保行動端可直接選取無副檔名 `POSCAR` / `CONTCAR`。
  - 匯出 `POSCAR` 強制 Unix `LF`（`\n`）、無 BOM、第 2 行正規化 `1.0` 與清理 `-0.0`；元素順序異動時主動提示核對 `POTCAR`。
- **專案檔案樹、原生句柄持久化與類 VS Code 動態同步**
  - 支援本機計算資料夾（原生 File System Access 句柄）與零依賴惰性 `.zip` 匯入（自動忽略 `WAVECAR` / `CHGCAR` 等巨檔並採 `handle-lazy` 毫秒級索引與 Read-Through 單檔快取）。
  - 內建階段語意由下而上電子群組分類（精準識別非對稱多層目錄如 `Vanilla/CsPbBr3_222`、`Mn/ISPIN2`、`K/{band, dos, scf}`，自動區分 Primary 與 Auxiliary 輔助計算如 `conv`/`relax`/`scf`/`bulk/*` 並支援持久化手動配對覆寫）。
  - 支援雙引擎動態資料夾同步（Desktop Chromium 133+ `FileSystemObserver` 即時監聽；Chrome Android 132+ 前景 `'active-only'` 輕量探測＋手動同步），搭配非中斷頂部異動提示條；原生句柄與非句柄環境皆支援 Write-Through＋Cache-First IndexedDB v2 緊湊 `Float32Array` 電子二進位 LRU 快取，重開免阻塞全量重掃即可秒開既有曲線。
- **VASP 能帶結構（Band Structure）與態密度（DOS）出版級繪圖**
  - 單一雙向智慧 `[3D | 能帶與 DOS]` 切換（常駐單一 WebGL Context、0px 位移鎖定），支援同材料 3D ⇄ 電子結構自動快取連動與頂列原地真實串流進度條。
  - 原生零依賴 SVG 繪圖引擎，支援 `EIGENVAL`、`PROCAR` 串流解析投影能帶（Colorline 漸層著色與 Fatband 粗細映射）、`DOSCAR` Total & PDOS（含高斯展寬、DOS 軸預設 `120` 固定範圍 `10..200` 與軌域差異線型）、Band + DOS 共 Y 軸並排聯圖、倒晶格 $k$ 路徑距離與斷點 `X|K` 校正、跨目錄自洽費米能階（$E_F$）優先解析與 `ISPIN=2` 自旋極化（鏡像 DOS 與雙自旋能帶）。
  - 內建自動帶隙（$E_g$）與直接／間接判定、多組簡併 VBM/CBM 循環標註、能隙區斷口（Energy Axis Break `//`）、`[-8, +8]` eV 精細能量視窗與 `Full range / Auto` 一鍵切換、跨群組鎖定能量視窗與繪圖偏好持久化、滑鼠／觸控筆即時懸停與觸控防遮擋 `2.5x` 向量放大鏡（含前 3 大軌域佔比讀數），以及預設期刊白底（Publication Light）無損 `.svg` 與 300 / 600 DPI `.png` 出版匯出。
- **VESTA 級化學鍵引擎、視覺著色風格與元素配色系統**
  - 內建三層混合化學鍵偵測（動態格層掃描、Cordero 共價／Shannon 離子護欄、Hoppe ECoN 自適應首殼層截斷）、VESTA Boundary Mode 2 邊界配體補齊、單批次 3D 實體實線／偶數分段虛線鍵與鍵結規則表 UI。
  - 提供 `Standard` / `Glossy` / `Matte` / `Toon` 四種跨原子／鍵結／多面體統一著色風格、外輪廓描邊、景深霧效（透明 PNG 自動隔離）、`CPK` / `VESTA` / `Muted` 三套色盤與三層覆寫優先級（全域基礎色盤支援跨分頁選擇性同步，並同步連動 3D 結構與能帶／PDOS 曲線色）、多面體優先模式（切入自動啟用、未手動干預時切離自動收回）與螢幕空間等像素選取／量測純輪廓。
- **定量晶體結構分析與突破 12 分頁上限之批次基準總表**
  - 檢視側欄 `分析` 分頁採帶等寬摘要之折疊區段，計算基準對照 $\Delta V\%$ 與三軸變化、智慧 $Z$ 值與偽立方常數 $a_{\mathrm{pc}} = (V/Z)^{1/3}$、Shannon (1976) 離子半徑容忍因子 $t$ 與八面體因子 $\mu$（含 Sn/Mn 價態預設）、三模式鍵長／陽離子間距、$BX_6$ 畸變指數 $D$、鍵角變異數 $\sigma^2$、傾角 $\phi$ 與 3D 高亮聯動。
  - `BatchAnalysisModal` 支援「已開啟分頁」與「專案勾選節點」雙來源批次對照（自動對齊專案基準），一鍵複製 Markdown 報表或匯出 UTF-8 CSV。
- **互動編輯、表面切層、對稱性與高解析 PNG 出圖**
  - 多晶體分頁上限 12（單擊專案節點直接開啟固定分頁，首次點擊自動替換未改動範例分頁）；支援批次選取、置換、刪增原子、位移、`Selective dynamics`、$3\times 3$ 擴胞、`(hkl)` 表面切層（自動對齊 $+z$ 相容 `IDIPOL = 3`）、`(hkl)` 密勒晶面與 3D 向量場（`MAGMOM` / 三欄表 / MIC 弛豫位移差）。
  - 透過按需動態載入之 `@spglib/moyo-wasm` 離線偵測 230 種空間群、Wyckoff 等效軌道與慣用／原胞標準化；支援最高 4K 透明／白底／畫布背景 PNG 出圖與 WebGL Context Loss 自動恢復。
- **跨裝置自適應、物理動效、PWA 更新與雙語介面（`en` / `zh-TW`）**
  - 內建雙軸裝置與輸入能力引擎（`DeviceProfile`），依桌面、平板、觸控筆與行動裝置自動切換四態右側面板（`docked` / `overlay-drawer` / `compact-landscape` / `bottom-sheet`）與雙態左側專案樹，粗指標裝置自動放大熱區至 `>= 36px`。
  - 具備固定側欄平滑滑動、行動端三段跟手磁吸底部抽屜、左右雙向覆蓋抽屜滑動關閉、無捲軸橫滑工具列與圓形擴散主題切換，全數動效零 React 重渲染並支援 `prefers-reduced-motion` 降級。
  - 提供一鍵純淨展示模式（Zen，`F`）、快捷鍵與手勢速查彈窗（`?`，含版本號與手動檢查更新）、PWA `prompt` 模式更新橫幅與未存檔分頁棄改確認保護、分層 React `ErrorBoundary` 與完整中英雙語介面。

### 瀏覽器與跨裝置支援說明

- **Windows / 桌面 Chromium 133+（Chrome / Edge）**：完整支援本機資料夾／`.zip` 句柄持久化、`FileSystemObserver` 即時動態同步與桌面固定側欄工作區。
- **平板與觸控筆／混合裝置（iPad / Android 平板 / Surface）**：自動啟用桌面級比例圖表管線、觸控筆即時懸停準星與長按微距放大鏡，並依輸入型態放大觸控熱區。
- **Chrome Android 132+**：支援原生本機資料夾／`.zip` 句柄掛載、`handle-lazy` 快速載入與電子結構二進位秒開快取，動態同步自動降級為前景 `'active-only'` 輕量探測＋手動同步按鈕。
- **Safari / Firefox 等其他現代瀏覽器**：自動無縫降級為傳統資料夾／`.zip` 匯入，搭配 IndexedDB v2 輕量結構快取與電子結構解析二進位 LRU 快取。

### 不在範圍內的功能

- `CHGCAR` / `LOCPOT` / `ELFCAR` 三維體積資料與等值面渲染
- 粉末 X 光繞射（XRD）模擬

### 快速開始

需求：Node.js 20+（CI 使用 Node.js 22）。

```bash
npm install
npm run dev
```

執行完整型別檢查、單元測試與正式建置（Windows PowerShell 請使用 `npm.cmd run check`）：

```bash
npm run check   # tsc --noEmit && vitest run && vite build
```

---

## English

CellStudio is a cross-platform crystal structure viewer, interactive editor, and electronic-structure plotting workstation for VASP computational materials workflows. Built as a client-side Web App and offline-capable PWA, it runs smoothly across desktop, tablet, stylus/hybrid, and mobile browsers without a backend server.

- **Live PWA**: https://cool-chi.github.io/cell-studio/

### Core Features (v1.0.1)

- **Multi-Format I/O & Project Archives (`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`)**
  - Full VASP 4/5 support (positive/negative-volume/per-axis scale factors, non-contiguous species, Fortran `D` exponents, `Selective dynamics`, and `CONTCAR` velocity truncation), CIF 1.1 symmetry expansion, standard/Extended XYZ, and `.cellstudio.json` workspace snapshots.
  - Unrestricted file pickers (zero `accept` attributes) for extensionless mobile `POSCAR` / `CONTCAR` files; Unix `LF`, BOM-free `POSCAR` export with `POTCAR` species-order change warnings.
- **Project File Tree, Native Handle Persistence & VS Code-Style Live Sync**
  - Supports native File System Access directory/ZIP handles and zero-dependency lazy `.zip` indexing (`handle-lazy` read-through caching, automatic large-file blacklist for `WAVECAR` / `CHGCAR`).
  - Bottom-up stage-semantic electronic grouping (handles asymmetric nested trees such as `Vanilla/CsPbBr3_222`, `Mn/ISPIN2`, and `K/{band, dos, scf}`, separates Primary vs. Auxiliary `conv`/`relax`/`scf`/`bulk/*` folders, and supports persistent manual pairing overrides).
  - Dual-engine live folder sync (`FileSystemObserver` on Desktop Chromium 133+, foreground `active-only` probing + manual sync on Chrome Android 132+) with non-disruptive stale-file banners; both handle and non-handle sessions use Write-Through + Cache-First IndexedDB v2 compact `Float32Array` binary LRU caching for instant reopen without blocking full rescans.
- **Publication-Grade VASP Band Structure & DOS Plotting**
  - Single bidirectional smart `[3D | Band & DOS]` toggle (persistent single WebGL context, 0px horizontal shift) with same-material cache-first cross-view sync and in-place streaming progress in the plot header.
  - Zero-dependency headless SVG engine supporting `EIGENVAL`, streaming `PROCAR` projections (Colorline & Fatband), `DOSCAR` Total & PDOS (Gaussian smearing, default DOS axis `120` over `10..200`, and orbital-distinct line styles), linked Band + DOS layouts, reciprocal $k$-path scaling with `X|K` discontinuities, cross-directory SCF Fermi-level resolution, and `ISPIN=2` spin polarization.
  - Automatic band gap ($E_g$) and direct/indirect detection, degenerate VBM/CBM marker cycling, energy axis break (`//`), `[-8, +8]` eV fine energy window with `Full range / Auto` toggle, cross-group energy-window locking & persisted plot preferences, mouse/pen hover crosshair + `2.5x` vector magnifier loupe with Top-3 orbital readouts, and Publication Light `.svg` + 300 / 600 DPI `.png` export.
- **VESTA-Grade Bonding Engine, Unified Shading & Element Color System**
  - 3-layer hybrid bond detection (dynamic periodic shell search, Cordero covalent / Shannon ionic guards, Hoppe ECoN adaptive first-shell cutoff), VESTA Boundary Mode 2 ligand completion, single-batch 3D solid & segmented dashed bonds, and Bond Rules UI.
  - Unified `Standard` / `Glossy` / `Matte` / `Toon` shading across atoms, bonds, and polyhedra, silhouette outlines, depth cueing, `CPK` / `VESTA` / `Muted` 3-tier color palettes (with selective cross-tab global palette sync and Band/PDOS color linkage), auto-enabling/auto-retracting polyhedral display style, and screen-space selection/measurement outlines.
- **Quantitative Structure Analysis & Cross-Project Batch Benchmark**
  - Collapsible `Analysis` sections with live monospace summaries for reference volume/axis deltas, smart $Z$ and pseudocubic $a_{\mathrm{pc}} = (V/Z)^{1/3}$, Shannon (1976) $t/\mu$ factors, 3-mode bond/cation distances, $BX_6$ distortion $D$, bond-angle variance $\sigma^2$, tilt angle $\phi$, and 3D highlight linkage.
  - Dual-source `BatchAnalysisModal` (open tabs or checked project nodes beyond the 12-tab limit) with Markdown copy and UTF-8 CSV export.
- **Interactive Editing, Slab Builder, Symmetry & High-Res PNG Export**
  - Up to 12 independent pinned tabs (single-clicking a project node opens a pinned tab directly, replacing an untouched default sample tab on first click), batch selection, substitution, vacancy/interstitial edits, $3\times 3$ supercells, `(hkl)` Surface Slab Builder ($+z$ aligned for `IDIPOL = 3`), `(hkl)` lattice planes, 3D vector overlays (`MAGMOM` / tables / MIC diffs), on-demand offline `@spglib/moyo-wasm` symmetry analysis, up to 4K PNG snapshots, and WebGL context-loss recovery.
- **Multi-Device Ergonomics, Physics Motion, PWA Updates & Bilingual UI (`en` / `zh-TW`)**
  - Dual-axis `DeviceProfile` engine adapting right-panel modes (`docked` / `overlay-drawer` / `compact-landscape` / `bottom-sheet`), left project drawer modes, and `>= 36px` touch targets across desktop, tablet, stylus, and mobile screens.
  - Smooth docked rail transitions, 3-stage magnetic mobile bottom sheet, bidirectional swipe-to-dismiss overlay drawers, radial theme transitions, and zero-re-render spring motion with `prefers-reduced-motion` support.
  - Zen presentation mode (`F`), shortcuts & gestures modal (`?` with version info & manual update check), PWA `prompt`-mode update banner with dirty-tab discard confirmation, layered React `ErrorBoundary`, and full `en` / `zh-TW` localization.

### Browser & Device Compatibility

- **Desktop Chromium 133+ (Chrome / Edge)**: Full native directory/ZIP handle persistence, real-time `FileSystemObserver` live sync, and docked desktop rails.
- **Tablets & Stylus/Hybrid Devices (iPad / Android Tablets / Surface)**: Desktop-grade live plot resizing, pen hover crosshair & long-press micro-loupe, and automatic touch-target scaling.
- **Chrome Android 132+**: Native directory/ZIP handle mounting with `handle-lazy` fast indexing, binary electronic cache instant reopen, foreground `active-only` sync check, and manual sync button.
- **Safari / Firefox & Other Modern Browsers**: Automatic fallback to standard folder/ZIP import with IndexedDB v2 structure + parsed electronic binary LRU caching.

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
npm run check   # tsc --noEmit && vitest run && vite build
```
