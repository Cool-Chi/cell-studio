# CellStudio — M10.7 正式發布前全方位體驗收斂、行動雙工排版與手勢動效完善規格書

## 1. 里程碑目標與嚴格邊界
- **M10.7 目標**：將已完成核心功能的 CellStudio（涵蓋 M10.5.1 / M10.5.2 手機效能修復）收斂至「自用、實驗室內部與指導教授展示」可直接正式發布的產品水準。本階段不新增大型科學計算模組，專注四大面向：
  1. **雙視圖上下文統一與快捷流暢度**：消除 `AppHeader` 在 `Band & DOS` 視圖的 3D 殘留與重複主匯出鈕、實作 3D 結構與電子結構群組同材料一鍵互跳、新增一鍵純淨展示（Zen）模式、隔離雙視圖鍵盤快捷鍵，並將系統 `infoNotice` 升級為跨視圖可見且自動消失之輕量通知。
  2. **行動端「邊看邊調」與設置面板瘦身**：將 `AnalysisPanel` 全面改為帶關鍵指標摘要之折疊區段；精簡 `ControlPanel`（`Display`）預設展開項並補齊摘要；重排 `ElectronicControlPanel` 載入後順序（調參滑桿與軌域置頂、來源與帶隙收合附摘要）、壓縮行動端 `ElectronicPlotCanvas` 頂列為單行緊湊條，並持久化常用電子繪圖樣式與提供「跨群組鎖定能量視窗」。
  3. **手勢與微動效一致性**：新增零 Re-render GPU 物理左滑關閉手勢（`useSwipeDismissDrawer`）支援左側專案檔案樹行動抽屜，補齊雙視圖切換與磁碟異動提示條之微過渡動效。
  4. **正式發布容錯與收尾**：完成 i18n Phase 3（清查並中文化 `src/hooks/` 全部動態通知與復原標籤）、新增分層 React `ErrorBoundary`、新增快捷鍵與手勢速查對話框（`ShortcutsModal`），並將 M10.5.1、M10.5.2 與 M10.7 全數同步至 4 份基準文檔。
- **嚴格唯讀邊界**：
  - `src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/`、`src/analysis/` **全數禁止修改**。
  - `src/project/` 僅允許於 `src/project/electronicGrouping.ts` 與 `src/project/index.ts` 新增 2 個純查詢輔助函式（不更動掃描、快取、句柄或同步邏輯）。
  - **零新增 npm 套件**：維持既有 `package.json`（ADR-10）。
- **設計系統與防回歸紅線（依 `docs/DESIGN_SYSTEM.md` 與 `docs/DECISIONS.md`）**：
  - 零 `transition-all` / `transition: all`；零 `< 13px` 文字；零硬編碼 `slate/sky/emerald`；零嵌套圓角卡片與裝飾膠囊（所有區段摘要與狀態標記僅用等寬純文字）；全站 `<input type="file">` 零 `accept=` 屬性（ADR-02 / ADR-43）。
  - UI 文案與程式碼中嚴禁出現 em-dash（`—`）或前後帶空白的 en-dash（` – `）。
  - 保留單一 WebGL Context 與 `ViewportCanvas` 常駐掛載（ADR-12 / ADR-38）；保留行動 `half` 態真實重框與定錨提交（ADR-13）；`src/motion/` 動效期間嚴禁呼叫 `setState` 且須支援 `prefers-reduced-motion: reduce`（ADR-15）。
  - 同步維護 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 並通過 `tests/i18n/i18n.test.ts`。

---

## 2. Phase 1：雙視圖上下文統一、同材料一鍵互跳、純淨展示模式與跨視圖自動通知

**修改範圍**：`src/project/electronicGrouping.ts`、`src/project/index.ts`、`tests/project/electronicGrouping.test.ts`、`src/hooks/useKeyboardShortcuts.ts`、`src/components/AppHeader.tsx`、`src/components/WarningBanner.tsx`、`src/App.tsx`、`src/i18n/en.ts`、`src/i18n/zh-TW.ts`。

