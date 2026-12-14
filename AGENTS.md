# AGENTS.md — CellStudio 開發規範、工作流契約與上下文路由表

本文件為 `cell-studio` 儲存庫的專案級工程規範與固定工作流契約。

> **規則不重述原則（Prompt Deduplication Rule）**：凡本文件已明確記載之通用規範（含按需讀檔、派工格式、 '路徑' 引用、零新增套件、設計系統 6 項紅線、雙語同步、AI Studio 端驗證與文檔職責、白名單回流、保留分支與遠端限制），後續每輪任務提示詞**不再重複提及**；Agent 執行任何任務時仍須自動全數遵守，僅於使用者明確指定例外覆寫時才可調整。

---

## 1. 按需讀取路由表（Context Routing Table）
僅於**新開對話視窗初始化**或文檔有變更時讀取；**同一對話視窗內，未變動的基準文檔與規格書嚴禁重複讀取**。進入具體 Phase 實作時，僅讀取本次指定之規格書章節。

| 任務類型 | 必讀文檔（按序讀取） |
|---|---|
| 核心／演算法／定量分析／電子結構／I/O 任務 | `PROJECT_STATE.md` → `docs/ARCHITECTURE.md` → `docs/DECISIONS.md` |
| 專案檔案樹／原生句柄／快取／動態同步任務 | `docs/ARCHITECTURE.md` → `docs/DECISIONS.md` |
| 3D 渲染／化學鍵引擎／新增圖層任務 | `docs/ARCHITECTURE.md` → `docs/DECISIONS.md` → `docs/PLAYBOOKS.md` |
| UI／元件／動效／多語言任務 | `docs/DESIGN_SYSTEM.md` → `docs/COMPONENTS.md` → `docs/PLAYBOOKS.md`（涉及 UI 視覺設計與排版時，可按需讀取 `.agent/skills/gemini-frontend-design/SKILL.md`） |

> **歷史歸檔規則**：`docs/archive/*`（所有已歸檔之歷史里程碑規格）**預設禁止讀取**，僅於使用者明確點名特定歷史規格時才可查閱。

---

## 2. 專案定位
- **目標**：跨平台（桌面、平板、混合觸控筆與行動裝置）VASP 晶體結構檢視、編輯與電子結構分析 PWA，涵蓋：
  - 結構讀寫與編輯：`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`、擴胞、位點置換、表面切層、三層混合化學鍵引擎與 Boundary Mode 2、配位多面體、`(hkl)` 晶面、3D 向量場、對稱性分析、高解析 PNG 出圖。
  - 專案與定量分析：專案檔案樹（惰性 ZIP、原生檔案系統句柄持久化、類 VS Code 雙引擎動態同步）、定量結構分析與批次基準總表、VASP 能帶結構（Band Structure）與態密度（DOS）出版級 SVG/PNG 繪圖與雙視圖工作區。
  - 跨平台體驗：多晶體分頁（上限 12，單擊專案節點直接開固定分頁）、雙軸裝置自適應（四態右側面板、左右抽屜與觸控筆微距放大鏡）、零重渲染物理動效、PWA 更新檢測與髒分頁保護、純淨展示模式（Zen）、分層 `ErrorBoundary` 與雙語介面（`en` / `zh-TW`）。
- **非目標**：排除 `CHGCAR` / `LOCPOT` / `ELFCAR` 3D 等值面、粉末 XRD 模擬與自寫 230 種空間群推導。

---

## 3. 架構鐵律（詳見 `docs/ARCHITECTURE.md`）
1. **無頭與渲染嚴格分離**：
   - `src/core/`、`src/editor/`、`src/io/`、`src/viewer/`、`src/analysis/`（含 `structure/` 與 `electronic/`）及 `src/project/` 核心模組**嚴禁**匯入 React、Three.js、DOM / WebGL、`node:*` 或任何 WASM。
   - `src/project/` 僅允許 `storage/{idbConnection,idbProjectStore,idbElectronicCache}.ts`、`sync/{folderWatcher,activeProbe}.ts`、`scanner/directoryWalker.ts` 與 `handleStorage.ts` 使用瀏覽器 `indexedDB` / File System Access API。
   - `src/platform/` 僅允許 `webPlatform.ts` 接觸瀏覽器宿主 API（剪貼簿、下載、檔案與目錄挑選器、`localStorage`、SW 註冊），其餘層級不直接耦合宿主細節且 `src/platform/` 嚴格零匯入 `src/project/`；`src/hooks/` **嚴格零匯入** `src/components/`，其下 `project/`、`electronic/`、`viewport/`、`analysis/` 子目錄嚴格零 React 依賴。
   - `src/core/` 維持**唯讀穩定**，禁止改動公開簽章與既有物理演算；`src/renderer/` 與 `src/components/` 僅作為狀態投影與互動外殼。
