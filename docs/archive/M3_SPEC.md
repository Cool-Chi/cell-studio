# CellStudio — M3 圖形化互動編輯器開發規格書（Interactive Editor）

## 1. 里程碑目標與嚴格邊界
- **M3 目標**：在 M1 核心引擎（`src/core/`）與 M2 3D 檢視器（`src/viewer/`、`src/renderer/`、`src/components/`）之上，建置完整、跨平台（Windows 桌面與手機／平板）的晶體結構互動編輯與安全匯出工作流。
- **本階段涵蓋範圍（In-Scope）**：
  1. **不可變編輯狀態與歷史紀錄引擎（`src/editor/`）**：封裝 `StructureState` 與 Undo / Redo 堆疊、多原子選取狀態、批次篩選器與智慧座標輔助計算（純 TS，零 Three.js/DOM 依賴）。
  2. **多維度原子選取（支援桌面與行動觸控）**：支援單選／多選切換、點擊同位點不同週期影像自動同步高亮該物理原子（`atomIndex`）、以及「依元素」、「依分數座標切層區間」、「依中心原子半徑」批次選取。
  3. **圖形化結構編輯功能**（直接呼叫 `src/core/operations.ts` 既有純函式）：
     - 原子／離子位點置換（`substituteAtoms`）
     - 刪除原子建立空位（Vacancy，`deleteAtoms`）
     - 手動新增間隙原子（Interstitial，`addAtom`），含「插入於已選原子幾何中心／鍵中點」快捷輔助與過近重疊警告
     - 單點絕對座標修改與批次相對位移微調（`setAtomPosition`）
     - `Selective dynamics`（`T` / `F`）單點與批次設定（`setSelectiveDynamics`）
     - $n_a \times n_b \times n_c$ 對角擴胞與 $3 \times 3$ 整數變換矩陣旋轉擴胞（`makeSupercell`）
     - 一鍵將分數座標歸一至 $[0, 1)$（`wrapCoordinates`）
  4. **安全 POSCAR 匯出流程**：整合 `writePoscar`，提供匯出選項、即時預覽、一鍵複製純文字與下載，並針對 `speciesOrderChanged` 顯示 POTCAR 順序異動警示。
- **明確排除範圍（Out-of-Scope，嚴禁在 M3 實作）**：
  - 配位多面體（Coordination Polyhedra）半透明網格渲染、`moyo-wasm` 空間群／Wyckoff 對稱性偵測與等效點批次操作、高解析度 PNG 結構圖匯出（全部屬於 **M4**）。
  - CHGCAR / LOCPOT 體積電子密度等值面渲染。
- **AI Studio 執行規範**：
  1. 先進入 **Plan Mode**，列出預計新增／修改的檔案清單與關鍵狀態設計，待確認後再實作。
  2. **嚴禁重寫 M1 核心運算**：必須直接呼叫 `src/core/operations.ts` 與 `src/core/poscarWriter.ts`，不得在 `src/editor/` 或元件中重複實作擴胞、置換或 POSCAR 序列化邏輯。
  3. 維持 `src/core/`、`src/viewer/`、`src/editor/` 零 React／Three.js／DOM 依賴，並確保既有 97 個自動化測試持續 100% 通過。

---

## 2. 架構分層與目錄規劃

### 單向資料流
`EditorState (src/editor)` $\rightarrow$ `StructureState (src/core)` $\rightarrow$ `RenderSceneData (src/viewer)` $\rightarrow$ `CrystalViewport (src/renderer)`。

- **選取語意分離原則（關鍵設計）**：
  - **編輯選取（`selectedAtomIds: ReadonlySet<string>`）**：綁定 `AtomSite.id`（對應底層物理原子）。點選任何週期性邊界影像實例時，皆選中其底層 `AtomSite.id`，且畫面上該原子的所有週期影像須同步顯示選取高亮；結構經增刪或擴胞後，依據仍存在的 `AtomSite.id` 自動過濾失效選取，杜絕索引錯位。
  - **幾何量測選取（`measurementInstances: readonly RenderAtomInstance[]`）**：沿用 M2 設計，綁定具體週期影像 `instanceKey`，確保跨邊界鍵長與鍵角量測不受影響。

