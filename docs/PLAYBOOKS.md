# PLAYBOOKS.md: 標準擴充 SOP 檢查表

本文件為常見功能擴充與發版作業的標準檢核清單；執行前請先依 `AGENTS.md` 路由表讀取對應基準文檔。

## 1. 新增 3D 視覺疊加圖層（Overlay Layer）
- [ ] **無頭投影（`src/viewer/`）**：新增純 TS 資料結構與計算函式（嚴禁匯入 Three.js / React / DOM / WASM），並於 `src/viewer/types.ts` 擴充 `ViewerSettings` 與 `RenderSceneData`（或獨立投影資料型別）。
- [ ] **單元測試（`tests/viewer/`）**：補齊幾何計算、邊界條件與空輸入測試。
- [ ] **Three.js 圖層（`src/renderer/`）**：比照 `src/renderer/PolyhedraLayer.ts`、`src/renderer/LatticePlaneLayer.ts`、`src/renderer/VectorFieldLayer.ts` 新增獨立圖層模組，實作 `update()`、`setStyle()`（若有樣式分離需求）與 `dispose()` 釋放 `BufferGeometry` / `Material`，並依 `docs/ARCHITECTURE.md` 明確設定 `renderOrder`。
- [ ] **協調與出圖（`src/renderer/CrystalViewport.ts` 與 `src/renderer/Viewport*.ts`）**：於 `src/renderer/CrystalViewport.ts` 依初始化時序掛載新圖層並於 `dispose()` 清理，按需協同 `src/renderer/ViewportSceneMeshes.ts`、`src/renderer/ViewportSceneVisuals.ts` 與 `src/renderer/ViewportRenderLoop.ts`，並確認 `src/renderer/ViewportSnapshotExporter.ts` 之離屏 `captureSnapshot` 依可見狀態完整納入該圖層（透明背景須隔離霧效）。
- [ ] **效能隔離與分頁快照（`src/hooks/`）**：於 `src/hooks/viewport/viewportSettingsRules.ts`（`buildTier1SceneSettings`）將純樣式欄位自 Tier 1 `sceneSettings` 剔除，並於 `src/hooks/viewport/viewportActions.ts` 與 `src/hooks/useViewportSettings.ts` 接線；若狀態獨立於晶體結構，同步納入 `src/hooks/workspaceTabs.ts` 分頁快照。
- [ ] **專案存檔相容（`src/io/projectArchive.ts`）**：若需保存規則或資料，於 `ProjectArchiveV1` 新增**選填**欄位，確保舊版 `.cellstudio.json` 缺少該欄位時可安全降級。
- [ ] **UI 與雙語（`src/components/` + `src/i18n/`）**：依 `docs/DESIGN_SYSTEM.md` 於 `src/components/InspectorPanel.tsx` 與 `src/components/useWorkspacePanelSlices.ts` 擴充折疊區段（附等寬純文字 `summary`），同步補齊 `src/i18n/locales/en/viewer.ts` 與 `src/i18n/locales/zh-TW/viewer.ts`（由 `src/i18n/en.ts` / `src/i18n/zh-TW.ts` 門面聚合）並更新 `docs/COMPONENTS.md`。
- [ ] **總驗證**：依 `AGENTS.md` 分工，經 `/aistudio-plan-relay` 交付者由 AI Studio 端完成 `npm run check` 與 6 項靜態掃描；純本地改碼則於本機執行 `npm.cmd run check`。

