# CellStudio — M9 結構分析引擎與分析分頁規格書（Structure Analysis & Perovskite Metrics）

## 1. 里程碑目標與嚴格邊界
- **M9 目標**：新增零依賴、純函數的晶體結構分析層（`src/analysis/structure/`），於 `InspectorPanel` 新增第 4 分頁「分析（Analysis）」（本階段不更動既有的 `Inspect / Display / Symmetry` 三分頁內容），提供通用晶體分析、鈣鈦礦（Perovskite, $ABX_3$）專項量化指標、跨分頁基準對照、公式透明展開、3D 原子高亮聯動，以及跨分頁批次總表（Batch Benchmark Modal）。
- **核心策略拍板**：
  1. **保留既有三分頁**：`InspectorPanel` 既有 `Inspect / Display / Symmetry` 內容維持不變，僅升級頂部分頁列為 4 分頁並新增 `Analysis` 分頁。
  2. **分頁上限擴充**：將 `MAX_WORKSPACE_TABS` 由 `8` 放寬至 `12`，支援純相與多組摻雜樣品同時對照。
  3. **零入侵 3D 聯動**：點擊分析明細中的八面體或 $B\text{-}X\text{-}B'$ 橋接角時，直接透過既有的原子選取狀態高亮對應 3D 原子；多面體畸變熱圖著色延後至後續里程碑，本階段不更動 WebGL 渲染層。
  4. **預留模組擴充槽位**：結構分析程式碼置於 `src/analysis/structure/`，預留未來擴充 `src/analysis/electronic/`（如 `OUTCAR` / `DOSCAR` / `EIGENVAL`）的目錄空間。
- **不可違反的架構鐵律**：
  1. **零新增 npm 套件**：維持既有 `package.json`。
  2. **既有領域與渲染層嚴格唯讀**：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/` **全數禁止修改**（不重構 `src/viewer/polyhedra.ts`；分析層獨立實作精確的週期性映像格層搜尋，避免視覺鍵結口徑與晶體化學口徑混淆）。
  3. **無頭純計算層紀律**：`src/analysis/` 嚴禁匯入 React、DOM API 或 Three.js，僅可引用 `src/core/types.ts`、`src/core/math.ts` 與 `src/core/elements.ts`。
  4. **設計系統與 i18n 紅線（依 `docs/DESIGN_SYSTEM.md`）**：
     - 零 `transition-all` / `transition: all`；零 `< 13px` 文字；零硬編碼 `slate/sky/emerald`；零嵌套圓角卡片與裝飾膠囊；維持 `ImportModal` 無 `accept=`。
     - **嚴禁在 UI 文案與元件中出現 em-dash（`—`）或前後帶空白的 en-dash（` – `）**（鍵結符號請使用連字號 `-`，例如 `Pb-Br`、`B-X-B'`，數值缺漏請用 `-` 或 `N/A`）。
     - 同步更新 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 並通過 `tests/i18n/i18n.test.ts`，術語須嚴格區分「鍵長（Bond Length：`B-X`、`A-X`）」與「最近鄰陽離子間距（Nearest-Neighbor Cation Distance：`A-B`、`B-B`、`A-A`）」。
- **分階段實作（Phase 1 → Phase 2 → Phase 3）**：
  - 每階段由 AI Studio 端開啟 Plan Mode 規劃、實作並完成全部驗證與靜態掃描後，再由本地 Agent 白名單回流至本地 `cell-studio` 倉庫原子提交。

---

## 2. Phase 1：無頭結構分析引擎與黃金基準測試（`src/analysis/structure/` + `tests/analysis/`）

建立純 TypeScript 分析模組，直接接收 `StructureState`（相容 `POSCAR`、`CONTCAR`、`CIF`、`XYZ` 匯入結構）：

### 2.1 `src/analysis/structure/types.ts`
- 定義完整輸入設定型別（`StructureAnalysisOptions`：手動 `formulaUnitsZ`、截斷模式 `cutoffMode: 'halide-fixed' | 'adaptive' | 'covalent'`、各元素對覆寫截斷半徑、共價縮放係數 `covalentScale`、手動 $A/B/X$ 位點指派與香農半徑覆寫值）與結構化輸出型別（`StructureAnalysisReport`、`BatchAnalysisRow`、`FormulaStep` 供透明展開）。
- 每個八面體與橋接角結果皆保留對應之結構 `atomIds`（供 Phase 2 3D 視口選取高亮）。

