# CellStudio v1.0.0 發版前深水區修補、效能分包與可維護性重構規格書（V1.0 Hardening Spec）

- **目標版本**：`v1.0.0`（基準版本：`v0.13.3` / 分支：`feat/v1.0-hardening`）
- **前置審查帳本**：`docs/V1_AUDIT_LEDGER.md`（全庫 155 支原始碼與 57 支測試檔廣度盤點）
- **工程定位**：本規格書為 `v1.0.0` 正式封版前之深水區修補與中度前瞻架構加固契約。全階段**嚴格維持既有科學計算結果、檔案格式相容性與使用者介面行為 100% 不變**（純缺陷修補、非同步競態閉環、建置分包瘦身與高耦合熱點結構收斂），**零新增任何 npm 第三方套件**。
- **全局唯讀紅線**：
  1. `src/core/*` 維持 **100% 唯讀零異動**（嚴禁修改任何公開函式簽章或物理數學演算）。
  2. `package.json` 之 `dependencies` 與 `devDependencies` 維持 **零新增、零升降級**（僅於 Phase 3 收尾對齊頂層 `"version": "1.0.0"`）。
  3. `docs/archive/*` 歷史歸檔規格維持 **零異動**。
  4. 嚴守 `AGENTS.md` 無頭分層隔離、`docs/DECISIONS.md` 全數 ADR 防回歸條款、`docs/DESIGN_SYSTEM.md` 6 項靜態掃描紅線（0 命中）及 `en` / `zh-TW` 雙語鍵值 100% 同步。

---

## 1. 深水區獨立覆核結論（帳本 20 項 P1 裁定 ＋ 8 項新發現隱性缺陷）

### 1.1 帳本 20 項 P1 逐項獨立覆核裁定表

經按需精讀原始碼與跨模組呼叫鏈交叉驗證，帳本 20 項 `P1` 條目無完全誤報，惟其中 **2 項需精準收斂範圍／降級認知**（`A1-02`、`A2-02`），**1 項與新發現深水區競態合併升級**（`A2-04` -> 併入 `DW-03`），**1 項嚴格過濾排除高內聚純演算法檔**（`A5-01`）：

| 帳本編號 | 原標記位置 | 獨立覆核裁定 | 根因核實與拍板修法 | 排入階段 |
|---|---|---|---|---|
| **A1-01** | `src/hooks/useSymmetryState.ts:20`、`src/hooks/useEditorSession.ts:55-59` | **確認成立** | `useSymmetryState` 為取單一常數 `SYMMETRY_AUTO_ATOM_LIMIT` 直接匯入頂層桶檔 `../components`（串連全站 30 個 UI 元件），形成 `hooks -> components/index.ts -> components -> hooks` 循環依賴並阻礙 `React.lazy` 分包。拍板：將 `SYMMETRY_AUTO_ATOM_LIMIT` 下沉至 `src/symmetry/types.ts`（原元件 re-export 相容），將 `warningBannerLogic.ts` 下沉至 `src/hooks/warningBannerLogic.ts`（原路徑保留薄 re-export 相容既有測試），並將 `ViewportCanvasHandle` / `ParseErrorState` 型別移出 `components` 桶檔，達成 `src/hooks/` 對 `src/components/` **零匯入**。 | **Phase 1** |
| **A1-02** | `src/components/ViewportCanvas.tsx:370-371`、`src/App.tsx:1566-1572,1730` | **部分過濾（精準收斂）** | 1. **`ViewportCanvas.tsx:370` 為真缺陷**：電腦窄直立視窗（如 `720x1280`，`deviceClass: 'desktop'`、`inspectorMode: 'overlay-drawer'`）寬度 `< 768px` 時 `md:[transform:none]` 失效，導致左下角 `AxisGizmo` 被 CSS 預設值 `--mobile-gizmo-toolbar-gap: 48px` 錯誤上推。改由顯式布林 prop `isBottomSheetMode` 控制是否套用抽屜位移。<br>2. **`App.tsx:1566-1572,1730` 屬無害 `4~8px` 間距微調**（非 ADR-50 顯隱衝突），一併改由 `isCompactAxisBar` / `headerTier` 語意驅動以徹底清除 `App.tsx` 內 `md:` 斷點。 | **Phase 1** |
| **A2-01** | `src/hooks/useStructureAnalysis.ts:775-790` | **確認成立** | `loadProjectNodeStructure(...).then(...)` 缺 `.catch()`；一旦實作拋出未預期例外，`isLoadingReference` 將永久卡死為 `true` 且觸發 `unhandledrejection`。補齊序號守衛 `.catch()` 並寫入 `referenceLoadError`。 | **Phase 1** |
| **A2-02** | `src/components/ImportModal.tsx:261-263,273-275` | **確認成立（低爆破半徑防禦）** | 追蹤呼叫端確認 `useProjectWorkspace.pickAndImport*Handle` 內部已有 `try/catch` 回傳 `null`，故正式環境不易冒泡；但元件層裸寫 `void fn().then(...)` 違反邊界防禦且對獨立測試不安全。改寫為 `async` 函式搭配 `try/catch` 回報 `importModal.errReadFile`。 | **Phase 1** |
| **A2-03** | `src/components/ExportModal.tsx:340`、`src/components/VectorOverlaySection.tsx:166` | **確認成立** | 兩處複製成功提示 `window.setTimeout(..., 1800)` 未以 `ref` 追蹤與清除，快速連點兩次會令舊計時器提早重置新狀態，卸載後亦殘留 timer。對齊 `AnalysisPanel` 補上 `copyTimerRef` 與卸載 `clearTimeout`（將剪貼簿呼叫於 Phase 2 統一收斂至 `src/platform/`）。 | **Phase 1** |
| **A2-04** | `src/hooks/useProjectWorkspace.ts:773,783,1004,1854,2344`、`src/hooks/useElectronicWorkspace.ts:1409` | **升級合併至 `DW-03`** | `projectStorage.ts` 內部雖已捕獲 IDB 例外不會拋出未攔截 rejection，但第 `773` 行 `invalidateElectronicCacheByPaths` 若因背景交易中止失敗，缺乏記憶體失效兜底，且與串流中 Write-Through 存在嚴重覆寫競態（詳見 1.2 節 `DW-03`）。 | **Phase 1** |
| **A2-05** | `cifParser.ts:703,758`、`liveFolderSync.ts:890,1259`、`plotLayout.ts:2561,2566,2608,3189,3194`、`electronicGrouping.ts:1173-1175,1394,1401`、`AnalysisPanel.tsx:1279-1290` | **確認成立** | 全數核實為跨條件分支或閉包邊界之非空斷言（`!`），如 `cifParser.ts:741` 另含 `row.values[symOpLoop.opIdx]!`。一律改用區域常數綁定與顯式型別窄化（`cifParser` 缺漏時拋出明確 `IoParseError`），達成上述 5 檔高風險非空斷言清零。 | **Phase 1** |
| **A3-01** | `src/App.tsx:27-55`、`src/components/index.ts`、`vite.config.ts` | **確認成立** | 首屏同步載入 `index-*.js` 達 `1,852.40 kB`（gzip `453.13 kB`）。透過移除 `App.tsx` 對 `components` 桶檔靜態匯入、對電子結構三元件與 10 個對話框導入 `React.lazy`（結合 `useExitPresence` 按需載入）及 `vite.config.ts` `manualChunks` 拆分 `react-vendor` / `three-vendor`，將首屏主包壓降至 `< 500 kB`。 | **Phase 2** |
| **A3-02** | `src/symmetry/moyoAdapter.ts:11-19` | **確認成立** | `@spglib/moyo-wasm` JS 膠水層與 `?url` 資源被靜態打入首屏入口。改於 `MoyoSymmetryEngine.init()` 內以 `await import('@spglib/moyo-wasm')` 動態載入並快取模組實例（同時完整保留 Vitest `init(wasmBytes)` 注入路徑）。 | **Phase 2** |
| **A3-03** | 7 大核心 Hooks 回傳物件與 `App.tsx:1999,2128,2137` | **確認成立** | `useElectronicWorkspace`、`useProjectWorkspace`、`useViewportSettings`、`useEditorSession`、`useStructureAnalysis`、`useWorkspaceTabs`、`useSymmetryState` 每次 render 皆建立新回傳物件，且連帶使 `App.tsx` 依賴 `projectWorkspace` / `electronicWorkspace` 的 `useCallback` 每幀失效，彻底架空 `ElectronicPlotCanvas` 與 `ElectronicControlPanel` 之 `React.memo`。全數以 `useMemo` 穩定回傳參照並解耦動作回呼依賴。 | **Phase 2** |
| **A3-04** | `src/App.tsx` 40+ 內聯函式、`ElectronicControlPanel.tsx:616-648` | **確認成立** | `ElectronicControlPanel` 內 `fermiOptions` 等 5 組陣列每次渲染重新配置，觸發 `SegmentedControl` / `useLiquidIndicator` 重複量測；`App.tsx` 傳入多處內聯箭頭函式。全面改用 `useMemo` / `useCallback` 穩定化。 | **Phase 2** |
| **A4-01** | `vite.config.ts:19-23,53` | **確認成立** | `includeAssets` 列出之 3 張 `icons/app-icon-*.png` 已同時被 `workbox.globPatterns` 的 `png` 規則掃描，導致 `dist/sw.js` 重複預快取兩次（虛增 `~506 KiB`）。移除冗餘 `includeAssets` 陣列由 `globPatterns` 單一收錄。 | **Phase 1** |
| **A4-02** | `src/hooks/appVersionController.ts:346` | **確認成立** | `catch` 分支寫死 `env.isOnline() ? 'offline' : 'offline'`，連線下伺服器 5xx 或腳本異常被誤報為離線。擴充 `AppUpdateStatus` 新增 `'error'` 狀態（`env.isOnline() ? 'error' : 'offline'`）並補齊 `ShortcutsModal` 雙語提示。 | **Phase 1** |
| **A4-03** | `src/hooks/appVersionController.ts:364-368` | **確認成立** | 無 `updateSwFn` 之回退路徑在 `postMessage({ type: 'SKIP_WAITING' })` 後同步執行 `reloadPage()`，新 SW 尚未接管即重載完成。改為監聽一次性 `controllerchange` 事件（附 `1500ms` 逾時保底）後再重載。 | **Phase 1** |
| **A4-04** | `src/App.tsx:1770,2321`、`appVersionController.ts:355-373` | **確認成立** | 存在雙重缺陷：(1) `anyTabDirty` 為 `true` 時點「立即更新」無應用內確認對話框；(2) 若使用者於瀏覽器原生 `beforeunload` 按「取消」，`isApplyingUpdate` 永遠卡在 `true` 無法恢復。新增 `ModalShell` 未存檔更新確認（確認後單次放行 `beforeunload`）並於 `applyUpdate()` 加入 `5000ms` 逾時自動復歸 `isApplyingUpdate: false`。 | **Phase 1** |
| **A4-05** | `vite.config.ts:52-55`、`index.html:9-14` | **確認成立** | 離線啟動時 Google Fonts 請求失敗退回系統字體。於 `workbox.runtimeCaching` 新增 `fonts.googleapis.com`（`StaleWhileRevalidate`）與 `fonts.gstatic.com`（`CacheFirst`，`statuses: [0, 200]`、`maxEntries: 20`、1 年效期）。 | **Phase 1** |
| **A4-06** | `vite.config.ts:24-51`、`index.html:4-16` | **確認成立** | `manifest` 補上 `id: base`（並順帶補齊 A4-08 `192`/`512` 圖示顯式 `purpose: 'any'`）；`index.html` 補齊 `<meta name="description">`、`mobile-web-app-capable` 與 `apple-mobile-web-app-*` standalone 標籤。 | **Phase 1** |
| **A5-01** | 全庫 52 支 `> 500` 行檔案 | **嚴格過濾分流** | 依 2.B 原則，**嚴禁拆解高內聚 T3 純演算法／資料表模組**（如 `slabBuilder.ts`、`zipReader.ts`、`bandGap.ts`、`procarParser.ts`、`renderingMath.ts`、`workspaceTabs.ts`、`plotLayout.ts` 核心幾何等）；僅針對職責混雜之 **6 大 T1 高耦合熱點**進行精準邊界切分（詳見 2.2 節）。 | **Phase 2** |
| **A5-02** | `InspectorPanel`（75 props）、`ProjectTreeSidebar`（47 props） | **確認成立** | 扁平透傳 75 / 47 個 props 導致任一子域狀態異動皆迫使整棵側欄樹重繪且維護困難。改以分域結構化 `useMemo` Props Slices 收斂並搭配 `React.memo` 隔離（詳見 2.2 節）。 | **Phase 2** |
| **A5-03** | `tests/` 關鍵模組、並發競態與容錯缺口 | **確認成立** | 針對零覆蓋之 `handleStorage.ts`、`useWorkspaceTabs`、`useEditorSession`、`useSymmetryState` 及全部新發現深水區競態（`DW-01` ~ `DW-08`）建立決定性單元與整合測試集。 | **Phase 3** |

