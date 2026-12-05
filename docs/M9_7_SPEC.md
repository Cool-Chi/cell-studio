# CellStudio — M9.7 專案檔案樹系統、惰性壓縮檔匯入與批次分析聯動規格書

## 1. 里程碑目標與嚴格邊界
- **M9.7 目標**：建立以「計算資料夾（Calculation Folder）」為基本操作單位的專案檔案樹系統，支援匯入本機資料夾（桌面）與 `.zip` 壓縮檔（跨平台／行動端主力），遞迴自動識別任意層級的晶體計算目錄與 VASP 檔案角色（為未來能帶 Band Structure 與態密度 DOS 繪圖預留索引基礎），透過瀏覽器 IndexedDB 持久化輕量結構快取以便重開 PWA 自動還原，導入 VS Code 風格預覽分頁機制，並與 M9 結構分析及批次基準總表深度聯動（突破 12 分頁上限）。
- **已拍板核心決策**：
  1. **計算節點開啟行為**：單擊覆寫「預覽分頁（Preview Tab）」；雙擊或點擊節點「於新分頁開啟（`+`）」才建立獨立釘選分頁（預覽分頁若經編輯自動轉正釘選）。
  2. **M9 分析與批次聯動**：支援檔案樹多選勾選（含同名子資料夾一鍵快選，如全部 `relax`）直接啟動 `BatchAnalysisModal`（不受 12 分頁限制），並支援於檔案樹釘選單一節點作為「專案基準（Project Reference）」。
  3. **M9.7 範圍收斂**：本階段專注檔案樹、檔案角色盤點與結構載入（含同資料夾 `CONTCAR` ⇄ `POSCAR` 切換）；**不實作** `INCAR` / `OSZICAR` 內容解析與能帶／DOS 繪圖（僅保留檔案角色 metadata 索引供 M10+ 擴充）。
  4. **重整持久性**：將專案目錄樹 metadata 與已識別之輕量結構檔文字快取至瀏覽器 IndexedDB，重開或重新整理 PWA 時自動還原專案檔案樹。
  5. **匯入入口**：於「左側專案檔案樹面板」與現有 `ImportModal` 內皆提供開啟專案（資料夾 / `.zip`）入口。
- **嚴格唯讀邊界**：
  - `src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/`、`src/analysis/` **全數禁止修改**。
  - **零新增 npm 套件**：維持既有 `package.json`（ZIP 解壓採瀏覽器原生 `DecompressionStream('deflate-raw')` 搭配 `File.slice()`；持久化採原生 `indexedDB` API）。
- **設計系統與 i18n 紅線（依 `docs/DESIGN_SYSTEM.md`）**：
  - 零 `transition-all` / `transition: all`；零 `< 13px` 文字；零硬編碼 `slate/sky/emerald`；零嵌套圓角卡片與裝飾膠囊（檔案角色標記僅用極簡等寬純文字）；**`ImportModal` 及全站檔案輸入維持零 `accept=` 屬性**（改以 Magic Bytes 與檔名判定）。
  - UI 文案與程式碼嚴禁出現 em-dash（`—`）或前後帶空白的 en-dash（` – `）。
  - 同步維護 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 並通過 `tests/i18n/i18n.test.ts`。
  - 側邊欄與抽屜動效皆採純 GPU 合成屬性並支援 `prefers-reduced-motion: reduce`。

---

## 2. Phase 1：無頭專案掃描引擎與零依賴惰性 ZIP 讀取器（`src/project/` 核心 + 單元測試）

**修改範圍**：新增 `src/project/`（不含 IndexedDB）與 `tests/project/`；**零既有檔案異動**；嚴禁匯入 React、DOM 或 Three.js。

### 2.1 `src/project/types.ts`
- `VaspFileRole`: `'structure' | 'config' | 'electronic' | 'energy' | 'other'`
- `ProjectFileEntry`:
  - `id: string`（正規化相對路徑，如 `Doped_Sn/relax/CONTCAR`）
  - `name: string`、`relativePath: string`、`size: number`、`role: VaspFileRole`
  - `cached: boolean`（是否已快取至 IndexedDB）
