# CellStudio — M10.5 專案句柄持久化、動態資料夾同步與電子結構群組重構規格書

## 1. 里程碑目標與嚴格邊界
- **M10.5 目標**：
  1. **零複製持久化掛載＋解析二進位快取（雙軌）**：於支援 File System Access API 的 Chromium 瀏覽器（Desktop 與 Chrome Android 132+）改採 `FileSystemDirectoryHandle` / `FileSystemFileHandle` 持久化掛載，重開網頁／PWA 無須重新匯入即可直接按需串流讀取 `PROCAR`、`DOSCAR`、`OUTCAR` 等大檔；針對拖放 `.zip` 或非 Chromium 環境，將已解析之精簡 `Float32Array` 與費米能階（$E_F$）寫入 IndexedDB 並實作配額／LRU 控管。
  2. **類 VS Code 動態資料夾同步（Live Folder Sync）**：Desktop Chromium 133+ 透過 `FileSystemObserver` 遞迴監聽本機專案資料夾變動，Android 及其他環境以視窗切回前景自動輕量 Metadata 比對（僅比對路徑／`size`／`lastModified`）與手動同步鈕降級；檔案樹背景自動更新，當前檢視中之 3D 結構或能帶／DOS 來源檔若於磁碟異動，則以非中斷頂部提示條提供一鍵重載。
  3. **階段語意驅動之電子結構群組分類重構**：徹底解決非對稱目錄深度（如 `K/band` 並存 `Vanilla/CsPbBr3_222/band` 與 `Mn/ISPIN2/band`）及 VASP 副產物雜訊（`conv/`、`relax/`、`scf/`、`bulk/*/` 內建產生之非目標 `DOSCAR`/`EIGENVAL`）造成的錯亂與遺漏，移除數量截斷，於空態畫布與左側專案邊欄同步提供完整可搜尋之「電子結構群組」視圖，並支援手動抽換配對目錄。
- **嚴格唯讀邊界**：
  - `src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/`、`src/analysis/` **全數禁止修改**（二進位序列化編解碼放置於 `src/project/electronicCacheCodec.ts`，不入侵 `src/analysis/electronic/`）。
  - **零新增 npm 套件**：維持既有 `package.json`（全採瀏覽器原生 File System Access API、`FileSystemObserver`、`IndexedDB`、`StorageManager`）。
- **設計系統與 i18n 紅線（依 `docs/DESIGN_SYSTEM.md`）**：
  - 零 `transition-all` / `transition: all`；零 `< 13px` 文字；零硬編碼 `slate/sky/emerald`；零嵌套圓角卡片與裝飾膠囊；**全站所有 `<input type="file">` 嚴格維持零 `accept=` 屬性**（`showOpenFilePicker()` 亦不設副檔名限制，確保無副檔名 VASP 檔與 `.zip` 皆可選取）。
  - UI 文案與程式碼中嚴禁出現 em-dash（`—`）或前後帶空白的 en-dash（` – `）。
  - 同步維護 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 並通過 `tests/i18n/i18n.test.ts`。

---

## 2. Phase 1：階段語意電子結構群組分類與配對引擎（`src/project/electronicGrouping.ts` + 單元測試）

**修改範圍**：新增 `src/project/electronicGrouping.ts`、視需要擴充 `src/project/types.ts`、`src/project/projectScanner.ts`（補記錄輕量 `lastModified` 與可選 `kpointsLineMode` 標記）、保留並對接 `src/project/electronicPairing.ts`、新增 `tests/project/electronicGrouping.test.ts`。**本階段不動 UI 與 IndexedDB 邏輯**。

