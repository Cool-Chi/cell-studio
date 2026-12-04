# CellStudio — M6 密勒指數晶面、表面切層與 3D 向量場開發規格書（Lattice Planes, Slab Builder & Vector Overlay）

## 1. 里程碑目標與嚴格邊界
- **M6 目標**：在既有 M1–M5 架構之上，補齊表面／介面建模與磁矩／弛豫位移視覺化三大進階研究工具，並將已達 ~60 KB 的 `CrystalViewport.ts` 拆分為獨立渲染圖層模組，為後續 M7 UI 重構奠定可維護的渲染層結構。
- **本階段涵蓋範圍（In-Scope）**：
  1. **密勒指數晶面（`(hkl)` Lattice Planes）**：輸入 `(h, k, l)` 與原點距離，計算晶面與晶胞 12 條稜邊之交點、排序為凸多邊形（3–6 邊形）、輸出晶面間距 $d_{hkl}$（Å），並於 3D 視口繪製多組半透明參考晶面與外框。
  2. **表面切層建模器（Slab Builder）**：指定 `(h, k, l)`、表面層數、終止面位移（Termination Shift）、真空層厚度（Vacuum Layer, Å）與底層固定規則，自動計算最小表面超胞（含 2D 高斯晶格約化）、旋轉對齊晶面法線至 $+z$ 軸、生成真空層與 `Selective dynamics` (`F F F`)，並以可 Undo 編輯步驟套用至 `EditorState`。
  3. **3D 原子向量疊加（Vector Overlay）**：支援每顆原子的 3D 向量（支援 VASP `MAGMOM` 壓縮語法、三欄純文字貼上、以及雙結構弛豫位移差 Relaxation Diff），以雙 `InstancedMesh`（箭桿圓柱＋箭頭圓錐）高效能渲染。
  4. **渲染層模組化瘦身**：將既有多面體渲染自 `CrystalViewport.ts` 抽離為 `PolyhedraLayer.ts`，並新增 `LatticePlaneLayer.ts` 與 `VectorFieldLayer.ts`，三者皆完整支援 `captureSnapshot` 高解析出圖與 `dispose()` 資源釋放。
- **明確排除範圍（Out-of-Scope，嚴禁在 M6 實作）**：
  - 全面 UI 視覺改版、`gemini-frontend-design` 設計系統導入與 `App.tsx` 大規模 Hooks 拆解（全部屬於 **M7**；M6 僅以現有英文介面風格做最小功能整合）。
  - 異質接面自動晶格匹配（Heterostructure Lattice Matching）或分子自動吸附擺放引擎。
  - `CHGCAR` / `LOCPOT` 三維等值面渲染。
  - 修改 `src/core/` 內任何檔案或公開簽章（**M1 `src/core/` 維持嚴格唯讀**）。
- **AI Studio 執行規範**：
  1. 本階段分為 **Phase 1（純 TS 演算法與單元測試：`latticePlane.ts`、`vectorField.ts`、`slabBuilder.ts` + `tests/`）→ 審核回流 → Phase 2（`src/renderer/` 圖層拆分與新增 + 最小 UI 整合）**。
  2. 先進入 **Plan Mode**，列出檔案清單、高斯晶格約化／剛體旋轉與渲染圖層介面設計，待確認後再實作。
  3. **嚴格隔離邊界**：`src/core/`、`src/io/`、`src/viewer/`、`src/editor/` 嚴禁匯入 `three`、`react`、DOM API、`node:*` 或 WASM。所有既有 M1–M5 測試必須維持 100% 通過。

---

## 2. 架構分層與目錄規劃

