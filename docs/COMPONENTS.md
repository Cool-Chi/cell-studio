# CellStudio 元件索引（Component Index）

本文件彙整 `src/App.tsx`、`src/components/*.tsx` 與 `src/components/ui/*.tsx` 的正式 UI 名稱、元件路徑與入口觸發點，供後續維護、動效對照與多語言（i18n）使用。

## 1. 應用根殼層與工作區元件

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| CellStudio Workspace / CellStudio 工作區 | `App` (`src/App.tsx`，由 `src/main.tsx` 掛載) | 組合十個自訂 Hooks（含 `useDeviceProfile` 雙軸多裝置決策、`useAppVersionCheck` PWA 版本更新偵測、專案檔案樹與動態同步、電子結構雙軌工作區、12 分頁固定開啟與選擇性全域基礎色盤同步狀態機、視口、編輯工作階段、對稱性、定量結構分析、雙視圖隔離快捷鍵）並協調 `3D / Band & DOS` 雙向智慧連動與 `150ms` 淡入切換、純淨展示模式（Zen Mode）、頂部浮動橫幅堆疊（PWA 新版更新提示條＋磁碟異動提示條）、跨視圖 `WarningBanner`、四分區獨立 `ErrorBoundary`、左右側欄／互斥覆蓋抽屜／手機三段底部抽屜（統一 `344px` 右側寬度）、畫布專案拖放、圓形主題轉場與 10 個對話框生命週期。 |
| Top Navigation Header / 頂部導覽列 | `AppHeader` (`src/components/AppHeader.tsx`，常駐於 `App.tsx` 頂部，Zen Mode 下亦保留) | 依 `headerTier`（`compact` / `medium` / `wide`）、`inspectorMode` 與 `useTouchTargetSizing` 三級防溢位收納，動態切換雙視圖上下文末層名稱（`formatLeafGroupName` / `formatLeafStructureFolder`，完整路徑置於 `title`）與單一主 `Export` CTA 路由；寬屏下將僅 3D 顯示之 `Snapshot` 置於中央 `Inspect / Measure` 旁，並將雙向智慧 `[3D | Band & DOS]` 分段切換鈕固定於右側 `Import` 左側確保雙視圖 0px 水平位移；`compact`/`medium` 透過無障礙 `More` 選單收納低頻工具，確保 `Import`、`Export` 與面板開關永不溢出。 |
| Workspace Tab Bar / 多晶體分頁列 | `WorkspaceTabBar` (`src/components/WorkspaceTabBar.tsx`，常駐於 `AppHeader` 下方，Zen Mode 與能帶視圖隱藏) | 管理最多 12 個獨立正式固定晶體分頁之切換、複製與關閉，支援 `useTouchTargetSizing` 放大 `36px` 操作熱區，並內建選中擴張、FLIP 彈簧補位、平滑捲入視野與雙向 `32px` 溢位漸層遮罩。 |
| Project File Tree Sidebar / 專案檔案樹面板 | `ProjectTreeSidebar` (`src/components/ProjectTreeSidebar.tsx`，`docked` 為 `268px` 左側邊欄附平滑滑動收合動效；`overlay-drawer` 為 `min(84vw, 312px)` 左側滑出抽屜) | 提供原生句柄優先之目錄／`.zip` 匯入、本機連線狀態列（即時監聽／已連結、手動同步鈕與 `prompt` 恢復連線）、真實目錄掃描／手動同步進度條（即時目錄與檔案計數＋GPU 不定動畫，消除寫死假進度）、頂部雙視圖切換（`檔案樹` / `電子結構群組`）、零截斷可搜尋電子群組清單（`B D P` 等寬純文字標記與輔助計算開關）、遞迴目錄樹、同目錄 `CONTCAR` ⇄ `POSCAR` 切換、專案基準釘選與批次勾選入口；單擊結構節點一律開啟正式固定分頁（首次單擊就地替換未改動預設範例、重複點擊聚焦已開分頁）；節點動作鈕由 `supportsHoverReveal` 驅動（無精細指標時柔和 75% 常駐可見），`useTouchTargetSizing` 時頂部／列內按鈕升級至 `36px`，覆蓋抽屜支援 `useSwipeDismissDrawer` 左滑關閉手勢。 |
| Camera Control Bar / 相機控制條 | `CameraControlBar` (`src/components/CameraControlBar.tsx`，常駐於 `App.tsx` 視口左上角) | 提供 `Ortho / Persp` 投影切換、晶軸方向對齊（`a, b, c, a*, b*, c*`）與視角重設；改由 `isCompactAxisBar` 決定收合晶軸為 `Axes` 展開鈕（不再硬綁 Tailwind `md:`），並依 `useTouchTargetSizing` 放大按鈕與切換器至 `>= 36px` 熱區。 |
| Floating Editor Dock & Selection Bar / 浮動編輯工具塢與選取動作列 | `EditorToolbar` (`src/components/EditorToolbar.tsx`，常駐於 `App.tsx` 視口底部置中；選取原子時原地切換) | 在預設模式提供歷史／選取／建模工具，並在 `inspect` 模式選取原子時自動切換為批次置換與編輯動作列；由 `inspectorMode` 統一控制平板／桌面底部定位與手機抽屜減負隱藏、由 `hasAnyFinePointer` 控制滾輪微箭頭顯隱，並依 `useTouchTargetSizing` 放大觸控熱區。 |
| 3D Crystal Viewport / 3D 晶體視口 | `ViewportCanvas` (`src/components/ViewportCanvas.tsx`，常駐於 `App.tsx` 中央主畫布) | 掛載單一 Three.js `CrystalViewport` 與動態定位之 2D `AxisGizmo`，切換至 `Band & DOS` 視圖時保留掛載不重建 Context，內建過期多指 ID 自癒、`visibilitychange` 指標清理與 `handleResize` 動態 DPR 同步，同步四種著色風格、輪廓描邊、景深霧效與 3D 量測覆蓋層。 |
| Band & DOS Plot Canvas / 能帶與態密度互動畫布 | `ElectronicPlotCanvas` (`src/components/electronic/ElectronicPlotCanvas.tsx`，主畫布切至 `Band & DOS` 時顯示) | 1:1 渲染 `plotLayout.ts` 期刊級 SVG 向量圖表（並排聯圖／單能帶／單 DOS、Colorline 與 Fatband 投影、`ISPIN=2` 鏡像 DOS、帶隙標註箭頭）、空態零截斷可搜尋電子群組清單與雙軌拖放區（零 `accept=`）及未快取 `prompt` 句柄內聯「恢復連線」橫幅；頂列鎖定固定高度（寬屏 `h-11`／中窄屏 `h-10`），顯示末層群組名（完整名稱置於 `title`）並於載入期間就地替換為分階段檔名與真實百分比進度條（未知總數採 GPU 不定動畫，0px 垂直跳動且涵蓋空態與 Zen Mode）；於直立行動收合態為 `PlotCrosshairHud` 預留 `48px` 防遮擋淨空，由 `plotPipeline` 與 `headerTier` 嚴格解耦繪圖管線，並分離 `mouse`、`pen`（即時懸停十字準星＋長按 `-36px` 微距放大鏡）與 `touch`（`-104px` 防遮擋放大鏡＋輕點繪圖框外空白區 `< 8px` 清除準星）互動體驗。 |
| Electronic Crosshair HUD / 十字游標軌域讀數列 | `PlotCrosshairHud` (`src/components/electronic/PlotCrosshairHud.tsx`，內嵌於 `ElectronicPlotCanvas` 下方) | 以高密度科學記號與 `tabular-nums` 即時呈現游標吸附之 $E - E_F$、能帶編號／高對稱路徑段或總態密度，以及四捨五入整數百分比之前 3 大元素／軌域投影權重（含 M9.5 元素色點）；行動端 `< sm` 採雙行自適應佈局確保 390px 窄螢幕零截斷。 |
| Warning & Status Banner / 狀態與警示橫幅 | `WarningBanner` (`src/components/WarningBanner.tsx`、`src/components/warningBannerLogic.ts`，掛載於雙視圖共用外層上方) | 以語意色票統一呈現檔案解析錯誤、常駐結構警示、`CONTCAR`/`XYZ` 資訊解析提示、操作失敗與系統提示訊息；於 `Band & DOS` 視圖自動隱藏 3D 專屬解析警示，將系統 `infoNotice` 與資訊型解析提示（`VELOCITY_BLOCK_STRIPPED` / `XYZ_GENERATED_BBOX`）透過獨立 `infoWarningsKey` 與 `suppressInfoWarnings` 閘門僅於實際載入／重載時觸發一次（切換 3D 分頁、複製分頁、關閉回落與雙視圖切回一律抑制重彈），並以 `3500ms` 穩定計時器（僅滑鼠 `pointerType === 'mouse'` 懸停、鍵盤聚焦或展開明細時暫停）＋`useExitPresence` `150ms` 自動淡出，錯誤與結構警示維持常駐直到手動關閉。 |
| Overlapping Hit Menu / 重疊原子選取選單 | `HitDisambiguationMenu` (`src/components/HitDisambiguationMenu.tsx`，點擊重疊原子候選時由 `App.tsx` 於點擊座標開啟) | 在多顆原子射線重疊時以非對稱進退場選單列出候選原子與索引，讓使用者精確選取目標原子。 |
| Layered Error Boundary / 分層容錯邊界 | `ErrorBoundary` (`src/components/ErrorBoundary.tsx`，於 `App.tsx` 分別包覆左右側欄、3D 視口與電子結構畫布) | 零依賴分層容錯邊界，單一區塊發生渲染異常時呈現扁平雙語錯誤提示、「重試恢復」按鈕與預設收合之技術詳情折疊區，並隨 `resetKey` 切換結構／群組自動恢復，防止整頁白屏。 |

