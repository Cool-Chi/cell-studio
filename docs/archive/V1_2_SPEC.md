# V1_2_SPEC.md — CellStudio v1.2.0 檔案樹系統全面重構規格書

- **目標版本**：`v1.2.0`（Minor Release；開發分支 `feat/v1.2-project-tree-overhaul`，全階段驗收通過後合併回 `main`、同步 `CHANGELOG.md` 並打標 `v1.2.0`）
- **核心目標**：將左側檔案樹全面重構為「**總覽（Overview）** ＋ **檔案（Files）**」雙軌系統，支援多專案快速切換、動態伸縮跨專案快取、階層化材料總覽、唯讀文字檔案檢視器與電子結構多分頁工作區。
- **既有紅線約束**：嚴守 `AGENTS.md`、`docs/ARCHITECTURE.md`（分層隔離與零循環依賴）、`docs/DESIGN_SYSTEM.md`（6 項靜態紅線 0 命中）、`src/core/` 唯讀不更動、`ADR-01` 至 `ADR-69`（含 `ADR-10` 零新增 npm 套件、`ADR-12`/`ADR-38` 單一 WebGL Context 與雙視圖常駐、`ADR-41`/`ADR-56` 嚴禁原始 `PROCAR`/`OUTCAR`/`WAVECAR`/`CHGCAR` 寫入 IndexedDB、`ADR-68` StrictMode 純更新器）。

---

## 1. 拍板架構決策摘要

| 項目 | 拍板方案 | 設計意圖與演進預留 |
|---|---|---|
| 側欄雙軌命名 | **總覽（`Overview`）** / **檔案（`Files`）** | `Overview` 聚焦語意計算材料（3D＋電子雙入口、基準星號、批次分析）；`Files` 專注唯讀原始目錄瀏覽與文字檔檢視。 |
| 檔案檢視器承載 | `ModalShell` `xl` 寬版／行動抽屜（`React.lazy`） | 零衝擊 `AppHeader` 窄屏寬度與 `ADR-57` 零位移；內部採「無頭讀取器 ＋ 獨立檢視核心 ＋ Modal 外殼」三層解耦，預留未來升級類 VS Code 編輯器分頁之擴充點。 |
| 專案工作區隔離 | **每專案獨立分頁組**（類 VS Code 工作區切換） | 切換專案自動快照並還原該專案的 3D 分頁、電子分頁與最後活躍視圖，消除跨專案同名目錄（如 `Sn_1/relax/CONTCAR`）混淆。 |
| 多專案快取治理 | **IndexedDB v3 ＋ 動態上限 ＋ 全域硬頂 ＋ 跨專案 LRU** | 隨已載入專案數線性擴充預算，並受全域硬上限與瀏覽器剩餘空間 `25%` 鉗制；永不淘汰專案索引與原生句柄。 |
| 電子多分頁樣式 | **全域共用繪圖外觀 ＋ 每分頁獨立資料與覆寫** | 對齊 `ADR-47`/`ADR-58` 論文統一規格出圖習慣，每分頁獨立保留群組配對覆寫與費米能級微調，並以記憶體 LRU 熱池防行動端 OOM。 |
| 分析入口歸屬 | **專案基準星號與批次分析核取移入 `Overview`** | `Files` 視圖保持純粹原始檔案總管；批次基準總表依材料項目勾選更直覺。 |

---

## 2. 模組設計細節

### 2.1 多專案持久化與動態快取（IndexedDB `cellstudio-project-cache` v3）
- **資料庫升級（v2 -> v3）**：
  - 新增 `projects` object store（主鍵 `projectId`）：保存 `ProjectRegistryEntry`（`projectId`、`name`、`sourceKind: 'directory-handle' | 'zip-handle' | 'directory-files' | 'zip-file'`、`createdAt`、`lastOpenedAt`、`fileCount`、`nodeCount`、`cachedFileBytes`、`cachedElectronicBytes`、`hasPersistedHandle`、`rootPathLabel`）。
  - 既有 `meta`、`files`、`handles`、`electronic_cache` 全數以 `projectId` 區隔；`idbConnection.ts` 於 `onupgradeneeded` 自動將 v2 既有單專案資料無縫遷移至 `projects` 註冊表，確保升級零資料遺失。
  - 記錄 `activeProjectId` 供冷啟動 `hydrate()` 還原最後開啟的專案。