### 2.2 `src/analysis/structure/neighborSearch.ts`
- **動態格層週期性映像搜尋（Periodic Image Shell Search）**：
  - 禁止簡化為單層 MIC（Minimum Image Convention），必須正確支援 5 原子原胞（$a \approx 6.0\text{ \AA}$，截斷半徑 $> a/2$）以及三斜／六方晶胞。
  - 先將任意兩原子分數座標差 $\Delta\mathbf{f} = \mathbf{f}_j - \mathbf{f}_i$ 折回 $[-0.5, 0.5)$，並記錄折疊整數偏移。
  - 依三個晶面垂直間距 $h_1 = V / \|\mathbf{a}_2 \times \mathbf{a}_3\|$、$h_2 = V / \|\mathbf{a}_3 \times \mathbf{a}_1\|$、$h_3 = V / \|\mathbf{a}_1 \times \mathbf{a}_2\|$ 計算搜尋映像層數：
    $$N_i = \lceil R_{\text{cut}} / h_i + 0.5 \rceil$$
  - 掃描 $(n_1, n_2, n_3) \in [-N_1, N_1] \times [-N_2, N_2] \times [-N_3, N_3]$；僅當 `atomIndex === centerIndex && totalShift === [0, 0, 0]` 時排除自身，**不可僅依 `atomIndex` 排除**（確保 5 原子原胞中同一原子之週期映像能被正確計入鄰居與 $B\text{-}X\text{-}B'$ 橋接）。
  - 回傳依距離升序排列的鄰居清單，含目標 `atomId`、元素符號、距離（$\text{\AA}$）、相對位移向量 $\mathbf{r}_{ij}$（Cartesian）與完整映像偏移量 `imageShift: [number, number, number]`。

### 2.3 `src/analysis/structure/shannonRadii.ts` & `perovskiteTolerance.ts`
- **內建香農離子半徑表（Shannon 1976 標準配位數：A 位 CN=12、B 位 CN=6、X 位 CN=6）**：
  - **核心鹵化鉛鈣鈦礦離子**：
    - `A (CN=12)`：`Cs+ = 1.88`, `Rb+ = 1.72`, `K+ = 1.64`, `Na+ = 1.39`
    - `B (CN=6)`：`Pb2+ = 1.19`, `Sn2+ = 1.10`（可選口徑：`1.15` Travis 2016、`1.18`）, `Ge2+ = 0.73`, `Mn2+ = 0.83`（HS，預設，對應 `ISPIN=2`；可選口徑：`0.67` LS，對應 `ISPIN=1`）
    - `X (CN=6)`：`Cl- = 1.81`, `Br- = 1.96`, `I- = 2.20`
  - **擴充常見鈣鈦礦離子**：
    - `A (CN=12)`：`Ba2+ = 1.61`, `Sr2+ = 1.44`, `Ca2+ = 1.34`
    - `B (CN=6)`：`Ti4+ = 0.605`, `Zr4+ = 0.72`, `Sn4+ = 0.69`, `Mg2+ = 0.72`, `Zn2+ = 0.74`, `Cd2+ = 0.95`, `Bi3+ = 1.03`, `Sb3+ = 0.76`, `In3+ = 0.80`, `Ag+ = 1.15`
    - `X (CN=6)`：`F- = 1.33`, `O2- = 1.40`
  - 支援呼叫端針對任意元素切換替代口徑、單次覆寫數值，或手動指派未知元素的位點（`A / B / X / none`）與自訂半徑。