## 2. 右側檢視面板與子區段

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| Inspector Sidebar / 檢視側欄 | `InspectorPanel` (`src/components/InspectorPanel.tsx`，依 `inspectorMode` 呈現 `docked` `344px` 右側欄附平滑滑動收合動效、`overlay-drawer` 可右滑關閉抽屜、`compact-landscape` 橫屏右側欄或 `bottom-sheet` 三段抽屜) | 提供液態底線之純文字 `Inspect`、`Display`、`Analysis`、`Symmetry` 四分頁切換與全站元素色點轉發；`docked` 態採固定內寬搭配 GPU 滑動展開／收合，`overlay-drawer` 附精簡標題關閉列與 `useSwipeDismissDrawer(side: 'right')` 右滑關閉手勢，`bottom-sheet` 支援三段跟手磁吸（`half` 定錨 `min(48dvh, 440px)`）與極簡底部列即時狀態。 |
| Atom Editor / 原子編輯器 | `AtomEditSection` (`src/components/AtomEditSection.tsx`，內嵌於 `InspectorPanel` 的 `Inspect` 分頁) | 提供單顆與多顆選取原子的元素置換、分數／笛卡兒座標編輯、相對位移與 `Selective dynamics` 旗標設定。 |
| Display Controls / 顯示控制面板 | `ControlPanel` (`src/components/ControlPanel.tsx`，內嵌於 `InspectorPanel` 的 `Display` 分頁) | 以 7 個附等寬純文字 `summary` 之平滑折疊區塊組織著色與特效、元素配色、顯示模式與球棍比例（切換至多面體優先樣式時自動開啟多面體並自動偵測／啟用規則，未手動干預時切離自動收回）、化學鍵規則及三個進階圖層；預設僅展開「顯示模式與比例」與「化學鍵規則」以減少行動首屏捲動。 |
| Element Color Controls / 元素配色控制 | `ElementColorSection` (`src/components/ElementColorSection.tsx`，內嵌於 `ControlPanel` 第 2 折疊區) | 提供 `CPK / VESTA / Muted` 三套基礎色盤（開啟全域預設時持久化並同步未單獨覆寫色盤之分頁與新分頁）、全域預設開關、當前結構元素原生色票選取器（`>= 36px` 熱區）、純文字覆寫來源標記與單元素／作用域重設。 |
| Bond Rules / 化學鍵規則 | `BondRulesSection` (`src/components/BondRulesSection.tsx`，內嵌於 `ControlPanel` 第 4 折疊區) | 提供 VESTA Boundary Mode 2 邊界配體補齊開關、三層自動偵測重算、雙列髮絲線元素對規則清單（啟用／即時元素色點／`Min-Max` 鍵長驗證／3D 實線與虛線切換／刪除）與防重複新增元素對列。 |
| Coordination Polyhedra / 配位多面體設定 | `PolyhedraSection` (`src/components/PolyhedraSection.tsx`，內嵌於 `ControlPanel` 第 5 折疊區) | 控制配位多面體顯示開關、透明度、稜線可視性與中心至配體規則增刪，自動同步化學鍵規則截斷上限與邊界補齊開關，提供一鍵同步鍵結上限與三層元素配色預覽。 |
| Lattice Planes / (hkl) 晶面設定 | `LatticePlaneSection` (`src/components/LatticePlaneSection.tsx`，內嵌於 `ControlPanel` 第 6 折疊區) | 新增、編輯與切換密勒指數 `(hkl)` 晶面的偏移、顏色、透明度與外框線顯示。 |
| Vector Overlay / 3D 向量場設定 | `VectorOverlaySection` (`src/components/VectorOverlaySection.tsx`，內嵌於 `ControlPanel` 第 7 折疊區) | 支援匯入 `MAGMOM`、三欄向量表或計算弛豫前後位移差，並調整 3D 箭頭縮放、著色模式與圖例。 |
| Symmetry & Wyckoff / 對稱性與 Wyckoff 分析 | `SymmetryPanel` (`src/components/SymmetryPanel.tsx`，內嵌於 `InspectorPanel` 的 `Symmetry` 分頁) | 調整 `symprec` 容差執行空間群分析、點擊選取 `Wyckoff` 等效軌道，並轉換慣用胞或原胞。 |
| Structure Analysis / 定量結構分析 | `AnalysisPanel` (`src/components/AnalysisPanel.tsx`，內嵌於 `InspectorPanel` 的 `Analysis` 分頁) | 頂部單行來源與動作列附「全部收合／全部展開」切換，將基準對照、晶格與偽立方、鈣鈦礦 $t/\mu$、成對鍵長與陽離子間距、八面體畸變／傾斜角（支援 3D 高亮聯動）全面遷移至 `CollapsibleSection` 附等寬純文字 `summary`，記憶使用者手動開合並對未操作區段隨結構智慧切換。 |
| Electronic Structure Controls / 電子結構控制面板 | `ElectronicControlPanel` (`src/components/electronic/ElectronicControlPanel.tsx`，主畫布為 `Band & DOS` 時以 `inspectorMode` 四態取代右側 `InspectorPanel`) | 頂部標題同步顯示配對結構化學式（`structureFormula`，含二進位快取直接還原；M10.8.4 已移除與左側專案樹重疊之頂部群組切換下拉選單，保留資料來源區段內目前群組名稱與手動配對覆寫）並依 `inspectorMode` 支援 `docked`（平滑滑動收合）/ `overlay-drawer`（含右滑關閉手勢與精簡標題列）/ `compact-landscape` / `bottom-sheet`；將 4 個折疊區塊重排為高頻優先（版面與座標軸含預設 `±8 eV` 對稱精細軌道與單鈕 `Full range / Auto` 狀態切換、`lockEnergyWindow`、預設 `120` 之 `10..200` 固定整數 DOS 滑桿＋`Auto` 峰值適配與跨群組保留、投影軌域與自旋樣式、帶隙摘要、資料來源與費米能階），並於 `useTouchTargetSizing` 時放大軌域通道核取列、色票與刪除鈕至 `>= 36px` 熱區。 |