## 2. 新增可 Undo 結構編輯操作
- [ ] **純函式實作**：若屬 M1 基礎核心外的新建模演算，置於 `src/editor/`（維持 `src/core/` 唯讀穩定），確保輸入 `StructureState` 不被就地突變並回傳新物件。
- [ ] **狀態機接線與雙語標籤（`src/hooks/useEditorSession.ts`）**：透過 `runEdit(t('history....'), transform)` 執行變更（全面走 `src/i18n/locales/en/runtime.ts` 與 `src/i18n/locales/zh-TW/runtime.ts` 鍵值），確保自動推進當前分頁 Undo 堆疊、更新 `editorRef.current`、計算 `isDirty`，並在結構異動時清除過期 `measurementKeys` 與 `disambiguation`。
- [ ] **大結構與向量防護**：若操作可能大量增殖原子（如擴胞／切層），檢查 `src/hooks/useEditorSession.ts` 之 `LARGE_STRUCTURE_ATOM_THRESHOLD`（`2000`）自動關閉鍵結／多面體防護；確認 `src/hooks/viewport/viewportSettingsRules.ts`（`pruneVectorFieldForStructure`）與 `src/hooks/useViewportSettings.ts` 依 `AtomSite.id` 自動修剪過期向量場。
- [ ] **觸發入口與測試**：於 `src/components/EditorToolbar.tsx`（或經 `src/components/WorkspaceModalsHost.tsx` 延遲掛載之對應 Modal）與 `src/i18n/` 接線，並於 `tests/editor/` 新增不可變性與 Undo/Redo 單元測試。
- [ ] **總驗證**：依 `AGENTS.md` 執行對應端之 `npm run check`。

## 3. 新增電子結構繪圖設定或 VASP 解析／專案配對擴充
- [ ] **無頭引擎與單一來源（`src/analysis/electronic/`）**：解析與幾何計算嚴禁 React / DOM 依賴；所有繪圖座標、能隙斷口與字級（強制 `>= 13`）一律收斂於 `src/analysis/electronic/plot/`（8 支無頭子模組：`bandGeometry.ts`、`dosGeometry.ts`、`hitTesting.ts`、`paletteAndStyle.ts`、`scalesAndTicks.ts`、`stageAndMagnifier.ts`、`svgSerializer.ts`、`types.ts`，由門面 `src/analysis/electronic/plotLayout.ts` 聚合），確保即時互動畫布（`src/components/electronic/ElectronicPlotCanvas.tsx`、`src/components/electronic/useElectronicPlotLayout.ts`、`src/components/electronic/layers/`）與離線匯出（`src/components/electronic/ElectronicExportModal.tsx` SVG / 300–600 DPI PNG）100% 同源。
- [ ] **大檔記憶體、OOM 與快取紅線（`src/analysis/electronic/` + `src/project/`）**：`src/analysis/electronic/procarParser.ts` 須維持串流壓縮為扁平 `Float32Array`（含負號黏連正規防呆與維度上限檢查），`src/analysis/electronic/eigenvalParser.ts`、`src/analysis/electronic/doscarParser.ts` 與 `src/project/zipReader.ts` 維持 OOM／截斷防護；`OUTCAR` 僅讀尾端 `256 KB`；嚴禁將原始 `PROCAR` / `OUTCAR` / `WAVECAR` / `CHGCAR` 寫入 IndexedDB；若新增解析二進位快取欄位，須同步更新 `src/project/electronicCacheCodec.ts` 與 `src/project/storage/`（`cachePolicy.ts`、`idbElectronicCache.ts`、`idbConnection.ts`、`idbProjectStore.ts`、`memoryBackend.ts`、`storageTypes.ts`，門面 `src/project/projectStorage.ts`）並遵守 30/80 MB＋25% 剩餘配額 LRU 上限。
- [ ] **繪圖偏好與零 React 控制器（`src/hooks/electronic/` + `src/platform/`）**：若屬跨會話繪圖偏好，納入 `src/hooks/electronic/electronicPlotPrefs.ts` 與 `src/hooks/electronic/electronicWorkspaceTypes.ts`（鍵名 `cellstudio-electronic-plot-prefs-v1`，一律經 `src/platform/` 之 `PLATFORM_STORAGE_ADAPTER` 讀寫，禁止直接呼叫 `localStorage`）並保留嚴格型別範圍驗證；工作流與串流載入維持於 `src/hooks/electronic/`（`electronicGroupLoader.ts`、`electronicLoadHelpers.ts`、`electronicSessionActions.ts`、`electronicStashParser.ts`）零 React 控制器並由 `src/hooks/useElectronicWorkspace.ts` 協調，切換群組時尊重 `lockEnergyWindow` 設定。
- [ ] **專案樹配對、動態同步與手機效能（`src/project/` + `src/hooks/project/`）**：若調整 `src/project/grouping/`（門面 `src/project/electronicGrouping.ts`）、`src/project/scanner/`（門面 `src/project/projectScanner.ts`）或 `src/project/sync/`（含 `activeProbe.ts`、`folderWatcher.ts`、`diffEngine.ts`，門面 `src/project/liveFolderSync.ts`），確認不破壞非對稱目錄樹黃金測試集、維持黑名單短路不呼叫 `getFile()` 與 Android 前景 `'active-only'` 輕量探測，並同步維護 `src/hooks/project/` 零 React 控制器與 `src/hooks/useProjectWorkspace.ts`；若涉及定量結構分析區段擴充，同步遵循 `src/analysis/structure/`、`src/hooks/analysis/`、`src/hooks/useStructureAnalysis.ts` 與 `src/components/analysis/` 分層。
- [ ] **單元測試與驗證**：補齊 `tests/analysis/electronic/`、`tests/project/` 或 `tests/hooks/` 測試並依 `AGENTS.md` 完成驗證。

