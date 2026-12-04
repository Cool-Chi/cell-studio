# CellStudio — M2 跨平台 3D 檢視器與 PWA 開發規格書（3D Viewer + PWA）

## 1. 里程碑目標與嚴格邊界
- **M2 目標**：在既有的 M1 無頭核心引擎（`src/core/`）之上，建置支援 Windows 桌面與行動裝置（手機、平板）的 3D 晶體結構檢視器與離線 PWA。
- **本階段涵蓋範圍（In-Scope）**：
  1. 跨平台檔案匯入（拖放、檔案選擇器、純文字貼上、內建示範結構）與解析警告顯示。
  2. 基於 `Three.js` `InstancedMesh` 的高效能 3D 渲染（球棍模型、填充模型、晶胞框、RGB 晶軸、跨 PBC 雙色半鍵、邊界週期影像原子）。
  3. 相機控制（觸控友善 OrbitControls、正交投影／透視投影無縫切換、沿晶軸 $a/b/c$ 與倒晶格方向 $a^*/b^*/c^*$ 視角對齊、角落軸向 Gizmo）。
  4. 唯讀互動檢視與量測（點選原子顯示資訊、射線穿透多候選清單、2 點鍵長與 3 點鍵角量測）。
  5. 響應式介面（桌面側欄／行動端底部抽屜）與離線可用 PWA 封裝。
- **明確排除範圍（Out-of-Scope，嚴禁在 M2 實作）**：
  - 原子置換、刪除、新增、擴胞編輯、Selective Dynamics 修改、Undo/Redo、POSCAR 匯出介面（全部屬於 **M3**）。
  - 配位多面體（Coordination Polyhedra）繪製、`moyo-wasm` 對稱性偵測、高解析度 PNG 截圖匯出（全部屬於 **M4**）。
  - CHGCAR / LOCPOT 體積電子密度等值面渲染。
- **AI Studio 執行規範**：
  1. 先進入 **Plan Mode**，列出預計新增／修改的檔案、依賴套件清單、關鍵渲染與互動決策，待確認後再編寫程式碼。
  2. **嚴禁破壞 `src/core/` 架構隔離**：不得在 `src/core/` 引入 React、Three.js 或 DOM API；非經明確核准不得修改 M1 既有公開介面，且所有既有 75 個核心測試必須持續通過。

---

## 2. 技術棧選型與架構分層
- **前端與建置**：`React` + `TypeScript (strict: true)` + `Vite` + `Tailwind CSS`（或極簡 CSS 模組，由 Plan Mode 擇一定案）。
- **3D 渲染引擎**：**直接使用純 `three`（含 `three/examples/jsm/controls/OrbitControls`）**，封裝於獨立的命令式控制器 `CrystalViewport`，不引入 `@react-three/fiber`（避免 React 主版本相依衝突、雙相機切換黑箱問題與行動端 WebGL 資源洩漏）。
- **PWA**：`vite-plugin-pwa`（離線預快取所有靜態資源，支援桌面與行動裝置「加入主畫面」）。
- **單向資料流架構**：
  `StructureState (src/core)` $\rightarrow$ `RenderSceneData (src/viewer, 純 TS 可單元測試)` $\rightarrow$ `CrystalViewport (src/renderer, Three.js)`。
  UI 元件不可直接操作 Three.js Mesh，所有視覺計算須先經 `src/viewer/` 產出純資料結構。

### 目錄規劃

