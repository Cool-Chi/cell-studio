# AGENTS.md — CellStudio 開發規範與上下文路由表

本文件為 `cell-studio` 儲存庫的專案級工程規範與按需導覽入口。動工前請先依任務類型查閱下表，避免一次載入過多文件。

## 1. 按需讀取路由表（Context Routing Table）
僅於**新開對話視窗初始化**或文檔有變更時讀取；**同一對話視窗內，未變動的基準文檔與規格書禁止重複讀取**。

| 任務類型 | 必讀文檔（按序讀取） |
|---|---|
| 核心／演算法／I/O 任務 | `PROJECT_STATE.md` → `docs/ARCHITECTURE.md` → `docs/DECISIONS.md` |
| 3D 渲染／新增圖層任務 | `docs/ARCHITECTURE.md` → `docs/DECISIONS.md` → `docs/PLAYBOOKS.md` |
| UI／元件／動效／多語言任務 | `docs/DESIGN_SYSTEM.md` → `docs/COMPONENTS.md` → `docs/PLAYBOOKS.md` |

> **歷史歸檔規則**：`docs/archive/*`（所有已歸檔之歷史里程碑規格）**預設禁止讀取**，僅於使用者明確點名特定歷史規格時才可查閱。

## 2. 專案定位
- **目標**：跨平台（Windows 桌面與行動裝置）VASP 晶體結構檢視與互動編輯器（PWA 架構），涵蓋 `POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json` 讀寫、擴胞、位點置換、表面切層、配位多面體、`(hkl)` 晶面、3D 向量場、對稱性分析、高解析 PNG 出圖、多晶體分頁工作區、行動端三段式抽屜／物理交互動效與雙語介面（`en` / `zh-TW`）。
- **非目標**：排除 `CHGCAR` / `LOCPOT` / `ELFCAR` 等值面、粉末 XRD 模擬與自寫 230 種空間群推導。

## 3. 架構鐵律（詳見 `docs/ARCHITECTURE.md`）
1. **無頭與渲染嚴格分離**：`src/core/`、`src/editor/`、`src/io/`、`src/viewer/` **嚴禁**匯入 React、Three.js、DOM / WebGL、`node:*` 或任何 WASM；`src/core/` 維持唯讀穩定，禁止改動公開簽章與既有物理演算；`src/renderer/` 與 `src/components/` 僅作為狀態投影與互動外殼。
2. **單向資料流與不可變性**：固定為 `EditorState (src/editor)` → `StructureState (src/core)` → `RenderSceneData (src/viewer)` → `CrystalViewport (src/renderer)`；所有結構編輯與歷史狀態機必須為純函式，嚴禁就地修改參數。
3. **對稱性 WASM 邊界**：所有空間群、Wyckoff 與標準化計算一律透過 `src/symmetry/` 封裝 `@spglib/moyo-wasm`（v0.22.3），禁止手寫對稱性演算法或在其他層直接匯入該套件。
4. **單一 WebGL Context 原則**：多晶體分頁工作區全程共用單一 `CrystalViewport` 實例，嚴禁為各分頁建立獨立 `WebGLRenderer`。
5. **零重渲染動效層邊界（`src/motion/`）**：純 TS 物理引擎與互動動效僅透過 DOM `ref` 操作 GPU 合成屬性（`transform`、`opacity`、`clip-path`），動畫期間零 React re-render、零外部動畫套件，且全數須具備 `prefers-reduced-motion: reduce` 降級。

## 4. 物理、數學與防回歸摘要（詳見 `docs/DECISIONS.md`）
- **列向量慣例**：晶格矩陣 $\mathbf{A}$ 三列代表 $\mathbf{a}_1, \mathbf{a}_2, \mathbf{a}_3$（Å）；換算固定 $\mathbf{r} = \mathbf{f}\mathbf{A}$、$\mathbf{f} = \mathbf{r}\mathbf{A}^{-1}$；`moyo-wasm` 的 `basis` 為列向量串接且座標須先 `wrapFrac`。
- **非正交 MIC**：PBC 最短距離禁止僅用 `df - Math.round(df)`，須使用 `src/core/math.ts` 自適應 MIC（至少 27 個週期影像）。
- **VASP I/O 與安全紅線**：讀取須涵蓋三種縮放因子、VASP 4/5、Fortran `D` 記號與 `CONTCAR` 截斷；匯出 `POSCAR` 採 Unix `LF`、無 BOM、第 2 行 `1.0`、`application/octet-stream` 下載並偵測 `speciesOrderChanged` 警示 `POTCAR`；維持 `bondTolerance: 1.15`、`<input type="file">` 無 `accept=`、`> 2000` 原子自動降載、`SnapshotModal` `<= 1280px` 預覽。

## 5. Git、雙遠端協作與驗收
- **技術棧與依賴紅線**：TypeScript（`strict: true`，禁無故 `any`）、React 19、Three.js、Tailwind CSS v4、`lucide-react`、`@spglib/moyo-wasm`、Vite 6、`vite-plugin-pwa`、Vitest 3；**未經使用者明確核准，嚴禁新增任何 npm 依賴**。
- **Git 提交**：採用 Conventional Commits；**同一對話視窗首次**執行 commit、merge 或 tag 前必須讀取一次 `git-workflow-and-versioning` skill，落實原子化提交、說明「為什麼」並執行敏感關鍵字掃描。
- **雙遠端協作（AI Studio 橋接與白名單回流）**：主儲存庫為 `origin`，AI Studio 同步庫為 `aistudio`（`https://github.com/Cool-Chi/cell-studio-aistudio.git`）。
  - 預設透過 `/aistudio-plan-relay`（開啟 `<Plan Mode>`、模型 `<4 Neon>`）派工實作；計畫書產出後須透過 `grill-me`（`ask_question`）等待使用者明確核准，才可交由 AI Studio 依計畫實作。
  - 依 `aistudio-plan-relay` Skill 規範，每次向使用者回報 AI Studio 狀態（Plan 回覆、問答或實作完成摘要）時，皆須附帶回報 AI Studio 該次任務執行時間（`Ran for ...`）。
  - **嚴禁對 `aistudio` 遠端執行任何 `git push` 或寫入操作**（`aistudio` 僅作唯讀同步來源，需新增給 AI Studio 的檔案由使用者手動處理；遠端推送一律只推 `origin`）。
  - **禁止**直接 `git merge aistudio/main`；回流時一律先審核 Diff 並僅提取白名單範圍（`src/`、`tests/`），核對本地修正未被覆寫。
- **驗收與狀態同步**：經由 `/aistudio-plan-relay` 交付的變更，由 **AI Studio 端完成 `npm run check` 與靜態掃描**，本地僅負責白名單回流與版控（不重複執行本地測試／建置以節省 Token）；僅於純本地修改程式碼或使用者明確指示時，才於本地執行 `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）。完成子模組或里程碑後同步更新 `PROJECT_STATE.md`。