- **動態快取配額公式（`src/project/storage/cachePolicy.ts`）**：
  - 單專案基礎預算：輕量檔 `50 MB`、電子二進位快取 `80 MB`。
  - 全域硬上限：輕量檔 `250 MB`、電子二進位快取 `320 MB`。
  - 動態有效上限：
    - `effectiveFileBudget = min(max(1, projectCount) * 50 MB, 250 MB, floor(remainingQuota * 0.25))`
    - `effectiveElectronicBudget = min(max(1, projectCount) * 80 MB, 320 MB, floor(remainingQuota * 0.25))`
    - （無法取得 `navigator.storage.estimate()` 時退回 `min(projectCount * base, hardCap)`；單筆電子快取上限維持 `30 MB`、單一輕量檔上限維持 `2 MB` / 電子小檔 `4 MB`）。
  - **跨專案 LRU 淘汰順序**：超額時依 `lastOpenedAt` 由舊至新淘汰**非當前活躍專案**之 `electronic_cache` -> 再淘汰非代表結構檔快取 -> 最後才淘汰當前專案內最久未存取之 `electronic_cache`。**嚴格禁止淘汰 `projects` 註冊表、`meta`（目錄樹索引）與 `handles`**。
- **專案切換生命週期**：
  - 切換專案必先停止前專案 `ProjectFolderWatcher.stop()`（嚴守 `ADR-65` `DW-05`），遞增 `importSeqRef`（`DW-04`），清空暫態同步橫幅，再載入目標專案索引與句柄狀態（已快取索引直接秒開不阻塞全量重掃，`ADR-56`）。
  - 降級非句柄 `.zip` / `webkitdirectory` 專案於瀏覽器重開後仍保留於清單，可檢視樹與已快取結構／電子圖表，點擊未快取大檔時提示重新選取來源檔。

### 2.2 總覽階層樹與原始檔案掃描擴充
- **總覽階層樹（`src/project/grouping/overviewTreeBuilder.ts`，純無頭）**：
  - 整合專案內**所有材料容器**：包含（a）具能帶／DOS 之電子結構群組，與（b）僅含 3D 結構檔（如 `relax/CONTCAR`、`POSCAR`、`*.cif`、`*.xyz`）尚未計算電子結構的目錄。
  - 維持 `ADR-40` 階段語意聚合（`band`/`dos`/`scf`/`relax` 歸併至同一材料節點；`conv`/`test` 歸類為輔助項目受「顯示輔助計算」開關控制）。
  - 依 `relativePath` 重建資料夾樹，並實作 **Compact Folders（單鏈純目錄路徑壓縮）**：若某目錄節點僅有 1 個子目錄且自身無材料項目，自動合併顯示為 `A / B / C`。
  - 每個材料節點輸出：`id`、`displayName`、`relativePath`、`primaryStructureNodeId`（含 `CONTCAR ⇄ POSCAR` 候選資訊）、`electronicGroupId`（可空）、`capabilities`（`has3D`、`hasBand`、`hasDos`、`hasProcar`）、`isAuxiliary`。