```text
cell-studio/
├── docs/
│   ├── M1_SPEC.md
│   └── M2_SPEC.md
├── public/
│   └── icons/                  # PWA SVG/PNG 圖示（192x192, 512x512, maskable）
├── src/
│   ├── core/                   # [M1 唯讀] 無頭核心引擎
│   ├── viewer/                 # [M2 新增] 純 TS 視覺資料投影層（零 Three.js/DOM 依賴）
│   │   ├── types.ts            # RenderAtomInstance, RenderBondSegment, ViewerSettings, MeasurementResult
│   │   ├── cpkPalette.ts       # 週期表 CPK 配色與視覺顯示半徑（與 core/elements.ts 解耦）
│   │   ├── sceneBuilder.ts     # PBC 邊界原子展開、跨邊界雙色半鍵計算、晶胞頂點與包圍盒
│   │   ├── measurement.ts      # 基於具體週期影像實例的 2 點鍵長與 3 點鍵角計算
│   │   ├── cameraMath.ts       # 正交/透視視錐等比例換算、a/b/c 與 a*/b*/c* 視角向量計算
│   │   └── samples.ts          # 內建示範結構（立方 CsPbBr3、六方/畸變樣本）
│   ├── renderer/               # [M2 新增] Three.js 渲染與互動控制器
│   │   ├── CrystalViewport.ts  # 場景管理、InstancedMesh 更新、雙相機、Raycaster、資源釋放
│   │   └── AxisGizmo.ts        # 角落同步旋轉的 a/b/c 座標軸指示器
│   ├── components/             # [M2 新增] 跨平台響應式 React UI
│   │   ├── ViewportCanvas.tsx  # 掛載 CrystalViewport 與觸控手勢防干擾包裝層
│   │   ├── ImportModal.tsx     # 檔案選擇、拖放、純文字貼上與範本切換
│   │   ├── WarningBanner.tsx   # 顯示 StructureState.warnings 與解析錯誤（含 lineNumber）
│   │   ├── ControlPanel.tsx    # 顯示樣式、PBC 邊界、鍵長倍率、投影與軸向視角控制
│   │   ├── InspectorPanel.tsx  # 選取原子屬性、量測結果面板（桌面側欄／行動底部抽屜）
│   │   └── HitDisambiguationMenu.tsx # 射線穿透多顆原子時的候選浮動選單
│   ├── App.tsx
│   ├── main.tsx
│   └── index.css
├── tests/
│   ├── core/                   # [M1 既有] 75 個核心單元測試
│   └── viewer/                 # [M2 新增] 純 TS 視覺投影與量測單元測試
│       ├── sceneBuilder.test.ts
│       ├── measurement.test.ts
│       └── cameraMath.test.ts
├── index.html
├── vite.config.ts              # 含 VitePWA 設定
└── package.json
```

---

## 3. 純資料投影層規格（`src/viewer/`）

此層**不可**匯入 `three` 或 DOM API，確保所有幾何投影與量測邏輯皆可由 Vitest 直接測試。

### 3.1 核心視覺資料型別（`src/viewer/types.ts`）

```ts
import type { Vec3 } from '../core';

export type DisplayStyle = 'ball-and-stick' | 'space-filling' | 'stick';
export type ProjectionMode = 'orthographic' | 'perspective';
export type AxisPreset = '+a' | '-a' | '+b' | '-b' | '+c' | '-c' | '+a*' | '+b*' | '+c*';

export interface ViewerSettings {
  readonly displayStyle: DisplayStyle;
  readonly projection: ProjectionMode;
  readonly showUnitCell: boolean;
  readonly showBoundaryAtoms: boolean;    // 預設 true（展開 frac ∈ [-eps, 1+eps] 邊界影像）
  readonly boundaryTolerance: number;     // 預設 0.02（分數座標容差）
  readonly bondTolerance: number;         // 預設 1.15（共價半徑和倍率，範圍 0.6–1.6）
  readonly customCutoffs: Readonly<Record<string, number>>; // 選用：依 "El1-El2"（字母排序）覆寫截斷半徑(Å)
  readonly atomRadiusScale: number;       // 球棍模式半徑縮放（預設 0.45）
  readonly bondRadius: number;            // 化學鍵圓柱半徑（預設 0.12 Å）
}

export interface RenderAtomInstance {
  readonly instanceKey: string;           // `${atomIndex}:${shift[0]},${shift[1]},${shift[2]}`
  readonly atomIndex: number;             // 對應 StructureState.atoms 的 0-based 索引
  readonly imageShift: Vec3;              // 整數週期平移向量 [nx, ny, nz]
  readonly element: string;
  readonly rawLabel: string;
  readonly frac: Vec3;                    // 展開後實際分數座標（含 imageShift）
  readonly cart: Vec3;                    // 實際笛卡兒座標（Å）
  readonly colorHex: string;
  readonly radius: number;                // 依 displayStyle 計算出的渲染半徑（Å）
  readonly isBoundaryImage: boolean;      // imageShift !== [0,0,0]
}

export interface RenderBondHalf {
  readonly from: Vec3;                    // 起始端（原子中心）
  readonly to: Vec3;                      // 終點（鍵中點）
  readonly colorHex: string;              // 對應起始原子 CPK 顏色
  readonly radius: number;
  readonly atomAKey: string;
  readonly atomBKey: string;
}

export interface RenderSceneData {
  readonly atoms: readonly RenderAtomInstance[];
  readonly bondHalves: readonly RenderBondHalf[];
  readonly unitCellEdges: readonly (readonly [Vec3, Vec3])[]; // 12 條晶胞稜線
  readonly center: Vec3;                  // 幾何中心（Å），供相機預設對準
  readonly boundingRadius: number;        // 包圍球半徑（Å），供 Fit-to-View 計算
}
```

