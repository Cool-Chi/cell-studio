<!-- tpl: PLAYBOOKS v1.3 | snapshot: software-dev-aistudio/v1.6.0 -->
# CellStudio 標準作業劇本 (`docs/PLAYBOOKS.md`)

> 執行前請先依 `AGENTS.md` §1 路由表讀取對應權威文件. 寫入權限見 `AGENTS.md` §5.3; 版號字樣不入本檔.

## SOP 1: 新增 3D 視覺疊加圖層 (Overlay Layer)

- [ ] **無頭投影 (`src/viewer/`)**: 新增純 TS 結構與計算函式 (無頭隔離見 `AGENTS.md` §3, 禁 Three.js/React/DOM/WASM), 並於 `src/viewer/types.ts` 擴充 `ViewerSettings` 與 `RenderSceneData`.
- [ ] **單元測試 (`tests/viewer/`)**: 補齊幾何計算, 邊界條件與空輸入測試.
- [ ] **Three.js 圖層 (`src/renderer/`)**: 比照 `PolyhedraLayer.ts`, `LatticePlaneLayer.ts`, `VectorFieldLayer.ts` 新增模組, 實作 `update()`, `setStyle()` 與 `dispose()` 釋放資源, 依 `docs/ARCHITECTURE.md` 設定 `renderOrder`.
- [ ] **協調與出圖 (`src/renderer/`)**: 於 `CrystalViewport.ts` 掛載與 `dispose()` 清理, 協同 `ViewportSceneMeshes.ts`, `ViewportSceneVisuals.ts`, `ViewportRenderLoop.ts`, 確認 `ViewportSnapshotExporter.ts` 離屏 `captureSnapshot` 依可見狀態納入 (透明底隔離霧效).
- [ ] **效能隔離與快照 (`src/hooks/`)**: 於 `viewport/viewportSettingsRules.ts` (`buildTier1SceneSettings`) 剔除純樣式欄位, 接線 `viewportActions.ts` 與 `useViewportSettings.ts`; 獨立狀態納入 `workspaceTabs.ts`.
- [ ] **存檔, UI 與驗證**: 需存檔時於 `src/io/projectArchive.ts` `ProjectArchiveV1` 增選填欄位保舊檔降級; 於 `InspectorPanel.tsx` 與 `useWorkspacePanelSlices.ts` 擴充折疊區 (附等寬 `summary`), 補 `src/i18n/locales/{en,zh-TW}/viewer.ts` 與 `docs/COMPONENTS.md`; 依 `AGENTS.md` §5.1 驗證.

## SOP 2: 新增可 Undo 結構編輯操作

- [ ] **純函式實作 (`src/editor/`)**: 新建模演算置於 `src/editor/` (維持 `src/core/` 唯讀穩定, 見 `AGENTS.md` §3), 確保輸入 `StructureState` 不被就地突變並回傳新物件.
- [ ] **狀態機與雙語 (`src/hooks/useEditorSession.ts`)**: 透過 `runEdit(t('history....'), transform)` (鍵值置於 `src/i18n/locales/{en,zh-TW}/runtime.ts`) 推進 Undo 堆疊, 更新 `editorRef.current` 與 `isDirty`, 異動時清除過期 `measurementKeys` 與 `disambiguation`.
- [ ] **大結構與向量防護**: 若操作大量增殖原子 (擴胞/切層), 確認 `useEditorSession.ts` 之 `LARGE_STRUCTURE_ATOM_THRESHOLD` (`2000`) 自動降載, 以及 `viewportSettingsRules.ts` (`pruneVectorFieldForStructure`) 依 `AtomSite.id` 修剪過期向量場.
- [ ] **入口與測試**: 接線 `EditorToolbar.tsx` (或 `WorkspaceModalsHost.tsx` 懶載 Modal) 與 `src/i18n/`, 於 `tests/editor/` 補不可變性與 Undo/Redo 測試, 依 `AGENTS.md` §5.1 驗證.

## SOP 3: 新增電子結構繪圖設定或 VASP 解析 / 專案配對擴充