## 4. 分支治理、提交與唯讀盤點引用驗證
- [ ] **雙遠端嚴格邊界**：主遠端 `origin`（`https://github.com/Cool-Chi/cell-studio.git`）僅常駐 `main` 與 `v*` Tags（`.agent/` 僅供本機使用且不入庫）；同步遠端 `aistudio`（`https://github.com/Cool-Chi/cell-studio-aistudio.git`）**僅作唯讀 `git fetch` 來源，嚴禁對 `aistudio` 執行任何 `git push` 或 `git merge aistudio/main`**。
- [ ] **分級分支治理預設**：
  - **Minor / Major 版本（`vX.Y.0`）**：自最新 `main` 切出 `feat/vX.Y-<topic>` 開發，驗收後一律以 `--no-ff` 顯式合併回 `main` 並打 `vX.Y.0` Tag；**封版後凍結並永久保留於本地**，嚴禁刪除或追加提交。
  - **大規模 Patch / 重構（`>= 3` 筆提交或觸及核心架構）**：自 `main` 切出 `fix/vX.Y-<topic>` 或 `refactor/vX.Y-<topic>`，驗收後以 `--no-ff` 合併回 `main` 並打 Tag；**合併確認無誤後立即刪除該本地分支**。
  - **一般小 Patch（`1-2` 筆原子提交）與文檔 / CI 更新**：直接在 `main` 線性提交，不另建分支。
  - **工具層防呆**：維持本機 `branch.main.mergeoptions = "--no-ff"` 與 `pull.ff = only`。
- [ ] **顯式路徑原子提交與敏感字掃描**：一律顯式指定路徑 `git add`（必要時以 `git commit -m ... -- <路徑>` 限定 pathspec），每次提交前呼叫專案單一權威腳本 `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File scripts/test-sensitive-words.ps1`（搭配 `scripts/sensitive-scan-whitelist.txt`），嚴禁於派工單寫死 commit 訊息。
- [ ] **發版前強制同步之版號位置**（`scripts/lib/versionRules.mjs` 為宣告檔與 `CHANGELOG.md` 標題格式之唯一規則權威，`npm run guard` 與 `scripts/release.mjs` 皆引用；版號僅存於以下位置，嚴禁於 `AGENTS.md` 或其他 `docs/*.md` 複製版本標頭）：
  1. `package.json` 頂層 `"version"`
  2. `vite.config.ts` 之 `__APP_VERSION__`
  3. `src/hooks/appVersionController.ts` 之 `FALLBACK_APP_VERSION`（並核對 `tests/hooks/appVersionController.test.ts`）
  4. `CITATION.cff`（`version` 與 `date-released`）
  5. `PROJECT_STATE.md`（頂部版本狀態與里程碑表；易變統計數字如檔案數、測試數亦僅集中於此）
  6. `CHANGELOG.md`（Minor / Major 必填 `## [vX.Y.0] - YYYY-MM-DD` 繁中發版說明）
  7. Git Annotated Tag（`git tag -a vX.Y.Z -m "..."`，Tag 訊息一律英文）
