# CellStudio — M10 電子結構解析、能帶與態密度（Band Structure & DOS）期刊繪圖規格書

## 1. 里程碑目標與嚴格邊界
- **M10 目標**：於既有的 `src/analysis/electronic/` 預留槽位建立零依賴、無頭的 VASP 電子結構解析與繪圖幾何引擎，支援基礎能帶（`EIGENVAL`）、投影能帶（`PROCAR`：Colorline 漸層著色與 Fatband 粗細映射）、總態密度與投影態密度（Total & Projected DOS，`DOSCAR`）及 **Band + DOS 共 Y 軸並排聯圖**；支援「專案檔案樹跨目錄自動配對」與「獨立散檔匯入」雙軌載入；於主畫布提供 `3D 結構` ⇄ `能帶與 DOS` 視圖切換，整合自動帶隙判定、`ISPIN=2` 自旋極化、互動式十字準線讀數，以及無損 SVG 與 300 / 600 DPI 高解析 PNG 期刊出版匯出。
- **已拍板核心決策**：
  1. **完整繪圖範圍**：涵蓋 `EIGENVAL` 基礎能帶、`PROCAR` 投影能帶（Colorline / Fatband）、`DOSCAR` Total & PDOS，以及 Band + DOS 共 Y 軸並排聯圖。
  2. **雙軌資料載入**：支援從 M9.7 專案檔案樹選取材料群組或計算節點自動跨目錄配對（`band/` + `dos/` + `scf/`），亦支援無專案時直接拖放或選取散檔快速出圖。
  3. **主畫布視圖切換**：於頂部列切換 `3D 結構` / `能帶與 DOS` 主畫布，桌面右側與行動端底部抽屜複用既有面板容器承載繪圖控制項。
  4. **分析與匯出項目**：納入自動帶隙 $E_g$（直接／間接判定與 VBM / CBM 標註）、原生 `ISPIN=2` 自旋極化、SVG + 300/600 DPI PNG（含期刊白底出版模式）與互動式十字準線（含前 3 大軌域貢獻百分比）；**本階段不納入 CSV 匯出**。
  5. **預設視覺風格**：採標準物理期刊論文風格（朝內刻度、乾淨外框、$\Gamma$ 與 `X|K` 斷點格式化、虛線 $E_F = 0$ 基準線），投影配色自動繼承 M9.5 元素色盤。
- **嚴格唯讀邊界**：
  - `src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/`、`src/analysis/structure/` **全數禁止修改**。
  - **零新增 npm 套件**：維持既有 `package.json`（繪圖採原生向量 SVG 與離屏 Canvas 光柵化，壓縮檔串流解壓採瀏覽器原生 `DecompressionStream('deflate-raw')`）。
  - `src/project/` 僅允許最小限度向後相容擴充（串流讀取單一壓縮檔條目、檔尾讀取、兄弟計算目錄配對與輕量電子檔快取），不得破壞 M9.7 既有檔案樹與結構載入行為。
- **設計系統與 i18n 紅線（依 `docs/DESIGN_SYSTEM.md`）**：
  - 零 `transition-all` / `transition: all`；零 `< 13px` 文字（含 SVG `viewBox` 內文字亦須採 `>= 13` 單位以確保靜態規範掃描 0 命中）；零硬編碼 `slate/sky/emerald`；零嵌套圓角卡片與裝飾膠囊；**全站所有 `<input type="file">` 嚴格維持零 `accept=` 屬性**。
  - UI 文案與程式碼中嚴禁出現 em-dash（`—`）或前後帶空白的 en-dash（` – `）（範圍與斷點請使用連字號 `-` 或直線 `|`，如 `Pb-p`、`X|K`）。
  - 同步維護 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 並通過 `tests/i18n/i18n.test.ts`。

---

## 2. Phase 1：無頭 VASP 電子結構解析引擎與帶隙計算（`src/analysis/electronic/` + `tests/analysis/electronic/`）

**修改範圍**：新增 `src/analysis/electronic/`（不含 SVG 版面）與 `tests/analysis/electronic/`；**零既有檔案異動**；嚴禁匯入 React、DOM 或 Three.js（僅可引用 `src/core/types.ts`、`src/core/math.ts` 與 `src/core/poscarParser.ts`）。

