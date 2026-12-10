# CellStudio v1.0.0 發布前全庫廣度審查、PWA 健檢與可維護性帳本（V1 Audit Ledger）

- **審查基準版本**：`v0.13.3`（M10.8.4 結案狀態）
- **審查範圍**：`src/` 全數 155 支原始碼與樣式檔案、`tests/` 全數 57 支測試檔案、`vite.config.ts`、`index.html`、`public/icons/`、`.github/workflows/deploy.yml`
- **實作與修改邊界（1.B）**：本輪僅就確認 100% 零行為風險之 P2 機械衛生項執行清理（同步移除 36 組雙語孤兒 i18n 鍵值）；所有 `P0` / `P1` 缺陷、非同步邊界、架構重構與未引用 `export` 符號均嚴格維持「只記帳、不改碼」，留待第二層架構覆核拍板。`src/core/`、`package.json` 與 4 份基準文檔維持零異動。

---

## 0. 執行摘要與全局 P0 / P1 / P2 總覽表

### 0.1 嚴重級別統計

| 嚴重級別 | 維度一（架構/M10.8） | 維度二（型別/清理） | 維度三（效能/分包） | 維度四（PWA/部署） | 維度五（v1.1+ 維護） | 合計 |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| **P0（發版阻斷）** | 0 | 0 | 0 | 0 | 0 | **0** |
| **P1（高風險／建議 v1.0 前覆核或 v1.0.1 排修）** | 2 | 5 | 4 | 6 | 3 | **20** |
| **P2（可維護性／衛生／架構技術債）** | 3 | 3 | 2 | 4 | 5 | **17** |
| **已於本輪安全清理（P2 機械衛生）** | 0 | 0 | 0 | 0 | 36 鍵 | **36 組 i18n 孤兒鍵** |

> **發版健檢總評**：核心無頭分層（`src/core/`、`src/editor/`、`src/io/`、`src/viewer/`、`src/analysis/`、`src/project/` 核心）達成 **0 個非法依賴洩漏**，全站顯式 `any` 與 `as any` 為 **0 處**，WebGL 資源清理（`CrystalViewport.dispose()`）結構完整，預設 `/` 與 GitHub Pages `/cell-studio/` 雙路徑建置皆可正確載入並預快取 `moyo_wasm_bg.wasm`。本庫目前無會直接造成資料毀損或無法部署之 `P0` 阻斷項，但存在 **20 項具實質風險之 `P1` 發現**（集中於：首屏 1.85 MB 單體包與 `React.memo` 失效、PWA 更新狀態機與重複預快取、`hooks -> components` 反向依賴與殘留 `md:` 斷點、未攔截 Promise 與計時器清理缺口）。

### 0.2 全局發現索引表（依級別與維度索引）

| 編號 | 級別 | 維度 | 精確位置 | 摘要 |
|---|:---:|:---:|---|---|
| **A1-01** | P1 | 一 | `src/hooks/useSymmetryState.ts:20`、`src/hooks/useEditorSession.ts:55-59` | `hooks` 層直接執行期匯入 `components` 桶檔與邏輯檔，形成向上層級倒置 |
| **A1-02** | P1 | 一 | `src/components/ViewportCanvas.tsx:370-371`、`src/App.tsx:1566-1572` | 殘留 Tailwind `md:` 斷點與 `useDeviceProfile` 語意衝突（桌面 720px 窄直立窗錯位） |
| **A1-03** | P2 | 一 | `src/components/EditorToolbar.tsx:516-577`、`src/motion/useImeAnchor.ts:67` | 工具列標籤簡寫仍以 `md:` 控制；`useImeAnchor` 獨立呼叫 `matchMedia('(pointer: coarse)')` |
| **A1-04** | P2 | 一 | `src/components/electronic/ElectronicControlSkeleton.tsx:476,492,512,536` | 遺留未用骨架檔仍含舊版 `md:flex`/`md:hidden` 與 `accept=` 註解（因屬 `export` 僅記帳） |
| **A1-05** | P2 | 一 | `src/components/electronic/ElectronicControlPanel.tsx:936` 等 5 處 | 註解字樣包含 `accept=`，觸發 `DESIGN_SYSTEM.md` 原始字串正則假陽性（實際 JSX 屬性 0 處） |
| **A2-01** | P1 | 二 | `src/hooks/useStructureAnalysis.ts:775-790` | `.then()` 缺 `.catch()`，若載入拒絕將造成 `isLoadingReference` 永久卡死且未攔截異常 |
| **A2-02** | P1 | 二 | `src/components/ImportModal.tsx:261-276` | 原生選取器 Promise `.then()` 缺 `.catch()`，異常時產生 Unhandled Promise Rejection |
| **A2-03** | P1 | 二 | `src/components/ExportModal.tsx:340`、`src/components/VectorOverlaySection.tsx:166` | `window.setTimeout` 缺乏 ref 追蹤與卸載清除，快速連點或關閉 Modal 時產生狀態競態 |
| **A2-04** | P1 | 二 | `src/hooks/useProjectWorkspace.ts:773,783,1004,1854,2344`、`src/hooks/useElectronicWorkspace.ts:1409` | 多處 `void asyncFn()` 背景 IndexedDB 寫入依賴內部吞錯，無統一頂層錯誤觀察點 |
| **A2-05** | P1 | 二 | `src/io/cifParser.ts:703,758`、`src/project/liveFolderSync.ts:890,1259`、`src/analysis/electronic/plotLayout.ts:2561,3189` | 高風險非空斷言（`!`）依賴遠距前置條件，跨分支維護易觸發 `TypeError` |
| **A2-06** | P2 | 二 | `src/project/handleStorage.ts:191`、`src/project/liveFolderSync.ts:219,222,233,244`、`src/project/zipReader.ts:672` | 全庫 6 處 `as unknown as` 集中於瀏覽器實驗性 API 介面橋接 |
| **A2-07** | P2 | 二 | `src/hooks/useViewportSettings.ts:689` | 全庫唯一 `eslint-disable-next-line react-hooks/exhaustive-deps` 依賴 ref 旁路 |
| **A2-08** | P2 | 二 | `src/hooks/appVersionController.ts:182,210,249` | `addEventListener` 對應卸載僅由 `dispose()` 執行，但全域單例生命週期內未顯式呼叫 `dispose()` |
| **A3-01** | P1 | 三 | `src/App.tsx:27-55`、`src/components/index.ts:1-30` | 主入口包 `index-*.js` 達 **1,852.40 kB（453.13 kB gzip）**，全站僅 1 處動態分包 |
| **A3-02** | P1 | 三 | `src/hooks/useSymmetryState.ts:15`、`src/symmetry/moyoAdapter.ts:18-19` | `@spglib/moyo-wasm` JS 膠水與 WASM URL 靜態打包進主入口，未延遲至首次對稱計算 |
| **A3-03** | P1 | 三 | `src/hooks/useElectronicWorkspace.ts:2323`、`src/App.tsx:1999,2128,2137` | 7 個重型 Hook 均未 memoize 回傳物件且 `App.tsx` 傳入內聯函式，直接架空 `React.memo` |
| **A3-04** | P1 | 三 | `src/App.tsx:1587-2342`、`src/components/electronic/ElectronicControlPanel.tsx:616-640` | 根殼層超過 40 處內聯箭頭函式與電子控制面板每次渲染重配分段選項陣列 |
| **A3-05** | P2 | 三 | `src/i18n/en.ts`、`src/i18n/zh-TW.ts`、`src/i18n/I18nContext.tsx` | 雙語完整字典（合計約 145 KB 原始碼）皆同步打入主入口，未按語系延遲載入 |
| **A3-06** | P2 | 三 | `src/components/AnalysisPanel.tsx`、`src/components/InspectorPanel.tsx` | 全站僅 5 個元件套用 `React.memo`，重型 3D 控制與結構分析樹隨根狀態同步重繪 |
| **A4-01** | P1 | 四 | `vite.config.ts:18-22,52-55` | `includeAssets` 與 `workbox.globPatterns` 重疊，導致 3 組 PNG 圖示在 `sw.js` 重複預快取（多佔 ~506 KiB） |
| **A4-02** | P1 | 四 | `src/hooks/appVersionController.ts:346` | 錯誤捕獲分支存在死三元式 `env.isOnline() ? 'offline' : 'offline'`，線上錯誤誤報為離線 |
| **A4-03** | P1 | 四 | `src/hooks/appVersionController.ts:364-366` | 無 `updateSwFn` 回退路徑中，`postMessage('SKIP_WAITING')` 後立即同步 `reloadPage()` 具競態風險 |
| **A4-04** | P1 | 四 | `src/App.tsx:1770-1772`、`src/hooks/appVersionController.ts:355-373` | 點擊「立即更新」未主動整合 `anyTabDirty` 未儲存警告對話框（僅依賴瀏覽器原生 `beforeunload`） |
| **A4-05** | P1 | 四 | `vite.config.ts:52-56`、`index.html:9-14` | Workbox 未配置 Google Fonts `runtimeCaching`，離線啟動無法保留 `IBM Plex Sans/Mono` 字體 |
| **A4-06** | P1 | 四 | `vite.config.ts:23-49`、`index.html:4-15` | `manifest` 缺顯式 `id` 欄位；`index.html` 缺 `description` 與 iOS standalone meta 標籤 |
| **A4-07** | P2 | 四 | `src/hooks/appVersionController.ts:252-281` | Prompt 模式下僅於初次註冊或手動按鈕觸發檢查，缺少長駐分頁切回前景自動探測機制 |
| **A4-08** | P2 | 四 | `vite.config.ts:31-48` | `manifest.icons` 之 192/512 PNG 未顯式標註 `purpose: 'any'`（雖有預設值，顯式聲明更合規範） |
| **A4-09** | P2 | 四 | `PROJECT_STATE.md:205`、`docs/DECISIONS.md:15` vs `public/icons/` | 既有文件仍記載舊圖示檔名 `icon.svg`/`pwa-*.png`，實際資產已為 `app-icon-*.png`（本輪依規不動基準文檔） |
| **A4-10** | P2 | 四 | `vite.config.ts:15-56` | 未配置 `devOptions`，本機開發與預覽環境無法直接實測 Service Worker 註冊行為 |
| **A5-01** | P1 | 五 | `src/` 共 52 支 `> 500` 行檔案（前 6 大皆逾 2,180 行） | 核心畫布、專案/電子 Hook 與根殼層高度膨脹（最高 `plotLayout.ts` 3,714 行），變更衝擊半徑大 |
| **A5-02** | P1 | 五 | `src/App.tsx:1656,2046` | 嚴重 Prop Drilling：`InspectorPanel` 接收 **75 個 props**、`ProjectTreeSidebar` 接收 **47 個 props** |
| **A5-03** | P1 | 五 | `tests/`（57 檔、507 案例） | `src/project/handleStorage.ts`、`src/hooks/useEditorSession.ts`、`useSymmetryState.ts`、`useWorkspaceTabs.ts` 及全部 3D/電子 Modal 缺乏整合與並發容錯測試 |
| **A5-04** | P2 | 五 | `src/project/handleStorage.ts`、`projectStorage.ts`、`liveFolderSync.ts`、`zipReader.ts` 等 14 檔 | 瀏覽器 FSA/IDB/Blob/Clipboard 接觸點分散於 4 個分層，v1.1 導入 Tauri 前需抽離 `PlatformFS` 邊界 |
| **A5-05** | P2 | 五 | `src/hooks/` 10 個 Hooks | 跨 Hook 透過 `editorRef`、`liveRef`、`storageOptionsRef` 等 66 處 `useRef` 耦合協調，缺乏清晰狀態域邊界 |
| **A5-06** | P2 | 五 | `src/components/electronic/ElectronicControlSkeleton.tsx`（667L）與 `ElectronicWorkspaceSkeleton.tsx`（290L） | 共 957 行 M10 Phase 2 遺留骨架元件全庫零呼叫（僅由桶檔 re-export），併同 `electronic.phase3Notice` 滯留 |
| **A5-07** | P2 | 五 | `src/index.css:206-276` | `[data-touch-targets="true"]` 與 `@media (pointer: coarse)` 具完全重複之 35 行滑桿與關閉鈕樣式規則 |
| **A5-08** | P2 | 五 | `src/` 非 `core` 層共 83 個零跨檔呼叫之值 `export` | 多屬測試輔助常數、歷史 API 或已淘汰骨架元件（詳見附錄 6.2，本輪依 Q1 僅記帳不刪） |

