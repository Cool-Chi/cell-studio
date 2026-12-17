# V1_3_SPEC.md: CellStudio v1.3.0 能帶反折疊（Band Unfolding）規格書

- **目標版本**：`v1.3.0`（Minor Release；開發分支 `feat/v1.3-band-unfolding`，自 `main` `v1.2.12` 切出，全階段驗收後以 `--no-ff` 合併回 `main`、同步 `CHANGELOG.md` 並打標 `v1.3.0`）
- **核心目標**：以純無頭 TypeScript（零新增 npm 套件）完整移植 Popescu & Zunger (2012) / `VaspBandUnfolding` 能帶反折疊（Effective Band Structure, EBS）閉環，涵蓋：
  1. **前處理**：超胞反折疊 `KPOINTS` 產生器（原胞路徑折疊、去重、支援 PBE 與 Hybrid/HSE06 模式、`SupercellModal` 聯動）。
  2. **後處理**：`WAVECAR` $O(1)$ 隨機切片解析（Web Worker 零阻塞、支援 `ISPIN=1/2`、非共線 `SOC` Spinor、Gamma-only `x`/`z` 半網格、`PROCAR` 元素／軌域投影反折疊）、100% 向量 SVG 權重散點圖（同源出版級 SVG / 300–600 DPI PNG 匯出）、幽靈能帶過濾之帶隙與十字準星讀數，以及壓縮權重 IndexedDB 快取。
- **既有紅線約束**：嚴守 `AGENTS.md`、`docs/ARCHITECTURE.md`（分層隔離與 Tarjan 0 循環依賴）、`docs/DESIGN_SYSTEM.md`（6 項靜態紅線 0 命中）、`src/core/` 唯讀穩定、`ADR-01` 至 `ADR-74`（特別注意 `ADR-09` 子路徑 PWA、`ADR-10` WASM 僅限 `src/symmetry/`、`ADR-35`/`ADR-39` 單源 SVG、`ADR-38`/`ADR-41` 嚴禁掃描期 `getFile()` 與禁止原始 `WAVECAR` 寫入 IndexedDB、`ADR-51`/`ADR-57` 零 `AppHeader` 新增按鈕與右側 0px 位移、`ADR-68`/`ADR-70`–`ADR-74`）。

---

## 1. 拍板規格與系統邊界

| 面向 | 拍板決策 | 對應防雷與架構約束 |
|---|---|---|
| 功能範圍 | **完整前後處理閉環** | 前處理 `UnfoldingKpointsModal` 產出 VASP `KPOINTS`（Unix `LF`、無 BOM）；後處理於 `ElectronicControlPanel` 執行 `WAVECAR` 展開與視覺化。 |
| 視覺化模式 | **100% 向量 SVG 權重散點圖（Scatter）** | 採 `(quantizedColorHex, quantizedOpacityBin)` 分桶雙弧複合 `<path>`，將全圖壓在 `< 60` 個 `<path>` 節點，徹底避免 2.5x 向量放大鏡雙掛載節點爆炸（不繪製獨立 `<circle>`、不引入 Canvas 熱圖混合層）。 |
| 物理覆蓋範圍 | **`ISPIN=1/2` + `SOC` Spinor + `Gamma-only` + `PROCAR` 投影** | 自動從 `WAVECAR` 判定 `45200/45210`、`nplws === 2*nG`（SOC）與 `nG === 2*nplws-1`（Gamma-only `x`/`z` 半網格）；`PROCAR` 透過 `primToSuperKIndex` 零複製對齊。 |
| 原胞 $k$ 路徑來源 | **智慧自動辨識 + 晶系預設 + 手動微調** | 優先解析 `KPOINTS` 內嵌 `# CellStudio-Unfold` 中繼註解；次之依外部 `KPOINTS` + 轉換矩陣 $\mathbf{M}$ 與 Bravais 高對稱預設／可編輯頂點表反對映。 |
| 三源 `WAVECAR` 讀取 | **原生目錄句柄與單檔拖放為一等公民；ZIP 僅限 `Store (0)`** | 單次 `getFile()` + `File.slice()` $O(1)$ 讀取；ZIP 僅對 `METHOD_STORE (0)` 開放切片，遇 `Deflate (8)` 或 `> 4 GiB` ZIP64 清楚引導解壓或改掛載原生資料夾句柄。 |
| 快取與失效策略 | **僅快取壓縮光譜權重 `TypedArray` 至 `electronic_cache`** | 嚴格禁止寫入原始 `WAVECAR`；典型展開結果 `< 1 MB`（受既有單筆 `<= 30 MB` 與 `ADR-70` 動態配額治理）；`diffEngine.ts` 放行 `WAVECAR` 路徑異動以確保磁碟覆蓋時自動失效快取。 |