- [ ] **部署與推送紀律**：`.github/workflows/deploy.yml` 採全 Tag（`v*`）驅動部署（推 `main` 僅備份；Patch `vX.Y.Z` 部署 Pages；Minor / Major `vX.Y.0` 另依 `CHANGELOG.md` 自動建立繁體中文 GitHub Release）。開發期預設不主動推送；僅於使用者明確指示發版時，採「先推 `main`，再單獨推 Tag」兩段式推送至 `origin`。
- [ ] **唯讀盤點報告引用驗證（`scripts/check-audit-refs.mjs`）**：AI Studio 唯讀盤點報告白名單回流後，於本機執行 `node scripts/check-audit-refs.mjs <報告.md>`，機械驗證報告內 `file:line`（含 `12-30` 區間與 `12,34,50-60` 同檔多行、無目錄的唯一檔名解析與歧義偵測）、`ADR-XX`（對照 `docs/DECISIONS.md` 表格列）與 `Guard N`（對照 `docs/DESIGN_SYSTEM.md` 第 3 節編號掃描）；僅輸出失敗項與統計（總引用數、通過、失敗、歧義、無法機械驗證、不重複檔案數），失敗數須為 `0`（有失敗時以非 `0` 結束）。此腳本為獨立工具，**不**接入 `npm run guard` 或 `npm run check`。