*(附註：順帶於 Phase 1 一併清理零風險高收益之帳本 P2 衛生項：`A5-06` / `A1-04` 刪除 957 行零引用廢棄電子骨架檔與孤兒鍵 `electronic.phase3Notice`、`A1-05` 改寫 3 處活碼註解中的 `accept=` 字樣使設計系統原始字串掃描 100% 零假陽性、`A1-03` 統一 `useImeAnchor` 觸控裝置判定至 `data-input-profile` / `deviceProfile` 契約、`A5-07` 合併 `src/index.css` 重複觸控滑桿規則。)*

---

### 1.2 深水區獨立讀碼新發現之 8 項隱性缺陷（`DW-01` 至 `DW-08`）

以下 8 項缺陷均為型別檢查（`tsc --noEmit`）與 AST 廣度掃描無法捕捉、經由跨模組時序與狀態不變式推演揪出之實質缺陷，全數排入 **Phase 1** 優先修補：

#### `[P0/P1 執行期功能回歸]` DW-01：`BatchAnalysisModal` 點擊專案節點列 100% 報錯 `file-not-found`
- **精確位置**：`src/App.tsx:2303-2305` 對照 `src/App.tsx:994-998` 及 `src/hooks/useProjectWorkspace.ts:1807-1830`
- **缺陷機制**：M10.8.2 移除預覽分頁後，`handleOpenProjectNode(node: ProjectTreeNode, overrideFilePath?: string)` 的第 2 參數已由舊版開啟模式改為「指定結構檔相對路徑」。然而 `src/App.tsx:2304` 傳遞給 `BatchAnalysisModal` 的回呼仍殘留 `void handleOpenProjectNode(node, 'preview')`；因 `'preview'` 合乎 `string` 型別，TypeScript 編譯零報錯，但執行期 `readNodeFileText` 會嘗試在計算節點內尋找相對路徑為 `'preview'` 的檔案，導致從批次基準總表點擊任何專案節點列 **100% 觸發載入失敗**。
- **修補規格**：將 `src/App.tsx:2304` 修正為 `void handleOpenProjectNode(node)`（並將 `BatchAnalysisModal.tsx` 對應 prop 由 `onOpenProjectNodePreview` 更名為 `onOpenProjectNode`）；同時為 `handleOpenProjectNode` 加入單調遞增 `openNodeSeqRef`，防止在 `handle-lazy` 非同步讀檔期間快速連點多個節點造成舊請求延遲搶奪焦點分頁。

#### `[P1 非同步狀態一致性]` DW-02：電子群組快速連切或中途按「取消」造成畫面圖表與群組標題／監看路徑嚴重脫鉤
- **精確位置**：`src/hooks/useElectronicWorkspace.ts:1275-1288, 1322-1336, 1444-1455, 2106-2112`
- **缺陷機制**：
  1. 當畫面已載入群組 A（`bandData !== null`）時，使用者點擊載入群組 B（例如 150 MB 未快取 `PROCAR`），`loadResolvedProjectBundle` 在第 `1446-1449` 行**立即覆寫** `groupId`、`groupName`、`activeGroup`、`activeBundle`（以及 `:1860` 的 `activeProjectTargetRef.current`），但保留群組 A 的 `bandData` / `dosData` / `structureFormula`。
  2. 若使用者於串流途中點擊「取消」（`cancelElectronicLoad`，`:2106`），函式因舊 `bandData !== null` 將 `status` 設回 `'ready'`，卻未還原被覆寫的群組元資料！此時畫布繪製的是**群組 A 的能帶圖與化學式**，但頂部導覽列標題、側欄高亮、`liveFolderSync` 監看的 `activeSourcePaths`、`reloadActiveElectronic` 重載目標以及 `[Band & DOS -> 3D]` 雙向跳轉目標全部錯指為**群組 B**。
  3. 此外，`parseProcarStream` 的 `onProgress` 回呼（`:1275`）未檢查 `reqSeq === requestSeqRef.current && !signal.aborted`，在取消或連切至群組 C 的微任務交界處可能寫入過期進度幀。
- **修補規格**：
  - 建立 `committedSessionSnapshotRef` 保存最近一次成功進入 `'ready'`（或初始 `'idle'`）之完整元資料快照（`sourceMode`、`groupId`、`groupName`、`activeGroup`、`activeBundle`、`activeProjectTarget`、`loadedFromBinaryCache`、`loadedFiles`、`uncachedFiles`、`warningMessages`）。
  - 呼叫 `cancelElectronicLoad()` 時，若存在先前已提交之有效資料（`bandData !== null || dosData !== null`），完整還原 `committedSessionSnapshotRef.current` 的所有群組識別與 `activeProjectTargetRef`；若載入新群組最終進入 `'error'` 或 `needsHandleReconnect`（`:1322`），則明確清空殘留的舊群組 `bandData / projectedBand / dosData / structureFormula`，杜絕「錯誤橫幅下殘留舊材料曲線」的混亂狀態。
  - 於 `onProgress` 與 `emitReadStageProgress` 開頭統一加上 `if (reqSeq !== requestSeqRef.current || signal.aborted) return;` 守衛。

#### `[P1 快取一致性競態]` DW-03：`PROCAR` 串流期間磁碟異動遭過期 Write-Through 反向覆寫 `electronic_cache`（併解 A2-04）
- **精確位置**：`src/hooks/useProjectWorkspace.ts:763-778` 與 `src/hooks/useElectronicWorkspace.ts:1401-1426, 1476-1482`
- **缺陷機制**：
  1. 群組 X 於 $t = 0$ 開始串流解析大型 `PROCAR`；$t = 1.5\text{s}$ 時背景 VASP 算完寫入新檔，`liveFolderSync` 偵測異動並呼叫 `void invalidateElectronicCacheByPaths(changedPaths)` 清除 IndexedDB 舊快取；$t = 2.5\text{s}$ 時 $t = 0$ 啟動的舊串流解析完畢，無條件執行第 `1409` 行 `void saveElectronicCacheEntry(...)`，**將異動前的過期數據重新寫回 `electronic_cache`**，導致後續切回或重開 App 永久命中過期快取！
  2. 若瀏覽器背景中止 IndexedDB 失效交易（A2-04），缺乏記憶體層失效標記攔截後續 `loadElectronicCacheEntry`。
