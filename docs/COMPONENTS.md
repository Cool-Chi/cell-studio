# CellStudio 元件索引（Component Index，v1.1.4）

本文件彙整 `src/App.tsx`、`src/components/**/*.tsx`、`src/components/ui/*.tsx` 與 `src/platform/` I/O 收斂之正式 UI 名稱、元件路徑與入口觸發點，供後續維護、動效對照與多語言（i18n）使用。

## 1. 應用根殼層、版面協調與工作區元件

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| CellStudio Workspace / CellStudio 工作區 | `App` (`src/App.tsx`，由 `src/main.tsx` 掛載) | 輕量組合殼層：串接 `src/hooks/` 工作區 Hooks（含 `useDeviceProfile`、`useAppVersionCheck`、`useWorkspaceChromeLayout`、`useWorkspaceModalControls`、`useProjectElectronicBridge`、`useCopyFeedback` 與 7 大參照穩定核心 Hooks）、`useWorkspacePanelSlices`、`AppHeader`、`WorkspaceBannerStack`、`WorkspaceTabBar`、`ProjectTreeSidebar`、`CameraControlBar`、`ViewportEditorBars`、`React.lazy` 載入之 `ViewportCanvas`／`ElectronicPlotCanvas`／`ElectronicControlPanel`、`InspectorPanel`、四分區獨立 `ErrorBoundary` 與 `WorkspaceModalsHost`。 |
| Workspace Panel Slices Builder / 面板切片組裝 Hook | `useWorkspacePanelSlices` (`src/components/useWorkspacePanelSlices.ts`，由 `App.tsx` 呼叫) | 將工作區狀態記憶化組裝為 `InspectorPanel` 5 組 Props Slices（`layout` / `inspect` / `display` / `symmetry` / `analysis`）與 `ProjectTreeSidebar` 4 組 Props Slices（`layout` / `tree` / `electronic` / `liveSync`），確保無關狀態異動時 `React.memo` 面板零多餘重繪。 |
| Right Panel Shell / 右側四態面板骨架 | `RightPanelShell` (`src/components/RightPanelShell.tsx`，由 `InspectorPanel` 與 `ElectronicControlPanel` 共用) | 統一承載右側面板四態容器：`docked`（`344px` 平滑滑動收合）、`overlay-drawer`（附精簡標題列與 `useSwipeDismissDrawer(side: 'right')` 右滑關閉）、`compact-landscape`（手機橫屏精簡欄）與 `bottom-sheet`（三段跟手磁吸抽屜）。 |
| Workspace Banner Stack & Drop Overlay / 頂部浮動橫幅堆疊與全窗拖放層 | `WorkspaceBannerStack` / `WindowDragOverlay` (`src/components/WorkspaceBannerStack.tsx`，掛載於 `App.tsx` 頂部外層) | 統一垂直堆疊 PWA 新版更新提示條、磁碟異動提示條（`useExitPresence` `180ms/140ms`）、跨視圖 `WarningBanner` 與全畫布拖放覆蓋提示層，確保雙視圖通知不重疊且脫離文檔流。 |
| Workspace Modals Host / 延遲載入對話框宿主 | `WorkspaceModalsHost` (`src/components/WorkspaceModalsHost.tsx`，掛載於 `App.tsx` 底部) | 以 `React.lazy`＋`Suspense` 按需載入 10 個專業對話框，並內建「未存檔變更確認」與「未存檔分頁更新確認（`pendingUpdateConfirm`，放行單次 `allowNextUnloadOnce`）」兩個輕量 `ModalShell` 確認框。 |
| Top Navigation Header / 頂部導覽列 | `AppHeader` (`src/components/AppHeader.tsx`，常駐於 `App.tsx` 頂部，Zen Mode 下亦保留) | 依 `headerTier`（`compact` / `medium` / `wide`）、`inspectorMode` 與 `useTouchTargetSizing` 三級防溢位收納，動態切換雙視圖上下文末層名稱（`formatLeafGroupName` / `formatLeafStructureFolder`，完整路徑置於 `title`）與單一主 `Export` CTA 路由；3D 視圖下全層級將 `Snapshot` 常駐於中央 3D 工具區（`[3D | Band & DOS]` 左側，`Band & DOS` 隱藏且 `More` 零重複），`compact`／`medium` 層級將 `Import` 與 `Export`（保留 `primary` 樣式）轉為附雙語 `aria-label`/`title` 與 `>= 36px` 觸控熱區之純圖標按鈕，確保雙視圖切換 0px 水平位移。 |
| Workspace Tab Bar / 多晶體分頁列 | `WorkspaceTabBar` (`src/components/WorkspaceTabBar.tsx`，常駐於 `AppHeader` 下方，Zen Mode 與能帶視圖隱藏) | 管理最多 12 個獨立正式固定晶體分頁之切換、複製與關閉，支援 `useTouchTargetSizing` 放大 `36px` 操作熱區，並內建選中擴張、FLIP 彈簧補位、平滑捲入視野與雙向 `32px` 溢位漸層遮罩。 |
| Project File Tree Sidebar / 專案檔案樹面板 | `ProjectTreeSidebar` (`src/components/ProjectTreeSidebar.tsx`，`React.memo` 搭配 4 組 Props Slices：`layout`、`tree`、`electronic`、`liveSync`) | 依 `docked`（`268px` 平滑滑動側欄）或 `overlay-drawer`（`min(84vw, 312px)` 左滑關閉抽屜）承載 `ProjectConnectionBar`、`ProjectTreeFileView` 與 `ProjectElectronicGroupList`；單擊結構節點一律開啟正式固定分頁（首次單擊就地替換未改動預設範例、重複點擊聚焦已開分頁）。 |
| Project Connection Bar / 專案本機連線狀態列 | `ProjectConnectionBar` (`src/components/project/ProjectConnectionBar.tsx`，內嵌於 `ProjectTreeSidebar`) | 顯示本機目錄／`.zip` 句柄連線狀態（即時監聽／已連結／權限待恢復）、手動同步按鈕、恢復連線按鈕與真實目錄掃描／手動同步進度條（目錄與檔案計數＋GPU 不定動畫）。 |
| Project Tree File View / 專案目錄檔案樹視圖 | `ProjectTreeFileView` (`src/components/project/ProjectTreeFileView.tsx`，內嵌於 `ProjectTreeSidebar`) | 渲染可搜尋過濾之遞迴 VASP 目錄樹（新匯入預設僅於頂層為單一根資料夾列時展開該根目錄，其餘子資料夾一律收合；冷啟動 `hydrate()` 還原既有展開狀態）、同目錄 `CONTCAR` ⇄ `POSCAR` 切換、專案基準星號釘選、多選核取與批次分析入口；節點動作鈕由 `supportsHoverReveal` 驅動。 |
| Project Electronic Group List / 專案電子結構群組清單 | `ProjectElectronicGroupList` (`src/components/project/ProjectElectronicGroupList.tsx`，內嵌於 `ProjectTreeSidebar`) | 呈現零截斷可搜尋電子群組清單（`B D P` 等寬純文字能力標記）、輔助計算開關與單擊切換載入群組入口。 |
| Camera Control Bar / 相機控制條 | `CameraControlBar` (`src/components/CameraControlBar.tsx`，常駐於 `App.tsx` 視口左上角) | 提供 `Ortho / Persp` 投影切換、晶軸方向對齊（`a, b, c, a*, b*, c*`）與視角重設；由 `isCompactAxisBar` 決定收合晶軸為 `Axes` 展開鈕並支援 `>= 36px` 觸控熱區。 |
| Floating Editor Dock & Selection Bar / 浮動編輯工具塢與選取動作列 | `ViewportEditorBars` (`src/components/EditorToolbar.tsx`，常駐於 `App.tsx` 視口底部置中；選取原子時原地切換) | 在預設模式提供歷史／選取／建模工具，並在 `inspect` 模式選取原子時自動切換為批次置換與編輯動作列；由 `inspectorMode`、`hasAnyFinePointer` 與 `useTouchTargetSizing` 控制定位、滾輪微箭頭與觸控熱區（已移除舊空佔位元件）。 |
| 3D Crystal Viewport / 3D 晶體視口 | `ViewportCanvas` (`src/components/ViewportCanvas.tsx`，`React.lazy` 載入並常駐於 `App.tsx` 中央主畫布) | 掛載單一 Three.js `CrystalViewport` 與動態定位之 2D `AxisGizmo`，切換至 `Band & DOS` 視圖時以 CSS 隱藏保留掛載不重建 Context，以 `consumedCameraForTokenRef` 保護 StrictMode 相機還原，並同步四種著色風格、輪廓描邊、景深霧效與 3D 量測覆蓋層。 |
| Band & DOS Plot Canvas / 能帶與態密度互動畫布 | `ElectronicPlotCanvas` (`src/components/electronic/ElectronicPlotCanvas.tsx`，`React.lazy` 載入，切至 `Band & DOS` 時顯示) | 輕量容器編排 `useElectronicPlotLayout`、`ElectronicCanvasTopBar`、`ElectronicEmptyState`、`PlotSvgStage`、`PlotCrosshairHud`、`usePlotMobileFlip`（直立行動抽屜 60fps 跟手縮放與 WAAPI FLIP）與 `usePlotPointerLoupe`（分離 `mouse` / `pen` / `touch` 十字準星與 `2.5x` 放大鏡）。 |
| Electronic Plot Layout & Drop Hook / 電子圖表佈局與拖放 Hook | `useElectronicPlotLayout` / `useCanvasFileDrop` (`src/components/electronic/useElectronicPlotLayout.ts`，由 `ElectronicPlotCanvas` 呼叫) | 封裝畫布 `ResizeObserver` 尺寸量測、資料幾何快取（`prepareElectronicPlotDataCache`）、`computeElectronicPlotLayout` 記憶化計算、十字準星命中評估與雙軌散檔拖放／檔案挑選事件處理。 |
| Plot SVG Stage & Scene / 電子圖表 SVG 舞台與場景 | `PlotSvgStage` / `ElectronicPlotScene` (`src/components/electronic/layers/PlotSvgStage.tsx`，內嵌於 `ElectronicPlotCanvas`) | 組合能帶、DOS、圖例與十字準星 SVG 子圖層，透過唯一 `clipPath`/`marker` 前綴（`live` / `loupe`）使主畫布與 `2.5x` 放大鏡共用同源無重繪場景並整合 `PlotLoupeOverlay`。 |
| Plot Band SVG Layer / 能帶 SVG 圖層 | `PlotBandSvgLayer` (`src/components/electronic/layers/PlotBandSvgLayer.tsx`，內嵌於 `PlotSvgStage`) | 以 `React.memo` 渲染能帶四面封閉框線、高對稱點垂直線、主次刻度、費米能階參考線、斷軸標記、Fatband／Colorline／一般能帶曲線與帶隙箭頭。 |
| Plot DOS SVG Layer / 態密度 SVG 圖層 | `PlotDosSvgLayer` (`src/components/electronic/layers/PlotDosSvgLayer.tsx`，內嵌於 `PlotSvgStage`) | 以 `React.memo` 渲染總態密度與投影態密度（含 `ISPIN=2` 鏡像雙自旋）填充區與曲線、座標刻度與費米能階基準線。 |
| Plot Legend & Cursor Layer / 圖例與十字游標 SVG 圖層 | `PlotLegendAndCursorLayer`（匯出 `PlotLegendSvgLayer`、`PlotCrosshairSvgLayer`，`src/components/electronic/layers/PlotLegendAndCursorLayer.tsx`，內嵌於 `PlotSvgStage`） | 以 `React.memo` 分離靜態 SVG 圖例框（避免游標移動觸發重繪）與動態十字游標線／吸附高光點。 |
| Plot Loupe Overlay / 觸控筆與手指微距放大鏡浮層 | `PlotLoupeOverlay` (`src/components/electronic/layers/PlotLoupeOverlay.tsx`，內嵌於 `PlotSvgStage`) | 承載 `2.5x` 向量放大鏡圓形浮層定位、裁切外框與無障礙標籤，內嵌共用 `ElectronicPlotScene` 達成無損即時放大。 |
| Electronic Canvas Top Bar / 電子畫布固定頂列 | `ElectronicCanvasTopBar` (`src/components/electronic/ElectronicCanvasTopBar.tsx`，內嵌於 `ElectronicPlotCanvas`) | 鎖定固定高度（寬屏 `h-11`／中窄屏 `h-10`），顯示末層群組名（完整路徑置於 `title`）、未快取 `prompt` 句柄內聯恢復連線提示，並於載入期間原地替換為分階段檔名與真實百分比進度條＋取消鈕（0px 垂直跳動）。 |
| Electronic Empty State / 電子視圖空態引導 | `ElectronicEmptyState` (`src/components/electronic/ElectronicEmptyState.tsx`，內嵌於 `ElectronicPlotCanvas`) | 無活躍群組時呈現零截斷可搜尋電子群組清單與雙軌散檔拖放區（全站檔案輸入維持零 `accept=`）。 |
| Electronic Crosshair HUD / 十字游標軌域讀數列 | `PlotCrosshairHud` (`src/components/electronic/PlotCrosshairHud.tsx`，內嵌於 `ElectronicPlotCanvas` 下方) | 以高密度科學記號與 `tabular-nums` 單行呈現游標吸附之 $E - E_F$、能帶編號／高對稱路徑段或總態密度，以及四捨五入整數百分比之前 3 大元素／軌域投影權重（含 M9.5 元素色點）。 |
| Warning & Status Banner / 狀態與警示橫幅 | `WarningBanner` (`src/components/WarningBanner.tsx`，直接引用 `src/hooks/warningBannerLogic.ts`) | 以語意色票呈現檔案解析錯誤、常駐結構警示、`CONTCAR`/`XYZ` 資訊解析提示、操作失敗與系統提示訊息；於 `Band & DOS` 視圖自動隱藏 3D 專屬解析警示，並以首次載入閘門與 `3500ms` 穩定計時器＋`useExitPresence` 淡出純資訊提示。 |
| Overlapping Hit Menu / 重疊原子選取選單 | `HitDisambiguationMenu` (`src/components/HitDisambiguationMenu.tsx`，點擊重疊原子候選時由 `App.tsx` 於點擊座標開啟) | 在多顆原子射線重疊時以非對稱進退場選單列出候選原子與索引，讓使用者精確選取目標原子。 |
| Layered Error Boundary / 分層容錯邊界 | `ErrorBoundary` (`src/components/ErrorBoundary.tsx`，於 `App.tsx` 分別包覆左右側欄、3D 視口與電子結構畫布) | 零依賴分層容錯邊界，單一區塊發生渲染異常時呈現扁平雙語錯誤提示、「重試恢復」按鈕與預設收合之技術詳情折疊區，並隨 `resetKey` 切換結構／群組自動恢復，防止整頁白屏。 |
| Math Formula View / 數學公式排版檢視 | `MathFormulaView` (`src/components/MathFormulaView.tsx`，內嵌於 `AnalysisPanel` 等定量指標區塊) | 以語意純 HTML 排版上下標與數學符號公式，維持 `>= 13px` 清晰可讀性與零外部排版套件依賴。 |