### 2.1 同材料 3D ⇄ 電子結構純查詢配對（`src/project/electronicGrouping.ts`）
- 新增兩個無副作用純函式並補上單元測試：
  1. `findElectronicGroupForStructureNode(groups, projectIndex, structureNodeId): ElectronicGroup | null`：
     - 依目前 3D 檢視中的計算節點（例如 `Sn/relax` 或 `Mn/ISPIN2/relax`），依序精確匹配：同節點本身 -> 共享同一 `containerNodeId`（材料容器）之 Primary 群組 -> 最近共同祖先容器下唯一之 Primary 群組（若為 `bulk/Cs` 等輔助目錄則可回退匹配對應 Auxiliary 群組）。
  2. `findPrimaryStructureNodeForElectronicGroup(group, projectIndex): ProjectTreeNode | null`：
     - 依目前檢視中的 `ElectronicGroup`（例如 `Sn` 或 `Mn / ISPIN2`），於其容器下依優先順序尋找具結構檔之計算節點：`relax` 階段 -> `scf` 階段 -> `band` / `dos` 階段 -> 容器自身或子節點首個含 `primaryStructurePath` 之計算節點。

### 2.2 `AppHeader.tsx` 上下文自適應與單一主匯出 CTA
- **左側上下文標題隨 `mainView` 切換**：
  - `mainView === '3d'`：維持顯示 `formula`、`sourceLabel` 與 `Modified` 標記。
  - `mainView === 'electronic'`：改為顯示當前電子結構群組名稱（`electronicGroupName`）與簡潔帶隙純文字（例如 `2.31 eV · Direct` 或 `Metal`），不再誤顯示背後 3D 晶體的化學式與 `Modified`。
- **單一主匯出 CTA 路由統一**：
  - `mainView === '3d'`：頂部 `Export` 主按鈕開啟 3D `ExportModal`。
  - `mainView === 'electronic'`：頂部 `Export` 主按鈕直接開啟 `ElectronicExportModal`（尚無電子資料時設為 `disabled`），消除全站重複主按鈕。
- **同材料一鍵互跳按鈕**：
  - 當存在對應之同材料目標時（3D 視圖存在匹配之 `ElectronicGroup`，或電子視圖存在匹配之結構節點），於 `AppHeader` 視圖切換器旁（桌面）與行動端 `More` 選單顯示精簡上下文跳轉動作（如「跳至 `Sn` 能帶/DOS」或「開啟 `Sn` 3D 結構」），單鍵完成切視圖＋載入對應目標。
- **純淨展示模式（Zen Mode）與速查入口**：
  - 桌面端於右側工具區新增精簡圖示鈕：「純淨展示模式（Zen）」（與 Phase 3 串接之 `?` 快捷鍵速查鈕預留槽位或一併放上）；`< 640px` 行動端收入 `More` 選單，確保 `390px` 頂部列絕不擁擠或溢位。

### 2.3 一鍵純淨展示模式（`App.tsx`）
- 新增 `zenMode: boolean` 狀態：
  - 開啟時同步隱藏左側 `ProjectTreeSidebar`、右側 `InspectorPanel` / `ElectronicControlPanel`、`WorkspaceTabBar`、3D 底部浮動 `ViewportEditorBars`（3D 模式下可保留左上精簡 `CameraControlBar` 或一併收起僅留畫布，建議連同 `CameraControlBar` 與 `ElectronicPlotCanvas` 頂部工具列一併隱藏以達成極致展示畫幅）。
  - 畫布右上角懸浮一顆低干擾半透明「退出展示（Esc）」按鈕（支援觸控點擊與 `Escape` 退出），且退出時還原進入前之左右邊欄展開狀態；3D 視口與 SVG 自適應 `ResizeObserver` 自動平滑填滿全幅。

### 2.4 跨視圖 `WarningBanner` 與自動消失 `infoNotice`
- 將 `WarningBanner` 容器由 `mainView === '3d'` 內部移至雙視圖共用的主畫布外層容器（避開 `staleActiveResource` 橫幅重疊），使專案同步、句柄重連與電子工作區提示在兩種視圖皆清晰可見。
- 為 `infoNotice` 新增自動消失計時器（預設 `3500ms`）：
  - 每次 `infoNotice` 更新重置計時器；滑鼠懸停或鍵盤聚焦於通知橫幅時暫停倒數，移開後恢復。
  - 進退場採 `useExitPresence`（`150ms` 純 `opacity` + `translateY` 過渡，支援 `prefers-reduced-motion: reduce`）；仍保留手動關閉按鈕。
  - `parseError`、`operationError` 與結構 `warnings` **維持不自動消失**，確保重要科學警告不會遺漏。