- **修補規格**：
  - 於 `useProjectWorkspace` 維護單調遞增之 `cacheMutationEpochRef`（`number`）與 `pathMutationEpochMapRef`（`Map<string, number>`），以及當 IDB 失效失敗時寫入之 ` dirtyInvalidatedPathsRef`（`Set<string>`）。
  - 當 `handleWatcherSyncEvent` 收到 `modifiedPaths` / `removedPaths` 時，**同步**遞增 `cacheMutationEpochRef` 並更新受影響正規化路徑之世代號，再呼叫 `invalidateElectronicCacheByPaths(...).catch(() => { /* 標記至 dirtyInvalidatedPathsRef */ })`。
  - 透過 `electronicCacheGuard` 介面傳入 `useElectronicWorkspace`：(a) `loadResolvedProjectBundle` 啟動讀檔前錄下 `startEpoch`；若 `cacheSourcePaths` 任一路徑位於 `dirtyInvalidatedPathsRef` 則強制跳過 Cache-First 讀取；(b) `rebuildFromStash` 完成準備執行 Write-Through `saveElectronicCacheEntry` 前，若任一 `cacheSourcePaths` 的世代號 `> startEpoch`（代表讀取途中磁碟已異動），立即放棄寫入快取（若寫入成功則自 `dirtyInvalidatedPathsRef` 移除該路徑）。

#### `[P1 啟動與授權競態]` DW-04：`useProjectWorkspace` 冷啟動 `hydrate()` 與 `reconnectHandle()` 缺乏 `importSeqRef` 守衛
- **精確位置**：`src/hooks/useProjectWorkspace.ts:864-993, 1155-1232`
- **缺陷機制**：`hydrate()` 在啟動時非同步讀取 IndexedDB 與解析持久 `.zip` 句柄索引，全程僅檢查 `if (cancelled)`（元件卸載），未檢查 `importSeqRef.current`。若使用者在開啟頁面瞬間即拖入新資料夾／ZIP 或呼叫 `clearProject()`（使 `importSeqRef` 遞增），稍後 resolve 的 `hydrate()` 會將舊專案索引、句柄與 `ProjectFolderWatcher` 覆寫回畫面上。同理，`reconnectHandle()` 等待系統權限彈窗期間若專案已被替換或清除，亦未驗證 `importSeqRef` 與 `persistedHandleRecordRef.current === record`。
- **修補規格**：於 `hydrate()` 開頭記錄 `const hydrateSeq = importSeqRef.current; const isStale = () => cancelled || importSeqRef.current !== hydrateSeq;`，在所有 `await` 之後檢查 `if (isStale())`（若已建立臨時 watcher 則立即 `.stop()`）才可更新 state，並在 `importSeqRef` 已變動時確保 `isHydrating` 安全收斂為 `false`；於 `reconnectHandle()` 同樣捕獲 `startSeq = importSeqRef.current` 與 `record` 並在 `await` 後驗證一致。

#### `[P1 動態同步競態]` DW-05：`ProjectFolderWatcher.stop()` 後仍放行 `manual` 同步回寫舊索引，且 `pendingRequest` 單次佇列漏接第 3 次請求
- **精確位置**：`src/project/liveFolderSync.ts:974-979, 1150, 1177, 1242, 1271` 及 `src/hooks/useProjectWorkspace.ts:735`
- **缺陷機制**：
  1. `performSingleSync` 內 4 處中止守衛寫為 `if (this.stopped && trigger !== 'manual') return null;`。若使用者點擊手動 `Sync`（`trigger === 'manual'`）掃描大型目錄期間匯入新專案或清除專案（觸發 `stopActiveWatcher()` -> `watcher.stop()` 設 `this.stopped = true`），舊監看器不會中止，掃描結束後仍呼叫 `this.onSync(event)` 將舊專案樹寫回 `projectIndex` 與 IndexedDB！
  2. `syncNow()` 第 `974` 行以單次 `if (this.pendingRequest !== null && !this.stopped)` 消費排隊請求；若第 2 次同步執行期間又排入第 3 次全量同步（例如 `FileSystemObserver` 連續批次寫入），第 3 次 `pendingRequest` 會在 `finally` 結束時被直接丟棄。
- **修補規格**：
  - 將 `performSingleSync` 內 4 處 `if (this.stopped && trigger !== 'manual')` 統一改為 `if (this.stopped) return null;`（未呼叫 `start()` 直接測試 `syncNow()` 時 `this.stopped` 為 `false`，既有測試 100% 相容）；同時於 `useProjectWorkspace` 讓 `onSync` 閉包校驗 `if (watcherRef.current !== watcher) return;` 雙重保險。
  - 將 `liveFolderSync.ts:974` 的 `if` 改為 `while (this.pendingRequest !== null && !this.stopped)` 迴圈排空最後一筆待辦請求。

#### `[P1 跨模組狀態同步]` DW-06：手動配對覆寫 `handleSetGroupOverride` 重載遺失既有另端覆寫，且 `handleExportSuccess` 未同步 `editorRef.current`
- **精確位置**：`src/App.tsx:898-917`、`src/hooks/useEditorSession.ts:750-752`
- **缺陷機制**：
  1. 使用者於電子控制面板先手動覆寫 `bandNodeId`，再手動覆寫 `dosNodeId` 時，`projectWorkspace.setGroupOverride` 內部會合併前後兩欄位，但 `App.tsx:909` 直接拿單欄 `override` 呼叫 `applyManualGroupOverride(baseGroup, override, index)`（標記 `hasManualOverride: true`），使緊接執行的 `loadElectronicFromGroup` 漏掉前次設定的 `bandNodeId`。
  2. `useEditorSession.ts:751` 的 `handleExportSuccess`（以及 `App.tsx` / `useSymmetryState.ts` 中直接呼叫 `setEditor` 更新選取之處）未同步寫入 `editorRef.current`，若同一 tick 內緊接執行分頁快照擷取或 `requestLoadAction`，會讀到尚未更新的 `editorRef.current.isDirty`。
- **修補規格**：`App.tsx:909` 改以合併後物件 `const mergedOverride = { ...(projectWorkspace.groupOverrides[groupId] ?? {}), ...override };` 套用重載；`useEditorSession` 提供統一同步更新 `editorRef.current` 之 `commitEditorUpdater`（或於 `handleExportSuccess` 同步執行 `const next = markClean(editorRef.current); editorRef.current = next; setEditor(next);`）。

#### `[P1 WebGL 與記憶體生命週期]` DW-07：`webglcontextlost` 渲染鎖死防護、4K/600DPI 離屏畫布緩衝區即時歸零、`SnapshotModal` 卸載 `ObjectURL` 洩漏與跨投影分頁重設時序
- **精確位置**：`src/renderer/CrystalViewport.ts:1826-1965, 2199-2204, 2273-2334`、`src/components/ViewportCanvas.tsx:205-238`、`src/components/SnapshotModal.tsx:120-170`、`src/components/electronic/ElectronicExportModal.tsx:77-105`
- **複核結論與修補規格**：
  - *既有合格項確認*：12 分頁共用單一 `CrystalViewport`、`PolyhedraLayer` / `LatticePlaneLayer` / `VectorFieldLayer` 之 `BufferGeometry` 與 `InstancedMesh.dispose()` 成對釋放、`PROCAR` `Float32Array` 隨群組切換由 GC 回收無全域滯留，均確認無洩漏。
  - *需修補之 4 處邊界缺口*：
    1. **`webglcontextlost` 鎖死防護**：`handleContextLost` 須立即呼叫 `window.cancelAnimationFrame(this.frameHandle)`、`window.clearTimeout(this.timeoutHandle)` 並重設 `this.renderBusy = false`；`requestRender` 的 `rAF` 內、`afterDraw` 輪詢內與 `captureSnapshot` 的 `finally` 還原渲染前，均須檢查 `if (this.disposed || this.contextLost || this.renderer.getContext().isContextLost())`，防止在遺失狀態下呼叫 GL 指令或使 `renderBusy` 永久卡死在 `true`。
    2. **高解析離屏 `<canvas>` 即時釋放**：`CrystalViewport.captureSnapshot`（最高 `4096x4096` ≈ 67 MB）與 `ElectronicExportModal.rasterizeSvgToPngBlob`（600 DPI `4800px` 寬 ≈ 61 MB）在 `toBlob` Promise 結算後（`finally`），立即執行 `canvas.width = 0; canvas.height = 0;`，主動釋放行動端 WebKit / IOSurface 點陣緩衝區。
    3. **`SnapshotModal` 卸載後遲到 `ObjectURL` 洩漏**：新增 `unmountedRef`；若 `await onCapture(...)` 完成時對話框已關閉卸載，立即放棄呼叫 `URL.createObjectURL(blob)` 並直接返回，杜絕永久懸空之 Blob URL。
    4. **跨投影模式開啟無快照新分頁之視角同步**：於 `ViewportCanvas.tsx` 的場景同步 `useEffect`（`:205`）中，當 `shouldResetCamera` 且無 `pendingCamera` 時，先呼叫 `viewport.setProjection(projection)` 對齊新分頁目標投影模式，再執行 `viewport.setSceneData(sceneData, true)`，避免前分頁為 `perspective`、新分頁為 `orthographic` 時 `resetView()` 後又被延遲的 `setProjection('orthographic')` 以透視保底距離二次覆寫 `orthoHalfHeight`。