---

## 2. 物理數學與二進位解析契約

### 2.1 晶格與倒空間慣例（對齊 `docs/ARCHITECTURE.md` §3）
所有晶格矩陣採**橫列向量（Row-Vector）**慣例：原胞晶格 $\mathbf{A}_p$ 與超胞晶格 $\mathbf{A}_S$ 之三橫列依序為基向量 $\mathbf{a}_1, \mathbf{a}_2, \mathbf{a}_3$（單位：Å）。
- **實空間變換**：$\mathbf{A}_S = \mathbf{M}\mathbf{A}_p$，其中 $\mathbf{M} \in \mathbb{Z}^{3\times 3}$ 且 $\det(\mathbf{M}) \neq 0$。若提供原胞與超胞結構，自動推導 $\mathbf{M}_{\text{raw}} = \mathbf{A}_S \mathbf{A}_p^{-1}$、$\mathbf{M} = \text{round}(\mathbf{M}_{\text{raw}})$，當最大元素殘差 $\max_{i,j}\vert{}M_{\text{raw},ij} - M_{ij}\vert{} > 0.05$ 時回報非整數超胞警示（仍允許使用者檢核修正）。
- **倒晶格**：無 $2\pi$ 基底 $\mathbf{B}_{\text{raw}} = (\mathbf{A}^{-1})^T$，含 $2\pi$ 笛卡兒倒晶格 $\mathbf{B} = 2\pi(\mathbf{A}^{-1})^T$（$\text{Å}^{-1}$）。原胞路徑弧長 `kDistances` 必須以原胞倒晶格 $\mathbf{B}_p$ 計算。
- **原胞 $k$ 點折疊至超胞**：
  $$\mathbf{K}_c = \mathbf{k}_p \mathbf{M}^T,\quad \mathbf{G}_0 = \text{round}(\mathbf{K}_c) \in \mathbb{Z}^3,\quad \mathbf{K}_0 = \mathbf{K}_c - \mathbf{G}_0 \in [-0.5, 0.5]^3$$
- **超胞 $\mathbf{K}$ 點座標匹配（去重與 Hybrid/HSE06 相容）**：比對兩分數向量 $\mathbf{K}_a, \mathbf{K}_b$ 是否等價於同一超胞布里淵區點，採週期包裹殘差：
  $$\Delta = (\mathbf{K}_a - \mathbf{K}_b) - \text{round}(\mathbf{K}_a - \mathbf{K}_b),\quad \max_{d\in\{0,1,2\}}\vert{}\Delta_d\vert{} < 10^{-5}$$
  若在 `WAVECAR` 中匹配失敗，再檢查時間反演對稱點 $-\mathbf{K}_0$（非自旋極化且無自旋軌道破缺時記錄警告或明確標記 `primToSuperKIndex = -1`）。

### 2.2 VASP `WAVECAR` 二進位格式與精確常數（`src/analysis/electronic/unfolding/vaspConstants.ts`）
採用 VASP `constant.inc` / `vasp_constant.py` 精確常數：
- `VASP_AUTOA = 0.529177249`
- `VASP_RYTOEV = 13.605826`
- `VASP_TPI = 2 * Math.PI`
- `VASP_HSQDTM = VASP_RYTOEV * VASP_AUTOA * VASP_AUTOA`（`3.8100198740807945`）
- `WAVETRANS_INV_HSQDTM = 0.262465831`（僅作 `nplws` 球面邊界 $\pm 1$ 備援校驗，預設永遠先跑 `VASP_HSQDTM`）