### 目錄規劃

```text
cell-studio/
├── docs/
│   ├── M1_SPEC.md
│   ├── M2_SPEC.md
│   └── M3_SPEC.md
├── src/
│   ├── core/                   # [M1 唯讀] 無頭核心引擎（含 operations.ts, poscarWriter.ts）
│   ├── editor/                 # [M3 新增] 純 TS 編輯狀態、Undo/Redo、批次選取與匯出輔助（零 UI/Three.js）
│   │   ├── types.ts            # EditorState, HistoryEntry, SelectionFilter, ExportDialogOptions
│   │   ├── history.ts          # 不可變 Undo / Redo 狀態機（上限 50 步）與 Reset
│   │   ├── selection.ts        # 依 AtomSite.id 映射索引、元素篩選、分數座標切層、球形半徑選取
│   │   ├── helpers.ts          # 已選原子幾何中心/鍵中點計算、過近鄰居重疊檢查、超胞規模預估
│   │   └── index.ts
│   ├── viewer/                 # [M2 擴充] 支援 selectedAtomIds 批次高亮與 Selective Dynamics 視覺標記
│   ├── renderer/               # [M2 擴充] CrystalViewport 支援多原子外環高亮與 Shift/多選模式點擊
│   ├── components/             # [M3 新增與擴充]
│   │   ├── EditorToolbar.tsx   # Undo/Redo、單選/多選切換、快速置換/刪除/新增/擴胞/Wrap/匯出入口
│   │   ├── BatchSelectModal.tsx# 依元素、a/b/c 分數座標區間、半徑球形選取面板
│   │   ├── AtomEditSection.tsx # 嵌入 InspectorPanel：單點/批次置換、座標編輯、Selective Dynamics T/F
│   │   ├── AddAtomModal.tsx    # 新增間隙原子（支援 Direct/Cartesian 與「填入已選中心」快捷鍵）
│   │   ├── SupercellModal.tsx  # na×nb×nc 擴胞與 3×3 整數變換矩陣（含預估原子數與高負載警示）
│   │   └── ExportModal.tsx     # POSCAR 匯出選項、POTCAR 順序異動警示、即時預覽、複製與下載
│   └── App.tsx                 # 整合 EditorState 與鍵盤快捷鍵
└── tests/
    ├── core/                   # [M1 既有] 75 個核心測試
    ├── viewer/                 # [M2 既有] 22 個視覺投影測試
    └── editor/                 # [M3 新增] 純 TS 編輯器狀態與選取單元測試
        ├── history.test.ts
        ├── selection.test.ts
        └── helpers.test.ts
```

---

## 3. 純資料編輯狀態層規格（`src/editor/`）

此層**嚴禁**匯入 `three`、`react` 或 DOM API，確保所有編輯歷史、篩選器與幾何輔助皆可由 Vitest 直接驗證。

### 3.1 核心型別（`src/editor/types.ts`）

```ts
import type { StructureState, Vec3 } from '../core';

export type InteractionMode = 'inspect' | 'measure';

export interface HistoryEntry {
  readonly state: StructureState;
  readonly actionLabel: string; // 例如 "Substitute 2 atoms → Sn"、"Supercell 2×2×2"
}

export interface EditorState {
  readonly baseState: StructureState;            // 載入時的初始狀態（供一鍵還原）
  readonly current: StructureState;              // 當前結構狀態
  readonly past: readonly HistoryEntry[];        // Undo 堆疊（最多保留 50 步）
  readonly future: readonly HistoryEntry[];      // Redo 堆疊
  readonly isDirty: boolean;                     // 是否相對於 baseState 有未匯出變更
  readonly selectedAtomIds: ReadonlySet<string>; // 當前選取的物理原子 ID 集合
  readonly multiSelectMode: boolean;             // 多選模式開關（行動裝置觸控友善）
}

export interface SliceFilterParams {
  readonly axis: 'a' | 'b' | 'c';
  readonly min: number; // 分數座標下界（支援跨 0/1 邊界，例如 min: 0.9, max: 0.1）
  readonly max: number;
  readonly wrapBeforeFilter: boolean; // 預設 true
}

export interface RadiusFilterParams {
  readonly centerAtomIndex: number;
  readonly radiusAngstrom: number;
  readonly includeCenter: boolean; // 預設 true
}
```

