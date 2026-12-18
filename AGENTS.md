# CellStudio 專案治理憲法 (`AGENTS.md`)

> **平台與技術棧**: Web / PWA (TypeScript 5.7 `strict` + React 19 + Three.js + Tailwind CSS v4 + `lucide-react` + `@spglib/moyo-wasm` v0.22.3 + Vite 6 + `vite-plugin-pwa` + Vitest 3) | **不可變識別符**: Repo `cell-studio` / GitHub Pages 子路徑 `/cell-studio/` | **現行版號與統計基準**: 見 `PROJECT_STATE.md`

> **規則不重述原則 (Prompt Deduplication Rule)**
> 凡本文件已明確記載之通用規範 (含按需讀檔, 雙端寫入邊界, AI Studio 自動審核與提問分流, 零新增套件, 文案與語系通則, 設計系統紅線, 雙遠端隔離, 分級分支治理與全域 Skill 銜接), 後續每輪任務提示詞不再重複詳述; Agent 執行任何任務時仍須自動全數遵守, 僅於使用者明確指定例外覆寫時才可調整.

---

## 1. 按需讀取路由表 (Context Routing Table)

- **嚴禁全量盲讀**: 開始任何任務前, 依任務類型僅讀取對應權威文檔.
- **同對話防重讀**: 同一對話視窗內, 已讀取且未異動之基準文檔嚴禁重複讀取.
- **歷史歸檔禁讀**: `docs/archive/*` (所有已歸檔之歷史里程碑規格) 預設禁止讀取, 僅於使用者明確點名考古時才可查閱.
- **全域與專案技能邊界**: 全域 `.agents/skills/*` 與 `.gemini/config/skills/*` 為跨專案通用技能 (不入本專案 Git 追蹤); 進入具體里程碑 Phase 時, 僅按需讀取該里程碑規格書 (如 `docs/V1_3_SPEC.md`) 指定章節.

| 任務類型 | 必讀權威文檔 (按序讀取) | 按需延伸葉節點 (選填) |
| :--- | :--- | :--- |
| **核心 / 演算法 / 定量分析 / 電子結構 / I/O / Worker** | `PROJECT_STATE.md` -> `docs/ARCHITECTURE.md` -> `docs/DECISIONS.md` | 現行里程碑規格書 (如 `docs/V1_3_SPEC.md`) |
| **專案檔案樹 / 原生句柄 / 快取 / 動態同步** | `docs/ARCHITECTURE.md` -> `docs/DECISIONS.md` | `PROJECT_STATE.md` |
| **3D 渲染 / 化學鍵引擎 / 新增圖層** | `docs/ARCHITECTURE.md` -> `docs/DECISIONS.md` -> `docs/PLAYBOOKS.md` | `docs/COMPONENTS.md` |
| **UI 元件 / 視覺設計 / 動效 / 多語系** | `docs/DESIGN_SYSTEM.md` -> `docs/COMPONENTS.md` -> `docs/PLAYBOOKS.md` | 全域 `gemini-frontend-design` Skill |
| **中繼回流 / 里程碑收尾 / 發版** | `PROJECT_STATE.md` -> `CHANGELOG.md` | 全域 `backport-and-release` / `git-workflow-and-versioning` |
| **新對話全盤接手 / 規劃排程** | `PROJECT_STATE.md` -> `docs/DECISIONS.md` | `CHANGELOG.md`, 依子任務再查對應分冊 |

---

## 2. 專案定位與非目標 (Scope & Non-Goals)

- **專案定位**: 跨平台 (桌面, 平板, 混合觸控筆與行動裝置) 純前端 VASP 晶體結構檢視, 編輯與電子結構分析 PWA, 涵蓋:
  - 結構讀寫與編輯 (`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`), 擴胞, 位點置換, 表面切層, 三層混合化學鍵引擎與 Boundary Mode 2, 配位多面體, `(hkl)` 晶面, 3D 向量場, 對稱性分析與高解析 PNG 出圖.
  - 專案與定量分析: 多專案檔案樹 (惰性 ZIP, 原生目錄句柄持久化, `Overview / Files` 雙軌側欄, 唯讀文字檔檢視器, 類 VS Code 雙引擎動態同步), 定量結構分析與批次基準總表, VASP 能帶結構 / DOS / 超胞能帶反折疊 (Band Unfolding) 出版級 SVG / PNG 繪圖與雙視圖工作區.
  - 跨平台體驗: 雙視圖 16 分頁與語意分頁群組, 雙軸裝置自適應, 零重渲染物理動效, PWA 更新檢測與髒分頁保護, Zen 模式, 分層 `ErrorBoundary` 與雙語介面 (`en` / `zh-TW`).
