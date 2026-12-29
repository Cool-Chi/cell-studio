<!-- tpl: PLAYBOOKS v1.2 | snapshot: tpl-2026.12.6 -->
# CellStudio 標準作業劇本 (`docs/PLAYBOOKS.md`)

> 執行前請先依 `AGENTS.md` §1 路由表讀取對應權威文件. 寫入權限見 `AGENTS.md` §5.3; 版號字樣不入本檔.

## SOP 1: 新增 3D 視覺疊加圖層 (Overlay Layer)

- [ ] **無頭投影 (`src/viewer/`)**: 新增純 TS 資料結構與計算函式 (無頭隔離見 `AGENTS.md` §3, 嚴禁匯入 Three.js / React / DOM / WASM), 並於 `src/viewer/types.ts` 擴充 `ViewerSettings` 與 `RenderSceneData` (或獨立投影型別).
- [ ] **單元測試 (`tests/viewer/`)**: 補齊幾何計算, 邊界條件與空輸入測試.
- [ ] **Three.js 圖層 (`src/renderer/`)**: 比照 `PolyhedraLayer.ts`, `LatticePlaneLayer.ts`, `VectorFieldLayer.ts` 新增獨立模組, 實作 `update()`, `setStyle()` 與 `dispose()` 釋放幾何/材質, 依 `docs/ARCHITECTURE.md` 設定 `renderOrder`.
- [ ] **協調與出圖 (`src/renderer/`)**: 於 `CrystalViewport.ts` 掛載與 `dispose()` 清理, 協同 `ViewportSceneMeshes.ts`, `ViewportSceneVisuals.ts`, `ViewportRenderLoop.ts`, 確認 `ViewportSnapshotExporter.ts` 離屏 `captureSnapshot` 依可見狀態納入 (透明背景須隔離霧效).
- [ ] **效能隔離與快照 (`src/hooks/`)**: 於 `viewport/viewportSettingsRules.ts` (`buildTier1SceneSettings`) 剔除純樣式欄位, 接線 `viewportActions.ts` 與 `useViewportSettings.ts`; 獨立狀態同步納入 `workspaceTabs.ts`.
- [ ] **存檔, UI 與驗證**: 需存檔時於 `src/io/projectArchive.ts` `ProjectArchiveV1` 增選填欄位保舊 `.cellstudio.json` 降級; 於 `InspectorPanel.tsx` 與 `useWorkspacePanelSlices.ts` 擴充折疊區段 (附等寬 `summary`), 補 `src/i18n/locales/{en,zh-TW}/viewer.ts` 與 `docs/COMPONENTS.md`; 依 `AGENTS.md` §5.1 驗證.

## SOP 2: 新增可 Undo 結構編輯操作

- [ ] **純函式實作 (`src/editor/`)**: M1 核心外的新建模演算置於 `src/editor/` (維持 `src/core/` 唯讀穩定, 見 `AGENTS.md` §3), 確保輸入 `StructureState` 不被就地突變並回傳新物件.
- [ ] **狀態機與雙語 (`src/hooks/useEditorSession.ts`)**: 透過 `runEdit(t('history....'), transform)` (鍵值置於 `src/i18n/locales/{en,zh-TW}/runtime.ts`) 推進 Undo 堆疊, 更新 `editorRef.current` 與 `isDirty`, 並在異動時清除過期 `measurementKeys` 與 `disambiguation`.
- [ ] **大結構與向量防護**: 若操作可能大量增殖原子 (擴胞/切層), 確認 `useEditorSession.ts` 之 `LARGE_STRUCTURE_ATOM_THRESHOLD` (`2000`) 自動降載防護, 以及 `viewportSettingsRules.ts` (`pruneVectorFieldForStructure`) 依 `AtomSite.id` 自動修剪過期向量場.
- [ ] **入口與測試**: 接線 `EditorToolbar.tsx` (或 `WorkspaceModalsHost.tsx` 延遲掛載 Modal) 與 `src/i18n/`, 於 `tests/editor/` 新增不可變性與 Undo/Redo 單元測試, 依 `AGENTS.md` §5.1 驗證.