### 2.1 計算目錄階段語意分類（`classifyCalculationStage`）
依目錄名稱（不分大小寫、詞界匹配）結合實際檔案清單判定 `StageKind`：
- `'band'`：名稱符合 `band` / `bands` / `bs` / `bandstructure`（含前綴／後綴如 `band_pbe`, `01_band`, `HSE_band`）且含 `EIGENVAL` 或 `PROCAR`。
- `'dos'`：名稱符合 `dos` / `pdos` / `tdos`（含前綴／後綴如 `dos_pbe`, `HSE_DOS`）且含非空 `DOSCAR`。
- `'scf'`：名稱符合 `scf` / `static` / `chg` / `single_point`（主要作為可靠的 $E_F$ 參考源）。
- `'relax'`：名稱符合 `relax` / `opt` / `vc-relax` / `geom`（結構弛豫，非主要電子繪圖目標）。
- `'conv'`：名稱符合 `conv` / `converge` / `convergence` / `ktest` / `encut`（收斂測試，嚴格排除於主要電子結構群組之外）。
- `'generic'`：其餘任意命名目錄（例如 `bulk/Cs` 或扁平單資料夾計算）。

### 2.2 由下而上兩級群組聚類演算法（`buildElectronicGroups`）
輸出 `ElectronicGroup[]`（每組包含唯一 `id`、完整相對顯示名稱 `displayName` 如 `Vanilla / CsPbBr3_222`、`Mn / ISPIN2`、`K`、`tier: 'primary' | 'auxiliary'`、配對結果 `bandNodeId` / `dosNodeId` / `fermiNodeId` / `structureNodeId`、配對來源摘要文字與可選多變體清單）：

1. **Tier 1：主要電子結構群組（Primary Groups，預設全數展示、絕不截斷）**
   - **規則 A（材料優先容器，支援任意非對稱深度）**：
     - 掃描整棵樹中所有容器節點：若某容器的**直接子節點**包含至少 1 個 `'band'` 階段或 `'dos'` 階段（例如 `K/` 底下有 `band/` + `dos/` + `scf/`、`Vanilla/CsPbBr3_222/` 底下有 `band/` + `dos/`、`Mn/ISPIN2/` 底下有 `band/` + `dos/`），則該容器獨立成為一個 **Primary 材料群組**（容器內部的 `conv/` 與 `relax/` 不得干擾配對）。
     - 若同一材料容器下有多組變體（例如 `band_pbe` + `dos_pbe` 與 `band_hse` + `dos_hse`），依共同後綴配對為獨立子群組；若僅單組則直接配對 `band` + `dos`，並依優先級 `dos/DOSCAR -> scf/OUTCAR -> relax/OUTCAR -> band/DOSCAR` 自動決定可靠 $E_F$ 來源。
     - 顯示名稱取該容器相對於專案根目錄的完整識別路徑（以 ` / ` 串接，如 `Vanilla / CsPbBr3_222`、`Mn / ISPIN1`、`Mn / ISPIN2`、`K`），確保同層或跨層絕不撞名。
   - **規則 B（扁平電子計算目錄）**：
     - 未被規則 A 收編且非 `'conv' | 'relax' | 'scf'` 之 `'generic'` 目錄：若具備 `PROCAR`、或偵測到 Line-mode `KPOINTS`（搭配 `EIGENVAL`）、或整份專案完全沒有任何顯式 `'band'`/`'dos'` 子目錄但該目錄具有非空 `DOSCAR`/`EIGENVAL`，則歸為 Primary 群組。
   - **規則 C（任務優先目錄備援）**：
     - 若某名為 `'band'` 的目錄本身無計算檔，底下卻有多個樣品子目錄（如 `band/Sn`、`band/Rb`），不往上合併，而是逐一將子目錄建為群組，並自動跨樹比對同名 `'dos'` 子目錄（如 `dos/Sn`）。
2. **Tier 2：輔助電子候選（Auxiliary Groups，預設隱藏、一鍵展開）**
   - 凡屬 `'scf'`、`'relax'` 或位於 `bulk/` 等僅含 VASP 預設產出 `DOSCAR`/`EIGENVAL`（無 `PROCAR`、無 Line-mode `KPOINTS`、無 `band`/`dos` 子目錄）的計算節點，歸入 `tier: 'auxiliary'`，絕不汙染 Primary 清單，但使用者仍可勾選「顯示輔助計算（SCF / Bulk）」存取。
3. **排序與手動覆寫支援**：
   - Primary 群組內依完整度（`Band + DOS` 優先於僅 `Band` 或僅 `DOS`）再依原始目錄樹順序排列，**移除任何 `.slice(0, N)` 硬截斷**。
   - 提供 `applyManualGroupOverride(group, override)`，允許針對任意群組單獨指定自訂的 `bandNodeId`、`dosNodeId` 或 `fermiNodeId`。