#### `[P1 物理與數值邊界容錯]` DW-08：定量結構分析 `neighborSearch.ts` 病態扁平／斜交晶胞格層展開安全上限
- **物理抽查總評**：
  1. **非正交 MIC（`src/core/math.ts:190-225`）**：依倒晶格範數動態擴展 $k_i = \max(1, \lceil d_0 \|\mathbf{b}_i\| + 0.5 \rceil) \ge 1$（至少遍歷 27 影像），數學嚴密無誤（唯讀不動）。
  2. **三層混合化學鍵與 Boundary Mode 2（`bondDetection.ts`、`sceneBuilder.ts`）**：極性骨架分類、Hoppe ECoN 首殼層與 `0.5 * (d1Max + d2Min)` 中點上限夾限、無機單向 1-hop（`elementA -> elementB`）、純非金屬 `{H, C, N, O, S, P}` 64 原子上限 BFS 與氫原子 `CN = 1` 斷鍵孤島清除，邏輯全數驗證正確。
  3. **`ISPIN=2` 簡併帶隙與半金屬判定（`bandGap.ts:517-639`）**：單自旋穿越費米能階（或佔據數混合）而另自旋具帶隙之半金屬（Half-metal），正確回報 `overall.isMetal = true` 並同時完整保留半導體自旋通道之 `spinUp` / `spinDown` 獨立 `gapEv` 與極值座標；同自旋／跨自旋簡併極值對（上限 16 組，優先直接帶隙）排序穩定無誤。
- **唯一需加固邊界（`src/analysis/structure/neighborSearch.ts:69-82`）**：`computeShellBounds` 計算 $N_i = \lceil R_{\text{cut}} / h_i + 0.5 \rceil$ 未設上限（對比 `bondDetection.ts` 設有 `MAX_SHELL_HALF_WIDTH = 4`）。若匯入病態近退化晶胞（通過 `1e-12` 體積檢查但 $h_i \approx 10^{-3}\text{ \AA}$）並切入 `Analysis` 分頁，$N_i$ 可膨脹至 `> 7500`，觸發 $> 2 \times 10^8$ 次立方級迴圈凍結主執行緒。
- **修補規格**：於 `src/analysis/structure/neighborSearch.ts` 新增安全護欄常數 `export const MAX_ANALYSIS_SHELL_HALF_WIDTH = 24`（在 `cutoff = 7.5 Å` 下完整涵蓋至 $h_i \ge 0.32\text{ \AA}$ 之任意極端斜交原胞與超胞，對所有正常物理晶體計算結果 **100% 零影響**），將 `computeShellBounds` 各軸輸出以 `Math.min(MAX_ANALYSIS_SHELL_HALF_WIDTH, Math.ceil(cutoff / h_i + 0.5))` 安全鉗制。

### 1.3 PWA 與部署修復順序（A4-01 至 A4-06）

核對 `.github/workflows/deploy.yml`（Node 22、`VITE_BASE_PATH: /cell-studio/`）與 `vite.config.ts`、`index.html`、`appVersionController.ts`，確立零快取衝突之修復順序如下：
1. **第一步（清單身分與預快取去重 — `A4-01` + `A4-06` + `A4-08`）**：於 `vite.config.ts` 補齊 `manifest.id = base`、192/512 圖示顯式 `purpose: 'any'`，移除與 `workbox.globPatterns` 重疊之 `includeAssets` 三張 PNG（消除 `sw.js` 506 KiB 重複預快取）；於 `index.html` 補齊 `description` 與 iOS Safari Standalone meta 標籤。
2. **第二步（離線字體執行期快取 — `A4-05`）**：於 `vite.config.ts` `workbox.runtimeCaching` 配置 Google Fonts 樣式表（`StaleWhileRevalidate`）與 `.woff2` 字型檔（`CacheFirst`），確保離線啟動完整保留 `IBM Plex Sans / Mono`。
3. **第三步（更新控制器狀態機與未存檔防護 — `A4-02` + `A4-03` + `A4-04`）**：於 `appVersionController.ts` 區分線上檢查失敗 `'error'` 與真離線 `'offline'`、為回退 `SKIP_WAITING` 補上 `controllerchange` 交接等待與 `5000ms` `isApplyingUpdate` 自動復歸保護；於 `App.tsx` 攔截 `anyTabDirty === true` 時的「立即更新」動作，彈出應用內 `ModalShell` 確認後再安全重載。

---

## 2. 中度前瞻可維護性架構設計（2.B：零行為變更、拒絕過度設計）

### 2.1 統一平台 I/O 抽象層（`src/platform/`）介面契約與遷移步驟

為收斂目前分散於 14 支檔案的瀏覽器專屬 API（File System Access 選取器、實驗性全域物件轉型、`Blob` 下載 `<a>.click()` 樣板、`navigator.clipboard` 與 `execCommand` 回退），建立輕量無頭適配層 `src/platform/`，同時為未來 v1.1 Tauri 桌面原生封裝預留單一替換接縫。

#### 2.1.1 分層依賴邊界
- `src/platform/`：**嚴禁匯入 React、Three.js、`src/components/`、`src/hooks/` 或 WASM**；僅允許接觸標準／實驗性瀏覽器 I/O 全域物件（`window`、`document`、`navigator`、`URL`、`Blob`）與唯讀型別（如 `src/project/` 之句柄最小介面），並為全庫唯一允許集中收斂實驗性 Web API 雙重型別橋接（`webTypes.ts`，消解 A2-06）之位置。
- **不納入過度抽象的範圍**：`localStorage` 輕量偏好、`DecompressionStream` 純記憶體惰性 ZIP 解壓（`zipReader.ts`）與 IndexedDB `projectStorage.ts` 快取引擎在 Web PWA 與 Tauri WebView2 下皆原生高速運作，維持原位不動，避免無謂包裝層。

#### 2.1.2 核心介面契約（`src/platform/types.ts`）

```ts
import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  PickedZipFileHandle,
} from '../project/handleStorage';

export type PlatformRuntimeKind = 'web' | 'tauri';

export interface PlatformCapabilities {
  readonly runtime: PlatformRuntimeKind;
  readonly supportsDirectoryHandle: boolean;
  readonly supportsFileHandle: boolean;
  readonly supportsLiveDirectoryObserver: boolean;
  readonly supportsWebkitDirectoryInput: boolean;
}

export interface PlatformFilePicker {
  /** 開啟原生目錄選取器（唯讀模式）；使用者取消時回傳 null。 */
  pickDirectory(options?: { readonly id?: string }): Promise<FileSystemDirectoryHandleLike | null>;
  /** 開啟原生壓縮檔選取器（嚴守 ADR-02/43 零副檔名過濾，由呼叫端或魔數驗證）；取消時回傳 null。 */
  pickZipArchive(options?: { readonly id?: string }): Promise<PickedZipFileHandle | null>;
}

export interface PlatformDownloadOptions {
  /** 觸發下載後延遲呼叫 URL.revokeObjectURL 之毫秒數（預設 1500ms，相容 Safari/Chromium 非同步下載啟動）。 */
  readonly revokeDelayMs?: number;
}

export interface PlatformExporter {
  /** 統一下載二進位 Blob 並自動管理 ObjectURL 生命週期。 */
  downloadBlob(blob: Blob, filename: string, options?: PlatformDownloadOptions): void;
  /** 統一下載純文字／結構檔（預設 MIME 為 'application/octet-stream'，嚴守 ADR-05 防止瀏覽器附加 .txt）。 */
  downloadText(
    content: string,
    filename: string,
    mimeType?: string,
    options?: PlatformDownloadOptions,
  ): void;
}

export interface PlatformClipboard {
  /** 寫入純文字至系統剪貼簿（封裝 navigator.clipboard.writeText 與受限環境 textarea 回退），回傳是否成功。 */
  writeText(text: string): Promise<boolean>;
}

export interface PlatformBridge {
  getCapabilities(): PlatformCapabilities;
  readonly picker: PlatformFilePicker;
  readonly exporter: PlatformExporter;
  readonly clipboard: PlatformClipboard;
}
```

#### 2.1.3 目錄結構與 4 步無縫遷移計畫（於 Phase 2 執行）
1. **建立 `src/platform/` 模組與單元測試**：
   - `src/platform/webTypes.ts`：集中定義 `FileSystemPickerHost`、`FileSystemObserverHostLike`、`FocusEventTargetLike`、`VisibilityEventTargetLike` 與安全宿主探測函式，消除散落於 `handleStorage.ts` 與 `liveFolderSync.ts` 的重複宿主轉型碼。
   - `src/platform/webPlatform.ts`：實作 `createWebPlatformBridge()`。
   - `src/platform/index.ts`：提供預設單例 `getPlatformBridge()`、測試注入器 `setPlatformBridgeForTesting()`，以及語意捷徑 `downloadBlobFile`、`downloadTextFile`、`copyTextToClipboard`。
   - `tests/platform/webPlatform.test.ts`：完整測試 Blob/Text 下載（驗證 `application/octet-stream` 與延遲 `revokeObjectURL`）、剪貼簿主路徑與受限環境回退、以及能力探測。
2. **收斂全站 5 處檔案下載接觸點**：將 `ExportModal.tsx:344`、`SnapshotModal.tsx:184`、`ElectronicExportModal.tsx:45`、`AnalysisPanel.tsx:124`、`BatchAnalysisModal.tsx:106` 的手寫 `<a download>`＋`createObjectURL` 樣板統一替換為 `downloadBlobFile` / `downloadTextFile`。
3. **收斂全站 5 處剪貼簿接觸點**：將 `ExportModal.tsx:314`、`VectorOverlaySection.tsx:141`、`AnalysisPanel.tsx:433`、`BatchAnalysisModal.tsx:354`、`ElectronicControlPanel.tsx:602` 統一替換為 `copyTextToClipboard`。
4. **橋接專案句柄宿主探測**：讓 `src/project/handleStorage.ts` 與 `src/project/liveFolderSync.ts` 改由 `src/platform/webTypes.ts` 取得宿主與能力探測（保留兩檔案既有公開函式簽章與注入參數 `pickerHost` / `observerHost` 100% 向後相容，確保既有專案測試零修改全過）。未來導入 Tauri 時，僅需於啟動時註冊 `createTauriPlatformBridge()` 並擴充路徑式檔案串流與 `notify` 目錄監看器，UI 與核心層零異動。

