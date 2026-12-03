# CellStudio — M4 進階視覺化、對稱性分析與高解析出圖規格書（Polyhedra, Symmetry & Snapshot）

## 1. 里程碑目標與嚴格邊界
- **M4 目標**：在既有的 M1 核心引擎（`src/core/`）、M2 檢視器（`src/viewer/`、`src/renderer/`）與 M3 互動編輯器（`src/editor/`、`src/components/`）之上，補齊計算材料研究最關鍵的三項進階能力：
  1. **配位多面體（Coordination Polyhedra）渲染與畸變統計**：於 3D 畫布繪製半透明多面體與稜線（例如鈣鈦礦八面體 $BX_6$ 傾角與畸變），提供穩定無破圖的透明度排序，並輸出體積與鍵長畸變指數。
  2. **空間群（Space Group）與懷科夫位置（Wyckoff Positions）對稱性引擎**：整合 Rust/WASM 引擎（`moyo-wasm`），於瀏覽器離線端自動辨識 230 種空間群、列出 Wyckoff 等效軌道、支援「點選單一原子一鍵選取全部對稱等效位置（Equivalent Sites）」，以及可 Undo 的「標準化晶胞（Conventional / Primitive Cell）」。
  3. **高解析度透明背景 PNG 匯出（Publication Snapshot）**：支援最高 4K 或倍數縮放、透明／純白／畫布背景、可選合成座標軸 Gizmo 與隱藏選取外環，直接產出可用於論文、簡報或報告的結構圖。
- **明確排除範圍（Out-of-Scope，嚴禁在 M4 實作）**：
  - `CHGCAR` / `LOCPOT` / `ELFCAR` 三維體積資料與等值面（Isosurface / Marching Cubes）。
  - 粉末 X 光繞射模擬（Powder XRD）或 CIF / XSF / XYZ 解析器。
  - 直接修改 `src/core/` 內部運算邏輯或公開簽章（**M1 `src/core/` 維持嚴格唯讀**）。
- **AI Studio 執行規範**：
  1. 本階段分為 **Phase 0（本機安裝與驗證 WASM 依賴）→ Phase 1（純 TS 多面體幾何與對稱性引擎＋單元測試）→ Phase 2（Three.js 渲染、高解析出圖與英文響應式 UI）**。
  2. 先進入 **Plan Mode**，確認檔案清單、多面體凸包演算法、透明度雙通道渲染方案與 `moyo-wasm` 實際安裝版本之型別介面後，再產出程式碼。
  3. 維持 `src/core/`、`src/viewer/`、`src/editor/` 零 `three` / `react` / DOM / `node:*` 依賴；所有 WASM 互動皆封裝於獨立的 `src/symmetry/` 模組內，且既有 M1–M3 全部測試必須持續 100% 通過。

---

## 2. 架構分層與目錄規劃

### 單向資料流與隔離原則
- `StructureState (src/core)` + `PolyhedronRule[]` $\rightarrow$ `buildPolyhedra (src/viewer/polyhedra.ts)` $\rightarrow$ `RenderPolyhedronMeshData` $\rightarrow$ `CrystalViewport (src/renderer)`。
- `StructureState (src/core)` + `symprec` $\rightarrow$ `SymmetryEngine (src/symmetry/moyoAdapter.ts)` $\rightarrow$ `SymmetryAnalysisResult` $\rightarrow$ `selectEquivalentSites` / `buildStandardizedStructure` $\rightarrow$ 交由 M3 `EditorState`（完整支援 Undo / Redo 與 `isDirty`）。

### 目錄規劃