- **$ABX_3$ 自動偵測與加權容忍因子**：
  - 依內建離子位點表自動分類結構元素，檢查計量比是否符合 $N_A : N_B : N_X = 1 : 1 : 3$（支援 $A/B/X$ 任意位點摻雜，例如 $\text{Cs}_8\text{Pb}_7\text{Sn}_1\text{Br}_{24}$），並允許使用者手動覆寫位點指派。
  - 依各離子於該位點之原子分率計算加權有效半徑 $r_{A,\text{eff}}, r_{B,\text{eff}}, r_{X,\text{eff}}$，計算：
    $$t = \frac{r_{A,\text{eff}} + r_{X,\text{eff}}}{\sqrt{2}\,(r_{B,\text{eff}} + r_{X,\text{eff}})}, \qquad \mu = \frac{r_{B,\text{eff}}}{r_{X,\text{eff}}}$$
  - **禁止**以 DFT 鍵長比取代香農離子半徑。
  - 輸出完整代入明細字串（如 `r_B,eff = (7 × 1.19 + 1 × 1.10) / 8 = 1.1788 Å`）供前端透明展開。

### 2.4 `src/analysis/structure/latticeMetrics.ts`
- 計算晶格常數 $a, b, c$（$\text{\AA}$）、晶軸夾角 $\alpha, \beta, \gamma$（$^\circ$）、晶胞體積 $V = |\mathbf{a}_1 \cdot (\mathbf{a}_2 \times \mathbf{a}_3)|$（$\text{\AA}^3$）。
- **智慧化學式單位數 $Z$ 推算與偽立方邊長 $a_{\text{pc}}$**：
  - 若偵測到 $ABX_3$ 計量比（或手動指派滿足 $N_B > 0$ 且符合 $ABX_3$），預設 $Z = N_B$（避免 $\text{Cs}_8\text{Pb}_7\text{Sn}_1\text{Br}_{24}$ 取元素數最大公因數誤算出 $Z = 1$）；非 $ABX_3$ 結構才以所有元素數量的 GCD 推算 $Z$；一律支援手動指定正整數 $Z$。
  - 計算等效偽立方邊長 $a_{\text{pc}} = (V / Z)^{1/3}$。
- **跨結構基準對照（`compareLatticeToReference`）**：
  - 給定當前結構與參考結構（Reference），計算 $\Delta V = V_{\text{cur}} - V_{\text{ref}}$、$\Delta V / V_0 = (\Delta V / V_{\text{ref}}) \times 100\%$，以及 $\Delta a, \Delta b, \Delta c$、$\Delta a/a_0, \Delta b/b_0, \Delta c/c_0$ 與 $\Delta a_{\text{pc}}$（便於檢視四方各向異性鬆弛）。

### 2.5 `src/analysis/structure/bondAnalysis.ts`
- **兩層截斷距離預設策略**：
  1. **鹵化物鈣鈦礦固定預設（`halide-fixed`，偵測到 $ABX_3$ 且 $X$ 含 $\text{Cl/Br/I}$ 時預設啟用）**：
     - `B-X`: `3.8 Å`（預期 CN = `6`）
     - `A-X`: `4.9 Å`（預期 CN = `12`）
     - `A-B`: `5.8 Å`（預期 CN = `8`）
     - `B-B` / `A-A`: `6.5 Å`（預期 CN = `6`）
  2. **通用鈣鈦礦自適應模式（`adaptive`，偵測到非鹵化物 $ABX_3$ 如氧化物／氟化物時預設啟用，並可隨時手動切換）**：
     - `B-X`: $0.65 \times a_{\text{pc}}$、`A-X`: $0.83 \times a_{\text{pc}}$、`A-B`: $0.97 \times a_{\text{pc}}$、`B-B` / `A-A`: $1.12 \times a_{\text{pc}}$
  3. **非鈣鈦礦通用晶體回退（`covalent`，Layer 1 預設）**：
     - 讀取 `src/core/elements.ts` 共價半徑：$R_{\text{cut}}(i, j) = f_{\text{scale}} \cdot (r_{\text{cov}}(i) + r_{\text{cov}}(j))$，預設 $f_{\text{scale}} = 1.20$（可調區間 `1.00–1.50`）。
  - 任一模式下皆支援針對單一元素對手動覆寫截斷半徑。