### 2.3 Phase 1 單元測試（`tests/project/electronicGrouping.test.ts`）
- 以真實 `VASP_CsPbBr3/` 完整非對稱目錄結構為黃金測試集（涵蓋 `Vanilla/{CsPbBr3, CsPbBr3_222, CsPbBr3_444}`、`{K, Rb, Sn, Ge, Cl, I}/{conv, relax, scf, band, dos}`、`{Mn, Mn_444_33}/{ISPIN1, ISPIN2}/{conv, relax, scf, band, dos}` 與 `bulk/{Cs, K, Rb, Pb, Sn, Ge, Mn, Cl, Br, I}` 內含預設 `DOSCAR`/`EIGENVAL`/`OUTCAR`）：
  - 驗證 Primary 群組精準產出所有目標材料（含 `Vanilla / CsPbBr3_222`、`Mn / ISPIN1`、`Mn / ISPIN2`、`Mn_444_33 / ISPIN2`、`K`、`Sn` 等），且零出現 `conv`、`relax`、`scf`、`bulk/*` 雜訊。
  - 驗證 `bulk/*` 正確落入 `auxiliary` 層級。
  - 驗證扁平目錄、多變體（`band_PBE`/`band_HSE`）與任務優先（`band/Sn` + `dos/Sn`）三種拓撲皆 100% 正確配對。

---

## 3. Phase 2：原生檔案系統句柄持久化與解析二進位快取（`src/project/` + `tests/project/`）

**修改範圍**：新增 `src/project/handleStorage.ts`、`src/project/electronicCacheCodec.ts`，升級 `src/project/projectStorage.ts`、`src/project/projectScanner.ts` 與 `tests/project/`。

### 3.1 IndexedDB 資料庫升級（`cellstudio-project-cache` v1 -> v2）
嚴格向下相容 M9.7 / M10 之 v1 資料庫（保留既有 `meta` 與 `files` Object Store），新增兩個 Store：
1. **`handles`**：儲存活躍專案的原生句柄紀錄：
   - `{ key: 'active', kind: 'directory' | 'zip-file', handle: FileSystemDirectoryHandle | FileSystemFileHandle, name: string, savedAt: number }`
   - 支援完整序列化存取與清除（不支援 structuredClone 句柄之環境優雅略過）。
2. **`electronic_cache`**（供無 Handle 來源，如拖放 `.zip` 或 Safari/Firefox 使用）：
   - Key 為群組或來源指紋（`groupId::signature`），儲存緊湊解析結果：
     - `band`: 精簡 `BandStructureData`（`Float64Array`/`Float32Array` 直接結構化存入，無需 JSON 轉字串膨脹）
     - `projected`: 緊湊 `ProjectedBandData`（`Float32Array`，100 MB 原始 `PROCAR` 僅約 2–8 MB）
     - `dos`: 緊湊 `DosData`（`Float32Array`）
     - `fermi`: 來源資訊與已提取之標量 `eFermi`（8 bytes，取代數十 MB 原始 `OUTCAR`）
     - `lastAccessedAt: number`、`approxBytes: number`
   - **配額與 LRU 保護**：單筆上限 `30 MB`、總電子快取預算上限 `80 MB`（並透過 `navigator.storage?.estimate()` 確保不超過可用剩餘空間的 `25%`），超出預算時自動依 `lastAccessedAt` 淘汰最舊條目；遇 `QuotaExceededError` 安全降級不影響繪圖。

### 3.2 原生檔案系統句柄掛載與權限狀態機（`src/project/handleStorage.ts`）
- **能力偵測**：
  - `supportsDirectoryHandlePicker()`: `'showDirectoryPicker' in window`（涵蓋 Desktop Chromium 86+ 與 Chrome Android 132+）
  - `supportsFileHandlePicker()`: `'showOpenFilePicker' in window`