- `CalculationBundle`:
  - `primaryStructurePath: string | null`（自動選出的代表結構路徑）
  - `structureFiles: ProjectFileEntry[]`（該目錄內所有可載入之結構檔，支援 `CONTCAR` ⇄ `POSCAR` 切換）
  - `emptyContcarFallback: boolean`（偵測到 `CONTCAR` 為 0 bytes 而自動回退至 `POSCAR` 時為 `true`）
  - `roleFlags: { hasContcar: boolean; hasPoscar: boolean; hasOtherStructure: boolean; hasDos: boolean; hasBand: boolean; hasEnergy: boolean; hasConfig: boolean }`
  - `files: ProjectFileEntry[]`（已過濾黑名單後的目錄檔案清單）
- `ProjectTreeNode`（支援巢狀計算目錄，非強制僅葉節點可為計算目錄）：
  - `id: string`（目錄相對路徑）
  - `name: string`、`relativePath: string`
  - `isCalculation: boolean`
  - `calculation: CalculationBundle | null`
  - `children: ProjectTreeNode[]`
  - `descendantCalculationCount: number`（含自身與所有子孫計算節點總數）
- `ProjectIndex`:
  - `id: string`、`name: string`、`sourceType: 'folder' | 'zip'`、`importedAt: number`
  - `rootNodes: ProjectTreeNode[]`
  - `calculationCount: number`、`ignoredLargeFileCount: number`
  - `commonSubfolderNames: Array<{ name: string; count: number }>`（動態統計出現 `>= 2` 次的計算資料夾名稱，如 `relax (8)`、`dos (6)`，供批次一鍵勾選）

### 2.2 `src/project/zipReader.ts`（零依賴惰性 ZIP 解析）
- **僅讀取檔尾索引，絕不整檔解壓**：
  - 驗證 ZIP 簽章（開頭 `0x04034b50` 或 EOCD 簽章 `0x06054b50`）。
  - 以 `Blob.slice(Math.max(0, blob.size - 65557))` 搜尋 End of Central Directory（EOCD）並讀取 Central Directory 清單；僅對 Central Directory 區塊執行 `slice()`，即使 `.zip` 內含數百 MB `WAVECAR` 也能於毫秒內建出目錄索引且零 OOM。
  - 若偵測到 ZIP64（欄位為 `0xFFFF` / `0xFFFFFFFF`）或加密條目（General Purpose Bit 0）或不支援壓縮法（非 `0 = STORE` / `8 = DEFLATE`），回傳結構化錯誤或明確標記該條目不可讀取，不靜默損壞偏移量。
  - 正確處理 UTF-8 檔名旗標（Bit 11）與路徑正規化（統一 `/`、去除前導 `./` 與 `/`、排除 `..` 路徑穿越）。
- **單檔按需提取 `extractZipEntryText(blob, entry): Promise<string>`**：
  - 依 `localHeaderOffset` 讀取 Local File Header 取得精確資料起點，僅 `slice()` 該單一檔案的壓縮位元組。
  - Method `0` 直接解碼；Method `8` 透過原生 `DecompressionStream('deflate-raw')` 解壓為 UTF-8 字串。

### 2.3 `src/project/projectScanner.ts`
- **巨檔與雜訊黑名單（絕對忽略，永不讀取、永不快取）**：
  - 檔案名稱（不分大小寫）：`WAVECAR`, `CHG`, `CHGCAR`, `AECCAR0`, `AECCAR1`, `AECCAR2`, `LOCPOT`, `ELFCAR`, `TMPCAR`, `PARCHG*`, `XDATCAR`, `REPORT`, `.DS_Store`, `Thumbs.db`。
  - 目錄片段：`__MACOSX`, `.git`, `node_modules`。
  - 統計被忽略的大檔數供匯入摘要提示。
