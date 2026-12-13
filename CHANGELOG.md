# 更新日誌（CHANGELOG）

本文件記錄 CellStudio 自 `v1.1.0` 起的重大功能與架構里程碑變更。每次 `vX.Y.0` 發布時，GitHub Actions 會自動擷取對應版本區段建立繁體中文 GitHub Release。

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