- **掛載與權限復原流程**：
  - 掛載資料夾：`window.showDirectoryPicker({ id: 'cellstudio-project', mode: 'read' })`；掛載 `.zip`：`window.showOpenFilePicker({ id: 'cellstudio-project-zip', multiple: false })`（零副檔名限制，以 Magic Bytes 驗證是否為 `.zip`）。
  - 定義 `HandlePermissionState = 'none' | 'granted' | 'prompt' | 'denied'`：
    - 頁面啟動讀取 `handles` store 後，呼叫 `handle.queryPermission({ mode: 'read' })`：
      - 若為 `'granted'`（如已安裝 PWA 或使用者曾選「每次造訪都允許」）：立即無縫建立檔案句柄索引，點選任意 `PROCAR` / `DOSCAR` / `OUTCAR` 直接零複製串流讀取磁碟。
      - 若為 `'prompt'`：立即先以 `meta` 還原既有檔案樹與快取結構供瀏覽，同時回報 `'prompt'` 狀態讓 UI 顯示一鍵「恢復資料夾連線」按鈕（點擊觸發 `handle.requestPermission({ mode: 'read' })`，無須重新挑選資料夾）。
- **句柄直接串流讀取介面（`readHandleFileText` / `readHandleFileStream` / `readHandleFileTailText`）**：
  - 依 `relativePath` 沿 `FileSystemDirectoryHandle` 解析出目標 `FileSystemFileHandle` 並呼叫 `getFile()`：
    - `OUTCAR` 僅透過 `file.slice(Math.max(0, file.size - 262144)).text()` 讀取最後 256 KB（耗時 `< 5ms`）。
    - `PROCAR` 直接透過 `file.stream()` 串流餵入 `parseProcarStream`，零額外記憶體複製。
  - 若句柄為 `zip-file`（本機 `.zip` 句柄），透過 `fileHandle.getFile()` 取得最新 `File` 後沿用既有 `zipReader` 惰性 `slice` 串流。

### 3.3 目錄句柄輕量掃描（`scanDirectoryHandle`）
- 遞迴遍歷 `FileSystemDirectoryHandle.entries()`，套用既有巨檔黑名單（`WAVECAR`, `CHGCAR`, `AECCAR*`, `.git`, `node_modules` 等，完全不呼叫黑名單檔案之 `getFile()`）。
- 對非黑名單檔案記錄 `{ relativePath, name, size, lastModified }`，並僅對 `< 4 KB` 的 `KPOINTS` 讀取前 3 行判斷是否為 Line-mode（輔助 Phase 1 分類精準度）。
- 針對 Handle 掛載模式：**僅快取輕量目錄樹 `meta` 與當前必要結構檔，完全不複製 `PROCAR`/`DOSCAR`/`OUTCAR` 至 `files` store**，大幅加速匯入與節省手機儲存空間。

### 3.4 Phase 2 單元測試
- 新增 `tests/project/electronicCacheCodec.test.ts` 與擴充 `tests/project/projectStorage.test.ts`：
  - 驗證 `BandStructureData` / `ProjectedBandData` / `DosData` / 標量 $E_F$ 序列化還原精度 100% 一致（型別陣列完整保留）。
  - 驗證 LRU 淘汰、80 MB 預算上限與 `QuotaExceededError` 安全降級。
  - 以 Mock `FileSystemDirectoryHandle` 驗證 `queryPermission` / `requestPermission` 狀態轉移、`scanDirectoryHandle` 黑名單過濾、`OUTCAR` 256 KB 檔尾切片與 `KPOINTS` Line-mode 偵測。

---

## 4. Phase 3：類 VS Code 動態資料夾同步引擎與非中斷異動偵測（`src/project/liveFolderSync.ts` + Hooks）

**修改範圍**：新增 `src/project/liveFolderSync.ts`、`tests/project/liveFolderSync.test.ts`，更新 `src/hooks/useProjectWorkspace.ts`、`src/hooks/useElectronicWorkspace.ts`。

