# CellStudio — M5 多格式互通（CIF / XYZ）與專案存檔開發規格書（Multi-Format I/O & Project Archive）

## 1. 里程碑目標與嚴格邊界
- **M5 目標**：在既有 M1–M4 架構之上，新增獨立的純 TypeScript 檔案互通層 `src/io/`，打通計算材料研究最常用的 `.cif`（Materials Project / ICSD / COD）與 `.xyz`（標準與 Extended XYZ）進出管線，並實作 `.cellstudio.json` 完整工作區存檔與還原。
- **本階段涵蓋範圍（In-Scope）**：
  1. **CIF 解析與匯出（`cifParser.ts` / `cifWriter.ts`）**：CIF 1.1 詞法解析、晶胞參數 $(a, b, c, \alpha, \beta, \gamma)$ 轉右手系 VASP 列向量矩陣、安全仿射對稱操作展開、懷科夫特殊位置去重、部分佔位／無序位點防呆，以及 P1 標準 CIF 匯出。
  2. **XYZ 解析與匯出（`xyzParser.ts` / `xyzWriter.ts`）**：支援 Extended XYZ（`Lattice="..."`）與非週期分子 XYZ（自動計算包圍盒 Bounding Box 並置中加真空緩衝），以及標準／Extended XYZ 匯出。
  3. **專案狀態存檔（`projectArchive.ts`）**：`.cellstudio.json`（`schemaVersion: 1`）序列化、嚴格執行期 Schema 校驗與完整工作區還原（結構、視覺設定、多面體規則、自訂鍵長截斷、相機視角、對稱性 `symprec`）。
  4. **自動格式偵測與最小 UI 整合**：`CrystalViewport` 補齊相機狀態讀寫 API；`ImportModal` / `ExportModal` / `App.tsx` 支援自動分流載入與多格式匯出（維持現有英文 UI 風格）。
- **明確排除範圍（Out-of-Scope，嚴禁在 M5 實作）**：
  - `(hkl)` 密勒指數晶面、Slab Builder、3D 原子向量場（全部屬於 **M6**）。
  - 設計系統重構、`App.tsx` 大規模拆解與視覺改版（全部屬於 **M7**）。
  - 內建 230 空間群完整對稱表查表（無 symop 表的簡略 CIF 一律視為 P1 並發出明確警告）。
  - 修改 `src/core/` 內任何檔案或公開簽章（**M1 `src/core/` 維持嚴格唯讀**）。
- **AI Studio 執行規範**：
  1. 本階段分為 **Phase 1（純 TS `src/io/` + `tests/io/` 單元測試）→ 審核回流 → Phase 2（`CrystalViewport` 相機讀寫 + `ImportModal` / `ExportModal` / `App.tsx` 整合）**。
  2. 先進入 **Plan Mode**，列出檔案清單、CIF 詞法與對稱算符解析策略及測試案例，確認後再實作。
  3. **嚴格隔離邊界**：`src/io/` 僅允許匯入 `../core` 與（僅限 `projectArchive.ts` 型別引用）`../viewer` 型別定義；**嚴禁**匯入 `three`、`react`、DOM API、`node:*` 或 WASM。所有既有 M1–M4 測試必須維持 100% 通過。

---

## 2. 架構分層與目錄規劃