## SOP 3: 新增電子結構繪圖設定或 VASP 解析 / 專案配對擴充

- [ ] **無頭引擎與單一來源 (`src/analysis/electronic/`)**: 解析與幾何計算嚴禁 React / DOM 依賴 (`AGENTS.md` §3); 座標, 能隙斷口與字級 (強制 `>= 13`) 一律收斂於 `src/analysis/electronic/plot/` (門面 `plotLayout.ts`), 確保 `ElectronicPlotCanvas.tsx` 與 `ElectronicExportModal.tsx` (SVG / 300-600 DPI PNG) 100% 同源.
- [ ] **大檔, OOM 與快取紅線 (`src/analysis/electronic/` + `src/project/`)**: `procarParser.ts` 維持串流壓縮扁平 `Float32Array` (含負號黏連防呆與維度上限), `eigenvalParser.ts`, `doscarParser.ts` 與 `zipReader.ts` 維持 OOM / 截斷防護; `OUTCAR` 僅讀尾端 `256 KB`; 嚴禁原始 `PROCAR` / `OUTCAR` / `WAVECAR` / `CHGCAR` 寫入 IndexedDB (`AGENTS.md` §4.2); 新二進位快取欄位須同步 `electronicCacheCodec.ts` 與 `src/project/storage/` (`projectStorage.ts`) 並遵守 30/80 MB + 25% 配額 LRU 上限.
- [ ] **偏好與零 React 控制器 (`src/hooks/electronic/` + `src/platform/`)**: 跨會話偏好納入 `electronicPlotPrefs.ts` (`cellstudio-electronic-plot-prefs-v1`, 一律經 `PLATFORM_STORAGE_ADAPTER` 讀寫, 禁止直接呼叫 `localStorage`) 並保留型別範圍驗證; 維持 `src/hooks/electronic/` 零 React 控制器由 `useElectronicWorkspace.ts` 協調, 切換群組尊重 `lockEnergyWindow`.
- [ ] **專案樹, 動態同步與定量分析 (`src/project/` + `src/hooks/project/`)**: 調整 `grouping/`, `scanner/`, `sync/` 不破非對稱目錄樹黃金測試, 維持黑名單短路不呼叫 `getFile()`, 行動端前景 `'active-only'` 探測與 `src/hooks/project/` 零 React 控制器; 定量分析依 `analysis/structure/` -> `hooks/analysis/` -> `components/analysis/` 分層; 補測試並依 `AGENTS.md` §5.1 驗證.

## SOP 4: 分支治理, 提交與引用驗證

- [ ] **雙遠端邊界 (自訂)**: 主遠端 `origin` (`https://github.com/Cool-Chi/cell-studio.git`) 常駐 `main` 與 `v*.*.*` tags (`.agent/` 僅供本機且不入庫); 同步遠端 `aistudio` (`https://github.com/Cool-Chi/cell-studio-aistudio.git`) 僅供唯讀 `git fetch`, 嚴禁 `git push` 或 `git merge aistudio/main`.
- [ ] **分級分支治理預設 (自訂)**:
  - Minor / Major (`vX.Y.0`): 自最新 `main` 切出 `feat/vX.Y-<topic>` (或 `refactor/vX.Y-*`), 驗收後一律以 `--no-ff` 併回 `main` 並打標; 封版後凍結並永久保留作為歷史基準, 嚴禁刪除或追加提交.
  - 大規模 Patch / 重構 (`>= 3` 筆提交或觸及核心架構): 自 `main` 切出 `fix/vX.Y-<topic>` 或 `refactor/vX.Y-<topic>` (不使用 `patch/*` 前綴), 驗收後以 `--no-ff` 併回 `main`, 確認無誤後刪除該本地分支.
  - 一般小 Patch (`1~2` 筆) 與文件 / CI 更新: 直接於 `main` 線性提交.
  - 專案專屬註記: 維持本機 `branch.main.mergeoptions = "--no-ff"` 與 `pull.ff = only`.