- [ ] **無頭引擎與單一來源 (`src/analysis/electronic/`)**: 解析與幾何計算嚴禁 React / DOM (`AGENTS.md` §3); 座標, 斷口與字級 (強制 `>= 13`) 收斂於 `src/analysis/electronic/plot/` (門面 `plotLayout.ts`), 確保 `ElectronicPlotCanvas.tsx` 與 `ElectronicExportModal.tsx` (SVG / 300-600 DPI PNG) 100% 同源.
- [ ] **大檔, OOM 與快取紅線 (`src/analysis/electronic/` + `src/project/`)**: `procarParser.ts` 維持串流壓縮 `Float32Array` (含負號黏連防呆與維度上限), `eigenvalParser.ts`, `doscarParser.ts` 與 `zipReader.ts` 維持 OOM / 截斷防護; `OUTCAR` 僅讀檔尾 `256 KB`; 嚴禁原始 `PROCAR`/`OUTCAR`/`WAVECAR`/`CHGCAR` 入 IDB (`AGENTS.md` §4.2); 新二進位快取欄位同步 `electronicCacheCodec.ts` 與 `src/project/storage/` 並守 30/80 MB + 25% 配額 LRU 上限.
- [ ] **偏好與零 React 控制器 (`src/hooks/electronic/` + `src/platform/`)**: 跨會話偏好納入 `electronicPlotPrefs.ts` (`cellstudio-electronic-plot-prefs-v1`, 經 `PLATFORM_STORAGE_ADAPTER` 讀寫, 禁直呼 `localStorage`) 並留型別範圍驗證; 維持 `src/hooks/electronic/` 零 React 控制器由 `useElectronicWorkspace.ts` 協調, 切群組尊重 `lockEnergyWindow`.
- [ ] **專案樹, 動態同步與定量分析 (`src/project/` + `src/hooks/project/`)**: 調整 `grouping/`, `scanner/`, `sync/` 不破非對稱目錄樹黃金測試, 維持黑名單短路零 `getFile()`, 行動端前景 `'active-only'` 探測與零 React 控制器; 定量分析依 `analysis/structure/` -> `hooks/analysis/` -> `components/analysis/` 分層; 補測試並依 `AGENTS.md` §5.1 驗證.

## SOP 4: 分支治理, 提交與引用驗證

- [ ] **雙遠端邊界 (自訂)**: 主遠端 `origin` (`https://github.com/Cool-Chi/cell-studio.git`) 常駐 `main` 與 `v*.*.*` tags (`.agent/` 僅供本機不入庫); 同步遠端 `aistudio` (`https://github.com/Cool-Chi/cell-studio-aistudio.git`) 僅供唯讀 `git fetch`, 嚴禁 `git push` 或 `git merge aistudio/main`.
- [ ] **分級分支治理預設 (自訂, 不使用 `patch/*` 前綴)**:
  - Minor / Major (`vX.Y.0`): 自最新 `main` 切出 `feat/vX.Y-<topic>` (或 `refactor/vX.Y-*`), 驗收後一律以 `--no-ff` 併回 `main` 並打標; 封版後凍結並永久保留, 嚴禁刪除或追加提交.
  - Patch (`vX.Y.Z`, `Z >= 1`) 與文件 / CI 更新: 預設直接於 `main` 線性提交; 若因高風險重構或使用者指示另開分支 (`fix/vX.Y-<topic>` 或 `refactor/vX.Y-<topic>`), 驗收後以 `--no-ff` 併回 `main` 並比照凍結永久保留 (不刪除).
  - Patch 直交 `main` 發版前整併評估: 於建立 `chore(release)` 與打標前, 檢視尚未推送至 `origin/main` 之本機提交, 評估適合整併/壓縮項並經 `/grill-me` 提案與使用者確認後再執行; 嚴禁改寫已推送至 `origin/main` 之歷史.
  - 專案專屬註記: 維持本機 `branch.main.mergeoptions = "--no-ff"` 與 `pull.ff = only`.
