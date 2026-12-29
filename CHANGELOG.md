<!-- tpl: CHANGELOG v1.0 | snapshot: tpl-2026.12.5 -->
# 更新日誌（CHANGELOG）

本文件記錄 CellStudio 自 `v1.1.0` 起的重大功能與架構里程碑變更 (版號與更新同步規則見 `AGENTS.md` §6.2). 每次 `vX.Y.Z` 發布時, GitHub Actions 會自動擷取對應版本區段建立繁體中文 GitHub Draft Release (經人工核對後發布).

## [Unreleased]

## [v1.3.2] - 2026-12-29

本版本聚焦於跨視窗尺寸之介面防裁切優化與全站高頻操作圖示化，根治桌面視窗化、平板與手機窄螢幕下的按鈕溢出與截斷問題，並全面提升各控制面板的操作辨識度。

### 新功能與體驗優化
- **`SegmentedControl` 原生圖示與 `iconOnly` 模式**: 擴充共用分段控制原語原生支援 `icon` 與 `iconOnly` 屬性, 純圖示模式下自動補齊 `title` / `aria-label` 並同步液態指示器反白層, 100% 向後相容既有純文字與 `role="radio"` 結構.
- **電子結構畫布頂部列容器寬度自適應與橫捲防護**: `ElectronicCanvasTopBar` 改以 `ResizeObserver` 偵測實際容器寬度, 於非全螢幕 (`< 920px`) 自動將版面、投影、取消解析與補檔切換為純圖示加 tooltip, 能隙標註鈕精簡為 `Crosshair + 1/N` (或 `Off`), 並補齊滾輪橫捲與左右邊緣漸層遮罩, 根治視窗化下能隙標註按鈕被裁切的問題.
- **頂部列主視圖切換器小視窗純圖示化**: `AppHeader` 主視圖切換器 (`3D` / `Band & DOS`) 於 `wide` 以下斷點統一收合為 `Box` / `Activity` 純圖示並補齊雙語無障礙標籤, 維持雙視圖右側工具列 0px 水平位移與 `>= 36px` 觸控熱區契約.
- **全站窄窗溢出與截斷修復**: 修復 `InspectorPanel` 4 分頁列 (`compact-landscape` 或 `< 300px` 自動純圖示化)、`CameraControlBar` (晶軸鈕補 `Axis3d`、橫列滾輪橫捲與 `Reset` 收斂至 `xl`)、`RightPanelShell` 行動底欄、`ElectronicExportModal` (`md:grid-cols-2` 並排與窄窗比例列內距) 以及 5 個控制面板操作列的窄欄溢格問題 (`flex-wrap` / `@container` / `truncate`).
- **全站高頻按鈕與開關補齊 `lucide-react` 圖示**: 為電子結構 4 大控制區、電子匯出格式選項、3D 材質/顯示/編輯/對稱性/向量場與工具列、定量分析面板及專案側欄與檢視器全面補齊一致之 14px 輔助圖示, 同時保留所有領域物理符號與數值控制項辨識度.

## [v1.3.1] - 2026-12-29

本版本聚焦於電子結構繪圖排版精準度、圖例互動、3D 與電子出圖流程解耦及介面術語一致性，全面消除大字級刻度碰撞並簡化頂部列匯出操作。