- [ ] **提交格式與版號規範 (社區規範)**: Commit 訊息採英文 Conventional Commits 1.0.0; 版號採 SemVer 2.0.0 (禁前導零); Tag 採英文 Git Annotated Tag (`git tag -a vX.Y.Z -m "..."`).
- [ ] **顯式路徑原子提交與敏感字掃描 (自訂)**: 一律以顯式路徑 `git add -- <路徑>` (禁止 `git add .`, 必要時以 pathspec 限定 `git commit`), 提交前執行 `SENSITIVE_SCAN_SCRIPT` (`scripts/test-sensitive-words.ps1`, local-only), 嚴禁於派工單寫死 commit 訊息.
- [ ] **實作與發版提交分離 (自訂)**: 實作變更與發版準備 commit 嚴格分離; 單次發版僅允許 1 筆 `chore(release): prepare release vX.Y.Z` (僅動版號宣告檔, `PROJECT_STATE.md`, `CHANGELOG.md`), 不得夾帶程式碼或無關文件改動.
- [ ] **版號同步清單 (自訂)**: 規則權威為 `scripts/lib/versionRules.mjs`, 同步以下 6 處宣告檔並搭配 `v*.*.*` Git Annotated Tag: `package.json` (`"version"`), `vite.config.ts` (`__APP_VERSION__`), `src/hooks/appVersionController.ts` (`FALLBACK_APP_VERSION`), `CITATION.cff` (`version` / `date-released`), `PROJECT_STATE.md`, `CHANGELOG.md` (`## [vX.Y.Z] - YYYY-MM-DD`). `tests/hooks/appVersionController.test.ts` 僅測行為與 SemVer 格式, 不再硬寫版號字面量 (嚴禁於 `AGENTS.md` 或其他 `docs/*.md` 複製版號標頭).
- [ ] **唯讀盤點報告引用驗證 (自訂)**: 盤點報告回流後執行 `node scripts/check-audit-refs.mjs <報告.md>` (`local-only`) 驗證 `file:line`, `ADR-NNN` 與 `Guard N`, 失敗數須為 `0` (獨立工具, 不併入日常 `GUARD_CMD`).

## SOP 5: 里程碑收尾, 打標與發版分發

- [ ] **自動化優先與貢獻者分流 (自訂)**: 手動同步 SOP 4 版號檔後, 優先執行 `node scripts/release.mjs` (`local-only, gitignored`, 預設 `--dry-run`, 確認後才加 `--execute`, 絕不自動 `git push`, 可加 `--no-push`). 外部貢獻者略過本機腳本改走 CI workflow. 腳本不處理規格歸檔, Pages 監看與線上驗收, 永不推 `aistudio`.
- [ ] **白名單回流與規格歸檔 (自訂)**: 依 `AGENTS.md` §5.3 審核 `aistudio` Diff 並僅提取白名單路徑 (嚴禁 `git merge aistudio/main` 或推送 `aistudio`); 里程碑結案後將完成之 `docs/*_SPEC.md` 移入本機歸檔 `docs/archive/` (`local-only`), 並同步 `README.md` 與 `PROJECT_STATE.md`.
- [ ] **發版說明來源與 `CHANGELOG.md` 撰寫規範 (自訂)**: 自 `CHANGELOG.md` 當前 tag 區段擷取繁體中文發版說明 (歷史 tag 缺口不回補). 各版本區段採 `> ...` 引用區塊撰寫版本前言, 內文採「粗體主題父項 + 階層式子條列」並維持精煉不摻內部代碼細節, 統一不附測試/守門規模數字 (統計唯一家為 `PROJECT_STATE.md`), 全文採半形標點與純文字 (禁 LaTeX 公式與 em-dash / 空白 en-dash), 並於檔尾維護 `[Unreleased]` 與各版本之 GitHub Compare 參考連結 (僅引用倉庫真實存在之 Tag; 跳過未列段歷史 Patch Tag 時採相鄰區段 GitHub Compare 連結).
- [ ] **收尾驗證, 合併與打標 (自訂)**: 依 `AGENTS.md` §5.1 實跑 `LOCAL_VERIFY_CMD` 與 `SENSITIVE_SCAN_SCRIPT`, 依 SOP 4 原子提交與分級合併 (Minor / Major 之 `feat/vX.Y-*` 或 `refactor/vX.Y-*` 凍結保留, 大規模 Patch / 重構之 `fix/vX.Y-*` 或 `refactor/vX.Y-*` 合併後刪除); 另以唯一 1 筆 `chore(release): prepare release vX.Y.Z` 定版, Annotated Tag 必指向該提交.
- [ ] **全版號發版與 Draft Release (自訂)**: 所有 `v*.*.*` (含 patch 版) 一律觸發正式發版流程; CI workflow 須設定 `concurrency` 且 `cancel-in-progress: false` 序列化防競態; `gh release create` 一律加 `--draft`, 經人工核對後再發布.
- [ ] **兩段式推送 (自訂)**: 開發期預設不主動推送; 僅於使用者明確指示發版時, 依「先推 `main`, 再單獨推 `vX.Y.Z` tag」兩段式推送至 `origin`.
- [ ] **Web / PWA 專屬檢核 (自訂)**: 預設 `/` 實跑 `npm.cmd run check`, 加跑子路徑 `VITE_BASE_PATH='/cell-studio/' npm.cmd run build` 並檢核 `dist/index.html` 含 `/cell-studio/` (`release.mjs --execute` 已內建, 最後以 `/` 建置收尾); 推 `v*.*.*` Tag 觸發 `.github/workflows/deploy.yml` (含 `npm run guard`) 全版號部署並以 `--draft` 建繁中 Draft Release; 於 `https://cool-chi.github.io/cell-studio/` 實機驗收離線快取, `POSCAR`, 專案同步, 3D / 能帶切換, Zen 與行動手勢.