```text
cell-studio/
├── docs/
│   ├── M1_SPEC.md ... M5_SPEC.md
│   └── M6_SPEC.md
├── src/
│   ├── core/                        # [M1 嚴格唯讀] 無頭核心引擎
│   ├── io/                          # [M5 擴充] ProjectArchiveV1 選填向後相容保存 latticePlanes / vectorOverlay
│   ├── viewer/
│   │   ├── types.ts                 # [M6 擴充] LatticePlaneRule, RenderLatticePlanesData, VectorOverlaySettings, RenderVectorFieldData
│   │   ├── latticePlane.ts          # [M6 新增] (hkl) 交點求解、d_hkl 計算與 CCW 凸多邊形排序（純 TS）
│   │   ├── vectorField.ts           # [M6 新增] MAGMOM 讀寫、三欄文字解析、雙結構 MIC 位移差與向量投影（純 TS）
│   │   ├── sceneBuilder.ts          # [M6 擴充] 整合 latticePlanes 與 vectorField 資料產出
│   │   └── index.ts
│   ├── editor/
│   │   ├── slabBuilder.ts           # [M6 新增] (hkl) 表面切層、2D 高斯約化、SO(3) 對齊 +z、終止面與真空層（純 TS）
│   │   └── index.ts
│   ├── renderer/
│   │   ├── CrystalViewport.ts       # [M6 瘦身] 主協調器（相機、燈光、原子/鍵、拾取、截圖合成）
│   │   ├── PolyhedraLayer.ts        # [M6 抽離] 自 CrystalViewport 抽離雙通道半透明多面體圖層
│   │   ├── LatticePlaneLayer.ts     # [M6 新增] 半透明 (hkl) 晶面多邊形＋邊框線渲染圖層
│   │   ├── VectorFieldLayer.ts      # [M6 新增] 雙 InstancedMesh（箭桿＋箭頭）3D 向量場圖層
│   │   └── index.ts
│   ├── components/
│   │   ├── ControlPanel.tsx         # [M6 擴充] 掛載 LatticePlaneSection 與 VectorOverlaySection
│   │   ├── LatticePlaneSection.tsx  # [M6 新增] (hkl) 晶面清單、d 偏移、d_hkl 顯示、配色與透明度
│   │   ├── VectorOverlaySection.tsx # [M6 新增] MAGMOM/文字輸入、雙結構弛豫位移差比較、縮放與著色模式
│   │   ├── SlabBuilderModal.tsx     # [M6 新增] 互動式表面切層對話框（層數、終止面、真空層、底層固定、預覽）
│   │   ├── EditorToolbar.tsx        # [M6 擴充] 新增 Slab Builder 入口按鈕
│   │   └── ViewportCanvas.tsx       # [M6 擴充] 同步晶面與向量純樣式參數至 CrystalViewport
│   └── App.tsx                      # [M6 擴充] 串接 SlabBuilder、晶面與向量狀態（useMemo 隔離純樣式欄位）
└── tests/
    ├── viewer/
    │   ├── latticePlane.test.ts     # [M6 新增]
    │   └── vectorField.test.ts      # [M6 新增]
    └── editor/
        └── slabBuilder.test.ts      # [M6 新增]
```

---

## 3. 密勒指數晶面純幾何引擎規格（`src/viewer/latticePlane.ts`）

此層**嚴禁**匯入 `three`、`react` 或 DOM API。

### 3.1 型別定義（`src/viewer/types.ts`）

```ts
export interface LatticePlaneRule {
  readonly id: string;
  readonly h: number;             // 整數密勒指數
  readonly k: number;
  readonly l: number;
  readonly offset: number;        // 平面方程 h*f1 + k*f2 + l*f3 = offset（單位：d_hkl 倍數，預設 1.0）
  readonly colorHex: string;      // 預設 '#38BDF8'
  readonly opacity: number;       // 預設 0.35（範圍 0.05–0.9）
  readonly showBorder: boolean;   // 預設 true
  readonly enabled: boolean;
}

export interface RenderLatticePlane {
  readonly id: string;
  readonly hkl: readonly [number, number, number];
  readonly offset: number;
  readonly dSpacing: number;      // 晶面間距 d_hkl (Å)
  readonly distanceAngstrom: number; // 原點至晶面垂直距離 |offset| * d_hkl (Å)
  readonly colorHex: string;
  readonly opacity: number;
  readonly showBorder: boolean;
  readonly vertices: readonly Vec3[]; // 依外向法線逆時針 (CCW) 排序之 3–6 個笛卡兒頂點 (Å)
  readonly normal: Vec3;              // 單位法向量（笛卡兒）
}

export interface RenderLatticePlanesData {
  readonly planes: readonly RenderLatticePlane[];
}
```