### 新功能與體驗優化
- **能量軸零點自動連動、自訂覆寫與動態邊距排版**: VBM 零點模式下能量軸標題與摘要/複製前綴自動切換為 `E - E_VBM (eV)`, 並提供快捷預設與自由文字覆寫; 畫布與匯出 SVG 共用 `<tspan>` 下標渲染 (字級 `>= 13px`) 與刻度寬度估算, 動態計算左/下/右邊距以消除大字級與長刻度碰撞貼邊.
- **純能帶多系列圖例修正與零重渲染拖曳**: 修正含 DOS 專案切換至純能帶佈局時遺失投影、自旋與反折疊圖例的問題; 主舞台圖例支援於 Plot Area 邊界內零重渲染即時拖曳 (不誤觸準星與長按放大鏡), 並於控制面板提供 4 角快捷定位與重置按鈕.
- **3D 與電子出圖比例/解析度解耦與頂部列下載整合**: 新增共用比例與解析度級距矩陣 (`1:1` / `4:3` / `16:9` / `3:2` / 自訂與低/中/高/自訂像素), 預設輸出低解析度 PNG (3D 預設 `1:1` `800x800`, 電子結構預設 `16:9` `960x540`) 且不回寫污染主畫布設定; 徹底移除頂部列獨立相機按鈕, 於 3D 視圖整合為右側下載下拉選單 (雙視圖維持 0px 水平位移), 並新增 3D 專屬 `Shift+S` 截圖快捷鍵.
- **全站「能隙」術語統一與每張電子圖能隙索引記憶**: 將全站介面與基準文件中的「帶隙」統一為台灣慣用語「能隙」; 新增每張電子圖 64 筆 LRU 持久化記憶表, 切換分頁或重新載入時自動還原該圖選用之直接能隙候選索引並提供越界歸零保護.

## [v1.3.0] - 2026-12-23

本版本新增 VASP 超胞能帶反折疊（Band Unfolding）工作流，涵蓋原胞路徑 `KPOINTS` 前處理、`WAVECAR` 本機 O(1) 隨機切片與 Web Worker 反折疊計算，以及 100% 向量權重散點繪圖與出版匯出，讓使用者在瀏覽器內即可分析超胞有效能帶結構。

### 新增
- **反折疊 `KPOINTS` 前處理彈窗（`UnfoldingKpointsModal`）**：可從 `SupercellModal`（自動預帶 $3\times 3$ 轉換矩陣）、3D 編輯工具列或電子結構控制面板開啟。支援從目前 3D 分頁或專案 `POSCAR` 選取原胞、手動輸入或自動反推 $3\times 3$ 整數轉換矩陣 $M$（非整數殘差 `> 0.05` 時提示警示）、套用 Bravais 高對稱路徑預設並調整頂點與段點數，同時支援 PBE `Reciprocal`（自動去重）與 Hybrid HSE06（貼上或匯入 `IBZKPT` SCF 網格）。輸出的 `KPOINTS` 內嵌 `# CellStudio-Unfold v1` 中繼註解，固定採 Unix `LF`、無 BOM 格式下載並提供一鍵複製。
- **無頭反折疊核心與 ES Module Web Worker**：新增獨立無頭演算模組與背景執行緒 `bandUnfolding.worker.ts`（無 Worker 環境自動降級至主執行緒），支援 VASP `WAVECAR`（`45200`／`45210`、`ISPIN=1/2`、非共線 `SOC` 旋量與 `Gamma-only` 半網格）。演算法採零 3D 網格反轉迴圈以 $O(N_{\text{pw}})$ 計算光譜權重 $P_{\mathbf{K}m}(\mathbf{k})$，並透過 `primToSuperKIndex` 對齊 `PROCAR` 軌域投影。
- **三源 O(1) `WAVECAR` 讀取與壓縮快取**：支援原生資料夾句柄、獨立 `WAVECAR` 拖放或補掛，以及無壓縮（Store）`.zip` 三種隨機切片來源（遇 Deflate 或 ZIP64 壓縮檔時顯示明確引導訊息）。專案掃描期間對 `WAVECAR` 零次 `getFile()`，也不將原始檔寫入 IndexedDB；計算完成後僅將壓縮後的 `UnfoldedBandData` 寫穿 `electronic_cache`，支援 Cache-First 查詢、4 槽位 RAM 熱快取，以及磁碟覆寫自動失效。
- **向量權重散點繪圖、幽靈能帶過濾與出版匯出**：在電子結構控制面板新增 `ElectronicUnfoldingSection`（無 `WAVECAR` 時預設收合），支援折疊原圖／反折疊切換、最小權重門檻、點大小倍率與 `monochrome` / `weight-colormap` / `projected` 三種著色模式。畫布以量化雙弧複合 `<path>` 繪製（`< 60` 個 DOM 節點），與 `2.5×` 放大鏡、Crosshair 權重讀數（`P 0.xx`）及 `.svg`／300、600 DPI `.png` 匯出共用同一份幾何資料；帶隙計算會依 `unfoldMinWeight` 自動排除幽靈能帶，相關介面文案也同步補齊 `en` / `zh-TW` 雙語。