### 4.1 雙引擎目錄同步器（`src/project/liveFolderSync.ts`）
實作獨立的 `ProjectFolderWatcher` 控制器（可注入 Mock Observer 與時鐘以利單元測試）：
1. **引擎 A — `FileSystemObserver` 即時監聽（Desktop Chrome / Edge 133+）**：
   - 偵測 `'FileSystemObserver' in self` 且句柄為 `directory`、權限為 `'granted'` 時，呼叫 `observer.observe(dirHandle, { recursive: true })`。
   - 過濾回報紀錄 `relativePathComponents`：若全數落於黑名單（如 `WAVECAR`、`CHGCAR`、`.git`）則直接忽略，避免國網中心 rsync 同步大型波函數檔時反覆觸發無意義重掃。
   - 合法變動經 **`400ms` 防抖（Debounce）** 後執行輕量目錄重掃並比對差異。
   - 若收到 `errored` 或 `unknown` 事件，自動執行一次完整輕量重掃並視需要降級為引擎 B。
2. **引擎 B — 跨平台前景比對降級（Chrome Android 及其他不支援 `FileSystemObserver` 之瀏覽器）**：
   - 監聽 `window.focus` 與 `document.visibilitychange`（切回可見時觸發，節流最小間隔 `3000ms`），執行無讀檔內容之輕量目錄重掃，比對每個檔案的 `(relativePath, size, lastModified)` 指紋。
   - 同時支援「手動立即同步（`syncNow()`）」於所有平台隨點即掃（亦適用掛載之本機 `.zip` 句柄，若磁碟上 `.zip` 的 `lastModified`/`size` 改變立即重讀 Central Directory）。

### 4.2 差異比對與「非中斷異動提示」狀態管理（決策 `3.A`）
- 實作純函式 `diffProjectSnapshots(prevFiles, nextFiles)`，輸出 `{ addedPaths, removedPaths, modifiedPaths, hasTreeStructuralChange }`。
- **背景更新檔案樹**：只要偵測到新增／移除／修改，立即靜默更新 `ProjectIndex`、重算 `ElectronicGroups`，同時完整保留使用者目前展開的目錄節點、批次勾選集合、專案基準與群組手動覆寫。
- **當前作用中檔案異動偵測（不強行中斷研究操作）**：
  - 比對 `modifiedPaths` / `removedPaths` 與：
    1. 目前開啟且聚焦的 3D `WorkspaceTab` 所對應之 `projectFilePath`（例如正在檢視 `Sn/relax/CONTCAR`）；
    2. 目前繪製中的電子結構群組所使用之來源路徑集合（`EIGENVAL`、`PROCAR`、`DOSCAR`、`KPOINTS`、`OUTCAR`、`POSCAR/CONTCAR`）。
  - 若命中，設定 `staleActiveResource: { target: 'structure' | 'electronic'; label: string; paths: string[]; isRemoved: boolean }`，交由 Phase 4 顯示非中斷提示條；使用者點擊「重新載入」才重讀磁碟最新檔案並重繪，點擊「忽略」則清除當次提醒直至下次磁碟再變更。
- **電子結構載入接線（`useElectronicWorkspace.ts`）**：
  - 改採新 `ElectronicGroup` 與手動覆寫設定驅動載入。
  - 若為 Handle 掛載專案：直接從磁碟句柄串流讀取（無須寫入 `electronic_cache`）。
  - 若為非 Handle 專案（拖放 `.zip` 或傳統資料夾選取）：解析完成自動將緊湊 `Float32Array` + $E_F$ 寫入 `electronic_cache`；下次重開直接命中快取秒繪圖。

### 4.3 Phase 3 單元測試
- 新增 `tests/project/liveFolderSync.test.ts`：驗證黑名單事件過濾、400ms 防抖合併、`diffProjectSnapshots` 精準偵測 `size`/`lastModified` 變更、前景節流降級，以及命中活躍檔案時正確產出 `staleActiveResource` 而不強制清空既有狀態。

---

## 5. Phase 4：UI 整合、邊欄電子群組視圖、手動配對覆寫與基準文檔收尾

**修改範圍**：更新 `src/components/ProjectTreeSidebar.tsx`、`src/components/ImportModal.tsx`、`src/components/electronic/ElectronicPlotCanvas.tsx`、`src/components/electronic/ElectronicControlPanel.tsx`、`src/App.tsx`、`src/i18n/en.ts`、`src/i18n/zh-TW.ts`、`docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`、`PROJECT_STATE.md`。