### 2.5 雙視圖鍵盤快捷鍵嚴格隔離（`src/hooks/useKeyboardShortcuts.ts`、`src/App.tsx`）
- 擴充 `useKeyboardShortcuts` 接收 `mainView: '3d' | 'electronic'`、`zenMode` 與對應回呼：
  - 3D 編輯快捷鍵（`Ctrl/Cmd+Z`、`Ctrl/Cmd+Shift+Z` / `Ctrl+Y`、`Delete` / `Backspace`、`Escape` 清除選取與消歧選單）**僅於 `mainView === '3d'` 且無 Modal 開啟時觸發**，徹底杜絕於 `Band & DOS` 視圖誤刪或撤銷背後 3D 結構。
  - 跨視圖安全快捷鍵（無輸入焦點且無 Modal 開啟時）：`Escape` 優先退出 `zenMode`；`Shift+F`（或單鍵 `z`？為避免與中文輸入法或文字框衝突，統一採用無輸入焦點時之單鍵 `F` 切換純淨展示模式、`?` 開啟 Phase 3 速查彈窗）。

---

## 3. Phase 2：設置面板全面瘦身、手機雙工「邊看邊調」與繪圖樣式鎖定

**修改範圍**：`src/components/AnalysisPanel.tsx`、`src/components/ControlPanel.tsx`、`src/components/InspectorPanel.tsx`、`src/components/electronic/ElectronicControlPanel.tsx`、`src/components/electronic/ElectronicPlotCanvas.tsx`、`src/hooks/useElectronicWorkspace.ts`、`src/i18n/en.ts`、`src/i18n/zh-TW.ts`、`tests/`。

### 3.1 `AnalysisPanel.tsx` 全區段折疊重構與精簡摘要（徹底解決滑太長）
- 頂部「來源與動作列」維持精簡單行（來源名稱＋`Markdown` / `CSV` / `Batch` 三顆緊湊按鈕），並新增一顆低調純文字切換鈕「全部收合 / 全部展開」。
- 將其餘 5 大區段全面由扁平 `<section>` 遷移至設計系統原語 **`CollapsibleSection`**，且每個區段標題右側一律附帶高資訊密度等寬純文字 `summary`（零裝飾膠囊）：
  1. **基準對照（Reference Comparison）**：
     - 摘要：有基準時顯示 `ΔV +1.42%`（或 `Ref` 狀態）；預設**展開**（若無可選基準且僅 1 分頁時預設**收合**）。
  2. **晶格參數與偽立方常數（Lattice & Pseudocubic）**：
     - 摘要：顯示 `a_pc 5.874 Å · Z=8`；預設**收合**（因 `Inspect` 分頁已展示完整 $a, b, c, \alpha, \beta, \gamma, V$，需要手動調整 $Z$ 或檢視細節時一鍵展開）。
  3. **鈣鈦礦容忍與八面體因子（Perovskite $t / \mu$）**：
     - 摘要：若為鈣鈦礦顯示 `t 0.862 · μ 0.607`，否則顯示 `-`；偵測為鈣鈦礦時預設**展開**，非鈣鈦礦預設**收合**。
  4. **成對鍵長與配位數（Pairwise Distances & CN）**：
     - 摘要：顯示主鍵均長或總組數（如 `Pb-Br 2.94 Å` 或 `4 pairs`）；預設**展開**（為高頻查閱區）。
  5. **八面體畸變與傾斜角（Octahedral Distortion & Tilting）**：
     - 摘要：顯示 `D 0.004 · φ 8.2°`（或無八面體時略去）；預設**收合**（需點選八面體／橋接 3D 高亮時一鍵展開，於手機 `half` 態點開即可邊看 3D 邊點列高亮）。
- 針對行動端（`< md`）收緊 `InspectorPanel` 內容區內距為 `p-3 md:p-4`，大幅提升 `half` 抽屜內單屏可見密度。

### 3.2 `ControlPanel.tsx`（`Display` 分頁）預設展開瘦身與全區段摘要
- 保留 ADR-26 的 7 個 CSS Grid 平滑折疊區段結構，補齊前 3 區的純文字 `summary`：
  - `Rendering`：顯示當前著色名稱（如 `Standard` / `Toon`）與啟用特效計數（如 `+1`）。
  - `Element colors`：顯示當前色盤名（`CPK` / `VESTA` / `Muted`）與覆寫元素數。
  - `Geometry`：顯示顯示模式與原子比例（如 `Ball & stick · 0.45×`）。