### 架構與效能優化
- **工作區競態防護與執行緒生命週期**：於反折疊運算、切換分頁、切換專案與重載過期資源時接入 `AbortController` 中止與狀態回滾機制，避免過期結果寫回目前分頁；維持 `WorkspaceModalsHost` 等主面板 `React.memo` 與工作區 Hooks `useMemo` 參照穩定，`UnfoldingKpointsModal` 採 `React.lazy` 獨立分包。
- **靜態守門與基準文件同步**:於 `scripts/verify-guards.mjs` 新增 `src/workers/` 分層隔離規則,維持全站 0 循環依賴與 0 分層違規;同步更新 `docs/ARCHITECTURE.md`,`docs/COMPONENTS.md`,`docs/DECISIONS.md`(增補 `ADR-075` 至 `ADR-077`)並歸檔 `docs/archive/V1_3_SPEC.md`,自動化回歸測試擴充至 87 個測試檔 / 763 項測試.

### 測試與工程品質
- **基準文件重構**: 基準文件依跨專案模板重構: DECISIONS 轉為核心約束加索引加逐筆 ADR 葉節點 (ADR-001 至 ADR-080), ARCHITECTURE, COMPONENTS, DESIGN_SYSTEM, PLAYBOOKS, PROJECT_STATE 精簡至預算內, AGENTS 補專案設定表, 文件與程式碼註解之 ADR 引用統一為三位補零; 版本守門腳本支援新版標頭格式與底部連結擷取.

## [v1.2.0] - 2026-12-14

本版本全面重構專案樹工作區與電子結構多分頁體驗，導入多專案即時切換、雙軌側欄、零依賴唯讀檔案檢視器與每專案獨立工作區快照，大幅降低大型多材料 VASP 專案的瀏覽與比對摩擦。

### 新功能
- **多專案工作區快速切換與 IndexedDB v3 動態快取**：升級本地快取至 IndexedDB v3（支援 v2 無縫自動遷移），頂部專案切換器支援多專案清單、即時連線狀態點、等寬快取用量顯示、單專案清除快取與內聯二次確認移除；快取配額隨專案數動態伸縮（受全域 `250 MB / 320 MB` 硬上限與 `25%` 剩餘空間鉗制），超額時透過三階段跨專案 LRU 優先淘汰非活躍專案快取且永不刪除目錄索引與持久化句柄。
- **側欄「總覽（Overview）＋檔案（Files）」雙軌視圖**：總覽視圖融合電子結構群組與純 3D 結構容器，實作 Compact Folders 單鏈目錄壓縮、`conv`/`test` 輔助計算折疊、常駐批次分析核取與 3D／能帶 DOS 雙直達入口；檔案視圖專注原始目錄瀏覽，擴充收錄 `INCAR`、`KPOINTS`、`OSZICAR`、`OUTCAR`、`*.slurm`、`*.py` 等常見設定與腳本檔，並嚴守巨型二進位檔零 `getFile()` 黑名單保護。
- **零依賴唯讀文字檔檢視器**：採三層解耦架構（無頭分級讀取器、`React.lazy` 延遲載入對話框與獨立虛擬捲動檢視核心），支援 `<= 2 MB` 完整讀取與 `> 2 MB` 頭尾切片（`128 KB` Head / `256 KB` Tail，對 `OUTCAR`/`OSZICAR` 預設讀取檔尾）、`Ctrl/Cmd+F` 即時搜尋高亮跳轉、複製全文與「在 3D 開啟」捷徑，且嚴格零寫入 IndexedDB。
- **電子結構 12 分頁與每專案獨立工作區**：`WorkspaceTabBar` 升級為 `3D` 與 `Band & DOS` 雙視圖常駐統一分頁列，支援最多 12 張電子分頁、4 組記憶體 LRU 熱快取池（防行動端 OOM 並與即時同步連動失效）及雙向智慧視圖切換；每個專案各自保留獨立的 3D 分頁、相機視角與電子分頁快照，並透過跨專案全域 `anyTabDirty` 攔截保護未存檔變更。