### 3.2 數學與演算法規範
1. **無效輸入防呆**：若 $h = k = l = 0$ 或三者非有限整數，安全略過不產生平面（不拋錯）。
2. **倒晶格法向量與 $d_{hkl}$**：
   - 在 VASP 列向量慣例 $\mathbf{r} = \mathbf{f}\mathbf{A}$ 下，分數空間平面 $h f_1 + k f_2 + l f_3 = c$ 之笛卡兒法向量為：
     $$\mathbf{g}_{hkl} = [h, k, l] (\mathbf{A}^{-1})^T$$
   - 晶面間距 $d_{hkl} = 1 / \Vert{}\mathbf{g}_{hkl}\Vert{}$（Å），單位法向量 $\hat{\mathbf{n}} = \mathbf{g}_{hkl} / \Vert{}\mathbf{g}_{hkl}\Vert{}$。
3. **與晶胞 12 條稜邊求交**：
   - 遍歷單位立方體 $[0, 1]^3$ 的 12 條邊 $(\mathbf{p}_0, \mathbf{p}_1)$，求解 $\mathbf{h} \cdot (\mathbf{p}_0 + t(\mathbf{p}_1 - \mathbf{p}_0)) = \text{offset}$。
   - 若交點參數 $t \in [-10^{-9}, 1 + 10^{-9}]$（鉗制至 $[0, 1]$），計算交點分數座標；若整條邊皆落於平面上，納入兩端點。
   - 以分數距離容差 `1e-6` 去重頂點。若去重後頂點數 $< 3$（平面未與晶胞內部相交或僅切於單點／單稜），安全略過該平面。
4. **CCW 凸多邊形排序**：
   - 將所有交點透過 `fracToCart` 轉為笛卡兒座標，以質心 $\mathbf{c}$ 與與 $\hat{\mathbf{n}}$ 正交的單位基底 $(\mathbf{u}, \mathbf{v})$（滿足 $\mathbf{u} \times \mathbf{v} = \hat{\mathbf{n}}$）計算極角 $\theta_i = \operatorname{atan2}((\mathbf{v}_i - \mathbf{c})\cdot\mathbf{v},\; (\mathbf{v}_i - \mathbf{c})\cdot\mathbf{u})$，依 $\theta_i$ 升序排列。
5. **合法 `offset` 範圍輔助函式**：
   - 提供 `getPlaneOffsetRange(h, k, l): { min: number; max: number }`：$\min = \min(h,0)+\min(k,0)+\min(l,0)$、$\max = \max(h,0)+\max(k,0)+\max(l,0)$，讓 UI 滑桿精準限制在與晶胞相交的有效區間內（例如 `(-1, 1, 0)` 有效區間為 `[-1, 1]`，`(1, 1, 1)` 為 `[0, 3]`）。

---

## 4. 表面切層引擎規格（`src/editor/slabBuilder.ts`）

此層**嚴禁**匯入 `three`、`react` 或 DOM API，且必須呼叫 M1 `src/core/operations.ts`（`makeSupercell`、`setSelectiveDynamics`、`wrapCoordinates`）與 `src/core/math.ts`。

### 4.1 型別定義

```ts
export type SlabFixBottomMode = 'none' | 'layers-fraction' | 'thickness-angstrom';

export interface SlabTerminationCandidate {
  readonly index: number;
  readonly shift: number;           // 建議套用的分數位移（位於層間最大間隙中點）
  readonly topLayerElements: readonly string[]; // 該切口最頂層原子元素組成
  readonly gapAngstrom: number;     // 切口處之層間距（Å）
}

export interface SlabBuildParams {
  readonly hkl: readonly [number, number, number];
  readonly layers: number;          // 沿表面法線重複層數（正整數，預設 3）
  readonly vacuumAngstrom: number;  // 真空層總厚度（Å，預設 15.0，可為 0）
  readonly terminationShift: number;// 切口分數位移 ∈ [0, 1)（預設 0）
  readonly orthogonalizeC: boolean; // 預設 true（將面外向量盡量對齊表面法線）
  readonly centerSlab: boolean;     // 預設 true（將 Slab 置中於 c 軸 0.5 處）
  readonly fixBottomMode: SlabFixBottomMode; // 預設 'none'
  readonly fixBottomValue: number;  // fraction 時 ∈ [0, 1]（如 0.5）；thickness 時單位 Å
}

export interface SlabBuildResult {
  readonly structure: StructureState;
  readonly transformMatrix: Mat3;   // 所採用的 3×3 整數表面基變換矩陣 P
  readonly dSpacing: number;        // 單層 d_hkl (Å)
  readonly slabThicknessAngstrom: number;
  readonly totalHeightAngstrom: number;
  readonly surfaceAreaAngstrom2: number;
  readonly fixedAtomCount: number;
}
```