`WAVECAR` 固定紀錄長度（Little-Endian IEEE 754）佈局：
1. **Record 0**（offset `0`，讀 `24` bytes = 3 × `float64`）：`[recl, nspin, rtag]`。
   - `rtag === 45200` -> 單精度複數（`complex64`，8 bytes/pw）
   - `rtag === 45210` -> 雙精度複數（`complex128`，16 bytes/pw）
   - `rtag === 53300 || 53310` -> 明確拋出 `UnfoldingError('UNSUPPORTED_VASP5_RTAG')`
   - 其他值（含大端序偵測）-> 拋出 `UnfoldingError('INVALID_WAVECAR_HEADER')`
2. **Record 1**（offset `recl`，讀 `104` bytes = 13 × `float64`）：`nkpts, nbands, encut, Acell[3x3 row-major], efermi`（檢核 `recl >= 24`、`nkpts > 0`、`nbands > 0`、`encut > 0` 與上限防 OOM）。
3. **k 點標頭與能帶紀錄**（0-based）：
   - `kHeaderRec(ispin, ikpt) = 2 + ispin * nkpts * (nbands + 1) + ikpt * (nbands + 1)`
   - 自 `kHeaderRec * recl` 讀取 `(4 + 3 * nbands) * 8` bytes（不假設全數小於 `recl`）：`nplws[ikpt]`、`kvecs[ikpt]`、各能帶本徵值 `E` 與佔據數 `occ`。
   - 能帶平面波係數紀錄位於 `(kHeaderRec + 1 + iband) * recl`，讀取 `nplws[ikpt] * bytesPerComplex` bytes。
4. **$\mathbf{G}$ 向量生成與模式自動偵測**：
   - 依 `vaspwfc.py` 計算最小網格 `ngrid[i] = 2 * ceil(sqrt(encut / RYTOEV) / (TPI / (|a_i| / AUTOA))) + 1`，以 `gz` 最慢、`gy` 次之、`gx` 最快之三層迴圈（對齊 `meshgrid(fz, fy, fx, indexing='ij')`）列舉滿足 `HSQDTM * |(G + k) * (TPI * B_raw)|^2 < encut` 之整數向量。
   - 首個 $k$ 點自動校驗：
     - `nG === nplw` -> 標準複數波函數
     - `2 * nG === nplw` 且 `nspin === 1` -> **SOC Spinor 模式**（`isSpinorSoc = true`）
     - `nG === 2 * nplw - 1` -> **Gamma-only 半網格**（`isGammaOnly = true`，依序驗證 `gamma_half = 'x'`（VASP >= 5.4 預設）與 `gamma_half = 'z'`（VASP <= 5.2 平行版）之 `nplw` 一致性）

### 2.3 $O(N_{\text{pw}})$ 零 3D 網格反折疊與反轉迴圈最佳化
1. 依 `superKIndex` 將原胞路徑點分組：`superKGroups: Map<number, Array<{ primK: number; g0: Vec3 }>>`。
2. 對每個需計算之 `superKIndex`，僅生成一次該超胞 $k$ 點平面波集合 `Gall`（扁平 `Int32Array`，長度 `nG * 3`）。
3. 對同組內每個 `(primK, g0)`，直接測試 `Gall` 中每顆 $\mathbf{G}_s$：
   - 令 $\mathbf{d} = (\mathbf{G}_s - \mathbf{G}_0)(\mathbf{M}^{-1})^T$；若 $\max_a \vert{}d_a - \text{round}(d_a)\vert{} < 10^{-5}$，收入匹配索引陣列 `matchedIndices`（Gamma-only 模式另對 $j \ge 1$ 測試 $-\mathbf{G}_s$，記錄 `weightFactor` 為 `0.5`、`1.0` 或兩者兼中 `1.0`）。