- **成對統計與分層彙整**：
  - 依元素對分組計算：配對數、平均距離、最小值、最大值、標準差（母體標準差 $\sigma$）、平均配位數（CN），以及當平均 CN 偏離預期值（$| \text{CN}_{\text{avg}} - \text{CN}_{\text{expected}} | > 0.05$ 或非整數）時的異常警告旗標。
  - $ABX_3$ 模式下額外提供位點彙整群組（區分「主體鍵長」、「摻雜局部鍵長」與「位點全體平均」，例如 `Pb-Br` vs. `Sn-Br` vs. 全部 `B-X`），並標記群組類型為 `'bond'`（`B-X`, `A-X`）或 `'cation-distance'`（`A-B`, `B-B`, `A-A`）。

### 2.6 `src/analysis/structure/octahedralMetrics.ts`
- **八面體畸變量化（適用所有具 6 配位中心的多面體）**：
  - 針對每個 $B$ 位中心原子（或一般晶體中可指定之 6 配位中心），取其 $B\text{-}X$ 截斷內之配體鄰居：
    - 若配位數 $\text{CN} \neq 6$，標記 `valid: false` 並註記實際 CN（不可硬算產出無意義數值）。
    - 若 $\text{CN} = 6$：
      - **鍵長畸變指數（Bond Length Distortion Index, $D$）**：
        $$D = \frac{1}{6}\sum_{i=1}^{6}\frac{|l_i - l_{\text{avg}}|}{l_{\text{avg}}}$$
      - **鍵角變異數（Bond Angle Variance, $\sigma^2$）**：
        從 6 顆配體之 $\binom{6}{2} = 15$ 組夾角中，以確定性對位配對（將 6 顆配體分成 3 組互不重疊的對位配對，使 3 組夾角和最大化，對應約 $180^\circ$ 的 3 組 trans 夾角）剔除 3 組 trans 角，僅對其餘 12 組 cis 鄰位夾角 $\alpha_i$ 計算：
        $$\sigma^2 = \frac{1}{11}\sum_{i=1}^{12}(\alpha_i - 90^\circ)^2$$
      - 記錄每顆八面體的 `centerAtomId`、`ligandAtomIds`、平均鍵長、$D$、$\sigma^2$，以及全體平均／最大／最小與「主體 vs. 摻雜中心」分組彙整。