- **VASP 檔案角色識別**：
  - `structure`：`CONTCAR`、`POSCAR`（含常見前後綴如 `POSCAR_init`、`*.vasp`、`*.poscar`、`*.contcar`）、`*.cif`、`*.xyz`、`*.extxyz`。
  - `electronic`（供未來 M10+）：`DOSCAR`, `EIGENVAL`, `PROCAR`, `vasprun.xml`。
  - `energy`（供未來 M10+）：`OUTCAR`, `OSZICAR`。
  - `config`：`INCAR`, `KPOINTS`, `POTCAR`。
- **遞迴樹建構與計算資料夾識別**：
  - 若匯入的 `.zip` 或資料夾最外層只有單一共同包裝目錄（例如 `CsPbBr3_Project/...`），自動取其為 `projectName` 並適當展開呈現，避免多一層無意義根節點。
  - 任何目錄自身直接包含 `>= 1` 個 `structure` 檔（或 `electronic` / `energy` 計算產物）即標記 `isCalculation = true`，同時完整保留其底下巢狀子目錄的獨立計算節點。
  - **代表結構自動優先級**：`非空 CONTCAR (size > 0)` $\rightarrow$ `非空 POSCAR (size > 0)` $\rightarrow$ 其他非空 `*.vasp` $\rightarrow$ `*.cif` $\rightarrow$ `*.xyz`；若偵測到 `CONTCAR` 存在但 `size === 0`，自動回退 `POSCAR` 並設定 `emptyContcarFallback = true`。
  - 提供純函式樹過濾工具 `filterProjectTree(nodes, query, mode)`（支援關鍵字比對路徑／名稱、僅顯示含結構檔、僅顯示含 `CONTCAR`）與批次展開收集函式 `collectCalculationNodes(nodes)`。

### 2.4 Phase 1 單元測試（`tests/project/`）
- `tests/project/zipReader.test.ts`：於測試內以原生 `CompressionStream('deflate-raw')` 動態合成真實 ZIP（涵蓋 `STORE`、`DEFLATE`、UTF-8 中文／特殊路徑、巢狀目錄、加密／非法檔防護），驗證中央目錄索引與單檔按需解壓 100% 正確。
- `tests/project/projectScanner.test.ts`：涵蓋扁平結構、多層巢狀（`Vanilla/CsPbBr3_222/relax/CONTCAR` + `relax/round2/CONTCAR`）、0-byte `CONTCAR` 自動回退 `POSCAR`、黑名單濾除 `WAVECAR`/`__MACOSX`、同名子目錄統計（`relax`, `dos`）與樹搜尋過濾。

---

## 3. Phase 2：IndexedDB 輕量快取、專案 Hook 與 VS Code 預覽分頁機制

**修改範圍**：`src/project/projectStorage.ts`、`src/project/index.ts`、`src/hooks/useProjectWorkspace.ts`、`src/hooks/workspaceTabs.ts`、`src/hooks/useWorkspaceTabs.ts`、`src/components/WorkspaceTabBar.tsx`、`tests/`。

### 3.1 IndexedDB 輕量持久化（`src/project/projectStorage.ts`）
- 資料庫名稱：`cellstudio-project-cache`，版本 `1`，兩個 Object Store：
  1. `meta`：儲存單一活躍專案的 `PersistedProjectState`（`index: ProjectIndex`、`referenceNodeId: string | null`、`expandedNodeIds: string[]`、`activeNodeId: string | null`）。
  2. `files`：以 `relativePath` 為 key，儲存已快取之輕量結構檔文字內容（`{ path: string; text: string; size: number }`）。
- **快取安全上限與策略**：
  - 僅針對 `role === 'structure'` 且 `0 < size <= 2 MB` 的檔案提取文字並寫入 `files` store；單一專案快取總容量上限 `50 MB`（超過上限的後續檔案標記 `cached: false`，不中斷匯入並記錄提示計數）。
  - 非結構檔（`DOSCAR`、`EIGENVAL`、`OUTCAR`、`INCAR` 等）於 M9.7 **僅存 metadata 於 `meta`**，不寫入 `files` store，確保手機端儲存極致輕量。