- [ ] **提交格式與版號規範 (社區規範)**: Commit 訊息採英文 Conventional Commits 1.0.0; 版號採 SemVer 2.0.0 (禁前導零); Tag 採英文 Git Annotated Tag (`git tag -a vX.Y.Z -m "..."`).
- [ ] **顯式路徑原子提交與敏感字掃描 (自訂)**: 以顯式路徑 `git add -- <路徑>` (禁止 `git add .`), 提交前執行 `SENSITIVE_SCAN_SCRIPT` (`scripts/test-sensitive-words.ps1`, local-only), 嚴禁於派工單寫死 commit 訊息.
- [ ] **實作與發版提交分離 (自訂)**: 實作與發版準備提交嚴格分離; 單次發版僅允許 1 筆 `chore(release): prepare release vX.Y.Z` (僅異動版號宣告檔, `PROJECT_STATE.md`, `CHANGELOG.md`, 禁夾帶程式碼或無關文件), Git Annotated Tag `vX.Y.Z` 必須指向該筆發版提交.
- [ ] **版號同步清單 (自訂)**: 權威為 `scripts/lib/versionRules.mjs`, 同步 6 處宣告檔並搭 `v*.*.*` Annotated Tag: `package.json` (`"version"`), `vite.config.ts` (`__APP_VERSION__`), `src/hooks/appVersionController.ts` (`FALLBACK_APP_VERSION`), `CITATION.cff` (`version`/`date-released`), `PROJECT_STATE.md`, `CHANGELOG.md` (`## [vX.Y.Z] - YYYY-MM-DD`). 測試僅驗行為與 SemVer, 禁於他檔複製版號標頭.
- [ ] **唯讀盤點報告引用驗證 (自訂)**: 回流後執行 `node scripts/check-audit-refs.mjs <報告.md>` (`local-only`) 驗證 `file:line`, `ADR-NNN` 與 `Guard N`, 失敗數須為 `0` (獨立工具, 不併入日常 `GUARD_CMD`).

## SOP 5: 里程碑收尾, 打標與發版分發

- [ ] **自動化優先與貢獻者分流 (自訂)**: 同步版號與 `CHANGELOG.md` 定版後, 優先執行 `node scripts/release.mjs` (`local-only, gitignored`, 預設 `--dry-run`, 確認才加 `--execute`, 絕不自動 `git push`, 可加 `--no-push`). 外部貢獻者略過本機腳本並改走 CI workflow. 永不推 `aistudio`.
- [ ] **白名單回流與規格歸檔 (自訂)**: 依 `AGENTS.md` §5.3 白名單提取 `aistudio` 變更; 結案後將完成之 `docs/*_SPEC.md` 移入 `docs/archive/` (`local-only`), 並同步 `README.md` 與 `PROJECT_STATE.md`.
- [ ] **盤點報告歸檔防呆檢查 (自訂)**: 確認 `docs/` 工作區與 `git log <prev-tag>..HEAD --name-only` 零命中 `*_AUDIT_REPORT.md`; `docs/*_AUDIT_REPORT.md` 屬暫時性本機產物, 嚴禁提交入庫, 實作開工前必移入 `docs/archive/` (`gitignored`).
- [ ] **發版說明來源與 `CHANGELOG.md` 契約 (自訂)**: 自 `CHANGELOG.md` 當前 tag 區段擷取繁中發版說明 (歷史缺口不回補). 定版前核對: `## [vX.Y.Z] - YYYY-MM-DD` 下方含 1 段 `> ...` 版本前言; 採「**粗體主題父項 + 階層式子條列**」, 不摻程式碼, 內部符號, 資源檔名, 色碼或像素數值; 不附測試/守門規模數字 (統計單一家為 `PROJECT_STATE.md`); 台灣繁體與半形純文字 (禁全形標點與 LaTeX); 檔尾維護 `[Unreleased]` 與相鄰區段真實 Tag 之 GitHub Compare 連結.
- [ ] **收尾驗證與打標 (自訂)**: 依 `AGENTS.md` §5.1 實跑 `LOCAL_VERIFY_CMD` 與 `SENSITIVE_SCAN_SCRIPT`, 依 SOP 4 完成原子提交與合併 (若為 Patch 直交 `main`, 先完成未推送提交整併評估並經 `/grill-me` 確認); 另以唯一 1 筆 `chore(release): prepare release vX.Y.Z` 定版, Git Annotated Tag `vX.Y.Z` 必指向該提交.
- [ ] **全版次序列化 Draft Release (自訂)**: 所有 `v*.*.*` (含 Patch) 一律走正式發版流程; CI workflow 須設 `concurrency` (`cancel-in-progress: false`) 序列化防競態; `gh release create` 一律加 `--draft` 建 Draft Release, 經人工核對後發布.
- [ ] **兩段式推送 (自訂)**: 僅於使用者明確指示發版時, 依「先推 `main`, 再單獨推 `vX.Y.Z` tag」兩段式推送至 `origin`.
- [ ] **Web / PWA 專屬檢核 (自訂)**: 預設 `/` 實跑 `npm.cmd run check`, 加跑子路徑 `VITE_BASE_PATH='/cell-studio/' npm.cmd run build` 並檢核 `dist/index.html` 含 `/cell-studio/` (`release.mjs --execute` 內建, 以 `/` 建置收尾); 推 `v*.*.*` Tag 觸發 `.github/workflows/deploy.yml` (含 `npm run guard`) 全版號部署並以 `--draft` 建繁中 Draft Release; 於 `https://cool-chi.github.io/cell-studio/` 實機驗收離線快取, `POSCAR`, 專案同步, 3D/能帶切換, Zen 與行動手勢.