## 5. 新增 UI Modal、側欄面板或互動控制
- [ ] **設計系統、平台邊界與原語（`src/components/ui/` + `src/platform/`）**：Modal 一律使用 `src/components/ui/ModalShell.tsx`（輸入型 Modal 標記 `isTextInput` 啟用行動端 IME 首幀定錨，數值欄位加 `inputMode="decimal"` / `"numeric"`）；表單優先採用 `src/components/ui/` 原語（`Button.tsx`、`SegmentedControl.tsx`、`Switch.tsx`、`SliderField.tsx`、`DualRangeSlider.tsx`、`SectionHeader.tsx` 含 `CollapsibleSection`）；頂部列與 Modal Footer 至多保留 1 個 `variant="primary"` 主 CTA；右側面板沿用 `src/components/RightPanelShell.tsx`（分析區段置於 `src/components/analysis/`，電子面板區段置於 `src/components/electronic/sections/`，專案樹子模組置於 `src/components/project/`）；剪貼簿、Blob 下載、檔案與目錄挑選器及鍵值儲存一律經 `src/platform/`（`src/platform/index.ts`）與 `src/hooks/useCopyFeedback.ts` 呼叫。
- [ ] **動效、手勢與容錯（`src/motion/`、`src/components/ErrorBoundary.tsx`）**：自訂互動按鈕接入 `src/motion/useTactilePress.ts`（指標捕獲共用 `src/motion/pointerCapture.ts`）；新增連續動畫或抽屜手勢一律以 DOM `ref` 操作合成屬性（零 React `setState`），並實作 `prefers-reduced-motion: reduce` 降級；新增獨立高風險視圖須納入 `src/components/ErrorBoundary.tsx` 保護。
- [ ] **紅線檢查**：確認只使用 `src/index.css` 語意 Token（零 `slate-*`/`sky-*`/`emerald-*`）、字號 `>= 13px`、零 `transition-all`、零 em-dash (`U+2014`) 與帶空白 en-dash (`U+2013`)、零巢狀卡片與裝飾膠囊；全站檔案選擇器嚴禁加 `accept=`；若新增鍵盤快捷鍵須於 `src/hooks/useKeyboardShortcuts.ts` 確保 `3D` 與 `Band & DOS` 雙視圖嚴格隔離並補入 `src/components/ShortcutsModal.tsx`。
- [ ] **雙語同步（`src/i18n/`）**：同步新增 `src/i18n/types.ts` 與 `src/i18n/locales/en/`（Sentence case）／`src/i18n/locales/zh-TW/`（台灣物理材料術語）對應領域子字典（`common.ts`、`viewer.ts`、`analysis.ts`、`electronic.ts`、`project.ts`、`modals.ts`、`runtime.ts`，由 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 門面聚合），確保 `tests/i18n/i18n.test.ts` 通過。
- [ ] **掛載、重繪隔離與文件同步**：元件依實際模組路徑直接匯入（不建立頂層元件桶檔）；新增 Modal 透過 `React.lazy` 掛載於 `src/components/WorkspaceModalsHost.tsx` 並於 `src/hooks/useWorkspaceModalControls.ts` 管理開關狀態；大型面板新增屬性納入 `src/components/useWorkspacePanelSlices.ts` 維持 `React.memo` 切片隔離；補齊 `tests/components/` 必要測試並於 `docs/COMPONENTS.md` 補上正式中英文名稱、檔案路徑、入口觸發點與一句話職責。
- [ ] **靜態掃描與驗證**：確認 `docs/DESIGN_SYSTEM.md` 第 3 節之 6 項靜態掃描全數 0 命中且 `npm run check` 通過。

## 6. 白名單回流、規格歸檔與 GitHub Pages PWA 發版流程
- [ ] **優先呼叫發版腳本（`scripts/release.mjs`）**：版號宣告檔、`PROJECT_STATE.md` 與 `CHANGELOG.md` 手動更新後，先執行 `node scripts/release.mjs`（預設 `--dry-run`，僅唯讀前置檢查與計畫預覽，版號與 `CHANGELOG.md` 標題規則統一取自 `scripts/lib/versionRules.mjs`，同一模組亦由 `npm run guard` 引用）；確認後加 `--execute` 才依序執行：前置檢查（工作區僅含發版檔、分支合規、版號一致、Tag 未存在）、呼叫 `scripts/test-sensitive-words.ps1` 執行敏感字掃描（未白名單命中即阻斷）、子路徑與預設 `/` 雙重 `npm run check`（內建 300 秒逾時保護）、顯式路徑原子提交、分級分支 `--no-ff` 合併、附註 Tag，並於 `git push origin main` 與 `git push origin vX.Y.Z` 前強制停下，需輸入 Tag 名稱確認（`--no-push` 可於推送前停止）；腳本不處理規格歸檔、Pages 部署監看與線上驗收，亦永不推送 `aistudio`。以下條目為腳本不涵蓋或手動備援之步驟。
- [ ] **發版前本機最終驗證矩陣（升版 `vX.Y.Z` 必跑；`scripts/release.mjs --execute` 已內建）**：依序執行子路徑與預設 `/` 雙重 `npm.cmd run check`（最後以預設 `/` 收尾恢復工作區建置狀態）：
  ```powershell
  $env:VITE_BASE_PATH = '/cell-studio/'; npm.cmd run check
  Remove-Item Env:VITE_BASE_PATH -ErrorAction SilentlyContinue; npm.cmd run check
  ```
