# CellStudio — M1 無頭核心引擎開發規格書（Headless Core Engine）

## 1. 專案定位與協作協定
- **專案名稱**：CellStudio（Repo：`cell-studio`）
- **M1 目標**：建置零 UI、零瀏覽器/DOM 依賴的純 TypeScript 晶體結構核心引擎，負責 VASP `POSCAR` / `CONTCAR` 讀寫、晶格數學運算、結構編輯與自動化單元測試。
- **AI Studio 執行規範**：
  1. 先進入 **Plan Mode**，列出預計建立的檔案清單、關鍵演算法決策（特別是列向量慣例與非正交晶胞最小影像搜尋）與測試策略，確認無誤後再實作。
  2. 輸出程式碼時，提供完整檔案內容或明確檔案路徑的變更，不省略關鍵邏輯。
  3. 所有核心函式必須為 **純函式（Pure Functions）** 且遵守資料不可變性（Immutability），嚴禁直接修改傳入的 `StructureState`。
  4. **禁止**在 M1 引入 React、Three.js 或任何 DOM/WebGL API。

---

## 2. 技術棧與目錄結構
- **Runtime / Toolchain**：Node.js (LTS)、TypeScript (`strict: true`)、Vite、Vitest。
- **目錄規劃**（預留未來 M2+ UI 層擴充空間）：

```text
cell-studio/
├── docs/
│   └── M1_SPEC.md
├── src/
│   └── core/
│       ├── types.ts           # 核心不可變資料結構定義
│       ├── elements.ts        # 週期表常數（原子序、共價半徑、元素符號正規化）
│       ├── math.ts            # 3x3 矩陣運算、座標轉換、MIC 距離與鄰居搜尋
│       ├── poscarParser.ts    # POSCAR / CONTCAR 解析器
│       ├── poscarWriter.ts    # POSCAR 匯出器
│       ├── operations.ts      # 結構編輯（擴胞、置換、刪除、新增、Wrap、固定旗標）
│       └── index.ts           # 統一匯出入口
├── tests/
│   └── core/
│       ├── fixtures/          # 各種邊界條件 POSCAR / CONTCAR 測試樣本
│       ├── math.test.ts
│       ├── poscar.test.ts
│       └── operations.test.ts
├── package.json
└── tsconfig.json
```

---

## 3. 核心數學慣例（嚴禁混淆）
本專案全面採用 **VASP 列向量慣例（Row-Vector Convention）**：
1. 晶格矩陣 $\mathbf{A}$ 為 $3 \times 3$ 矩陣，三個列向量（Rows）分別代表晶格向量 $\mathbf{a}_1, \mathbf{a}_2, \mathbf{a}_3$（單位：Å）：
   $$\mathbf{A} = \begin{bmatrix} a_{1x} & a_{1y} & a_{1z} \\ a_{2x} & a_{2y} & a_{2z} \\ a_{3x} & a_{3y} & a_{3z} \end{bmatrix}$$
2. 分數座標（Fractional / Direct Coordinates）$\mathbf{f} = [f_1, f_2, f_3]$ 與笛卡兒座標（Cartesian Coordinates）$\mathbf{r} = [x, y, z]$ 換算：
   $$\mathbf{r} = \mathbf{f} \mathbf{A}, \qquad \mathbf{f} = \mathbf{r} \mathbf{A}^{-1}$$
3. 晶胞體積：$V = \det(\mathbf{A})$。若 $\det(\mathbf{A}) < 0$，代表左手系（Left-handed），必須發出警告。
4. 擴胞變換矩陣 $\mathbf{P}$（$3 \times 3$ 整數矩陣，且 $\det(\mathbf{P}) > 0$）：
   - 新晶格：$\mathbf{A}' = \mathbf{P} \mathbf{A}$
   - 新晶胞倍率：$M = \det(\mathbf{P})$（總原子數為 $M \times N$）

---

## 4. 核心不可變資料結構（`src/core/types.ts`）