### 3.2 `cpkPalette.ts`
- 提供 Z = 1–118 常見元素標準 CPK／Jmol 配色表（Hex 字串）與未知元素（如 VASP 4 `X1`）預設灰紫色 `#A855F7`。
- 視覺顯示半徑直接複用 `src/core/elements.ts` 的共價半徑作為基底：
  - `ball-and-stick`：`covalentRadius * atomRadiusScale`
  - `space-filling`：`covalentRadius * 1.45`（或獨立 VdW 半徑表）
  - `stick`：球半徑等於 `bondRadius`（作為鍵結轉角圓頭）。

### 3.3 `sceneBuilder.ts`
1. **PBC 邊界原子展開（Boundary Expansion）**：
   - 先將每顆原子的 `frac` 歸一至基底區間（透過 `wrapFrac` 算出主影像位移 `baseShift`）。
   - 當 `showBoundaryAtoms: true` 時，針對每個軸向檢查展開後的分數座標是否落於 `[-boundaryTolerance, 1 + boundaryTolerance]`，自動補齊位於晶胞頂點、稜邊與面上的週期影像原子（例如 `(0, 0, 0)` 會生成 8 個頂點實例）。
   - 所有產出的實例必須以 `(atomIndex, imageShift)` 去重，避免重複疊加渲染。
2. **跨 PBC 成鍵與雙色半鍵生成**：
   - 針對當前畫面上可見的 `RenderAtomInstance` 配對（或透過 `findNeighbors` 找出有效鍵結再對應至可見實例），當兩實例歐氏距離 $0.1\text{ Å} < d \le R_{\text{cutoff}}(E_1, E_2)$ 時建立化學鍵。
   - 截斷半徑 $R_{\text{cutoff}}(E_1, E_2)$ 優先查 `customCutoffs[sortedPairKey]`，未設定時採 `(r_cov(E1) + r_cov(E2)) * bondTolerance`。
   - 每條化學鍵拆分為兩段 `RenderBondHalf`（各自從原子中心延伸至中點 $\mathbf{m} = (\mathbf{r}_1 + \mathbf{r}_2)/2$），呈現 VESTA 風格的雙色鍵結。
   - 同一對無向實例 `(atomAKey, atomBKey)` 僅能生成一次鍵結。
3. **晶胞線框**：由原點 $\mathbf{0}$ 與 $\mathbf{a}_1, \mathbf{a}_2, \mathbf{a}_3$ 產生 12 條邊，另獨立標註三條主晶軸線段供 RGB 上色（$\mathbf{a}_1$ 紅、$\mathbf{a}_2$ 綠、$\mathbf{a}_3$ 藍）。

### 3.4 `measurement.ts`
- **必須基於實際點選的 `RenderAtomInstance` 笛卡兒座標 `cart` 計算**（而非盲目對 `atomIndex` 跑 MIC），以支援跨越邊界影像或大於半個晶胞長度的真實幾何量測。
- `measureDistance(a: RenderAtomInstance, b: RenderAtomInstance)`: 回傳距離（Å）與向量差。
- `measureAngle(a: RenderAtomInstance, vertex: RenderAtomInstance, c: RenderAtomInstance)`: 以中間點為頂點計算 $\angle ABC$（單位：度 `0°–180°`），並防範 `Math.acos` 浮點溢位（須 clamp 至 `[-1, 1]`）及零長度向量錯誤。

### 3.5 `cameraMath.ts`
- **雙投影視錐同步換算**：給定相機至目標距離 $d$、透視視角 `fovDeg` 與畫面長寬比 `aspect`，計算使畫面物體視覺大小維持不變的正交視錐半高 $h = d \cdot \tan(\text{fov} / 2)$。
- **軸向視角計算**：
  - 晶軸方向（`+a`, `+b`, `+c` 及反向）：相機位於 `center + unit(v) * distance` 看向 `center`。
  - 倒晶格／晶面法線方向（`+a*` $\propto \mathbf{a}_2 \times \mathbf{a}_3$、`+b*` $\propto \mathbf{a}_3 \times \mathbf{a}_1$、`+c*` $\propto \mathbf{a}_1 \times \mathbf{a}_2$）：確保在非正交晶胞（六方、單斜、三斜）下可精準正視 $bc$、$ca$、$ab$ 晶面。
  - 自動選取不與視線共線的 `up` 向量，避免萬向節鎖死或畫面翻轉。