```text
cell-studio/
├── docs/
│   ├── M1_SPEC.md
│   ├── M2_SPEC.md
│   ├── M3_SPEC.md
│   └── M4_SPEC.md
├── src/
│   ├── core/                     # [M1 嚴格唯讀] 無頭核心引擎
│   ├── editor/                   # [M3 既有] 不可變編輯狀態機（Undo/Redo、選取、isDirty）
│   ├── symmetry/                 # [M4 新增] 對稱性分析層（隔離 WASM 載入細節）
│   │   ├── types.ts              # SymmetryAnalysisResult, WyckoffOrbit, SymmetryEngine
│   │   ├── moyoAdapter.ts        # 封裝 moyo-wasm 非同步初始化、列向量慣例轉換與容錯
│   │   ├── operations.ts         # 純 TS：等效位點選取、標準化晶胞轉 StructureState
│   │   └── index.ts
│   ├── viewer/                   # [M2/M3 擴充] 純 TS 視覺資料投影層（零 Three.js/DOM）
│   │   ├── convexHull3d.ts       # [M4 新增] 純 TS 3D 凸包（Incremental / Quickhull，含共面防護）
│   │   ├── polyhedra.ts          # [M4 新增] 配位多面體建構、完整邊界配位搜尋、體積與畸變計算
│   │   ├── types.ts              # [M4 擴充] PolyhedronRule, RenderPolyhedraData, ViewerSettings
│   │   └── sceneBuilder.ts       # [M4 擴充] 整合多面體資料產出
│   ├── renderer/                 # [M2/M3 擴充]
│   │   ├── CrystalViewport.ts    # [M4 擴充] 雙通道半透明多面體渲染、稜線繪製、captureSnapshot()
│   │   └── AxisGizmo.ts          # [M4 擴充] 支援指定尺寸/背景繪製至離屏 Canvas 供高解析合成
│   ├── components/               # [M4 新增與擴充]（維持英文介面）
│   │   ├── PolyhedraSection.tsx  # 嵌入 ControlPanel：開關、規則管理、透明度、稜線、邊界補全
│   │   ├── SymmetryPanel.tsx     # 嵌入 InspectorPanel 新分頁：空間群、symprec、Wyckoff 列表、標準化
│   │   ├── SnapshotModal.tsx     # 高解析 PNG 匯出對話框（解析度、透明背景、覆蓋層開關、預覽下載）
│   │   ├── EditorToolbar.tsx     # [M4 擴充] 新增 Snapshot 按鈕與選取列「Select Equivalent」按鈕
│   │   ├── InspectorPanel.tsx    # [M4 擴充] 顯示選取原子的多面體畸變指標與 Symmetry 分頁
│   │   └── ControlPanel.tsx      # [M4 擴充] 掛載 PolyhedraSection
│   └── App.tsx
└── tests/
    ├── core/                     # [M1 既有] 75 個測試
    ├── viewer/                   # [M2/M3 既有 + M4 新增]
    │   ├── convexHull3d.test.ts  # [M4 新增] 四面體、八面體、截角多面體、共面/退化點測試
    │   └── polyhedra.test.ts     # [M4 新增] 跨 PBC 完整八面體、體積、畸變指數與規則篩選測試
    ├── editor/                   # [M3 既有]
    └── symmetry/                 # [M4 新增]
        ├── operations.test.ts    # [M4 新增] 等效位點選取、標準化轉 StructureState 純函式測試
        └── moyoAdapter.test.ts   # [M4 新增] 立方 CsPbBr3 (Pm-3m #221)、畸變結構與 symprec 測試
```

---

## 3. 配位多面體純幾何引擎規格（`src/viewer/convexHull3d.ts` & `polyhedra.ts`）

此層**嚴禁**匯入 `three`、`react` 或 DOM API。

### 3.1 核心型別擴充（`src/viewer/types.ts`）