### 2.1 `src/analysis/electronic/types.ts`
- `SpinMode = 1 | 2`
- `FermiSource = 'sibling-doscar' | 'sibling-outcar' | 'local-doscar' | 'local-outcar' | 'vbm' | 'manual'`
- `KPathTick`: `{ kDist: number; label: string; isDiscontinuity: boolean }`
- `BandStructureData`:
  - `spinMode: SpinMode`、`nKpoints: number`、`nBands: number`、`nElectrons: number | null`
  - `kPointsFrac: Float64Array`（長度 `nKpoints * 3`）、`kDistances: Float64Array`（長度 `nKpoints`）
  - `segmentBreaks: number[]`（斷點發生之 k 點索引，跨斷點不繪連線）
  - `ticks: KPathTick[]`（高對稱點刻度）
  - `energiesUp: Float64Array`（長度 `nKpoints * nBands`，原始未平移能量 eV）
  - `energiesDown: Float64Array | null`（`ISPIN=2` 時存在）
  - `occupationsUp: Float32Array | null`、`occupationsDown: Float32Array | null`
  - `reciprocalCorrected: boolean`（是否已透過晶格向量校正倒空間距離）
- `OrbitalBasis`: 支援 `LORBIT=10`（`['s', 'p', 'd']` 或含 `'f'`）與 `LORBIT=11`（`['s', 'py', 'pz', 'px', 'dxy', 'dyz', 'dz2', 'dxz', 'dx2-y2']` 或含 7 個 `f` 軌域）；並提供殼層歸併映射（`s / p / d / f / tot`）。
- `ProjectedBandData`（緊湊型別陣列，防 OOM）：
  - `spinMode: SpinMode`、`nKpoints: number`、`nBands: number`
  - `speciesNames: string[]`（對應 `POSCAR`/`CONTCAR` 元素序；無結構檔時退回 `['All']`）
  - `orbitalLabels: string[]`
  - `weightsUp: Float32Array`（維度 `[species][orbital][kpt][band]`，扁平化儲存，100 MB 級 `PROCAR` 解析後通常 `< 15 MB`）
  - `weightsDown: Float32Array | null`
- `DosData`:
  - `spinMode: SpinMode`、`nGrid: number`、`eFermi: number`
  - `energies: Float64Array`（原始能量 eV）
  - `totalUp: Float32Array`、`totalDown: Float32Array | null`
  - `hasPartial: boolean`、`speciesNames: string[]`、`orbitalLabels: string[]`
  - `partialUp: Float32Array | null`（維度 `[species][orbital][grid]`）
  - `partialDown: Float32Array | null`
- `BandExtremum`: `{ energy: number; kIndex: number; kDist: number; kLabel: string | null; bandIndex: number; spin: 'up' | 'down' }`
- `SpinGapInfo`: `{ isMetal: boolean; gapEv: number; isDirect: boolean; vbm: BandExtremum | null; cbm: BandExtremum | null }`
- `BandGapResult`:
  - `overall: SpinGapInfo`
  - `spinUp: SpinGapInfo`
  - `spinDown: SpinGapInfo | null`（`ISPIN=2`）

### 2.2 `src/analysis/electronic/fermiAndReciprocal.ts`
- **倒晶格向量計算**：由 `StructureState.lattice`（行向量 $\mathbf{a}_1, \mathbf{a}_2, \mathbf{a}_3$）計算倒晶格矩陣 $\mathbf{B} = 2\pi (\mathbf{A}^{-1})^T$，提供 `computeReciprocalKDistances(kPointsFrac, lattice, breaks)` 精確換算 $|\Delta\mathbf{k}|$（$\text{\AA}^{-1}$）；若無晶格則以分數歐氏距離回退並標記 `reciprocalCorrected = false`。
- **`KPOINTS` Line-Mode 解析器（`parseKpointsLineMode`）**：
  - 偵測第 3 行開頭 `L`/`l`（Line-mode），解析每段點數 `N_per_segment`、座標模式（`Reciprocal` / `Cartesian`）與成對起迄點座標及標籤（支援 `! label`、`# label` 或尾端文字）。
  - 自動正規化希臘字母與常見符號（`G` / `GAMMA` / `\Gamma` / `Γ` $\rightarrow$ `Γ`）。
  - 自動偵測相鄰線段端點不連續（距離 $> 10^{-5}$）：記錄 `segmentBreaks`，跨斷點不累加 $k$ 距離，並將共用 $x$ 座標之兩端標籤合併為 `A|B`（例如 `X|K`）。