2. **單向資料流與不可變性**：所有結構編輯、歷史狀態機、定量分析、電子結構解析、SVG 版面幾何與專案掃描皆須為無頭純函式，嚴禁就地突變（Mutate）參數，亦禁止以 Three.js Mesh 狀態取代底層 `StructureState`。
3. **對稱性 WASM 邊界**：所有空間群、Wyckoff 與標準化計算一律透過 `src/symmetry/` 封裝 `@spglib/moyo-wasm`（v0.22.3），禁止手寫對稱性演算法或在其他層直接匯入該套件。
4. **單一 WebGL Context 與雙視圖常駐原則**：多晶體分頁全程共用單一 `CrystalViewport` 實例；切換 `3D` 與 `Band & DOS` 視圖時須以 CSS 隱藏保留 `ViewportCanvas` 掛載，嚴禁卸載或重建 `WebGLRenderer`。
5. **零重渲染動效層邊界（`src/motion/`）**：物理彈簧與手勢動效一律於 `requestAnimationFrame` 內透過 DOM `ref` 直接寫入 GPU 合成屬性（`transform`、`opacity`、`clip-path`），動畫期間零 React `setState`、零外部動畫套件，且全數須支援 `prefers-reduced-motion: reduce` 降級。

---

## 4. 物理、設計系統、多語言與防回歸紅線（詳見 `docs/DECISIONS.md`、`docs/DESIGN_SYSTEM.md`）
- **物理與數學契約**：
  - 晶格矩陣 $\mathbf{A}$ 採列向量慣例（$\mathbf{r} = \mathbf{f}\mathbf{A}$、$\mathbf{f} = \mathbf{r}\mathbf{A}^{-1}$）；`moyo-wasm` 的 `basis` 為列向量串接且座標須先 `wrapFrac`。
  - PBC 最短距離禁止僅用 `df - Math.round(df)`，須採 `src/core/math.ts` 自適應非正交 MIC（$\ge 27$ 影像）或動態格層 Periodic Image Shell Search。
- **VASP I/O、快取與效能紅線**：
  - `POSCAR` 匯出強制 Unix `LF`、無 BOM、第 2 行 `1.0`、`application/octet-stream` 下載並偵測 `speciesOrderChanged` 警示 `POTCAR`。
  - 嚴禁將原始 `PROCAR` / `OUTCAR` / `WAVECAR` / `CHGCAR` 寫入 IndexedDB；`PROCAR` 須逐塊串流壓縮為 `Float32Array`（含 Fortran 負號黏連正規防呆）；`OUTCAR` 僅讀檔尾 `256 KB` 取末筆 `E-fermi`；非自洽能帶優先採用同材料自洽 `dos`/`scf` 之 $E_F$。
  - 維持舊檔相容 `bondTolerance: 1.15`、`> 2000` 原子自動降載、`SnapshotModal <= 1280px` 預覽、`handle-lazy` 零預解壓與 Android 前景 `'active-only'` 探測。
- **設計系統 6 項靜態掃描紅線（全站須維持 0 命中）**：
  1. 零 `transition-all` / `transition: all`（僅針對明確 GPU／樣式屬性過渡）。
  2. 零 `< 13px` 文字（含電子結構 SVG `viewBox` 內所有字級須 `>= 13`）。
  3. 零硬編碼 Tailwind `slate` / `sky` / `emerald` 色票（一律使用語意 CSS 變數）。
  4. 零嵌套圓角卡片與裝飾性膠囊（區段摘要與能力標記一律使用等寬純文字）。
  5. UI 文案與程式碼中嚴禁出現 em-dash（`—`）或前後帶空白之 en-dash（` – `）。
  6. 全站所有 `<input type="file">` 嚴格維持**零 `accept=` 屬性**（原生 `showOpenFilePicker()` 亦不得設副檔名白名單，以相容無副檔名 VASP 檔）。
- **多語言（i18n）同步紅線**：凡新增或修改 UI 文案、通知與歷史標籤，皆須同步維護 `src/i18n/locales/en/*.ts` 與 `src/i18n/locales/zh-TW/*.ts`（由 `en.ts` / `zh-TW.ts` 門面聚合），確保鍵值與 `{param}` 佔位符 100% 一致並通過 `tests/i18n/i18n.test.ts`。

---