## SOP 6: 新增 UI Modal, 側欄面板或互動控制

- [ ] **設計系統, 平台邊界與原語 (`src/components/ui/` + `src/platform/`)**: Modal 用 `ModalShell.tsx` (輸入型標 `isTextInput`, 數值加 `inputMode`); 表單優先用 `src/components/ui/` 原語; 頂列與 Modal Footer 至多 1 個 `primary` CTA; 右面板用 `RightPanelShell.tsx`; 剪貼簿, Blob, 挑選器與儲存經 `src/platform/index.ts` 與 `useCopyFeedback.ts`.
- [ ] **動效, 手勢與容錯 (`src/motion/` + `ErrorBoundary.tsx`)**: 自訂互動鈕接 `useTactilePress.ts` (指標捕獲共用 `pointerCapture.ts`); 連續動畫與抽屜手勢以 DOM `ref` 操作合成屬性並支援 `prefers-reduced-motion: reduce` (`AGENTS.md` §3); 高風險視圖納 `ErrorBoundary.tsx`.
- [ ] **紅線與快捷鍵**: 遵守 `AGENTS.md` §4.2 與 `docs/DESIGN_SYSTEM.md` 6 項紅線 (含全站選檔禁 `accept=`, 零 `\u2014` 與 `\s\u2013\s`); 新快捷鍵於 `useKeyboardShortcuts.ts` 保 `3D` 與 `Band & DOS` 隔離並補 `ShortcutsModal.tsx`.
- [ ] **雙語, 掛載與驗證**: 同步 `src/i18n/types.ts` 與 `src/i18n/locales/{en,zh-TW}/*.ts` 並過 `tests/i18n/i18n.test.ts`; 元件直接匯入 (不建桶檔), 新 Modal 以 `React.lazy` 掛 `WorkspaceModalsHost.tsx` 由 `useWorkspaceModalControls.ts` 管理, 大面板納入 `useWorkspacePanelSlices.ts` 維 `React.memo` 隔離; 更新 `docs/COMPONENTS.md` 並通過 `npm run guard` 與 `npm run check`.

<!-- tpl: SOP7 v1.2 | snapshot: software-dev-aistudio/v1.6.0 -->
## SOP 7: `/goal` 連續執行, 手動推進與雙軌熔斷規範

> 適用透過 `.local-plans/` 進度檔推進之多 Phase 任務; `/goal` 與手動推進共用同一進度檔與本機腳本 (`goal-snapshot`, `phase-closeout`, `goal-assert`). 通則見 `AGENTS.md` §5.1, §5.2, §5.3.

### 7.1 工具與腳本邊界
- **嚴禁臨時自動化腳本**: 派工, 重試, 回流或驗證時, **只能使用 `aistudio_bridge.py` 既有旗標** (`--clear-overlay`, `--new-chat`, `--health-check`, `--sync-only`) 與本機既有 `scripts/*`; 嚴禁臨時撰寫 Playwright / CDP / Selenium / PowerShell / Python 點擊或繞過腳本.
- **`aistudio_bridge.py` 結束碼 (唯一定義處)**:

| 碼 | 意義 | 分類 |
| :--- | :--- | :--- |
| `0` | 成功 | 繼續 |
| `6` | `--new-chat` 失敗 | 基礎設施失敗 |
| `10` | 需補 `--sync-only` 或手動推送 | 補救後繼續 (無效則基礎設施失敗) |
| `11` | 空回 | 基礎設施失敗 |
| `12` | 模型中止 (`Canceled` / `Precondition check failed`) | 基礎設施失敗 |
| `13` | 等待逾時 | 基礎設施失敗 (先依 7.2 檢查背景狀態) |