```text
cell-studio/
├── docs/
│   ├── M1_SPEC.md
│   ├── M2_SPEC.md
│   ├── M3_SPEC.md
│   ├── M4_SPEC.md
│   └── M5_SPEC.md
├── src/
│   ├── core/                     # [M1 嚴格唯讀] 無頭核心引擎（POSCAR/CONTCAR、MIC、operations）
│   ├── io/                       # [M5 新增] 純 TS 多格式互通與專案存檔層（零 UI/Three.js/DOM/Node）
│   │   ├── types.ts              # ImportFormat, IoWarning, StructureImportResult, CameraSnapshotState, ProjectArchiveV1
│   │   ├── errors.ts             # IoParseError（含 format, code, lineNumber）
│   │   ├── detectFormat.ts       # 依檔名與內容啟發式判別 POSCAR / CIF / XYZ / ProjectArchive
│   │   ├── cifParser.ts          # CIF 1.1 詞法分析、晶胞矩陣轉換、安全仿射對稱展開與去重
│   │   ├── cifWriter.ts          # P1 標準 CIF 1.1 匯出器
│   │   ├── xyzParser.ts          # 標準 XYZ（自動包圍盒）與 Extended XYZ 解析器
│   │   ├── xyzWriter.ts          # 標準 / Extended XYZ 匯出器
│   │   ├── projectArchive.ts     # .cellstudio.json 序列化、執行期校驗與安全降級反序列化
│   │   └── index.ts              # 統一匯出入口
│   ├── renderer/
│   │   └── CrystalViewport.ts    # [M5 擴充] 新增 getCameraState() / setCameraState()
│   ├── components/
│   │   ├── ViewportCanvas.tsx    # [M5 擴充] ViewportCanvasHandle 暴露 getCameraState / setCameraState
│   │   ├── ImportModal.tsx       # [M5 擴充] 自動格式偵測、XYZ 真空緩衝設定、.cellstudio.json 載入提示
│   │   ├── ExportModal.tsx       # [M5 擴充] 格式分頁（POSCAR / CIF / XYZ / Project Archive）
│   │   └── WarningBanner.tsx     # [M5 擴充] 支援顯示 IoWarning 警示與資訊提示
│   └── App.tsx                   # [M5 擴充] 統一多格式匯入/拖放分流與專案存檔還原
└── tests/
    ├── core/                     # [M1 既有]
    ├── viewer/                   # [M2–M4 既有]
    ├── editor/                   # [M3 既有]
    ├── symmetry/                 # [M4 既有]
    └── io/                       # [M5 新增]
        ├── fixtures/             # 真實邊界 CIF（MP/ICSD/COD 風格、誤差括號、無序佔位、斜晶）、XYZ、Archive
        ├── detectFormat.test.ts
        ├── cif.test.ts
        ├── xyz.test.ts
        └── projectArchive.test.ts
```

---

## 3. 核心型別與錯誤規格（`src/io/types.ts` & `errors.ts`）

### 3.1 錯誤與警告型別

```ts
import type { StructureState, Vec3 } from '../core';
import type { ProjectionMode, ViewerSettings } from '../viewer';

export type ImportFormat = 'poscar' | 'cif' | 'xyz' | 'project';

export type IoWarningCode =
  | 'CIF_MISSING_SYMOPS_ASSUMED_P1'
  | 'CIF_PARTIAL_OCCUPANCY'
  | 'CIF_DUPLICATE_SITE_MERGED'
  | 'CIF_MULTIPLE_DATA_BLOCKS'
  | 'XYZ_GENERATED_BBOX'
  | 'XYZ_MULTIFRAME_FIRST_ONLY'
  | 'XYZ_LEFT_HANDED_LATTICE'
  | 'ARCHIVE_UNKNOWN_FIELDS_IGNORED';

export interface IoWarning {
  readonly code: IoWarningCode;
  readonly message: string;
}

export interface StructureImportResult {
  readonly format: Exclude<ImportFormat, 'project'>;
  readonly structure: StructureState;
  readonly warnings: readonly IoWarning[];
  readonly metadata?: {
    readonly dataBlockName?: string;
    readonly spaceGroupHint?: string;
    readonly totalFrames?: number;
  };
}

export interface XyzParseOptions {
  readonly vacuumPadding?: number; // 非週期 XYZ 單側真空緩衝（Å），預設 5.0（總寬度 +10.0 Å）
  readonly minBoxEdge?: number;    // 最小包圍盒邊長（Å），預設 10.0
}

export interface XyzExportOptions {
  readonly extended?: boolean;     // 預設 true（第 2 行寫入 Lattice="..." Properties=...）
  readonly precision?: number;     // 預設 8
  readonly comment?: string;
}

export interface CifExportOptions {
  readonly dataBlockName?: string; // 預設 'cellstudio_structure'（僅允許 ASCII 安全字元）
  readonly precision?: number;     // 預設 8
}
```

### 3.2 相機狀態與 `.cellstudio.json` Schema（`schemaVersion: 1`）