- **`OUTCAR` 費米能階提取（`extractFermiFromOutcarText`）**：掃描文字中最後一次出現之 `E-fermi : <float>`（設計為可直接吃檔尾 256 KB 片段，無須讀入整份數十 MB `OUTCAR`）。
- **費米能階解析策略（`resolveReferenceFermi`）**：
  - 嚴格遵循 VASP 非自洽能帶規範：優先採用同群組兄弟目錄之 `dos/DOSCAR`（第 6 行）或 `scf/OUTCAR`；若僅有能帶同目錄之 `DOSCAR` / `OUTCAR` 則回退使用並附帶 `nonScfWarning: true` 提醒使用者可改選 `VBM = 0` 或手動輸入 $E_F$。

### 2.3 `src/analysis/electronic/eigenvalParser.ts`
- 解析 VASP `EIGENVAL`（自動辨識 `ISPIN=1` 與 `ISPIN=2`，相容含／不含佔據數 `occ` 之 2/3/4/5 欄格式與 Fortran 指數 `D` 記號）。
- 結合 `parseKpointsLineMode` 與倒晶格向量產生 `BandStructureData`；若未提供 `KPOINTS`，依 `EIGENVAL` 內 k 點序列自動計算連續距離與起迄刻度。

### 2.4 `src/analysis/electronic/doscarParser.ts`
- 解析 VASP `DOSCAR`：
  - 第 6 行提取 `E_max`, `E_min`, `NEDOS`, `E_fermi`。
  - 自動依 Total DOS 欄數（`3` 欄 vs `5` 欄）偵測 `ISPIN=1` 或 `ISPIN=2`。
  - 自動偵測後續 `N_ions` 個原子分區塊之欄數以辨識 `LORBIT=10`（`s, p, d[, f]`）與 `LORBIT=11`（`s, py, pz, px, dxy, dyz, dz2, dxz, dx2-y2[, f...]`）；若遇非共線自旋 SOC（37 欄／13 欄，每軌域含 `tot, mx, my, mz` 4 分量），安全提取各軌域總強度分量不崩潰。
  - 搭配 `POSCAR`/`CONTCAR` 原子種類與數量即時加總為 `(species, orbital)` 之 `Float32Array`（無結構檔時將全原子歸為 `'All'`）。
- **高斯展寬純函數（`applyGaussianSmearing`）**：接受原始 DOS 陣列與能量網格與展寬參數 $\sigma$（eV，`0` 代表不平滑），以標準正規化高斯核平滑曲率（僅影響顯示平滑度，不破壞原始數據）。

### 2.5 `src/analysis/electronic/procarParser.ts`
- **零爆記憶體串流／分塊解析器（`parseProcarStream` + `parseProcarText`）**：
  - 接收 `AsyncIterable<Uint8Array>`（或字串陣列）逐行掃描狀態機，即時回報進度回呼 `onProgress(bytesRead, totalBytes)`。
  - **VASP 負號黏連防呆**：解析 `k-point` 座標與權重行時，不依賴空白切分，改以正規表示式 `/-?\d+\.\d+/g` 安全擷取浮點數（修正如 `0.50000000-0.50000000` 無空白導致 `NaN` 的經典 VASP Bug）。
  - 支援 `ISPIN=1` 與 `ISPIN=2`（偵測第二個 `# of k-points:` 區塊自動切換至 Spin-Down）；若遇 SOC 磁化子區塊（`mx, my, mz`）或 phase 區塊，僅採集第一組總權重並安全跳過其餘子區塊。
  - 解析過程即時將離子索引對應至 `speciesPerIon` 並直接累加進預先配置之 `Float32Array`（`[species][orbital][kpt][band]`），解析完畢即釋放行緩衝，避免在行動裝置建立數百萬個臨時 JS 物件。
  - 若使用者僅上傳 `PROCAR` 而未提供 `EIGENVAL`，可同步從 `PROCAR` 的 `band ... # energy ... # occ.` 行重建完整的 `BandStructureData`！

