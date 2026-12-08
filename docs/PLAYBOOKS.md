# PLAYBOOKS.md — 標準擴充 SOP 檢查表

本文件為常見功能擴充與發版作業的標準檢核清單；執行前請先依 `AGENTS.md` 路由表讀取對應基準文檔。

## 1. 新增 3D 視覺疊加圖層（Overlay Layer）
- [ ] **無頭投影（`src/viewer/`）**：新增純 TS 資料結構與計算函式（嚴禁匯入 Three.js / React / DOM / WASM），並於 `src/viewer/types.ts` 擴充 `ViewerSettings` 與 `RenderSceneData`（或獨立投影資料型別）。
- [ ] **單元測試（`tests/viewer/`）**：補齊幾何計算、邊界條件與空輸入測試。
- [ ] **Three.js 圖層（`src/renderer/`）**：新增 `XxxLayer.ts`，實作 `update()`、`setStyle()`（若有樣式分離需求）與 `dispose()` 釋放 `BufferGeometry` / `Material`，並依 `docs/ARCHITECTURE.md` 明確設定 `renderOrder`。
- [ ] **協調與出圖（`src/renderer/CrystalViewport.ts`）**：掛載新圖層至場景並於 `dispose()` 清理，同時確認 `captureSnapshot` 離屏合成時依可見狀態完整納入該圖層（透明背景須隔離霧效）。
- [ ] **效能隔離與分頁快照（`src/hooks/`）**：於 `useViewportSettings.ts` 將純樣式欄位自 Tier 1 `sceneSettings` 剔除；若狀態獨立於晶體結構，同步納入 `workspaceTabs.ts` 分頁快照。
- [ ] **專案存檔相容（`src/io/projectArchive.ts`）**：若需保存規則或資料，於 `ProjectArchiveV1` 新增**選填**欄位，確保舊版 `.cellstudio.json` 缺少該欄位時可安全降級。
- [ ] **UI 與雙語（`src/components/` + `src/i18n/`）**：依 `docs/DESIGN_SYSTEM.md` 新增或擴充折疊區段（附等寬純文字 `summary`），補齊 `en.ts` / `zh-TW.ts` 詞條並更新 `docs/COMPONENTS.md`。
- [ ] **總驗證**：依 `AGENTS.md` 分工，經 `/aistudio-plan-relay` 交付者由 AI Studio 端完成 `npm run check` 與 6 項靜態掃描；純本地改碼則於本機執行 `npm.cmd run check`。

## 2. 新增可 Undo 結構編輯操作
- [ ] **純函式實作**：若屬 M1 基礎核心外的新建模演算，置於 `src/editor/`（維持 `src/core/` 唯讀穩定），確保輸入 `StructureState` 不被就地突變並回傳新物件。
- [ ] **狀態機接線與雙語標籤（`src/hooks/useEditorSession.ts`）**：透過 `runEdit(t('history....'), transform)` 執行變更（全面走 `src/i18n/` 鍵值），確保自動推進當前分頁 Undo 堆疊、更新 `editorRef.current`、計算 `isDirty`，並在結構異動時清除過期 `measurementKeys` 與 `disambiguation`。
- [ ] **大結構與向量防護**：若操作可能大量增殖原子（如擴胞／切層），檢查 `LARGE_STRUCTURE_ATOM_THRESHOLD`（`2000`）自動關閉鍵結／多面體防護；確認 `useViewportSettings` 依 `AtomSite.id` 自動修剪過期向量場。
- [ ] **觸發入口與測試**：於 `EditorToolbar`（或對應 Modal）與 `src/i18n/` 接線，並於 `tests/editor/` 新增不可變性與 Undo/Redo 單元測試。
- [ ] **總驗證**：依 `AGENTS.md` 執行對應端之 `npm run check`。

## 3. 新增電子結構繪圖設定或 VASP 解析／專案配對擴充
- [ ] **無頭引擎與單一來源（`src/analysis/electronic/`）**：解析與幾何計算嚴禁 React / DOM 依賴；所有繪圖座標、能隙斷口與字級（強制 `>= 13`）一律收斂於 `plotLayout.ts`，確保即時互動畫布（`ElectronicPlotCanvas`）與離線匯出（`ElectronicExportModal` SVG / 300–600 DPI PNG）100% 同源。
- [ ] **大檔記憶體與快取紅線（`src/project/`）**：`PROCAR` 須維持串流壓縮為扁平 `Float32Array`（含負號黏連正規防呆）；`OUTCAR` 僅讀尾端 `256 KB`；嚴禁將原始 `PROCAR` / `OUTCAR` / `WAVECAR` / `CHGCAR` 寫入 IndexedDB；若新增解析二進位快取欄位，須同步更新 `electronicCacheCodec.ts` 並遵守 30/80 MB＋25% 剩餘配額 LRU 上限。
- [ ] **繪圖偏好持久化（`src/hooks/useElectronicWorkspace.ts`）**：若屬跨會話繪圖偏好，納入 `cellstudio-electronic-plot-prefs-v1` `localStorage` 讀取與嚴格型別範圍驗證；切換專案群組時尊重 `lockEnergyWindow` 設定。
- [ ] **專案樹配對與手機效能（`src/project/`）**：若調整 `electronicGrouping.ts` 或 `projectScanner.ts`，確認不破壞非對稱目錄樹（如 `VASP_CsPbBr3/`）黃金測試集、維持黑名單短路不呼叫 `getFile()` 與 Android 前景 `'active-only'` 輕量探測。
- [ ] **單元測試與驗證**：補齊 `tests/analysis/electronic/` 或 `tests/project/` 測試並依 `AGENTS.md` 完成驗證。