```ts
export interface CameraSnapshotState {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  readonly projection: ProjectionMode;
  readonly orthoHalfHeight: number;
  readonly fov: number;
}

export interface ProjectArchiveV1 {
  readonly schemaVersion: 1;
  readonly appName: 'CellStudio';
  readonly savedAt: string;                      // ISO 8601 時間戳記
  readonly sourceLabel: string;                  // 檔名顯示標籤
  readonly structure: {
    readonly base: StructureState;               // 初始基準結構（保留 Reset 能力）
    readonly current: StructureState;            // 當前編輯結構（不序列化 50 步 Undo 堆疊以控管體積）
  };
  readonly viewerSettings: ViewerSettings;       // 含 polyhedronRules, customCutoffs, opacity 等
  readonly cameraState: CameraSnapshotState | null;
  readonly symmetry: {
    readonly symprec: number;
  };
}
```

- **`IoParseError`（`src/io/errors.ts`）**：繼承 `Error`，包含 `readonly format: ImportFormat`、`readonly code: string` 與選填 `readonly lineNumber?: number`（1-based）。

---

## 4. CIF 解析與匯出規格（`cifParser.ts` & `cifWriter.ts`）

### 4.1 `cifParser.ts`（強制涵蓋以下所有規則與 Edge Cases）
1. **CIF 1.1 詞法分析（Tokenizer）**：
   - 相容 `CRLF`/`LF`、UTF-8 BOM、`#` 行註解（非引號內）。
   - 正確解析單引號 `'...'`、雙引號 `"..."`、以及行首分號多行文字區塊 `; ... ;`。
   - 所有 CIF tag（如 `_cell_length_a`、`_atom_site_fract_x`）比對皆採**大小寫不敏感**。
   - 支援多 `data_` 區塊：掃描並選取第一個同時具備晶胞參數與 `_atom_site` 迴圈的區塊；若檔案含多個有效 `data_` 區塊，記錄 `CIF_MULTIPLE_DATA_BLOCKS` 警告。
2. **數值與標準誤差清洗**：
   - 剝離實驗誤差括號：`5.8742(12)` $\rightarrow$ `5.8742`、`0.2500(5)` $\rightarrow$ `0.2500`、`-0.125(3)` $\rightarrow$ `-0.125`。
   - 辨識 CIF 特殊缺值標記 `?` 與 `.`（不可解析為 `NaN` 崩潰；若座標或晶胞參數缺失則拋出 `IoParseError`）。
3. **晶胞參數轉 VASP 右手系列向量矩陣**：
   - 讀取 `_cell_length_a/b/c` 與 `_cell_angle_alpha/beta/gamma`（單位：度，轉弧度計算）。
   - 依標準結晶學慣例建立列向量矩陣 $\mathbf{A} = [\mathbf{a}_1; \mathbf{a}_2; \mathbf{a}_3]$：
     - $\mathbf{a}_1 = [a, 0, 0]$
     - $\mathbf{a}_2 = [b\cos\gamma,\; b\sin\gamma,\; 0]$
     - $c_x = c\cos\beta$
     - $c_y = \dfrac{c(\cos\alpha - \cos\beta\cos\gamma)}{\sin\gamma}$
     - $c_z = \sqrt{c^2 - c_x^2 - c_y^2}$
   - 驗證 $\sin\gamma > 10^{-8}$ 且 $c^2 - c_x^2 - c_y^2 > 10^{-10}$，否則拋出無效晶胞角度錯誤。
4. **元素符號與價態剝離**：
   - 優先讀取 `_atom_site_type_symbol`，若缺失則退回 `_atom_site_label`。
   - 先剝離常見離子價態後綴（如 `Pb2+`、`Br1-`、`O2-`、`Fe3+`、`Sn+2`、`Cl-` $\rightarrow$ `Pb`、`Br`、`O`、`Fe`、`Sn`、`Cl`），再呼叫 M1 `normalizeElementSymbol` 正規化。
5. **安全仿射對稱操作解析器（嚴禁 `eval` / `new Function`）**：
   - 優先讀取 `_space_group_symop_operation_xyz`，其次讀取舊版 `_symmetry_equiv_pos_as_xyz`。
   - 每條對稱操作為逗號分隔之三元線性表達式（例如 `'-x+1/2, y-1/2, -z+1/3'`、`'+y, -x+y, z+5/6'`、`'-0.5+x, 0.5-y, z'`）。
   - 實作純數學剖析器，將每分量解析為 $c_x x + c_y y + c_z z + t$（支援正負號、分數 `p/q`、小數與係數省略），套用至每筆不對稱單元原子。
   - **缺省 symop 處理**：若檔案未提供對稱操作表，套用恆等操作 `(x, y, z)`；若同時偵測到空間群編號 $> 1$ 或符號非 `P1`/`P 1`，則記錄 `CIF_MISSING_SYMOPS_ASSUMED_P1` 警告。