### 2.6 `src/analysis/electronic/bandGap.ts`
- 計算 `BandGapResult`：
  - 支援以「電子佔據數 `occ`（門檻 `0.5`）」或「相對於 $E_F$ 符號」識別價帶與導帶（若存在連續能帶同時跨越 $E_F$ 之上與之下，判定為金屬 `isMetal: true`, `gapEv: 0`）。
  - 針對半導體／絕緣體：找出最高價帶頂 VBM（最大能量與所在 k 點）與最低導帶底 CBM（最小能量與所在 k 點），計算 $E_g = E_{\text{CBM}} - E_{\text{VBM}}$；若 $|k_{\text{VBM}} - k_{\text{CBM}}| \le 10^{-4}$（同 k 點或同高對稱等價點）則判定為**直接帶隙（Direct）**，否則為**間接帶隙（Indirect）**。
  - `ISPIN=2` 同步產出 `spinUp`、`spinDown` 與跨自旋 `overall`（$\min E_{\text{CBM}} - \max E_{\text{VBM}}$）三組結果。

### 2.7 Phase 1 單元測試（`tests/analysis/electronic/`）
- 新增 `fermiAndReciprocal.test.ts`、`doscarParser.test.ts`、`eigenvalParser.test.ts`、`procarParser.test.ts`、`bandGap.test.ts`：
  - 覆蓋理想 $\text{CsPbBr}_3$ 直接帶隙、間接帶隙與金屬態判定。
  - 覆蓋 `ISPIN=2`（如 Mn 摻雜自旋極化）之 `DOSCAR`、`EIGENVAL` 與雙區塊 `PROCAR`。
  - 覆蓋 `LORBIT=10` 與 `LORBIT=11`、`PROCAR` 負號黏連座標（`0.50000000-0.50000000`）、僅靠 `PROCAR` 重建能帶、`KPOINTS` 斷點 `X|K` 與非立方倒晶格長度校正、高斯展寬守恆積分面積。

---

## 3. Phase 2：專案樹跨目錄配對、串流取檔、雙軌 Hook 與主畫布切換骨架

**修改範圍**：`src/project/zipReader.ts`、`src/project/projectStorage.ts`、`src/project/electronicPairing.ts`（新增）、`src/hooks/useProjectWorkspace.ts`、`src/hooks/useElectronicWorkspace.ts`（新增）、`src/components/AppHeader.tsx`、`src/components/ProjectTreeSidebar.tsx`、`src/App.tsx`、`tests/`。

### 3.1 專案系統串流與跨目錄自動配對（`src/project/`）
- **`zipReader.ts` 串流擴充**：
  - 新增 `extractZipEntryStream(blob, entry): AsyncIterable<Uint8Array>`：以 `File.slice()` 切取目標條目壓縮區間，Method `0` 直接分段 yield `Uint8Array`，Method `8` 經 `blobSlice.stream().pipeThrough(new DecompressionStream('deflate-raw'))` 串流輸出，確保數百 MB `.zip` 內的百 MB `PROCAR` 也能低記憶體逐塊讀取。
  - 新增 `extractZipEntryTailText(blob, entry, tailBytes = 262144): Promise<string>`（供快速讀取 `OUTCAR` 檔尾 $E_F$；若壓縮為 DEFLATE 則串流僅保留最後 256 KB 滑動視窗，絕不累積整份文字）。
- **`projectStorage.ts` 嚴格防爆邊界**：
  - 維持巨型 `PROCAR` 與 `OUTCAR` **永不寫入 IndexedDB**（僅存於當次會話由 `File` / `.zip` 串流按需讀取；重整後若使用者選取需未快取之大檔，給出溫和提示引導重新匯入專案或單獨補拖該檔）。
  - 可於既有 `50 MB` 專案快取總預算內，額外快取單檔 `<= 4 MB` 之 `KPOINTS`、`EIGENVAL`、`DOSCAR`（輕量文字檔），讓重開 PWA 後基礎能帶與 DOS 仍可直接繪圖。
- **跨目錄自動配對（`src/project/electronicPairing.ts`）**：
  - 實作純函式 `resolveElectronicBundle(projectIndex, targetNodeId)`：
    - 無論使用者點選的是母材料群組（如 `Doped_Sn/`）還是任一子計算目錄（如 `Doped_Sn/band/` 或 `Doped_Sn/dos/`），自動在同一材料群組下識別並配對：
      - **Band 來源**：優先當前節點或名為 `band*` 之兄弟子目錄內的 `EIGENVAL`、`PROCAR`、`KPOINTS`、`POSCAR/CONTCAR`。
      - **DOS 來源**：優先當前節點或名為 `dos*` 之兄弟子目錄內的 `DOSCAR`、`POSCAR/CONTCAR`。
      - **SCF / $E_F$ 來源**：依序查找 `dos/DOSCAR` $\rightarrow$ `scf/OUTCAR` $\rightarrow$ `relax/OUTCAR` $\rightarrow$ `band/DOSCAR`。
      - 亦完全相容扁平目錄（所有檔案皆在同一個資料夾內）。
  - 同步新增單元測試 `tests/project/electronicPairing.test.ts` 驗證巢狀與扁平兩種 VASP 目錄結構。