- 調整 `DEFAULT_EXPANDED_SECTIONS` 為高頻調參最簡組合：
  - 預設展開：**`geometry: true`**、**`bondRules: true`**（共 2 區，讓手機 `half` 抽屜一打開就能直接切球棍／多面體模式、調原子比例與化學鍵規則）。
  - 預設收合：**`rendering: false`**、**`elementColors: false`**、**`polyhedra: false`**、**`latticePlanes: false`**、**`vectorField: false`**（全部於標題列呈現即時摘要，一鍵展開）。

### 3.3 `ElectronicControlPanel.tsx` 與 `ElectronicPlotCanvas.tsx` 行動雙工調參優化
- **消除重複匯出鈕**：移除 `ElectronicControlPanel` 頂部佔用 54px 高度的固定主匯出按鈕（統一由 `AppHeader` 主 `Export` 按鈕負責，桌面端 `ElectronicPlotCanvas` 工具列亦不再重複放主按鈕，僅保留高頻切換控制）。
- **重排 `ElectronicControlPanel` 區段順序與智慧預設展開**：
  - 頂部保留極緊湊單行「群組快切下拉選單（當專案有電子群組時）」；
  - 有資料時將高頻調參區段置頂，順序調整為：
    1. **版面與座標軸（`Layout & Axes`）** — 預設**展開**（能量雙端滑桿、能隙斷口、DOS 上限、高斯展寬立即觸手可及）。
    2. **投影軌域與自旋樣式（`Projection & Spin`）** — 有 `PROCAR` / PDOS / `ISPIN=2` 時顯示，預設**展開**（摘要顯示啟用通道數）。
    3. **帶隙分析摘要（`Band Gap Summary`）** — 預設**收合**，標題摘要直接顯示 `2.312 eV · Direct` 或 `Metal`（需複製或看 VBM/CBM 細項時一鍵展開）。
    4. **資料來源與費米能階（`Data Source & Fermi`）** — 載入資料後預設**收合**（無資料時預設展開），標題摘要顯示 `E_F 1.23 eV`。
  - 行動端收緊內距（`px-3 py-1`），大幅改善在 `half` 抽屜拉開時邊拖滑桿邊看上方圖表的操作效率。
- **壓縮 `ElectronicPlotCanvas` 頂部工具列（行動端不折行搶畫面）**：
  - 桌面端（`>= md`）維持精簡單行工具列（群組名、帶隙、版面／投影快速切換、VBM/CBM 標註循環鈕、補檔鈕）。
  - 行動端（`< md`）改為嚴格單行緊湊列（`h-10` 橫向無捲軸微捲動或僅保留：群組名＋帶隙純文字＋最精簡 `Layout` / `Projection` 切換，移除已於面板與頂部列存在的重複補檔／匯出鈕），將手機 `half` 態剩餘垂直預覽高度最大化。

### 3.4 電子繪圖樣式持久化與「跨群組鎖定能量視窗」（`src/hooks/useElectronicWorkspace.ts`）
- 將高頻個人繪圖偏好（`dosSmearing`、`lineWidth`、`dosFillOpacity`、`aspectRatioPreset`、`fontScale`、`showLegend`、`projectionStyle`、`fatbandScale`、`spinDownDashed`、`skipBandGap`、`lockEnergyWindow`）輕量持久化至 `localStorage`（獨立 Key `cellstudio-electronic-plot-prefs-v1`，讀取時嚴格做型別與數值範圍驗證，異常回退預設）。
- 新增 `lockEnergyWindow: boolean` 開關（置於 `ElectronicControlPanel` 能量視窗滑桿旁）：
  - `false`（預設）：切換專案群組時自動適配新群組的預設能量視窗。
  - `true`：切換不同摻雜群組（如 `Vanilla -> K -> Rb -> Sn -> Ge -> Mn -> Cl -> I`）時鎖定沿用當前 `[E_min, E_max]`，方便論文同尺度橫向對照。

---

## 4. Phase 3：側邊檔案樹左滑關閉手勢、微動效對齊、i18n Phase 3、ErrorBoundary、速查彈窗與基準文檔收尾

**修改範圍**：新增 `src/motion/useSwipeDismissDrawer.ts`、`tests/motion/useSwipeDismissDrawer.test.ts`、`src/components/ErrorBoundary.tsx`、`src/components/ShortcutsModal.tsx`，更新 `src/motion/index.ts`、`src/components/ProjectTreeSidebar.tsx`、`src/components/AppHeader.tsx`、`src/App.tsx`、`src/hooks/*.ts`（i18n Phase 3）、`src/i18n/en.ts`、`src/i18n/zh-TW.ts`、`docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`、`PROJECT_STATE.md`。