## 4. 新增 UI Modal、側欄面板或互動控制
- [ ] **設計系統與原語（`src/components/ui/`）**：Modal 一律使用 `ModalShell`（輸入型 Modal 標記 `isTextInput` 啟用行動端 IME 首幀定錨，數值欄位加 `inputMode="decimal"` / `"numeric"`）；表單優先採用 `Button`、`SegmentedControl`、`Switch`、`SliderField`、`DualRangeSlider`、`SectionHeader` 與 `CollapsibleSection`；頂部列與 Modal Footer 至多保留 1 個 `variant="primary"` 主 CTA。
- [ ] **動效、手勢與容錯（`src/motion/`、`ErrorBoundary`）**：自訂互動按鈕接入 `useTactilePress`；新增連續動畫或抽屜手勢一律以 DOM `ref` 操作合成屬性（零 React `setState`），並實作 `prefers-reduced-motion: reduce` 降級；新增獨立高風險視圖須納入 `ErrorBoundary` 保護。
- [ ] **紅線檢查**：確認只使用 `src/index.css` 語意 Token（零 `slate-*`/`sky-*`/`emerald-*`）、字號 `>= 13px`、零 `transition-all`、零 em-dash (`—`) 與帶空白 en-dash (` – `)、零巢狀卡片與裝飾膠囊；全站檔案選擇器嚴禁加 `accept=`；若新增鍵盤快捷鍵須確保 `3D` 與 `Band & DOS` 雙視圖嚴格隔離並補入 `ShortcutsModal`。
- [ ] **雙語同步（`src/i18n/`）**：同步新增 `types.ts`、`en.ts`（Sentence case）與 `zh-TW.ts`（台灣物理材料術語）詞條，確保 `tests/i18n/i18n.test.ts` 通過。
- [ ] **匯出與文件同步**：於 `src/components/index.ts` 匯出新元件，並於 `docs/COMPONENTS.md` 補上正式中英文名稱、檔案路徑、入口觸發點與一句話職責。
- [ ] **靜態掃描與驗證**：確認 `docs/DESIGN_SYSTEM.md` 第 3 節之 6 項靜態掃描全數 0 命中且 `npm run check` 通過。

## 5. 白名單回流、規格歸檔與 GitHub Pages PWA 發版流程
- [ ] **AI Studio 驗證與白名單回流**：確認 AI Studio 端已完成 `npm run check` 與 6 項靜態掃描（收尾 Phase 須確認 4 份基準文檔 `ARCHITECTURE.md`、`COMPONENTS.md`、`DECISIONS.md`、`PROJECT_STATE.md` 已同步）；先審核 `aistudio` Diff，僅提取白名單路徑至本地倉庫並核對本機修正未被覆寫（**嚴禁 `git merge aistudio/main` 或推送 `aistudio`**；不重複於本機跑測試建置）。
- [ ] **規格書歸檔與文檔檢查**：里程碑結案後，將已完成的規格書 `docs/M*_SPEC.md` 以 `git mv` 移入 `docs/archive/`，必要時同步 `README.md` 與 `PROJECT_STATE.md` 檔案樹。
- [ ] **提交、合併與保留分支**：依 `git-workflow-and-versioning` 執行原子提交，合併功能／修復分支至 `main`（**合併後一律保留原分支不刪除**）。若需本機模擬子路徑建置（僅純本地改碼或明確要求時）：
  ```powershell
  $env:VITE_BASE_PATH='/cell-studio/'; npm.cmd run build; Remove-Item Env:VITE_BASE_PATH
  ```
- [ ] **打標與推送 `origin`**：於 `main` 建立附註標籤 `git tag -a vX.Y.Z -m "..."` 並僅推送至 `origin`（含標籤），觸發 `.github/workflows/deploy.yml`。
- [ ] **線上實機 PWA 驗收**：部署完成後於 `https://cool-chi.github.io/cell-studio/` 實測桌面與行動端載入、離線快取、無副檔名 `POSCAR` 選檔、專案句柄／動態同步、3D ⇄ 能帶與 DOS 雙視圖切換、純淨展示模式與行動手勢。