---

### 2.2 T1 高耦合熱點精準切分藍圖與 Prop Drilling 收斂契約

#### 2.2.1 明確禁止拆解之高內聚保護名單（反過度設計紅線）
以下模組雖超過 500 行，但屬單一數學／物理演算法、二進位協定或純狀態轉換表，內聚度極高且測試覆蓋完整，**嚴禁為了降低行數指標而強行拆碎**：
- `src/core/*`（唯讀紅線）
- `src/editor/slabBuilder.ts`（759L）、`src/io/projectArchive.ts`（735L）、`src/io/cifParser.ts`（927L，僅修 A2-05 型別窄化）
- `src/viewer/bondChemistry.ts`（532L）、`src/viewer/bondDetection.ts`（946L）、`src/viewer/sceneBuilder.ts`（956L）
- `src/analysis/structure/*`（含 `octahedralMetrics.ts` 556L）
- `src/analysis/electronic/{bandGap.ts, procarParser.ts, fermiAndReciprocal.ts}` 及 `plotLayout.ts`（3,714L，僅修 A2-05 型別窄化；其首屏載入成本改由 `React.lazy` 動態分包徹底移出主入口包，不拆碎緊密耦合之雙軸 SVG 排版幾何）
- `src/project/{zipReader.ts, electronicPairing.ts, electronicCacheCodec.ts, electronicGrouping.ts, projectStorage.ts}`
- `src/renderer/renderingMath.ts`（604L）、`src/hooks/workspaceTabs.ts`（907L）、`src/motion/*`、`src/i18n/{en,zh-TW}.ts`

#### 2.2.2 六大 T1 高耦合熱點切分邊界與 Prop Drilling 收斂表

| T1 目標檔案（現行行數） | 核心耦合痛點 | 精準切分後之模組結構與職責邊界 |
|---|---|---|
| **共用四態面板外殼**<br>（跨 `InspectorPanel` 與 `ElectronicControlPanel`） | 兩支右側面板各自重複實作約 320 行的 `docked`（`344px` GPU 滑動）、`overlay-drawer`（右滑關閉抽屜＋遮罩）、`compact-landscape` 與 `bottom-sheet`（三段磁吸抽屜）四態外殼 | 新增 **`src/components/RightPanelShell.tsx`**：統一封裝四態響應式容器、遮罩、`useSwipeDismissDrawer(side: 'right')` 與 `useMagneticSheet` 掛載，支援渲染自訂頂部列（TabBar 或標題列）、可捲動主體與行動底部摺疊狀態列（嚴守 ADR-13/50/54）。一次消除兩大面板約 600 行重複外殼碼。 |
| **`src/components/InspectorPanel.tsx`**<br>（1,126L，**75 個扁平 Props**） | 75 個扁平 props 穿透至 4 個分頁子面板，任何單一分頁狀態變動皆引發整顆面板重繪 | 1. 接入 `RightPanelShell.tsx`，本體收斂至 `~320L` 並包裹 `React.memo`。<br>2. **75 Props 收斂為 5 組分域結構化 Props Slices**（於 `App.tsx` 各自獨立 `useMemo`）：<br>   - `layout: InspectorLayoutProps`（模式、開合、抽屜高度回呼）<br>   - `inspect: InspectorInspectSlice`（選取、量測、座標／置換操作）<br>   - `display: InspectorDisplaySlice`（`settings`、化學鍵規則、色盤、向量場）<br>   - `symmetry: InspectorSymmetrySlice`（`symprec`、`symmetryAnalysis`、標準化回呼）<br>   - `analysis: InspectorAnalysisSlice`（`report`、基準選擇、香農與截斷設定回呼）<br>3. 為 `ControlPanel`、`AnalysisPanel`、`SymmetryPanel`、`AtomEditSection` 補上 `React.memo`。 |
| **`src/components/ProjectTreeSidebar.tsx`**<br>（1,459L，**47 個扁平 Props**） | 單檔混雜連線同步工具列、遞迴檔案樹、批次勾選列與電子群組搜尋清單，且承接 47 個扁平 props | 1. **47 Props 收斂為 4 組分域結構化 Props Slices**（`layout`、`tree`、`electronic`、`liveSync`）並以 `React.memo` 包裹外殼（本體收斂至 `~340L`）。<br>2. 拆出 3 支高內聚子視圖至 `src/components/project/`：<br>   - `ProjectConnectionBar.tsx`（句柄連線狀態、真實掃描／同步進度條、恢復連線與匯入按鈕）<br>   - `ProjectTreeFileView.tsx`（扁平化可見節點列、`CONTCAR`/`POSCAR` 切換、星號基準與批次分析列）<br>   - `ProjectElectronicGroupList.tsx`（零截斷搜尋、`B D P` 純文字能力標記與輔助計算切換）。 |
| **`src/components/electronic/ElectronicControlPanel.tsx`**<br>（2,181L） | 四態外殼＋4 大折疊表單＋rAF 滑桿／色票節流草稿全部擠在單一元件，且每次渲染重配 5 組選項陣列 | 1. 外殼改由 `RightPanelShell.tsx` 驅動；以 `useMemo` 穩定所有 `SegmentedControlOption` 陣列（修 A3-04）。<br>2. 將 4 大折疊表單拆至 `src/components/electronic/sections/`：<br>   - `ElectronicAxesSection.tsx`（版面、`±8 eV` / 完整能量軌道與鎖定、`10..200` DOS 滑桿、展寬、比例、字級）<br>   - `ElectronicProjectionSection.tsx`（Colorline/Fatband、預設集、M9.5 色盤連動軌域通道與自旋過濾）<br>   - `ElectronicBandGapSection.tsx`（帶隙摘要與 `copyTextToClipboard` 一鍵複製）<br>   - `ElectronicSourceFermiSection.tsx`（來源檔案狀態、手動能帶／DOS／費米覆寫下拉、費米模式與手動輸入）。 |
| **`src/components/electronic/ElectronicPlotCanvas.tsx`**<br>（3,050L） | 單檔混載空態快選／拖放區、固定頂列原地進度條、Pipeline B 手機抽屜 WAAPI FLIP 幾何動畫、`mouse`/`pen`/`touch` 三態指標與 `2.5x` 放大鏡狀態機 | 保留內部 `ElectronicPlotScene`（`memo` 純 SVG 曲線層）不動，拆出 4 支職責單一模組至 `src/components/electronic/`：<br>1. `usePlotMobileFlip.ts`（直向手機抽屜 WAAPI FLIP 與 60fps 跟手 GPU 縮放管線，嚴格隔離 Pipeline A）<br>2. `usePlotPointerLoupe.ts`（`mouse`/`pen`/`touch` 十字準星吸附與視口級放大鏡避讓狀態機）<br>3. `ElectronicEmptyState.tsx`（零 `accept=` 散檔拖放區、專案群組快選清單、`prompt` 內聯恢復連線條）<br>4. `ElectronicCanvasTopBar.tsx`（固定高度 `h-11`/`h-10` 頂列與 0px 跳動原地流式進度替換）。 |
| **`src/renderer/CrystalViewport.ts`**<br>（2,449L） | 單一類別包辦材質／PMREM 光照探測、離屏高解析截圖合成、觸控拾取輔助與主場景 `InstancedMesh` 管理 | 維持單一 `CrystalViewport` 公開類別簽章不變（嚴守 ADR-01/12），於 `src/renderer/` 拆出 3 支無 React 依賴輔助模組：<br>1. `ViewportMaterials.ts`（4 階卡通 `DataTexture`、四種材質集建構、`detectSoftwareGl`、`canRenderHalfFloatFbo` 與 PMREM 烘焙輔助）<br>2. `ViewportSnapshotExporter.ts`（離屏高解析 PNG 狀態保存／無條件還原、霧效隔離、`AxisGizmo` 與量測標籤 2D 合成及 `canvas.width = height = 0` 釋放）<br>3. `ViewportPicking.ts`（多指自癒指標追蹤、3D 射線去重與 `10px` 觸控近鄰補救計算）。 |
| **`src/App.tsx`**<br>（2,429L） | 根殼層同時組裝 10 個 Hooks、頂部雙浮動橫幅、全視窗拖放遮罩、10 個對話框＋3 個確認彈窗及 75/47 props 散列轉發 | 1. 抽離 **`src/components/WorkspaceBannerStack.tsx`**（PWA 更新橫幅、磁碟異動橫幅、跨視圖 `WarningBanner`、Zen 浮動退出鈕、全視窗拖放覆蓋層）。<br>2. 抽離 **`src/components/WorkspaceModalsHost.tsx`**（集中管理全部 `React.lazy` 對話框與未存檔／關分頁／髒分頁更新確認 `ModalShell`，以 `useExitPresence` 控制按需掛載）。<br>3. `App.tsx` 收斂至 `~950L` 乾淨組合根。 |

---

### 2.3 建置動態分包（A3-01 / A3-02）與核心 Hook `React.memo` 生效契約（A3-03 / A3-04）

1. **打破桶檔全量靜態耦合（`src/App.tsx`）**：
   - `App.tsx` 改為直接自具體子路徑匯入首屏常駐輕量外殼（`AppHeader`、`WorkspaceTabBar`、`CameraControlBar`、`EditorToolbar`、`InspectorPanel`、`ProjectTreeSidebar`、`ErrorBoundary`、`HitDisambiguationMenu`、`WorkspaceBannerStack`、`WorkspaceModalsHost`），**禁止**再由 `./components` 頂層桶檔匯入。