## 3. 互動對話框（Modals）

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| Load Crystal Structure or Project / 匯入晶體結構或專案 | `ImportModal` (`src/components/ImportModal.tsx`，由 `AppHeader` `Import` 或 `WorkspaceTabBar` `+` 觸發) | 內建 `Single structure / Project (Folder / ZIP)` 切換，支援單檔上傳／拖放／文字貼上／示範結構與原生目錄／`.zip` 句柄優先（含拖放同步 `getAsFileSystemHandle()`）與降級匯入，全站檔案輸入維持零副檔名限制（`isTextInput` IME 定錨）。 |
| Export Structure and Project / 匯出結構與專案 | `ExportModal` — `src/components/ExportModal.tsx`（由 `AppHeader` `Export` 主按鈕觸發） | 提供 `POSCAR`、`CIF (P1)`、`XYZ`、`Project (.cellstudio.json)` 四格式即時預覽、`POTCAR` 順序檢查與 Unix `LF` 下載。 |
| Export Publication Snapshot / 匯出高解析 PNG 出圖 | `SnapshotModal` (`src/components/SnapshotModal.tsx`，由 `AppHeader` `Snapshot` 按鈕觸發) | 設定解析度預設、透明／純白／畫布背景與覆蓋層開關，產生輕量預覽並匯出高解析 PNG。 |
| Export Band & DOS Figure / 匯出能帶與 DOS 圖表 | `ElectronicExportModal` (`src/components/electronic/ElectronicExportModal.tsx`，由能帶視圖下之 `AppHeader` 主 `Export` 按鈕觸發) | 以 `ModalShell` 即時預覽並輸出同源無損 SVG 向量圖或 300/600 DPI（`2400px` / `4800px` 寬）高解析 PNG，預設開啟期刊白底（Publication Light）模式並支援跟隨主題與透明背景。 |
| Build Supercell / 建構超胞 | `SupercellModal` (`src/components/SupercellModal.tsx`，由 `EditorToolbar` `Supercell` 按鈕觸發) | 支援倍數或 $3\times 3$ 整數矩陣擴胞、即時預估晶格／原子數與 `> 2000` 原子自動關閉鍵結防護（`isTextInput` IME 定錨）。 |
| Surface Slab Builder / 表面切層建模器 | `SlabBuilderModal` (`src/components/SlabBuilderModal.tsx`，由 `EditorToolbar` `Slab` 按鈕觸發) | 依 `(hkl)` 方向、層數、真空層、正交化與終止面候選建構表面模型，支援固定底層原子（`isTextInput` IME 定錨）。 |
| Add Atom / 新增原子 | `AddAtomModal` (`src/components/AddAtomModal.tsx`，由 `EditorToolbar` `Add atom` 或 `Insert midpoint` 觸發) | 驗證元素符號、填寫選取質心座標、換算分數／笛卡兒座標，並提示 `< 0.8 Å` 重疊警示（`isTextInput` IME 定錨）。 |
| Batch Select Atoms / 批次選取原子 | `BatchSelectModal` (`src/components/BatchSelectModal.tsx`，由 `EditorToolbar` `Batch select` 按鈕觸發) | 依元素、分數座標切層或 MIC 球半徑篩選原子，支援取代／聯集／差集模式與快速全選／反選（`isTextInput` IME 定錨）。 |
| Batch Structure Benchmark / 批次基準總表 | `BatchAnalysisModal` (`src/components/BatchAnalysisModal.tsx`，由 `AnalysisPanel` `Batch` 或 `ProjectTreeSidebar` `批次分析 (N)` 開啟) | 以 `ModalShell` `xl` 寬版對話框支援雙資料來源（`已開啟分頁` / `已勾選專案節點`，突破 12 分頁上限），自動置頂納入專案基準、分批背景解析並呈現真實完成百分比與 GPU 不定啟動條、略過異常節點提示、支援局部切換基準與統一截斷、點擊列切分頁或以固定分頁開啟並匯出 Markdown／CSV。 |
| Keyboard Shortcuts & Gestures / 快捷鍵與手勢速查 | `ShortcutsModal` (`src/components/ShortcutsModal.tsx`，由 `AppHeader` `?` 鈕、行動 `More` 選單或鍵盤 `?` 開啟) | 以 `ModalShell` `md` 單頁四組總覽（桌面雙欄、手機單欄、髮絲線分組與 `>= 13px` 等寬按鍵標記）彙整全域檢視、3D 編輯與選取、專案樹與行動手勢、能帶與 DOS 圖表快捷操作，並於底部髮絲分隔區顯示應用程式目前版本（`v0.13.3`）、「檢查更新」按鈕與五態即時雙語 PWA 更新回饋（偵測到新版時內聯呈現「立即更新」）。 |
| Unsaved Modifications Confirmation / 未存檔變更確認 | `ModalShell`（inline，`src/App.tsx`，由 `pendingLoad` 覆蓋載入或關閉未存檔分頁時開啟） | 在覆蓋當前結構或關閉未存檔分頁前，提示使用者確認放棄變更或取消操作。 |

