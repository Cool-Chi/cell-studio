<!-- tpl: COMPONENTS v1.0 | snapshot: software-dev-aistudio/v1.6.0 -->
# CellStudio 元件清冊 (`COMPONENTS.md`)

> 寫入者: AI Studio 於收尾 Phase 寫入 (AGENTS §5.3), 本機審. 所有需求與規格提及 UI 元件一律使用本表「正式名稱」.

## 1. 應用根殼層, 版面協調與工作區元件

| 正式名稱 | 程式碼路徑 | 一句話行為契約 | 相關 ADR 或 Guard |
| :--- | :--- | :--- | :--- |
| CellStudio 工作區 | `src/App.tsx` | 輕量根殼層, 串接核心 Hooks, 延遲子視圖, 四分區容錯邊界與對話框宿主, 並於根容器暴露 `data-built-in-demo-status` | ADR-064, ADR-068, ADR-091, ADR-092 |
| 面板切片組裝 Hook | `src/components/useWorkspacePanelSlices.ts` | 記憶化組裝左右側欄 Props Slices, 避免無關狀態異動觸發多餘重繪 | ADR-064 |
| 右側四態面板骨架 | `src/components/RightPanelShell.tsx` | 統一承載右側面板四態容器 (docked/drawer/compact-landscape/bottom-sheet) | ADR-013, ADR-049, ADR-050, ADR-054 |
| 頂部浮動橫幅與拖放層 | `src/components/WorkspaceBannerStack.tsx` | 垂直堆疊更新提示, 磁碟異動條, 警示橫幅與全窗拖放提示, 脫離文件流 | ADR-042, ADR-046 |
| 延遲載入對話框宿主 | `src/components/WorkspaceModalsHost.tsx` | 以 React.lazy 按需載入專業對話框 (含內建 VASP 專案範本載入接線), 並內建未存檔與髒更新等輕量確認框 | ADR-064, ADR-066, ADR-070, ADR-091 |
| 頂部導覽列 | `src/components/AppHeader.tsx` | 四級漸進外顯且 Zen 下保留, 主視圖切換 (< wide 純圖示附雙語提示並綁定唯一 `main-view-3d`/`main-view-electronic`), 雙視圖右側零位移, 3D Export 展開結構與截圖選單 | ADR-045, ADR-051, ADR-057, ADR-081, ADR-092 |
| 雙視圖工作區分頁列 | `src/components/WorkspaceTabBar.tsx` | 雙視圖共用分頁列, 支援群組收合, 鍵盤導覽, 零重渲染拖曳排序與電子頁籤 `+` 能力偵測分流選單 (零 accept, 行動端直落多檔選取) | ADR-002, ADR-015, ADR-030, ADR-063, ADR-073, ADR-074, ADR-088 |
| 分頁情境與群組氣泡 | `src/components/WorkspaceTabGroupMenus.tsx` | 以 body Portal 渲染於頂層, 提供分頁複製, 分組改名選色, 電子 `+` 選擇檔案/資料夾分流選單與 >= 36px 觸控熱區保護 | ADR-051, ADR-074, ADR-088 |
| 專案檔案樹面板 | `src/components/ProjectTreeSidebar.tsx` | 依裝置切換 docked 或左滑抽屜, 承載雙軌樹視圖, 單擊結構一律開固定分頁 | ADR-030, ADR-050, ADR-064, ADR-071 |
| 多專案切換與連線列 | `src/components/project/ProjectConnectionBar.tsx` | 提供多專案切換, 快取配額與清除, 本機句柄重連與真實掃描同步進度條 | ADR-042, ADR-055, ADR-070 |
| 專案總覽階層樹視圖 | `src/components/project/ProjectOverviewTreeView.tsx` | 渲染階段壓縮總覽樹, 支援搜尋, 視圖感知點擊, 基準釘選與多選批次分析 | ADR-031, ADR-040, ADR-071 |
| 專案原始目錄檔案樹 | `src/components/project/ProjectTreeFileView.tsx` | 渲染原始未收斂 VASP 目錄階層, 支援搜尋, 開啟 3D/電子分頁與檢視純文字 | ADR-051, ADR-071, ADR-072 |
| 專案唯讀檔案內容引擎 | `src/components/project/ProjectFileViewerContent.tsx` | 固定行高虛擬捲動, 行內搜尋跳轉, 大檔 Head/Tail 切換與一鍵複製 | ADR-072 |
| 相機控制條 | `src/components/CameraControlBar.tsx` | 提供正交/透視切換, 晶軸對齊與視角重設, 下方縱向承載量測子模式條與全模式一鍵清空鈕並避讓 Axes 展開抽屜 | ADR-051, ADR-084 |
| 浮動編輯工具塢 | `src/components/EditorToolbar.tsx` | 提供歷史/選取(含框選模式)/建模工具, 選取原子原地切換動作列(含隱藏), 隱藏捲軸採滾輪橫滑 | ADR-017, ADR-051, ADR-085, ADR-086 |
| 3D 晶體視口 | `src/components/ViewportCanvas.tsx` | 掛載單一 Three.js 視口, AxisGizmo (含懸浮視角面板觸發與零重渲染同步), 2D 框選疊層與量測標籤疊層, 同步自訂高亮標註, 以 DOM ref 零重渲染暴露 `data-webgl-ready`/`data-render-frame`/`data-software-gl` 並以 CSS 隱藏保留掛載 | ADR-001, ADR-012, ADR-015, ADR-038, ADR-068, ADR-084, ADR-085, ADR-087, ADR-089, ADR-092 |
| AxisGizmo 懸浮視角面板 | `src/components/AxisGizmoPopover.tsx` | 懸浮呈現歐拉角 X/Y/Z (DOM ref 零重渲染同步), Yaw/Pitch/Roll 步進微調, 負向晶軸/180° 翻轉, 視角剪貼簿複製貼上 (含手動降級), 3 組記憶體書籤與套用全部 3D 分頁 | ADR-015, ADR-018, ADR-063, ADR-089 |
| 2D 量測標籤疊層 | `src/components/MeasurementOverlayLayer.tsx` | 以 React.memo 與 DOM ref 零重渲染同步多筆量測標籤座標, 附防穿透單筆關閉鈕 (Zen 模式隱藏) | ADR-015, ADR-084, Guard design/min-font-size-13px |
| 能帶與態密度互動畫布 | `src/components/electronic/ElectronicPlotCanvas.tsx` | 編排電子圖表佈局, SVG 舞台, 圖例零重渲染拖曳, 十字游標 HUD, 行動抽屜 FLIP, 放大鏡, 並暴露 `data-electronic-status` 與 `data-plot-ready` | ADR-035, ADR-052, ADR-064, ADR-082, ADR-092 |
| 電子圖表佈局與拖放 Hook | `src/components/electronic/useElectronicPlotLayout.ts` | 封裝尺寸量測, 幾何快取, 單源佈局計算, 游標命中評估, 雙軌散檔與桌面目錄句柄/entries 拖放 | ADR-035, ADR-043, ADR-077, ADR-082, ADR-088 |
| 電子圖表 SVG 舞台 | `src/components/electronic/layers/PlotSvgStage.tsx` | 組合能帶, DOS, 圖例與游標圖層, 以獨立前綴讓主畫布與放大鏡共用場景 | ADR-035 |
| 能帶 SVG 圖層 | `src/components/electronic/layers/PlotBandSvgLayer.tsx` | 記憶化渲染能帶框線, 高對稱線, 費米線, 投影曲線, 向量反折疊散點與能隙 | ADR-035, ADR-077, ADR-082, Guard design/svg-min-font-size-13 |
| 態密度 SVG 圖層 | `src/components/electronic/layers/PlotDosSvgLayer.tsx` | 記憶化渲染總態密度與投影態密度填充曲線 (含雙自旋鏡像) 與費米基準線 | ADR-035, ADR-082, Guard design/svg-min-font-size-13 |
| 圖例與十字游標圖層 | `src/components/electronic/layers/PlotLegendAndCursorLayer.tsx` | 分離靜態圖例框 (支援主舞台相對座標零重渲染拖曳) 與動態十字游標線/吸附點 | ADR-015, ADR-035, ADR-082 |
| 觸控微距放大鏡浮層 | `src/components/electronic/layers/PlotLoupeOverlay.tsx` | 承載 2.5x 向量圓形放大鏡定位與裁切, 共用 SVG 場景達成無損即時放大 | ADR-052 |
| 電子畫布固定頂列 | `src/components/electronic/ElectronicCanvasTopBar.tsx` | 依 ResizeObserver 寬度自適應 (< 920px 純圖示與精簡能隙鈕, 支援滾輪橫捲與邊緣漸層), 載入/反折疊原地換進度條 | ADR-055, ADR-058 |
| 電子視圖空態引導 | `src/components/electronic/ElectronicEmptyState.tsx` | 無活躍群組時呈現零截斷可搜尋群組清單與雙軌散檔拖放區, 選檔禁設 accept | ADR-002, ADR-040, Guard design/no-file-accept |
| 十字游標軌域讀數列 | `src/components/electronic/PlotCrosshairHud.tsx` | 單行 tabular-nums 呈現能量, 能帶, 反折疊權重與前 3 大元素/軌域投影 | ADR-077 |
| 狀態與警示橫幅 | `src/components/WarningBanner.tsx` | 語意色票呈現錯誤與警示, 電子視圖隱藏 3D 警示, 資訊提示首載自動淡出 | ADR-046, ADR-062 |
| 重疊原子選取選單 | `src/components/HitDisambiguationMenu.tsx` | 僅於 Alt+點擊多候選命中時列出重疊原子清單, 支援 1-9 鍵盤快選, Esc 與外部點擊關閉 | ADR-084 |
| 分層容錯邊界 | `src/components/ErrorBoundary.tsx` | 零依賴分層容錯邊界, 呈現雙語錯誤提示與重試按鈕, 隨 resetKey 自動恢復 | ADR-048 |
| 數學公式排版檢視 | `src/components/MathFormulaView.tsx` | 以語意純 HTML 排版上下標與數學公式, 維持 >= 13px 可讀性且零外部套件 | ADR-010, Guard design/min-font-size-13px |