### 4.2 確定性切層演算法步驟
1. **約分密勒指數**：驗證 $(h, k, l)$ 皆為整數且非 $(0, 0, 0)$，同除 $g = \gcd(\vert{}h\vert{}, \vert{}k\vert{}, \vert{}l\vert{})$ 得互質整數向量 $\mathbf{h} = (h', k', l')$。
2. **求面內雙整數基向量 $\mathbf{u}_1, \mathbf{u}_2 \in \mathbb{Z}^3$**（滿足 $\mathbf{h} \cdot \mathbf{u}_1 = \mathbf{h} \cdot \mathbf{u}_2 = 0$）：
   - 依 $(h', k', l')$ 非零個數分情況處理（1 個非零如 `(001)` 直接取另兩軸；2 個非零如 `(110)` 取零軸與 `(-k', h', 0)`；3 個非零如 `(111)` 利用擴展歐幾里得演算法求原始子格基底）。
3. **2D 高斯晶格約化（Gauss Lattice Reduction）**：
   - 於笛卡兒空間對 $(\mathbf{v}_1, \mathbf{v}_2) = (\mathbf{u}_1\mathbf{A}, \mathbf{u}_2\mathbf{A})$ 執行疊代約化：
     - 若 $\Vert{}\mathbf{v}_2\Vert{} < \Vert{}\mathbf{v}_1\Vert{}$ 交換；計算整數 $m = \operatorname{round}(\frac{\mathbf{v}_1 \cdot \mathbf{v}_2}{\Vert{}\mathbf{v}_1\Vert{}^2})$，更新 $\mathbf{u}_2 \leftarrow \mathbf{u}_2 - m\mathbf{u}_1$ 直到 $m = 0$。
   - 確保約化後表面晶胞面積最小且夾角最接近 $90^\circ$（$\gamma' \in [60^\circ, 120^\circ]$）。
4. **求最小面外整數向量 $\mathbf{u}_3 \in \mathbb{Z}^3$**：
   - 利用擴展歐幾里得演算法求解 Bézout 方程 $h' u_{3x} + k' u_{3y} + l' u_{3z} = 1$（保證基底單層厚度等於 $d_{h'k'l'}$）。
   - 檢驗右手性：若 $\det([\mathbf{u}_1; \mathbf{u}_2; \mathbf{u}_3]) < 0$，交換 $\mathbf{u}_1 \leftrightarrow \mathbf{u}_2$ 使 $\det(\mathbf{P}) > 0$（嚴格維持體積最小且右手系）。
   - 若 `orthogonalizeC === true`：在保持 $\mathbf{h} \cdot \mathbf{u}_3 = 1$ 與 $\det(\mathbf{P})$ 不變的前提下，求解最佳整數組合 $\mathbf{u}_3' = \mathbf{u}_3 + m_1 \mathbf{u}_1 + m_2 \mathbf{u}_2$ 以最小化 $\mathbf{u}_3'\mathbf{A}$ 在表面面內的水平投影長度。
5. **生成定向晶胞並剛體旋轉對齊 $+z$**：
   - 呼叫 M1 `makeSupercell(state, P)` 生成單層定向晶胞。
   - 計算剛體旋轉矩陣 $\mathbf{R} \in SO(3)$（$\det(\mathbf{R}) = +1$）：
     - $\hat{\mathbf{e}}_1 = \mathbf{a}_1' / \Vert{}\mathbf{a}_1'\Vert{}$（對齊 $+x$）
     - $\hat{\mathbf{e}}_3 = (\mathbf{a}_1' \times \mathbf{a}_2') / \Vert{}\mathbf{a}_1' \times \mathbf{a}_2'\Vert{}$（表面法線嚴格對齊 $+z$）
     - $\hat{\mathbf{e}}_2 = \hat{\mathbf{e}}_3 \times \hat{\mathbf{e}}_1$
     - 新晶格 $\mathbf{A}_{\text{rot}} = \mathbf{A}' \mathbf{R}^T$（分數座標不變，所有鍵長與角度誤差 $< 10^{-12}\text{ Å}$）。
6. **終止面偵測（`detectSlabTerminations(state, hkl, orthogonalizeC)`）**：
   - 於上述單層定向晶胞中，將原子依 $f_3 \in [0, 1)$ 聚類（容差 `0.05 Å`），找出每對相鄰原子層之間隙中點作為候選 `terminationShift`，回傳該切口最頂層元素組成與間隙寬度供 UI 選擇。
7. **套用終止面位移、堆疊層數、加入真空層與固定底層**：
   - 將單層晶胞所有原子 $f_3 \leftarrow \operatorname{wrap}(f_3 - \text{terminationShift})$。
   - 若 `layers > 1`，呼叫 M1 `makeSupercell(shifted, [[1,0,0],[0,1,0],[0,0,layers]])` 堆疊。
   - 計算所有原子真實笛卡兒座標（先將 $f_3$ 歸一至 $[0, 1)$），求 $z_{\min}, z_{\max}$ 與真實板厚 $t_{\text{slab}} = z_{\max} - z_{\min}$。
   - **設定正交 $+z$ 軸與真空層（相容 VASP `IDIPOL = 3`）**：
     - 將新晶格第三向量設為 $\mathbf{c}_{\text{final}} = [0,\; 0,\; t_{\text{slab}} + \text{vacuumAngstrom}]$（若 `vacuumAngstrom === 0` 且為 0 厚度單原子層，保底使用原 $c_z$）。
     - 若 `centerSlab === true`，將所有原子平移使 $(z_{\min} + z_{\max})/2$ 位於 $c_{\text{final}, z} / 2$；否則底層對齊 $z = 0.5 \cdot \text{vacuum}$ 或留安全邊距（如 `1.0 Å`）。
     - 以 `cartToFrac` 轉回新分數座標並 `wrapFrac` 水平分量 $(f_1, f_2)$。
   - **底層固定（Selective Dynamics）**：
     - 依 `fixBottomMode` 找出 $z \le z_{\min} + \text{cutoff}$ 的底層原子索引，呼叫 M1 `setSelectiveDynamics` 設為 `{ x: false, y: false, z: false }`，其餘表層原子設為 `{ x: true, y: true, z: true }`。
   - 更新 `comment` 標註 `[Slab (hkl) N-layers vac=XÅ]`，保留 `sourceSpeciesOrder` 以利匯出時核對 POTCAR。

---

## 5. 3D 原子向量場純引擎規格（`src/viewer/vectorField.ts`）

此層**嚴禁**匯入 `three`、`react` 或 DOM API。

### 5.1 型別定義（`src/viewer/types.ts`）

```ts
export type VectorOriginMode = 'atom' | 'centered';
export type VectorColorMode = 'uniform' | 'magnitude' | 'sign-z';

export interface VectorOverlaySettings {
  readonly enabled: boolean;
  readonly scale: number;            // 長度縮放倍率（Å per unit，預設 1.0，範圍 0.1–20）
  readonly minMagnitude: number;     // 低於此閾值的向量不繪製（預設 1e-3）
  readonly shaftRadius: number;      // 箭桿半徑（Å，預設 0.08）
  readonly headRadius: number;       // 箭頭圓錐半徑（Å，預設 0.18）
  readonly headLengthRatio: number;  // 箭頭佔總長比例上限（預設 0.28）
  readonly originMode: VectorOriginMode; // 'atom'（由原子出發）或 'centered'（中點貫穿原子，適合磁矩）
  readonly colorMode: VectorColorMode;   // 'uniform' | 'magnitude' | 'sign-z'
  readonly uniformColorHex: string;      // 預設 '#F59E0B'
  readonly positiveColorHex: string;     // sign-z 正值（預設 '#EF4444' 紅）
  readonly negativeColorHex: string;     // sign-z 負值（預設 '#3B82F6' 藍）
}

export interface VectorFieldData {
  readonly label: string;                            // 例如 "MAGMOM"、"Relaxation Diff"、"Custom"
  readonly unit: string;                             // 例如 "μB"、"Å"、"eV/Å"
  readonly vectorsByAtomId: Readonly<Record<string, Vec3>>; // 綁定物理原子 AtomSite.id
}

export interface RenderVectorInstance {
  readonly atomId: string;
  readonly start: Vec3;              // 箭桿起點（Å）
  readonly end: Vec3;                // 箭尖終點（Å）
  readonly direction: Vec3;          // 單位方向向量
  readonly displayLength: number;    // 縮放後顯示長度（Å）
  readonly rawMagnitude: number;     // 原始物理向量模長
  readonly colorHex: string;
}

export interface RenderVectorFieldData {
  readonly vectors: readonly RenderVectorInstance[];
  readonly maxMagnitude: number;
}
```

### 5.2 資料輸入與運算函式
1. **`parseMagmomString(input: string, atoms: readonly AtomSite[], options?: { nonCollinear?: boolean; axis?: 'x' | 'y' | 'z' }): VectorFieldData`**：
   - 自動去除開頭 `MAGMOM =`（大小寫不敏感）與換行。
   - 支援 VASP 壓縮展開語法（例如 `8*0 4*5.0 4*-5.0 24*0` 展開為 40 個數值）。
   - **共線模式（預設）**：數值個數須等於 `atoms.length`，將純量 $m_i$ 映射至指定軸（預設 $z$ 軸 `[0, 0, m_i]`）。
   - **非共線模式（`nonCollinear: true`）**：數值個數須等於 `3 * atoms.length`，每三個數值組為 `[mx, my, mz]`。
   - 數量不符時拋出明確錯誤訊息（含預期數與實際解析數）。
2. **`formatMagmomString(atoms: readonly AtomSite[], data: VectorFieldData, nonCollinear?: boolean): string`**：
   - 將目前向量場壓縮格式化回標準 VASP `MAGMOM = ...` 字串（連續相同數值自動合併為 `N*val`），供使用者直接複製貼入 `INCAR`。
3. **`parseVectorTable(input: string, atoms: readonly AtomSite[]): VectorFieldData`**：
   - 逐行解析 `vx vy vz`（支援科學記號、忽略空行與 `#`/`!` 註解行，行數須等於 `atoms.length`）。
4. **`computeRelaxationDiff(initial: StructureState, final: StructureState): { field: VectorFieldData; maxDisplacement: number; rmsDisplacement: number; latticeChanged: boolean }`**：
   - 驗證兩結構 `atoms.length` 相等；比較兩者晶格差異（若任一分量差 $> 10^{-3}\text{ Å}$，標記 `latticeChanged: true` 供 UI 提示）。
   - 逐顆原子計算最小影像位移 $\Delta \mathbf{f}_i = \operatorname{mic}(\mathbf{f}_{i,\text{final}} - \mathbf{f}_{i,\text{initial}})$ 並轉為笛卡兒向量 $\Delta \mathbf{r}_i$（確保跨 0/1 週期邊界弛豫不會產生整顆晶胞長度的假巨幅位移）。
5. **`buildVectorField(atomInstances, fieldData, settings): RenderVectorFieldData`**：
   - 針對畫面上所有可見 `RenderAtomInstance`（含 PBC 邊界展開實例）查詢 `vectorsByAtomId[atom.atomId]`，過濾模長 `< minMagnitude` 者。
   - 依 `originMode` 計算 `start` / `end`，依 `colorMode` 計算著色（`magnitude` 採低藍→中綠→高紅線性漸層；`sign-z` 依 $v_z \ge 0$ 取正負色）。

---

## 6. 渲染層拆分與新圖層規格（`src/renderer/`）

### 6.1 模組拆分原則
將 `CrystalViewport.ts` 瘦身為核心協調器，抽取三個職責單一的圖層類別（皆實作 `update(...)`、`setStyle(...)`、`dispose()`，並將其 `THREE.Group` 掛載於主 `scene`）：

1. **`PolyhedraLayer.ts`**（自 `CrystalViewport.ts` 原樣無損抽離）：
   - 完整保留 M4 雙通道半透明多面體（`BackSide` `renderOrder = 1` + `FrontSide` `renderOrder = 2` + 外稜線 `renderOrder = 3`）與零幾何重建樣式切換。
2. **`LatticePlaneLayer.ts`**（新增）：
   - 為每組啟用的 `RenderLatticePlane` 建立凸多邊形三角扇 `BufferGeometry`（`THREE.DoubleSide`、`transparent: true`、`depthWrite: false`、`polygonOffset: true`、`renderOrder = 4`）與對應外框 `THREE.LineLoop`（`renderOrder = 5`）。
   - 支援獨立更新單一平面透明度／顏色／外框顯示。
3. **`VectorFieldLayer.ts`**（新增）：
   - 使用兩組 `THREE.InstancedMesh` 批次繪製全部可見向量：
     - **箭桿（Shaft）**：單位圓柱 `CylinderGeometry(1, 1, 1, 12, 1)`，長度為 `displayLength - headLength`。
     - **箭頭（Head）**：單位圓錐 `ConeGeometry(1, 1, 16, 1)`，高度為 `headLength = Math.min(displayLength * headLengthRatio, headRadius * 2.6)`（確保極短向量不會發生圓錐倒插）。
   - 透過四元數自 `+Y` 旋轉至 `direction`，並使用 `setColorAt` 套用每支向量獨立顏色；重建與 `dispose()` 時確實釋放 GPU 緩衝。
4. **`CrystalViewport.ts` 與 `captureSnapshot` 整合**：
   - 確保 `captureSnapshot` 正確渲染 `LatticePlaneLayer` 與 `VectorFieldLayer`（透明背景、2K/4K 皆正常）。

---

## 7. 最小 UI 整合與存檔相容規格（Phase 2，維持現有英文風格）

1. **`LatticePlaneSection.tsx`**（嵌入 `ControlPanel.tsx`）：
   - `+ Add Plane` 表單：`(h, k, l)` 整數輸入（附常用預設 `(100)`, `(010)`, `(001)`, `(110)`, `(111)`）、自動顯示 $d_{hkl}$ (Å) 與有效 `offset` 滑桿區間。
   - 晶面清單：每筆可即時調整 `offset` 滑桿、顏色、`opacity`、`Border` 開關、啟用切換與刪除。
2. **`SlabBuilderModal.tsx`**（於 `EditorToolbar.tsx` 新增 `Slab` 按鈕）：
   - 輸入 `(h, k, l)`、`Layers`、`Vacuum (Å)`、`Orthogonalize c-axis`、`Center slab`。
   - **Terminations 選擇器**：即時呼叫 `detectSlabTerminations` 列出各候選切口（顯示頂層元素與層間距 Å），點選即帶入 `terminationShift`。
   - **Selective Dynamics 底層固定**：下拉選擇 `None` / `Bottom fraction` / `Bottom thickness (Å)` 與數值輸入。
   - 即時摘要預覽：預計原子數、板厚、總高度、表面積、固定原子數（若預估原子數 `> 2000` 比照 `SupercellModal` 顯示大超胞警示與可取消勾選之 `Disable bonds`）。
   - 按下 `Build Slab` 後，透過 M3 `applyEdit('Build Slab (hkl)', ...)` 寫入 Undo 歷史、遞增 `cameraResetKey` 置中視角並清空 `measurementKeys`。
3. **`VectorOverlaySection.tsx`**（嵌入 `ControlPanel.tsx`）：
   - 主開關 `Show Vectors`，顯示當前向量場來源標籤與最大模長。
   - 三種資料輸入分頁：
     - `MAGMOM`：輸入／編輯 VASP `MAGMOM` 字串（附 `Copy INCAR MAGMOM` 按鈕）及快速將目前選取原子設為指定向量（如 `+5` / `-5` / `0`）。
     - `Table`：貼上 `vx vy vz` 三欄文字。
     - `Relaxation Diff`：開啟檔案選擇器（無 `accept` 限制，透過 M5 `detectImportFormat` 支援 POSCAR/CONTCAR/CIF/XYZ）載入對照結構，即時計算並顯示最大位移與 RMS 位移（Å）。
   - 視覺控制：`Scale` 滑桿、`Min Magnitude`、`Origin`（`Atom` / `Centered`）、`Color Mode`（`Uniform` / `Magnitude` / `±Z Sign`）。
4. **`App.tsx` 效能隔離與 `.cellstudio.json` 相容**：
   - `App.tsx` 之 `useMemo` 隔離純樣式欄位（如晶面透明度／向量縮放等），且當 `editor.current` 結構變更時：
     - 若新結構仍保有對應 `AtomSite.id`，保留相符向量；若結構經擴胞／標準化／切層導致原子集替換，自動清空過期向量場避免錯位。
   - `ProjectArchiveV1`（`src/io/projectArchive.ts`）以**選填欄位**向後相容保存 `latticePlanes` 與 `vectorField`（舊版 M5 存檔缺少此欄位時安全降級為空）。

---

## 8. 自動化與實機驗收標準

### 8.1 統一驗證指令
維持 `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）**100% 零錯誤通過**。

### 8.2 Vitest 必測清單
1. **`tests/viewer/latticePlane.test.ts`**：
   - 立方晶胞 `(100)` @ `offset=0.5`（正方形 4 頂點、$d_{100} = a$）、`(111)` @ `offset=1`（正三角形 3 頂點、$d_{111} = a/\sqrt{3}$）、`(111)` @ `offset=1.5`（正六邊形 6 頂點）。
   - 負密勒指數 `(-1, 1, 0)` @ `offset=0` 正確求得對角切面（4 頂點），`getPlaneOffsetRange` 回傳 `[-1, 1]`。
   - 六方／三斜非正交晶胞 $d_{hkl}$ 與解析公式誤差 $< 10^{-8}\text{ Å}$；超出範圍之 `offset` 安全略過不拋錯。
2. **`tests/editor/slabBuilder.test.ts`**：
   - 立方 `CsPbBr3` 建構 `(001)`、`(110)`、`(111)` Slab：
     - 驗證旋轉後 $\mathbf{a}'$ 沿 $+x$、$\mathbf{b}'$ 落於 $xy$ 平面、$\mathbf{c}_{\text{final}}$ 嚴格平行 $+z$ 且右手系 $\det(\mathbf{A}) > 0$。
     - 驗證板內最近鄰 `Pb–Br` 鍵長與原始塊材一致（誤差 $< 10^{-6}\text{ Å}$）。
     - 驗證真空層淨空高度與設定值一致（誤差 $< 10^{-6}\text{ Å}$）。
     - 驗證 `detectSlabTerminations` 於立方 `CsPbBr3 (001)` 正確偵測到 2 種終止面（`Cs-Br` 與 `Pb-Br` 層）。
     - 驗證 `fixBottomMode` 正確標記底層 `F F F`、頂層 `T T T` 且匯出合法 `POSCAR`。
   - 非正交六方／單斜晶胞 2D 高斯晶格約化後夾角落於 $[60^\circ, 120^\circ]$。
3. **`tests/viewer/vectorField.test.ts`**：
   - `parseMagmomString` 正確展開 `8*0 4*5.0 4*-5.0 24*0` 與非共線 `3N` 格式，且 `formatMagmomString` Round-trip 一致。
   - `computeRelaxationDiff` 對跨越 `0.0 / 1.0` 週期邊界微小弛豫的原子（如 `0.998 → 0.002`）計算出正確微小位移而非整顆晶胞長度。
   - `buildVectorField` 正確過濾 `< minMagnitude` 並依 `sign-z` 正確上色。

### 8.3 實機與瀏覽器驗收清單
- 載入 `CsPbBr3` $\rightarrow$ 新增 `(110)` 與 `(111)` 晶面並拖曳 `offset` 滑桿觀察截面變化 $\rightarrow$ 匯出透明 PNG 確認晶面正常入鏡。
- 開啟 `Slab Builder` 建構 `(001)` 3 層、`15 Å` 真空、切換兩種終止面並勾選固定底層 50% $\rightarrow$ 確認 3D 畫面底層出現 `Selective dynamics` 鎖定線框 $\rightarrow$ 按 `Ctrl+Z` 完整還原塊材。
- 載入優化前後之 `POSCAR` 與 `CONTCAR` 執行 `Relaxation Diff`（或輸入反鐵磁 `MAGMOM` 並切換 `±Z Sign` 著色）$\rightarrow$ 確認 3D 箭頭流暢渲染且能一鍵複製 `INCAR` 用 `MAGMOM` 字串。
