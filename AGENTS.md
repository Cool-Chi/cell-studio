# AGENTS.md — CellStudio 開發規範與上下文路由表

本文件為 `cell-studio` 儲存庫的專案級工程規範與按需導覽入口。動工前請先依任務類型查閱下表，避免一次載入過多文件。

## 1. 按需讀取路由表（Context Routing Table）
每次展開任務前，一律先讀 `PROJECT_STATE.md` 確認目前狀態，再依任務類型按需讀取：

| 任務類型 | 必讀文檔（按序讀取） |
|---|---|
| 核心／演算法／I/O 任務 | `PROJECT_STATE.md` → `docs/ARCHITECTURE.md` → `docs/DECISIONS.md` |
| 3D 渲染／新增圖層任務 | `docs/ARCHITECTURE.md` → `docs/DECISIONS.md` → `docs/PLAYBOOKS.md` |
| UI／元件／多語言任務 | `docs/DESIGN_SYSTEM.md` → `docs/COMPONENTS.md` → `docs/PLAYBOOKS.md` |

> **歷史歸檔規則**：`docs/archive/`（`M1_SPEC.md`–`M7_SPEC.md`）**預設禁止讀取**，僅於使用者明確點名特定歷史里程碑規格時才可查閱。

## 2. 專案定位
- **目標**：跨平台（Windows 桌面與行動裝置）VASP 晶體結構檢視與互動編輯器（PWA 架構），涵蓋 `POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json` 讀寫、擴胞、位點置換、表面切層、配位多面體、`(hkl)` 晶面、3D 向量場、對稱性分析、高解析 PNG 出圖與雙語介面（`en` / `zh-TW`）。
- **非目標**：排除 `CHGCAR` / `LOCPOT` / `ELFCAR` 等值面、粉末 XRD 模擬與自寫 230 種空間群推導。

## 3. 架構鐵律（詳見 `docs/ARCHITECTURE.md`）
1. **無頭與渲染嚴格分離**：`src/core/`、`src/editor/`、`src/io/`、`src/viewer/` **嚴禁**匯入 React、Three.js、DOM / WebGL、`node:*` 或任何 WASM；`src/core/` 維持唯讀穩定，禁止改動公開簽章與既有物理演算；`src/renderer/` 與 `src/components/` 僅作為狀態投影與互動外殼。
2. **單向資料流與不可變性**：固定為 `EditorState (src/editor)` → `StructureState (src/core)` → `RenderSceneData (src/viewer)` → `CrystalViewport (src/renderer)`；所有結構編輯與歷史狀態機必須為純函式，嚴禁就地修改參數。
3. **對稱性 WASM 邊界**：所有空間群、Wyckoff 與標準化計算一律透過 `src/symmetry/` 封裝 `@spglib/moyo-wasm`（v0.22.3），禁止手寫對稱性演算法或在其他層直接匯入該套件。

## 4. 物理、數學與防回歸摘要（詳見 `docs/DECISIONS.md`）
- **列向量慣例**：晶格矩陣 $\mathbf{A}$ 三列代表 $\mathbf{a}_1, \mathbf{a}_2, \mathbf{a}_3$（Å）；換算固定 $\mathbf{r} = \mathbf{f}\mathbf{A}$、$\mathbf{f} = \mathbf{r}\mathbf{A}^{-1}$；`moyo-wasm` 的 `basis` 為列向量串接且座標須先 `wrapFrac`。
- **非正交 MIC**：PBC 最短距離禁止僅用 `df - Math.round(df)`，須使用 `src/core/math.ts` 自適應 MIC（至少 27 個週期影像）。
- **VASP I/O 與安全紅線**：讀取須涵蓋三種縮放因子、VASP 4/5、Fortran `D` 記號與 `CONTCAR` 截斷；匯出 `POSCAR` 採 Unix `LF`、無 BOM、第 2 行 `1.0`、`application/octet-stream` 下載並偵測 `speciesOrderChanged` 警示 `POTCAR`；維持 `bondTolerance: 1.15`、`<input type="file">` 無 `accept=`、`> 2000` 原子自動降載、`SnapshotModal` `<= 1280px` 預覽。

## 5. Git、雙遠端協作與驗收
- **技術棧**：TypeScript（`strict: true`，禁無故 `any`）、React 19、Three.js、Tailwind CSS v4、`lucide-react`、`@spglib/moyo-wasm`、Vite 6、`vite-plugin-pwa`、Vitest 3。
- **Git 提交**：採用 Conventional Commits；執行任何 commit、merge 或 tag 前**必須先讀取 `git-workflow-and-versioning` skill**，落實原子化提交、說明「為什麼」並執行敏感關鍵字掃描。
- **雙遠端協作（AI Studio 白名單回流）**：主儲存庫為 `origin`，AI Studio 同步庫為 `aistudio`（`https://github.com/Cool-Chi/cell-studio-aistudio.git`）。**禁止**直接 `git merge aistudio/main`；回流時一律先審核 Diff 並僅提取白名單範圍（`src/`、`tests/`），核對本地修正未被覆寫；除非使用者明確指定，不主動往 `aistudio` 寫入或強制同步。
- **驗收與狀態同步**：程式碼變更完成後須 100% 通過驗收（Windows PowerShell 請用 `npm.cmd run check`，等同 `tsc --noEmit && vitest run && vite build`），完成子模組或里程碑後須同步更新 `PROJECT_STATE.md`。