- [ ] **白名單回流與 AI Studio 驗證**：確認 AI Studio 端已完成 `npm run check` 與 6 項靜態掃描（收尾 Phase 須確認 4 份基準文檔 `docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`、`PROJECT_STATE.md` 已同步）；先審核 `aistudio` Diff，僅提取白名單路徑至本地倉庫並核對本機修正未被覆寫（**嚴禁 `git merge aistudio/main` 或推送 `aistudio`**；不重複於本機跑測試建置）。
- [ ] **規格書歸檔與文檔檢查**：里程碑結案後，將已完成的規格書 `docs/*_SPEC.md`（含 `V*_SPEC.md` 與 `M*_SPEC.md`）以 `git mv` 移入 `docs/archive/`，必要時同步 `README.md` 與 `PROJECT_STATE.md` 檔案樹。
- [ ] **提交、合併與保留分支**：依 `git-workflow-and-versioning` 執行原子提交，合併功能／修復分支至 `main`（**合併後一律保留原分支不刪除**）。若需本機模擬子路徑建置（僅純本地改碼或明確要求時）：
  ```powershell
  $env:VITE_BASE_PATH='/cell-studio/'; npm.cmd run build; Remove-Item Env:VITE_BASE_PATH
  ```
- [ ] **打標與推送 `origin`**：於 `main` 建立附註標籤 `git tag -a vX.Y.Z -m "..."` 並僅推送至 `origin`（含標籤），觸發 `.github/workflows/deploy.yml`。
- [ ] **線上實機 PWA 驗收**：部署完成後於 `https://cool-chi.github.io/cell-studio/` 實測桌面與行動端載入、離線快取、無副檔名 `POSCAR` 選檔、專案句柄／動態同步、3D ⇄ 能帶與 DOS 雙視圖切換、純淨展示模式與行動手勢。

## 7. `/goal` 連續執行、手動推進與雙軌熔斷規範

> 本 SOP 適用於所有透過 `.local-plans/` 進度檔推進之多 Phase 任務；單次 `/goal` 連續執行與分次手動推進共用同一份進度檔與同一組本機腳本（`goal-snapshot`、`phase-closeout`、`goal-assert`）。

### 7.1 工具與腳本邊界（嚴禁臨時自動化腳本）
- **嚴禁臨時自動化腳本**：執行 AI Studio 派工、橋接重試、回流或驗證時，**只能使用 `aistudio_bridge.py` 既有旗標**（含 `--clear-overlay`、`--new-chat`、`--health-check`、`--sync-only`）與本機既有腳本（`scripts/*`）；嚴禁臨時撰寫一次性的 Playwright / CDP / Selenium / PowerShell / Python 自動化點擊或繞過腳本。
- **Agent PowerShell 呼叫慣例**：一律以 `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ...` 執行；所有可能超過 60 秒之腳本須內建逾時保護。
- **`aistudio_bridge.py` 結束碼判讀**：`0` 成功、`6` `--new-chat` 失敗、`10` 需補 `--sync-only` 或手動推送、`11` 空回、`12` 模型中止（`Canceled` / `Precondition check failed`）、`13` 等待逾時。

### 7.2 雙軌失敗熔斷與卡住偵測
- **基礎設施失敗（橋接異常、UI 遮擋、`Canceled`、空回、`Precondition check failed`、雲端限流）**：
  - 每個派工步驟最多重試 **3 次**，單次 `/goal` 累計最多重試 **6 次**，且重試只能使用 `aistudio_bridge.py` 既有旗標（含 `--clear-overlay` 與依結束碼 `11`/`12`/`13` 分類）。
  - 每次重試前，必須先執行 `git fetch aistudio` 並比對派工前記錄的 `aistudio/main` 雜湊；**若雜湊已變動，立即停止並回報**（不可盲目重送）。