### 7.2 雙軌失敗熔斷與卡住偵測
- **基礎設施失敗** (橋接異常, UI 遮擋, 結束碼 `6`/`11`/`12`/`13`, 雲端限流):
  - 每派工步驟最多重試 **3 次**, 單次 `/goal` 累計最多 **6 次**, 僅能用 7.1 既有旗標.
  - 每次重試前須先 `git fetch aistudio` 比對派工前 `aistudio/main` 雜湊; **雜湊變動則立即停止回報**, 不可盲送.
- **內容失敗** (不符規格, 守門或單測失敗): 同 Phase 連續失敗 **2 次**即停止回報.
- **卡住偵測**: 背景命令逾下列門檻 (正常耗時 2 倍) 須先查狀態與日誌, 確認無進展才終止; 終止計 **1 次基礎設施失敗**.

| 背景命令 | 卡住門檻 |
| :--- | :--- |
| AI Studio Plan | 約 7 分鐘 |
| AI Studio 實作 | 約 20 分鐘 |
| 本機驗證 | 約 5 分鐘 |

- **停止回報必備 5 項**: (1) 當前 Phase, (2) 已完成提交 (雜湊與摘要), (3) 工作區狀態 (`git status --short`), (4) 失敗類別, (5) 關鍵證據片段.

### 7.3 分段上限與啟動方式
- **分段上限 (唯一定義處)**: 單次 `/goal` 最多連續推進 **3 個 Phase**; 超過須拆批執行.
- **UI / 視覺異動煞車線**: 凡含 UI 或視覺異動之 `/goal` 推進, 預設停在收尾 Phase 與 `PROJECT_STATE.md` 數據包更新之後, 發版與推送之前, 待使用者完成人工視覺驗收確認後再由 `scripts/release.mjs` 獨立執行發版.
- **啟動指令**: `/goal` 與手動單 Phase 推進啟動模板依模板庫 PROMPT 模板 D 提供, 啟動句須引「`docs/PLAYBOOKS.md` SOP 7」; 手動單 Phase 只讀該 Phase 錨點.

### 7.4 本機配套腳本規格清單
1. **`.local-plans/`** (`AGENTS.md` §5.3): 放多 Phase 進度檔 (僅 `PHASE_CLOSEOUT_SCRIPT` 全過後回寫 `[x]`) 與 `.local-plans/tools/goal_transcript_audit.py`.
2. **`scripts/goal-snapshot.ps1` / `goal-assert.ps1` (`local-only`)**: 快照分支, `refs/remotes/origin`, Tags 與 6 處鎖定檔 (`package.json`, `vite.config.ts`, `src/hooks/appVersionController.ts`, `CITATION.cff`, `PROJECT_STATE.md`, `CHANGELOG.md`) SHA-256 至 `.local-plans/goal-snapshot.json`; `/goal` 結束前與每次 `phase-closeout` 必跑 `goal-assert.ps1`, 不符非 `0` 結束.
3. **`PHASE_CLOSEOUT_SCRIPT`** (`scripts/phase-closeout.ps1`, `local-only`; `-Phase`, `-CommitMessage`, 可選 `-StagePaths`/`-PlanPath`/`-SkipSync`/`-DryRun`): `goal-assert` -> 無 `-Force` 白名單回流並列遠端 `D` 檔 -> 守門與單測 (僅上次綠燈後 `src/`, `tests/`, `scripts/`, `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html` 皆無異動才沿用快取, 否則實跑) -> `SENSITIVE_SCAN_SCRIPT` -> 顯式 `git add` 與 pathspec `git commit` -> 全過回寫 `[x]` -> 輸出 `<= 10` 行摘要.
4. **`SENSITIVE_SCAN_SCRIPT`** (`scripts/test-sensitive-words.ps1`, 搭 `scripts/sensitive-scan-whitelist.txt`, 皆 `local-only`): 唯一敏感字正則處, 最多印 20 行未白名單命中並非 `0` 結束.
5. **`AUDIT_REF_SCRIPT`** (`scripts/check-audit-refs.mjs`, `local-only`): 盤點報告引用驗證, 缺路徑 `exit 2`, 60 秒逾時.
6. **`RELEASE_SCRIPT`** (`scripts/release.mjs`, `local-only`): 預設 `--dry-run` 絕不自動 `git push`; 整合 `scripts/lib/versionRules.mjs` 6 處版號檢查, `SENSITIVE_SCAN_SCRIPT` 與 `/` + `/cell-studio/` 雙路徑檢核 (300 秒逾時).