### 5.1 左側 `ProjectTreeSidebar.tsx` 升級
嚴守 `docs/DESIGN_SYSTEM.md`（髮絲線分隔、零嵌套圓角卡片、零裝飾膠囊、所有文字 `>= 13px`、零 `transition-all`、零 em-dash、按鈕接 `Button` 與 `useTactilePress`）：
1. **連線狀態與動態同步列（掛載本機 Handle 時顯示）**：
   - 權限為 `'granted'`：於專案名稱下方以極簡純文字顯示連線狀態（例如桌面顯示「即時監聽中」，Android 顯示「已連結本機資料夾」），右側提供「同步（Sync）」圖示鈕（點擊即時刷新並回饋最後同步時間／是否有更新）。
   - 權限為 `'prompt'`（重開瀏覽器分頁等待授權）：顯示醒目但俐落的單行操作列「本機資料夾連線待恢復 — [恢復連線]」（實作時禁用 em-dash，改為純文字與右側按鈕），點擊一次即可恢復全部大檔讀取與同步能力。
2. **頂部雙視圖切換（`檔案樹` ⇄ `電子結構群組`）**：
   - 使用既有 `SegmentedControl`（或極簡雙頁籤）於側欄頂部切換：
     - **`檔案樹`**：維持 M9.7 完整遞迴目錄樹、批次勾選、同目錄結構切換與專案基準設定。
     - **`電子結構群組`**：直接列出經 Phase 1 語意分類後的全部 **Primary 材料群組**（例如 `Vanilla / CsPbBr3_222`、`K`、`Rb`、`Sn`、`Ge`、`Mn / ISPIN1`、`Mn / ISPIN2`、`Cl`、`I`），支援即時關鍵字搜尋、底部提供極簡核取開關「顯示輔助計算（SCF / Bulk）」。
     - 每列顯示完整不撞名群組名稱、極簡等寬純文字能力標記（如 `B D P` 代表 Band / DOS / PROCAR，零圓角膠囊）與單行來源摘要（如 `band/ · dos/`），點擊即切換至 `能帶與 DOS` 主畫布並載入該群組（行動端載入後自動收合抽屜）。

### 5.2 能帶與 DOS 空態畫布、頂部快速切換與手動重新配對
- **`ElectronicPlotCanvas.tsx`（空態群組捷徑重做）**：
  - 徹底移除原「僅顯示前幾個」硬截斷，改呈現與側欄完全一致之**全部 Primary 群組可捲動清單**＋頂部關鍵字搜尋框＋「顯示輔助計算（SCF / Bulk）」開關。
  - 每列清楚展示群組路徑名稱與配對細節（例如 `Band: band/ · DOS: dos/ · EF: dos/DOSCAR`），一眼核對配對是否正確。
- **`ElectronicControlPanel.tsx`（群組快切與手動配對覆寫）**：
  - 「資料來源與費米能階」區段頂部新增「切換專案群組」下拉選單，不用切回空態或開側欄即可快速比較不同摻雜樣品。
  - 新增可折疊的「調整配對目錄（Override Pairing）」精簡控制：允許使用者針對當前群組單獨將 `Band`、`DOS` 或 `$E_F$` 來源切換為專案內其他計算節點（並提供「還原自動配對」鈕）。

### 5.3 非中斷磁碟異動提示條與 `ImportModal.tsx` 升級
- **`App.tsx`（非中斷異動提示條）**：
  - 當 `staleActiveResource` 存在時，於主畫布頂部（不推移 3D / SVG 佈局流、不遮擋操作區）浮出高對比精簡提示列：「磁碟上的 `<檔案或群組>` 已更新」搭配 `[重新載入]` 與 `[忽略]` 按鈕；重載完成自動消失。