### 3.2 雙軌電子結構工作區 Hook（`src/hooks/useElectronicWorkspace.ts`）
- **Track 1（專案檔案樹驅動）**：提供 `loadElectronicFromProjectNode(nodeId)`，自動執行跨目錄配對、按需串流解析 `EIGENVAL` / `PROCAR` / `DOSCAR` / `KPOINTS` / `OUTCAR`（含進度百分比與可取消 `AbortController`），解析完成自動算出帶隙並初始化預設投影通道。
- **Track 2（獨立散檔拖放／補檔）**：提供 `loadStandaloneElectronicFiles(files: FileList | File[])`，依檔名特徵自動歸類 `EIGENVAL`、`PROCAR`、`DOSCAR`、`KPOINTS`、`POSCAR/CONTCAR`、`OUTCAR`（可一次全選匯入，亦可分次補拖例如先拖 `EIGENVAL` 再補拖 `KPOINTS` 或 `PROCAR` 增量合併）。
- **預設投影通道與 M9.5 色盤連動**：
  - 載入含 PDOS 或 `PROCAR` 資料時，自動依各元素（例如 `Pb`、`Br`、`Cs`、`Sn`）建立預設投影通道清單，預設顏色直接呼叫 `resolveElementColor(symbol, activePalette, globalOverrides, tabOverrides)` 繼承 M9.5 配色，並支援自由新增「元素 + 軌域（如 `Pb-s`, `Pb-p`, `Br-p`, `Mn-d`）」複合通道與獨立改色。

### 3.3 主畫布視圖切換與檔案樹入口（`AppHeader.tsx`、`ProjectTreeSidebar.tsx`、`App.tsx`）
- **`AppHeader.tsx`**：
  - 新增精簡視圖切換器（`3D` / `Band & DOS`，使用既有 `SegmentedControl` 或高對比雙段切換原語，確保手機 `390px` 頂部列不溢位、觸控區 `>= 36px`）。
- **`ProjectTreeSidebar.tsx`**：
  - 當計算節點或材料群組具備 `hasBand` 或 `hasDos` 時，於節點操作列新增極簡「繪製能帶 / DOS」快捷動作（點擊自動切換主畫布至 `能帶與 DOS` 並載入配對群組；若目前正處於 `能帶與 DOS` 視圖，單擊具電子結構檔案之節點可直接切換繪圖目標）。
- **`App.tsx`**：
  - 主畫布支援在 `ViewportCanvas`（3D 結構）與 `ElectronicWorkspaceView`（能帶與 DOS）間流暢切換；切離 3D 時妥善保留 Three.js 狀態避免重開銷，切回 3D 即刻無縫恢復。
  - 右側桌面面板（`344px`）與行動端底部抽屜（沿用 M8.5 `useMagneticSheet`）隨主視圖自動切換為 `InspectorPanel`（3D 模式）或 `ElectronicControlPanel`（電子結構模式）。

---

## 4. Phase 3：無頭 SVG 繪圖幾何引擎與互動式圖表畫布（`plotLayout.ts` + `ElectronicPlotCanvas.tsx`）

**修改範圍**：新增 `src/analysis/electronic/plotLayout.ts`、`src/components/electronic/ElectronicPlotCanvas.tsx`、`src/components/electronic/PlotCrosshairHud.tsx`、`tests/analysis/electronic/plotLayout.test.ts`。