- **原始檔案掃描擴充（`src/project/scanner/`）**：
  - 擴充 `fileClassifier.ts` 納入一般文字、設定與腳本檔（`INCAR`、`KPOINTS`、`OSZICAR`、`POTCAR`、`OUTCAR`、`vasprun.xml`、`*.slurm`、`*.pbs`、`*.sh`、`*.py`、`*.txt`、`*.md`、`*.json`、`*.yaml`、`*.yml`、`*.log`、`*.cif`、`*.xyz`、`POSCAR*`、`CONTCAR*`），標記 `role` 與 `isTextViewable`。
  - 嚴格維持 `ADR-27` / `ADR-41` 巨檔黑名單保護：`WAVECAR`、`CHGCAR`、`CHG`、`AECCAR0/1/2`、`LOCPOT`、`ELFCAR`、`PROOUT`、`TMPCAR` 等巨型二進位檔**絕不在目錄走訪時呼叫 `getFile()`**，於檔案樹中標記為不可預覽二進位或受黑名單過濾（`__MACOSX`、`.git`、`node_modules` 維持完全排除）。

### 2.3 側欄重構與唯讀檔案檢視器
- **頂部多專案切換器（`ProjectConnectionBar.tsx`）**：
  - 顯示當前專案名稱下拉選單，展開後列出全部已註冊專案（專案名、來源類型純文字 `Folder` / `ZIP`、連線狀態色點、快取用量等寬文字如 `42 / 250 MB`、單專案「清除快取」與「移除專案」鈕，以及底部「匯入新專案」）。
  - 維持 `DESIGN_SYSTEM.md` 紅線：零裝飾性膠囊、零 `< 13px` 文字、觸控熱區 `>= 36px`。
- **側欄雙分頁（`ProjectTreeSidebar.tsx`）**：
  - 分頁標籤改為 **`Overview` / `總覽`**（有專案時預設分頁）與 **`Files` / `檔案`**。
  - **總覽視圖（`ProjectOverviewTreeView.tsx`）**：
    - 渲染 2.2 階層樹；新匯入專案預設僅展開頂層根節點，所有子資料夾全收合（延續 `v1.1.1`），並支援搜尋過濾。
    - 單一材料列包含：批次分析核取方塊、材料末層名稱（完整路徑置 `title`）、等寬能力標記（`3D` / `B` / `D` / `P`）、`CONTCAR ⇄ POSCAR` 切換（若有）、基準星號鈕，以及「開 3D」／「開能帶」直接入口（`supportsHoverReveal` 驅動，`ADR-51`）。
    - 勾選材料時底部浮現「批次分析 (N)」動作列，直接串接既有 `BatchAnalysisModal`（`ADR-31`）。
  - **檔案視圖（`ProjectTreeFileView.tsx`）**：
    - 移除基準星號與批次多選核取，專注於原始目錄與檔案瀏覽、搜尋與副檔名／角色標記。
    - 點擊可檢視文字檔開啟唯讀檢視器；點擊不可預覽二進位檔顯示溫和資訊提示。
- **唯讀檔案檢視器（三層解耦，便於未來轉型編輯器）**：
  1. `src/hooks/project/projectFileReader.ts`（零 React）：統一自原生句柄／ZIP／IDB 讀取文字（支援 `AbortSignal` 與世代號防競態）；依檔案大小採分級策略：
     - `<= 2 MB`：完整讀取文字。
     - `> 2 MB`：僅讀取開頭 `128 KB`（`head`）或結尾 `256 KB`（`tail`，借鏡 `ADR-37` 串流切片），其中 `OUTCAR` 與 `OSZICAR` **預設自動開啟 `tail` 模式**以便直接檢視最終收斂能量與 `E-fermi`。
  2. `src/components/project/ProjectFileViewerContent.tsx`（獨立核心元件，零 Modal 耦合）：等寬字體＋行號欄、輕量 `Ctrl+F` 關鍵字搜尋與上／下筆跳轉、大檔 `Head / Tail` 切換與截斷說明列、複製全文鈕（經 `useCopyFeedback`）、檔案路徑／大小／修改時間標頭；若為支援之結構檔（`POSCAR`/`CONTCAR`/`CIF`/`XYZ`），標題列額外提供「在 3D 開啟」按鈕。
  3. `src/components/ProjectFileViewerModal.tsx`（`React.lazy` 掛載於 `WorkspaceModalsHost.tsx`，外層包覆 `ErrorBoundary`）：使用 `ModalShell` `xl` 寬版／行動底部抽屜、`Esc` 關閉。