- **明確非目標 (Non-Goals)**:
  - 不實作 `CHGCAR` / `LOCPOT` / `ELFCAR` 3D 體積等值面渲染.
  - 不實作粉末 XRD 模擬.
  - 不自寫 230 種空間群推導演算法 (一律委派 `@spglib/moyo-wasm`).
  - 嚴禁私自切換前端框架或引入未核准之第三方依賴.

---

## 3. 架構鐵律 (詳見 `docs/ARCHITECTURE.md`)

1. **無頭與渲染嚴格分層隔離**:
   - `src/core/`, `src/editor/`, `src/io/`, `src/viewer/`, `src/analysis/` (含 `structure/` 與 `electronic/`) 及 `src/project/` 純無頭模組**嚴禁**匯入 React, Three.js, DOM / WebGL, `node:*`, `new Worker(` 或任何 WASM.
   - `src/workers/` 嚴禁匯入 `react`, `react-dom`, `three`, `lucide-react`, `node:*` 及 `components` / `hooks` / `renderer` / `motion` 層 (僅允許無頭層); `src/project/` 僅允許 `storage/{idbConnection,idbProjectStore,idbElectronicCache}.ts`, `sync/{folderWatcher,activeProbe}.ts`, `scanner/directoryWalker.ts` 與 `handleStorage.ts` 接觸 `indexedDB` / File System Access API.
   - `src/platform/` 僅允許 `webPlatform.ts` 接觸瀏覽器宿主 API 且零匯入 `src/project/`; `src/hooks/` 嚴格零匯入 `src/components/`, 其下 `project/`, `electronic/`, `viewport/`, `analysis/` 子目錄嚴格零 React 依賴; 全專案維持 Tarjan **0 執行期循環依賴與 0 型別循環依賴**.
2. **單向資料流, 不可變性與唯讀保護區**: 所有結構編輯, 歷史狀態機, 定量分析, 電子結構解析, 反折疊計算, SVG 版面幾何與專案掃描皆須為無頭純函式, 嚴禁就地突變參數或以 Three.js Mesh 狀態取代底層 `StructureState`; `src/core/` 維持**唯讀穩定**, 未經核准禁止改動公開簽章與既有物理演算.
3. **對稱性 WASM 單一出口邊界**: 所有空間群, Wyckoff 與標準化計算一律透過 `src/symmetry/` 按需動態載入 `@spglib/moyo-wasm`, 嚴禁於其他層直接匯入該套件.
4. **單一 WebGL Context 與雙視圖常駐**: 多晶體分頁全程共用單一 `CrystalViewport` 實例; 切換 `3D` 與 `Band` 視圖時須以 CSS 隱藏保留 `ViewportCanvas` 掛載, 嚴禁卸載或重建 `WebGLRenderer`.
5. **零重渲染動效層邊界 (`src/motion/`)**: 物理彈簧與手勢動效一律於 `requestAnimationFrame` 內透過 DOM `ref` 直接寫入 GPU 合成屬性 (`transform`, `opacity`, `clip-path`), 動畫期間零 React `setState`, 零外部動畫套件, 且全數支援 `prefers-reduced-motion: reduce` 降級.

---

## 4. 領域, 設計系統, 多語系與防回歸紅線

### 4.1 跨專案固定紅線
- **零未核准依賴**: 未經使用者明確核准, 嚴禁新增任何 npm 套件至 `package.json`.
- **文案與標點通則**: UI 文案, 程式碼與註解中嚴禁出現 em-dash 或前後帶空白之 en-dash.
- **台灣繁體慣用語**: 所有繁體中文介面, 文件與發版說明一律採用台灣慣用語.

### 4.2 專案專屬紅線矩陣