## 2. 右側檢視面板與子區段

| 正式名稱 | 程式碼路徑 | 一句話行為契約 | 相關 ADR 或 Guard |
| :--- | :--- | :--- | :--- |
| 檢視側欄 | `src/components/InspectorPanel.tsx` | 承載 Inspect (含多筆量測一鍵標註, 自訂高亮標註與原子編輯)/Display/Analysis/Symmetry 四分頁液態切換與手機極簡底列 | ADR-026, ADR-064, ADR-084, ADR-087 |
| 自訂高亮標註區段 | `src/components/HighlightAnnotationSection.tsx` | 管理簡報級原子/鍵結/鍵角高亮標註, 提供核准 8 色盤, 鍵結加粗倍率, 選取一鍵加入, 鍵角扇形開關與個別/全部清除 | ADR-025, ADR-034, ADR-078, ADR-087 |
| 原子編輯器 | `src/components/AtomEditSection.tsx` | 提供單顆與多選原子的元素置換, 分數/笛卡兒座標編輯, 位移, 動力學旗標與已隱藏原子還原清單 | ADR-006, ADR-086 |
| 顯示控制面板 | `src/components/ControlPanel.tsx` | 以 7 個折疊區組織著色, 配色, 模式(含隱藏原子還原), 鍵結與圖層, 並持久化手動折疊態 | ADR-026, ADR-047, ADR-059, ADR-086 |
| 元素配色控制 | `src/components/ElementColorSection.tsx` | 提供三套基礎色盤, 全域預設同步開關, 元素原生色票選取器與作用域重設 | ADR-023, ADR-051, ADR-061 |
| 化學鍵規則 | `src/components/BondRulesSection.tsx` | 控制邊界配體補齊, 三層自動偵測重算, 元素對鍵長驗證與實虛線鍵切換 | ADR-032, ADR-033, ADR-034 |
| 配位多面體設定 | `src/components/PolyhedraSection.tsx` | 控制多面體顯示, 透明度, 稜線與配體規則, 自動同步化學鍵截斷與邊界 | ADR-023, ADR-034, ADR-059 |
| (hkl) 晶面設定 | `src/components/LatticePlaneSection.tsx` | 新增, 編輯與切換密勒指數 (hkl) 晶面的偏移, 顏色, 透明度與外框線 | 無 |
| 3D 向量場設定 | `src/components/VectorOverlaySection.tsx` | 支援匯入 MAGMOM, 三欄向量或弛豫位移差, 調整 3D 箭頭縮放, 著色與圖例 | 無 |
| 對稱性與 Wyckoff 分析 | `src/components/SymmetryPanel.tsx` | 調整容差執行空間群分析, 點擊選取 Wyckoff 軌道並轉換慣用胞或原胞 | Guard arch/moyo-wasm-boundary |
| 定量結構分析 | `src/components/AnalysisPanel.tsx` | 協調來源動作列, 複製/CSV 匯出與折疊持久化 (未操作保留智慧預設) | ADR-031, ADR-047, ADR-063 |
| 基準對照區段 | `src/components/analysis/AnalysisReferenceSection.tsx` | 切換並顯示專案釘選基準, 同目錄 POSCAR 或分頁之參考結構與晶格偏差 | ADR-031 |
| 晶格與偽立方區段 | `src/components/analysis/AnalysisLatticeSection.tsx` | 呈現晶格常數, 夾角, 體積, Z 值覆寫與偽立方參數及展開式公式推導 | ADR-020 |
| 鈣鈦礦容忍因子區段 | `src/components/analysis/AnalysisToleranceSection.tsx` | 呈現容忍因子與八面體因子, Shannon 離子半徑口徑預設與自訂半徑覆寫 | ADR-022 |
| 成對鍵長與間距區段 | `src/components/analysis/AnalysisBondsSection.tsx` | 控制鍵結截斷策略並分表呈現化學鍵長與陽離子間距統計 | ADR-021 |
| 八面體畸變與傾角區段 | `src/components/analysis/AnalysisOctahedraSection.tsx` | 呈現八面體鍵長畸變, 鍵角變異與傾斜角, 點擊可與 3D 選取雙向聯動 | ADR-019 |
| 分析區段共用原語 | `src/components/analysis/AnalysisSectionPrimitives.tsx` | 提供定量分析各區段共用之公式折疊器, 小數草稿輸入框與統一樣式常數 | 無 |
| 定量分析格式化工具 | `src/components/analysis/analysisFormatters.ts` | 提供數值百分比格式化, 鍵長分區, 摘要產生與經 platform 觸發之 CSV 下載 | ADR-063 |
| 電子結構控制面板 | `src/components/electronic/ElectronicControlPanel.tsx` | 顯示配對化學式並組合 5 個折疊子區段, 以 `resolveActiveSpinGap` 統一自旋能隙解析並透傳 `bandEdgeAnalysis`, 持久化手動開合且不含重複下拉 | ADR-047, ADR-062, ADR-064, ADR-094 |
| 電子版面與座標軸區段 | `src/components/electronic/sections/ElectronicAxesSection.tsx` | 控制並排/單圖, 精細能量雙滑桿, 固定整數 DOS 滑桿, 能量軸標題覆寫, 圖例四角定位與字級 | ADR-054, ADR-058, ADR-082 |
| 能帶反折疊控制區段 | `src/components/electronic/sections/ElectronicUnfoldingSection.tsx` | 控制反折疊開關, 矩陣, 路徑註解, 門檻縮放, 分級診斷橫幅, 條件式 Gamma-only 半網格軸向覆寫與零 accept 掛載 | ADR-075, ADR-076, ADR-077, Guard design/no-file-accept |
| 電子軌域與自旋區段 | `src/components/electronic/sections/ElectronicProjectionSection.tsx` | 單一預設切換, 跨頁鎖色, 依元素預設摺疊全開關分組 (LORBIT=11 次展開) 與色盤彈窗連動 | ADR-023, ADR-051, ADR-074, ADR-083 |
| 電子色盤彈窗 | `src/components/electronic/sections/ElectronicColorPopover.tsx` | 以 body Portal 掛載 z-[60] 並視口夾限, 供 12 色雙底通用色盤 (點選不關) 與防誤關原生自訂選色入口 | ADR-051, ADR-074, ADR-083 |
| 能隙摘要區段 | `src/components/electronic/sections/ElectronicBandGapSection.tsx` | 展示整體與雙自旋能隙及 VBM/CBM, 內嵌載子有效質量 (`m_h*`/`m_e*`, `R^2` 與退化提示) 與帶邊主導軌域 (`LORBIT=11` `lm` 平面展開) 兩組平面子區, 反折疊時過濾鬼態, 記憶簡併配對並擴充剪貼簿摘要 | ADR-063, ADR-077, ADR-082, ADR-094 |
| 電子來源與費米區段 | `src/components/electronic/sections/ElectronicSourceFermiSection.tsx` | 呈現群組名稱, 已載入電子檔案狀態, 手動配對覆寫與費米能階來源微調 | ADR-037, ADR-040 |