- **降級與復原**：
  - 若瀏覽器禁用 IndexedDB（私密瀏覽）或拋出 `QuotaExceededError`，優雅降級為記憶體會話快取（`Map<string, string>`）並回傳非阻塞提示，絕不拋出未捕捉例外。
  - 提供 `loadPersistedProject()`、`savePersistedProject()`、`updatePersistedProjectUiState()`、`clearPersistedProject()`；實作可注入的儲存介面以利單元測試。

### 3.2 專案工作區狀態管理（`src/hooks/useProjectWorkspace.ts`）
- 啟動時自動呼叫 `loadPersistedProject()`，若有已快取專案立即還原完整檔案樹、`referenceNodeId` 與展開狀態。
- 提供統一匯入函式：
  - `importProjectFromFolder(fileList: FileList | File[])`：處理 `<input webkitdirectory>` 或桌面拖曳資料夾（遞迴讀取 `FileSystemDirectoryEntry`）。
  - `importProjectFromZip(file: File)`：以 `zipReader` 惰性索引，並分批（每批約 16 檔並讓出事件迴圈）提取輕量結構檔寫入快取，同步回報匯入進度狀態（`scanning / caching / ready / error`）。
  - `clearProject()`：清除狀態與 IndexedDB 快取。
- 提供檔案內容按需讀取與解析：`loadNodeStructure(nodeId, overrideFilePath?)`（優先讀記憶體／IndexedDB 快取，若當次會話持有原始 `File`/`Zip` 則按需讀取，最後交由既有 `src/io/` 解析為 `StructureState`）。
- 管理檔案樹 UI 狀態：搜尋關鍵字、過濾模式、勾選節點集合 `selectedNodeIds`、一鍵勾選同名子資料夾（如 `selectNodesByFolderName('relax')`）、以及專案基準節點 `projectReferenceNodeId`。

### 3.3 VS Code 風格預覽分頁機制（`workspaceTabs.ts`、`useWorkspaceTabs.ts`、`WorkspaceTabBar.tsx`）
- 擴充 `WorkspaceTab`（純附加可選欄位，100% 向下相容既有單檔分頁）：
  - `isPreview?: boolean`（同一時間最多僅 1 個預覽分頁）
  - `projectNodeId?: string`
  - `projectFilePath?: string`
- **操作規則**：
  1. **單擊檔案樹計算節點（`openPreviewTab`）**：
     - 若工作區已存在相同 `(projectNodeId, projectFilePath)` 的分頁（不論釘選或預覽），直接切換啟用該分頁，不重複開啟。
     - 否則若已有現存預覽分頁，原地覆寫該預覽分頁的結構與標題（維持 `isPreview: true`）。
     - 否則若總分頁數 `< MAX_WORKSPACE_TABS (12)`，建立新的預覽分頁；若 12 個皆為釘選分頁已滿，回傳友善提示（不靜默覆寫使用者已釘選分頁）。
  2. **雙擊節點或點擊節點「於新分頁開啟（`+`）」（`openPinnedTab`）**：
     - 若該節點正於預覽分頁中，直接將其轉正釘選（`isPreview = false`）。
     - 若已存在對應釘選分頁，直接切換至該分頁。
     - 否則建立新釘選分頁（遵循 `12` 上限）。
  3. **編輯自動釘選（Auto-pin on edit）**：預覽分頁一旦發生結構編輯（`dirty` 或歷史紀錄新增），自動轉為 `isPreview = false`，防止繼續點檔案樹誤蓋修改。
  4. **`WorkspaceTabBar.tsx` 視覺區分**：預覽分頁標題採斜體（`italic`）呈現，點擊預覽分頁標題雙擊亦可直接釘選轉正；維持 M8.5 `useExpandingTabs` 液態重排與無障礙語意。