## 2. 右側檢視面板與子區段

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| Inspector Sidebar / 檢視側欄 | `InspectorPanel` (`src/components/InspectorPanel.tsx`，`React.memo` 搭配 5 組 Props Slices：`layout`、`inspect`、`display`、`symmetry`、`analysis`，外層由 `RightPanelShell` 驅動) | 提供液態底線之純文字 `Inspect`、`Display`、`Analysis`、`Symmetry` 四分頁切換、全站元素色點轉發與手機底部列極簡即時狀態。 |
| Atom Editor / 原子編輯器 | `AtomEditSection` (`src/components/AtomEditSection.tsx`，內嵌於 `InspectorPanel` 的 `Inspect` 分頁) | 提供單顆與多顆選取原子的元素置換、分數／笛卡兒座標編輯、相對位移與 `Selective dynamics` 旗標設定。 |
| Display Controls / 顯示控制面板 | `ControlPanel` (`src/components/ControlPanel.tsx`，內嵌於 `InspectorPanel` 的 `Display` 分頁) | 以 7 個附等寬純文字 `summary` 之平滑折疊區塊組織著色與特效、元素配色、顯示模式與球棍比例（多面體樣式條件式自動啟用／收回）、化學鍵規則及三個進階圖層；預設僅展開「顯示模式與比例」與「化學鍵規則」。 |
| Element Color Controls / 元素配色控制 | `ElementColorSection` (`src/components/ElementColorSection.tsx`，內嵌於 `ControlPanel` 第 2 折疊區) | 提供 `CPK / VESTA / Muted` 三套基礎色盤（開啟全域預設時持久化並同步未單獨覆寫色盤之分頁與新分頁）、全域預設開關、當前結構元素原生色票選取器（`>= 36px` 熱區）、純文字覆寫來源標記與單元素／作用域重設。 |
| Bond Rules / 化學鍵規則 | `BondRulesSection` (`src/components/BondRulesSection.tsx`，內嵌於 `ControlPanel` 第 4 折疊區) | 提供 VESTA Boundary Mode 2 邊界配體補齊開關、三層自動偵測重算、雙列髮絲線元素對規則清單（啟用／即時元素色點／`Min-Max` 鍵長驗證／3D 實線與虛線切換／刪除）與防重複新增元素對列。 |
| Coordination Polyhedra / 配位多面體設定 | `PolyhedraSection` (`src/components/PolyhedraSection.tsx`，內嵌於 `ControlPanel` 第 5 折疊區) | 控制配位多面體顯示開關、透明度、稜線可視性與中心至配體規則增刪，自動同步化學鍵規則截斷上限與邊界補齊開關，提供一鍵同步鍵結上限與三層元素配色預覽。 |
| Lattice Planes / (hkl) 晶面設定 | `LatticePlaneSection` (`src/components/LatticePlaneSection.tsx`，內嵌於 `ControlPanel` 第 6 折疊區) | 新增、編輯與切換密勒指數 `(hkl)` 晶面的偏移、顏色、透明度與外框線顯示。 |
| Vector Overlay / 3D 向量場設定 | `VectorOverlaySection` (`src/components/VectorOverlaySection.tsx`，內嵌於 `ControlPanel` 第 7 折疊區) | 支援匯入 `MAGMOM`、三欄向量表或計算弛豫前後位移差，並調整 3D 箭頭縮放、著色模式與圖例。 |
| Symmetry & Wyckoff / 對稱性與 Wyckoff 分析 | `SymmetryPanel` (`src/components/SymmetryPanel.tsx`，內嵌於 `InspectorPanel` 的 `Symmetry` 分頁) | 調整 `symprec` 容差執行空間群分析、點擊選取 `Wyckoff` 等效軌道，並轉換慣用胞或原胞。 |
| Structure Analysis / 定量結構分析 | `AnalysisPanel` (`src/components/AnalysisPanel.tsx`，內嵌於 `InspectorPanel` 的 `Analysis` 分頁) | 輕量協調容器：頂部單行來源與動作列附「全部收合／全部展開」切換，透過 `useCopyFeedback` 與 `src/platform/` 統一處理複製／CSV 匯出，並委派 `analysis/` 下 5 個 `React.memo` 折疊子區段渲染。 |
| Analysis Reference Section / 基準對照區段 | `AnalysisReferenceSection` (`src/components/analysis/AnalysisReferenceSection.tsx`，內嵌於 `AnalysisPanel`) | 切換並顯示專案釘選基準、同目錄 `POSCAR` 或已開啟分頁之參考結構對照與晶格／體積偏差。 |
| Analysis Lattice Section / 晶格與偽立方指標區段 | `AnalysisLatticeSection` (`src/components/analysis/AnalysisLatticeSection.tsx`，內嵌於 `AnalysisPanel`) | 呈現晶格常數、夾角、晶胞體積、$Z$ 值覆寫與偽立方參數 $a_{\text{pc}}$ 及展開式公式推導。 |
| Analysis Tolerance Section / 鈣鈦礦容忍因子區段 | `AnalysisToleranceSection` (`src/components/analysis/AnalysisToleranceSection.tsx`，內嵌於 `AnalysisPanel`) | 呈現 Goldschmidt 容忍因子 $t$ 與八面體因子 $\mu$、Shannon 離子半徑口徑預設（如 $\text{Sn}^{2+}$／$\text{Mn}^{2+}$）與自訂半徑覆寫。 |
| Analysis Bonds Section / 成對鍵長與陽離子間距區段 | `AnalysisBondsSection` (`src/components/analysis/AnalysisBondsSection.tsx`，內嵌於 `AnalysisPanel`) | 控制鍵結截斷策略（`halide-fixed` / `adaptive` / `covalent`）並分表呈現 `B-X`/`A-X` 化學鍵長與 `A-B`/`B-B`/`A-A` 陽離子間距統計。 |
| Analysis Octahedra Section / 八面體畸變與傾斜角區段 | `AnalysisOctahedraSection` (`src/components/analysis/AnalysisOctahedraSection.tsx`，內嵌於 `AnalysisPanel`) | 呈現各配位八面體鍵長畸變 $D$、鍵角變異數 $\sigma^2$ 與鄰接傾斜角 $\phi$，點擊可與 3D 視口選取原子高光雙向聯動。 |
| Analysis Section Primitives / 分析區段共用原語 | `AnalysisSectionPrimitives`（匯出 `DisclosureButton`、`FormulaStepsDisclosure`、`DecimalDraftInput`、`INPUT_CLASS`、`SELECT_CLASS`，`src/components/analysis/AnalysisSectionPrimitives.tsx`） | 提供定量分析各區段共用之公式推導折疊器、小數草稿輸入框與統一樣式常數。 |
| Analysis Formatters / 定量分析格式化與下載工具 | `analysisFormatters` (`src/components/analysis/analysisFormatters.ts`，由 `AnalysisPanel` 與 `BatchAnalysisModal` 共用) | 提供數值／帶符號百分比格式化、分頁標籤、鍵長／陽離子行分區、區段摘要產生與經 `src/platform/` 觸發之 CSV 下載輔助。 |
| Electronic Structure Controls / 電子結構控制面板 | `ElectronicControlPanel` (`src/components/electronic/ElectronicControlPanel.tsx`，`React.lazy` 載入並由 `RightPanelShell` 驅動四態版面) | 頂部標題同步顯示配對結構化學式（`structureFormula`），並組合 `electronic/sections/` 4 個高頻優先折疊子區段（版面與座標軸、軌域與自旋樣式、帶隙摘要、資料來源與費米能階），不含與專案樹重疊之群組下拉選單。 |
| Electronic Axes & Layout Section / 電子版面與座標軸區段 | `ElectronicAxesSection` (`src/components/electronic/sections/ElectronicAxesSection.tsx`，內嵌於 `ElectronicControlPanel`) | 提供並排／單能帶／單 DOS 切換、預設 `±8 eV` 對稱精細軌道之 `DualRangeSlider` 與單鈕 `Full range / Auto` 狀態切換、`lockEnergyWindow`、預設 `120` 之 `10..200` 固定整數 DOS 滑桿＋`Auto`、高斯展寬、線寬、填充透明度、寬高比與字級控制。 |
| Electronic Projection & Spin Section / 電子軌域投影與自旋區段 | `ElectronicProjectionSection` (`src/components/electronic/sections/ElectronicProjectionSection.tsx`，內嵌於 `ElectronicControlPanel`) | 控制 Colorline／Fatband／總線投影模式、`ISPIN=2` 雙自旋顯示與虛線樣式，以及連動 M9.5 元素色盤之軌域通道色票與核取列（觸控熱區 `>= 36px`）。 |
| Electronic Band Gap Section / 帶隙摘要區段 | `ElectronicBandGapSection` (`src/components/electronic/sections/ElectronicBandGapSection.tsx`，內嵌於 `ElectronicControlPanel`) | 展示整體與 `ISPIN=2` 獨立自旋通道之直接／間接帶隙、VBM/CBM 高對稱點與能量，並透過 `src/platform/` 一鍵複製摘要。 |
| Electronic Source & Fermi Section / 電子資料來源與費米能階區段 | `ElectronicSourceFermiSection` (`src/components/electronic/sections/ElectronicSourceFermiSection.tsx`，內嵌於 `ElectronicControlPanel`) | 呈現目前群組名稱、已載入能帶／DOS／PROCAR／OUTCAR 檔案狀態、手動配對覆寫與費米能階來源／數值微調。 |