---

## 1. 維度一：架構隔離與 M10.8 殘留檢查

### 1.1 無頭層依賴隔離矩陣（AST 全庫驗證結果）

以 TypeScript 編譯器 AST 掃描 `src/` 全部 155 支檔案之 `import` / `export` 聲明與頂層瀏覽器全域識別符參照，結果如下：

| 目錄 | 檔案數 | React | Three.js | DOM / WebGL | `node:*` | `moyo-wasm` | 審查結論 |
|---|:---:|:---:|:---:|:---:|:---:|:---:|---|
| `src/core/` | 8 | 0 | 0 | 0 | 0 | 0 | **完全合規（唯讀穩定）** |
| `src/editor/` | 6 | 0 | 0 | 0 | 0 | 0 | **完全合規** |
| `src/io/` | 9 | 0 | 0 | 0 | 0 | 0 | **完全合規** |
| `src/viewer/` | 13 | 0 | 0 | 0 | 0 | 0 | **完全合規** |
| `src/analysis/structure/` | 9 | 0 | 0 | 0 | 0 | 0 | **完全合規**（零 `viewer`/`i18n` 引用） |
| `src/analysis/electronic/` | 8 | 0 | 0 | 0 | 0 | 0 | **完全合規**（僅 `procarParser.ts:419` 使用標準 `setTimeout(0)` 讓步） |
| `src/project/` 核心模組 | 6 | 0 | 0 | 0 | 0 | 0 | **完全合規**（`zipReader.ts` 僅使用標準 Web Stream `DecompressionStream`） |
| `src/project/` 瀏覽器適配 3 檔 | 3 | 0 | 0 | 依規範豁免 | 0 | 0 | `projectStorage.ts`（`IDBDatabase`/`navigator.storage`）、`handleStorage.ts`（FSA）、`liveFolderSync.ts`（`window`/`document`/`FileSystemObserver`）均在 `AGENTS.md` §3.1 允許範圍內 |
| `src/symmetry/` | 4 | 0 | 0 | 0 | 0 | 唯一允許 | 僅 `src/symmetry/moyoAdapter.ts:18-19` 匯入 `@spglib/moyo-wasm` 與 `.wasm?url` |
| `src/renderer/` | 7 | 0 | 允許 | 允許 | 0 | 0 | **完全合規**（零 React 匯入） |
| `src/hooks/` | 13 | 允許 | 0 | 允許 | 0 | 0 | **發現層級倒置（見 A1-01）**：2 檔執行期匯入 `src/components/` |

### 1.2 具體發現條目

#### `[P1]` A1-01：`src/hooks/` 執行期反向匯入 `src/components/` 造成分層倒置與桶檔連帶耦合
- **精確位置**：
  - `src/hooks/useSymmetryState.ts:20`：`import { SYMMETRY_AUTO_ATOM_LIMIT } from '../components';`
  - `src/hooks/useEditorSession.ts:55-59`：`import { INITIAL_INFO_WARNINGS_GATE_STATE, reduceInfoWarningsGate, type InfoWarningsGateState } from '../components/warningBannerLogic';`
  - 另見型別匯入：`src/hooks/useViewportSettings.ts:18`（`import type { PickScreenPoint } from '../renderer';`）、`src/hooks/useWorkspaceTabs.ts:28`（`import type { ViewportCanvasHandle } from '../components';`）。
- **具體證據與影響**：`useSymmetryState.ts:20` 僅為取得常數 `SYMMETRY_AUTO_ATOM_LIMIT`（定義於 `SymmetryPanel.tsx`），卻匯入頂層桶檔 `../components`（`src/components/index.ts`），該桶檔透過 `export *` 串連全站 30 個 UI 元件（含所有 Modal 與電子結構畫布），形成 `hooks -> components/index.ts -> components -> hooks` 循環模組圖。此耦合會削弱未來 `React.lazy` 程式碼分割的邊界隔離，並違反單向分層依賴原則。
- **建議處置**：將 `SYMMETRY_AUTO_ATOM_LIMIT` 移至 `src/symmetry/types.ts` 或 `src/hooks/useSymmetryState.ts`，將 `warningBannerLogic.ts` 下沉至 `src/hooks/` 或 `src/editor/`，消除 `hooks` 對 `components` 的任何執行期依賴。