> 文件格式檢核: 專案備有模板庫之 docs-lint 工具時, 於回流驗證前執行 (不含任何路徑, 不新增 AGENTS §0 鍵).
> 本機腳本分流 (選配): 個人維護或發版腳本退出版控並於 `AGENTS.md` §0 標註為 `local-only, gitignored`; 外部貢獻者略過本機腳本, 改走 CI workflow.

### 7.6 模板版號管理
- **兩層版號**: 模板庫各模板獨立採 `vMAJOR.MINOR`; 專案實例保留首行與 SOP 7 前一行 `<!-- tpl: <名稱> v<版號> | snapshot: <快照 tag> -->` 記錄實例化當下依據之版本.
- **升版規則**: MAJOR 為章節重排, `AGENTS.md` §0 鍵或佔位符變動等須重新實例化之契約變更; MINOR 為向下相容增修; 勘誤不升版號.
- **配套快照**: 模板內不得寫入他模板版號; 同步發布組合以模板庫領域 Git tag `<domain>/vX.Y.Z` 標記於 `snapshot:` 欄位 (過渡期相容 `tpl-YYYY.MM.x`).
- **漂移檢查**: 以 `rg "tpl:" --glob "!docs/archive/**"` 取得標記比對模板庫; ADAPTIVE 區可自由偏離, FIXED 區偏離須於 `docs/DECISIONS.md` 記 ADR 並於標記末尾追加 `| adr: ADR-NNN`.
- **升版流程**: 僅由使用者明確指示啟動, Agent 不得自行依模板覆寫; 依變更紀錄判定 MAJOR / MINOR 套用後更新標記並以單一 `docs:` 提交.

## SOP 8: 無頭驗證與自動截圖作業細則

- **零新增依賴邊界**: 自動截圖與無頭驗證不得在 `package.json` 新增 Playwright / Puppeteer 等第三方依賴; 僅透過本機既有瀏覽器與獨立/免安裝工具執行, 臨時驗證腳本不入庫.
- **硬體 GPU 啟動旗標**: 本機無頭驗證 (尤指 WebGL / Three.js) 優先啟用硬體 GPU 渲染 (如 Windows 採 `--use-gl=angle --use-angle=d3d11`, 搭配 `--ignore-gpu-blocklist --enable-webgl`), 避免預設落回 CPU 軟體渲染; 僅無 GPU 之 CI 環境允許軟體回退, 並檢核 `data-software-gl` 屬性確認實際後端.
- **手機端 CDP 模擬契約**: 行動端驗證不可僅縮小視口寬度, 須同步透過 CDP 呼叫:
  - `Emulation.setDeviceMetricsOverride`: 設定 `mobile: true`, 目標裝置寬高與 DPR.
  - `Emulation.setTouchEmulationEnabled`: 設定 `enabled: true` 與 `maxTouchPoints`.
  - `Emulation.setEmulatedMedia`: 模擬 `pointer: coarse` / `hover: none` 媒體特性, 避免誤走桌機 hover/mouse 分支.
- **零重渲染 DOM 就緒訊號 (`ADR-092`)**: 穩定等待條件一律採 DOM 屬性, 禁止寫死長 `setTimeout` 盲等:
  - 3D 視口: 由 `ViewportCanvas` 透過 `ref.setAttribute` 直寫 `data-webgl-ready`, `data-render-frame`, `data-software-gl` (禁止寫為 JSX props 或每幀觸發 React `setState`).
  - 電子圖表與示範專案: 等待 `data-electronic-status="ready"` 且 `data-plot-ready="true"`, 內建示範專案檢查 `data-built-in-demo-status`, 視圖切換鎖定唯一 `main-view-3d` / `main-view-electronic` `button[role="radio"]` `data-testid`.
- **驗收歸屬**: 無頭截圖僅確認技術就緒, 無錯誤與結構完整; 最終構圖, 視覺美感與互動體感一律由使用者視覺拍板.