4. 對每個 `ispin` 與落在計算能量窗內的 `iband`（預設以 `eFermi ± 12 eV` 剪枝，支援切換全能帶計算），**僅讀取該能帶 `WAVECAR` 切片一次**，先算總平方和 `normSq`，再遍歷各 `(primK, matchedIndices)` 累加歸一化光譜權重 $P_{\mathbf{K}n}(\mathbf{k}_p) \in [0, 1]$（SOC 模式累加 `|C_up[j]|^2 + |C_dn[j]|^2`）。

---

## 3. 分層模組架構與關鍵資料契約

### 3.1 新增與擴充模組清單（嚴守 `docs/ARCHITECTURE.md` §2 隔離矩陣）

| 分層 | 模組路徑 | 職責 | 依賴約束 |
|---|---|---|---|
| **無頭分析核心** | `src/analysis/electronic/unfolding/`<br>• `types.ts`<br>• `vaspConstants.ts`<br>• `wavecarReader.ts`<br>• `unfoldingMath.ts`<br>• `unfoldingEngine.ts`<br>• `kpathGenerator.ts`<br>• `bravaisPresets.ts`<br>• `index.ts` | 純 TS 反折疊演算法、抽象 `BinarySliceReader`、`WAVECAR` 切片解析、超胞 $\mathbf{M}$ 反推、原胞路徑折疊與 `KPOINTS` 產生／解析、Bravais 高對稱路徑預設。 | 零 React、Three.js、DOM、Worker、`File`/`Blob`、Node、WASM；僅唯讀引用 `src/core/{types,math}` 與 `src/analysis/electronic/types`。 |
| **Worker 執行緒** | `src/workers/bandUnfolding.worker.ts` | 極薄執行緒封裝：接收 `File` 或 `Blob` 子視圖與請求參數，包裝為 `BinarySliceReader`，執行 `unfoldingEngine` 並以 Transferable `ArrayBuffer` 零複製回傳結果與 k 點進度。 | 使用局部介面 `DedicatedWorkerScopeLike`（**禁止**修改 `tsconfig.json` `lib`）；嚴禁匯入 `react`/`three`/`components`/`hooks`/`renderer`/`motion`。 |
| **Worker 客戶端** | `src/hooks/electronic/unfoldingWorkerClient.ts` | 管理 Worker 生命週期、世代取消（`AbortSignal`）、進度節流轉發；於不支援 `Worker` 之環境（如 Vitest）自動降級為事件迴圈讓步之同源非同步執行。 | 零 React（符合 `src/hooks/electronic/` 規範）。 |
| **掃描與三源存取** | `src/project/scanner/{fileClassifier,directoryWalker,treeBuilder}.ts`<br>`src/project/sync/diffEngine.ts`<br>`src/project/zipReader.ts`<br>`src/project/handleStorage.ts`<br>`src/project/electronicPairing.ts`<br>`src/project/grouping/{groupBuilder,groupAssembly,overviewTreeBuilder}.ts`<br>`src/project/electronicCacheCodec.ts`<br>`src/hooks/project/projectFileAccess.ts` | `CalculationBundle.wavecarFile` 獨立掛載（掃描零 `getFile()`）、`diffEngine` 放行 `WAVECAR` 異動失效、匯出 `resolveLocalEntryDataRange` 支援 ZIP `METHOD_STORE` 切片、`OpenProjectBinarySourceResult`、IDB 壓縮反折疊權重編解碼。 | 嚴守 `ADR-38`/`ADR-41`/`ADR-70`，零原始 `WAVECAR` 寫入 IDB、`scf`/`relax` 之 `WAVECAR` 不誤升 Primary 群組。 |
| **繪圖與帶隙引擎** | `src/analysis/electronic/bandGap.ts`<br>`src/analysis/electronic/plot/{types,unfoldGeometry,hitTesting,svgSerializer}.ts`<br>`src/analysis/electronic/plotLayout.ts` | 幽靈態權重過濾帶隙；100% 向量複合雙弧 `<path>` 權重散點（`< 60` 節點）、PROCAR 投影混色與可選權重色條（字級 `>= 13`）；十字準星幽靈點排除與 `primToSuperKIndex` 投影查表。 | 純無頭 TS，100% 同源驅動即時畫布與離線出版匯出（`ADR-35`/`ADR-39`）。 |
| **UI 元件與狀態** | `src/components/UnfoldingKpointsModal.tsx`（`React.lazy`）<br>`src/components/electronic/sections/ElectronicUnfoldingSection.tsx`<br>`src/components/electronic/{ElectronicControlPanel,ElectronicExportModal,PlotCrosshairHud}.tsx`<br>`src/components/electronic/layers/PlotBandSvgLayer.tsx`<br>`src/components/{SupercellModal,EditorToolbar,WorkspaceModalsHost}.tsx`<br>`src/hooks/electronic/{electronicWorkspaceTypes,electronicLoadHelpers,electronicGroupLoader,electronicPlotPrefs,electronicTabs}.ts`<br>`src/hooks/{useElectronicWorkspace,useWorkspaceModalControls,useProjectElectronicBridge}.ts` | 前處理彈窗（聯動 `SupercellModal`、`EditorToolbar` 與反折疊區段）、後處理控制區段（納入 `usePersistedSectionState` 與 rAF 滑桿節流）、16 分頁與 4 槽位 RAM 熱池整合、4 份雙語語系同步。 | 嚴守 `ADR-51`/`ADR-57`（零 `AppHeader` 新增按鈕）、零 `accept=`、零 `transition-all`、零 `< 13px`、零硬編碼色票、零 `—` / ` – `。 |