### 3.2 `history.ts`（不可變 Undo / Redo 狀態機）
- `createEditorState(initial: StructureState): EditorState`：初始化狀態，`past = []`、`future = []`、`isDirty = false`。
- `applyEdit(editor: EditorState, actionLabel: string, transform: (s: StructureState) => StructureState): EditorState`：
  - 執行 `next = transform(editor.current)`；若 `next === editor.current` 則直接回傳原 `editor`（避免無效空操作污染歷史）。
  - 將 `{ state: editor.current, actionLabel }` 推入 `past`（超出 50 步時捨棄最舊一筆），清空 `future`，設 `isDirty = true`。
  - 自動將 `selectedAtomIds` 與 `next.atoms` 同步（保留仍存在的 `id`，移除已刪除或擴胞重生成的舊 `id`）。
- `undo(editor: EditorState): EditorState` 與 `redo(editor: EditorState): EditorState`：還原狀態並同樣清洗 `selectedAtomIds`。
- `resetToBase(editor: EditorState): EditorState`：將 `baseState` 推入 `past` 並恢復為初始結構（保留可 Undo 能力）。

### 3.3 `selection.ts`（批次選取與索引轉換）
- `idsToIndices(state: StructureState, ids: ReadonlySet<string>): number[]`：將 `AtomSite.id` 轉為遞增排序的 0-based `atomIndex` 陣列，供 `src/core/operations.ts` 呼叫。
- `selectByElements(state: StructureState, elements: readonly string[]): Set<string>`：選取所有正規化 `element` 符合清單的原子。
- `selectBySlice(state: StructureState, params: SliceFilterParams): Set<string>`：
  - 先依 `wrapBeforeFilter` 決定使用 `wrapFrac(atom.frac)` 或原始 `atom.frac`。
  - 若 `min <= max`，篩選 `min <= f <= max`；若 `min > max`（跨週期邊界，如 `[0.9, 0.1]`），篩選 `f >= min || f <= max`。
- `selectByRadius(state: StructureState, params: RadiusFilterParams): Set<string>`：
  - 呼叫 M1 `findNeighbors(state, centerAtomIndex, radiusAngstrom)` 找出球形範圍內所有物理原子，解決密集超胞內難以手動點選局部配位層的痛點。

### 3.4 `helpers.ts`（編輯輔助與安全檢查）
- `computeSelectionCentroid(state: StructureState, indices: readonly number[]): { frac: Vec3; cart: Vec3 } | null`：
  - 計算選取原子的幾何中心。**重要細節**：若選取 2 顆或多個跨 PBC 邊界的鄰近原子，應先以第一顆原子為參考，透過最小影像位移向量（`micDistance` 的 `deltaCart`）計算相對位置後取平均，再轉回分數座標並 `wrapFrac`，避免跨邊界兩端原子直接算術平均跑到晶胞正中央！
- `checkOverlap(state: StructureState, candidateFrac: Vec3, minDistance = 0.8): { hasOverlap: boolean; minFound: number; nearestIndex: number | null }`：
  - 新增原子或修改座標時檢查與既有原子的最小 MIC 距離，小於 `0.8 Å` 時提供非阻斷式警告。
- `estimateSupercellSize(state: StructureState, P: Mat3): { determinant: number; resultingAtoms: number; isHeavy: boolean }`：
  - `isHeavy` 當 `resultingAtoms > 2000` 時為 `true`，供 UI 顯示效能確認提示。

---

## 4. `src/viewer/` 與 `src/renderer/` 增量擴充規格

1. **`src/viewer/types.ts` 與 `sceneBuilder.ts`**：
   - `ViewerSettings` 新增 `showSelectiveDynamics: boolean`（預設 `true`，當結構含固定原子時生效）。
   - `RenderAtomInstance` 新增 `readonly isSelected: boolean` 與 `readonly isFixed: boolean`（`selectiveDynamics` 任一軸為 `false`）。
   - `buildRenderScene` 接收 `selectedAtomIds?: ReadonlySet<string>`：凡 `atom.id` 在集合內的原子，其主實例與所有 PBC 邊界影像實例皆標記 `isSelected: true`。