6. **去重與部分佔位（Partial Occupancy）防呆**：
   - 展開後所有分數座標先經 M1 `wrapFrac` 歸一至 $[0, 1)$。
   - 使用 M1 `micDistance` 比對既有展開原子（容差 `0.05 Å`）：
     - **同元素重疊**（懷科夫特殊位置展開重複）：靜默去重（不重複加入）。
     - **不同元素重疊或 `_atom_site_occupancy < 1 - 1e-3`**：記錄 `CIF_PARTIAL_OCCUPANCY` 警告；遇重疊時僅保留佔位率較高者（相等時保留先出現者），確保輸出的 `StructureState` 無 $0\text{ Å}$ 原子重疊，可直接安全匯出 VASP `POSCAR`。
7. **輸出 `StructureState` 正規化**：
   - 生成穩定唯一 `AtomSite.id`（`a1..aN`）、`hasSelectiveDynamics: false`、`originalCoordMode: 'Direct'`、`sourceSpeciesOrder` 依最終出現順序建立。

### 4.2 `cifWriter.ts`
- 從 `state.lattice` 計算 $(a, b, c, \alpha, \beta, \gamma)$ 與體積 $V = |\det(\mathbf{A})|$。
- 輸出標準 P1 CIF 1.1（Unix `LF`、無 BOM、清理 `-0.0`）：
  - `data_<safeName>`
  - `_cell_length_a/b/c`、`_cell_angle_alpha/beta/gamma`、`_cell_volume`
  - `_space_group_name_H-M_alt 'P 1'`、`_space_group_IT_number 1`
  - `loop_ _space_group_symop_operation_xyz 'x, y, z'`
  - `loop_` 輸出 `_atom_site_label`（如 `Cs1`, `Pb1`）、`_atom_site_type_symbol`、`_atom_site_fract_x/y/z`（`wrapFrac` 歸一後以 `precision` 輸出）、`_atom_site_occupancy`（`1.0000`）。

---

## 5. XYZ 解析與匯出規格（`xyzParser.ts` & `xyzWriter.ts`）

### 5.1 `xyzParser.ts`
1. **基本格式**：第 1 行為正整數原子數 $N$；第 2 行為註解行；第 $3 \dots N+2$ 行為 `<element> <x> <y> <z> [extra...]`（忽略第 4 欄後的額外欄位如受力或電荷）。
2. **Extended XYZ 晶格支援**：
   - 偵測第 2 行是否包含 `Lattice="ax ay az bx by bz cx cy cz"`（支援大小寫不敏感與單／雙引號）。
   - 若存在且含 9 個有限數值，組成列向量晶格矩陣 $\mathbf{A}$，透過 M1 `cartToFrac` 計算分數座標；若 $\det(\mathbf{A}) < 0$，記錄 `XYZ_LEFT_HANDED_LATTICE` 警告。
3. **非週期分子自動包圍盒（Bounding Box）**：
   - 若無 `Lattice` 定義，計算所有原子笛卡兒座標範圍 $[x_{\min}, x_{\max}]$、$[y_{\min}, y_{\max}]$、$[z_{\min}, z_{\max}]$。
   - 正交晶格邊長設為 $L_\alpha = \max(\text{span}_\alpha + 2 \times \text{vacuumPadding},\; \text{minBoxEdge})$。
   - 將分子包圍盒中心平移至晶胞中心 $(L_x/2, L_y/2, L_z/2)$ 後轉為分數座標，並記錄 `XYZ_GENERATED_BBOX` 警告（說明已自動建立包圍盒尺寸）。
4. **多幀軌跡處理**：讀滿第 1 幀 $N$ 顆原子後，若後方仍有非空行且符合下一幀標頭，記錄 `XYZ_MULTIFRAME_FIRST_ONLY` 警告並安全截斷。

### 5.2 `xyzWriter.ts`
- 第 1 行寫入 `state.atoms.length`。
- 第 2 行：
  - `extended: true`（預設）：寫入 `Lattice="ax ay az bx by bz cx cy cz" Properties=species:S:1:pos:R:3`（若提供 `comment` 則附加安全註解）。
  - `extended: false`：寫入 `comment ?? state.comment`。