### 3.4 Phase 2 單元測試
- 新增 `tests/project/projectStorage.test.ts`（驗證快取讀寫、單檔／總量上限裁切、配額錯誤降級、清除重置）。
- 擴充 `tests/hooks/workspaceTabs.test.ts`（驗證單擊覆寫預覽、去重切換、雙擊轉正釘選、編輯自動轉正、12 釘選分頁已滿保護）。

---

## 4. Phase 3：左側專案檔案樹面板、行動端抽屜與匯入入口整合

**修改範圍**：新增 `src/components/ProjectTreeSidebar.tsx`，更新 `src/components/ImportModal.tsx`、`src/components/AppHeader.tsx`、`src/App.tsx`、`src/i18n/en.ts`、`src/i18n/zh-TW.ts`。

### 4.1 `src/components/ProjectTreeSidebar.tsx`
嚴守 `docs/DESIGN_SYSTEM.md`（髮絲線分隔、零嵌套圓角卡片、零裝飾膠囊、所有文字 `>= 13px`、所有按鈕使用 `Button` 原語與 `useTactilePress`、支援鍵盤上下鍵／方向鍵導覽與 `prefers-reduced-motion: reduce`）：
1. **頂部專案標頭與空態**：
   - 未匯入專案時：簡潔顯示兩個主要動作按鈕——「匯入 `.zip` 專案（行動／桌面通用）」與「開啟資料夾（桌面瀏覽器偵測支援 `webkitdirectory` 時顯示）」，附一行簡短說明（自動識別巢狀計算目錄、自動跳過 `WAVECAR`/`CHGCAR` 大檔）。
   - 已匯入專案時：顯示專案名稱、計算節點總數、重開／更換專案與「清除快取並關閉」按鈕；匯入中顯示非阻塞進度條／狀態文字。
2. **搜尋、過濾與批次選取工具列**：
   - 搜尋框（依路徑／資料夾名稱即時過濾）與極簡過濾切換（全部 / 僅含結構 / 僅 `CONTCAR`）。
   - 「批次勾選」模式切換：開啟後各計算節點顯示核取方塊，頂部動態呈現常見同名子目錄快選鈕（例如依 `commonSubfolderNames` 顯示 `全選 relax (8)`、`清除`），底部浮出固定動作列顯示 **`批次分析 (N)`** 按鈕（Phase 4 接線）與設定基準提示。
3. **遞迴目錄樹清單**：
   - 群組資料夾：可摺疊／展開，右側極簡等寬純文字顯示子計算數量。
   - 計算節點：
     - **單擊**載入預覽分頁（行動端載入後自動收合左側抽屜露出 3D 畫布；批次勾選模式下點擊核取方塊不關閉抽屜）；**雙擊**或點擊懸浮／右側 **`+`** 鈕於新分頁釘選開啟。
     - 右側以極簡等寬純文字標示可用檔案角色（零圓角膠囊，例如低飽和純文字 `C` 代表 `CONTCAR`、`P` 代表 `POSCAR`、`D` 代表 `DOSCAR`、`B` 代表 `EIGENVAL/PROCAR`，並附完整 `title` 提示）。
     - 若節點為當前「專案基準（Project Reference）」，以清晰的強調色基準圖示／純文字標註；滑過或點擊節點操作區可一鍵「設為基準 / 取消基準」。
     - 若活躍計算節點內含多個結構檔（如同時有 `CONTCAR` 與 `POSCAR`），於該節點下方展開極簡結構檔切換列，點擊即可在 `CONTCAR` ⇄ `POSCAR` 間即時切換檢視；若發生 0-byte `CONTCAR` 自動回退則顯示簡潔純色提示。

