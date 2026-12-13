# 更新日誌（CHANGELOG）

本文件記錄 CellStudio 自 `v1.1.0` 起的重大功能與架構里程碑變更。每次 `vX.Y.0` 發布時，GitHub Actions 會自動擷取對應版本區段建立繁體中文 GitHub Release。

## [v1.2.0] - 2026-12-14

本版本全面重構專案樹工作區與電子結構多分頁體驗，導入多專案即時切換、雙軌側欄、零依賴唯讀檔案檢視器與每專案獨立工作區快照，大幅降低大型多材料 VASP 專案的瀏覽與比對摩擦。

### 新功能
- **多專案工作區快速切換與 IndexedDB v3 動態快取**：升級本地快取至 IndexedDB v3（支援 v2 無縫自動遷移），頂部專案切換器支援多專案清單、即時連線狀態點、等寬快取用量顯示、單專案清除快取與內聯二次確認移除；快取配額隨專案數動態伸縮（受全域 `250 MB / 320 MB` 硬上限與 `25%` 剩餘空間鉗制），超額時透過三階段跨專案 LRU 優先淘汰非活躍專案快取且永不刪除目錄索引與持久化句柄。
- **側欄「總覽（Overview）＋檔案（Files）」雙軌視圖**：總覽視圖融合電子結構群組與純 3D 結構容器，實作 Compact Folders 單鏈目錄壓縮、`conv`/`test` 輔助計算折疊、常駐批次分析核取與 3D／能帶 DOS 雙直達入口；檔案視圖專注原始目錄瀏覽，擴充收錄 `INCAR`、`KPOINTS`、`OSZICAR`、`OUTCAR`、`*.slurm`、`*.py` 等常見設定與腳本檔，並嚴守巨型二進位檔零 `getFile()` 黑名單保護。
- **零依賴唯讀文字檔檢視器**：採三層解耦架構（無頭分級讀取器、`React.lazy` 延遲載入對話框與獨立虛擬捲動檢視核心），支援 `<= 2 MB` 完整讀取與 `> 2 MB` 頭尾切片（`128 KB` Head / `256 KB` Tail，對 `OUTCAR`/`OSZICAR` 預設讀取檔尾）、`Ctrl/Cmd+F` 即時搜尋高亮跳轉、複製全文與「在 3D 開啟」捷徑，且嚴格零寫入 IndexedDB。
- **電子結構 12 分頁與每專案獨立工作區**：`WorkspaceTabBar` 升級為 `3D` 與 `Band & DOS` 雙視圖常駐統一分頁列，支援最多 12 張電子分頁、4 組記憶體 LRU 熱快取池（防行動端 OOM 並與即時同步連動失效）及雙向智慧視圖切換；每個專案各自保留獨立的 3D 分頁、相機視角與電子分頁快照，並透過跨專案全域 `anyTabDirty` 攔截保護未存檔變更。

### 架構與效能優化
- **懶載分包與跨裝置邊界加固**：將 `ProjectFileViewerContent` 拆離首屏 `project-workspace` 分包以達成點擊檢視時才按需下載；補齊行動端檢視器 `ModalShell` IME 鍵盤定錨、下拉選單與側欄抽屜手勢隔離及全站 `>= 36px` 觸控熱區一致性；清理 16 組零引用孤兒語系鍵並同步更新四大基準文檔（新增 `ADR-70`–`ADR-73`）。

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
- **基準文檔與門面翻新**：同步更新 `ARCHITECTURE.md`、`COMPONENTS.md`、`DECISIONS.md`（增補 `ADR-67`–`ADR-69`）、`PROJECT_STATE.md` 與歷史審計歸檔；全面更換 PWA 應用程式圖標（`#0B0D10` 實底與 maskable 安全圈校準）並翻新雙語 `README.md`。