- **`ImportModal.tsx` 與 `ProjectTreeSidebar.tsx` 空態**：
  - 「開啟本機資料夾」優先呼叫 `showDirectoryPicker({ id: 'cellstudio-project', mode: 'read' })`（標註「支援動態同步與免重匯大檔」），不支援時無縫退回 `<input webkitdirectory>`。
  - 「匯入 `.zip` 專案」優先呼叫 `showOpenFilePicker({ id: 'cellstudio-project-zip', multiple: false })` 以取得持久化句柄，不支援時退回無 `accept=` 之 `<input type="file">`。
  - 維持拖放資料夾／`.zip` 支援（若瀏覽器支援 `DataTransferItem.getAsFileSystemHandle()`，亦優先取得持久化句柄！）。

### 5.4 雙語文案與基準文檔同步（AI Studio 端於 Phase 4 一併完成）
- 同步補齊 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 全部鍵值並通過 `tests/i18n/i18n.test.ts`。
- 同步更新基準文檔：
  - `docs/ARCHITECTURE.md`（補入 `electronicGrouping.ts`、`handleStorage.ts`、`electronicCacheCodec.ts`、`liveFolderSync.ts` 與 IndexedDB v2 雙軌架構）。
  - `docs/COMPONENTS.md`（補入 `ProjectTreeSidebar` 雙視圖與同步列、`ElectronicControlPanel` 手動配對覆寫與非中斷異動提示條）。
  - `docs/DECISIONS.md`（補記 M10.5 決策：階段語意由下而上群組分類排除 `conv`/`relax`/`scf`/`bulk` 雜訊、File System Access Handle 持久化＋非 Handle 解析二進位 LRU 快取、Desktop `FileSystemObserver` 與 Android 前景輕量比對降級、非中斷磁碟更新提示條）。
  - `PROJECT_STATE.md`（標記 M10.5 完成、更新版本 `v0.11.5` 與最新測試統計）。

---

## 6. 驗收標準（AI Studio 端執行）
1. **建置與測試**：`npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過，含 `tests/project/electronicGrouping.test.ts`、`tests/project/electronicCacheCodec.test.ts`、`tests/project/liveFolderSync.test.ts` 及全部既有測試。
2. **靜態紅線掃描**：`docs/DESIGN_SYSTEM.md` 全部 6 項掃描皆為 **0 筆命中**（零 `< 13px`、零 `transition-all`、零硬編碼色票、零 em-dash、零裝飾膠囊、全站 `<input>` 零 `accept=`）。
3. **隔離驗證**：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/`、`src/analysis/` 全數零異動；`package.json` 零新增依賴。
4. **端對端實機場景驗證（桌面 `1280×720` + 行動 `390×844`，Light / Dark 雙主題）**：
   - **真實目錄樹分類**：以模擬 `VASP_CsPbBr3/`（含 `Vanilla/CsPbBr3_222`、`K..I/{conv,relax,scf,band,dos}`、`Mn/ISPIN1|2`、`Mn_444_33/ISPIN1|2`、`bulk/*`）匯入後，側欄「電子結構群組」與空態畫布皆完整列出全部正確材料群組、零截斷、零出現 `conv`/`bulk` 雜訊，且開啟「顯示輔助計算」可存取 `bulk/*`。
   - **重開持久化（Handle 模式）**：使用原生資料夾掛載開啟專案並重整頁面，確認 PWA 授權下直接無縫讀取 `PROCAR`/`DOSCAR`/`OUTCAR` 繪圖；若為 `prompt` 狀態，點擊一次「恢復連線」即可立即讀檔，無須重新選擇或重新匯入。
   - **重開持久化（非 Handle 拖放 `.zip` 模式）**：匯入 `.zip` 繪製一次能帶與 DOS 後重新整理頁面，確認直接命中 IndexedDB 二進位快取秒速重繪圖表，無須重拖檔案。
   - **動態同步與非中斷提示**：掛載本機資料夾後，於外部新增一個摻雜子資料夾並修改當前開啟中的 `CONTCAR` 或 `DOSCAR`；確認側欄自動出現新資料夾，且畫布頂部出現「磁碟檔案已更新」提示條而不強行覆寫畫面，點擊「重新載入」即時更新。
   - **手動配對覆寫**：於 `ElectronicControlPanel` 調整群組之 DOS 或 $E_F$ 來源目錄並還原，確認圖表與 $E_F$ 即時同步重繪。
