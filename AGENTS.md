# AGENTS.md — CellStudio 開發規範

本文件為 `cell-studio` 儲存庫的專案級工程規範。所有開發與修改皆須嚴格遵守以下架構邊界、物理數學慣例與驗收標準。

## 1. 專案定位
- **目標**：跨平台（Windows 電腦與行動裝置）VASP 晶體結構檢視與圖形化互動編輯器（PWA 架構），專注於 `POSCAR` / `CONTCAR` 讀寫、擴胞（Supercell）、位點置換（Site Substitution）、缺陷建模與安全匯出。
- **非目標**：不追求復刻 VESTA 的全部功能（首階段排除 CHGCAR/LOCPOT 等值面、粉末 XRD 模擬與自寫 230 種空間群推導）。

## 2. 不可違反的架構鐵律（Architecture Invariants）
1. **核心與渲染嚴格分離**：
   - `src/core/` 為純 TypeScript 無頭引擎（Headless Engine），**嚴禁**引入 React、Three.js 或任何 DOM / WebGL / 瀏覽器專用 API。
   - 3D 渲染層（M2+）僅作為 `StructureState` 的純視覺投影，禁止直接以 Three.js Mesh 狀態取代底層物理資料。
2. **單向資料流與不可變性（Immutability）**：
   - 所有結構編輯函式（`src/core/operations.ts`）皆必須為純函式（Pure Functions），接收 `StructureState` 並回傳新物件，嚴禁就地修改（Mutate）傳入參數。
3. **不重造對稱性輪子**：
   - M4 涉及空間群（Space Group）或 Wyckoff 位置（Wyckoff Positions）計算時，一律整合 `moyo-wasm`，禁止手寫對稱性演算法。

## 3. 物理與數學慣例（Physics & Math Conventions）
1. **列向量慣例（Row-Vector Convention）**：
   - 晶格矩陣 $\mathbf{A}$ 的三個列（Rows）分別代表 $\mathbf{a}_1, \mathbf{a}_2, \mathbf{a}_3$（單位：Å）。
   - 分數座標（Fractional / Direct Coordinates）$\mathbf{f}$ 與笛卡兒座標（Cartesian Coordinates）$\mathbf{r}$ 換算固定為：$\mathbf{r} = \mathbf{f}\mathbf{A}$、$\mathbf{f} = \mathbf{r}\mathbf{A}^{-1}$。
2. **非正交最小影像慣例（Minimum Image Convention, MIC）**：
   - 計算週期性邊界條件（Periodic Boundary Conditions, PBC）下的最短距離時，**禁止**僅以 `df - Math.round(df)` 估算；必須遍歷至少 27 個鄰近週期影像 $n_1, n_2, n_3 \in \{-1, 0, 1\}$ 取歐氏距離最小值。
3. **VASP 檔案讀寫安全規範**：
   - 讀取 `POSCAR` / `CONTCAR` 時，必須完整處理三種縮放因子（正數、負數目標體積、三軸獨立縮放）、VASP 4/5 判別、非連續重複元素、Fortran `D` 科學記號、`Selective dynamics` 行尾註解，以及 `CONTCAR` 尾端速度與 Predictor-Corrector 區塊截斷。
   - 匯出 `POSCAR` 時一律使用 Unix `LF`（`\n`）無 BOM 輸出、第 2 行正規化為 `1.0`、清理 `-0.0`；元素分組若發生異動必須明確標記 `speciesOrderChanged: true` 以提醒核對 `POTCAR`。

## 4. 技術棧與程式碼規範
- **語言與工具**：TypeScript（`strict: true`，禁止無故使用 `any`）、Vite、Vitest。
- **目錄職責**：
  - `docs/`：各里程碑規格書（如 `M1_SPEC.md`）。動工前必須先閱讀對應里程碑規格。
  - `src/core/`：無頭物理與幾何核心引擎。
  - `tests/core/`：Vitest 單元測試與 `fixtures/` 邊界測試樣本。
- **Git 提交**：採用 Conventional Commits（如 `feat(core): ...`, `fix(parser): ...`, `test(core): ...`, `docs: ...`）。執行任何提交、合併或打 tag 前，**必須先讀取 `git-workflow-and-versioning` skill**，嚴格落實**原子化提交**（每個 commit 只做單一邏輯變更、說明「為什麼」、提交前執行敏感關鍵字掃描）。

## 5. 驗收與狀態同步
- 任何程式碼變更完成後，必須確保以下檢查 100% 通過：

```bash
npm run check   # 等同於 tsc --noEmit && vitest run
```

- 完成單一子模組或里程碑後，須同步更新根目錄的 `PROJECT_STATE.md`（勾選完成項目、更新檔案樹與當前阻塞問題）。