| 面向 | 強制紅線 (單一權威定義來源) |
| :--- | :--- |
| **物理與數學契約** | 晶格矩陣採 VASP 列向量慣例 (`r = f * A`, `f = r * A^-1`); `moyo-wasm` `basis` 須先 `wrapFrac`; PBC 最短距離禁止僅用 `df - Math.round(df)`, 須採 `src/core/math.ts` 自適應非正交 MIC (`>= 27` 影像) 或動態格層 Periodic Image Shell Search (詳見 `docs/DECISIONS.md`). |
| **VASP I/O 與快取邊界** | `POSCAR` / `KPOINTS` 匯出強制 Unix `LF`, 無 BOM, `application/octet-stream` 下載並保留 `POTCAR` 警示; 嚴禁將原始 `PROCAR` / `OUTCAR` / `WAVECAR` / `CHGCAR` 寫入 IndexedDB; `OUTCAR` 僅讀檔尾 `256 KB`; `WAVECAR` 掃描期 0 次 `getFile()` 且僅透過 O(1) 切片與壓縮結果快取; 維持 `bondTolerance: 1.15`, `> 2000` 原子自動降載, `SnapshotModal <= 1280px` 預覽與 Android 前景 `'active-only'` 探測. |
| **設計系統 6 項紅線** | 全站 0 命中: (1) 零 `transition-all` / `transition: all`; (2) 零 `< 13px` 文字 (含電子結構 SVG `fontSize >= 13`); (3) 零硬編碼 Tailwind `slate` / `sky` / `emerald` 色票; (4) 零嵌套圓角卡片與裝飾性膠囊; (5) 零 em-dash 與空白 en-dash; (6) 所有 `<input type="file">` 零 `accept=` 且 `showOpenFilePicker()` 禁傳 `types` 白名單 (詳見 `docs/DESIGN_SYSTEM.md`). |
| **雙語 100% 同步** | 新增或修改 UI 文案, 通知與歷史標籤須同步維護 `src/i18n/locales/en/*.ts` 與 `src/i18n/locales/zh-TW/*.ts`, 確保鍵值與 `{param}` 佔位符 100% 一致並通過 `tests/i18n/i18n.test.ts`. |
| **靜態守門機檢** | 提交前必須通過 `npm run guard` (`scripts/verify-guards.mjs`) 全部設計系統, 分層隔離, 宿主旁路與 0 循環依賴檢核. |

---

## 5. 開發工作流, 驗證門檻與 AI Studio 雙端職責

### 5.1 驗證模式與總驗證指令
- **工具鏈模式**: **Mode A (雲端可驗證)**
  - AI Studio 端負責完整執行 `npm run check` (`tsc --noEmit && npm run guard && vitest run && vite build`) 確認 0 錯誤, 0 守門違規, 全數測試通過且建置成功後交付.
  - 經中繼交付且已於雲端通過 `npm run check` 之一般 Phase, **本機嚴禁重複執行測試或建置**以節省 Token; 僅於「純本地改碼」, 「使用者明確要求」或「正式發版前」才於本機執行 `npm.cmd run check`.
- **單一總驗證指令與基準**: `npm.cmd run check` *(Windows PowerShell 腳本一律以 `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ...` 呼叫, 超過 60 秒之長腳本須內建逾時; 實測基準與易變統計數統一見 `PROJECT_STATE.md`)*.
- **發版, 產物建置與分發流程**: 統一見 `docs/PLAYBOOKS.md` SOP 6 (含升版前本機子路徑與預設 `/` 雙重 `npm.cmd run check` 驗證矩陣; 優先呼叫 `scripts/release.mjs`).
- **`/goal` 連續執行與熔斷規則**: 雙軌熔斷, 卡住偵測, 嚴禁臨時自動化腳本與分段模板見 `docs/PLAYBOOKS.md` SOP 7.

### 5.2 AI Studio 中繼與自動決策授權
- **預設派工規格**: 程式碼實作任務預設透過全域 `aistudio-plan-relay` Skill 派發至 AI Studio (開新對話, 規劃 `<Plan Mode>` 模型 `<4 Neon>`, 實作強制切換 `<Max Mode>`, 配額不足時回報並依指示切換備援模型; 只能使用 `aistudio_bridge.py` 既有旗標含 `--clear-overlay`, 並依結束碼 `11`/`12`/`13` 分類處理).
- **路徑單引號防呆**: 派工提示詞給 AI Studio 讀取之所有檔案路徑, 前後必須加上半形單引號 (如 `'docs/V1_3_SPEC.md'`), 避免路徑解析粘連.
- **執行時間必報**: 每次向使用者回報 AI Studio 狀態 (Plan 回覆, 問答或實作摘要) 時, 必附該次任務執行時間 (`Ran for ...` / `Worked for ...`).
- **計畫書自主審核與提問分流授權**:
  - AI Studio 在 `<Plan Mode>` 產出的計畫書, 由**本機 Agent 直接審核**; 若無重大缺失且完全符合規格與紅線, **直接核准並派發 `<Max Mode>` 實作**, 無須中斷等待使用者批准 (僅當計畫內含「規格書未定案之重大 UI 版面 / 互動取捨」時, 才主動攔截經 `/grill-me` 請使用者確認).
  - 實作或規劃問答中, **技術類且無重大歧異的問題** (架構, 型別, 效能, 演算法, 邊界容錯等) 由本機 Agent 依工程專業直接答覆; 僅**產品取捨, 視覺風格, 互動習慣或個人偏好問題**才經 `/grill-me` (`ask_question`) 交由使用者決策.