## SOP 6: 新增 UI Modal, 側欄面板或互動控制

- [ ] **設計系統, 平台邊界與原語 (`src/components/ui/` + `src/platform/`)**: Modal 一律使用 `ModalShell.tsx` (輸入型標記 `isTextInput`, 數值欄位加 `inputMode="decimal"` / `"numeric"`); 表單優先採用 `src/components/ui/` 原語; 頂部列與 Modal Footer 至多保留 1 個 `variant="primary"` 主 CTA; 右側面板沿用 `RightPanelShell.tsx`; 剪貼簿, Blob 下載, 選檔/目錄挑選器與鍵值儲存一律經 `src/platform/index.ts` 與 `useCopyFeedback.ts` 呼叫.
- [ ] **動效, 手勢與容錯 (`src/motion/` + `ErrorBoundary.tsx`)**: 自訂互動按鈕接入 `useTactilePress.ts` (指標捕獲共用 `pointerCapture.ts`); 連續動畫或抽屜手勢一律以 DOM `ref` 操作合成屬性並支援 `prefers-reduced-motion: reduce` (`AGENTS.md` §3); 獨立高風險視圖須納入 `ErrorBoundary.tsx` 保護.
- [ ] **紅線與快捷鍵**: 遵守 `AGENTS.md` §4.2 與 `docs/DESIGN_SYSTEM.md` 6 項紅線 (含全站檔案選擇器嚴禁加 `accept=`, 零 `\u2014` 與 `\s\u2013\s`); 新增鍵盤快捷鍵須於 `useKeyboardShortcuts.ts` 確保 `3D` 與 `Band & DOS` 雙視圖嚴格隔離並補入 `ShortcutsModal.tsx`.
- [ ] **雙語, 掛載與驗證**: 同步 `src/i18n/types.ts` 與 `src/i18n/locales/{en,zh-TW}/*.ts` 並通過 `tests/i18n/i18n.test.ts`; 元件依實際路徑直接匯入 (不建頂層桶檔), 新 Modal 以 `React.lazy` 掛載於 `WorkspaceModalsHost.tsx` 並由 `useWorkspaceModalControls.ts` 管理, 大型面板屬性納入 `useWorkspacePanelSlices.ts` 維持 `React.memo` 切片隔離; 更新 `docs/COMPONENTS.md` 並通過 `npm run guard` (`scripts/verify-guards.mjs`) 與 `npm run check`.

