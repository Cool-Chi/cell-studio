# PLAYBOOKS.md — 標準擴充 SOP 檢查表

本文件為常見功能擴充與發版作業的標準檢核清單；執行前請先依 `AGENTS.md` 路由表讀取對應基準文檔。

## 1. 新增 3D 視覺疊加圖層（Overlay Layer）
- [ ] **無頭投影（`src/viewer/`）**：新增純 TS 資料結構與計算函式（嚴禁匯入 Three.js / React / DOM / WASM），並於 `src/viewer/types.ts` 擴充 `ViewerSettings` 與 `RenderSceneData`（或獨立投影資料型別）。
- [ ] **單元測試（`tests/viewer/`）**：補齊幾何計算、邊界條件與空輸入測試。
- [ ] **Three.js 圖層（`src/renderer/`）**：新增 `XxxLayer.ts`，實作 `update()`、`setStyle()`（若有樣式分離需求）與 `dispose()` 釋放 `BufferGeometry` / `Material`，並依 `docs/ARCHITECTURE.md` 明確設定 `renderOrder`。
- [ ] **協調與出圖（`src/renderer/CrystalViewport.ts`）**：掛載新圖層至場景並於 `dispose()` 清理，同時確認 `captureSnapshot` 離屏合成時依可見狀態完整納入該圖層。
- [ ] **效能隔離（`src/hooks/useViewportSettings.ts`）**：將純樣式欄位自 Tier 1 `sceneSettings` 剔除，避免調整顏色／透明度／顯示開關時重算化學鍵與 3D 凸包。
- [ ] **專案存檔相容（`src/io/projectArchive.ts`）**：若需保存規則或資料，於 `ProjectArchiveV1` 新增**選填**欄位，確保舊版 `.cellstudio.json` 缺少該欄位時可安全降級。
- [ ] **UI 與雙語（`src/components/` + `src/i18n/`）**：依 `docs/DESIGN_SYSTEM.md` 新增或擴充控制區段，補齊 `en.ts` / `zh-TW.ts` 詞條並更新 `docs/COMPONENTS.md`。
- [ ] **總驗證**：執行 `npm.cmd run check`。

## 2. 新增可 Undo 結構編輯操作
- [ ] **純函式實作**：若屬 M1 基礎核心外的新建模演算，置於 `src/editor/`（維持 `src/core/` 唯讀穩定），確保輸入 `StructureState` 不被就地突變並回傳新物件。
- [ ] **狀態機接線（`src/hooks/useEditorSession.ts`）**：透過 `runEdit(actionLabel, transform)` 執行變更，確保自動推進 Undo 堆疊、更新 `editorRef.current`、計算 `isDirty`，並在結構異動時清除過期 `measurementKeys` 與 `disambiguation`。
- [ ] **大結構與向量防護**：若操作可能大量增殖原子（如擴胞／切層），檢查 `LARGE_STRUCTURE_ATOM_THRESHOLD`（`2000`）自動關閉鍵結／多面體防護；確認 `useViewportSettings` 依 `AtomSite.id` 自動修剪過期向量場。
- [ ] **觸發入口與測試**：於 `EditorToolbar`（或對應 Modal）與 `src/i18n/` 接線，並於 `tests/editor/` 新增不可變性與 Undo/Redo 單元測試。
- [ ] **總驗證**：執行 `npm.cmd run check`。

## 3. 新增 UI Modal 或側欄面板
- [ ] **設計系統與原語（`src/components/ui/`）**：Modal 一律使用 `ModalShell`，表單選項優先採用 `SegmentedControl`、`Switch`、`SliderField` 與 `SectionHeader`；Footer 至多保留 1 個 `variant="primary"` 主 CTA 按鈕。
- [ ] **紅線檢查**：確認只使用 `src/index.css` 語意 Token（零 `slate-*`/`sky-*`/`emerald-*`）、字號 `>= 13px`、零 `transition-all`、零 em-dash (`—`) 與帶空白 en-dash (` – `)、零巢狀卡片與裝飾膠囊；若含檔案選擇器嚴禁加 `accept=`。
- [ ] **雙語同步（`src/i18n/`）**：同步新增 `types.ts`、`en.ts`（Sentence case）與 `zh-TW.ts`（台灣物理材料術語）詞條，確保 `tests/i18n/i18n.test.ts` 通過。
- [ ] **匯出與文件同步**：於 `src/components/index.ts` 匯出新元件，並於 `docs/COMPONENTS.md` 補上正式中英文名稱、檔案路徑、入口觸發點與一句話職責。
- [ ] **靜態掃描與驗證**：執行 `docs/DESIGN_SYSTEM.md` 第 3 節之 PowerShell 靜態掃描（須全數 0 命中）與 `npm.cmd run check`。

## 4. 發版與 GitHub Pages PWA 驗證流程
- [ ] **本地全量驗證**：於功能分支執行 `npm.cmd run check`（`tsc --noEmit && vitest run && vite build` 100% 通過）與靜態規範掃描。
- [ ] **子路徑 PWA 模擬建置**：於 PowerShell 執行並檢查產物：
  ```powershell
  $env:VITE_BASE_PATH='/cell-studio/'; npm.cmd run build; Remove-Item Env:VITE_BASE_PATH
  ```
  確認 `dist/index.html`、`dist/manifest.webmanifest`（`start_url` / `scope` 為 `/cell-studio/`）及 `dist/sw.js`（預快取含 `moyo_wasm_bg-*.wasm`）皆正確。
- [ ] **更新狀態與合併**：更新 `PROJECT_STATE.md` 里程碑與檔案樹，依 `git-workflow-and-versioning` 原子化提交後，以 `git merge --no-ff` 合併回 `main` 並推送 `origin`（先不打 Tag）。
- [ ] **線上實機 PWA 驗收**：確認 GitHub Actions（`.github/workflows/deploy.yml`）部署完成後，於 `https://cool-chi.github.io/cell-studio/` 實測桌面／行動端載入、離線快取運作、無副檔名 `POSCAR` 選檔與 PWA 安裝。
- [ ] **標記版本**：實機驗收通過後，於 `main` 建立附註標籤 `git tag -a vX.Y.Z -m "..."` 並推送至 `origin`。