#### `[P1]` A1-02：`ViewportCanvas` 與 `App.tsx` 殘留 Tailwind `md:` 斷點，與 M10.8 `useDeviceProfile` 語意衝突
- **精確位置**：
  - `src/components/ViewportCanvas.tsx:370-371`：
    ```tsx
    : 'bottom-3 left-3 [transform:translate3d(0,calc(-1*var(--mobile-sheet-inset,0px)-var(--mobile-gizmo-toolbar-gap,48px)),0)] md:[transform:none]'
    } md:bottom-4 md:left-4`}
    ```
  - `src/App.tsx:1566-1572`：`warningOverlayTopClass` 使用 `top-28 md:top-[7.5rem]`、`top-16 md:top-[4.5rem]`、`top-2.5 md:top-3`、`top-14 md:top-16`。
  - `src/App.tsx:1730`：頂部浮動橫幅容器使用 `top-2.5 ... md:top-3`。
- **具體證據與影響**：依 ADR-49 與 ADR-50，電腦窄直立視窗（例如 `720×1280`，`inputProfile: 'fine'`、`deviceClass: 'desktop'`、`inspectorMode: 'overlay-drawer'`）不應套用行動底部抽屜偏移。然而 `ViewportCanvas.tsx:370` 在寬度 `< 768px` 時 `md:[transform:none]` 不會生效，導致桌面窄視窗中的左下角 `AxisGizmo` 被強制上移 `--mobile-gizmo-toolbar-gap`（預設 `48px`）並縮小邊距至 `bottom-3 left-3`，與 `useDeviceProfile` 決策脫節。
- **建議處置**：`ViewportCanvas.tsx:370-371` 應改由 `isBottomSheetMode`（透過 props 傳入）控制是否套用 `--mobile-sheet-inset` 位移，而非依賴 `md:` 寬度斷點。

#### `[P2]` A1-03：`EditorToolbar` 簡短標籤與 `useImeAnchor` 裝置偵測未完全匯流至 `useDeviceProfile`
- **精確位置**：
  - `src/components/EditorToolbar.tsx:516-517, 527-528, 564-565, 576-577`：4 組按鈕標籤使用 `hidden md:inline` 與 `md:hidden` 切換完整／簡短字樣。
  - `src/motion/useImeAnchor.ts:64-76`：`detectTouchMobileDevice()` 直接執行 `window.matchMedia('(pointer: coarse)').matches` 與 `navigator.maxTouchPoints > 0 && window.innerWidth < 1024`。
- **具體證據與影響**：`EditorToolbar` 僅影響純文字長短，不造成面板顯隱衝突，故列為 `P2`；但 `useImeAnchor.ts:64-76` 與 `deviceProfile.ts` 並存兩套觸控裝置判定規則，在觸控筆電（`maxTouchPoints > 0` 且視窗寬 `< 1024px`）上可能誤啟行動 IME 補償。
- **建議處置**：v1.1 可將 `useImeAnchor` 改為接收 `deviceClass === 'phone' || inputProfile === 'touch'` 能力旗標。

#### `[P2]` A1-04：遺留未用之 `ElectronicControlSkeleton.tsx` 仍含大量衝突 `md:` 顯隱類別
- **精確位置**：`src/components/electronic/ElectronicControlSkeleton.tsx:476`（`hidden ... md:flex`）、`:492`（`md:hidden`）、`:512`（`md:hidden`）、`:536`（`md:hidden`）。
- **具體證據與影響**：該元件為 M10 Phase 2 過渡骨架，目前已無任何呼叫端（僅由 `src/components/electronic/index.ts:2` 匯出），但在靜態掃描中持續出現舊版 `md:` 顯隱樣式，容易誤導後續維護者。因屬 `export` 符號，本輪依 Q1 不刪除。

#### `[P2]` A1-05：程式碼註解含 `accept=` 字樣導致設計系統靜態紅線正則誤報
- **精確位置**：
  - `src/components/electronic/ElectronicControlPanel.tsx:936`
  - `src/components/electronic/ElectronicControlSkeleton.tsx:166`
  - `src/components/electronic/ElectronicPlotCanvas.tsx:1605, 2599`
  - `src/components/electronic/ElectronicWorkspaceSkeleton.tsx:106`
- **具體證據與影響**：全站實際 `<input type="file">` 均嚴格維持 **0 個 `accept=` 屬性**（完全符合 ADR-02 與 ADR-43），惟上述 5 處註解寫有 `zero accept=`，若直接執行 `docs/DESIGN_SYSTEM.md` §3 的 `Select-String -Pattern 'accept='` 會命中這 5 行註解。
- **建議處置**：第二層覆核拍板後，可將註解改寫為 `zero file-type filter attribute` 或將掃描正則收斂為 `<input[^>]*\baccept=`。

---

## 2. 維度二：型別安全、非同步容錯與資源清理

### 2.1 型別安全全景統計（AST 全掃描）

- **顯式 `any` 關鍵字**：**0 處**（全庫 `src/` 嚴格合規）
- **`as any` 轉型**：**0 處**
- **`@ts-ignore` / `@ts-expect-error` / `@ts-nocheck`**：**0 處**
- **`eslint-disable` 指令**：**1 處**（`src/hooks/useViewportSettings.ts:689`）
- **雙重斷言 `as unknown as`**：**6 處**（全數集中於 `src/project/` 瀏覽器實驗性 API 橋接）
- **非空斷言 `!`**：共 **515 處**（其中約 445 處為 `for` 迴圈內已檢查邊界之陣列索引存取，另有約 70 處屬物件屬性、陣列尾端或函式回傳之非空斷言，以下列出高風險者）

### 2.2 具體發現條目

#### `[P1]` A2-01：`useStructureAnalysis` 載入外部專案基準 `.then()` 缺少 `.catch()`，失敗時造成 Loading 永久鎖死
- **精確位置**：`src/hooks/useStructureAnalysis.ts:775-790`
- **具體證據**：
  ```ts
  void loadProjectNodeStructure(externalRequestNodeId, externalRequestFilePath).then(
    (result) => {
      if (seq !== loadSeqRef.current) return;
      setIsLoadingReference(false);
      ...
    },
  );
  ```
- **影響**：若 `loadProjectNodeStructure` 因未預期執行期錯誤（例如 `IndexedDB` 異常或外部傳入實作拋錯）而 reject，`.then()` 不會執行，導致 `isLoadingReference` 永久停留在 `true` 並觸發瀏覽器 `unhandledrejection`。
- **建議處置**：補上 `.catch((err) => { if (seq === loadSeqRef.current) { setIsLoadingReference(false); setReferenceLoadError(...); } })`。

#### `[P1]` A2-02：`ImportModal` 原生檔案／目錄選取器 Promise 鏈缺少 `.catch()`
- **精確位置**：`src/components/ImportModal.tsx:261-263`、`src/components/ImportModal.tsx:273-275`
- **具體證據**：
  ```ts
  void onPickProjectDirectoryHandle().then((ok) => {
    if (ok) onClose();
  });
  ```
  與 `onPickProjectZipHandle().then(...)` 皆未掛載 `.catch()`。
- **影響**：目前實作依賴呼叫端（`App.tsx`）內部自行攔截例外，一旦選取器權限例外或回呼邏輯出現未捕獲異常，將冒泡為 Unhandled Promise Rejection。

#### `[P1]` A2-03：`ExportModal` 與 `VectorOverlaySection` 複製提示 `setTimeout` 缺 ref 管理與卸載清理
- **精確位置**：
  - `src/components/ExportModal.tsx:340`：`window.setTimeout(() => setCopied(false), 1800);`
  - `src/components/VectorOverlaySection.tsx:166`：`window.setTimeout(() => setCopiedMagmom(false), 1800);`
- **具體證據與影響**：相較之下，`AnalysisPanel.tsx:375`、`BatchAnalysisModal.tsx:191` 與 `ElectronicControlPanel.tsx:401` 皆以 `copyTimerRef` 記錄 timer 並於重複點擊前與 `useEffect` 卸載時呼叫 `clearTimeout`。`ExportModal` 與 `VectorOverlaySection` 連續點擊複製兩次時，第一次計時器會在 1.8 秒提前把第二次的「已複製」狀態提早重置，且元件卸載後計時器不會被取消。
- **備註確認**：`SnapshotModal.tsx:191` 與 `ElectronicExportModal.tsx:54` 的 `setTimeout(() => URL.revokeObjectURL(url), ...)` 屬刻意延遲釋放剛觸發下載的 Blob URL（防止 Safari/Chromium 取消下載），屬預期設計，無需清掉下載前釋放。

#### `[P1]` A2-04：背景 IndexedDB 寫入以 `void fn()` 靜默執行且缺乏可觀測降級回報
- **精確位置**：
  - `src/hooks/useProjectWorkspace.ts:773`（`void invalidateElectronicCacheByPaths(...)`）
  - `src/hooks/useProjectWorkspace.ts:783, 1004, 2344`（`void updatePersistedProjectUiState(...)`）
  - `src/hooks/useProjectWorkspace.ts:1854`（`void cacheSingleProjectFile(...)`）
  - `src/hooks/useElectronicWorkspace.ts:1409`（`void saveElectronicCacheEntry(...)`）
- **具體證據與影響**：雖然 `projectStorage.ts` 內部大多有 `try/catch`，但對呼叫端完全隱去回傳值與異常通道。特別在 `useProjectWorkspace.ts:773`（磁碟檔案變更後清除過期電子快取）若因 IndexedDB 交易被瀏覽器背景中止（`AbortError`）而失敗，使用者無從得知舊電子快取未失效，後續切入能帶視圖可能持續命中陳舊二進位快取。
- **建議處置**：於背景快取失效失敗時至少記錄記憶體失效集合或附帶 `.catch()` 安全兜底，確保不會在瀏覽器異常下產生未攔截 rejection 或陳舊快取命中。

#### `[P1]` A2-05：多處高風險非空斷言（`!`）依賴遠距不變式，對異常輸入或重構具崩潰風險
- **精確位置**：
  - `src/io/cifParser.ts:703`（`block.tags.get(tag)!`）與 `:758`（`findAtomSiteLoop(block)!`）
  - `src/project/liveFolderSync.ts:890`（`this.observerHost!.FileSystemObserver!`）與 `:1259`（`nextIndex: this.currentIndex!`）
  - `src/analysis/electronic/plotLayout.ts:2561, 2566, 2608, 3189, 3194`（雙重非空斷言 `options.dataCache!.totalUpSmeared!`、`data.dataCache!.totalUpSmeared!`）
  - `src/project/electronicGrouping.ts:1173-1175`（`override.bandNodeId!` / `dosNodeId!` / `fermiNodeId!`）與 `:1394, 1401`（`ancestor!.node.id`）
  - `src/components/AnalysisPanel.tsx:1290`（`octahedral.tiltRemoteHost!.meanTiltDeg`）
- **具體證據與影響**：與單純迴圈索引 `arr[i]!` 不同，上述斷言跨越多個條件分支或函式邊界（例如 `plotLayout.ts:2561` 同時斷言 `dataCache` 與 `totalUpSmeared` 非空、`liveFolderSync.ts:1259` 假設 `this.currentIndex` 已初始化）。一旦後續條件重構或遇非典型外部檔案，將直接拋出 `Cannot read properties of null/undefined`。
- **建議處置**：逐步以區域變數型別窄化（`const cache = options.dataCache; if (cache?.totalUpSmeared)`）取代非空斷言。

#### `[P2]` A2-06：全庫 6 處 `as unknown as` 集中於瀏覽器實驗性 API 橋接
- **精確位置**：
  - `src/project/handleStorage.ts:191`：`globalThis as unknown as FileSystemPickerHost`
  - `src/project/liveFolderSync.ts:219, 222, 233, 244`：`self`/`globalThis`/`window`/`document` 轉為自訂極簡介面
  - `src/project/zipReader.ts:672`：`new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>`
- **具體證據與影響**：均屬標準 TypeScript DOM lib 尚未收錄 `FileSystemObserver` / `showDirectoryPicker` 或 `DecompressionStream` 泛型差異之必要橋接，且均有執行期屬性探測保護；建議在 v1.1 導入平台抽象層時集中收斂至單一 `src/platform/webTypes.ts` 檔案。

#### `[P2]` A2-07：`useViewportSettings.ts:689` 為全庫唯一 `eslint-disable-next-line react-hooks/exhaustive-deps`
- **精確位置**：`src/hooks/useViewportSettings.ts:687-691`
- **具體證據與影響**：為實現 Tier 2 `useMemo` 隔離（改晶面顏色不重切多邊形），刻意僅監聽 `latticePlaneGeoKey` 而透過 `latticePlaneRulesRef.current` 讀取規則。目前運作正確，但若未來 `buildLatticePlanes` 讀取了未納入 `latticePlaneGeoKey` 的幾何欄位，將出現靜默陳舊計算且無靜態檢查告警。

#### `[P2]` A2-08：`appVersionController` 單例監聽器於應用卸載期未綁定 `dispose()`
- **精確位置**：`src/hooks/appVersionController.ts:182, 210, 249, 379-385, 403`
- **具體證據與影響**：`watchInstallingWorker` 與 `attachRegistration` 雖已正確實作 `detachInstallingListener` / `detachRegistrationListener`（在更換 worker 或呼叫 `dispose()` 時解除監聽），但模組匯出之單例 `appVersionController`（`:403`）為全頁面常駐生命週期，若在微前端或多實例測試環境重用需顯式呼叫 `dispose()`；現有實作於 SPA 單頁情境不造成實際洩漏。

### 2.3 WebGL 與手勢資源清理複核結果（確認合格）
- **`CrystalViewport.ts:2353-2444`**：`dispose()` 完整成對取消 `cancelAnimationFrame`、`resizeObserver.disconnect()`、全部 10 組 DOM/`window`/`document`/`OrbitControls` 事件監聽，並釋放所有 `InstancedMesh`、子圖層（`PolyhedraLayer`、`LatticePlaneLayer`、`VectorFieldLayer`）、共用基礎幾何／材質、`toonGradientTexture`、`envRenderTarget` 與 `WebGLRenderer`。
- **`src/motion/` 全部 Hooks**：`useTactilePress`、`useLiquidIndicator`、`useExpandingTabs`、`useMagneticSheet`、`useSwipeDismissDrawer`、`useModalMotion`、`useImeAnchor` 皆於 `useEffect` cleanup 完整取消 `requestAnimationFrame`、解除 `ResizeObserver` 與指標監聽。

---

## 3. 維度三：效能與建置分包剖析

### 3.1 `vite build` 雙路徑實測分包體積剖析

實測環境：Vite `6.4.6`、`vite-plugin-pwa` `0.21.2`（1,750 個模組轉換）。

| 輸出產物 | 預設 `/` 原始體積 | 預設 `/` gzip | `/cell-studio/` 原始體積 | `/cell-studio/` gzip | 載入時機與說明 |
|---|---:|---:|---:|---:|---|
| `assets/index-*.js` | **1,852.40 kB** | **453.13 kB** | **1,852.48 kB** | **453.15 kB** | **首屏同步載入（超過 Vite 500 kB 警示閾值 3.7×）** |
| `assets/ViewportCanvas-*.js` | 585.55 kB | 147.20 kB | 585.55 kB | 147.20 kB | `React.lazy` 動態分包（含 Three.js），但因預設視圖為 `3D`，首屏即刻觸發載入 |
| `assets/moyo_wasm_bg-*.wasm` | 772.16 kB | 291.24 kB | 772.16 kB | 291.24 kB | 延遲至首次對稱性計算才 `fetch`；Workbox 預快取以支援離線 |
| `assets/index-*.css` | 70.46 kB | 11.76 kB | 70.46 kB | 11.76 kB | 首屏同步載入（Tailwind v4 編譯樣式） |
| `assets/workbox-window.prod.es5-*.js` | 5.75 kB | 2.36 kB | 5.75 kB | 2.36 kB | 註冊 SW 時載入 |
| `index.html` + `manifest.webmanifest` | 1.66 kB | ~0.80 kB | 1.74 kB | ~0.80 kB | 首屏入口 |
| **首屏同步＋立即啟動 JS+CSS 合計** | **2,508.41 kB** | **612.09 kB** | **2,508.49 kB** | **612.11 kB** | 行動端 4G / 冷啟動解析成本偏高 |

### 3.2 具體發現條目

#### `[P1]` A3-01：單一首屏入口包 `index-*.js` 膨脹至 1.85 MB，全站僅 1 處動態分包
- **精確位置**：`src/App.tsx:27-55`、`src/App.tsx:101-103`、`src/components/index.ts:1-30`
- **具體證據**：全庫僅 `src/App.tsx:102` 對 `ViewportCanvas` 使用 `React.lazy(() => import(...))`。其餘全部重型非首屏功能皆透過靜態桶檔匯入同步打入 `index-*.js`：
  1. 完整「能帶與 DOS」工作區（`ElectronicPlotCanvas.tsx` 3,050L + `ElectronicControlPanel.tsx` 2,181L + `ElectronicExportModal.tsx` + `plotLayout.ts` 3,714L + 電子檔解析器群 + `useElectronicWorkspace.ts` 2,371L，合計原始碼逾 650 KB）。
  2. 全部 10 個對話框（`BatchAnalysisModal` 793L、`ExportModal` 870L、`ImportModal` 761L、`SlabBuilderModal` 538L、`SnapshotModal`、`SupercellModal`、`BatchSelectModal`、`AddAtomModal`、`ShortcutsModal`、`ElectronicExportModal`）。
  3. 完整 CIF / XYZ / Project Archive 解析與寫出器（`src/io/` 70 KB）。
  4. 定量結構分析報表與批次基準計算（`src/analysis/structure/`）。
- **影響**：首次開啟 3D 頁面時，瀏覽器必須先下載、解析並編譯 1.85 MB 主包（含完全尚未切入的能帶繪圖引擎與全部 Modal），大幅拉長中低階手機首次可互動時間（TTI），且每次調整電子圖表程式碼都會令 3D 使用者的主包快取全數失效。
- **建議處置**：對 `ElectronicPlotCanvas`、`ElectronicControlPanel`、`BatchAnalysisModal`、`ExportModal`、`SlabBuilderModal`、`SnapshotModal`、`ElectronicExportModal` 導入 `React.lazy`（拆出獨立 `electronic`、`modals` chunks），並在 `vite.config.ts` 設定 `build.rollupOptions.output.manualChunks` 拆分 `react-vendor` 與 `three-vendor`。

#### `[P1]` A3-02：`@spglib/moyo-wasm` JS 膠水層隨 `useSymmetryState` 靜態打入主入口
- **精確位置**：`src/hooks/useSymmetryState.ts:15`、`src/symmetry/moyoAdapter.ts:18-19`
- **具體證據與影響**：檢驗打包後 `dist/assets/index-*.js` 確認包含 `moyo_wasm_bg` 與 `analyze_cell` 綁定代碼。雖 `.wasm` 本體（772 KB）採延遲 `fetch`，但 WASM JS 膠水與整個 `src/symmetry/` 模組仍同步進入首屏主包。
- **建議處置**：將 `moyoAdapter.ts` 內的 `@spglib/moyo-wasm` 改為 `await import('@spglib/moyo-wasm')` 動態載入，使其獨立拆為按需 chunk。

#### `[P1]` A3-03：7 個重型自訂 Hook 回傳未 memoize 物件且 `App.tsx` 傳遞內聯閉包，直接架空 `React.memo`
- **精確位置**：
  - `src/hooks/useElectronicWorkspace.ts:2323`（每次 render 回傳全新物件 `{ ... }`）
  - `src/hooks/useProjectWorkspace.ts:2411`、`src/hooks/useViewportSettings.ts:1205`、`src/hooks/useEditorSession.ts:876`、`src/hooks/useStructureAnalysis.ts:1072`、`src/hooks/useWorkspaceTabs.ts:690`、`src/hooks/useSymmetryState.ts:324`
  - `src/App.tsx:1998-2015`（將未 memoize 的 `electronicWorkspace` 傳給 `memo` 元件 `ElectronicPlotCanvas`）
  - `src/App.tsx:2127-2143`（`ElectronicControlPanel` 雖以 `React.memo` 包覆於 `:267`，但 `App.tsx:2128` 傳入未穩定之 `workspace={electronicWorkspace}` 且 `:2137` 傳入內聯 `onCloseOverlay={() => setOverlayInspectorOpen(false)}`）
- **具體證據與影響**：`ElectronicPlotCanvas`（3,050 行）與 `ElectronicControlPanel`（2,181 行）刻意包裹 `React.memo` 意圖避免不相關狀態重繪，但只要 `App.tsx` 任何狀態變動（例如彈出提示淡出、切換 3D 選取、開啟側欄或對話框），`electronicWorkspace` 與內聯 callback 每次皆為新參照，導致兩個超大型元件每次都被迫全量重渲染。
- **建議處置**：將核心 workspace Hooks 的回傳物件以 `useMemo` 穩定化（或拆分為「資料快照」與「穩定 actions 物件」），並以 `useCallback` 穩定 `App.tsx:2137` 等傳遞給 `memo` 子元件之回呼。

#### `[P1]` A3-04：`App.tsx` 熱路徑超過 40 處內聯事件函式與 `ElectronicControlPanel` 每次渲染重配選項陣列
- **精確位置**：
  - `src/App.tsx:1610, 1673, 1679, 1684, 1687, 1690, 1693, 1710, 1713, 1716, 1719, 1952, 1971, 1975, 2029, 2058, 2086, 2091, 2098, 2137, 2248` 等共 40+ 處內聯箭頭函式。
  - `src/components/electronic/ElectronicControlPanel.tsx:616-640`：`fermiOptions`、`dosOrientationOptions`、`aspectRatioOptions`、`spinDisplayOptions` 每次渲染皆新建陣列傳入 `SegmentedControl`（其內部 `useLiquidIndicator` 需重跑佈局量測）。
- **影響**：在滑桿拖曳、選取原子或快速切換頁籤時，引發大量非必要子元件重渲染與 GC 分配。

#### `[P2]` A3-05：雙語完整字典（`en.ts` + `zh-TW.ts`）同步打入主入口
- **精確位置**：`src/i18n/I18nContext.tsx`、`src/i18n/en.ts`（1,310 行）、`src/i18n/zh-TW.ts`（1,294 行）
- **具體證據與影響**：兩套完整語系表合計 ~141 KB 原始碼皆靜態匯入主包，使用者於單一語系下仍必須下載另一套字典。目前對 gzip 體積影響約 22–28 KB，屬可於 v1.1 延遲載入之次要優化。

#### `[P2]` A3-06：3D 側欄與分析面板缺乏元件邊界 `React.memo` 隔離
- **精確位置**：`src/components/ProjectTreeSidebar.tsx`（1,459L）、`src/components/AnalysisPanel.tsx`（1,437L）、`src/components/InspectorPanel.tsx`（1,126L）
- **具體證據與影響**：全站僅 5 個電子工作區子元件使用 `React.memo`；3D 檢視與分析側欄完全未使用 `memo`，當 `App.tsx` 更新通知橫幅或計時狀態時，整個專案樹清單與分析公式表格都會重走 React reconciliation。

---

## 4. 維度四：PWA 離線與部署健檢

### 4.1 預設 `/` 與 GitHub Pages `/cell-studio/` 雙路徑實測核對表

| 檢核項目 | 預設建置（`VITE_BASE_PATH=/`） | 子路徑建置（`VITE_BASE_PATH=/cell-studio/`） | 核對結果 |
|---|---|---|---|
| `dist/index.html` script/css/manifest 路徑 | `/assets/index-*.js`、`/manifest.webmanifest` | `/cell-studio/assets/index-*.js`、`/cell-studio/manifest.webmanifest` | **正常** |
| `dist/index.html` `%BASE_URL%` 圖示展開 | `/icons/app-icon-192x192.png` | `/cell-studio/icons/app-icon-192x192.png` | **正常** |
| `dist/manifest.webmanifest` `start_url` / `scope` | `"/"` / `"/"` | `"/cell-studio/"` / `"/cell-studio/"` | **正常** |
| `dist/manifest.webmanifest` `icons` 路徑 | 相對路徑 `icons/app-icon-*.png`（相對於 manifest URL 自動解析為正確子路徑） | 同左（於 `/cell-studio/manifest.webmanifest` 解析至 `/cell-studio/icons/...`） | **正常** |
| `dist/manifest.webmanifest` `id` 欄位 | **缺漏** | **缺漏** | **見 A4-06（P1）** |
| `dist/sw.js` `NavigationRoute` | `createHandlerBoundToURL("index.html")`（相對 scope 解析） | 同左（於 `/cell-studio/sw.js` scope 內正確解析） | **正常** |
| `dist/sw.js` `.wasm` 離線預快取 | `assets/moyo_wasm_bg-BXmRUaB7.wasm`（772.16 kB）已收錄 | 同左，已收錄 | **正常** |
| `maximumFileSizeToCacheInBytes` 餘量 | 設定 `5 MiB`（5,242,880 B），最大檔 `index-*.js` 為 1.85 MB（佔用 35.3%） | 同左 | **安全（餘量充足）** |
| `dist/sw.js` 預快取條目去重 | **13 筆（3 組 PNG 圖示重複出現 2 次，3704.78 KiB）** | **13 筆（3 組 PNG 圖示重複出現 2 次，3704.91 KiB）** | **見 A4-01（P1）** |
| 離線字型策略（Google Fonts） | 無 `runtimeCaching`（離線退回系統字體） | 同左 | **見 A4-05（P1）** |

### 4.2 具體發現條目

#### `[P1]` A4-01：`includeAssets` 與 `workbox.globPatterns` 重疊，導致 3 張 PWA 圖示在 `sw.js` 重複預快取
- **精確位置**：`vite.config.ts:18-22` 與 `vite.config.ts:52-55`
- **具體證據**：實測產出之 `dist/sw.js` 內 `precacheAndRoute([...])` 包含 13 筆條目，其中 `icons/app-icon-192x192.png`（41.8 KB）、`icons/app-icon-512x512.png`（278.8 KB）與 `icons/app-icon-maskable-512x512.png`（185.6 KB）**各自重複出現兩次**（一次來自 `globPatterns` 掃描 `dist/**/*.png`，一次來自 `includeAssets` 再次注入）。
- **影響**：預快取清單虛增約 **506 KiB**（由 ~3,198 KiB 膨脹為 3,704.91 KiB），並在 Workbox 啟動比對時造成冗餘條目處理。
- **建議處置**：移除 `includeAssets` 中已涵蓋於 `globPatterns` (`png`) 的三項路徑（或改將 `png` 從 `globPatterns` 移除而由 `includeAssets` 單一控管）。

#### `[P1]` A4-02：`appVersionController.ts:346` 存在死三元條件式，線上檢查失敗被一律誤報為 `'offline'`
- **精確位置**：`src/hooks/appVersionController.ts:345-352`
- **具體證據**：
  ```ts
  } catch {
    const nextStatus: AppUpdateStatus = env.isOnline() ? 'offline' : 'offline';
    setSnapshot({
      status: nextStatus,
      lastCheckedAt: env.now(),
    });
    return nextStatus;
  }
  ```
- **影響**：當使用者處於連線狀態，但 `registration.update()` 因 GitHub Pages 暫時 5xx、SW 腳本語法錯誤、憑證異常或企業防火牆攔截而拋錯時，介面仍回報「目前離線（offline）」，誤導使用者排錯。
- **建議處置**：新增 `'error'`（或區分 `'offline'` 與 `'check-failed'`）狀態與對應雙語提示，或修正三元分支語意。

#### `[P1]` A4-03：`appVersionController.applyUpdate()` 回退路徑於 `SKIP_WAITING` 後同步呼叫 `reloadPage()` 具競態風險
- **精確位置**：`src/hooks/appVersionController.ts:360-369`
- **具體證據**：
  ```ts
  if (registration?.waiting?.postMessage) {
    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    env.reloadPage();
    return;
  }
  ```
- **影響**：正常由 `registerSW` 取得之 `updateSwFn(true)` 會透過 `workbox-window` 監聽 `controlling` 事件再重載；但若落入上述回退分支（例如 `init()` 尚未賦值或外部環境直連 `registration`），`postMessage` 為非同步 IPC，緊接著同步執行 `window.location.reload()` 極可能在舊 Service Worker 尚未交接前重載完成，導致頁面仍載入舊版快取並使橫幅再度彈出。
- **建議處置**：回退路徑應監聽一次性的 `navigator.serviceWorker.addEventListener('controllerchange', ...)`（搭配逾時保護）再執行 `reloadPage()`。

#### `[P1]` A4-04：點擊「立即更新」未主動提示未儲存編輯（`anyTabDirty`）
- **精確位置**：`src/App.tsx:1766-1777`、`src/App.tsx:2321-2323`、`src/hooks/appVersionController.ts:355-373`
- **具體證據與影響**：使用者在 3D 編輯器有尚未匯出之修改（`anyTabDirty === true`）時，點擊頂部橫幅或 `ShortcutsModal` 的「立即更新」會直接觸發 `updateSwFn(true)` 重載頁面；雖會觸發瀏覽器原生 `beforeunload` 阻擋，但若使用者於原生對話框按「取消」，`isApplyingUpdate` 會停留在 `true`（按鈕永遠鎖死為「更新中...」且不會還原為 `false`！）。
- **建議處置**：在呼叫 `applyUpdate()` 前先檢核 `anyTabDirty` 並以應用程式自有 `ModalShell` 確認；同時於 `applyUpdate()` 加上逾時復歸 `isApplyingUpdate: false` 以防 `beforeunload` 被取消後按鈕永久鎖死。

#### `[P1]` A4-05：離線狀態下 Google Fonts 缺乏 Workbox `runtimeCaching` 快取策略
- **精確位置**：`index.html:9-14`、`vite.config.ts:52-56`
- **具體證據與影響**：`index.html` 從 `fonts.googleapis.com` 與 `fonts.gstatic.com` 載入 `IBM Plex Sans` 與 `IBM Plex Mono`，而 `vite.config.ts` 的 `workbox` 設定未配置 `runtimeCaching`（如 `CacheFirst`）。離線開啟 PWA 時字型請求直接失敗，全站排版與等寬數值退回系統預設字體。
- **建議處置**：於 `vite.config.ts` 的 `workbox.runtimeCaching` 加入 `fonts.googleapis.com`（`StaleWhileRevalidate`）與 `fonts.gstatic.com`（`CacheFirst`，上限 10–20 筆、`statuses: [0, 200]`）。

#### `[P1]` A4-06：`manifest` 缺顯式 `id` 欄位，`index.html` 缺 `description` 與 iOS Safari Standalone Meta
- **精確位置**：`vite.config.ts:23-49`、`index.html:4-15`
- **具體證據與影響**：
  1. `dist/manifest.webmanifest` 未定義 `id`（建議設為 `id: base`），Chromium DevTools 審查會提醒建議提供明確 `id` 以鎖定安裝身分。
  2. `index.html` 缺少 `<meta name="description" ...>`、`<meta name="mobile-web-app-capable" content="yes" />`、`<meta name="apple-mobile-web-app-capable" content="yes" />`、`<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />` 與 `<meta name="apple-mobile-web-app-title" content="CellStudio" />`，影響 iOS Safari 加入主畫面之狀態列與名稱體驗。

#### `[P2]` A4-07：長駐 PWA 分頁缺乏前景切回自動探測更新機制
- **精確位置**：`src/hooks/appVersionController.ts:252-281`
- **具體證據與影響**：桌面與平板使用者常將 PWA 長期常駐開啟多日；目前僅在首次載入註冊 SW 或手動開啟 `?` 視窗點「檢查更新」時呼叫 `reg.update()`，建議 v1.1 搭配 `visibilitychange` 節流（例如 `>= 60` 分鐘）靜默呼叫 `reg.update()`。

#### `[P2]` A4-08：`manifest.icons` 192/512 標準圖示未顯式標記 `purpose: 'any'`
- **精確位置**：`vite.config.ts:31-48`
- **具體證據與影響**：目前 maskable 圖示已正確獨立設定 `purpose: 'maskable'`，另兩張圖示雖預設即為 `'any'`，顯式寫出 `purpose: 'any'` 可提升跨平台清單驗證器相容性。

#### `[P2]` A4-09：既有文檔圖示檔名紀錄與實際 `public/icons/` 資產不一致
- **精確位置**：`PROJECT_STATE.md:205`（記載 `icon.svg, pwa-192x192.png, pwa-512x512.png, pwa-maskable-512x512.png`）、`docs/DECISIONS.md:15`（記載 `%BASE_URL%icons/icon.svg`）對比實際 `public/icons/`（`app-icon-192x192.png`、`app-icon-512x512.png`、`app-icon-maskable-512x512.png`）。
- **影響**：純文檔漂移（實際 `index.html` 與 `vite.config.ts` 路徑彼此完全一致且圖示皆存在），留待下一次基準文檔同步回合一併修正。

#### `[P2]` A4-10：`vite.config.ts` 未設定 `devOptions`
- **精確位置**：`vite.config.ts:15-56`
- **具體證據與影響**：開發伺服器（`npm run dev`）不啟動 SW，導致開發期 `ShortcutsModal` 的更新檢查固定回報 `unsupported`；僅透過 `npm run build && npm run preview` 才能實測 SW 更新。若需在開發期測試可選擇性加環境變數開關 `devOptions.enabled`。

---

## 5. 維度五：面向 v1.1+ 之可維護性與架構盤點

### 5.1 全數超過 500 行之檔案盤點（共 52 支）與拆解藍圖

依行數由高至低列出全庫 **52 支 `> 500` 行**原始碼檔案，並依重構急迫度標註 `T1（高優先拆分）`、`T2（中優先拆分）`、`T3（資料表／高內聚演算法，低優先）`：

| # | 行數 | 檔案路徑 | 等級 | 主要職責過載與建議切分點 |
|---:|---:|---|:---:|---|
| 1 | 3,714 | `src/analysis/electronic/plotLayout.ts` | T1 | 同時承載座標數學、能帶/Colorline/Fatband 幾何、DOS 展寬與曲線、軸刻度與 HUD 查詢、SVG XML 字串序列化；建議拆為 `plotGeometry.ts`、`bandSeriesLayout.ts`、`dosSeriesLayout.ts`、`svgSerializer.ts`、`plotHitTest.ts` |
| 2 | 3,050 | `src/components/electronic/ElectronicPlotCanvas.tsx` | T1 | 混合空態/專案快選、進度頂列、SVG 互動畫布、指標/觸控/手寫筆/放大鏡狀態機、行動抽屜 WAAPI FLIP 管線；建議拆出 `usePlotPointerLoupe.ts`、`usePlotMobileFlip.ts`、`ElectronicEmptyState.tsx`、`ElectronicPlotToolbar.tsx` |
| 3 | 2,467 | `src/hooks/useProjectWorkspace.ts` | T1 | 混合 ZIP/資料夾/原生句柄匯入、IndexedDB 還原、按需讀取＋read-through 快取、動態監看器橋接、專案 UI 選取/展開/基準狀態；建議拆出 `useProjectImport.ts`、`useProjectFileReader.ts`、`useProjectLiveSync.ts` |
| 4 | 2,449 | `src/renderer/CrystalViewport.ts` | T1 | 單一類別包辦渲染器生命週期、PMREM 環境光照、四種材質建構、原子/鍵結/高光 InstancedMesh、指標多指拾取狀態機、離屏高解析截圖合成；建議拆出 `ViewportMaterials.ts`、`ViewportPointerController.ts`、`ViewportSnapshotExporter.ts` |
| 5 | 2,429 | `src/App.tsx` | T1 | 根組合殼層同時持有 10+ Modal 開關、雙視圖路由、專案與能帶聯動事件、75-prop 轉發與全站通知協調；建議導入 Context（`WorkspaceUiContext`）並抽離 `MainWorkspaceModals.tsx`、`WorkspaceBannerStack.tsx` |
| 6 | 2,371 | `src/hooks/useElectronicWorkspace.ts` | T1 | 同時管理散檔增量補拖、專案群組配對讀取、二進位快取讀寫、串流取消進度、M9.5 色盤通道同步、繪圖設定與 `localStorage` 持久化；建議拆為 `electronicPrefs.ts`、`useElectronicLoader.ts`、`useElectronicChannels.ts` |
| 7 | 2,181 | `src/components/electronic/ElectronicControlPanel.tsx` | T1 | 承載 4 種佈局外殼（docked/overlay/landscape/bottom-sheet）＋資料來源/手動配對/費米帶隙/版面滑桿/軌域通道 5 大表單區段；建議比照 `InspectorPanel` 拆分 `ElectronicControlShell.tsx` 與各區段子元件 |
| 8 | 1,716 | `src/project/projectStorage.ts` | T1 | 混雜 IDB v1/v2 schema 遷移、`meta`/`files`/`handles`/`electronic_cache` 四組 CRUD 與 30/80 MB + 25% LRU 配額引擎；建議依 Object Store 拆為 `idbCore.ts`、`structureFileCache.ts`、`electronicBinaryCache.ts`、`quotaLru.ts` |
| 9 | 1,532 | `src/project/electronicGrouping.ts` | T2 | 階段分類、樹狀掃描聚類、多變體回退配對、無碰撞命名、手動覆寫與雙向結構互跳；可拆分為 `stageClassifier.ts`、`groupMatcher.ts`、`groupNavigation.ts` |
| 10 | 1,459 | `src/components/ProjectTreeSidebar.tsx` | T1 | 同時承載 2 種佈局外殼（docked/overlay-drawer）、連線/同步工具列、結構樹遞迴渲染與電子群組清單視圖；建議拆出 `ProjectSyncBanner.tsx`、`ProjectTreeNodeRow.tsx`、`ElectronicGroupList.tsx` |
| 11 | 1,437 | `src/components/AnalysisPanel.tsx` | T2 | 內含 6 大科學儀表分區與內部輔助子元件（`DisclosureButton`、`FormulaStepsDisclosure`、`DecimalDraftInput`、`PairGroupTable`）；建議將 6 區拆至 `src/components/analysis/` |
| 12 | 1,346* | `src/i18n/en.ts` | T3 | 英文語系字典（清理 36 孤兒鍵後為 1,309 行）；v1.1 可依模組拆 namespace 並延遲載入 |
| 13 | 1,330* | `src/i18n/zh-TW.ts` | T3 | 繁中語系字典（清理 36 孤兒鍵後為 1,293 行）；同上 |
| 14 | 1,319 | `src/project/liveFolderSync.ts` | T2 | 同時包含快照 Diff 純函式、檔案指紋探測與 `ProjectFolderWatcher` 雙引擎狀態機；建議拆出 `snapshotDiff.ts`（純無頭）與 `folderWatcher.ts`（瀏覽器適配） |
| 15 | 1,254 | `src/hooks/useViewportSettings.ts` | T2 | 同時包含純狀態機（`applyDisplayStyleTransition`、配色層疊）、`localStorage` 讀寫與三層 `useMemo` Hook；建議將純函式抽出 `viewportSettingsLogic.ts` |
| 16 | 1,126 | `src/components/InspectorPanel.tsx` | T1 | 承載 4 態外殼＋75 個透傳 Props（詳見 5.1.1）；建議抽離 `InspectorShell.tsx` 並改用分域 Props 物件或 Context |
| 17 | 1,113 | `src/project/projectScanner.ts` | T2 | 混合純路徑規則掃描（`scanProjectFiles`）與瀏覽器句柄遞迴遍歷（`scanDirectoryHandle`）；拆分純掃描與句柄掃描有助於 Tauri 複用 |
| 18 | 1,100 | `src/hooks/useStructureAnalysis.ts` | T2 | 混合專案基準解析策略、跨分頁設定狀態與按需外部結構快取載入；建議將純基準解析規則獨立成模組 |
| 19 | 956 | `src/viewer/sceneBuilder.ts` | T2 | 主場景建構、Boundary Mode 2 單向配體補齊、純非金屬分子 BFS、多面體過濾；可拆出 `boundaryCompletion.ts` |
| 20 | 946 | `src/viewer/bondDetection.ts` | T2 | 動態格層週期掃描、極性過濾、Hoppe ECoN 首殼層與次殼層夾限；內聚度尚佳，可拆出週期鄰居建構器 |
| 21 | 942 | `src/motion/useMagneticSheet.ts` | T2 | 兼含無頭高度/速度/門檻幾何數學與 DOM 指標/彈簧狀態機；可將純數學函數獨立成 `magneticSheetMath.ts` |
| 22 | 927 | `src/io/cifParser.ts` | T2 | CIF 詞法分析、對稱運算子解析器、Wyckoff 展開去重與座標轉換；建議拆分 `cifTokenizer.ts` 與 `cifSymmetry.ts` |
| 23 | 925 | `src/hooks/useEditorSession.ts` | T2 | 結合匯入解析分流、Undo/Redo 操作封裝、`isDirty` 防護與 `loadNoticeKey` 閘門；建議抽離 `structureImportParser.ts` |
| 24 | 907 | `src/hooks/workspaceTabs.ts` | T3 | 純無頭分頁快照與狀態轉換函式庫（已零 React 依賴、高測試覆蓋），可按需拆出深拷貝工具 |
| 25 | 870 | `src/components/ExportModal.tsx` | T2 | 四格式（POSCAR/CIF/XYZ/Project）預覽、設定與下載表單集中一檔；可依格式分拆子表單 |
| 26 | 795 | `src/project/zipReader.ts` | T3 | 零依賴 ZIP/ZIP64 EOCD 解析與原生串流解壓，單一職責內聚度高 |
| 27 | 793 | `src/components/BatchAnalysisModal.tsx` | T2 | 內含批次分段解析引擎（每 8 檔讓步）與 12 欄基準表 UI；建議將批次解析流程抽成 Hook `useBatchBenchmark.ts` |
| 28 | 784 | `src/components/AppHeader.tsx` | T2 | 含三級防溢位計算、雙視圖上下文顯示與行動 `More` 彈出選單；可拆出 `AppHeaderMoreMenu.tsx` |
| 29 | 761 | `src/components/ImportModal.tsx` | T2 | 同時承載單檔貼上/選檔、專案目錄/ZIP 原生句柄選取與範例切換；可拆為 `ImportStructureTab.tsx` 與 `ImportProjectTab.tsx` |
| 30 | 759 | `src/editor/slabBuilder.ts` | T3 | 2D 高斯約化、Bézout、$SO(3)$ 對齊 $+z$ 與終止面切層演算法，高內聚數學引擎 |
| 31 | 746 | `src/project/handleStorage.ts` | T2 | 瀏覽器 FSA 選取器封裝、權限查詢、並發限流讀取與句柄串流；為 v1.1 Tauri `PlatformFS` 抽象首選替換目標 |
| 32 | 741 | `src/project/electronicPairing.ts` | T3 | 跨目錄電子檔配對與同層級候選評分，高內聚無頭模組 |
| 33 | 735 | `src/io/projectArchive.ts` | T3 | `.cellstudio.json` 版本化序列化與執行期 Schema 驗證，職責單一 |
| 34 | 711 | `src/hooks/useWorkspaceTabs.ts` | T2 | 多分頁切換、相機快照還原與 `beforeunload` 協調；可進一步簡化與 `SessionBridgeHandlers` 的回呼介面 |
| 35 | 689 | `src/components/MathFormulaView.tsx` | T3 | 零依賴數學公式 AST 渲染元件群，純展示高內聚 |
| 36 | 667 | `src/components/electronic/ElectronicControlSkeleton.tsx` | **廢棄候選** | 全庫零呼叫之 M10 Phase 2 遺留骨架（僅由桶檔匯出），建議第二層核准後整體移除 |
| 37 | 647 | `src/components/AtomEditSection.tsx` | T2 | 單原子座標/元素/SD 編輯與多選批次平移混合；可拆為 `SingleAtomForm.tsx` 與 `BatchAtomForm.tsx` |
| 38 | 640 | `src/analysis/electronic/bandGap.ts` | T3 | 自旋極化帶隙、VBM/CBM 簡併偵測與直接/間接判定，高內聚演算法 |
| 39 | 625 | `src/project/electronicCacheCodec.ts` | T3 | `Float64Array`/`Float32Array` 結構化二進位編解碼與版本驗證，職責單一 |
| 40 | 622 | `src/components/VectorOverlaySection.tsx` | T2 | 含 `MAGMOM` 匯入/匯出、三欄表解析與弛豫位移差對比表單；可拆出位移差檔案比較子表單 |
| 41 | 604 | `src/renderer/renderingMath.ts` | T3 | 螢幕空間輪廓補償、分段虛線鍵實例矩陣與向量箭頭幾何數學，零 Three.js 耦合（高測試覆蓋） |
| 42 | 597 | `src/components/EditorToolbar.tsx` | T2 | 浮動工具塢、無捲軸橫滑漸層/微箭頭控制與選取操作列；可拆出 `SelectionActionBar.tsx` |
| 43 | 573 | `src/analysis/electronic/fermiAndReciprocal.ts` | T3 | 倒空間 k 路徑校正、Line-mode `KPOINTS` 斷點與 `OUTCAR` 尾窗 $E_F$ 優先序，高內聚 |
| 44 | 556 | `src/analysis/structure/octahedralMetrics.ts` | T3 | 八面體 $D/\sigma^2/\phi$ 與跨 PBC 橋接配位計算，高內聚 |
| 45 | 553 | `src/analysis/electronic/procarParser.ts` | T3 | 逐塊串流 `PROCAR` 解析器與 Fortran 黏連數值正則防呆，高內聚 |
| 46 | 550 | `src/motion/useModalMotion.ts` | T3 | 彈窗/彈出層非對稱進退場與焦點陷阱，職責清晰 |
| 47 | 541 | `src/motion/useSwipeDismissDrawer.ts` | T3 | 左右雙向抽屜滑動關閉物理引擎，職責清晰 |
| 48 | 541 | `src/motion/useTactilePress.ts` | T3 | 觸控微沉彈簧與雙軸捲動讓步手勢，職責清晰 |
| 49 | 538 | `src/components/SlabBuilderModal.tsx` | T2 | 表面切層表單與終止面即時預覽，可拆出終止面清單子元件 |
| 50 | 533 | `src/components/PolyhedraSection.tsx` | T2 | 配位多面體規則清單、新增表單與鍵結上限同步，職責尚清晰 |
| 51 | 532 | `src/viewer/bondChemistry.ts` | T3 | Cordero 共價半徑、Pauling 電負度與 Shannon 護欄常數表，純資料模組 |
| 52 | 504 | `src/components/WarningBanner.tsx` | T3 | 三通道警示橫幅與摺疊明細，已將邏輯抽離至 `warningBannerLogic.ts` |

*(註：#12 與 #13 標示為清理前基準行數，經本輪 P2 清理 36 組孤兒鍵後分別為 1,309 行與 1,293 行。)*

#### 5.1.1 Prop Drilling 熱點統計（`src/App.tsx` 實測）

| 元件 | 呼叫位置 | Props 總數 | 穿透鏈路與重構建議 |
|---|---|---:|---|
| `InspectorPanel` | `src/App.tsx:2046` | **75** | `App` -> `InspectorPanel` -> `ControlPanel`（20 props）/ `AnalysisPanel`（27 props）/ `SymmetryPanel` / `AtomEditSection` -> 6 個圖層子面板；建議按分頁封裝為 `displayCtx`、`editCtx`、`symmetryCtx`、`analysisCtx` 或使用 `InspectorContext` |
| `ProjectTreeSidebar` | `src/App.tsx:1656` | **47** | `App` -> `ProjectTreeSidebar` 同時傳遞專案樹狀態、原生句柄同步控制、批次勾選、電子群組與覆蓋抽屜控制；建議改傳精簡 `projectWorkspace` + `layout` + `callbacks` 三組結構化物件 |
| `ViewportCanvas` | `src/App.tsx:1912` | **27** | 混合場景資料、圖層資料、選取/量測/相機控制與行動抽屜參數；可收斂為 `scene`、`overlay`、`interaction` 三組 props |
| `AppHeader` | `src/App.tsx:1587` | **26** | 雙視圖上下文＋佈局層級＋操作回呼；可將雙視圖摘要收斂為單一 `headerContext` 物件 |
| `ImportModal` | `src/App.tsx:2163` | **21** | 同時承載單檔與專案匯入兩條無關路徑回呼；拆分為兩個子分頁元件即可減半 |
| `BatchAnalysisModal` | `src/App.tsx:2282` | **18** | 雙來源（開分頁 vs 專案節點）資料與解析回呼；可抽離 `BatchAnalysisSourceAdapter` |
| `ViewportEditorBars` / `ElectronicPlotCanvas` | `src/App.tsx:1960, 1998` | **16** | 屬合理邊界上限，重點在穩定回呼參照避免架空 `React.memo` |

---

### 5.2 全站平台 I/O 接觸點與 Tauri 統一抽象層（`PlatformFS / Storage`）邊界

全站共盤點出 **9 類平台專屬瀏覽器 API 接觸點（分布於 14 支檔案）**。未來 v1.1 以 Tauri（Rust 後端）封裝 Windows/macOS 桌面版時，只需將下表前 6 類抽離至統一介面 `src/platform/`（預設實作 `WebPlatformAdapter`，桌面偵測 `__TAURI_INTERNALS__` 切換 `TauriPlatformAdapter`），其餘全部物理、分析、渲染與 UI 層均可 **100% 零修改複用**：

| 平台能力分類 | 現行直接接觸點（`檔案:行號`） | 建議統一抽象介面（`PlatformBridge`） | Tauri 桌面替換效益 |
|---|---|---|---|
| **1. 原生目錄／檔案選取器與拖放句柄** | `src/project/handleStorage.ts:70-290`、`src/components/ImportModal.tsx:79-100`、`src/hooks/useEditorSession.ts:804-812`、`src/hooks/useProjectWorkspace.ts:415-418, 917` | `pickDirectory()`、`pickArchiveFile()`、`resolveDroppedEntries()` | 取代瀏覽器權限 `prompt` 重授限制，直接取得持久絕對路徑，突破跨重開授權中斷 |
| **2. 檔案隨機讀取、尾端切片與串流** | `src/project/handleStorage.ts:420-620`、`src/project/projectScanner.ts:780-950` | `statFile(path)`、`readText(path)`、`readTailText(path, maxBytes)`、`openByteStream(path)` | 原生 FS 串流讀取 300 MB `PROCAR` 與 `256 KB` `OUTCAR` 尾段，免受瀏覽器句柄並發上限限制 |
| **3. 動態目錄監看（Live Watch）** | `src/project/liveFolderSync.ts:215-370, 880-950`（`FileSystemObserver`、`window.focus`、`visibilitychange`） | `watchDirectory(root, onEvents)` | 以 Rust `notify` 原生檔案系統事件取代 Chromium 133+ 專屬 `FileSystemObserver`，全平台即時同步 |
| **4. 惰性 ZIP 解壓** | `src/project/zipReader.ts:354-680`（`Blob.slice` + `DecompressionStream('deflate-raw')`） | 保留 Web 實作即可，若大於 2 GB ZIP 可選接原生串流讀檔 | 既有零依賴惰性 ZIP 已高度可攜，僅需輸入源改為抽象 `RandomAccessReader` |
| **5. 持久快取與配額治理** | `src/project/projectStorage.ts:539-610, 1347-1350`（`indexedDB`、`navigator.storage.estimate`） | `ProjectCacheStore`（meta/files/electronic_cache CRUD） | 桌面版可選續用 WebView2 IndexedDB，或升級至 AppData 本機二進位快取突破瀏覽器配額 |
| **6. 檔案匯出下載（Blob / Object URL）** | `src/components/ExportModal.tsx:349`、`SnapshotModal.tsx:184`、`ElectronicExportModal.tsx:46, 208`、`AnalysisPanel.tsx:124`、`BatchAnalysisModal.tsx:106` | `saveBinaryFile(filename, bytes, mime)`、`saveTextFile(filename, text, mime)` | 集中收斂目前分散在 5 支元件的重複 `<a>.click()`＋`revokeObjectURL` 樣板碼，桌面版直出原生「另存新檔」對話框 |
| **7. 剪貼簿複製** | `AnalysisPanel.tsx:433`、`BatchAnalysisModal.tsx:354`、`ExportModal.tsx:314`、`VectorOverlaySection.tsx:141`、`ElectronicControlPanel.tsx:602` | `copyToClipboard(text)` | 消除 5 處重複實作（含已過時之 `document.execCommand('copy')` 回退） |
| **8. 輕量偏好儲存（`localStorage`）** | `src/hooks/useViewportSettings.ts:64-65`、`src/hooks/useElectronicWorkspace.ts:180`、`src/i18n/I18nContext.tsx:33-34, 95-96` | 可保留標準 `localStorage`（Tauri WebView 原生支援） | 零遷移成本 |
| **9. 視窗關閉攔截與 SW 更新** | `src/hooks/useEditorSession.ts:335`、`src/hooks/useWorkspaceTabs.ts:255`、`src/hooks/appVersionController.ts:95-102` | `confirmUnsavedClose()`、`AppUpdater` | 桌面版切換至 Tauri `onCloseRequested` 與 `tauri-plugin-updater` |

---

### 5.3 `src/hooks/` 狀態耦合分析與 `tests/` 測試覆蓋缺口

#### 5.3.1 `src/hooks/` 狀態與 Ref 耦合圖

全站 10 個 React Hooks 合計持有 **90 個 `useState`、66 個 `useRef`、30 個 `useEffect`、40 個 `useMemo` 與 147 個 `useCallback`**。主要耦合路徑如下：

```text
                       ┌────────────────────┐
                       │ useProjectWorkspace │ (20 state, 16 ref)
                       │  IndexedDB + Sync  │
                       └────┬──────────┬────┘
                            │          │
              ┌─────────────▼──┐    ┌──▼────────────────────┐
              │useStructure    │    │ useElectronicWorkspace │ (25 state, 15 ref)
              │Analysis        │    │  PROCAR/DOS/Cache      │
              │(6 state, 5 ref)│    └──────────▲─────────────┘
              └────────▲───────┘               │ (palette & species color sync)
                       │                       │