## 5. AI Studio 派工中繼與職責切分
- **技術棧與零新增套件紅線**：維持既有 TypeScript（`strict: true`，禁無故 `any`）、React 19、Three.js、Tailwind CSS v4、`lucide-react`、`@spglib/moyo-wasm`、Vite 6、`vite-plugin-pwa`、Vitest 3；**未經使用者明確核准，嚴禁新增任何 npm 依賴**。
- **預設派工格式**：
  - 程式碼實作任務預設透過 `aistudio-plan-relay` skill（開啟 `<Plan Mode>`、模型 `<4 Neon>`）派發至 AI Studio。
  - 派工提示詞中所有指定檔案引用**前後必須加上半形單引號**（例如 ` 'docs/M10_8_SPEC.md' `），避免路徑解析粘連錯誤。
  - Plan Mode 產出方案後，須透過 `grill-me`（`ask_question`）等待使用者明確核准，才可交由 AI Studio 實作。
  - 每次向使用者回報 AI Studio 狀態（Plan 回覆、問答或實作完成摘要）時，**必附該次任務執行時間（`Ran for ...`）**。
- **AI Studio 端職責**：
  - 負責程式碼實作、單元測試、完整執行 `npm run check`（`tsc --noEmit && npm run guard && vitest run && vite build`，內建 `scripts/verify-guards.mjs` 自動化守門涵蓋設計系統紅線、分層隔離、旁路檢查與 0 循環依賴）及 `docs/DESIGN_SYSTEM.md` 6 項靜態紅線掃描，確認全數通過後才交付。
  - 於每個里程碑的**最終收尾 Phase**（或架構／元件有實質變更時），由 AI Studio 端**一併同步更新 4 份基準文檔**：`docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`、`PROJECT_STATE.md`。
- **本機 Agent 職責**：
  - 負責檢查當前分支與工作區狀態、轉發派工、審核回流 Diff、執行白名單回流與原子化 Git 提交。
  - 經由 `/aistudio-plan-relay` 交付並已於 AI Studio 端通過驗證的變更，**嚴禁於本機重複執行測試或建置（`npm run check` / `vitest` / `vite build`）**以節省 Token；僅於純本地改碼或使用者明確要求時才於本地執行 `npm.cmd run check`。

---

## 6. Git、分支治理與雙遠端規則
- **雙遠端定義**：主儲存庫為 `origin`，AI Studio 同步庫為 `aistudio`（`https://github.com/Cool-Chi/cell-studio-aistudio.git`）。
- **嚴禁寫入 `aistudio`**：`aistudio` 僅作唯讀同步來源，**嚴禁對 `aistudio` 遠端執行任何 `git push` 或寫入操作**（需新增給 AI Studio 的檔案由使用者手動處理）。
- **白名單回流**：**禁止**執行 `git merge aistudio/main`；回流一律先審核 Diff，只提取白名單檔案（一般 Phase 僅提取 `src/`、`tests/`；收尾 Phase 另含已更新之 `docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`、`PROJECT_STATE.md`），並核對本地修正未被覆寫。
- **分支治理與合併策略**：
  - **Minor／Major 版本（`vX.Y.0`）**：自最新 `main` 切出 `feat/vX.Y-<topic>` 開發，完成後一律以 **`--no-ff`** 顯式合併回 `main` 並打 `vX.Y.0` Tag；封版後**凍結並永久保留於本地**，嚴禁再對已封版分支追加提交。
  - **一般 Patch（`vX.Y.Z`）與文檔／CI／周邊更新**：預計 1–2 筆原子提交者，**直接在 `main`** 線性提交並視需要打 Tag，不另建分支。
  - **大規模 Patch／重構**：預計跨多 Phase（`>= 3` 筆提交）或觸及核心架構時，自 `main` 切出 `fix/vX.Y-<topic>` 或 `refactor/vX.Y-<topic>`，完成後以 **`--no-ff`** 顯式合併回 `main` 並打 Tag，**合併後立即刪除該分支**（分岔弧線已永久留存於 Merge Commit 歷史中）。
  - **工具層防呆與遠端邊界**：維持本機 `branch.main.mergeoptions = "--no-ff"` 與 `pull.ff = only`；`origin` **僅常駐 `main` 與 `v*` Tags**，開發分支僅留本地不主動推送（`.agent/` 已納入 `.gitignore` 僅供本機使用）。
- **回流與發版 SOP**：執行 AI Studio 白名單回流、歷史規格歸檔、合併 `main` 或打標發版前，優先讀取並遵循 `cellstudio-backport-and-release` skill；`.github/workflows/deploy.yml` 採全 Tag（`v*`）驅動部署（推送 `main` 僅備份；Patch `vX.Y.Z` 僅部署 Pages；Minor/Major `vX.Y.0` 另依 `CHANGELOG.md` 自動建立繁體中文 GitHub Release）。
- **提交與推送節奏**：
  - 採用 Conventional Commits，落實原子化提交、說明「為什麼」並執行敏感關鍵字掃描。
  - **同一對話視窗首次**執行 `commit`、`merge` 或 `tag` 前，必須讀取一次 `git-workflow-and-versioning` skill（同一視窗內不重複讀取）。
  - 開發階段於功能分支完成原子提交後**預設不主動推送至任何遠端**；僅於使用者明確指示發布或推送時，才推送至 `origin`（含 tag）。