### 4.1 側邊抽屜左滑關閉物理手勢（`src/motion/useSwipeDismissDrawer.ts` + `ProjectTreeSidebar.tsx`）
嚴守 ADR-15（拖曳期間零 React `setState`、僅經 DOM `ref` 直寫 `transform: translate3d` 與遮罩 `opacity`、支援 `prefers-reduced-motion: reduce`）：
- **意圖鎖定（Axis Lock）**：
  - 觸控／指標按下後移動超過 `8px` 才判定方向：若 `|dy| > |dx| * 1.15` 則鎖定為垂直捲動（放行清單正常上下捲動，不干擾）；若為水平且向左滑（`dx < 0`），進入跟手拖曳態。
  - 忽略互動滑桿／輸入框焦點，並透過 `isWithinEdgeSwipeGuard` 保護最外緣系統返回手勢。
- **跟手回饋與速度／距離結算**：
  - 左滑時抽屜以 `translate3d(${clampedDx}px, 0, 0)` 1:1 跟手移動，遮罩透明度按 `1 - |dx| / drawerWidth` 同步淡出；向右超拉時套用輕微橡皮筋阻尼（`<= 12px`）。
  - 放手時若 `|dx| >= drawerWidth * 0.3` 或瞬時左滑速度 `vx <= -0.45 px/ms`，平滑收合並呼叫 `onClose()`；否則以非對稱阻尼過渡彈回 `translate3d(0, 0, 0)`。
- 新增 `tests/motion/useSwipeDismissDrawer.test.ts` 覆蓋純數學計算（軸向鎖定、阻尼夾限、速度與距離關閉判定、ReducedMotion 降級）。

### 4.2 雙視圖切換與磁碟異動橫幅微動效對齊（`src/App.tsx`）
- `staleActiveResource` 浮動橫幅接入 `useExitPresence` 與非對稱進退場（`180ms` 進 / `140ms` 出，`opacity` + `translateY`，支援 `prefers-reduced-motion`）。
- 切換 `3D ⇄ Band & DOS` 時，於目標畫布加上輕量 `150ms` 純 `opacity` 淡入過渡（不動 WebGL 掛載、嚴守 ADR-38 與 `prefers-reduced-motion`），消除硬切換閃爍。

### 4.3 分層 React `ErrorBoundary`（`src/components/ErrorBoundary.tsx`）
- 建立零依賴類別元件 `ErrorBoundary`（接受 `scopeLabel`、`resetKey`、`onReset` 與雙語降級卡片）：
  - 分別包覆 **3D `ViewportCanvas`**、**`ElectronicPlotCanvas`** 與 **左右側欄內容**。
  - 任一區塊拋出非預期渲染異常時，僅該區塊呈現精簡錯誤摘要與「重試恢復」按鈕（切換分頁／結構時依 `resetKey` 自動復原），絕不整頁白屏。

### 4.4 快捷鍵與手勢速查彈窗（`src/components/ShortcutsModal.tsx`）
- 複用 `ModalShell`（`size="md"`，零嵌套卡片、髮絲線分組、`>= 13px` 等寬按鍵標記）：
  - 分 4 組列出真實存在的操作：
    1. **全域與檢視**：`F` 純淨展示模式、`?` 開啟速查、`Esc` 退出展示／關閉彈窗／清除選取。
    2. **3D 編輯與選取**：`Ctrl/Cmd+Z` 復原、`Ctrl/Cmd+Shift+Z` 重做、`Delete` 刪除選取原子、雙擊分頁釘選預覽分頁。
    3. **專案樹與行動手勢**：左滑關閉側邊檔案樹抽屜、上下拖曳底部面板三段磁吸（`collapsed / half / full`）、雙擊節點於新分頁釘選開啟。
    4. **能帶與 DOS 圖表**：滑鼠懸停／觸控滑動十字讀數、桌面按住 `Shift` / 手機長按開啟 2.8x 向量放大鏡、重複點擊帶隙標註鈕循環切換簡併 VBM/CBM。
- 由桌面 `AppHeader` `?` 圖示鈕、行動 `More` 選單「快捷鍵與手勢」及鍵盤 `?` 開啟。