```ts
export interface PolyhedronRule {
  readonly id: string;
  readonly centerElement: string;   // 中心原子元素（如 "Pb", "Sn"）
  readonly ligandElement: string;   // 配位原子元素（如 "Br", "O"）
  readonly maxDistance: number;     // 最大配位距離截斷值（Å）
  readonly minCoordination: number; // 最小配位數（預設 4，避免雙原子或共線結構建出非法網格）
  readonly enabled: boolean;
  readonly colorHex?: string;       // 選填，預設沿用中心原子 CPK 顏色
}

export interface PolyhedronMetrics {
  readonly centerAtomIndex: number;
  readonly centerInstanceKey: string;
  readonly centerElement: string;
  readonly ligandElement: string;
  readonly coordinationNumber: number;
  readonly avgBondLength: number;   // 平均鍵長 l_avg (Å)
  readonly distortionIndex: number; // Baur 鍵長畸變指數 Δd = (1/N) Σ |l_i - l_avg| / l_avg
  readonly volume: number;          // 多面體體積 (Å³)
}

export interface RenderPolyhedron {
  readonly id: string;              // 對應 centerInstanceKey + rule.id
  readonly centerInstanceKey: string;
  readonly centerAtomIndex: number;
  readonly colorHex: string;
  readonly positions: readonly Vec3[];                 // 頂點笛卡兒座標（Å）
  readonly faceIndices: readonly (readonly [number, number, number])[]; // 外向逆時針(CCW)三角面索引
  readonly edgeIndices: readonly (readonly [number, number])[];         // 去重後的多面體外稜線
  readonly metrics: PolyhedronMetrics;
}

export interface RenderPolyhedraData {
  readonly polyhedra: readonly RenderPolyhedron[];
}
```

`ViewerSettings` 新增欄位（向後相容）：
- `readonly showPolyhedra: boolean;`（預設 `false`）
- `readonly polyhedronOpacity: number;`（預設 `0.42`，範圍 `0.1`–`0.9`）
- `readonly showPolyhedronEdges: boolean;`（預設 `true`）
- `readonly completeBoundaryPolyhedra: boolean;`（預設 `true`，允許跨出晶胞邊界補齊完整配位頂點）
- `readonly polyhedronRules: readonly PolyhedronRule[];`（載入新結構時若使用者未自訂，提供「Auto-Detect」一鍵建議常見陽離子–陰離子／金屬–鹵素或氧配對，亦可由使用者手動新增、編輯與刪除規則）。

### 3.2 `convexHull3d.ts`（純 TS 3D 凸包演算法）
- 針對單一配位多面體頂點集（通常 $4 \le N \le 24$ 顆配位原子）實作確定性 3D 凸包（Incremental Convex Hull 或 Quickhull）。
- **嚴格面朝向規則**：每個三角面 `(i, j, k)` 之法向量 $(\mathbf{v}_j - \mathbf{v}_i) \times (\mathbf{v}_k - \mathbf{v}_i)$ 必須嚴格指向多面體外部（與由質心指向面心的向量點積 $> 0$）。
- **外稜線去重（關鍵細節）**：當四個以上配位頂點共面（例如四方反稜柱底面或正方形平面）時，三角化會在共面內部產生「對角線」。`edgeIndices` 應檢查相鄰兩三角面的法向量夾角：僅當兩相鄰面法向點積 $< 1 - 10^{-4}$（非共面折線）時才加入外稜線，避免多面體面上出現雜亂對角線。
- **退化與共面防呆**：若點數 $< 4$、全部共線或全部共面（體積 $< 10^{-6}\text{ Å}^3$），安全回傳 `null`（略過該多面體，絕不拋錯或產生 `NaN`）。

### 3.3 `polyhedra.ts`
- **完整配位搜尋**：
  - 針對畫面上符合 `rule.centerElement` 的每個 `RenderAtomInstance`（若 `completeBoundaryPolyhedra: false`，則僅使用目前已展開的可見實例；若為 `true`，則以該中心實例的 `frac` 為基準呼叫 M1 `findNeighbors(state, centerAtomIndex, rule.maxDistance)` 並加上 `centerInstance.imageShift`，精準計算所有配位原子的真實 3D 座標，確保位於晶胞面／邊上的八面體不會缺角）。
  - 若該中心原子鄰居中符合 `rule.ligandElement` 的配位數 $\ge$ `rule.minCoordination`，則呼叫 `computeConvexHull3D(ligandCartPositions)` 建構多面體。