### 4.2 桌面可摺疊邊欄與行動端左側抽屜（`src/App.tsx`、`src/components/AppHeader.tsx`）
- **`AppHeader.tsx`**：於左側品牌標誌旁新增輕量「專案檔案樹」開關圖示按鈕（當已有專案載入時顯示細微狀態點提示，嚴守行動端 `390px` 頂部列不溢位、不擠壓既有無障礙觸控區）。
- **桌面端（`>= 768px`）**：左側可摺疊邊欄（寬 `268px`），未匯入專案時預設收合不佔用 3D 畫布，匯入專案後自動展開；收合／展開確保 3D 視口平滑重框。
- **行動端（`< 768px`）**：左側滑出式覆蓋抽屜（寬 `min(84vw, 312px)`），採 GPU 合成層 `transform: translate3d` + Scrim `opacity` 非對稱過渡（`220ms` 進 / `150ms` 出，無 `transition-all`，尊重 `prefers-reduced-motion`），遮罩忽略左右邊緣 `< 28px` 保護系統側滑返回手勢，且與底部 `InspectorPanel` 互不衝突。

### 4.3 `ImportModal.tsx` 整合專案匯入入口
- 保留既有單一結構檔上傳／貼上／拖曳體驗不變，於 `ImportModal` 內新增「開啟專案（資料夾 / `.zip`）」分區或頁籤：
  - 提供「匯入 `.zip` 專案」與「選擇資料夾（支援 `webkitdirectory` 時顯示）」按鈕。
  - 拖曳 `.zip` 檔案或整個資料夾至 `ImportModal` 拖放區時，自動識別並導向專案匯入流程，完成後自動關閉 `ImportModal` 並展開專案檔案樹。
  - **嚴格維持 `ImportModal.tsx` 零 `accept=` 屬性**（以檔名副檔名與 ZIP Magic Bytes 驗證）。

### 4.4 雙語文案（`src/i18n/en.ts`、`src/i18n/zh-TW.ts`）
- 補齊檔案樹、預覽分頁、IndexedDB 快取提示、批次勾選、專案基準與專案匯入全部雙語鍵值，通過 `tests/i18n/i18n.test.ts`。

---

## 5. Phase 4：M9 結構分析與批次總表深度聯動 ＋ 基準文檔收尾

**修改範圍**：`src/hooks/useStructureAnalysis.ts`、`src/components/AnalysisPanel.tsx`、`src/components/BatchAnalysisModal.tsx`、`src/components/ProjectTreeSidebar.tsx`（接線批次分析按鈕）、`src/App.tsx`、`src/i18n/`、`docs/`、`PROJECT_STATE.md`。

### 5.1 專案基準（Project Reference）與同資料夾 `POSCAR` 聯動
- **`useStructureAnalysis.ts` & `AnalysisPanel.tsx`**：
  - 當專案中釘選了 `projectReferenceNodeId`（例如 `Vanilla/CsPbBr3_222/relax`）且當前活躍分頁並非該基準本身時，分析分頁之 Reference 預設自動對齊該專案基準（按需從 IndexedDB／專案快取解析基準 `StructureState`，無須先把基準開成一個 `WorkspaceTab`），即時產出 $\Delta V / V_0$ 與 $\Delta a, \Delta b, \Delta c$。
  - Reference 選擇器依序清楚分組列出：**專案基準（如有）**、**同資料夾 `POSCAR`（當活躍分頁為某計算節點的 `CONTCAR` 且同目錄存在非空 `POSCAR` 時自動出現，方便一鍵比對弛豫前後體積與鍵長變化）**、以及**其他已開啟之工作區分頁**；使用者隨時可手動覆寫為「無基準」或其他分頁。