### 2.4 電子結構多分頁系統與每專案獨立工作區
- **電子分頁無頭狀態機（`src/hooks/electronic/electronicTabs.ts`，零 React）**：
  - 上限 `MAX_ELECTRONIC_TABS = 12`（對齊 3D `MAX_WORKSPACE_TABS`）。
  - 單擊 `Overview` 材料節點之電子入口一律開啟正式固定電子分頁（若同 `(projectId, groupId)` 已開啟則直接聚焦；若僅存在空初始狀態則取代之，比照 `ADR-30`）。
  - 每分頁儲存輕量中繼資料：`id`、`projectId`、`groupId`、`title`（末層名）、`fullPath`、`structureFormula`、`sourcePaths`、`groupOverride`、`fermiOverride`、`status`。
  - **記憶體熱快取池（`MAX_ELECTRONIC_HOT_CACHE = 4`）**：僅在 JS Heap 保留最近瀏覽的 4 個完整解析包（含 `Float32Array` PROCAR 權重）；切換至遭逐出之冷分頁時，透明自 IDB `electronic_cache` 毫秒回填，避免行動端多開分頁 OOM；快取未命中且權限為 `prompt` 時維持 `ADR-56` 內聯恢復連線提示條。
  - **全域共用視覺樣式**：繪圖外觀設定（`layout`、`projectionMode`、`dosMax`、`dosSmearingSigma`、`lineWidth`、`fillOpacity`、`aspectPreset`、`fontScale`、`lockEnergyWindow` 與鎖定視窗）跨所有電子分頁共享（`ADR-47`/`ADR-58`）；切換電子分頁僅切換資料集、`groupOverride` 與 `fermiOverride`。
- **每專案獨立工作區快照（`src/hooks/project/projectWorkspaceSessions.ts`，零 React）**：
  - 記憶體維護 `Map<string, ProjectWorkspaceSession>`（鍵為 `projectId`，無專案散檔採 `'__standalone__'`），保存各專案之 `{ tabs3D, activeTab3DId, tabsElectronic, activeTabElectronicId, activeCanvasView }`。
  - 切換專案前先以 `getCameraState()` 寫回當前 3D 分頁相機狀態，完整快照存入舊專案鍵，再還原目標專案工作區；首次開啟之專案建立乾淨預設工作區。
  - **全域未存檔安全網**：`anyTabDirty`（供 `beforeunload` 與 `ADR-66` PWA 更新攔截使用）聚合檢核所有記憶體中專案工作區的髒分頁，確保背景專案的未存檔編輯不因頁面重載遺失。
- **統一分頁列（`WorkspaceTabBar.tsx`）**：
  - 解除 `Band & DOS` 視圖隱藏限制（僅 Zen Mode 隱藏）；依 `activeCanvasView` 渲染 3D 分頁組或電子分頁組，完整沿用 `useExpandingTabs` 液態展開動畫與 `>= 36px` 觸控熱區。
  - `useProjectElectronicBridge.ts` 維持 `ADR-57` 雙向智慧 `[3D | Band & DOS]` 連動：切至另一視圖時自動聚焦或開啟同材料分頁。

---

## 3. 分階段實作路線圖（Phase 1 – Phase 5）

每階段交付皆須於 AI Studio 端完整通過 `npm run check`（`tsc --noEmit && npm run guard && vitest run && vite build`），再由本機 Agent 審核 Diff 執行白名單回流並於 `feat/v1.2-project-tree-overhaul` 分支建立原子提交。