---

## 4. Three.js 渲染控制器規格（`src/renderer/`）

### 4.1 `CrystalViewport.ts`
- **高效能渲染**：
  - 所有原子使用單一 `THREE.InstancedMesh`（高細分球體 `SphereGeometry(1, 24, 16)`，支援 `setMatrixAt` + `setColorAt`）。
  - 所有化學鍵半段使用單一 `THREE.InstancedMesh`（單位圓柱 `CylinderGeometry(1, 1, 1, 16, 1, false)`，透過四元數對齊方向向量）。
  - 選取高亮效果（Selection Highlight）：以獨立的發光外環或線框球覆蓋在被選中的原子實例上；量測模式下繪製 3D 虛線連線與螢幕投影浮動標籤（HTML Overlay，確保高 DPI 字體清晰）。
- **照明與材質**：
  - 採柔和科學視覺化打光（Ambient + Key Directional + Rim/Fill Directional 跟隨相機或固定偏角），避免晶體背面全黑看不清原子顏色；支援淺色／深色畫布背景切換（預設深灰或純白皆可，須確保晶胞線框與文字高對比）。
- **效能與跨平台保護**：
  - `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))`，禁止行動端以 DPR 3+ 渲染導致發熱掉幀。
  - 監聽 `ResizeObserver` 即時更新正交與透視相機長寬比。
  - 實作完整 `dispose()`（釋放 Geometry、Material、Controls 與事件監聽）及 `webglcontextlost` / `webglcontextrestored` 恢復提示。
- **Raycasting 與多候選穿透偵測**：
  - 點擊時須區分「純點擊（Tap/Click）」與「拖曳旋轉（Orbit Drag）」（移動距離門檻 $\le 6\text{ px}$ 才視為選取）。
  - 呼叫 `raycaster.intersectObject(atomInstancedMesh)` 取得所有沿射線命中的實例，並依距離由近到遠排序回傳給 UI：
    - 命中 1 顆：直接選取。
    - 命中 $> 1$ 顆（重疊／深處原子）：預設高亮最近者，同時回傳候選清單（含元素、1-based 原子索引、分數座標與距離）供 `HitDisambiguationMenu` 讓使用者精準切換。

### 4.2 `AxisGizmo.ts`
- 固定於畫布左下角（或右下角避開行動端按鈕）的小型覆蓋視圖，顯示紅($a$)、綠($b$)、藍($c$)三條晶格方向軸（反映真實非正交晶胞夾角，而非僅固定直角座標軸），隨主相機旋轉即時同步。

---

## 5. 跨平台響應式 UI 與 PWA 規格

### 5.1 檔案匯入與容錯
- **檔案選擇器嚴禁設定受限的 `accept` 屬性**（避免 Android / iOS 將無副檔名的 `POSCAR` / `CONTCAR` 變灰無法選取）。
- 支援四種載入途徑：
  1. 檔案選擇按鈕（單檔開啟）。
  2. 桌面全視窗拖放（Drag & Drop）。
  3. **「貼上文字」對話框**（直接貼入 POSCAR / CONTCAR 原文解析，便於從終端機複製）。
  4. 內建示範結構選單（啟動時自動載入預設範例，例如立方鈣鈦礦 `CsPbBr3`，讓畫面立即可互動）。
- 解析失敗（捕捉 `PoscarParseError`）時，以清楚的錯誤提示顯示出錯行號（`lineNumber`）與原因；解析成功但含 `warnings` 時，顯示可摺疊警告橫幅（如左手系、VASP 4 暫代符號、CONTCAR 速度區塊已截斷）。