### 3.2 核心資料結構契約

#### A. 無頭反折疊資料結構（`src/analysis/electronic/unfolding/types.ts`）
```ts
export type UnfoldingColorMode = 'monochrome' | 'weight-colormap' | 'projected';

export interface BinarySliceReader {
  readonly byteLength: number;
  readonly sourceLabel: string;
  readSlice(offset: number, length: number): Promise<ArrayBuffer>;
}

export interface UnfoldedBandData {
  readonly spinMode: 1 | 2;
  readonly isSpinorSoc: boolean;
  readonly isGammaOnly: boolean;
  readonly gammaHalfAxis?: 'x' | 'z';
  readonly nPrimKpoints: number;
  readonly nSuperBands: number;
  /** 3x3 整數超胞變換矩陣 M (A_S = M * A_p) */
  readonly transformMatrix: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ];
  /** 原胞倒晶格 k 路徑距離、斷點與高對稱點刻度 */
  readonly kDistances: Float64Array;
  readonly kPointsPrimFrac: Float64Array; // length = nPrimKpoints * 3
  readonly segmentBreaks: readonly number[];
  readonly ticks: readonly KPathTick[];
  /** 每個原胞 k 點對應之超胞 WAVECAR / PROCAR k 點索引（-1 表示缺失） */
  readonly primToSuperKIndex: Int32Array;
  /** [primK * nSuperBands + band] 絕對能量 (eV) */
  readonly energiesUp: Float64Array;
  readonly energiesDown: Float64Array | null;
  /** [primK * nSuperBands + band] Popescu-Zunger 光譜權重 P in [0, 1] */
  readonly weightsUp: Float32Array;
  readonly weightsDown: Float32Array | null;
  readonly eFermiFromWavecar: number | null;
  /** 實際完成反折疊計算之相對能量範圍（null 表示涵蓋全部能帶） */
  readonly computedEnergyWindowRel: readonly [number, number] | null;
}
```

#### B. 向量散點批次圖層契約（`src/analysis/electronic/plot/types.ts`）
```ts
export interface PlotBatchedFillPath {
  readonly id: string;
  readonly d: string; // 多顆雙弧圓合併：M (cx-r) cy a r r 0 1 0 (2r) 0 a r r 0 1 0 (-2r) 0
  readonly fill: string;
  readonly fillOpacity: number;
}
```
- `PlotBandPanelLayout` 新增可選欄位：`isUnfolded?: boolean`、`batchedUnfoldDots?: readonly PlotBatchedFillPath[]`。
- `ElectronicPlotOptions` 新增可選欄位：`unfoldedBand?: UnfoldedBandData | null`、`showUnfolded?: boolean`、`unfoldMinWeight?: number`（預設 `0.03`）、`unfoldPointScale?: number`（預設 `1.0`）、`unfoldColorMode?: UnfoldingColorMode`（預設有 `PROCAR` 時跟隨 `'projected'`、否則 `'monochrome'`）。
- `BandGapOptions` 新增可選欄位：`spectralWeightsUp?: Float32Array | null`、`spectralWeightsDown?: Float32Array | null`、`minSpectralWeight?: number`（預設 `0.05`）。
- `BandCrosshairHit` 新增可選欄位：`spectralWeight?: number`。