### 5.2 檔案樹批次勾選直通 `BatchAnalysisModal`（突破 12 分頁上限）
- 擴充 `BatchAnalysisModal.tsx` 支援雙資料來源（完全不修改 `src/analysis/structure/` 核心演算法）：
  1. **已開啟分頁（Open Tabs）**：維持既有 M9 行為（無專案或未勾選時預設）。
  2. **已勾選專案節點（Selected Project Nodes）**：於檔案樹勾選任意數量（如 20 或 30 個）計算節點並點擊「批次分析 (N)」時，背景批次從快取解析各節點代表結構並以 `analyzeStructure` 計算完整指標表，直接以寬版 `ModalShell` 呈現：
     - 預設對齊 `projectReferenceNodeId`（若基準不在勾選清單內，自動置頂納入基準列對照）；亦可在 Modal 頂部切換基準節點。
     - 完整保留固定首欄、截斷模式切換、香農半徑覆寫繼承、一鍵複製 Markdown 表格與下載 `.csv`。
     - 點擊批次總表中的任一專案列，可即時於預覽分頁載入該結構檢視 3D 畫面並關閉 Modal。
  - 若專案中同時有已勾選節點與多個開啟分頁，於 Modal 頂部提供極簡來源切換（`已開啟分頁` / `已勾選節點`）。

### 5.3 基準文檔同步（可交由 AI Studio 端一併完成並回流）
- 更新 `docs/ARCHITECTURE.md`（補入 `src/project/` 無頭分層、零依賴惰性 ZIP 與 IndexedDB 快取架構契約）。
- 更新 `docs/COMPONENTS.md`（補入 `ProjectTreeSidebar`、左側邊欄／行動抽屜與 `BatchAnalysisModal` 雙來源說明）。
- 更新 `docs/DECISIONS.md`（補記 M9.7 決策：計算節點支援巢狀複合模型、零依賴惰性 ZIP + 黑名單防 OOM、IndexedDB 僅快取輕量結構檔與角色 metadata、VS Code 預覽分頁與編輯自動轉正、專案基準與突破 12 分頁批次總表）。
- 更新 `PROJECT_STATE.md`（標記 M9.7 完成與最新測試統計）。

---

## 6. 驗收標準（AI Studio 端執行）
1. **建置與測試**：`npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過，含新增 `tests/project/*.test.ts` 與全部既有測試（`workspaceTabs.test.ts`、`i18n.test.ts`、`analysis/*.test.ts`）。
2. **靜態紅線掃描**：`docs/DESIGN_SYSTEM.md` 全部 6 項掃描皆為 **0 筆命中**（特別確認 `ImportModal.tsx` 與全站檔案輸入零 `accept=`、零 `< 13px`、零 `transition-all`、零硬編碼色票、零 em-dash、零裝飾膠囊）。
3. **隔離驗證**：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/`、`src/analysis/` 全數零異動；`package.json` 零新增依賴。
4. **端對端實機場景檢查（桌面 `1280×720` + 手機 `390×844`，Light / Dark 雙主題）**：
   - 匯入含多層巢狀（如 `Vanilla/CsPbBr3_222/relax/`、`Doped_Sn/relax/`、`Doped_Sn/dos/` 及模擬大型 `WAVECAR` 假檔）之 `.zip`：正確辨識所有計算節點、忽略黑名單、0-byte `CONTCAR` 正確回退 `POSCAR`。
   - **重整持久化**：重新整理頁面（Reload）後，專案檔案樹、計算節點、角色標記與專案基準自動從 IndexedDB 還原，且點選節點無須重新匯入即可載入 3D 結構。
   - **預覽分頁行為**：單擊多個節點僅覆寫單一斜體預覽分頁；雙擊或按 `+` 轉正釘選；於預覽分頁編輯原子後自動轉正不被覆寫。
   - **M9 聯動**：於檔案樹釘選 `Vanilla` 為專案基準後，點擊任一摻雜節點，分析分頁自動算出 $\Delta V / V_0$；使用一鍵勾選全部 `relax`（測試超過 12 個節點）啟動 `BatchAnalysisModal`，成功產出完整對照表並匯出 Markdown / CSV。
   - 行動 `390×844` 左側抽屜滑出流暢、不與底部抽屜衝突、開啟 `prefers-reduced-motion: reduce` 正常降級。