- **八面體傾斜角（Octahedral Tilting, $\phi$，$ABX_3$ 模式）**：
  - 搜尋每個 $X$ 原子於 $B\text{-}X$ 截斷內的兩個 $B$ 位鄰居（含不同週期映像，支援 5 原子原胞自映像橋接），計算橋接角 $\theta_{B\text{-}X\text{-}B'} \in [0^\circ, 180^\circ]$ 與傾斜角：
    $$\phi = \frac{180^\circ - \theta_{B\text{-}X\text{-}B'}}{2}$$
  - 依連接向量 $\mathbf{v} = \mathbf{r}_{B'} - \mathbf{r}_B$ 對三個單位晶軸 $\hat{\mathbf{a}}, \hat{\mathbf{b}}, \hat{\mathbf{c}}$ 的最大絕對投影分類為 `a` / `b` / `c` 三軸方向分布。
  - 若存在 $B$ 位或 $X$ 位摻雜（佔比少數者識別為摻雜物），額外拆分「摻雜第一近鄰橋接」與「遠離摻雜主體橋接」對比統計。
  - 每組橋接記錄 `bridgeAtomIds: [b1Id, xId, b2Id]` 供 3D 高亮聯動。

### 2.7 `src/analysis/structure/exportReport.ts` & `src/analysis/structure/index.ts` & `src/analysis/index.ts`
- 提供統一入口 `analyzeStructure(structure, referenceStructure, options)`。
- 提供純字串格式化函式：
  - `formatSingleReportMarkdown(report, locale)` / `formatSingleReportCsv(report)`
  - `formatBatchBenchmarkMarkdown(rows, referenceName, locale)` / `formatBatchBenchmarkCsv(rows, referenceName)`
- 輸出數值維持穩定科學精度（晶格／鍵長 `4` 位小數、百分比 `2` 位小數、$t/\mu$ `4` 位小數、$D$ 科學記號或 `5` 位小數、$\sigma^2/\phi$ `2` 位小數）。

### 2.8 Phase 1 單元測試（`tests/analysis/`）
- 新增 `tests/analysis/neighborSearch.test.ts`、`tests/analysis/perovskiteAnalysis.test.ts`、`tests/analysis/exportReport.test.ts`：
  - **5 原子理想立方 $\text{CsPbBr}_3$ 原胞**（$a = 6.00\text{ \AA}$）：驗證 $Z = 1$、$a_{\text{pc}} = 6.0000$、$\text{CN}(\text{Pb-Br}) = 6$（$3.0000\text{ \AA}$）、$\text{CN}(\text{Cs-Br}) = 12$（$4.2426\text{ \AA}$）、$\text{CN}(\text{Cs-Pb}) = 8$（$5.1962\text{ \AA}$）、$D = 0$、$\sigma^2 = 0$、$\phi = 0^\circ$、$t = (1.88 + 1.96) / (\sqrt{2}(1.19 + 1.96)) \approx 0.8620$、$\mu = 1.19 / 1.96 \approx 0.6071$。
  - **$2\times2\times2$ 摻雜超胞**（如 $\text{Cs}_8\text{Pb}_7\text{Sn}_1\text{Br}_{24}$ 與 $X$ 位 $\text{Cl}$ 四方畸變超胞）：驗證 $Z = 8$（非 GCD `1`）、$r_{B,\text{eff}} = (7\times 1.19 + 1\times 1.10)/8$、Sn 口徑切換（`1.10` vs `1.15`）、Mn HS/LS 切換（`0.83` vs `0.67`）、$\Delta V / V_0$ 與 $\Delta a, \Delta b, \Delta c$ 精準度（誤差 $< 10^{-6}$）、傾斜角 $\phi$ 在已知手工位移下與解析解完全吻合。
  - **氧化物鈣鈦礦 $\text{SrTiO}_3$（$a \approx 3.91\text{ \AA}$）**：驗證自動切換 `adaptive` 截斷不誤吃第二近鄰。
  - **三斜／六方與空位缺陷邊界**：驗證 `triclinic_perovskite.vasp`、`hexagonal_hcp.vasp` 鄰居搜尋正確，以及移除 1 顆 $\text{Br}$ 形成 5 配位空位時該八面體正確回傳 `valid: false` 不崩潰。

---

## 3. Phase 2：設置面板第 4 分頁「分析（Analysis）」與 3D 聯動（`InspectorPanel` + `AnalysisPanel` + `i18n`）

### 3.1 狀態管理 Hook（`src/hooks/useStructureAnalysis.ts`）
- 管理當前分頁之分析設定（`referenceTabId`、`formulaUnitsZ`、`cutoffMode`、自訂對截斷半徑、共價縮放係數、手動位點指派與香農半徑覆寫），並透過 `useMemo` 驅動 `analyzeStructure(...)`。
- 當使用者切換 `WorkspaceTab` 時，若 `referenceTabId` 指向已關閉的分頁則自動清除為 `null`；設定隨分頁或工作階段平滑運作不卡頓。

### 3.2 `InspectorPanel.tsx` 升級為 4 分頁
- 頂部分頁列擴充為 4 分頁：`檢視（Inspect）`、`顯示（Display）`、`對稱（Symmetry）`、`分析（Analysis）`（`grid-cols-4`）。
- 維持 M8.5 `useLiquidIndicator` 底部 `2px` 液態指示條與行動端 `useMagneticSheet` 三段抽屜；確保行動 `390px` 與桌面 `344px` 下 4 個分頁文字皆 `>= 13px`、單行不截斷不擠壓。
- **不改動**既有 `Inspect`、`Display`、`Symmetry` 三分頁內部功能與結構。

### 3.3 新增 `src/components/AnalysisPanel.tsx`
嚴格遵守 `docs/DESIGN_SYSTEM.md`（髮絲線 `SectionHeader` 分區、零嵌套圓角卡片、零裝飾膠囊、零 `< 13px`、零硬編碼色票、所有按鈕接 `Button` 原語與 `useTactilePress`）：
1. **來源檔案與頂部動作列**：
   - 清楚標示目前分析的檔案來源名稱（例如偵測到 `POSCAR` 時以溫和語意文字提醒可能為未弛豫初始結構，區別於 `CONTCAR`）。
   - 提供「開啟批次對照（Batch）」按鈕（Phase 2 先預留回呼按鈕或於 Phase 3 接線）與「複製 Markdown」／「匯出 CSV」快捷鈕。
2. **基準對照區（Reference Comparison）**：
   - 下拉選單選擇其他已開啟的 `WorkspaceTab` 作為 Reference（若僅 1 個分頁則顯示引導說明）。
   - 顯示 $\Delta V$、$\Delta V / V_0$（%）、$\Delta a, \Delta b, \Delta c$（含百分比）與 $\Delta a_{\text{pc}}$，並附可折疊公式明細。
3. **晶格與偽立方區（Lattice & Pseudocubic）**：
   - 顯示 $a, b, c, \alpha, \beta, \gamma, V, a_{\text{pc}}$（`tabular-nums` 等寬數字），提供 $Z$ 值手動微調輸入框（`inputMode="numeric"`，附「自動」重設鈕）。
4. **鈣鈦礦 $ABX_3$ 容忍因子區（偵測到 $ABX_3$ 時自動展開，否則提供手動開啟指派位點入口）**：
   - 顯示 $t$（Goldschmidt Tolerance Factor）與 $\mu$（Octahedral Factor）。
   - 內嵌精簡的「離子半徑與位點設定」折疊區：列出當前結構各元素的指派位點（`A / B / X / -`）、採用之香農半徑、一鍵切換替代口徑（如 $\text{Sn}^{2+}$ `1.10 / 1.15 / 1.18`、$\text{Mn}^{2+}$ `HS 0.83 / LS 0.67`）與數值覆寫輸入框（`inputMode="decimal"`）。
   - 提供可折疊「公式與代入明細」，逐步列出 $r_{A,\text{eff}}, r_{B,\text{eff}}, r_{X,\text{eff}}$ 權重算式與最終 $t, \mu$ 代入式。
5. **成對鍵長與配位數區（Pairwise Bonds & CN）**：
   - 頂部切換截斷模式（`SegmentedControl`：`鹵化物固定` / `自適應` / `共價半徑`），並支援針對單組元素對調整截斷半徑。
   - 清楚分區顯示「鍵長（Bond Length：`B-X`, `A-X`）」與「最近鄰陽離子間距（Nearest-Neighbor Distance：`A-B`, `B-B`, `A-A`）」，於 $ABX_3$ 摻雜結構同時呈現主體、摻雜局部與位點平均。
   - 若平均 CN 偏離預期值，以純色語意提示文字（非膠囊標籤）提醒檢查截斷半徑或空位缺陷。
6. **八面體畸變與傾斜角區（Octahedral Distortion & Tilting + 3D 聯動）**：
   - 彙整全體平均／最大之鍵長畸變指數 $D$、鍵角變異數 $\sigma^2$（$^\circ{}^2$）、橋接傾斜角 $\phi$（$^\circ$，附沿 $a/b/c$ 軸分布與「摻雜第一近鄰 vs. 遠端主體」對比）。
   - 提供可折疊「逐顆八面體明細」與「橋接鍵角明細」清單；**點擊任一列立即呼叫 `onSelectAtoms(atomIds)` 於 3D 畫布高亮該八面體（中心 + 6 配體）或該組 $B\text{-}X\text{-}B'$ 橋接原子**（含對應取消選取或再次點擊切換）。
   - 附可折疊公式定義（$D$, $\sigma^2$, $\phi$）。

### 3.4 雙語文案（`src/i18n/en.ts`、`src/i18n/zh-TW.ts`）
- 補齊 `Analysis` 分頁全部中英文鍵值，嚴格維持台灣物理材料術語一致性（鈣鈦礦、容忍因子、八面體因子、鍵長畸變指數、鍵角變異數、八面體傾斜角、偽立方邊長、最近鄰陽離子間距），通過 `tests/i18n/i18n.test.ts`。

---

## 4. Phase 3：跨分頁批次總表（Batch Benchmark Modal）、分頁上限擴充與文檔收尾

### 4.1 放寬工作區分頁上限（`src/hooks/workspaceTabs.ts`）
- 將 `MAX_WORKSPACE_TABS` 由 `8` 調整為 `12`，同步更新 `tests/hooks/workspaceTabs.test.ts` 對應斷言與文案上限（如有）。

### 4.2 新增 `src/components/BatchAnalysisModal.tsx`
- 基於現有 `ModalShell`（沿用 M8.5 `useModalMotion` 非對稱進退場與焦點陷阱）建立寬版對話框，由 `AnalysisPanel` 頂部「批次對照」按鈕開啟。
- **頂部控制列**：
  - 選擇統一的基準分頁（Reference Tab，預設優先選用當前 `AnalysisPanel` 的 Reference 或第一個分頁）。
  - 切換套用至全部樣品的截斷模式（`鹵化物固定` / `自適應` / `共價`）與香農半徑預設（繼承當前覆寫設定）。
  - 一鍵「複製 Markdown 表格」與「下載 CSV（`cellstudio-batch-analysis.csv`）」，點擊複製後提供簡短狀態回饋。
- **對照資料表**：
  - 涵蓋所有已開啟的 `WorkspaceTabs`；首欄固定（sticky left）顯示分頁名稱與檔案來源標記，其餘欄位支援平滑橫向捲動（`tabular-nums`，所有字號 `>= 13px`）：
    - `結構 / 來源`、`a / b / c (Å)`、`V (Å³)`、`ΔV / V₀ (%)`、`a_pc (Å)`、`t`、`μ`、`平均 B-X (Å)`、`平均 A-X (Å)`、`平均 φ (°)`、`平均 D`、`平均 σ² (°²)`。
  - 點擊任一資料列可快速切換至該分頁檢視 3D 結構與明細。
  - 基準分頁該列於 `ΔV / V₀` 顯示 `Ref (0.00%)`。

### 4.3 基準文檔同步（Phase 3 收尾由本地 Agent 執行）
- 更新 `docs/ARCHITECTURE.md`（補入 `src/analysis/structure/` 分層與唯讀依賴契約）。
- 更新 `docs/COMPONENTS.md`（補入 `AnalysisPanel`、`BatchAnalysisModal` 與 `InspectorPanel` 4 分頁說明）。
- 更新 `docs/DECISIONS.md`（補記 M9 決策：分析層獨立 Periodic Image Shell Search 不共用 `viewer/polyhedra.ts`、$ABX_3$ $Z$ 值推算避開 GCD 陷阱、兩層截斷策略、Shannon 預設表與口徑覆寫、分頁上限擴至 12）。
- 更新 `PROJECT_STATE.md`（標記 M9 完成與最新測試數）。

---

## 5. 驗收標準（AI Studio 端執行）
1. **建置與測試**：`npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過，包含新增 `tests/analysis/*.test.ts`、`tests/hooks/workspaceTabs.test.ts` 與 `tests/i18n/i18n.test.ts`。
2. **靜態紅線掃描**：`docs/DESIGN_SYSTEM.md` 全部 6 項掃描皆為 **0 筆命中**（特別檢查零 `< 13px`、零 `transition-all`、零硬編碼色票、零 em-dash）。
3. **隔離驗證**：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/` 全數零異動；`package.json` 零新增依賴。
4. **互動與實機視口檢查**：
   - 手機 `390×844`（半高／全高抽屜）與桌面 `1280×720` 下，`InspectorPanel` 4 分頁液態指示條滑動流暢、文字單行無擠壓。
   - 開啟 2 個以上分頁可正確計算 $\Delta V / V_0$ 與軸向鬆弛；調整 $\text{Sn}^{2+}$ / $\text{Mn}^{2+}$ 口徑或手動覆寫 $Z$ 值，指標與公式明細即時更新。
   - 點擊八面體或橋接角明細可於 3D 畫布正確高亮對應原子。
   - 開啟 `BatchAnalysisModal` 橫向捲動順暢、首欄固定不遮字，Markdown 與 CSV 匯出欄位完整無亂碼。