### 4.5 i18n Phase 3（清查並中文化 `src/hooks/` 全部動態通知與復原標籤）
- 掃描 `src/hooks/` 下所有硬編碼英文提示字串（涵蓋 `useEditorSession.ts`、`useViewportSettings.ts`、`useSymmetryState.ts`、`useWorkspaceTabs.ts`、`useProjectWorkspace.ts`、`useElectronicWorkspace.ts` 內的 `onInfoNotice`、`onOperationError`、Undo/Redo 操作標籤與錯誤訊息），全數抽入 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts`（`runtime.*` / `history.*` 命名空間），確保繁中介面下零中英夾雜通知，並通過 `tests/i18n/i18n.test.ts` 100% 鍵值與 `{param}` 佔位符一致性驗證。

### 4.6 基準文檔同步（AI Studio 端於 Phase 3 一併完成）
- 更新 `docs/ARCHITECTURE.md`（補入 `ErrorBoundary`、`useSwipeDismissDrawer`、`electronicGrouping` 雙向匹配與 `localStorage` 繪圖偏好契約）。
- 更新 `docs/COMPONENTS.md`（補入 `ErrorBoundary`、`ShortcutsModal`，同步 `AppHeader` 上下文路由、`AnalysisPanel` 折疊化、`ElectronicControlPanel` 瘦身順序、`WarningBanner` 自動消失與 `ProjectTreeSidebar` 左滑手勢）。
- 更新 `docs/DECISIONS.md`（補記 M10.5.1/M10.5.2 手機端句柄懶載入與 `active-only` 前景探測決策，以及 M10.7 決策：跨視圖自動消失 `infoNotice`、雙視圖快捷鍵隔離與單一主匯出路由、面板折疊瘦身與繪圖偏好持久化、零 Re-render 左滑抽屜手勢與分層 ErrorBoundary）。
- 更新 `PROJECT_STATE.md`（補齊 M10.5.1 `v0.11.6`、M10.5.2 與 M10.7 結案進度、更新版本至 `v0.12.0` 與最新測試統計）。

---

## 5. 驗收標準（AI Studio 端執行）
1. **建置與測試**：`npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過，含新增 `tests/motion/useSwipeDismissDrawer.test.ts`、擴充 `tests/project/electronicGrouping.test.ts`、`tests/i18n/i18n.test.ts` 與全部既有測試。
2. **靜態紅線掃描**：`docs/DESIGN_SYSTEM.md` 全部 6 項掃描皆為 **0 筆命中**（零 `< 13px`、零 `transition-all`、零硬編碼色票、零 em-dash／前後帶空白之 en-dash、零裝飾膠囊、全站 `<input>` 零 `accept=`）。
3. **唯讀邊界驗證**：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/`、`src/analysis/` 與 `package.json` 全數零異動。
4. **端對端實機與行動雙工驗證（桌面 `1280×720` + 手機 `390×844`，Light / Dark 雙主題）**：
   - **系統通知自動消失**：載入 `CONTCAR` 或觸發專案同步後，通知於 3D 與 `Band & DOS` 雙視圖皆可見並於 `~3.5s` 後平滑自動消失；滑鼠懸停時暫停消失；解析錯誤與結構警示維持常駐直到手動關閉。
   - **雙視圖上下文與快捷鍵隔離**：切至 `Band & DOS` 後，`AppHeader` 顯示群組名與帶隙且主 `Export` 按鈕直開 `ElectronicExportModal`；按下 `Delete` / `Ctrl+Z` 確認背後 3D 結構零變更；透過一鍵互跳可從 `Sn/relax` 直達 `Sn` 能帶／DOS 並反跳回 3D 結構；按 `F` 進出純淨展示模式正常。
   - **行動端 `390×844` 邊看邊調**：
     - `Analysis` 分頁預設收斂不需長距離捲動，展開任一區段點選八面體列仍可即時高亮上方 3D。
     - `Band & DOS` 拉開 `half` 抽屜時，上方單行頂列＋SVG 圖表清晰無擠壓，抽屜首屏即見能量雙端滑桿與展寬控制，拖曳即時反映；開啟「鎖定能量視窗」切換群組確認視窗保持鎖定，重整後樣式偏好還原。
   - **左滑關閉手勢**：手機開啟左側專案檔案樹抽屜後，上下滑動清單正常捲動不誤觸；水平左滑抽屜跟手位移且遮罩同步淡出，超過門檻或快速左揮順暢關閉。
   - **i18n 與容錯**：切換繁中後執行置換、刪除、復原、同步、載入大檔等動作，通知與復原標籤全數為繁體中文；按 `?` 正確開啟速查彈窗。