<!-- tpl: SOP7 v1.2 | snapshot: tpl-2026.12.6 -->
## SOP 7: `/goal` 連續執行, 手動推進與雙軌熔斷規範

> 適用所有透過 `.local-plans/` 進度檔推進之多 Phase 任務; 單次 `/goal` 連續執行與分次手動推進共用同一份進度檔與同一組本機腳本 (`goal-snapshot`, `phase-closeout`, `goal-assert`). 通則以 `AGENTS.md` 為準: §5.1 (PowerShell 呼叫慣例與逾時), §5.2 (派工與審核), §5.3 (寫入邊界與 `.local-plans/`).

### 7.1 工具與腳本邊界
- **嚴禁臨時自動化腳本**: 派工, 橋接重試, 回流或驗證時, **只能使用 `aistudio_bridge.py` 既有旗標** (`--clear-overlay`, `--new-chat`, `--health-check`, `--sync-only`) 與本機既有 `scripts/*`; 嚴禁臨時撰寫一次性 Playwright / CDP / Selenium / PowerShell / Python 自動化點擊或繞過腳本.
- **`aistudio_bridge.py` 結束碼 (唯一定義處)**:

| 碼 | 意義 | 分類 |
| :--- | :--- | :--- |
| `0` | 成功 | 繼續 |
| `6` | `--new-chat` 失敗 | 基礎設施失敗 |
| `10` | 需補 `--sync-only` 或手動推送 | 補救後繼續 (補救無效則視為基礎設施失敗) |
| `11` | 空回 | 基礎設施失敗 |
| `12` | 模型中止 (`Canceled` / `Precondition check failed`) | 基礎設施失敗 |
| `13` | 等待逾時 | 基礎設施失敗 (先依 7.2 卡住偵測檢查背景狀態) |

### 7.2 雙軌失敗熔斷與卡住偵測
- **基礎設施失敗** (橋接異常, UI 遮擋, 結束碼 `6` / `11` / `12` / `13`, 雲端限流):
  - 每個派工步驟最多重試 **3 次**, 單次 `/goal` 累計最多重試 **6 次**, 且重試只能使用 7.1 既有旗標.
  - 每次派工重試前, 必須先執行 `git fetch aistudio` 並比對派工前記錄之 `aistudio/main` 雜湊; **雜湊已變動則立即停止並回報**, 不可盲目重送.
- **內容失敗** (實作不符規格, 守門失敗或單元測試失敗): 同一 Phase 連續失敗 **2 次**即停止回報.
- **卡住偵測**: 背景命令超過下列門檻 (約為正常耗時之 2 倍) 時, 必須先檢查背景狀態與日誌, 確認無進展才終止該任務; 因卡住而終止計為 **1 次基礎設施失敗**.

| 背景命令 | 卡住門檻 |
| :--- | :--- |
| AI Studio Plan | 約 7 分鐘 |
| AI Studio Max 實作 | 約 20 分鐘 |
| 本機驗證 | 約 5 分鐘 |

- **停止回報必備 5 項**: 觸發任一熔斷停止時, 回報須含: (1) 當前 Phase, (2) 已完成提交 (雜湊與摘要), (3) 目前工作區狀態 (`git status --short`), (4) 失敗類別 (基礎設施或內容失敗), (5) 關鍵證據片段.

### 7.3 分段上限與啟動方式
- **分段上限 (唯一定義處)**: 單次 `/goal` 最多連續推進 **3 個 Phase**; 超過須拆批執行, 降低上下文膨脹與中途狀態漂移風險.
- **啟動指令**: 單次連續 `/goal` 與手動單 Phase 推進之啟動模板由專案架構師依模板庫 PROMPT 模板 D 提供, 啟動句須引用「`docs/PLAYBOOKS.md` SOP 7」. 手動單 Phase 推進只讀該 Phase 錨點.