┌──────────────────┐   │     ┌─────────────────┴──────────┐
│ useEditorSession │◄──┼─────┤    useViewportSettings     │ (13 state, 13 ref)
│ (11 state,10 ref)│   │     │ 3-Tier Memo + Color Palette│
└────────▲─────────┘   │     └─────────────────▲──────────┘
         │             │                       │
         └──────┬──────┴───────────┬───────────┘
                │                  │ (SessionBridgeHandlers + liveRef)
        ┌───────▼──────────────────▼───────┐
        │         useWorkspaceTabs         │ (3 state, 6 ref)
        │  12-Tab Snapshot & Restore Hub   │
        └──────────────────▲───────────────┘
                           │ (App.tsx 透過 bridgeRef 雙向組裝 10 個 Hooks)
```

- **關鍵耦合風險**：`App.tsx` 必須先建立 `sessionBridgeRef` 與各 Hook 之間相互注入的 callback（`useWorkspaceTabs` 同時讀取並覆寫 `useEditorSession`、`useViewportSettings`、`useSymmetryState` 與 `viewportRef`），且 `useElectronicWorkspace` 跨界引用 `useProjectWorkspace`、`useViewportSettings` 與 `useEditorSession` 三個 Hook 的型別與實例，導致難以獨立進行 Hook 層整合測試。

#### 5.3.2 `tests/` 測試覆蓋缺口矩陣（現況：57 支測試檔、507 項測試）

目前單元測試對純演算法與無頭狀態機覆蓋極佳（`src/core`、`src/editor`、`src/io`、`src/viewer`、`src/analysis`、`src/motion`、`src/project` 核心與純邏輯 Hook 工具），但以下四個領域存在明確缺口：

| 缺口類型 | 缺乏測試覆蓋的具體模組與情境 | 風險等級 | 建議補測方向（v1.0.1 / v1.1） |
|---|---|:---:|---|
| **零覆蓋高關鍵模組** | `src/project/handleStorage.ts`（746L）、`src/hooks/useEditorSession.ts`（925L）、`src/hooks/useSymmetryState.ts`（342L）、`src/hooks/useWorkspaceTabs.ts`（711L）、`src/hooks/useKeyboardShortcuts.ts`（128L） | **P1** | 補齊 React Hook 整合測試（`renderHook`）與 mock FSA handle 並發限流（`DEFAULT_HANDLE_READ_CONCURRENCY = 4`）及 `openHandleFileStreamWithMeta` 測試 |
| **並發與競態條件** | 1. 快速連切專案電子群組時 `AbortController` 中止舊 `PROCAR` 串流與 Write-Through 快取競態<br>2. `useStructureAnalysis` 外部基準載入與分頁切換競態（含 reject 路徑）<br>3. `ProjectFolderWatcher` 全量手動 `syncNow()` 與前景 `active-only` 探測交錯<br>4. `useSymmetryState` 300ms 防抖期間連續編輯與 `moyo-wasm` 延遲回傳丟棄 | **P1** | 建立受控延遲 Promise（Deferred）競態單元測試，驗證過期序號 (`seq`/`loadSeqRef`) 丟棄與錯誤復原 |
| **錯誤容錯與環境降級** | 1. IndexedDB 私有瀏覽禁用／`QuotaExceededError`／`DataCloneError` 降級至記憶體模式之端到端測試<br>2. 磁碟句柄權限中途撤銷（`'granted' -> 'prompt'`）後電子快取命中與未命中流程<br>3. 損毀/截斷 ZIP（無效 EOCD、CRC 不符）與截斷 `PROCAR` / `DOSCAR` 異常處理<br>4. `appVersionController` `applyUpdate()` 回退路徑與線上 `reg.update()` 拋錯狀態 | **P1** | 針對 `projectStorage.ts`、`zipReader.ts`、`procarParser.ts` 與 `appVersionController.ts` 補充負向故障注入案例 |
| **物理與數學極端邊界** | 1. 零原子或單原子結構送入 `bondDetection`、`polyhedra`、`octahedralMetrics` 與 `moyoAdapter`<br>2. 高度斜交細長晶胞（夾角 `< 30°` 或長寬比 `> 10:1`）在 `neighborSearch` 與 `bondDetection` 的格層展開上限<br>3. 超大結構（`> 2000` 原子自動降載、`> 500` 原子停用自動對稱）整合行為<br>4. `ISPIN=2` 自旋極化跨零費米能階金屬／半金屬（Half-metal）帶隙判定邊界 | **P2** | 擴充 `tests/analysis/` 與 `tests/viewer/` 邊界參數測試集，鎖定數值防回歸 |

---

## 6. 附錄：本輪已清理 P2 清單、保留未刪 `export` 清單與驗證紀錄

### 6.1 本輪已清理之 P2 機械衛生清單（100% 零行為風險）

本輪嚴格遵循 Q1 決策，經 AST 與全庫（`src/` + `tests/`）字串與動態鍵名複核結果：
- **模組私有死碼（未使用 `import` / 變數 / 私有函式 / 私有型別）**：掃描結果為 **0 處**（`tsconfig.json` 已啟用 `noUnusedLocals: true` 與 `noUnusedParameters: true`）。
- **無效 CSS 規則（`src/index.css`）**：全數 6 個自訂 class（`.tactile-press-surface`、`.tabular-nums`、`.instrument-slider`、`.modal-shell-close-btn`、`.math-formula`、`.progress-indeterminate-bar`）與 1 組 `@keyframes progress-indeterminate-slide` 皆有明確引用，**0 處死規則**（僅 lines 206–276 存在重複響應式規則，記為 A5-07 留待覆核）。
- **孤兒 i18n 鍵值（同步清理 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 共 36 組鍵值）**：已排除 `SymmetryPanel.tsx:77` 動態拼接之 `crystalSystem.*` 6 鍵，以下 36 組鍵值經全庫精確與後綴比對皆為 0 引用，已安全雙語同步移除：

| 群組 | 移除之孤兒鍵名（`en.ts` 原行號 / `zh-TW.ts` 原行號） | 移除原因（歷史殘留來源） |
|---|---|---|
| `common.*`（3 鍵） | `common.apply`（6/8）、`common.delete`（7/9）、`common.reset`（8/10） | 早期通用按鈕保留鍵，各元件已採用具語意專鍵，全庫 0 引用 |
| `header.*`（4 鍵） | `header.jumpToElectronicLabel`（43/45）、`header.jumpToElectronicTitle`（44/46）、`header.jumpToStructureLabel`（45/47）、`header.jumpToStructureTitle`（46/48） | M10.8.2 移除獨立跨視圖跳轉鈕並統一至 `[3D \| Band & DOS]` 後殘留 |
| `tabs.*`（3 鍵） | `tabs.previewTabHint`（77/79）、`tabs.pinTabAria`（78/80）、`tabs.pinTabTitle`（79/81） | M10.8.2 移除斜體預覽分頁與 `Pin` 鈕（改單擊直開固定分頁）後殘留 |
| `display.*`（3 鍵） | `display.summaryLoaded`（217/218）、`display.cellPeriodicityTitle`（236/236）、`display.geometryScalesTitle`（241/241） | M9.5/M10.7 `ControlPanel` 折疊區段重組後殘留 |
| `projectTree.*`（3 鍵） | `projectTree.openInNewTabAria`（923/917）、`projectTree.openInNewTabTitle`（924/918）、`projectTree.importFailedNotice`（941/935） | M10.8.2 移除側欄重複 `+` 開啟鈕後殘留；`importFailedNotice` 未曾接線 |
| `electronic.*`（20 鍵） | `electronic.summarySection`（1031/1022）、`electronic.crosshairEnergy`（1064/1054）、`electronic.crosshairBand`（1065/1055）、`electronic.crosshairSegment`（1066/1056）、`electronic.crosshairTotalDos`（1067/1057）、`electronic.crosshairSpinUpShort`（1068/1058）、`electronic.crosshairSpinDownShort`（1069/1059）、`electronic.crosshairOrbitals`（1070/1060）、`electronic.windowAuto`（1071/1061）、`electronic.exportShort`（1072/1062）、`electronic.exportFigureCta`（1073/1063）、`electronic.layoutModeLabel`（1081/1071）、`electronic.energyMinPlaceholder`（1087/1077）、`electronic.energyMaxPlaceholder`（1088/1078）、`electronic.energyMinAria`（1089/1079）、`electronic.energyMaxAria`（1090/1080）、`electronic.energyTrackFineLabel`（1092/1082）、`electronic.energyTrackToFineTitle`（1095/1085）、`electronic.dosMaxAria`（1103/1091）、`electronic.projectionStyleLabel`（1116/1104） | M10.7 十字準星單行化與主匯出 CTA 收斂、M10.8.1/M10.8.2 能量視窗單鈕化與滑桿改版後殘留 |

### 6.2 保留未刪之未引用 `export` 符號清單（依 Q1 僅記帳供第二層覆核）

以下為非 `src/core/` 模組中跨檔 0 呼叫之主要值 `export`（不含單純 props `interface`/`type` 匯出），建議第二層依「應徹底刪除」與「保留為公開 API／測試常數」分類處理：

1. **高價值整檔廢棄候選（合計 957 行 + 1 條連帶 i18n 鍵 `electronic.phase3Notice`）**：
   - `src/components/electronic/ElectronicControlSkeleton.tsx:56`（`ElectronicControlSkeleton`，由 `src/components/electronic/index.ts:2` 匯出，全庫 0 呼叫）
   - `src/components/electronic/ElectronicWorkspaceSkeleton.tsx:41`（`ElectronicWorkspaceSkeleton`，由 `src/components/electronic/index.ts:1` 匯出，全庫 0 呼叫）
2. **無跨檔呼叫之獨立功能函式（可考量收斂為模組私有函式或移除）**：
   - `src/hooks/useEditorSession.ts:137`（`parseImportContent`）
   - `src/hooks/workspaceTabs.ts:163, 179, 207, 235, 248, 262, 708`（`generateWorkspaceTabId`、`cloneStructureState`、`cloneViewerSettings`、`cloneVectorField`、`cloneCameraState`、`formatDuplicateSourceLabel`、`isUntouchedDefaultSampleTab`）
   - `src/io/cifParser.ts:264, 292`（`parseCifNumber`、`buildRightHandedLattice`）
   - `src/motion/useImeAnchor.ts:64`（`detectTouchMobileDevice`）
   - `src/project/handleStorage.ts:398, 407`（`removePersistedProjectHandle`、`resolveFileHandleByRelativePath`）
   - `src/project/liveFolderSync.ts:260, 390, 495`（`supportsFileSystemObserver`、`collectProjectFileFingerprints`、`hasSnapshotDiffChanges`）
   - `src/project/projectStorage.ts:263, 274, 445, 1623, 1704`（`isQuotaExceededError`、`isDataCloneError`、`applyCachedFlagsToProjectIndex`、`deleteElectronicCacheEntry`、`clearElectronicCache`）
   - `src/project/zipReader.ts:537`（`extractZipEntryBytes`）
   - `src/renderer/renderingMath.ts:465`（`expandBondHalfToCylinders`）
   - `src/viewer/bondChemistry.ts:413, 418`（`getPaulingElectronegativity`、`getElectronegativityDifference`）
   - `src/analysis/structure/shannonRadii.ts:233, 241`（`getShannonEntry`、`getShannonPresets`）
   - `src/analysis/structure/{bondAnalysis,latticeMetrics,octahedralMetrics,perovskiteTolerance}.ts` 各分項分析入口函式（目前統一由 `analyzeStructure` 整合呼叫）
3. **無跨檔呼叫之具名常數 `export`（屬調參／設定檔常數，可按需改為模組內部常數）**：
   - `src/hooks/deviceProfile.ts:13-22`（10 個斷點常數）、`src/hooks/useDeviceProfile.ts:11`（`DEVICE_MEDIA_QUERIES`）、`src/hooks/workspaceTabs.ts:26-27`、`src/components/warningBannerLogic.ts:3, 5`、`src/i18n/I18nContext.tsx:6`（`LOCALE_STORAGE_KEY`）、`src/motion/*.ts`（35 個物理彈簧與手勢常數）、`src/project/handleStorage.ts:140`、`src/project/liveFolderSync.ts:46`、`src/project/projectStorage.ts:30, 37`、`src/renderer/renderingMath.ts:425`、`src/viewer/bondChemistry.ts:24, 25, 380`、`src/analysis/structure/shannonRadii.ts:11, 229`。

### 6.3 終端驗證紀錄

- **驗證範圍核對**：僅變更 `src/i18n/en.ts`、`src/i18n/zh-TW.ts` 與新增本帳本 `docs/V1_AUDIT_LEDGER.md`；`src/core/`、`package.json`、`docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`、`PROJECT_STATE.md` 皆為 0 異動。
- **`npm run check`（`tsc --noEmit && vitest run && vite build`）**：全數通過（57 個測試檔、507 項測試 100% 通過，雙語鍵值與 `{param}` 佔位符測試通過，預設 `/` 與 `/cell-studio/` 雙路徑打包驗證完成並已恢復預設建置產物）。
- **`docs/DESIGN_SYSTEM.md` 6 項靜態紅線掃描**：
  1. `transition-all` / `transition: all`：**0 命中**
  2. `< 13px` 字級（`text-xs` / `text-[8..12px]`）：**0 命中**
  3. em-dash（`—`）與空白包圍之 en-dash（` – `）：**全站 UI 與 `src/` 0 命中**
  4. 硬編碼 Tailwind `slate` / `sky` / `emerald` 色票：**0 命中**
  5. `uppercase` + `tracking-` 眉標：**0 命中**
  6. `<input type="file">` 屬性 `accept=`：**實際 JSX 屬性 0 命中**（另有 5 處註解提及 `zero accept=` 字樣，詳見 A1-05）