2. **非首屏重型視圖與全對話框 `React.lazy` 按需分包**：
   - 電子結構視圖群組：`ElectronicPlotCanvas`、`ElectronicControlPanel`、`ElectronicExportModal` 皆改用 `React.lazy`，首次點擊切換至 `[Band & DOS]` 時才載入（使 `plotLayout.ts` 3,714 行 SVG 引擎完全脫離 3D 首屏主包）。
   - 3D 與專案對話框群組：`ImportModal`、`ExportModal`、`SnapshotModal`、`BatchAnalysisModal`、`SlabBuilderModal`、`SupercellModal`、`BatchSelectModal`、`AddAtomModal`、`ShortcutsModal` 於 `WorkspaceModalsHost.tsx` 內以 `present` 條件包裹 `<Suspense fallback={null}>`，未開啟時 **0 載入、0 reconciler 開銷**。
   - 對稱性 WASM 膠水延遲載入（A3-02）：`src/symmetry/moyoAdapter.ts` 移除頂層靜態 `import '@spglib/moyo-wasm'`，改於 `MoyoSymmetryEngine.init()` 首次呼叫時執行 `await import('@spglib/moyo-wasm')` 與 `await import('@spglib/moyo-wasm/moyo_wasm_bg.wasm?url')`。
3. **`vite.config.ts` 決定性 `manualChunks` 切分**：
   - 於 `build.rollupOptions.output.manualChunks(id)` 明確分離：
     - `'react-vendor'`：`node_modules/react/`、`node_modules/react-dom/`、`node_modules/scheduler/`
     - `'three-vendor'`：`node_modules/three/`
   - **預期成效**：首屏入口包 `assets/index-*.js` 由 `1,852.40 kB` 降至 **`< 500 kB`**（消除 Vite 單包超限警告），且 Workbox `globPatterns` 自動將所有動態 chunks 與 `.wasm` 納入背景預快取，離線開啟任何對話框或能帶視圖維持 100% 零網路依賴。
4. **7 大核心 Hooks 回傳穩定化契約（A3-03）**：
   - `useElectronicWorkspace`、`useProjectWorkspace`、`useViewportSettings`、`useEditorSession`、`useStructureAnalysis`、`useWorkspaceTabs`、`useSymmetryState` 的最終 `return` 一律包裹 `useMemo`，且內部動作函式全部透過 `ref` 讀取易變狀態以維持**跨渲染恆定函式參照（stable action identity）**。
   - `App.tsx` 中依賴 `projectWorkspace` 或 `electronicWorkspace` 的事件處理器（如 `handleSelectElectronicGroup`、`handlePlotElectronicNode`）改為僅依賴解構後之穩定方法參照（如 `projectWorkspace.clearStaleActiveResourceForTarget`、`electronicWorkspace.loadElectronicFromGroup`），確保 `ElectronicPlotCanvas`、`ElectronicControlPanel`、`InspectorPanel` 與 `ProjectTreeSidebar` 的 `React.memo` 真正生效。

---

## 3. 三階段實作計畫、執行端分工與驗收標準

> **雙遠端治理與執行端路由原則（依 `AGENTS.md` §5、§6）**：
> - `aistudio` 遠端白名單回流**僅允許提取 `src/` 與 `tests/`**（以及最終收尾 Phase 之 4 份基準文檔），**嚴禁**由 `aistudio` 回流根目錄建置設定（`vite.config.ts`、`index.html`、`package.json`）。
> - 因此，凡屬 `src/` 與 `tests/` 之大規模程式碼修補、重構與單元測試，優先派發予 **AI Studio 之 `Gemini 4 Neon`（開啟 `<Plan Mode>` ＋ `Max` thinking effort）** 執行並於雲端跑完 `npm run check`，本機 Agent 不重複跑測試以節省配額；凡涉及根目錄 `vite.config.ts` / `index.html` / `package.json` 之 PWA 與 Rollup 分包配置，或高耦合跨檔白名單回流審核，則由 **本機 Agent** 按任務複雜度選用對應模型與 Thinking Effort 直接操刀。

---

### Phase 1：P0/P1 缺陷清零、深水區非同步競態、A1/A2 容錯、A4 PWA 修復與廢棄骨架清理

#### 3.1.1 建議執行端與模型／Thinking Effort 配置
- **Sub-phase 1A（`src/` ＋ `tests/` 核心缺陷、非同步競態與廢棄骨架清理）**：
  - **主力執行端**：**AI Studio — `Gemini 4 Neon`（`<Plan Mode>` + `Max` mode / 最高推理檔位）**。
  - **本機中繼與回流審核端**：**本機 Agent — `Gemini 4 Neon (Medium)` 或 `Gemini 4 Carbon (Medium)`**（負責 `aistudio-plan-relay` 派工、`grill-me` 方案核對、審核 `aistudio/main` Diff 確認無越界修改、執行 `src/` 與 `tests/` 白名單回流與原子化 Git commit；依規不在本機重跑 `npm run check`）。
  - *配置理由*：1A 修改全數落在 `src/` 與 `tests/` 白名單內，包含 8 項深水區時序競態（`DW-01` ~ `DW-08`）與 PWA 更新控制器邏輯，需 `4 Neon (Max)` 深度推演狀態轉換並在雲端完成 500+ 測試驗證。
- **Sub-phase 1B（根目錄 `vite.config.ts` ＋ `index.html` PWA 清單與 Workbox 快取修復）**：
  - **唯一執行端**：**本機 Agent — `Gemini 4 Neon (Medium)` 或 `Gemini 4 Carbon (Medium)` 直接操刀**。
  - *配置理由*：`vite.config.ts` 與 `index.html` 位於 AI Studio 白名單之外，且變更量極精簡（約 35 行配置），由本機 Agent 直接精準編輯並於本機實測預設 `/` 與 `/cell-studio/` 雙路徑 `vite build`，直接檢驗產出之 `dist/sw.js` 與 `dist/manifest.webmanifest`。