## 3. 互動對話框（Modals，由 `WorkspaceModalsHost` 以 `React.lazy` 統一掛載）

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| Load Crystal Structure or Project / 匯入晶體結構或專案 | `ImportModal` (`src/components/ImportModal.tsx`，由 `AppHeader` `Import` 或 `WorkspaceTabBar` `+` 觸發) | 內建 `Single structure / Project (Folder / ZIP)` 切換，支援單檔上傳／拖放／文字貼上／示範結構與原生目錄／`.zip` 句柄優先（含拖放同步 `getAsFileSystemHandle()`）與降級匯入，全站檔案輸入維持零副檔名限制（`isTextInput` IME 定錨）。 |
| Export Structure and Project / 匯出結構與專案 | `ExportModal` (`src/components/ExportModal.tsx`，由 `AppHeader` `Export` 主按鈕觸發) | 提供 `POSCAR`、`CIF (P1)`、`XYZ`、`Project (.cellstudio.json)` 四格式即時預覽、`POTCAR` 順序檢查，並透過 `src/platform/` 執行 Unix `LF` `application/octet-stream` 下載與剪貼簿複製。 |
| Export Publication Snapshot / 匯出高解析 PNG 出圖 | `SnapshotModal` (`src/components/SnapshotModal.tsx`，由 `AppHeader` `Snapshot` 按鈕觸發) | 提供 6 組解析度預設（含 `1024×1024`「標準方形」置於 `2048×2048`「高清方形」之前，預設 `2K QHD`）、透明／純白／畫布背景與覆蓋層開關，開啟即自動渲染 `<= 1280px` 即時預覽並於參數變更時以 `140ms` 防抖＋`previewSeqRef` 序號丟棄自動刷新（重繪保留舊圖不白閃），透過 `src/platform/` 匯出高解析 PNG。 |
| Export Band & DOS Figure / 匯出能帶與 DOS 圖表 | `ElectronicExportModal` (`src/components/electronic/ElectronicExportModal.tsx`，由能帶視圖下之 `AppHeader` 主 `Export` 按鈕觸發) | 以 `ModalShell` 即時預覽並透過 `src/platform/` 輸出同源無損 SVG 向量圖或 300/600 DPI（`2400px` / `4800px` 寬）高解析 PNG，預設開啟期刊白底（Publication Light）模式並支援跟隨主題與透明背景。 |
| Build Supercell / 建構超胞 | `SupercellModal` (`src/components/SupercellModal.tsx`，由 `ViewportEditorBars` `Supercell` 按鈕觸發) | 支援倍數或 $3\times 3$ 整數矩陣擴胞、即時預估晶格／原子數與 `> 2000` 原子自動關閉鍵結防護（`isTextInput` IME 定錨）。 |
| Surface Slab Builder / 表面切層建模器 | `SlabBuilderModal` (`src/components/SlabBuilderModal.tsx`，由 `ViewportEditorBars` `Slab` 按鈕觸發) | 依 `(hkl)` 方向、層數、真空層、正交化與終止面候選建構表面模型，支援固定底層原子（`isTextInput` IME 定錨）。 |
| Add Atom / 新增原子 | `AddAtomModal` (`src/components/AddAtomModal.tsx`，由 `ViewportEditorBars` `Add atom` 或 `Insert midpoint` 觸發) | 驗證元素符號、填寫選取質心座標、換算分數／笛卡兒座標，並提示 `< 0.8 Å` 重疊警示（`isTextInput` IME 定錨）。 |
| Batch Select Atoms / 批次選取原子 | `BatchSelectModal` (`src/components/BatchSelectModal.tsx`，由 `ViewportEditorBars` `Batch select` 按鈕觸發) | 依元素、分數座標切層或 MIC 球半徑篩選原子，支援取代／聯集／差集模式與快速全選／反選（`isTextInput` IME 定錨）。 |
| Batch Structure Benchmark / 批次基準總表 | `BatchAnalysisModal` (`src/components/BatchAnalysisModal.tsx`，由 `AnalysisPanel` `Batch` 或 `ProjectTreeSidebar` `批次分析 (N)` 開啟) | 以 `ModalShell` `xl` 寬版對話框支援雙資料來源（`已開啟分頁` / `已勾選專案節點`，突破 12 分頁上限），自動置頂納入專案基準、分批背景解析並呈現真實完成百分比與 GPU 不定啟動條、略過異常節點提示、支援局部切換基準與統一截斷、點擊列切分頁或經 `onOpenProjectNode` 以固定分頁開啟、共用 `analysisFormatters` 與 `useCopyFeedback`（重開同步重置 `copyError`）並透過 `src/platform/` 匯出 Markdown／CSV。 |
| Keyboard Shortcuts & Gestures / 快捷鍵與手勢速查 | `ShortcutsModal` (`src/components/ShortcutsModal.tsx`，由 `AppHeader` `?` 鈕、行動 `More` 選單或鍵盤 `?` 開啟) | 以 `ModalShell` `md` 單頁四組總覽彙整全域檢視、3D 編輯與選取、專案樹與行動手勢、能帶與 DOS 圖表快捷操作，並於底部髮絲分隔區顯示應用程式目前版本、「檢查更新」按鈕與六態即時雙語 PWA 更新回饋（`checking` / `up-to-date` / `update-available` / `offline` / `error` / `unsupported`，偵測到新版時內聯呈現「立即更新」）。 |
| Unsaved Modifications & Dirty Update Confirmation / 未存檔變更與髒分頁更新確認 | `ModalShell`（內聯於 `src/components/WorkspaceModalsHost.tsx`，由 `pendingLoad`、`pendingCloseTab` 或 `pendingUpdateConfirm` 觸發） | 在覆蓋當前結構、關閉未存檔分頁，或於任一分頁未存檔（`anyTabDirty`）下套用 PWA 更新前，提示使用者確認放棄變更或取消操作。 |