#### C. 反折疊 `KPOINTS` 內嵌相容註解格式（前處理輸出）
```text
# CellStudio-Unfold v1 M=2,0,0;0,2,0;0,0,2 nseg=20 path=G:0,0,0|X:0.5,0,0|M:0.5,0.5,0|G:0,0,0|R:0.5,0.5,0.5
42
Reciprocal
  0.00000000   0.00000000   0.00000000   0.0 ! G
  ...
```
- 第 1 行完全合乎 VASP `KPOINTS` 自由註解行語法（不影響 VASP 讀取），後處理讀到同目錄 `KPOINTS` 時可直接零設定還原轉換矩陣 $\mathbf{M}$、分段數與原胞高對稱點頂點。
- Hybrid / HSE06 模式支援匯入（或自動讀取同專案 `scf/IBZKPT`）前段帶權重 SCF $k$ 點網格，並將權重 `0.0` 之去重超胞反折疊點接續附加於後半段；同時支援單獨匯出純零權重／單位權重標準 `Reciprocal` 清單。

#### D. IndexedDB 二進位快取向下相容擴充（`src/project/electronicCacheCodec.ts`）
- 維持 `ELECTRONIC_CACHE_CODEC_VERSION = 1` 向後相容解碼（舊版快取缺少 `unfolded` 欄位時直接視為 `null`），新增可選 `unfolded?: SerializedUnfoldedBand | null` 並納入 `estimateElectronicCacheBytes()` 計算。
- 快取鍵納入展開參數：`computeUnfoldedCacheKey(baseKey, matrix9, pathHash, wavecarPath, energyWindowKey)`；`sourcePaths` 必包含 `wavecarRelativePath`，確保 `liveFolderSync` 偵測 `WAVECAR` 磁碟覆蓋時立即呼叫 `invalidateElectronicCacheByPaths` 清除過期展開快取。

---

## 4. 分階段實作路線圖（Phase 0 – Phase 5）

> **協作分工鐵律**：根目錄設定檔（`vite.config.ts`、`scripts/verify-guards.mjs`、`package.json`、`CHANGELOG.md`）與 Git 合併打標由**本機 Agent** 直接操刀；`src/`、`tests/`（及 Phase 5 四份基準文檔）由本機 Agent 透過 `/aistudio-plan-relay`（開啟 `<Plan Mode>`、模型 `<4 Neon>`）派發至**全新 AI Studio 視窗**實作並於雲端通過 `npm run check` 後執行白名單回流。