2. **`src/renderer/CrystalViewport.ts`**：
   - 支援同時渲染多個 `isSelected: true` 實例的高亮外環（可使用動態數量或 `InstancedMesh` 渲染選取外圈，避免多選 50 顆原子時建立 50 個獨立 Mesh 導致掉幀）。
   - `isFixed: true` 且 `showSelectiveDynamics: true` 時，於原子外圍繪製低調的十字／鎖定線框提示（可於 ControlPanel 關閉）。
   - 點擊事件回傳 `shiftKey` / `ctrlKey` / `metaKey` 狀態，配合 `EditorState.multiSelectMode` 決定「替換選取」或「切換（Toggle）選取」。

---

## 5. 跨平台編輯與匯出 UI 規格

### 5.1 編輯工具列（`EditorToolbar.tsx`）
- **常駐操作鈕**（桌面頂部欄／行動端底部浮動工具列）：
  - `Undo` / `Redo`（顯示當前可復原步數與上一步動作提示；支援桌面 `Ctrl/Cmd+Z`、`Ctrl/Cmd+Y` / `Ctrl/Cmd+Shift+Z`）。
  - `多選模式（Multi-Select）` 切換按鈕（開啟後行動裝置單指點擊即為「加入／移除選取」，無需按住 Shift 鍵）。
  - `批次選取（Select...）` 開啟 `BatchSelectModal`（支援「依元素」、「依 a/b/c 分數座標切層」、「依選中原子半徑」、全選、反選、清除）。
  - `擴胞（Supercell）`、`新增原子（Add Atom）`、`Wrap [0,1)`、`匯出 POSCAR（Export）`。
- **選取浮動動作列**（當 `selectedAtomIds.size > 0` 且處於 `inspect` 模式時顯示）：
  - 顯示已選數量（例如 `已選 2 顆原子`）。
  - 快速元素按鈕（自動列出當前晶體既有元素 + 「其他元素...」輸入框）$\rightarrow$ 一鍵置換。
  - `刪除（Delete）` 按鈕（支援 `Delete` / `Backspace` 鍵；若刪除後總原子數將為 0 則禁用並提示）。
  - `插入中點` 按鈕（當選取數量 $\ge 2$ 時啟用，直接以 `computeSelectionCentroid` 開啟 `AddAtomModal`）。

### 5.2 屬性與座標編輯區（`AtomEditSection.tsx`，整合進 `InspectorPanel.tsx`）
- **單選狀態（`selectedAtomIds.size === 1`）**：
  - 元素置換輸入框（支援輸入 `Sn`、`Pb_d` 等，即時顯示 `normalizeElementSymbol` 解析結果與標準元素名稱）。
  - 座標編輯器（切換 `Direct` / `Cartesian` 檢視與編輯 `x/a, y/b, z/c` 數值，按 Enter 或「套用座標」提交至 Undo 歷史）。
  - `Selective dynamics` 獨立三軸勾選框（`X`、`Y`、`Z` 是否允許鬆弛 `T`/`F`）。
- **多選狀態（`selectedAtomIds.size > 1`）**：
  - 批次元素置換。
  - 批次相對位移（輸入 $\Delta f_1, \Delta f_2, \Delta f_3$ 或 $\Delta x, \Delta y, \Delta z$ Å，對所有已選原子疊加平移）。
  - 批次 `Selective dynamics` 快捷設定：`全固定 [F F F]`、`全放開 [T T T]`、`僅固定 Z [T T F]`。

### 5.3 擴胞對話框（`SupercellModal.tsx`）
- **簡易模式**：$n_a, n_b, n_c$ 正整數輸入 + 常用預設按鈕（`2×2×1`、`2×2×2`、`3×3×1`、`3×3×3`）。
- **矩陣模式**：$3 \times 3$ 整數變換矩陣 $\mathbf{P}$ 輸入（附常見旋轉超胞預設，如 $\sqrt{2}\times\sqrt{2}\times 1$ `[[1,1,0],[-1,1,0],[0,0,1]]`）。
- 即時顯示新晶格長度、體積倍率 $\det(\mathbf{P})$ 與預估總原子數；若 `resultingAtoms > 2000` 顯示效能警示並建議關閉自動成鍵或確認後執行。