## 4. 基礎 UI 原語（`src/components/ui/`）

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| Button / 標準按鈕 | `Button` (`src/components/ui/Button.tsx`，全站各元件與對話框呼叫) | 提供 `primary`、`secondary`、`ghost`、`danger` 四種語意變體，整合 `useTactilePress` 按壓下沉、行動端可逆滑出復原／滑回重壓觸發（僅真實捲動或 `pointercancel` 取消）、桌面 `44px` 滑出取消與一致焦點外環。 |
| Segmented Control / 連接式分段切換器 | `SegmentedControl` (`src/components/ui/SegmentedControl.tsx`，全站模式、分頁與容差切換呼叫) | 以 `radiogroup` 語意實作單選分段切換，整合 `useLiquidIndicator` 雙邊緣液態膠囊與雙層文字 `clip-path` 反色裁切。 |
| Switch / 切換開關 | `Switch` (`src/components/ui/Switch.tsx`，側欄與對話框布林選項呼叫) | 取代原生核取方塊，提供帶標籤、說明與無障礙 `switch` 角色的開關控制項。 |
| Modal Shell / 對話框統一骨架 | `ModalShell` (`src/components/ui/ModalShell.tsx`，所有對話框外層容器) | 統一桌面置中（`sm / md / lg / xl` 四種寬度）與行動底部抽屜版面、非對稱進退場動效、行動端 `isTextInput` 軟鍵盤首幀定錨、焦點陷阱還原、單一主 CTA Footer 與全域 `[data-touch-targets="true"]` `36px` 關閉鈕熱區。 |
| Section Header & Collapsible Section / 區段標題與折疊區塊 | `SectionHeader` / `CollapsibleSection` (`src/components/ui/SectionHeader.tsx`，側欄與對話框各區段呼叫) | 以 `1px` 髮絲分隔線與 Sentence case 標題取代巢狀邊框卡片；`CollapsibleSection` 採純 CSS Grid 列高插值實現平滑無跳動折疊與 ReducedMotion 降級。 |
| Slider Field / 數值滑桿欄 | `SliderField` (`src/components/ui/SliderField.tsx`，顯示控制與圖層設定呼叫) | 組合欄位標籤、`tabular-nums` 即時數值讀數與高對比 `.instrument-slider` 滑桿。 |
| Dual Range Slider / 雙端點範圍滑桿 | `DualRangeSlider` (`src/components/ui/DualRangeSlider.tsx`，由 `ElectronicAxesSection` 能量視窗呼叫) | 雙端點連續範圍滑桿原語，支援精細 `±8 eV` 與完整範圍軌道及 `[data-touch-targets="true"]` 觸控放大熱區。 |