### 4.1 無頭 SVG 版面與幾何計算（`src/analysis/electronic/plotLayout.ts`）
純 TypeScript（零 React / DOM 依賴），確保即時互動渲染與離線 SVG/PNG 匯出 100% 一致：
- **三種版面配置**：
  1. `linked`（Band + DOS 共 Y 軸並排聯圖，當同時有 Band 與 DOS 時預設）：左側 Band（約佔繪圖寬 72%）、右側翻轉 DOS（約佔 28%，共享完全一致之 Y 軸能量區間 $[E_{\min}, E_{\max}]$ 與 $E_F = 0$ 水平虛線，中間保留乾淨間距且右側隱藏重複 Y 軸數字）。
  2. `band`（僅能帶）。
  3. `dos`（僅態密度，支援垂直或水平能量軸，預設水平能量軸以貼合獨立 DOS 論文習慣，聯圖模式自動轉為垂直共軸）。
- **期刊標準排版細節**：
  - 採用明確 `viewBox`（例如聯圖 `960 × 560`、單圖 `760 × 540`，可依使用者選擇之高寬比調整），字體大小在 `viewBox` 座標中統一維持 `>= 13`（座標刻度 `14`、軸標題 `16`、圖例 `13–14`），兼顧物理期刊比例與設計系統 `>= 13px` 靜態掃描 0 命中。
  - 朝內主／副刻度（Inward Ticks）、完整四邊外框（Box Frame）、高對稱點垂直細虛線、$E_F = 0$ 參考線、自動計算乾淨刻度間隔（Nice Numbers）。
- **能量視窗能帶裁剪（Energy Window Band Culling）**：
  - 僅保留在 $[E_{\min} - 0.5, E_{\max} + 0.5]$ 內有交集的能帶進行繪製，顯著降低超胞 200+ 能帶之 SVG 節點數。
- **投影能帶兩種視覺模式（`PROCAR`）**：
  1. **`colorline`（多通道加權混色線段）**：依各啟用投影通道之權重 $w_c(k, n)$ 與通道色，於相鄰兩 k 點間做歸一化加權 RGB 混色（低權重底色退回中性深灰／淺灰），輸出分色 `<line>` / 分段 `<path>`；自動跳過 `segmentBreaks` 斷點不誤連。
  2. **`fatband`（權重粗細映射）**：底層繪製細實線能帶，其上依各啟用通道權重疊加半透明加粗條帶／圓點（寬度隨權重與使用者倍率線性縮放），直觀呈現各軌域貢獻分布。
- **`ISPIN=2` 原生雙自旋繪製**：
  - **DOS**：Spin-Up 繪於正軸側、Spin-Down 鏡像繪於負軸側（對稱零基準線），支援半透明區域填色。
  - **Band**：Spin-Up 採實線、Spin-Down 採虛線（並支援自旋單獨開關顯示或不同色調區分）。
- **VBM / CBM 標註與帶隙箭頭**：於 VBM 與 CBM 精準繪製空心／實心標記點，並視開關繪製 VBM $\rightarrow$ CBM 連接虛線箭頭與 $E_g$ 數值標記。
- **獨立自包含 SVG 字串產生器（`buildStandaloneSvgString`）**：直接由同一份 `PlotLayoutResult` 輸出合法 XML SVG 原始碼（含 `<style>` 字體族與明確背景色／透明層），供 Phase 4 匯出 SVG 與離屏 Canvas 光柵化 PNG。

### 4.2 互動式圖表畫布（`src/components/electronic/ElectronicPlotCanvas.tsx`）
- **空態與雙軌拖放區**：尚未載入任何電子結構資料時，中央畫布顯示極簡引導區——支援直接拖放或點擊選取 `EIGENVAL` / `PROCAR` / `DOSCAR` / `KPOINTS` / `POSCAR` / `OUTCAR`（**嚴禁 `accept=`**），若已開啟 M9.7 專案則列出前幾個具電子結構之材料群組供一鍵載入。
- **即時互動十字準線（Crosshair + Top-3 軌域讀數）**：
  - 桌面滑鼠懸停與行動端觸控按壓／拖曳時，於圖表內繪製精準十字準線，自動吸附至最近能帶點 $(k, E)$ 或 DOS 能量網格點。
  - 懸浮精簡讀數條（`PlotCrosshairHud.tsx`，不遮擋中心曲線）即時顯示：
    - 能帶區：$E - E_F$（eV）、能帶編號、自旋（`ISPIN=2` 時）、所在 $k$ 區段（如 `Γ -> X`），若已載入 `PROCAR` 同步列出該點 **前 3 大元素／軌域貢獻百分比**（例如 `Br-p 64.2% · Pb-s 23.1% · Pb-p 8.4%`）。
    - DOS 區：$E - E_F$（eV）、Total DOS（`Up` / `Down`）與前 3 大 PDOS 通道貢獻值。