```ts
export type Vec3 = readonly [number, number, number];
export type Mat3 = readonly [Vec3, Vec3, Vec3]; // Row vectors: [a1, a2, a3]

export interface SelectiveDynamicsFlags {
  readonly x: boolean;
  readonly y: boolean;
  readonly z: boolean;
}

export interface AtomSite {
  readonly id: string;                           // 穩定唯一識別碼（供未來 UI 選取與 Undo/Redo 追蹤）
  readonly element: string;                      // 正規化標準元素符號（如 "Pb", "Cs"）
  readonly rawLabel: string;                     // 保留原始標籤（如 "Pb_d", "Cs_sv" 或 "X1"）
  readonly frac: Vec3;                           // 分數座標（原樣保留，允許超出 [0, 1)）
  readonly selectiveDynamics?: SelectiveDynamicsFlags;
}

export interface ParseWarning {
  readonly code:
    | 'VASP4_NO_SPECIES'
    | 'LEFT_HANDED_LATTICE'
    | 'NON_CONSECUTIVE_SPECIES'
    | 'COMMENT_TRUNCATED'
    | 'NEGATIVE_VOLUME_SCALING'
    | 'VELOCITY_BLOCK_STRIPPED';
  readonly message: string;
}

export interface StructureState {
  readonly comment: string;                      // POSCAR 第 1 行註解
  readonly lattice: Mat3;                        // 已套用縮放因子後的實際晶格向量（單位：Å）
  readonly atoms: readonly AtomSite[];           // 原子陣列（順序對應 POSCAR）
  readonly hasSelectiveDynamics: boolean;        // 是否啟用 Selective dynamics
  readonly originalCoordMode: 'Direct' | 'Cartesian';
  readonly warnings: readonly ParseWarning[];
}

export interface ExportOptions {
  readonly coordMode?: 'Direct' | 'Cartesian';   // 預設 'Direct'
  readonly mergeSpecies?: boolean;               // 預設 true（合併同元素為連續區塊）
  readonly precision?: number;                   // 預設 12（範圍 10–16）
  readonly includeSelectiveDynamics?: boolean;   // 預設依 state.hasSelectiveDynamics 決定
}

export interface ExportResult {
  readonly content: string;                      // 僅含 Unix LF (\n)，無 BOM
  readonly speciesOrder: readonly string[];      // 匯出後的元素順序（供提醒核對 POTCAR）
  readonly speciesCounts: readonly number[];
  readonly speciesOrderChanged: boolean;         // 與原始狀態相比，元素分組/順序是否異動
}
```

---

## 5. 各模組詳細規格

### 5.1 `elements.ts`
- 內建週期表 Z = 1–118（標準元素符號、原子序、標準共價半徑 Covalent Radius）。
- 提供 `normalizeElementSymbol(raw: string): { element: string; isKnown: boolean }`：
  - 能從 `Pb_d`、`Cs_sv`、`O_s`、`Fe1` 等帶 POTCAR 後綴或編號的字串正確抽離標準元素符號（`Pb`, `Cs`, `O`, `Fe`）。
  - 無法識別時回傳 `{ element: raw, isKnown: false }`（例如 VASP 4 暫代符號 `X1`）。

### 5.2 `math.ts`
- `det3(m: Mat3): number`、`inv3(m: Mat3): Mat3`（奇異矩陣須拋出明確錯誤）、`mulMat3(a: Mat3, b: Mat3): Mat3`。
- `fracToCart(frac: Vec3, lattice: Mat3): Vec3` 與 `cartToFrac(cart: Vec3, lattice: Mat3): Vec3`。
- `wrapFrac(frac: Vec3, eps = 1e-12): Vec3`：將座標映回 $[0, 1)$，並處理接近 `1.0`（如 `1 - 1e-13`）與 `-0` 的浮點誤差。
- **非正交晶胞最小影像慣例（Minimum Image Convention, MIC）**：
  - `micDistance(f1: Vec3, f2: Vec3, lattice: Mat3): { distance: number; imageShift: Vec3; deltaCart: Vec3 }`
  - **禁止**只做 `df - Math.round(df)`（在斜晶/六方/三斜晶胞會算錯）。必須先將 $\Delta \mathbf{f}$ 歸一至 $[-0.5, 0.5)$，再遍歷至少 27 個鄰近週期影像 $n_1, n_2, n_3 \in \{-1, 0, 1\}$ 取歐氏距離最小值。