- 第 $3 \dots N+2$ 行：以 M1 `fracToCart` 計算笛卡兒座標，輸出 `${atom.element}${x} ${y}${z}`（清理 `-0.0`，Unix `LF`）。

---

## 6. 專案存檔規格（`projectArchive.ts`）

- **`serializeProjectArchive(params): string`**：產出縮排 2 空白、Unix `LF` 的 `ProjectArchiveV1` JSON 字串。
- **`deserializeProjectArchive(rawText: string): { archive: ProjectArchiveV1; warnings: readonly IoWarning[] }`**：
  - 嚴格執行期校驗：
    - 必須為有效 JSON 物件且 `schemaVersion === 1`。
    - 驗證 `structure.current`（合法 $3 \times 3$ 非奇異有限數值晶格、至少 1 顆合法原子、座標皆有限數值）；若 `structure.base` 缺失或無效則安全降級為 `structure.current`。
    - `viewerSettings` 與 `DEFAULT_VIEWER_SETTINGS` 淺合併，驗證數值範圍（如 `bondTolerance`、`polyhedronOpacity`），確保舊版或手改檔案缺欄位不會崩潰。
    - `cameraState` 若存在則驗證 `position/target/up` 為有限 `Vec3` 且 `projection` 合法；損毀時降級為 `null`（還原時自動 `resetView()`）。
    - `symmetry.symprec` 驗證為正有限數值，否則退回預設 `1e-3`。
    - 遇到未知頂層欄位時安全忽略並記錄 `ARCHIVE_UNKNOWN_FIELDS_IGNORED` 警告。

---

## 7. 格式自動偵測規格（`detectFormat.ts`）

`detectImportFormat(content: string, filename?: string): ImportFormat`：
1. **副檔名優先提示（仍搭配內容交叉確認）**：
   - `.cellstudio.json` / `.json` 且內容以 `{` 開頭並含 `"schemaVersion"` $\rightarrow$ `'project'`。
   - `.cif` $\rightarrow$ `'cif'`。
   - `.xyz` / `.extxyz` $\rightarrow$ `'xyz'`。
2. **無副檔名或貼上文字之內容嗅探（Content Sniffing）**：
   - 去除 BOM 與空白後，以 `{` 開頭且含 `"schemaVersion"` 與 `"CellStudio"` $\rightarrow$ `'project'`。
   - 含行首 `data_` 或同時出現 `_cell_length_a` 與 `_atom_site_` $\rightarrow$ `'cif'`。
   - 第 1 行恰為單一正整數 $N$、且第 3 行符合 `<1–2字母元素> <float> <float> <float>` 格式 $\rightarrow$ `'xyz'`。
   - 其餘預設回傳 `'poscar'`（交由 M1 `parsePoscar` 處理並回報精準行號錯誤）。

---

## 8. 渲染器相機 API 與最小 UI 整合規格（Phase 2）

### 8.1 `CrystalViewport.ts` 與 `ViewportCanvas.tsx`
- `CrystalViewport` 新增：
  - `getCameraState(): CameraSnapshotState`：讀取當前啟用相機（正交或透視）之 `position`、`controls.target`、`up`、`projection`、`orthoHalfHeight`、`fov`。
  - `setCameraState(state: CameraSnapshotState): void`：套用投影模式、相機位置／目標／向上向量、正交視錐半高，呼叫 `controls.update()` 與立即重繪。
- `ViewportCanvasHandle` 暴露 `getCameraState` 與 `setCameraState` 供 `App.tsx` 呼叫。

### 8.2 `ImportModal.tsx`、`ExportModal.tsx` 與 `App.tsx`
- **無 `accept` 限制鐵律**：檔案選擇器維持不設受限 `accept`，確保 Android / iOS 可同時選取無副檔名 `POSCAR`/`CONTCAR` 與 `.cif`/`.xyz`/`.cellstudio.json`。
- **統一匯入分流（檔案選取、全視窗拖放、文字貼上）**：
  - 呼叫 `detectImportFormat(text, filename)` 自動分流：
    - `'poscar'` $\rightarrow$ 既有 M1 `parsePoscar` 流程。
    - `'cif'` $\rightarrow$ `parseCif` $\rightarrow$ 載入 `StructureState` 並透過 `WarningBanner` 顯示 `IoWarning`（如部分佔位或缺少 symops）。
    - `'xyz'` $\rightarrow$ `parseXyz`（於 `ImportModal` 提供可調 `Vacuum Padding (Å)` 預設 `5.0`）$\rightarrow$ 載入並顯示自動包圍盒資訊列。
    - `'project'` $\rightarrow$ `deserializeProjectArchive` $\rightarrow$ 完整還原 `EditorState`（`base` + `current`，並設為 clean）、`ViewerSettings`、`symprec`、以及於新場景套用完成後透過 `setCameraState` 恢復視角（不觸發覆蓋視角的 `resetView()`）。