### 5.2 檢視與量測互動
- **頂部／浮動快速工具列**：匯入檔案、正交／透視切換、軸向視角（$a, b, c, a^*, b^*, c^*$）與「置中復位（Reset View）」、切換「檢視模式／量測模式」。
- **顯示設定控制**：
  - 樣式切換：`Ball & Stick` / `Space Filling` / `Stick`。
  - 開關：顯示晶胞框、顯示 PBC 邊界原子。
  - 滑桿：鍵長截斷倍率（`0.6`–`1.6`）、原子球大小。
  - 元素對自訂截斷半徑清單（依目前結構包含的元素自動列出配對，允許覆寫單一配對的截斷半徑 Å）。
- **檢視器與量測面板**：
  - 結構摘要：化學式、總原子數、晶格參數（$a, b, c, \alpha, \beta, \gamma$ 與晶胞體積 $V$）。
  - 選取原子明細：元素、原始標籤、1-based 索引、分數座標、笛卡兒座標、週期影像位移 `(nx, ny, nz)`、`Selective dynamics` 狀態。
  - 量測模式：支援依序點選最多 3 個實例（點第 4 個時自動重設或提供「清除量測」按鈕），即時顯示：
    - 選 2 顆：鍵長 $d_{12}$ (Å)。
    - 選 3 顆：鍵長 $d_{12}$、$d_{23}$ (Å) 與夾角 $\angle 1-2-3$ (°)。

### 5.3 行動端體驗與 PWA 規範
- **防瀏覽器手勢衝突**：3D 畫布容器強制設定 `touch-action: none`、`user-select: none` 與 `overscroll-behavior: none`，防止單指旋轉觸發下滑重整或雙指縮放造成網頁整體放大。
- **響應式版面**：
  - 寬螢幕（$\ge 768\text{px}$）：畫布佔主體，右側可收合控制／檢視側欄。
  - 行動螢幕（$< 768\text{px}$）：全螢幕畫布 + 精簡浮動按鈕 + 可展開／收合底部抽屜（Bottom Sheet），並尊重 `env(safe-area-inset-bottom)`。
- **PWA 設定（`vite-plugin-pwa`）**：
  - `registerType: 'autoUpdate'`。
  - `manifest` 包含 `name: 'CellStudio'`、`short_name: 'CellStudio'`、`display: 'standalone'`、主題色與標準圖示。
  - Workbox 預快取所有 JS/CSS/HTML/圖示資源，確保在斷網狀態下仍可開啟應用程式並載入本地 POSCAR 檢視。

---

## 6. 自動化與手動驗收標準

### 6.1 統一驗證指令
在 `package.json` 將 `check` 腳本擴充為：
```json
"check": "tsc --noEmit && vitest run && vite build"
```
**所有 M2 提交皆須通過 `npm run check` 零錯誤。**

### 6.2 Vitest 必測清單（`tests/viewer/`）
1. **`sceneBuilder.test.ts`**：
   - 立方晶胞原點 `(0, 0, 0)` 在 `showBoundaryAtoms: true` 下正確展開為 8 個頂點實例，且 `showBoundaryAtoms: false` 時僅 1 個實例。
   - 無重複 `instanceKey`、無重複雙向化學鍵；每條鍵恰產生 2 個方向正確、顏色對應端點原子的 `RenderBondHalf`。
   - 覆寫 `customCutoffs`（如增大或設為 `0`）時能即時增減對應元素對的成鍵。
2. **`measurement.test.ts`**：
   - 正交與非正交晶胞下，跨越邊界影像實例的 2 點距離與 3 點鍵角（含 $60^\circ, 90^\circ, 120^\circ, 180^\circ$）與解析解誤差 $< 10^{-6}$。
   - 兩點重合或共線邊界情況不回傳 `NaN`。
3. **`cameraMath.test.ts`**：
   - 正交／透視切換換算函式可逆且正視半高正確。
   - 非正交（六方／三斜）晶胞下 `+a*`, `+b*`, `+c*` 向量確實垂直於對應晶面（點積誤差 $< 10^{-10}$），且 `up` 向量永不與視線共線。

### 6.3 實機與瀏覽器驗收清單
- Windows 桌面瀏覽器：拖放真實 `POSCAR` 與 `CONTCAR` 皆可秒開、旋轉流暢（60 FPS）、正交／透視切換無跳動、量測鍵長與 VESTA 比對一致。
- 行動裝置（Android 手機／平板）：可透過系統檔案總管選取無副檔名 `POSCAR` 或透過文字貼上載入；單指旋轉與雙指縮放不觸發瀏覽器滑動；安裝至主畫面後關閉網路可正常離線啟動與讀檔。
