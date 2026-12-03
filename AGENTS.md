# AGENTS.md — CellStudio 開發規範

本文件為 `cell-studio` 儲存庫的專案級工程規範。所有開發與修改皆須嚴格遵守以下架構邊界、物理數學慣例與驗收標準。

## 1. 專案定位
- **目標**：跨平台（Windows 電腦與行動裝置）VASP 晶體結構檢視與圖形化互動編輯器（PWA 架構），涵蓋 `POSCAR` / `CONTCAR` 讀寫、擴胞（Supercell）、位點置換（Site Substitution）、缺陷建模、配位多面體視覺化、空間群／Wyckoff 對稱性分析、高解析 PNG 出圖與安全匯出。
- **非目標**：不追求復刻 VESTA 的全部功能（目前排除 `CHGCAR`/`LOCPOT`/`ELFCAR` 等值面、粉末 XRD 模擬與自寫 230 種空間群推導）。

## 2. 不可違反的架構鐵律（Architecture Invariants）
1. **無頭層與渲染層嚴格分離**：
   - `src/core/`、`src/viewer/`、`src/editor/` 為純 TypeScript 無頭層，**嚴禁**引入 React、Three.js、DOM / WebGL API、`node:*` 或任何 WASM 模組。
   - `src/core/`（M1 核心引擎）於後續里程碑維持唯讀穩定，禁止隨意改動既有物理演算與公開簽章。
   - `src/renderer/`（Three.js）與 `src/components/`（React UI）僅作為底層狀態的視覺投影與互動外殼，禁止以 Mesh 狀態取代底層 `StructureState`。
2. **單向資料流與不可變性（Immutability）**：
   - 資料流固定為 `EditorState (src/editor)` → `StructureState (src/core)` → `RenderSceneData (src/viewer)` → `CrystalViewport (src/renderer)`。
   - 所有結構編輯函式（`src/core/operations.ts`）與編輯狀態機（`src/editor/history.ts`）皆必須為純函式，接收輸入並回傳新物件，嚴禁就地修改（Mutate）傳入參數。
3. **對稱性引擎隔離（WASM Boundary）**：
   - 所有空間群、Wyckoff 位置與晶胞標準化計算一律透過 `src/symmetry/` 封裝 `@spglib/moyo-wasm`（v0.22.3），禁止手寫對稱性演算法，也禁止在其他層直接匯入 `@spglib/moyo-wasm`。

## 3. 物理與數學慣例（Physics & Math Conventions）
1. **列向量慣例（Row-Vector Convention）**：
   - 晶格矩陣 $\mathbf{A}$ 的三個列（Rows）分別代表 $\mathbf{a}_1, \mathbf{a}_2, \mathbf{a}_3$（單位：Å）。
   - 分數座標（Fractional / Direct Coordinates）$\mathbf{f}$ 與笛卡兒座標（Cartesian Coordinates）$\mathbf{r}$ 換算固定為：$\mathbf{r} = \mathbf{f}\mathbf{A}$、$\mathbf{f} = \mathbf{r}\mathbf{A}^{-1}$。
   - `@spglib/moyo-wasm` 的 `MoyoCell.lattice.basis` 為三條基底向量串接 `[ax, ay, az, bx, by, bz, cx, cy, cz]`，直接對應 `[...lattice[0], ...lattice[1], ...lattice[2]]`。
2. **非正交最小影像慣例（Minimum Image Convention, MIC）**：
   - 計算週期性邊界條件（Periodic Boundary Conditions, PBC）下的最短距離時，**禁止**僅以 `df - Math.round(df)` 估算；必須使用 `src/core/math.ts` 的自適應非正交 MIC（至少遍歷 27 個鄰近週期影像 $n_1, n_2, n_3 \in \{-1, 0, 1\}$）。
3. **VASP 檔案讀寫安全規範**：
   - 讀取 `POSCAR` / `CONTCAR` 時，必須完整處理三種縮放因子（正數、負數目標體積、三軸獨立縮放）、VASP 4/5 判別、非連續重複元素、Fortran `D` 科學記號、`Selective dynamics` 行尾註解，以及 `CONTCAR` 尾端速度與 Predictor-Corrector 區塊截斷。
   - 匯出 `POSCAR` 時一律使用 Unix `LF`（`\n`）無 BOM 輸出、第 2 行正規化為 `1.0`、清理 `-0.0`；元素分組若發生異動必須明確標記 `speciesOrderChanged: true` 以提醒核對 `POTCAR`。

## 4. 技術棧與目錄職責
- **技術棧**：TypeScript（`strict: true`，禁止無故使用 `any`）、React 19、Three.js、Tailwind CSS v4、`lucide-react`、`@spglib/moyo-wasm`、Vite、`vite-plugin-pwa`、Vitest。
- **目錄職責**：
  - `docs/`：各里程碑規格書（`M1_SPEC.md`–`M4_SPEC.md`）。動工前必須先閱讀對應里程碑規格。
  - `src/core/`：M1 無頭物理、數學與 POSCAR/CONTCAR 核心引擎。
  - `src/editor/`：M3 不可變 Undo/Redo 狀態機、`cleanState` 追蹤、批次選取與幾何輔助。
  - `src/viewer/`：M2–M4 純 TS 視覺投影（3D Cell List 成鍵、CPK、量測、相機數學、3D 凸包與配位多面體）。
  - `src/symmetry/`：M4 `@spglib/moyo-wasm` 隔離適配層與等效位點／標準化晶胞純函式。
  - `src/renderer/`：Three.js 畫布（`CrystalViewport`）與 2D 座標軸（`AxisGizmo`）。
  - `src/components/`：跨平台響應式 React UI（維持英文介面）。
  - `tests/{core,editor,viewer,symmetry}/`：Vitest 單元測試與 `tests/core/fixtures/` 邊界樣本。
- **Git 提交**：採用 Conventional Commits（如 `feat(core): ...`, `fix(parser): ...`, `test(editor): ...`, `docs: ...`）。執行任何提交、合併或打 tag 前，**必須先讀取 `git-workflow-and-versioning` skill**，嚴格落實**原子化提交**（每個 commit 只做單一邏輯變更、說明「為什麼」、提交前執行敏感關鍵字掃描）。
- **雙遠端協作（AI Studio 白名單回流）**：主儲存庫為 `origin`，AI Studio 同步庫為 `aistudio`。**禁止**直接 `git merge aistudio/main`；回流時一律先審核 `aistudio/main` 變更並僅提取白名單範圍（`src/`、`tests/`），同時核對本地修正（如 `bondTolerance: 1.15`）未被覆寫。

## 5. 驗收與狀態同步
- 任何程式碼變更完成後，必須確保以下檢查 100% 通過（Windows PowerShell 請使用 `npm.cmd run check`）：

```bash
npm run check   # 等同於 tsc --noEmit && vitest run && vite build
```

- 完成單一子模組或里程碑後，須同步更新根目錄的 `PROJECT_STATE.md`（勾選完成項目、更新檔案樹與當前阻塞問題）。