- **物理量計算**：
  - **多面體體積**：以中心原子（或質心）為原點，加總所有外向三角面構成之有向四面體體積 $V = \frac{1}{6} \sum (\mathbf{v}_i - \mathbf{c}) \cdot ((\mathbf{v}_j - \mathbf{c}) \times (\mathbf{v}_k - \mathbf{c}))$。
  - **鍵長畸變指數（Baur Distortion Index）**：$\Delta d = \frac{1}{N} \sum_{i=1}^{N} \frac{\vert{}l_i - \bar{l}\vert{}}{\bar{l}}$，供研究人員於 `InspectorPanel` 量化觀察八面體拉伸／壓縮畸變。

---

## 4. 對稱性引擎規格（`src/symmetry/`）

### 4.1 介面定義（`src/symmetry/types.ts`）

```ts
import type { Mat3, StructureState, Vec3 } from '../core';

export type CrystalSystem =
  | 'Triclinic'
  | 'Monoclinic'
  | 'Orthorhombic'
  | 'Tetragonal'
  | 'Trigonal'
  | 'Hexagonal'
  | 'Cubic';

export interface WyckoffOrbit {
  readonly orbitId: number;               // 對稱等效軌道編號
  readonly wyckoffLetter: string;         // 例如 "a", "b", "c", "d"
  readonly multiplicity: number;          // 該軌道在目前晶胞內的原子數
  readonly label: string;                 // 顯示標籤，例如 "1a", "3c", "4b"
  readonly element: string;
  readonly atomIndices: readonly number[];// 對應 StructureState.atoms 的 0-based 索引
  readonly atomIds: readonly string[];    // 對應 AtomSite.id（供直接整合 M3 選取）
}

export interface SymmetryAnalysisResult {
  readonly spaceGroupNumber: number;      // 1–230
  readonly internationalSymbol: string;   // Hermann-Mauguin 符號，如 "Pm-3m"
  readonly hallSymbol: string;
  readonly crystalSystem: CrystalSystem;
  readonly symprec: number;               // 本次分析採用的容差 (Å)
  readonly orbits: readonly WyckoffOrbit[];
  readonly atomIndexToOrbitId: readonly number[]; // 快速查詢任意原子所屬軌道
  readonly numOperations: number;         // 對稱操作矩陣總數
}

export interface StandardizedCellData {
  readonly lattice: Mat3;                 // 列向量慣例 (Å)
  readonly elements: readonly string[];
  readonly fracs: readonly Vec3[];
}

export interface SymmetryEngine {
  readonly isReady: () => boolean;
  readonly init: () => Promise<void>;
  readonly analyze: (state: StructureState, symprec: number) => Promise<SymmetryAnalysisResult>;
  readonly standardize: (
    state: StructureState,
    mode: 'conventional' | 'primitive',
    symprec: number
  ) => Promise<StandardizedCellData>;
}
```

### 4.2 `moyoAdapter.ts`（WASM 隔離層）
- **Phase 0 必做驗證（需驗證）**：於本機安裝並確認 `moyo-wasm`（如 `@spglib/moyo-wasm` 或官方最新 npm 套件）之實際模組名稱、匯出函式簽章、晶格矩陣行列慣例（**特別檢查輸入晶格是列優先 Row-major 還是行優先 Column-major**）以及 Vite + Vitest 雙環境載入方式。
- **延遲載入與單例快取**：首次開啟 `SymmetryPanel` 或執行對稱操作時才非同步初始化 WASM，不拖慢首頁冷啟動；初始化失敗（例如環境不支援 WebAssembly）須回傳明確可讀錯誤訊息，不影響檢視與編輯功能。
- **元素編號映射**：以 `src/core/elements.ts` 的原子序（`atomicNumber`）或自訂整數種別 ID 傳入 WASM；針對 VASP 4 未知暫代元素（`X1, X2`），須分配獨立負數或高編號 ID（如 `1001, 1002`）避免被合併成同一元素。