- **解析進度與錯誤回饋**：解析大型 `PROCAR` 時顯示非阻塞進度條與取消按鈕；格式異常或缺少配對檔時顯示明確可操作提示。

### 4.3 Phase 3 單元測試
- 新增 `tests/analysis/electronic/plotLayout.test.ts`：驗證能量視窗能帶裁剪正確性、`segmentBreaks` 斷點不斷連、聯圖共用 Y 軸座標映射、`ISPIN=2` 鏡像對稱、Colorline / Fatband 輸出與 `buildStandaloneSvgString` 合法 XML 結構及期刊白底配色輸出。

---

## 5. Phase 4：電子結構設定面板、SVG / 300–600 DPI PNG 出版匯出與基準文檔收尾

**修改範圍**：新增 `src/components/electronic/ElectronicControlPanel.tsx`、`src/components/electronic/ElectronicExportModal.tsx`，更新 `src/App.tsx`、`src/i18n/en.ts`、`src/i18n/zh-TW.ts`、`docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`、`PROJECT_STATE.md`。

### 5.1 右側／底部電子結構設定面板（`ElectronicControlPanel.tsx`）
嚴守 `docs/DESIGN_SYSTEM.md`（可折疊 `SectionHeader` 區段、髮絲線分隔、零嵌套圓角卡片、零裝飾膠囊、所有文字 `>= 13px`、`tabular-nums` 等寬數字、零 `transition-all`、所有按鈕接 `Button` 與 `useTactilePress`）：
1. **資料來源與費米能階（預設展開）**：
   - 顯示目前載入的群組名稱與已配對檔案清單（如 `EIGENVAL`, `PROCAR`, `DOSCAR`, `KPOINTS`, `POSCAR`），提供「補檔／更換散檔（零 `accept=`）」與「清除」按鈕。
   - $E_F$ 參考模式切換：`自動偵測` / `VBM 歸零` / `手動輸入`（`inputMode="decimal"`），清楚標示目前採用的 $E_F$ 來源檔名；若回退至非自洽能帶目錄之 `DOSCAR`/`OUTCAR` 則以純色語意文字提示。
2. **帶隙分析摘要（預設展開，有能帶時顯示）**：
   - 顯示 $E_g$（`eV`）、`直接帶隙 / 間接帶隙 / 金屬` 判定、VBM 與 CBM 能量與 $k$ 點位置（`ISPIN=2` 分列 Spin-Up、Spin-Down 與整體）。
   - 提供「標註 VBM / CBM 與帶隙箭頭」開關與「複製帶隙摘要」按鈕。
3. **版面與座標軸（預設展開）**：
   - 圖表模式切換（`並排聯圖` / `僅能帶` / `僅 DOS`）、能量視窗 $[E_{\min}, E_{\max}]$（含一鍵快速預設如 `[-4, 4]`、`[-6, 6]` 與自動適配）、DOS 最大顯示值（自動／手動）與 **高斯展寬 $\sigma$（eV）** 滑桿。
   - 曲線寬度、DOS 填色透明度、高寬比與字體大小微調；頂部提供醒目的「匯出圖片（SVG / PNG）」主要動作鈕。
4. **投影軌道與自旋樣式（預設展開，有 `PROCAR` 或 PDOS 時顯示）**：
   - 能帶投影風格切換：`標準（Plain）` / `漸層著色（Colorline）` / `粗細映射（Fatband）`（附 Fatband 寬度倍率）。
   - `ISPIN=2` 控制：顯示全部 / 僅 Spin-Up / 僅 Spin-Down、Spin-Down 虛線／分色樣式。
   - 通道管理：一鍵快速預設（`按元素`、`按核心 s/p/d 軌域`），可勾選啟用／停用各通道、以原生 `<input type="color">` 獨立修改曲線色（預設繼承 M9.5 元素配色）、一鍵還原色盤配色，以及新增自訂「元素 + 軌域（如 `Pb-s`, `Br-p`, `Mn-d`）」通道。