### 7.4 本機配套腳本規格清單
1. **`.local-plans/`** (通則見 `AGENTS.md` §5.3): 存放多 Phase 進度檔 (僅由 `PHASE_CLOSEOUT_SCRIPT` 於全部成功後回寫 `[x]`) 與 `.local-plans/tools/goal_transcript_audit.py` 稽核工具.
2. **`scripts/goal-snapshot.ps1` 與 `scripts/goal-assert.ps1` (`local-only`)**: 開工快照目前分支, 所有 `refs/remotes/origin`, Tag 清單與 6 處鎖定檔 (`package.json`, `vite.config.ts`, `src/hooks/appVersionController.ts`, `CITATION.cff`, `PROJECT_STATE.md`, `CHANGELOG.md`) 之 SHA-256 雜湊至 `.local-plans/goal-snapshot.json`; `/goal` 結束前與每次 `phase-closeout` 必須執行 `goal-assert.ps1`, 不符即非 `0` 結束.
3. **`PHASE_CLOSEOUT_SCRIPT`** (`scripts/phase-closeout.ps1`, `local-only`; 參數 `-Phase`, `-CommitMessage`, 可選 `-StagePaths` / `-PlanPath` / `-SkipSync` / `-DryRun`): 依序執行 `goal-assert` -> 無 `-Force` 白名單回流並列出遠端 `D` 檔 -> 守門與單測 (僅上次綠燈後 `src/`, `tests/`, `scripts/`, `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html` 皆無異動才沿用快取, 否則實跑) -> `SENSITIVE_SCAN_SCRIPT` -> 顯式路徑 `git add` 與 pathspec `git commit` -> 全過才回寫 `[x]` -> 輸出 `<= 10` 行摘要.
4. **`SENSITIVE_SCAN_SCRIPT`** (`scripts/test-sensitive-words.ps1`, `local-only`; 搭配 `scripts/sensitive-scan-whitelist.txt`, `local-only`): 專案唯一敏感字正則定義處, 最多印出 20 行未白名單命中並以非 `0` 結束.
5. **`AUDIT_REF_SCRIPT`** (`scripts/check-audit-refs.mjs`, `local-only`): 唯讀盤點報告引用驗證, 缺少報告路徑直接 `exit 2`, 內建 60 秒逾時保護.
6. **`RELEASE_SCRIPT`** (`scripts/release.mjs`, `local-only`): 預設 `--dry-run` 絕不自動 `git push`; 整合 `scripts/lib/versionRules.mjs` 6 處版號檢查, `SENSITIVE_SCAN_SCRIPT`, 與預設 `/` + 子路徑 `/cell-studio/` 雙路徑檢核 (300 秒逾時).

> 本機腳本分流 (選配): 個人維護或發版腳本退出版控並於 `AGENTS.md` §0 標註為 `local-only, gitignored`; 外部貢獻者略過本機腳本, 改走 CI workflow.

### 7.6 模板版號管理
- **兩層版號**: 模板庫各模板獨立採 `vMAJOR.MINOR`; 專案實例保留首行與 SOP 7 前一行 `<!-- tpl: <名稱> v<版號> | snapshot: <快照 tag> -->` 記錄實例化當下依據之版本.
- **升版規則**: MAJOR 為章節重排, `AGENTS.md` §0 鍵或佔位符變動等須重新實例化之契約變更; MINOR 為向下相容增修; 勘誤不升版號.
- **配套快照**: 模板內不得寫入他模板版號; 同步發布組合以 `tpl-YYYY.MM` (同月多次加 `.N`) 標記於 `snapshot:` 欄位.
- **漂移檢查**: 以 `rg "tpl:" --glob "!docs/archive/**"` 取得標記比對模板庫; ADAPTIVE 區可自由偏離, FIXED 區偏離須於 `docs/DECISIONS.md` 記 ADR 並於標記末尾追加 `| adr: ADR-NNN`.
- **升版流程**: 僅由使用者明確指示啟動, Agent 不得自行依模板覆寫; 依變更紀錄判定 MAJOR / MINOR 套用後更新標記並以單一 `docs:` 提交.