### 4.3 `operations.ts`（純 TS 對稱編輯整合）
- `selectEquivalentSites(state: StructureState, analysis: SymmetryAnalysisResult, seedAtomIds: ReadonlySet<string>): Set<string>`：
  - 找出 `seedAtomIds` 所屬的所有 `orbitId`，回傳這些軌道內所有物理原子的 `AtomSite.id` 聯集。
- `buildStandardizedStructure(baseState: StructureState, std: StandardizedCellData, mode: 'conventional' | 'primitive'): StructureState`：
  - 將標準化結果組裝為合法不可變 `StructureState`（產生全新唯一 `AtomSite.id`、`hasSelectiveDynamics: false`、`originalCoordMode: 'Direct'`、更新 `comment` 標註標準化模式），使操作可直接透過 M3 `applyEdit` 進入 Undo / Redo 堆疊與 `isDirty` 追蹤。

---

## 5. Three.js 渲染與高解析 PNG 匯出規格（`src/renderer/`）

### 5.1 雙通道半透明多面體渲染（`CrystalViewport.ts`）
為解決 WebGL 多層半透明多面體常見的 Z-fighting 與內部面互相遮擋破圖，同時維持行動裝置高幀率，採用**合併幾何＋雙通道渲染（Two-Pass Convex Transparency）**：
1. 將 `RenderPolyhedraData.polyhedra` 所有三角面合併為單一 `THREE.BufferGeometry`（含 `position`、`normal` 與每頂點 `color` 屬性，支援不同元素多面體共用同一 Draw Call）。
2. 建立兩個共享同一份 `BufferGeometry` 的 `THREE.Mesh`：
   - **背面通道（Back-Face Pass）**：`side: THREE.BackSide`、`transparent: true`、`depthWrite: false`、`renderOrder = 1`。
   - **正面通道（Front-Face Pass）**：`side: THREE.FrontSide`、`transparent: true`、`depthWrite: false`、`polygonOffset: true`（`polygonOffsetFactor: 1, polygonOffsetUnits: 1`）、`renderOrder = 2`。
3. 建立單一合併 `THREE.LineSegments` 繪製所有去重後的外稜線（`renderOrder = 3`，深色半透明線條，清楚勾勒八面體邊界與傾角）。
4. 實作 `setPolyhedraStyle({ visible, opacity, showEdges })`：僅調整材質屬性與 `.visible`，切換透明度或開關時無須重建幾何；結構更新與 `dispose()` 時確實釋放 `BufferGeometry` 與 `Material`。

### 5.2 高解析度 PNG 匯出（`CrystalViewport.ts` & `AxisGizmo.ts`）
新增方法 `captureSnapshot(options: SnapshotOptions): Promise<Blob>`：

```ts
export interface SnapshotOptions {
  readonly width: number;                // 目標寬度（px），內部依 GPU 上限安全鉗制
  readonly height: number;               // 目標高度（px）
  readonly background: 'transparent' | 'white' | 'current';
  readonly includeGizmo: boolean;        // 預設 true
  readonly includeSelection: boolean;    // 預設 false（出圖預設乾淨無選取外環）
  readonly includeMeasurements: boolean; // 預設 true（若有量測線則可選保留）
}
```