| 階段 | 範圍與核心交付 | 主要異動路徑 | 必過驗證重點 |
|---|---|---|---|
| **Phase 1** | **IDB v3 多專案儲存引擎、動態快取配額與專案切換控制器** | `src/project/storage/*`、`src/project/handleStorage.ts`、`src/hooks/project/*`、`src/hooks/useProjectWorkspace.ts`、`tests/project/projectStorage.test.ts`、`tests/hooks/projectWorkspaceResilience.test.ts` | v2 -> v3 自動遷移測試、動態配額上限與跨專案 LRU 淘汰（不刪索引／句柄）、切換專案 `DW-04`/`DW-05` 競態防護、`npm run guard` 0 違規 |
| **Phase 2** | **總覽階層樹引擎（Compact Folders）＋ 原始檔案掃描擴充** | `src/project/grouping/overviewTreeBuilder.ts`、`src/project/grouping/*`、`src/project/scanner/*`、`tests/project/electronicGrouping.test.ts`、`tests/project/projectScanner.test.ts` | 3D 單獨目錄與電子群組融合、單鏈目錄壓縮、`conv`/`test` 輔助隔離、一般文字檔收錄與黑名單巨檔零 `getFile()` 測試 |
| **Phase 3** | **側欄雙軌重構（總覽／檔案）、多專案切換器與唯讀檔案檢視器** | `src/components/ProjectTreeSidebar.tsx`、`src/components/project/*`、`src/components/ProjectFileViewerModal.tsx`、`src/components/WorkspaceModalsHost.tsx`、`src/hooks/project/projectFileReader.ts`、`src/i18n/locales/{en,zh-TW}/*` | 總覽視圖雙入口／星號／批次分析回歸、檔案視圖純瀏覽、檢視器 `<= 2 MB` 全文與 `> 2 MB` `Head/Tail`（`OUTCAR`/`OSZICAR` 預設 `tail`）＋搜尋＋`Open in 3D`、i18n 100% 同步 |
| **Phase 4** | **電子結構多分頁、記憶體 LRU 熱池、每專案獨立工作區與統一分頁列** | `src/hooks/electronic/electronicTabs.ts`、`src/hooks/project/projectWorkspaceSessions.ts`、`src/hooks/useElectronicWorkspace.ts`、`src/hooks/useWorkspaceTabs.ts`、`src/hooks/useProjectElectronicBridge.ts`、`src/components/WorkspaceTabBar.tsx`、`src/App.tsx` | 電子 12 分頁與 4 筆熱池淘汰回填、全域樣式共享＋每分頁覆寫獨立、切換專案分頁組與相機快照還原、跨專案全域 `anyTabDirty` 防護、`[3D \| Band & DOS]` 雙向連動 |
| **Phase 5** | **跨裝置整合收尾、分包檢查、基準文檔同步與 `v1.2.0` 封版** | `vite.config.ts`（確認分包 `< 500 kB`）、`docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`（新增 `ADR-70`–`ADR-73`）、`PROJECT_STATE.md`、`CHANGELOG.md`、三處版號同步 `1.2.0` | 雙路徑（`/` 與 `/cell-studio/`）建置入口 `< 500 kB` 0 警告、全套單元／整合測試與 6 項設計紅線 0 命中、跨裝置實機冒煙驗收後合併 `main` 並打標 `v1.2.0` |

---

## 4. 預計新增之架構決策紀錄（於 Phase 5 寫入 `docs/DECISIONS.md`）
- **ADR-70**：IndexedDB v3 多專案註冊表、動態伸縮快取配額（`50/80 MB` × 專案數，硬頂 `250/320 MB` 與 `25%` 剩餘空間）與不刪索引／句柄之跨專案 LRU。
- **ADR-71**：側欄「總覽（`Overview`）＋檔案（`Files`）」雙軌職責分離、材料階層樹（Compact Folders）與三層解耦之零依賴唯讀檔案檢視器（`> 2 MB` 頭尾切片、`OUTCAR`/`OSZICAR` 預設檔尾）。
- **ADR-72**：電子結構 12 分頁狀態機、4 筆記憶體熱快取池防行動端 OOM 與全域視覺樣式共享契約。
- **ADR-73**：每專案獨立工作區分頁快照與跨專案全域未存檔變更（`anyTabDirty`）保護防線。