- **內容失敗（實作不符規格、守門失敗或單元測試失敗）**：同一 Phase 連續失敗達 **2 次**即停止回報。
- **卡住偵測**：背景命令超過預期 **2 倍時間**（Plan 約 **7 分鐘**、Max 約 **20 分鐘**、本機驗證約 **5 分鐘**）時，必須先檢查狀態／日誌，確認沒有進展才終止該任務；因卡住而終止計為 **1 次基礎設施失敗**。
- **停止時必備回報**：觸發任一熔斷停止時，輸出須包含：(1) 當前 Phase、(2) 已完成提交（雜湊與摘要）、(3) 目前工作區狀態（`git status --short`）、(4) 失敗類別（基礎設施或內容失敗）、(5) 關鍵證據。

### 7.3 分段上限與標準啟動模板
- **分段執行上限**：單次 `/goal` 最多連續推進 **3 個 Phase**；超過 3 個 Phase 須拆批執行，降低上下文膨脹與中途狀態漂移風險。
- **模板一（單次連續）**：
  ```text
  /goal 依 SOP「/goal 連續執行」與進度檔 <路徑> 自主推進 <Phase 範圍>。開工先執行 goal-snapshot，每 Phase 以 phase-closeout 收尾，結束前以 goal-assert 全過才宣告完成。<本次特別禁令>
  ```
- **模板二（手動單 Phase）**：
  ```text
  依進度檔推進 <Phase X>：只讀該 Phase 錨點，派工、審核、回流，以 phase-closeout 收尾，回報精簡格式後停止。
  ```

### 7.4 本機配套腳本規格清單（`scripts/` 與 `.local-plans/`）
1. **`.local-plans/`（已納入 `.gitignore` 與 `.aistudio-relay.json` `excludePaths`）**：存放本地多 Phase 編排進度檔、本機臨時草稿與 `.local-plans/tools/goal_transcript_audit.py` 稽核工具；正式版本更新大綱仍置於 `docs/*_SPEC.md`，結案後移入 `docs/archive/`。
2. **`scripts/goal-snapshot.ps1` 與 `scripts/goal-assert.ps1`**：開工快照目前分支、所有 `refs/remotes/origin`、Tag 清單與 6 處版號宣告檔（`package.json`、`vite.config.ts`、`src/hooks/appVersionController.ts`、`tests/hooks/appVersionController.test.ts`、`PROJECT_STATE.md`、`CHANGELOG.md`）SHA-256 雜湊至 `.local-plans/goal-snapshot.json`；`/goal` 結束前與每次 `phase-closeout` 必須執行 `goal-assert.ps1`，不符即非 `0` 結束。
3. **`scripts/phase-closeout.ps1`（參數：`-Phase`、`-CommitMessage`、可選 `-StagePaths` / `-PlanPath` / `-SkipSync` / `-DryRun`）**：依序執行 `goal-assert` -> 無 `-Force` 白名單回流並列示遠端 `D` 檔案 -> 靜態守門與單元測試（依「自上次綠燈提交後 `src/` 無差異」機械判定「沿用快取」或「實跑」，彙總測試數與失敗數）-> `scripts/test-sensitive-words.ps1` -> 顯式路徑 `git add` 與 pathspec `git commit` -> 全數通過才回寫進度檔 `[x]` -> 輸出 `<= 10` 行。
4. **`scripts/test-sensitive-words.ps1`（搭配 `scripts/sensitive-scan-whitelist.txt`）**：專案唯一敏感字正則定義處，最多印出 20 行未白名單命中並以非 `0` 結束。
5. **`scripts/check-audit-refs.mjs`**：唯讀盤點報告引用驗證，缺少報告路徑直接 `exit 2`，內建 60 秒逾時保護。
6. **`scripts/release.mjs`**：預設 `--dry-run` 絕不自動 `git push`；整合 `scripts/lib/versionRules.mjs` 版號同步檢查、`scripts/test-sensitive-words.ps1` 敏感字掃描與子路徑 `VITE_BASE_PATH='/cell-studio/'` ＋ 預設 `/` 雙重 `npm run check`（內建 300 秒逾時保護）。