## 3. 互動對話框

| 正式名稱 | 程式碼路徑 | 一句話行為契約 | 相關 ADR 或 Guard |
| :--- | :--- | :--- | :--- |
| 匯入結構或專案 | `src/components/ImportModal.tsx` | 支援單檔/拖放/貼上/3 組同步示範結構, 原生目錄與 .zip 句柄匯入, 以及 `'project'` 分頁單層平鋪內建 VASP 專案範本清單 (`import-builtin-project-demo-btn`), 所有檔案輸入維持零副檔名限制 | ADR-002, ADR-043, ADR-091, ADR-092, Guard design/no-file-accept |
| 匯出結構與專案 | `src/components/ExportModal.tsx` | 採 `size="wide"` 桌機左右雙欄零外層捲動佈局, 提供 POSCAR (含精簡 POTCAR 檢查條)/CIF/XYZ/專案 (2x3 摘要) 四格式按需預覽與 platform LF 匯出 | ADR-005, ADR-063, ADR-090 |
| 匯出高解析截圖 | `src/components/SnapshotModal.tsx` | 採 `size="wide"` 桌機左右雙欄零外層捲動佈局, 預設 `1:1` 低解析度 (800x800 PNG) 與 `includeGizmo: false`, 維持 <= 1280px 防抖自動預覽, 2x2 疊層開關與釋放 | ADR-004, ADR-007, ADR-063, ADR-081, ADR-087, ADR-090 |
| 匯出能帶與 DOS 圖 | `src/components/electronic/ElectronicExportModal.tsx` | 比例與解析度解耦 (預設 16:9 低解析度 960x540 PNG), 單源幾何匯出 PNG/SVG 並預設期刊白底 | ADR-035, ADR-039, ADR-077, ADR-081 |
| 建構超胞 | `src/components/SupercellModal.tsx` | 支援倍數或 3x3 矩陣擴胞, 大結構自動降載並可攜帶矩陣跳轉反折疊產生器 | ADR-008, ADR-077 |
| 反折疊 KPOINTS 產生器 | `src/components/UnfoldingKpointsModal.tsx` | 推演超胞矩陣與 Bravais 路徑, 合併 IBZKPT 權重保留並匯出帶註解 KPOINTS | ADR-076, ADR-077 |
| 表面切層建模器 | `src/components/SlabBuilderModal.tsx` | 依 (hkl), 層數, 真空層與正交化建構表面模型, 支援固定底層原子 | ADR-006, ADR-008 |
| 新增原子 | `src/components/AddAtomModal.tsx` | 驗證元素符號, 換算分數/笛卡兒座標並於過近距離時提示重疊警示 | 無 |
| 批次選取原子 | `src/components/BatchSelectModal.tsx` | 依元素, 分數切層或 MIC 球半徑篩選可見原子 (自動排除已隱藏原子), 支援取代/聯集/差集與反選 | ADR-086 |
| 批次基準總表 | `src/components/BatchAnalysisModal.tsx` | 支援已開分頁或勾選節點批次解析, 自動納基準並經 platform 匯出報表 | ADR-031, ADR-055, ADR-063 |
| 專案唯讀文字檢視器 | `src/components/ProjectFileViewerModal.tsx` | 唯讀檢視純文字與大檔 Head/Tail 切片, 支援中止與重連且零寫入 IDB | ADR-072 |
| 快捷鍵與手勢速查 | `src/components/ShortcutsModal.tsx` | 單頁彙整全域/3D (含 B 框選, H/Shift+H 顯隱, M 循環量測, Alt+點擊, 1-9 快選與 Shift+S 截圖)/專案樹/電子圖快捷操作, 並附版本與六態 PWA 更新檢查 | ADR-060, ADR-066, ADR-081, ADR-084, ADR-085, ADR-086 |
| 未存檔與髒更新確認框 | `src/components/WorkspaceModalsHost.tsx` | 覆蓋結構, 關閉未存檔頁, 髒頁套用 PWA 更新或移除髒專案前攔截確認 | ADR-066, ADR-070 |

## 4. UI 原語

基礎 UI 原語清單與硬性紅線統一維護於 `docs/DESIGN_SYSTEM.md` §3, 本檔不重複列舉.