- **實作要點（安全與畫質兼顧）**：
  - 檢查 `gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)` 與 `gl.getParameter(gl.MAX_TEXTURE_SIZE)`，將請求尺寸上限安全鉗制於 `Math.min(4096, maxGpuSize)`，避免行動端 GPU OOM 或黑屏。
  - **不可**長期開啟 `preserveDrawingBuffer: true` 影響平時滑順度；應於 `captureSnapshot` 執行當下：
    1. 暫存目前 `renderer` 尺寸、`pixelRatio`、清除色/透明度、背景與選取/量測可見性。
    2. 切換為目標解析度（`pixelRatio = 1`）、調整相機長寬比（正交／透視皆同步更新）、設定目標背景（`transparent` 時 `scene.background = null` 且 `setClearColor(0x000000, 0)`）。
    3. 立即執行單幀 `renderer.render(scene, activeCamera)`，並同步將結果 `drawImage` 至目標尺寸之離屏 2D Canvas。
    4. 若 `includeGizmo === true`，呼叫 `AxisGizmo.renderToContext(ctx, rect)` 於左下角依比例放大繪製高解析座標軸；若 `includeMeasurements === true`，依比例將量測距離／角度標籤繪製至離屏 2D Canvas（確保文字不因截圖消失）。
    5. 於 `finally` 區塊無條件恢復原始畫布尺寸、DPR、相機與可見性並觸發重繪。
    6. 透過 `offscreenCanvas.toBlob(..., 'image/png')` 回傳 PNG `Blob`。

---

## 6. 跨平台響應式 UI 與 PWA 規格（英文介面）

### 6.1 配位多面體控制（`PolyhedraSection.tsx`，整合進 `ControlPanel.tsx`）
- 主開關：`Show Polyhedra`。
- 快捷按鈕：`Auto-Detect Rules`（依目前結構元素與鍵長自動推算合理中心–配位組合，如 `Pb–Br`、`Sn–Br`、`Ti–O`）。
- 規則清單：每條規則顯示 `Center → Ligand`、截斷半徑 `maxDistance (Å)` 數值輸入、最小配位數 `minCN`、顏色點與開關／刪除按鈕，並提供 `+ Add Rule`。
- 視覺控制：`Opacity` 滑桿（`10%–90%`）、`Show Edges` 勾選框、`Complete Boundary Polyhedra` 勾選框。
- 於 `InspectorPanel` 單選狀態下，若所選原子為已啟用多面體之中心原子，額外顯示該多面體之即時物理量：`CN`、`Avg Bond (Å)`、`Distortion Δd`、`Volume (Å³)`。

### 6.2 對稱性分析面板（`SymmetryPanel.tsx`，整合進 `InspectorPanel.tsx`）
- 於 `InspectorPanel` 新增 `Symmetry` 分頁（與現有 `Inspect`、`Measure` 並列）。
- **容差選擇器（`Symmetry Tolerance`）**：預設 `1e-3 Å`，提供快捷切換 `1e-5` / `1e-4` / `1e-3` / `1e-2` / `1e-1` Å，並附 `Analyze`／自動重新分析狀態（當結構變更時標註 `Outdated` 或防抖自動重算）。
- **對稱性摘要卡片**：顯示國際符號（如 `Pm-3m`）、空間群編號（`#221`）、晶系（`Cubic`）、Hall 符號與對稱操作數。
- **Wyckoff 等效軌道清單**：逐列顯示 `1a (Cs)`、`1b (Pb)`、`3c (Br)` 與原子數，點擊該列即可直接於 3D 畫布選取該軌道全部原子（無縫連動 M3 浮動置換／刪除列）。
- **編輯選取列整合**：在 `EditorToolbar` 的選取浮動動作列新增 `Select Equivalent` 按鈕，點選 1 顆原子後一鍵擴展選取所有對稱等效位點。
- **標準化晶胞動作**：提供 `To Conventional Cell` 與 `To Primitive Cell` 按鈕，點擊後透過 M3 `applyEdit` 套用（自動更新視角、清空舊量測線並支援 `Ctrl+Z` 一鍵撤銷）。

### 6.3 高解析出圖對話框（`SnapshotModal.tsx`）
- 入口：`EditorToolbar` 右側新增相機圖示按鈕 `Snapshot`（桌面與行動端皆可開啟）。
- 參數設定：
  - 解析度預設：`Current Viewport`、`Full HD (1920×1080)`、`2K (2560×1440)`、`4K (3840×2160)`、`Square (2048×2048)`。
  - 背景：`Transparent`（預設）、`White`、`Match Canvas`。
  - 覆蓋層開關：`Include Axis Gizmo`（預設開）、`Include Selection Rings`（預設關）、`Include Measurements`（預設開）。