### 5.4 安全 POSCAR 匯出對話框（`ExportModal.tsx`）
- **POTCAR 核對橫幅（置頂必填區）**：
  - 清楚列出匯出檔案的元素順序與各元素數量（例如 `元素順序: Cs  Pb  Sn  Br` / `數量: 8  7  1  24`）。
  - 若 `ExportResult.speciesOrderChanged === true`，顯示醒目琥珀色警告：**「元素種類或排列順序已與原始檔案不同，上傳 VASP 前請務必依上方順序重新拼接 POTCAR！」**
- **匯出參數**：
  - 檔名（預設 `POSCAR`，可改為 `POSCAR_doped` 等）。
  - 座標格式：`Direct`（預設）或 `Cartesian`。
  - 合併同元素（`mergeSpecies`）：預設開啟（確保 VASP 合法連續區塊）；關閉時保留當前排列分組。
  - 元素標籤：`標準符號 (element)` 或 `保留原始後綴 (rawLabel)`。
  - 註解行（第 1 行）與小數位數（`10` / `12` / `16`）。
- **輸出方式**：
  - 唯讀等寬字體文字預覽框（前 40 行或完整捲動檢視）。
  - **「複製到剪貼簿」**（方便直接貼入 SSH / HPC 終端機）與 **「下載檔案」**（強制輸出無 BOM Unix `LF` 純文字）。

---

## 6. 自動化與實機驗收標準

### 6.1 統一驗證指令
維持 `npm run check`（`tsc --noEmit && vitest run && vite build`）**100% 零錯誤通過**。

### 6.2 Vitest 必測清單（`tests/editor/`）
1. **`history.test.ts`**：
   - 連續執行置換、擴胞、刪除後，逐次 `undo` 與 `redo` 皆精準還原 `StructureState` 與 `isDirty` 旗標。
   - 歷史堆疊超過上限（50 步）時正確淘汰最舊紀錄而不崩潰。
   - 執行無效操作（如對空選取執行刪除）不產生冗餘歷史項目。
   - `resetToBase` 可還原初始結構且支援再次 `undo`。
2. **`selection.test.ts`**：
   - `selectByElements` 正確篩選目標元素。
   - `selectBySlice` 正確處理一般區間（`[0.2, 0.5]`）與跨週期邊界區間（`[0.9, 0.1]`）。
   - `selectByRadius` 在非正交晶胞下透過 MIC 正確找出指定半徑內的跨邊界鄰居原子。
   - 刪除原子後，`selectedAtomIds` 自動過濾已不存在的 `id`，不發生索引偏移錯選。
3. **`helpers.test.ts`**：
   - `computeSelectionCentroid` 對跨越 `0.0` / `1.0` 週期邊界的兩顆鄰近原子（例如 `0.98` 與 `0.02`）計算中點時，正確得到 `0.00`（或 `1.00`）而非錯誤的 `0.50`。
   - `checkOverlap` 正確偵測過近原子並回報真實 MIC 距離。
   - `estimateSupercellSize` 正確計算行列式與原子倍增數。

### 6.3 實機與瀏覽器驗收清單
- **跨邊界選取連動**：在預設立方晶胞中開啟「顯示邊界原子」，點選角落 `(0,0,0)` 的任一週期影像，畫面上所有 8 個頂點影像同步亮起選取外環；執行置換後 8 個頂點同步更新顏色與元素。
- **行動觸控工作流**：在手機／平板開啟「多選模式」，依序點選兩顆原子 $\rightarrow$ 點選「插入中點」新增間隙原子 $\rightarrow$ 點選「Undo」撤銷 $\rightarrow$ 點選「匯出 POSCAR」並成功複製純文字或下載無副檔名 `POSCAR`。
- **完整 VASP 閉環驗證**：載入真實 `CONTCAR` $\rightarrow$ 執行 $2 \times 2 \times 2$ 擴胞並置換 1 顆原子 $\rightarrow$ 匯出 `POSCAR`，確認檔案為 Unix `LF`、無速度尾端、元素已合併且系統發出 POTCAR 順序異動提醒。