- `findNeighbors(state: StructureState, atomIndex: number, cutoff: number): NeighborResult[]`：
  - 支援跨週期性邊界搜尋（包含截斷半徑大於半個晶胞時，同一原子來自不同週期影像的配位）。

### 5.3 `poscarParser.ts`（強制涵蓋以下所有 Edge Cases）
1. **編碼與空白**：相容 `CRLF`/`LF`、UTF-8 BOM、多空白與 Tab 混用。
2. **第 2 行縮放因子（Scaling Factor）三種合法型態**：
   - 單一正數 $s > 0$：縮放晶格與 Cartesian 座標。
   - 單一負數 $s < 0$：視為目標體積 $|s|$，計算 $V_0 = |\det(\mathbf{M})|$ 與 $s_{\text{eff}} = (|s| / V_0)^{1/3}$，並記錄 `NEGATIVE_VOLUME_SCALING` 警告。
   - 三個正數 $s_x, s_y, s_z$：分別縮放三軸分量。
3. **數值格式**：相容科學記號與 Fortran 雙精度寫法（`1.23E-05`、`1.23D-05`、`1.23d+02`）。
4. **左手系偵測**：若 $\det(\mathbf{A}) < 0$，記錄 `LEFT_HANDED_LATTICE` 警告（不靜默修正）。
5. **VASP 4 / 5+ 自動判別**：
   - 檢查第 6 行所有 token 是否皆為正整數。若是，判為 VASP 4，自動產生暫代符號 `X1, X2...` 並記錄 `VASP4_NO_SPECIES` 警告。
6. **非連續重複元素**：若元素行如 `Cs Pb Sn Pb Br`，**讀取時禁止自動合併**，須保留原順序與索引，並記錄 `NON_CONSECUTIVE_SPECIES` 警告。
7. **Selective dynamics**：僅檢查該行首個非空白字元是否為 `S` 或 `s`。解析座標行時忽略第 3 數值（或第 3 個 `T`/`F` 旗標）之後的任何行尾註解（如 `! Pb1`、`# site`）。
8. **座標模式**：僅檢查首個非空白字元：`C`/`c`/`K`/`k` 為 Cartesian（須乘縮放因子），**其餘皆為 Direct**（不乘縮放因子）。
9. **CONTCAR 尾端區塊截斷**：
   - 精準讀滿總原子數 $N = \sum n_i$ 行座標後立即停止讀取原子，正確識別並安全忽略後方的：
     - `Lattice velocities and vectors`（`L`/`l` 開頭，8 行）
     - 離子速度區塊（空行或 `D`/`C` 開頭之 $N$ 行）
     - Predictor-Corrector 續算區塊
10. **越界分數座標**：原樣保留（如 `-0.00012`、`1.00045`），不自動 Wrap。

### 5.4 `poscarWriter.ts`（強制涵蓋以下所有規則）
1. **元素重組與提示**：
   - `mergeSpecies: true`（預設）：依首次出現順序將相同 `element`（或 `rawLabel`）合併為連續區塊並重算數量；若與輸入順序不同，設定 `speciesOrderChanged: true`。
   - `mergeSpecies: false`：保留現有陣列順序，僅壓縮相鄰的相同元素。
2. **縮放因子正規化**：第 2 行固定輸出 `1.0000000000000000`，第 3–5 行直接寫入實際晶格向量。
3. **精度與負零清理**：依 `precision`（預設 12 位小數）對齊輸出，將 `-0.000000000000` 正規化為 `0.000000000000`。
4. **Selective dynamics 完整性**：若輸出含 `Selective dynamics` 行，**每一顆**原子都必須補齊 3 個 `T`/`F` 旗標（未設定者預設為 `T T T`）。
5. **跨平台安全輸出**：一律使用 Unix `LF` (`\n`)，無 BOM，不輸出 CONTCAR 速度與 Predictor-Corrector 區塊。