- 動作按鈕：`Generate Preview`（顯示縮圖與實際像素尺寸）與 `Download PNG`（預設檔名 `${sourceLabel}_snapshot.png`）。

### 6.4 PWA 離線快取更新（Phase 0 本機設定）
- 更新 `vite.config.ts` 之 `VitePWA` 設定，確保 `workbox.globPatterns` 包含 `**/*.wasm`（並視檔案大小調整 `maximumFileSizeToCacheInBytes`），讓 `moyo-wasm` 在離線 PWA 啟動時不需網路即可完成空間群運算。

---

## 7. 自動化與實機驗收標準

### 7.1 統一驗證指令
維持 `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）**100% 零錯誤通過**。

### 7.2 Vitest 必測清單
1. **`tests/viewer/convexHull3d.test.ts`**：
   - 正四面體（4 頂點 $\rightarrow$ 4 面、6 稜、解析體積誤差 $< 10^{-6}$）。
   - 正八面體（6 頂點 $\rightarrow$ 8 面、12 稜、體積 $= \frac{4}{3} r^3$、所有面法向皆指向外部）。
   - 立方體（8 頂點含共面四邊形 $\rightarrow$ 12 三角面，且共面對角線成功過濾，僅輸出 12 條外稜線）。
   - 共面四點（正方形平面）與不足 4 點安全回傳 `null` 不拋錯。
2. **`tests/viewer/polyhedra.test.ts`**：
   - 立方鈣鈦礦 `CsPbBr3`（`Pb–Br` 規則）：`completeBoundaryPolyhedra: true` 時，即使 `Pb` 位於邊界或體心，均正確生成完整八面體（`CN = 6`、`distortionIndex < 1e-10`）。
   - 畸變鈣鈦礦樣本：正確算出非零 Baur 畸變指數 $\Delta d > 0$。
3. **`tests/symmetry/operations.test.ts` & `moyoAdapter.test.ts`**：
   - 立方 `CsPbBr3` 辨識為空間群 `#221`（`Pm-3m`）、`Cubic`，3 個 Wyckoff 軌道（1+1+3）。
   - 選取 1 顆 `Br` 執行 `selectEquivalentSites`，正確回傳全部 3 顆等效 `Br` 的 `AtomSite.id`。
   - 輕微微擾座標（如偏移 `0.005 Å`）時，`symprec = 1e-4` 降對稱，放寬至 `symprec = 1e-2` 恢復高對稱。
   - `buildStandardizedStructure` 產出合法不可變 `StructureState`，並可通過 M1 `writePoscar` Round-trip 驗證。

### 7.3 實機與瀏覽器驗收清單
- **配位多面體視覺**：載入真實 `Sn` 摻雜 `CsPbBr3` `CONTCAR`，開啟 `Show Polyhedra` 並設定 `Pb–Br` 與 `Sn–Br`（不同中心顏色），360° 旋轉觀察八面體傾角與透明重疊處無明顯破圖或閃爍，點選中心原子可查看體積與畸變指數。
- **對稱性＋編輯閉環**：載入未摻雜結構 $\rightarrow$ 開啟 `Symmetry` 檢視空間群與 Wyckoff 軌道 $\rightarrow$ 點選 1 顆原子按 `Select Equivalent` 一鍵選中全部等效點 $\rightarrow$ 透過 M3 工具列批次置換 $\rightarrow$ 測試 `To Primitive / Conventional Cell` 後按 `Ctrl+Z` 完整復原。
- **高解析透明出圖與離線 PWA**：於桌面與行動裝置皆測試匯出透明背景 `2K` / `4K` PNG，確認背景確實透明（Alpha = 0）、左下角座標軸清晰無模糊、關閉網路後重新開啟 PWA 仍能正常進行空間群分析。