- **多格式匯出（`ExportModal.tsx`）**：
  - 頂部新增格式分頁：`POSCAR`（維持 M3 完整功能與 POTCAR 順序異動警示）、`CIF`（P1 標準匯出與預覽）、`XYZ`（可切換 Extended / Plain XYZ 與預覽）、`Project (.cellstudio.json)`（顯示包含項目摘要：Structure + Settings + Polyhedra + Camera + Symmetry，支援下載 `${baseName}.cellstudio.json`）。
  - 僅在成功匯出 `POSCAR` / `CIF` / `XYZ` / `.cellstudio.json` 後皆可視需要觸發 `markClean()`。

---

## 9. 自動化與實機驗收標準

### 9.1 統一驗證指令
維持 `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）**100% 零錯誤通過**。

### 9.2 Vitest 必測清單（`tests/io/`）
1. **`detectFormat.test.ts`**：正確辨識帶副檔名與無副檔名之 POSCAR、CIF、XYZ、Extended XYZ、`.cellstudio.json`。
2. **`cif.test.ts`**：
   - 立方 `CsPbBr3`（`Pm-3m`，僅 3 筆不對稱單元＋48 條對稱操作）正確展開為 5 顆原子、去重無殘留、晶格體積與原參數誤差 $< 10^{-8}$。
   - 非正交六方（$\gamma = 120^\circ$）與三斜／單斜 CIF（含誤差括號 `5.874(2)`、`Pb2+` 價態、`;...;` 多行註解）正確建構右手系晶格矩陣（$\det(\mathbf{A}) > 0$）。
   - 無序／部分佔位 CIF（同一點 `Pb 0.7` 與 `Sn 0.3`）觸發 `CIF_PARTIAL_OCCUPANCY` 且保留 `Pb` 無 $0\text{ Å}$ 重疊。
   - 缺少 symop 表的非 P1 CIF 觸發 `CIF_MISSING_SYMOPS_ASSUMED_P1`。
   - **CIF Round-trip**：`parseCif(writeCif(state))` 晶格參數與笛卡兒座標誤差 $< 10^{-6}\text{ Å}$。
3. **`xyz.test.ts`**：
   - 非週期分子（如 `H2O` / `CH4`）正確建立包圍盒、置中於 `(0.5, 0.5, 0.5)`、分子內部鍵長完全保留且觸發 `XYZ_GENERATED_BBOX`。
   - Extended XYZ（含 `Lattice="..."`）正確還原晶格與分數座標。
   - 多幀 XYZ 僅取第 1 幀並觸發 `XYZ_MULTIFRAME_FIRST_ONLY`。
   - **XYZ Round-trip**：`parseXyz(writeXyz(state, { extended: true }))` 誤差 $< 10^{-6}\text{ Å}$。
4. **`projectArchive.test.ts`**：
   - 完整 `ProjectArchiveV1`（含 `polyhedronRules`、`customCutoffs`、`cameraState`、`symprec`）序列化後反序列化完全一致。
   - 損毀 JSON、錯誤 `schemaVersion` 拋出明確 `IoParseError`；缺少選填設定欄位或含未知欄位時安全降級不崩潰。

### 9.3 實機與瀏覽器驗收清單
- 從 Materials Project / ICSD 取得真實 `.cif` 拖放進 CellStudio $\rightarrow$ 正確展開晶胞並 3D 渲染 $\rightarrow$ 直接於 `ExportModal` 匯出合法 Unix `LF` `POSCAR`。
- 調整視角、開啟多面體規則與透明度、修改 `symprec` $\rightarrow$ 匯出 `.cellstudio.json` $\rightarrow$ 重整瀏覽器頁面後拖放該 `.cellstudio.json` $\rightarrow$ 確認結構、多面體配色／透明度、以及 3D 相機視角完全恢復原狀。