### 架構與效能優化
- **懶載分包與跨裝置邊界加固**:將 `ProjectFileViewerContent` 拆離首屏 `project-workspace` 分包以達成點擊檢視時才按需下載;補齊行動端檢視器 `ModalShell` IME 鍵盤定錨,下拉選單與側欄抽屜手勢隔離及全站 `>= 36px` 觸控熱區一致性;清理 16 組零引用孤兒語系鍵並同步更新四大基準文件(新增 `ADR-070`–`ADR-073`).

## [v1.1.0] - 2026-12-13

本版本為承接 `v1.0.1`–`v1.0.9` 持續演進的**全面架構健檢、除錯收斂與模組化重構**正式封版，在不改動物理演算契約與零新增第三方執行期依賴的前提下，全面提升大型計算專案操作穩定度與可維護性。

### 架構模組化與效能優化
- **全核心層無頭拆解**：完成 `plotLayout.ts`（`src/analysis/electronic/plot/` 8 子模組）、`ElectronicPlotCanvas.tsx`（`layers/`＋`useElectronicPlotLayout.ts`）、`AnalysisPanel.tsx`（`analysis/` 切片子元件）、`src/project/` 四大子系統（`storage/`、`sync/`、`grouping/`、`scanner/`）、四大核心工作區 Hooks（`src/hooks/{project,electronic,viewport,analysis}/` 20 支零 React 控制器）、`CrystalViewport.ts`（8 支無環 `Viewport*.ts` 子模組）與 7 領域 i18n 字典拆解，並確立 `src/platform/` 單向平台抽象與 `PlatformStorage`。
- **首屏分包與匯出效能**：補齊 `vite.config.ts` 之 `manualChunks` 領域分包規則（納入 `electronic-engine` 與 `project-workspace`），將主入口體積穩定控制在 `< 500 kB`（零 chunk 警告）；`ExportModal` 改為按需惰性序列化格式內容，減少開啟與切換開銷。

### 穩定度與防回歸加固
- **React 19 生命週期與非同步防線**：修復 24+ 項深水區缺陷，涵蓋 StrictMode 相機快照還原、`setState` 純更新器清理（移除內嵌 I/O 與通知副作用）、切分頁／重載／授權重連（DW-04）與群組覆寫（DW-06）非同步競態守衛、PWA 更新器去重與卸載保護。
- **底層解析器與資源防護**：強化 IndexedDB `onversionchange`／`onclose` 斷線自癒與句柄 `PERMISSION_DENIED` 精細分類；新增 `zipReader`（256 MB 解壓上限）、`eigenvalParser`／`procarParser` 維度上限與 `doscarParser` 截斷檢核；補齊軟體 WebGL `fenceSync` 釋放與 `webglcontextlost` 恢復流程，達成全站 0 循環依賴與 0 分層違規。

### 工程品質守門與外觀更新
- **零依賴自動化守門與測試擴充**：新增純 Node + TypeScript Compiler API 靜態守門腳本 `scripts/verify-guards.mjs` 並接入 `npm run check`（自動查核設計系統 6 項紅線、分層隔離邊界、宿主旁路與 Tarjan 循環依賴）；補齊 `ExportModal` 與 `src/renderer/` 單元測試，全量測試達 72 個測試檔 / 617 項測試。
- **基準文件與門面翻新**:同步更新 `ARCHITECTURE.md`,`COMPONENTS.md`,`DECISIONS.md`(增補 `ADR-067`–`ADR-069`),`PROJECT_STATE.md` 與歷史審計歸檔;全面更換 PWA 應用程式圖標(`#0B0D10` 實底與 maskable 安全圈校準)並翻新雙語 `README.md`.