### 5.2 無損 SVG 與 300 / 600 DPI PNG 出版匯出對話框（`ElectronicExportModal.tsx`）
- 複用既有 `ModalShell`（沿用 M8.5 `useModalMotion` 與焦點陷阱）：
  - **即時預覽**：顯示套用匯出設定後的精準縮圖預覽。
  - **期刊白底出版模式（Publication Light）**：預設開啟（即使 App 處於 Dark Mode，匯出圖檔一律採純白底、高對比純黑外框與期刊字色）；亦支援切換「跟隨目前主題」或「透明背景」。
  - **格式與解析度**：
    - **SVG（無損向量）**：直接下載 `.svg`（自包含字體與座標，支援 Illustrator / Inkscape / PowerPoint 無損縮放編輯）。
    - **PNG（高解析光柵）**：選擇 `300 DPI`（約 `2400px` 寬）或 `600 DPI`（約 `4800px` 寬）透過離屏 Canvas（`Blob` + `Image` 載入 SVG 並按倍率繪製）下載 `.png`，確保曲線與字體無鋸齒且不污染主畫面狀態。

### 5.3 雙語文案與基準文檔同步（AI Studio 端於 Phase 4 一併完成）
- 同步補齊 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 所有電子結構、軌域、帶隙、十字準線與匯出鍵值，通過 `tests/i18n/i18n.test.ts`。
- 同步更新基準文檔：
  - `docs/ARCHITECTURE.md`（補入 `src/analysis/electronic/` 無頭電子結構與 SVG 幾何分層、`PROCAR` 串流壓縮與雙視圖架構）。
  - `docs/COMPONENTS.md`（補入 `ElectronicPlotCanvas`、`PlotCrosshairHud`、`ElectronicControlPanel`、`ElectronicExportModal` 與主畫布切換器說明）。
  - `docs/DECISIONS.md`（補記 M10 決策：零依賴原生 SVG + 能量視窗裁剪、`PROCAR` 串流解析壓縮為 `Float32Array` 與負號黏連防護、`OUTCAR` 檔尾取 $E_F$ 與兄弟目錄優先規則、IndexedDB 嚴禁快取巨型 `PROCAR`/`OUTCAR`、Publication Light 出版匯出模式）。
  - `PROJECT_STATE.md`（標記 M10 完成、更新版本 `v0.11.0` 與最新測試統計）。

---

## 6. 驗收標準（AI Studio 端執行）
1. **建置與測試**：`npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過，含 `tests/analysis/electronic/*.test.ts`、`tests/project/electronicPairing.test.ts` 與全部既有測試。
2. **靜態紅線掃描**：`docs/DESIGN_SYSTEM.md` 全部 6 項掃描皆為 **0 筆命中**（零 `< 13px`、零 `transition-all`、零硬編碼色票、零 em-dash、零裝飾膠囊、全站零 `accept=`）。
3. **隔離驗證**：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/`、`src/analysis/structure/` 全數零異動；`package.json` 零新增依賴。
4. **端對端場景與視覺驗證（桌面 `1280×720` + 手機 `390×844`，Light / Dark 雙主題）**：
   - **專案樹跨目錄自動配對**：匯入含 `Vanilla/band/`（`EIGENVAL`, `PROCAR`, `KPOINTS`）+ `Vanilla/dos/`（`DOSCAR`）+ `Vanilla/scf/`（`OUTCAR`）之 `.zip`，單鍵開啟能帶與 DOS，確認自動從兄弟目錄取得 $E_F$ 並呈現 Band + DOS 並排聯圖，不出現非自洽警訊。
   - **獨立散檔模式**：未開啟專案時直接拖放散檔（含僅拖 `PROCAR` + `KPOINTS` 或 `DOSCAR` + `POSCAR`），正確出圖與自動帶隙計算。
   - **`PROCAR` 投影與 `ISPIN=2`**：切換 `Plain` / `Colorline` / `Fatband` 流暢無卡頓；載入 `ISPIN=2` 資料正確繪製鏡像 DOS 與實虛線雙自旋能帶；修改 M9.5 元素色盤後投影預設色同步更新。
   - **互動十字準線與視圖切換**：懸停／觸控正確顯示能量、能帶索引與前 3 大軌域貢獻百分比；於 `3D 結構` 與 `能帶與 DOS` 間來回切換，3D 畫面無黑屏或 WebGL 報錯。
   - **出版匯出**：在 Dark Mode 下開啟匯出視窗並啟用「期刊白底出版模式」，匯出 `.svg` 與 `300 DPI` `.png` 確認皆為白底黑框無損清晰版面。