### 5.3 雙端檔案寫入邊界與 Milestone 收尾
- **本機專屬檔 (嚴禁 AI Studio 修改或回流覆蓋)**: `'package.json'`, `'package-lock.json'`, `'vite.config.ts'`, `'tsconfig.json'`, `'scripts/'` (含守門, 引用驗證, 敏感字掃描, 快照斷言, 階段收尾與發版腳本), `'.local-plans/'` (僅含本機編排進度檔, 臨時草稿與稽核工具, 列入 `.gitignore` 與 `.aistudio-relay.json` `excludePaths`; 版本更新大綱仍置於 `docs/*_SPEC.md` 並於結案後歸檔至 `docs/archive/`), `'src/hooks/appVersionController.ts'`, `'tests/hooks/appVersionController.test.ts'`, `'.github/'`, `'PROJECT_STATE.md'`, `'CHANGELOG.md'`.
- **AI Studio 負責範圍**: 業務程式碼 (`src/` 排除上述版號檔), 單元測試 (`tests/` 排除上述版號測試), 以及收尾 Phase 受影響之 `'docs/'` 基準分冊 (`'docs/ARCHITECTURE.md'`, `'docs/COMPONENTS.md'`, `'docs/DECISIONS.md'`, 排除 `'docs/archive/'` 且不改版號字樣).
- **收尾 Phase 數據包契約**: 因 `'PROJECT_STATE.md'` 屬本機專屬檔, AI Studio 於收尾 Phase 回覆末段提供最新檔數, 測試總數與索引更新摘要 (數據包), 由本機回流時統一寫入 `'PROJECT_STATE.md'`, 徹底避免雲端舊基準覆寫本機進度與版號.

---

## 6. Git, 分支治理與發版規則

### 6.1 全域三技能固定銜接
- **中繼協作**: AI Studio 派工與增量拉取一律透過全域 `aistudio-plan-relay` Skill 與根目錄 `.aistudio-relay.json`.
- **回流, 歸檔與發版 SOP**: 執行唯讀遠端白名單回流審查, 里程碑規格歸檔 (`docs/*_SPEC.md` -> `docs/archive/`), 分支合併與發版檢核時, 一律遵循全域 `backport-and-release` Skill.
- **提交與版本號契約**: 同一對話視窗首次執行 `commit`, `merge` 或 `tag` 前, 必須先載入一次全域 `git-workflow-and-versioning` Skill (英文 Conventional Commits / Annotated Tag, 繁體中文 `CHANGELOG.md`).

### 6.2 雙遠端, 分支治理, 提交紀律與版號同步 (指標)
- **雙遠端單行紅線**: 同步遠端 `aistudio` **僅作唯讀 `git fetch` 來源, 嚴禁對其執行任何 `git push` 或 `git merge aistudio/main`**; 主遠端 `origin` 僅常駐 `main` 與 `v*` Tags.
- 分級分支治理 (`vX.Y.0` 凍結保留 / 大規模 Patch 合併後刪除 / 小 Patch 與文檔直接線性提交), 顯式路徑原子提交與敏感字掃描, 發版前七處版號同步, 本機雙路徑最終驗證矩陣與兩段式推送細節, 統一見 `docs/PLAYBOOKS.md` SOP 4 / SOP 6 (發版優先呼叫 `scripts/release.mjs`, 預設 `--dry-run`).
- **敏感字掃描規則**: 敏感字樣式僅定義於 `scripts/test-sensitive-words.ps1` (搭配 `scripts/sensitive-scan-whitelist.txt`), 全域 Skill 樣式不適用.