| 階段 | 執行端 | 目標與核心交付 | 主要異動路徑 | 驗收門檻 |
|---|---|---|---|---|
| **Phase 0** | 本機 Agent | 建立分支 `feat/v1.3-band-unfolding`、入庫 `docs/V1_3_SPEC.md`，先完成 Vite Worker 與守門設定 | `docs/V1_3_SPEC.md`、`vite.config.ts`（新增 `worker: { format: 'es' }`）、`scripts/verify-guards.mjs`（新增 `workers` 層隔離與禁止 `src/analysis/` 使用 `new Worker(`） | 本機 `npm.cmd run check` 通過 |
| **Phase 1** | AI Studio | **無頭能帶反折疊核心引擎 ＋ 帶隙幽靈態過濾**<br>• 實作 `src/analysis/electronic/unfolding/*`（VASP 常數、`WAVECAR` `45200/45210` + `ISPIN=1/2` + `SOC` + `Gamma-only` `x/z` 切片解析、反轉迴圈零 3D 網格展開、$\mathbf{M}$ 自動反推、`KPOINTS` 產生與註解解析、Bravais 高對稱預設）<br>• `bandGap.ts` 加入光譜權重門檻過濾幽靈態 | `src/analysis/electronic/unfolding/*`、`src/analysis/electronic/{index,bandGap,types}.ts`、`tests/analysis/electronic/unfolding.test.ts`、`tests/analysis/electronic/bandGap.test.ts` | 以合成二進位 `WAVECAR` 驗證標準／`ISPIN=2`／`SOC`／`Gamma-only (x/z)`／去重與 Hybrid 偏移／精確權重和 $= 1$／間接帶隙不誤判為直接；`npm run check` 全過 |
| **Phase 2** | AI Studio | **專案 `WAVECAR` 掃描隔離、三源隨機切片、同步失效、IDB 編解碼與 Web Worker 橋接**<br>• `CalculationBundle.wavecarFile`（零 `getFile()`、不進 `bundle.files`、不讓 `scf`/`relax` 誤升 Primary）<br>• 匯出 `resolveLocalEntryDataRange`（ZIP `METHOD_STORE` 切片與 `Deflate`/ZIP64 明確回饋）、`OpenProjectBinarySourceResult`<br>• `diffEngine.ts` 放行 `WAVECAR` 異動失效、`electronicCacheCodec.ts` 擴充可選 `unfolded`<br>• `src/workers/bandUnfolding.worker.ts` ＋ `src/hooks/electronic/unfoldingWorkerClient.ts`（含無 Worker 降級） | `src/project/scanner/*`、`src/project/sync/diffEngine.ts`、`src/project/{zipReader,handleStorage,electronicPairing,electronicCacheCodec,types}.ts`、`src/project/grouping/*`、`src/hooks/project/projectFileAccess.ts`、`src/workers/bandUnfolding.worker.ts`、`src/hooks/electronic/unfoldingWorkerClient.ts` ＋ 對應測試 | 驗證掃描期 0 次 `getFile()`、`scf` 內 `WAVECAR` 不升 Primary、`diffEngine` 偵測 `WAVECAR` 變更、ZIP Store 切片與 Deflate 拒絕、IDB 舊 v1 相容與新 `unfolded` 往返、Worker 降級與取消；`npm run check` 全過 |
| **Phase 3** | AI Studio | **100% 向量 SVG 批次散點、單源匯出同構與 Crosshair HUD**<br>• `plot/unfoldGeometry.ts` 雙弧複合 `<path>` 分桶（`< 60` 節點）、能量窗與 `axisBreak` 裁切、單色／色表／PROCAR 投影混色<br>• 抽共用 `buildElectronicPlotInputsAndOptions` 讓 `ElectronicPlotCanvas` 與 `ElectronicExportModal` 100% 同源<br>• `PlotBandSvgLayer.tsx`、`svgSerializer.ts`、`hitTesting.ts`（過濾幽靈態＋`primToSuperKIndex` 查 `PROCAR`）、`PlotCrosshairHud.tsx`（單行顯示 `P 0.84`） | `src/analysis/electronic/plot/{types,unfoldGeometry,hitTesting,svgSerializer}.ts`、`src/analysis/electronic/plotLayout.ts`、`src/components/electronic/{layers/PlotBandSvgLayer,PlotCrosshairHud,ElectronicExportModal,ElectronicPlotCanvas,useElectronicPlotLayout}.tsx` ＋ 對應測試 | 驗證 SVG `<path>` 節點數 `< 60`、無 `<circle>` 爆炸、字級全 `>= 13`、2.5x 放大鏡與出版白底匯出同源、游標不吸附幽靈點且正確顯示 `P` 與去重 `PROCAR` 權重；`npm run check` 全過 |
| **Phase 4** | AI Studio | **電子工作區串接、雙 UI 入口與全雙語同步**<br>• `useElectronicWorkspace` / `electronicTabs` / `electronicGroupLoader` / `electronicPlotPrefs` / `useProjectElectronicBridge` 串接（16 分頁、4 槽 RAM 熱池、IDB Cache-First 秒開、取消與切專案清理）<br>• 前處理 `UnfoldingKpointsModal.tsx`（`React.lazy` 掛載 `WorkspaceModalsHost`，聯動 `SupercellModal` 與 `EditorToolbar`）<br>• 後處理 `ElectronicUnfoldingSection.tsx`（掛載 `ElectronicControlPanel`，納入 `usePersistedSectionState` 與 rAF 節流、零 `accept=`）<br>• 同步 4 份雙語語系檔（`electronic`、`modals`、`project`、`runtime`） | `src/hooks/electronic/*`、`src/hooks/{useElectronicWorkspace,useWorkspaceModalControls,useProjectElectronicBridge}.ts`、`src/components/{UnfoldingKpointsModal,SupercellModal,EditorToolbar,WorkspaceModalsHost}.tsx`、`src/components/electronic/{ElectronicControlPanel,sections/ElectronicUnfoldingSection}.tsx`、`src/i18n/locales/{en,zh-TW}/{electronic,modals,project,runtime}.ts` ＋ Hook／元件／i18n 測試 | 驗證 `AppHeader` 0 異動、`React.memo` 零多餘重繪、分頁切換與專案切換熱池釋放、`i18n.test.ts` 100% 對齊、6 項設計紅線 0 命中；`npm run check` 全過 |
| **Phase 5** | AI Studio -> 本機 Agent | **收尾驗證、4 份基準文檔同步與 `v1.3.0` 正式封版**<br>• AI Studio：補齊整合邊界回歸測試，同步 4 份基準文檔（`ARCHITECTURE.md`、`COMPONENTS.md`、`DECISIONS.md` 增補 `ADR-75`–`ADR-77`、`PROJECT_STATE.md`）<br>• 本機 Agent：白名單回流、歸檔 `V1_3_SPEC.md` 與 `V1_3_PRE_SPEC_AUDIT.md` 至 `docs/archive/`、同步三處版號與版號測試至 `1.3.0`、撰寫繁體中文 `CHANGELOG.md` `v1.3.0` 區段、預設 `/` 與 `VITE_BASE_PATH=/cell-studio/` 雙路徑驗證（主包 `< 500 kB` 0 警告）、`--no-ff` 合併回 `main` 並推送 `v1.3.0` Tag（保留 `feat/v1.3-band-unfolding` 分支） | 4 份基準文檔、`docs/archive/`、`package.json`、`vite.config.ts`、`src/hooks/appVersionController.ts`、`tests/hooks/appVersionController.test.ts`、`CHANGELOG.md` | 雙路徑 `npm.cmd run check` 100% 通過、主包 `< 500 kB`、Worker 正確納入 PWA 預快取、跨裝置實機冒煙通過 |