## 4. 基礎 UI 原語（`src/components/ui/`）

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| Button / 標準按鈕 | `Button` — `src/components/ui/Button.tsx`（全站各元件與對話框呼叫） | 提供 `primary`、`secondary`、`ghost`、`danger` 四種語意變體，整合 `useTactilePress` 按壓下沉、`44px` 滑出取消與一致焦點外環。 |
| Segmented Control / 連接式分段切換器 | `SegmentedControl` — `src/components/ui/SegmentedControl.tsx`（全站模式、分頁與容差切換呼叫） | 以 `radiogroup` 語意實作單選分段切換，整合 `useLiquidIndicator` 雙邊緣液態膠囊與雙層文字 `clip-path` 反色裁切。 |
| Switch / 切換開關 | `Switch` — `src/components/ui/Switch.tsx`（側欄與對話框布林選項呼叫） | 取代原生核取方塊，提供帶標籤、說明與無障礙 `switch` 角色的開關控制項。 |
| Modal Shell / 對話框統一骨架 | `ModalShell` — `src/components/ui/ModalShell.tsx`（所有對話框外層容器） | 統一桌面置中（`sm / md / lg / xl` 四種寬度）與行動底部抽屜版面、非對稱進退場動效、行動端 `isTextInput` 軟鍵盤首幀定錨、焦點陷阱還原、單一主 CTA Footer 與全域 `[data-touch-targets="true"]` `36px` 關閉鈕熱區。 |
| Section Header & Collapsible Section / 區段標題與折疊區塊 | `SectionHeader` / `CollapsibleSection` — `src/components/ui/SectionHeader.tsx`（側欄與對話框各區段呼叫） | 以 `1px` 髮絲分隔線與 Sentence case 標題取代巢狀邊框卡片；`CollapsibleSection` 採純 CSS Grid 列高插值實現平滑無跳動折疊與 ReducedMotion 降級。 |
| Slider Field / 數值滑桿欄 | `SliderField` — `src/components/ui/SliderField.tsx`（顯示控制與圖層設定呼叫） | 組合欄位標籤、`tabular-nums` 即時數值讀數與高對比 `.instrument-slider` 滑桿。 |