### 5.5 `operations.ts`（純函式結構編輯）
所有函式皆接收 `StructureState` 並回傳新的 `StructureState`：
- `substituteAtoms(state, indices: number[], newElement: string)`: 置換指定索引原子的 `element` 與 `rawLabel`（保留座標與 `selectiveDynamics`）。
- `deleteAtoms(state, indices: number[])`: 移除指定原子（建立空位 Vacancy）。
- `addAtom(state, params: { element: string; frac: Vec3; selectiveDynamics?: SelectiveDynamicsFlags })`: 新增間隙原子（Interstitial）。
- `setAtomPosition(state, index: number, coord: Vec3, mode: 'Direct' | 'Cartesian')`: 修改單一原子座標。
- `setSelectiveDynamics(state, indices: number[], flags: SelectiveDynamicsFlags)`: 批次設定固定旗標，並自動將 `hasSelectiveDynamics` 設為 `true`。
- `wrapCoordinates(state)`: 將所有原子分數座標歸一至 $[0, 1)$。
- `makeSupercell(state, P: Mat3)`:
  - 驗證 $\mathbf{P}$ 所有元素皆為整數且 $\det(\mathbf{P}) > 0$。
  - 支援對角擴胞（如 `[[2,0,0],[0,2,0],[0,0,2]]`）與一般非對角整數變換矩陣（如 $\sqrt{2} \times \sqrt{2} \times 2$ 旋轉超胞）。
  - 使用包圍盒（Bounding Box）搜尋所有落在目標超胞內的整數平移向量 $\mathbf{n}$，以分數座標轉換 $\mathbf{f}' = (\mathbf{f} + \mathbf{n}) \mathbf{P}^{-1} \pmod 1$ 生成原子，並以容差（預設 `1e-5`）去重，確保最終原子數嚴格等於 $\det(\mathbf{P}) \times N$。
  - 保留原原子的 `selectiveDynamics` 旗標，並為每個新原子產生唯一 `id`。

---

## 6. 自動化驗收標準（Vitest 必測清單）
所有測試透過 `npm test` 執行並須 100% 通過：

1. **POSCAR/CONTCAR 解析測試**：
   - 標準 VASP 5 Direct 與 Cartesian（含正縮放、負體積縮放、三軸獨立縮放）。
   - VASP 4 無元素行（觸發 `VASP4_NO_SPECIES` 並正確賦予 `X1, X2`）。
   - 含 `Selective dynamics` + 行尾註解（`! atom_1`）+ `CRLF` 換行 + BOM + Fortran `D` 科學記號。
   - 含非連續重複元素（`Cs Pb Sn Pb Br`）與 POTCAR 後綴（`Pb_d`, `Cs_sv`）。
   - 含完整 CONTCAR 尾端（`Lattice velocities` + 離子速度 + Predictor-Corrector）能正確截斷且原子數無誤。
   - 左手系晶胞（$\det(\mathbf{A}) < 0$）能正確觸發 `LEFT_HANDED_LATTICE` 警告。
2. **Round-trip 一致性測試**：
   - `parse(write(parse(raw)))` 後，晶格向量與所有原子笛卡兒座標誤差必須小於 $10^{-10}$ Å。
3. **非正交 MIC 與鄰居測試**：
   - 以六方晶格（$\gamma = 120^\circ$）與畸變鈣鈦礦（正交/三斜）驗證跨邊界鍵長與已知解析解誤差小於 $10^{-6}$ Å。
4. **結構編輯與擴胞測試**：
   - 置換單一原子後匯出：`mergeSpecies: true` 時正確合併並回報 `speciesOrderChanged: true`；`mergeSpecies: false` 時保持原位。
   - 對角擴胞（$2 \times 2 \times 2$）與非對角旋轉擴胞（如 $\begin{bmatrix}1 & 1 & 0 \\ -1 & 1 & 0 \\ 0 & 0 & 2\end{bmatrix}$）：驗證新體積 $= \det(\mathbf{P}) \cdot V_0$、總原子數 $= \det(\mathbf{P}) \cdot N$、且所有最近鄰鍵長與原晶胞完全一致（誤差 $< 10^{-6}$ Å）。