---

## 5. 預計新增之架構決策紀錄（於 Phase 5 寫入 `docs/DECISIONS.md`）
- **ADR-75**：`WAVECAR` 掃描隔離（`CalculationBundle.wavecarFile` 掃描期零 `getFile()`、禁止進入 `bundle.files` 與 IDB `files`、不讓 `scf`/`relax` 誤升 Primary 群組）與三源 $O(1)$ 隨機切片契約（原生目錄句柄與單檔一等公民、ZIP 僅限 `METHOD_STORE`、放行 `diffEngine` 變更失效）。
- **ADR-76**：純無頭反折疊核心（`src/analysis/electronic/unfolding/`，採 VASP `constant.inc` 精確常數、零 3D 網格 $O(N_{\text{pw}})$ 演算法與反轉迴圈減少 I/O）搭配薄 ES Module Web Worker（`src/workers/bandUnfolding.worker.ts` 局部 Worker 介面防 `tsconfig.json` `DOM` 衝突、`vite.config.ts` `worker: { format: 'es' }`、無 Worker 環境自動降級）。
- **ADR-77**：反折疊 100% 向量 SVG 雙弧複合 `<path>` 權重散點（`< 60` 節點防 2.5x 放大鏡雙掛載卡頓、畫布與出版匯出單源同構）、幽靈能帶過濾帶隙與十字準星 `primToSuperKIndex` 對齊（零複製複用超胞 `PROCAR`），以及僅快取壓縮光譜權重 `TypedArray` 至 `electronic_cache`。