#### 3.1.2 精確修改與刪除範圍
- **Sub-phase 1A（AI Studio 執行範圍）**：
  - **P0/P1 回歸與深水區競態修補**：
    - `src/App.tsx`：修正 `:2304` `handleOpenProjectNode(node, 'preview')` 致命參數回歸（`DW-01`），加入 `openNodeSeqRef` 防快速連點搶焦點；修正 `:909` `handleSetGroupOverride` 合併既有覆寫（`DW-06`）；於點擊「立即更新」前接入 `anyTabDirty` 應用內 `ModalShell` 確認（`A4-04`）；將 `warningOverlayTopClass` 與浮動橫幅頂距改由 `isCompactAxisBar` / `headerTier` 驅動，移除殘留 `md:`（`A1-02`）。
    - `src/components/BatchAnalysisModal.tsx`：將 `onOpenProjectNodePreview` 正名為 `onOpenProjectNode`（對應 `DW-01`）。
    - `src/hooks/useElectronicWorkspace.ts`：實作 `committedSessionSnapshotRef` 確保 `cancelElectronicLoad()` 完整還原前次有效群組識別與監看路徑、失敗時清空殘留舊曲線，並於 `onProgress` 補齊 `reqSeq` / `signal.aborted` 守衛（`DW-02`）；接入 `electronicCacheGuard` 阻擋磁碟異動後之過期 Write-Through 覆寫與陳舊快取命中（`DW-03` / `A2-04`）。
    - `src/hooks/useProjectWorkspace.ts`：為 `hydrate()` 與 `reconnectHandle()` 補齊 `importSeqRef` 與句柄一致性競態守衛（`DW-04`）；建立 `cacheMutationEpochRef` / `pathMutationEpochMapRef` / `dirtyInvalidatedPathsRef` 與 `.catch()` 記憶體失效兜底（`DW-03` / `A2-04`）；於 `onSync` 校驗活躍 `watcherRef.current`（`DW-05`）。
    - `src/project/liveFolderSync.ts`：移除 `performSingleSync` 內 4 處 `&& trigger !== 'manual'` 漏洞，確保 `stop()` 後一律中止；將 `syncNow` 排隊消費 `if` 改為 `while` 迴圈（`DW-05`）；移除 `:890, :1259` 非空斷言（`A2-05`）。
    - `src/hooks/useEditorSession.ts`：同步更新 `handleExportSuccess` 之 `editorRef.current`（`DW-06`）；改從 `./warningBannerLogic` 匯入閘門純函式並消除對 `../components` 的匯入（`A1-01`）。
    - `src/renderer/CrystalViewport.ts`、`src/components/ViewportCanvas.tsx`、`src/components/SnapshotModal.tsx`、`src/components/electronic/ElectronicExportModal.tsx`：修補 `webglcontextlost` 下 `renderBusy` 重置與 GL 呼叫守衛、高解析離屏 `canvas` `width = height = 0` 即時釋放、`SnapshotModal` 卸載後遲到 `ObjectURL` 防護、跨投影無快照新分頁 `setProjection` 時序（`DW-07`），並於 `ViewportCanvas` 改以 `isBottomSheetMode` 控制 `AxisGizmo` 抽屜位移（`A1-02`）。
    - `src/analysis/structure/neighborSearch.ts`：新增 `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 鉗制病態退化晶胞格層展開（`DW-08`）。
  - **A1 / A2 / A4 狀態機與衛生清理**：
    - `src/symmetry/types.ts`、`src/components/SymmetryPanel.tsx`、`src/hooks/useSymmetryState.ts`、`src/hooks/warningBannerLogic.ts`（新檔下沉）、`src/components/warningBannerLogic.ts`（薄相容 re-export）：徹底解除 `hooks -> components` 反向依賴（`A1-01`）。
    - `src/motion/useImeAnchor.ts`：對齊 `data-input-profile` / `deviceProfile` 觸控判定（`A1-03`）。
    - `src/hooks/useStructureAnalysis.ts`（補 `.catch()`，`A2-01`）、`src/components/ImportModal.tsx`（選取器 `try/catch`，`A2-02`）、`src/components/ExportModal.tsx` 與 `src/components/VectorOverlaySection.tsx`（`copyTimerRef` 與卸載清理，`A2-03`）。
    - `src/io/cifParser.ts`、`src/analysis/electronic/plotLayout.ts`、`src/project/electronicGrouping.ts`、`src/components/AnalysisPanel.tsx`：以區域變數型別窄化清零高風險非空斷言（`A2-05`）。
    - `src/hooks/appVersionController.ts`、`src/components/ShortcutsModal.tsx`、`src/i18n/{en,zh-TW}.ts`：新增線上檢查失敗 `'error'` 狀態（`A4-02`）、回退 `SKIP_WAITING` 等待 `controllerchange`（`A4-03`）、`applyUpdate()` `5000ms` 逾時復歸 `isApplyingUpdate: false`（`A4-04`）及未存檔更新確認雙語鍵值。
    - **刪除廢棄檔案（`A5-06` / `A1-04`）**：刪除 `src/components/electronic/ElectronicControlSkeleton.tsx`（667L）與 `src/components/electronic/ElectronicWorkspaceSkeleton.tsx`（290L），更新 `src/components/electronic/index.ts` 並同步移除雙語孤兒鍵 `electronic.phase3Notice`；清理 `ElectronicControlPanel.tsx` 與 `ElectronicPlotCanvas.tsx` 內 3 處含 `accept=` 字樣之註解（`A1-05`）；合併 `src/index.css` 重複觸控滑桿規則（`A5-07`）。
  - **針對性回歸測試**：於既有 `tests/hooks/appVersionController.test.ts`、`tests/project/liveFolderSync.test.ts` 等同步補上 Phase 1 狀態機修正斷言。
- **Sub-phase 1B（本機 Agent 執行範圍）**：
  - `vite.config.ts`：移除冗餘 `includeAssets`（`A4-01`）、補齊 `manifest.id: base` 與 192/512 圖示 `purpose: 'any'`（`A4-06` / `A4-08`）、新增 Google Fonts `workbox.runtimeCaching`（`A4-05`）。
  - `index.html`：補齊 `<meta name="description">`、`mobile-web-app-capable` 與 `apple-mobile-web-app-*` standalone 標籤（`A4-06`）。

#### 3.1.3 嚴格唯讀邊界
- `src/core/*`、`package.json`、`.github/workflows/deploy.yml`、`public/icons/*`、`docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`、`PROJECT_STATE.md`、`docs/archive/*`。
- Sub-phase 1A 嚴禁觸碰 `vite.config.ts` 與 `index.html`。

#### 3.1.4 Phase 1 驗收標準
1. `src/hooks/` 全目錄對 `src/components/` 達成 **0 處 `import` / `import type`**；兩支廢棄電子骨架檔已徹底移除。
2. `BatchAnalysisModal` 在專案節點模式下點擊任一結構列可 100% 正常開啟固定 3D 分頁（不再出現 `"preview"` 找無檔案錯誤）。
3. 電子結構串流途中點擊「取消」100% 還原前一群組標題、高亮與監看路徑；串流期間發生磁碟異動絕不把陳舊結果寫回 `electronic_cache`。
4. 雙路徑（`VITE_BASE_PATH=/` 與 `/cell-studio/`）建置產出之 `dist/sw.js` 中 3 張 `app-icon-*.png` 各僅出現 **1 次**（消除 506 KiB 重複條目），且含 Google Fonts `runtimeCaching` 規則；`dist/manifest.webmanifest` 含明確 `"id"`。
5. `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過，且 `docs/DESIGN_SYSTEM.md` 6 項靜態紅線掃描（含無過濾之原始 `accept=` 字串搜尋）達成 **全庫 `src/` 0 命中**。

---

### Phase 2：A3 動態分包與 `React.memo` 修復、`src/platform/` 抽象層落地、2.B T1 模組拆解與 Prop Drilling 收斂

#### 3.2.1 建議執行端與模型／Thinking Effort 配置
- **Sub-phase 2A（`src/platform/` 落地、`moyoAdapter` 動態載入、7 大 Hook `useMemo` 穩定化、6 大 T1 熱點拆解與 75/47 Props 分域收斂、`App.tsx` `React.lazy` 改造）**：
  - **主力執行端**：**AI Studio — `Gemini 4 Neon`（`<Plan Mode>` + `Max` mode / 最高推理檔位）**（若單輪變更檔案超過 20 支，可於 Plan 核准後拆為「2A-1：`src/platform/` ＋ Hook memo 化 ＋ `moyoAdapter`」與「2A-2：T1 面板／畫布／`CrystalViewport`／`App.tsx` 拆解與 `React.lazy`」兩次連續提交以確保零截斷）。
  - **本機架構守門與回流審核端**：**本機 Agent — `Gemini 4 Carbon (High)`**。
  - *配置理由*：Phase 2 涉及跨 ~25 支檔案的介面搬移、分域 Props 重組與 `React.lazy` 邊界切分，是架構退化風險最高的一環；由 AI Studio `4 Neon (Max)` 承擔高 Token 產碼與編譯測試，並由本機 **`Gemini 4 Carbon (High)`** 進行深度架構 Diff 審查（嚴查有無誤拆 T3 演算法檔、有無破壞無頭隔離、有無遺漏 `useExitPresence` 退場動畫或 Three.js `dispose` 鏈路；若回流後有細部跨檔邊界需精修，由本機 `4 Carbon (High)` 直接以 `apply_edits` 精準收尾）。
- **Sub-phase 2B（`vite.config.ts` `manualChunks` 廠商包拆分與建置產物剖析）**：
  - **唯一執行端**：**本機 Agent — `Gemini 4 Carbon (Medium)` 或 `Gemini 4 Neon (Medium)` 直接操刀**。
  - *配置理由*：修改根目錄 `vite.config.ts` 配置 `build.rollupOptions.output.manualChunks`，並於本機執行雙路徑 `vite build` 實測各 chunk 原始與 gzip 體積，驗證首屏 `index-*.js < 500 kB` 且無循環 chunk 警告。

#### 3.2.2 精確修改與新增檔案範圍
- **新增 `src/platform/` 統一平台 I/O 層（4 檔 ＋ 1 測試檔）**：
  - `src/platform/types.ts`、`src/platform/webTypes.ts`、`src/platform/webPlatform.ts`、`src/platform/index.ts` 及 `tests/platform/webPlatform.test.ts`。
  - 遷移下載與剪貼簿呼叫端：`ExportModal.tsx`、`SnapshotModal.tsx`、`ElectronicExportModal.tsx`、`AnalysisPanel.tsx`、`BatchAnalysisModal.tsx`、`VectorOverlaySection.tsx`、`ElectronicControlPanel.tsx`，並將 `src/project/handleStorage.ts` 與 `src/project/liveFolderSync.ts` 之實驗性宿主探測收斂至 `src/platform/webTypes.ts`。
- **A3-02 對稱性動態分包**：
  - `src/symmetry/moyoAdapter.ts`：改為於 `init()` 內動態 `await import('@spglib/moyo-wasm')` 與 `.wasm?url`。
- **A3-03 / A3-04 / A3-06 核心 Hook `useMemo` 與 `React.memo` 生效加固**：
  - `src/hooks/{useElectronicWorkspace,useProjectWorkspace,useViewportSettings,useEditorSession,useStructureAnalysis,useWorkspaceTabs,useSymmetryState}.ts`：穩定所有動作回呼並以 `useMemo` 包裹回傳物件。
  - 為 `InspectorPanel`、`ProjectTreeSidebar`、`ControlPanel`、`AnalysisPanel`、`SymmetryPanel`、`AtomEditSection` 補齊有效 `React.memo` 邊界。
- **2.B 六大 T1 熱點拆解與 Prop Drilling 收斂**：
  - 新增共用外殼：`src/components/RightPanelShell.tsx`。
  - `InspectorPanel.tsx`：75 個扁平 props 收斂為 5 組分域 `useMemo` Slices（`layout`、`inspect`、`display`、`symmetry`、`analysis`）。
  - `ProjectTreeSidebar.tsx` ＋ `src/components/project/{ProjectConnectionBar,ProjectTreeFileView,ProjectElectronicGroupList}.tsx`：47 個扁平 props 收斂為 4 組分域 Slices（`layout`、`tree`、`electronic`、`liveSync`）。
  - `ElectronicControlPanel.tsx` ＋ `src/components/electronic/sections/{ElectronicAxesSection,ElectronicProjectionSection,ElectronicBandGapSection,ElectronicSourceFermiSection}.tsx`：接入 `RightPanelShell` 並以 `useMemo` 穩定分段控制選項陣列。
  - `ElectronicPlotCanvas.tsx` ＋ `src/components/electronic/{usePlotMobileFlip.ts,usePlotPointerLoupe.ts,ElectronicEmptyState.tsx,ElectronicCanvasTopBar.tsx}`。
  - `CrystalViewport.ts` ＋ `src/renderer/{ViewportMaterials.ts,ViewportSnapshotExporter.ts,ViewportPicking.ts}`。
  - `src/App.tsx` ＋ `src/components/{WorkspaceBannerStack.tsx,WorkspaceModalsHost.tsx}`：移除 `./components` 桶檔靜態匯入，全面對電子視圖與全數對話框啟用 `React.lazy` 按需分包。
- **Sub-phase 2B（本機 Agent 範圍）**：
  - `vite.config.ts`：新增 `build.rollupOptions.output.manualChunks`（拆分 `react-vendor` 與 `three-vendor`）。

#### 3.2.3 嚴格唯讀邊界
- **絕對禁止修改或拆解**：`src/core/*`、2.2.1 節所列全部 **T3 高內聚純演算法與協定模組**（含 `slabBuilder.ts`、`zipReader.ts`、`bandGap.ts`、`procarParser.ts`、`plotLayout.ts`、`renderingMath.ts`、`bondDetection.ts`、`sceneBuilder.ts`、`workspaceTabs.ts`、`projectStorage.ts` 等）、`package.json`、4 份基準文檔（留待 Phase 3 收尾統一同步）。

#### 3.2.4 Phase 2 驗收標準
1. **分包體積硬指標**：`vite build` 零 `> 500 kB` 主入口包警告；首屏入口 `assets/index-*.js` 原始體積由 `1,852.40 kB` 降至 **`< 500 kB`**；`@spglib/moyo-wasm` JS 膠水、`plotLayout` 電子繪圖引擎與各大型 Modal 均拆為獨立按需載入 chunk，且全數收錄於 `dist/sw.js` 離線預快取清單。
2. **Prop Drilling 與耦合度硬指標**：`InspectorPanel` 頂層 props 數由 `75` 降至 **`<= 6`**（分域結構化物件），`ProjectTreeSidebar` 頂層 props 數由 `47` 降至 **`<= 5`**，`App.tsx` 行數降至 **`<= 1,100` 行**。
3. **平台 I/O 收斂硬指標**：`src/components/` 全目錄 **0 處** 直接呼叫 `document.execCommand('copy')`、`navigator.clipboard.writeText` 或手寫 `<a download>` `URL.createObjectURL` 下載樣板（預覽圖片之 `<img>` ObjectURL 除外），全數經由 `src/platform/` 統一介面執行；`src/platform/` 對 React 與 Three.js 保持 **0 匯入**。
4. **零行為偏移**：四態面板（`docked` / `overlay-drawer` / `compact-landscape` / `bottom-sheet`）滑動與磁吸手勢、150ms 彈窗進退場、雙視圖切換保留單一 WebGL Context、高解析 PNG / SVG 出圖與既有全套測試 100% 通過。

---

### Phase 3：補齊 A5-03 關鍵並發／容錯／物理邊界測試、跨裝置回歸與 `v1.0.0` 基準文檔同步封版

#### 3.3.1 建議執行端與模型／Thinking Effort 配置
- **Sub-phase 3A（補齊 `tests/` 並發競態／句柄限流／Hook 整合／物理邊界測試 ＋ 同步更新 4 份基準文檔含修正 A4-09 圖示檔名漂移）**：
  - **主力執行端**：**AI Studio — `Gemini 4 Neon`（`<Plan Mode>` + `Max` mode / 最高推理檔位）**。
  - **本機測試品質與文檔審核端**：**本機 Agent — `Gemini 4 Carbon (High)`**（嚴格審核新增測試是否使用真實受控 Deferred Promise / 故障注入驗證競態而非流於表層 mock，並核對 4 份基準文檔與實際架構 100% 對齊）。
- **Sub-phase 3B（`v1.0.0` 版號三處同步對齊、終端雙路徑全量驗證與發版前準備）**：
  - **唯一執行端**：**本機 Agent — `Gemini 4 Carbon (Medium)` 或 `Gemini 4 Neon (Medium)` 直接操刀**。
  - *配置理由*：同步更新 `package.json`（`"version": "1.0.0"`，不動依賴）、`vite.config.ts`（`__APP_VERSION__: JSON.stringify('1.0.0')`）與 `src/hooks/appVersionController.ts`（`FALLBACK_APP_VERSION = '1.0.0'`），執行封版前最終一次本機 `npm.cmd run check`、雙路徑 PWA 預快取稽核與 6 項設計系統靜態紅線掃描（遵循 `cellstudio-backport-and-release` SOP；未經使用者明確下令前，絕不自動合併 `main` 或推送至 `origin`）。

#### 3.3.2 精確修改與新增檔案範圍
- **新增與擴充測試集（`tests/`，消解 `A5-03`）**：
  1. `tests/project/handleStorage.test.ts`（新檔）：測試 `createHandleConcurrencyLimiter(4)` FIFO 並發上限、佇列異常釋放鎖（無死鎖）、`openHandleFileStreamWithMeta` 單次解析真實 `totalBytes`、ZIP 魔數驗證與權限拒絕錯誤分類。
  2. `tests/hooks/electronicWorkspaceConcurrency.test.ts`（新檔）：以受控 Deferred Stream 驗證快速連切群組 A -> B -> C 之 `AbortSignal` 中止、中途點擊 `cancelElectronicLoad()` 完整還原群組 A 標題／路徑（防回歸 `DW-02`）、以及串流期間發生磁碟異動阻擋過期 Write-Through 覆寫 `electronic_cache`（防回歸 `DW-03`）。
  3. `tests/hooks/projectWorkspaceResilience.test.ts`（新檔）：驗證冷啟動 `hydrate()` 期間使用者立即匯入新專案不被舊快取覆寫（防回歸 `DW-04`）、`ProjectFolderWatcher.stop()` 後在途 `manual` 同步嚴格中止不回寫（防回歸 `DW-05`）、權限中途降級 `'granted' -> 'prompt'` 保留既有檔案樹與快取命中行為。
  4. `tests/hooks/workspaceMemoAndTabs.test.ts`（新檔）：驗證 7 大 Hook 回傳參照穩定性（無關狀態更新時 `React.memo` 子元件重繪次數為 `0`，防回歸 `A3-03`）、`handleExportSuccess` 同步更新 `editorRef.current.isDirty`（防回歸 `DW-06`）、12 分頁上限與髒分頁更新攔截（`A4-04`）。
  5. `tests/analysis/physicsBoundaries.test.ts`（新檔或擴充既有 `tests/analysis/` 與 `tests/viewer/`）：涵蓋 0 原子／單原子晶胞安全退回、極端斜交／病態扁平晶胞（$h_i = 10^{-3}\text{ \AA}$）於 `neighborSearch` 觸發 `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 毫秒級返回不凍結（防回歸 `DW-08`）、`> 2000` 原子自動降載、`> 500` 原子停用自動對稱，以及 `ISPIN=2` 半金屬（Half-metal）與跨自旋簡併極值判定。
- **4 份基準文檔同步更新（邁向 `v1.0.0`）**：
  - `docs/ARCHITECTURE.md`：於分層矩陣補入 `src/platform/` 無頭平台適配層、記錄 `RightPanelShell` / `WorkspaceModalsHost` / `ViewportMaterials` 等 T1 拆解後結構、動態分包架構與非同步世代競態防護契約。
  - `docs/COMPONENTS.md`：同步更新新增之子元件與分域 Props Slices 索引，移除任何過時參數描述。
  - `docs/DECISIONS.md`：修正 **A4-09** 舊圖示檔名漂移（將 ADR-09 中 `%BASE_URL%icons/icon.svg` 更新為實際 `%BASE_URL%icons/app-icon-192x192.png` 與 `app-icon-*.png`），並新增 ADR 記錄 `v1.0.0` 統一 `src/platform/` 邊界、動態分包與電子快取世代一致性契約。
  - `PROJECT_STATE.md`：修正 **A4-09** 檔案結構樹中 `public/icons/` 圖示檔名為 `app-icon-192x192.png, app-icon-512x512.png, app-icon-maskable-512x512.png`，更新 `src/` 最新目錄樹、測試總數與 `v1.0.0` 里程碑結案紀錄。
- **Sub-phase 3B 版號封板對齊**：
  - `package.json`（僅第 4 行 `"version": "1.0.0"`）、`vite.config.ts`（`__APP_VERSION__: JSON.stringify('1.0.0')`）、`src/hooks/appVersionController.ts`（`FALLBACK_APP_VERSION = '1.0.0'`）及對應版本斷言測試。

#### 3.3.3 嚴格唯讀邊界
- `src/core/*`、`package.json` 所有依賴區塊（`dependencies` / `devDependencies` / `package-lock.json` 依賴樹）、`docs/archive/*`、業務功能與 UI 視覺樣式（Phase 3 嚴禁再夾帶未經核准之 UI 改動）。

#### 3.3.4 Phase 3（`v1.0.0` 封版）總驗收標準
1. **全自動品質閘門**：`npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）於預設 `/` 與 `VITE_BASE_PATH=/cell-studio/` 雙路徑 100% 通過；新增並發／容錯／物理邊界測試全數綠燈，無任何 flaky 計時器依賴。
2. **設計系統與架構隔離 6+2 靜態稽核 0 違規**：
   - `transition-all` / `transition: all`：**0 命中**
   - `< 13px` 字級（含 SVG `viewBox` 字級）：**0 命中**
   - 硬編碼 Tailwind `slate` / `sky` / `emerald` 色票：**0 命中**
   - 嵌套圓角卡片與 `uppercase` + `tracking-` 裝飾膠囊：**0 命中**
   - UI 文案與 `src/` 程式碼中之 em-dash 或前後帶空白 en-dash：**0 命中**
   - `src/` 內 `accept=`（含註解與 JSX）：**0 命中**
   - 無頭層（`core` / `editor` / `io` / `viewer` / `analysis` / `project` 核心 / `platform`）非法匯入 React / Three.js / WASM：**0 命中**；`src/hooks/` 反向匯入 `src/components/`：**0 命中**。
3. **版本與文檔一致性**：`__APP_VERSION__`、`FALLBACK_APP_VERSION`、`package.json` 與 4 份基準文檔版號一致對齊 `v1.0.0`，圖示資產紀錄與 `public/icons/app-icon-*.png` 100% 一致，隨時具備合併 `main` 並打標發布 `v1.0.0` 之條件。
