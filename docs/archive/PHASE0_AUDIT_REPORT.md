# CellStudio Phase 0 唯讀盤點與程式碼健檢報告

- **盤點基準**：`v1.0.1`（`src/` 共 **179** 檔、`tests/` 共 **85** 檔，合計 **264** 檔；其中測試檔 `63` 支、輔助模組 `3` 支、測資 fixture `19` 支）
- **盤點範圍**：`src/` 與 `tests/` 全量 TypeScript AST 靜態分析與關鍵路徑人工檢核（嚴格唯讀，未改動任何既有程式碼或設定）
- **保護基準**：全面對照 `AGENTS.md`、`docs/ARCHITECTURE.md` 與 `docs/DECISIONS.md`（`ADR-01` 至 `ADR-66`），凡屬受保護相容項皆已明確標註

---

## 1. 檔案體積與複雜度排行

### 1.1 `src/` 超過 200 行檔案全清單（共 117 檔，依行數降序）

> 拆分優先級準則：依專案規範（超過 350-400 行且承載 3 個以上獨立關注點），**P1** 為高優先拆分目標（體積 > 800 行或多職責高耦合）；**P2** 為次優先拆分目標（400-800 行且具 3+ 關注點，或可按領域拆分之字典檔）；**暫不拆**為單一內聚演算法、純型別定義、受唯讀契約保護（`src/core/`）或低於 400 行之穩定模組。

| # | 檔案路徑 | 行數 | 位元組 (KB) | Export 數量 | 核心職責（1 句話） | 建議拆分優先級 |
|---:|---|---:|---:|---:|---|---|
| 1 | `src/analysis/electronic/plotLayout.ts` | 3722 | 125.6 | 59 | 計算能帶與 DOS 出版級 SVG 幾何、刻度、配色、圖例與十字準線命中 | P1 |
| 2 | `src/hooks/useProjectWorkspace.ts` | 2652 | 84.3 | 14 | 管理專案樹狀態、ZIP/原生目錄載入、IndexedDB 持久化與動態同步監看 | P1 |
| 3 | `src/hooks/useElectronicWorkspace.ts` | 2650 | 88.7 | 28 | 管理電子結構分組載入、解析快取、費米能級仲裁與繪圖設定狀態 | P1 |
| 4 | `src/renderer/CrystalViewport.ts` | 1932 | 67.5 | 11 | 封裝單一常駐 Three.js WebGL 場景、軌道相機、實例化網格與互動渲染 | P1 |
| 5 | `src/project/projectStorage.ts` | 1716 | 55.0 | 61 | 封裝專案中繼資料、檔案快取、句柄與電子結構二進位快取之 IndexedDB/記憶體後端 | P1 |
| 6 | `src/components/electronic/ElectronicPlotCanvas.tsx` | 1709 | 60.0 | 6 | 渲染能帶與 DOS SVG 畫布、圖層元素、行動翻轉與觸控放大鏡互動容器 | P1 |
| 7 | `src/project/electronicGrouping.ts` | 1539 | 48.2 | 8 | 掃描並配對跨目錄材料電子結構群組、計算費米能級來源與衝突診斷 | P1 |
| 8 | `src/components/AnalysisPanel.tsx` | 1434 | 58.8 | 2 | 渲染晶格、鍵長、八面體畸變、容忍因子與結構比較之定量分析面板 | P1 |
| 9 | `src/i18n/en.ts` | 1312 | 68.5 | 1 | 全站英文 UI 文案與參數化模板字典（與 `zh-TW.ts` 鍵值 100% 同步） | P2（可選按領域拆分） |
| 10 | `src/hooks/useViewportSettings.ts` | 1305 | 43.9 | 27 | 管理 3D 檢視設定、色票偏好持久化、鍵結規則、多面體與晶面圖層狀態 | P1 |
| 11 | `src/i18n/zh-TW.ts` | 1297 | 69.7 | 1 | 全站繁體中文 UI 文案與參數化模板字典（與 `en.ts` 鏡像對應） | P2（隨 `en.ts` 同步） |
| 12 | `src/project/liveFolderSync.ts` | 1268 | 41.2 | 33 | 實作原生資料夾與 ZIP 檔案雙引擎動態輪詢、差異比對與自動失效機制 | P1 |
| 13 | `src/hooks/useStructureAnalysis.ts` | 1139 | 34.6 | 26 | 驅動定量結構分析計算、外部參照結構載入與匯出報告狀態管理 | P1 |
| 14 | `src/project/projectScanner.ts` | 1113 | 34.7 | 17 | 遞迴掃描專案目錄與 ZIP 樹狀索引、識別 VASP 計算節點與結構檔案 | P1 |
| 15 | `src/App.tsx` | 1098 | 42.7 | 2 | 頂層工作區編排殼層，串接所有狀態 Hook、雙視圖常駐與面板佈局 | P1 |
| 16 | `src/hooks/useEditorSession.ts` | 969 | 31.0 | 8 | 管理結構編輯歷史堆疊、選取集、拖放匯入與各項結構編輯操作入口 | P1 |
| 17 | `src/io/cifParser.ts` | 968 | 28.3 | 5 | 無頭 CIF 語法詞法解析、對稱操作展開與晶格/原子坐標重建 | P2 |
| 18 | `src/viewer/sceneBuilder.ts` | 956 | 30.4 | 3 | 依結構與設定建構 3D 渲染場景資料（邊界擴展、化學鍵、多面體與晶面） | P1 |
| 19 | `src/viewer/bondDetection.ts` | 946 | 28.4 | 15 | 實作三層混合化學鍵偵測、ECoN 權重推估與 Boundary Mode 2 週期補全 | P1 |
| 20 | `src/motion/useMagneticSheet.ts` | 942 | 30.4 | 38 | 實作行動端三段式磁吸底部抽屜之手勢追蹤、速度慣性與物理彈簧動效 | P2 |
| 21 | `src/hooks/workspaceTabs.ts` | 907 | 28.0 | 33 | 實作多晶體分頁（上限 12）不可變狀態機、相機快照、髒狀態與切換演算法 | P2 |
| 22 | `src/components/ExportModal.tsx` | 853 | 31.2 | 2 | 提供 POSCAR/CIF/XYZ/.cellstudio.json 匯出設定、POTCAR 順序警示與即時預覽 | P2 |
| 23 | `src/project/zipReader.ts` | 795 | 24.2 | 8 | 零依賴惰性 ZIP 讀取器，僅讀 EOCD 尾端與中央目錄並按需解壓單一條目 | P2 |
| 24 | `src/components/BatchAnalysisModal.tsx` | 786 | 29.5 | 2 | 跨多結構批次定量分析總表計算、排序篩選與 CSV/Markdown 匯出對話框 | P2 |
| 25 | `src/components/AppHeader.tsx` | 784 | 29.4 | 6 | 應用程式頂部導覽列、視圖切換、專案入口、工具選單與主題/語系控制 | P2 |
| 26 | `src/components/ImportModal.tsx` | 767 | 27.6 | 2 | 結構檔與專案目錄/ZIP 匯入、範例切換、拖放區與純文字貼上解析對話框 | P2 |
| 27 | `src/hooks/useWorkspaceTabs.ts` | 766 | 24.3 | 5 | 封裝多分頁 React 狀態、跨分頁設定同步、關閉保護與專案節點開啟流程 | P2 |
| 28 | `src/editor/slabBuilder.ts` | 759 | 22.3 | 10 | 無頭表面切層引擎：Bezout 基變換、SO(3) 旋轉對齊、終止面偵測與真空層建構 | P2 |
| 29 | `src/components/InspectorPanel.tsx` | 758 | 33.1 | 8 | 3D 檢視右側面板容器，整合結構摘要、選取編輯、對稱、分析與圖層分頁 | P2 |
| 30 | `src/project/electronicPairing.ts` | 741 | 23.2 | 9 | 計算同材料下能帶、DOS、PROCAR 與 OUTCAR 檔案之自動配對評分規則 | P2 |
| 31 | `src/project/handleStorage.ts` | 736 | 22.7 | 39 | 封裝 File System Access API 目錄/ZIP 句柄挑選、權限查詢與按路徑惰性讀取 | P2 |
| 32 | `src/io/projectArchive.ts` | 735 | 22.4 | 10 | `.cellstudio.json` 專案封存檔之版本驗證、序列化與舊檔相容反序列化（受 ADR-03 保護） | P2 |
| 33 | `src/components/project/ProjectTreeFileView.tsx` | 695 | 29.3 | 4 | 渲染專案檔案樹階層節點、圖示狀態、篩選搜尋與單擊開分頁互動清單 | P2 |
| 34 | `src/components/MathFormulaView.tsx` | 689 | 21.5 | 2 | 零依賴結構分析數學公式視覺排版與變數數值代入顯示元件 | 暫不拆 |
| 35 | `src/components/electronic/ElectronicControlPanel.tsx` | 654 | 23.8 | 7 | 電子結構右側控制面板外殼，整合來源、能隙、投影與軸線四個子區段 | P2 |
| 36 | `src/components/AtomEditSection.tsx` | 647 | 26.2 | 2 | 選取原子之座標編輯、元素置換、批次刪除、選擇性動力學與距離/夾角量測介面 | P2 |
| 37 | `src/analysis/electronic/bandGap.ts` | 640 | 17.2 | 12 | 計算自旋/非自旋能帶之 VBM/CBM、直接/間接能隙、金屬態判定與拋物線有效質量 | P2 |
| 38 | `src/project/electronicCacheCodec.ts` | 625 | 19.7 | 13 | 將解析後電子結構壓縮編解碼為 `TypedArray` 二進位快取結構並估算位元組數 | P2 |
| 39 | `src/components/VectorOverlaySection.tsx` | 616 | 24.5 | 2 | 3D 原子向量場匯入（OUTCAR/JSON/結構差）、縮放/著色設定與剪貼簿複製介面 | P2 |
| 40 | `src/components/electronic/sections/ElectronicSourceFermiSection.tsx` | 612 | 23.8 | 4 | 電子結構資料來源切換、檔案覆寫、費米能級來源挑選與手動位移控制區段 | P2 |
| 41 | `src/renderer/renderingMath.ts` | 604 | 19.0 | 41 | 3D 渲染純數學輔助函式（輪廓縮放、深度霧範圍、螢幕投影、快照解析度計算） | P2 |
| 42 | `src/components/EditorToolbar.tsx` | 597 | 21.3 | 5 | 渲染 3D 視口浮動編輯工具列與水平滾動遮罩（含已棄用 `EditorToolbar` 空函式） | P2 |
| 43 | `src/components/electronic/usePlotMobileFlip.ts` | 597 | 20.5 | 3 | 處理行動端能帶/DOS 繪圖全螢幕橫向翻轉 FLIP 過場動效與座標轉換 | P2 |
| 44 | `src/analysis/electronic/fermiAndReciprocal.ts` | 573 | 16.9 | 15 | 解析 OUTCAR/DOSCAR 費米能級、KPOINTS 高對稱路徑與倒晶格 k 路徑距離投影 | P2 |
| 45 | `src/analysis/structure/octahedralMetrics.ts` | 556 | 16.4 | 6 | 計算鈣鈦礦/八面體配位鍵長畸變、鍵角變異數、Baur 指數與鄰接傾斜角 | 暫不拆 |
| 46 | `src/analysis/electronic/procarParser.ts` | 553 | 17.1 | 7 | 分塊串流解析 VASP `PROCAR` 並即時壓縮為元素/軌域 `Float32Array` 權重 | 暫不拆 |
| 47 | `src/motion/useModalMotion.ts` | 550 | 14.7 | 13 | 統一管理桌面/行動對話框進出動畫、Escape 關閉與焦點回退生命週期 | P2 |
| 48 | `src/motion/useSwipeDismissDrawer.ts` | 541 | 17.5 | 27 | 實作左右滑動關閉抽屜手勢辨識、遮罩透明度聯動與防誤觸點擊抑制 | P2 |
| 49 | `src/motion/useTactilePress.ts` | 541 | 15.4 | 14 | 實作零重渲染觸覺按壓縮放與拖曳邊界阻尼物理動效 Hook | P2 |
| 50 | `src/components/SlabBuilderModal.tsx` | 538 | 20.3 | 2 | 表面切層參數設定、Miller 指數預覽、終止面選擇與即時結構生成對話框 | P2 |
| 51 | `src/components/PolyhedraSection.tsx` | 533 | 22.1 | 2 | 配位多面體規則增刪、自動偵測、透明度與邊框顯示設定面板區段 | P2 |
| 52 | `src/viewer/bondChemistry.ts` | 532 | 11.4 | 24 | 化學鍵類型分類（離子/共價/金屬/氫鍵）、電負度與預設鍵長上下限表 | 暫不拆 |
| 53 | `src/hooks/useProjectElectronicBridge.ts` | 521 | 16.2 | 3 | 橋接專案工作區與電子結構工作區，協調過期資源重載與跨視圖切換 | P2 |
| 54 | `src/components/ProjectTreeSidebar.tsx` | 510 | 17.0 | 6 | 左側專案樹側欄外殼，切換檔案檢視/電子群組檢視與行動端抽屜承載 | P2 |
| 55 | `src/components/electronic/usePlotPointerLoupe.ts` | 508 | 15.3 | 6 | 處理能帶/DOS 畫布指標十字準線追蹤、觸控筆/長按微距放大鏡互動狀態 | P2 |
| 56 | `src/components/useWorkspacePanelSlices.ts` | 502 | 18.5 | 4 | 以 `useMemo` 穩定化傳遞至各主面板之 Props 切片以避免無謂重渲染（受 ADR-64 保護） | P2 |
| 57 | `src/components/WarningBanner.tsx` | 500 | 18.7 | 4 | 渲染可收合多層級工作區警示橫幅與焦點動畫過渡元件 | 暫不拆 |
| 58 | `src/components/WorkspaceModalsHost.tsx` | 487 | 17.4 | 3 | 集中掛載工作區全部 10 個對話框並綁定對應狀態與回呼 | 暫不拆 |
| 59 | `src/components/BondRulesSection.tsx` | 486 | 16.8 | 2 | 元素對化學鍵規則自訂上下限、樣式切換與自動重置管理區段 | 暫不拆 |
| 60 | `src/components/electronic/ElectronicExportModal.tsx` | 486 | 15.3 | 2 | 電子結構圖表出版級 SVG / 300-600 DPI PNG 尺寸預設與即時預覽匯出對話框 | 暫不拆 |
| 61 | `src/renderer/AxisGizmo.ts` | 486 | 14.5 | 15 | 以 2D Canvas 繪製同步主相機旋轉之晶軸座標指示器與離屏快照疊加 | 暫不拆 |
| 62 | `src/analysis/structure/bondAnalysis.ts` | 483 | 15.7 | 7 | 計算元素對鍵長統計分佈、配位數直方圖與參考結構鍵長偏差分析 | 暫不拆 |
| 63 | `src/motion/useExpandingTabs.ts` | 476 | 14.1 | 16 | 實作水平展開分頁列自動居中滾動與彈簧動畫指示條 | 暫不拆 |
| 64 | `src/components/ControlPanel.tsx` | 467 | 17.6 | 2 | 3D 檢視顯示模式、著色、投影、背景、原子/鍵結半徑與輔助覆蓋控制區段 | 暫不拆 |
| 65 | `src/components/RightPanelShell.tsx` | 461 | 17.6 | 3 | 雙軸裝置自適應四態右側面板外殼（常駐/可折疊/行動抽屜/平板抽屜） | 暫不拆 |
| 66 | `src/hooks/appVersionController.ts` | 457 | 12.7 | 14 | 實作 PWA Service Worker 更新檢查、安裝監聽、重新載入防呆與狀態機 | 暫不拆 |
| 67 | `src/components/BatchSelectModal.tsx` | 439 | 14.6 | 2 | 依元素、分數座標範圍或選擇性動力學條件批次選取原子之對話框 | 暫不拆 |
| 68 | `src/components/SnapshotModal.tsx` | 438 | 15.3 | 2 | 3D 結構高解析 PNG 快照尺寸、背景、座標軸與防爆記憶體預覽對話框 | 暫不拆 |
| 69 | `src/renderer/PolyhedraLayer.ts` | 436 | 13.1 | 2 | 負責配位多面體透明面片與外框線段之 Three.js 網格建置與資源釋放 | 暫不拆 |
| 70 | `src/viewer/polyhedra.ts` | 434 | 13.8 | 6 | 依中心/配體規則以 3D 凸包演算法建構配位多面體幾何與 Baur 指標 | 暫不拆 |
| 71 | `src/viewer/vectorField.ts` | 433 | 12.4 | 8 | 解析/比對結構位移與磁矩向量並產生 3D 箭頭渲染實例資料 | 暫不拆 |
| 72 | `src/viewer/types.ts` | 427 | 14.7 | 40 | 定義 3D 檢視層所有純 TypeScript 型別、預設設定（含 ADR-03 `bondTolerance: 1.15`）與場景契約 | 暫不拆 |
| 73 | `src/renderer/ViewportSnapshotExporter.ts` | 416 | 14.1 | 5 | 隔離主渲染狀態並合成離屏高解析 3D PNG（含座標軸與量測標註） | 暫不拆 |
| 74 | `src/components/LatticePlaneSection.tsx` | 405 | 15.0 | 2 | `(hkl)` 晶面規則管理、面間距預覽、顏色與透明度設定介面 | 暫不拆 |
| 75 | `src/components/SupercellModal.tsx` | 404 | 14.2 | 2 | 3x3 整數超胞矩陣輸入、預設倍率與預估原子數降載警告對話框 | 暫不拆 |
| 76 | `src/components/ViewportCanvas.tsx` | 392 | 13.7 | 4 | 單一 `CrystalViewport` React 承載容器、命令式 ref 介面與量測標註覆蓋層 | 暫不拆 |
| 77 | `src/hooks/useWorkspaceChromeLayout.ts` | 382 | 12.7 | 3 | 協調左右面板開合、行動底部抽屜高度、純淨展示模式（Zen）與響應式佈局 | 暫不拆 |
| 78 | `src/analysis/electronic/doscarParser.ts` | 376 | 11.9 | 2 | 無頭解析 VASP `DOSCAR` 總態密度、分波投影與高斯展寬濾波 | 暫不拆 |
| 79 | `src/hooks/useSymmetryState.ts` | 372 | 12.3 | 5 | 管理 `@spglib/moyo-wasm` 空間群分析非同步執行、對稱公差與標準化操作 | 暫不拆 |
| 80 | `src/viewer/convexHull3d.ts` | 371 | 11.0 | 3 | 純數值 3D 增量凸包與共面合併演算法，供配位多面體面片與外緣計算 | 暫不拆 |
| 81 | `src/components/project/ProjectConnectionBar.tsx` | 367 | 14.0 | 2 | 專案側欄頂部連線狀態列、重新授權、動態同步觸發與批次分析入口 | 暫不拆 |
| 82 | `src/analysis/structure/exportReport.ts` | 353 | 15.2 | 5 | 將定量結構分析結果序列化為結構化 JSON、CSV 與 Markdown 報告 | 暫不拆 |
| 83 | `src/components/electronic/ElectronicCanvasTopBar.tsx` | 350 | 12.0 | 2 | 電子結構畫布頂部材料群組切換器、能隙摘要與快捷操作列 | 暫不拆 |
| 84 | `src/analysis/structure/shannonRadii.ts` | 349 | 9.6 | 8 | 內建 Shannon 離子半徑查詢表與鈣鈦礦 A/B/X 位點半徑推算函式 | 暫不拆 |
| 85 | `src/symmetry/moyoAdapter.ts` | 339 | 10.2 | 3 | `@spglib/moyo-wasm` 唯一邊界轉接器（列向量串接、`wrapFrac` 與懶載入初始化） | 暫不拆 |
| 86 | `src/core/poscarParser.ts` | 337 | 11.1 | 2 | VASP `POSCAR`/`CONTCAR` 解析核心（唯讀穩定，禁止改動簽章） | 暫不拆（`src/core/` 唯讀保護） |
| 87 | `src/components/WorkspaceBannerStack.tsx` | 333 | 12.6 | 4 | 彙整工作區各來源警示、PWA 更新通知與權限恢復提示並依序渲染 | 暫不拆 |
| 88 | `src/motion/useLiquidIndicator.ts` | 328 | 10.1 | 6 | 以 GPU transform 實作分段控制器滑動指示塊物理彈簧動畫 | 暫不拆 |
| 89 | `src/components/SymmetryPanel.tsx` | 327 | 12.8 | 2 | 顯示空間群、點群、Wyckoff 位點表、公差微調與原胞/慣用胞轉換按鈕 | 暫不拆 |
| 90 | `src/viewer/cpkPalette.ts` | 324 | 9.8 | 15 | 內建 CPK / VESTA / Muted 三套元素色票表與自訂色碼解析工具 | 暫不拆 |
| 91 | `src/components/electronic/sections/ElectronicAxesSection.tsx` | 322 | 10.8 | 7 | 電子結構能量視窗、DOS 上限、高斯展寬、圖例與風格主題設定區段 | 暫不拆 |
| 92 | `src/index.css` | 318 | 7.4 | 0 | 全站語意色彩 CSS 變數（亮/暗主題）、字體與共用互動樣式定義 | 暫不拆 |
| 93 | `src/analysis/electronic/types.ts` | 314 | 9.2 | 31 | 定義電子結構解析、能隙、費米能級、繪圖設定與錯誤代碼純型別 | 暫不拆 |
| 94 | `src/components/electronic/sections/ElectronicProjectionSection.tsx` | 313 | 12.1 | 2 | 投影能帶（Fatband）與分波態密度（PDOS）元素/軌域系列開關與色碼編輯區段 | 暫不拆 |
| 95 | `src/components/AddAtomModal.tsx` | 311 | 10.7 | 2 | 新增單顆原子（分數/笛卡兒座標與選擇性動力學標記）對話框 | 暫不拆 |
| 96 | `src/components/ui/DualRangeSlider.tsx` | 299 | 10.8 | 2 | 支援觸控與鍵盤之雙端點數值區間滑桿基礎 UI 元件 | 暫不拆 |
| 97 | `src/io/xyzParser.ts` | 295 | 8.6 | 2 | 無頭 XYZ / Extended XYZ 檔案解析器（含 Lattice 註解解析） | 暫不拆 |
| 98 | `src/viewer/latticePlane.ts` | 295 | 7.7 | 4 | 計算 `(hkl)` 晶面與單位晶胞交集多邊形頂點、外法向量與面間距 | 暫不拆 |
| 99 | `src/core/math.ts` | 285 | 8.7 | 20 | 3x3 晶格矩陣運算、列向量座標轉換與自適應非正交 MIC 核心（唯讀穩定） | 暫不拆（`src/core/` 唯讀保護） |
| 100 | `src/core/operations.ts` | 277 | 8.3 | 8 | 擴胞、原子增刪置換、包裹分數座標等不可變核心操作（唯讀穩定） | 暫不拆（`src/core/` 唯讀保護） |
| 101 | `src/analysis/structure/types.ts` | 276 | 9.1 | 24 | 定義定量結構分析指標、公式推導與批次基準總表資料型別 | 暫不拆 |
| 102 | `src/components/ui/SegmentedControl.tsx` | 276 | 9.4 | 4 | 結合液態滑動指示器之分段切換按鈕基礎 UI 元件 | 暫不拆 |
| 103 | `src/components/electronic/sections/ElectronicBandGapSection.tsx` | 258 | 9.4 | 2 | 呈現能隙型態、VBM/CBM k 點、有效質量與剪貼簿摘要複製區段 | 暫不拆 |
| 104 | `src/hooks/warningBannerLogic.ts` | 256 | 6.7 | 17 | 警示橫幅合併排序、自動收合規則與鍵盤焦點純函式邏輯（ADR-63） | 暫不拆 |
| 105 | `src/hooks/useDeviceProfile.ts` | 251 | 7.6 | 4 | 偵測視口尺寸、指標精度與橫直向，產出雙軸自適應裝置設定檔 | 暫不拆 |
| 106 | `src/analysis/structure/perovskiteTolerance.ts` | 246 | 7.2 | 1 | 計算鈣鈦礦 Goldschmidt 容忍因子 $t$ 與八面體因子 $\mu$ 及配方推導 | 暫不拆 |
| 107 | `src/renderer/ViewportMaterials.ts` | 242 | 7.4 | 10 | 建立與統一管理四種 3D 著色材質（Standard/Glossy/Matte/Toon）與釋放 | 暫不拆 |
| 108 | `src/motion/useImeAnchor.ts` | 236 | 7.7 | 16 | 監聽行動端 `visualViewport` 虛擬鍵盤彈起並以 GPU transform 平移對話框 | 暫不拆 |
| 109 | `src/components/ElementColorSection.tsx` | 233 | 9.5 | 2 | 元素基礎色票切換、個別元素色碼覆寫與跨分頁全域套用開關區段 | 暫不拆 |
| 110 | `src/motion/spring.ts` | 233 | 6.7 | 10 | 無頭阻尼彈簧數值積分器與預設物理參數庫（零 DOM 依賴） | 暫不拆 |
| 111 | `src/components/CameraControlBar.tsx` | 232 | 9.0 | 2 | 3D 視口相機晶軸預設視角、重設視角、正交/透視切換與快照快捷列 | 暫不拆 |
| 112 | `src/components/ShortcutsModal.tsx` | 229 | 7.7 | 2 | 依作業系統呈現全站鍵盤快捷鍵速查對話框 | 暫不拆 |
| 113 | `src/editor/helpers.ts` | 226 | 6.0 | 7 | 編輯器常用不可變輔助函式（公式計算、原子搜尋、選擇性動力學切換） | 暫不拆 |
| 114 | `src/editor/history.ts` | 222 | 5.4 | 11 | 有界 Undo/Redo 不可變歷史堆疊狀態機 | 暫不拆 |
| 115 | `src/components/WorkspaceTabBar.tsx` | 221 | 7.7 | 2 | 多晶體工作區頂部分頁標籤列、髒標記、展開動畫與關閉保護互動 | 暫不拆 |
| 116 | `src/analysis/electronic/eigenvalParser.ts` | 215 | 6.5 | 2 | 無頭解析 VASP `EIGENVAL` 自旋通道、k 點權重與本徵值矩陣 | 暫不拆 |
| 117 | `src/project/types.ts` | 213 | 7.4 | 22 | 定義專案檔案樹、索引節點、動態同步事件與持久化狀態型別 | 暫不拆 |

### 1.2 `src/i18n/` 全目錄行數檢核（共 5 檔）

| 檔案路徑 | 行數 | 位元組 (KB) | Export 數量 | 狀態備註 |
|---|---:|---:|---:|---|
| `src/i18n/en.ts` | 1312 | 68.5 | 1 | 全站基準英文鍵值表，單一大物件字面值，可於後期按模組拆分子字典 |
| `src/i18n/zh-TW.ts` | 1297 | 69.7 | 1 | 與 `en.ts` 100% 鍵值與佔位符同步（`tests/i18n/i18n.test.ts` 把關） |
| `src/i18n/I18nContext.tsx` | 131 | 3.5 | 8 | React Context 與語系偵測 / `localStorage` 持久化 |
| `src/i18n/types.ts` | 20 | 0.5 | 5 | `Locale` 與 `TranslationKey` 型別定義 |
| `src/i18n/index.ts` | 20 | 0.3 | 15 | 匯出桶檔 |

### 1.3 `v1.0.0` 已拆解 6 大元件目前剩餘行數

| 檔案路徑 | 目前行數 | 位元組 (KB) | 現況評估 | 建議拆分優先級 |
|---|---:|---:|---|---|
| `src/renderer/CrystalViewport.ts` | 1932 | 67.5 | 已抽離材質、拾取、快照與多面體等層，但仍承載相機/軌道、原子與鍵 InstancedMesh、晶胞/選取/量測繪製等 5+ 職責 | P1 |
| `src/components/electronic/ElectronicPlotCanvas.tsx` | 1709 | 60.0 | 已抽離 `usePlotMobileFlip` 與 `usePlotPointerLoupe`，仍內含整份能帶/DOS/圖例/放大鏡 SVG 渲染樹 | P1 |
| `src/App.tsx` | 1098 | 42.7 | 已抽離 `useWorkspacePanelSlices`、`WorkspaceModalsHost` 等，仍為高 Fan-out（27）之頂層組裝檔 | P1 |
| `src/components/InspectorPanel.tsx` | 758 | 33.1 | 仍承載 3D 右側多子分頁與部分內嵌摘要邏輯，Fan-out 達 18 | P2 |
| `src/components/electronic/ElectronicControlPanel.tsx` | 654 | 23.8 | 已拆分 4 個 `sections/*` 子元件，但外殼仍含較多設定膠水與預設切換邏輯 | P2 |
| `src/components/ProjectTreeSidebar.tsx` | 510 | 17.0 | 已拆分 `ProjectConnectionBar`、`ProjectTreeFileView`、`ProjectElectronicGroupList`，體積接近合理區間 | P2 |

---

## 2. 死碼、重複邏輯與過渡層盤點

### 2.1 未引用 Export（`src/` 與 `tests/` 皆無任何跨檔匯入）

#### A. 完全未引用之死碼 / 廢棄符號（共 11 項）

| `file:line` | 符號名稱 | 宣告型態 | 現況與處置建議 |
|---|---|---|---|
| `src/components/EditorToolbar.tsx:106` | `EditorToolbar` | `function` | 實作僅為 `return null` 之遺留佔位元件；僅被未使用桶檔 `src/components/index.ts` 轉匯出，可直接刪除 |
| `src/analysis/structure/shannonRadii.ts:233` | `getShannonEntry` | `function` | 檔內外皆 0 引用，無測試涵蓋，可移除或改為內部函式 |
| `src/analysis/structure/shannonRadii.ts:241` | `getShannonPresets` | `function` | 檔內外皆 0 引用，無測試涵蓋，可移除 |
| `src/editor/types.ts:52` | `ExportDialogOptions` | `interface` | 檔內外皆 0 引用之遺留介面，可刪除 |
| `src/project/handleStorage.ts:388` | `removePersistedProjectHandle` | `function` | 僅轉呼 `clearPersistedProjectHandle`，全站 0 引用，可刪除 |
| `src/project/projectStorage.ts:1623` | `deleteElectronicCacheEntry` | `function` | 全站與測試 0 引用（僅使用批次 `invalidateElectronicCacheByPaths` 與 `clearElectronicCache`），可刪除 |
| `src/viewer/bondChemistry.ts:418` | `getElectronegativityDifference` | `function` | 檔內外皆 0 引用，可刪除 |
| `src/viewer/types.ts:11` | `DisplayMode` | `type` | `DisplayStyle` 之遺留別名，全站 0 引用，確認無外部消費後可移除 |
| `src/viewer/types.ts:255` | `ViewportSettings` | `type` | `ViewerSettings` 之遺留別名，全站 0 引用，可移除 |
| `src/viewer/types.ts:319` | `SceneAtom` | `type` | `RenderAtomInstance` 之遺留別名，全站 0 引用，可移除 |
| `src/viewer/types.ts:342` | `SceneBond` | `type` | `RenderBondHalf` 之遺留別名，全站 0 引用，可移除 |

#### B. 僅於定義檔內部使用之多餘 `export` 統計（共 362 項）
- **數值 / 函式 / 常數**：109 項（多分布於 `src/project/projectStorage.ts`、`src/analysis/electronic/plotLayout.ts`、`src/renderer/renderingMath.ts`、`src/motion/useMagneticSheet.ts`、`src/hooks/workspaceTabs.ts`；另 `src/App.tsx:97` 之具名 `export function App` 實際僅由同檔 `export default App` 導出）。
- **型別 / 介面**：253 項。
- **重要保護註記**：凡位於 `src/core/` 之公開匯出，一律**受 `AGENTS.md` / `docs/ARCHITECTURE.md` 唯讀穩定契約保護，不可刪除或改為非公開**；其餘非 `src/core/` 模組於重構拆分時可順帶收斂為模組私有符號，降低公開 API 表面積。

### 2.2 跨檔重複邏輯（共 17 組）

| 重複模式 / 符號 | 出現位置（`file:line`） | 重複內容與整合建議 |
|---|---|---|
| `yieldToEventLoop` | `src/analysis/electronic/procarParser.ts:416`<br>`src/components/BatchAnalysisModal.tsx:67`<br>`src/hooks/useProjectWorkspace.ts:316` | 三處重複實作 `setTimeout(..., 0)` 讓出主執行緒；注意 `procarParser.ts` 屬無頭層（ADR-55），若抽共用須維持純 JS 零 DOM/React 依賴 |
| `clamp` | `src/analysis/electronic/plotLayout.ts:628`<br>`src/io/projectArchive.ts:218`<br>`src/motion/spring.ts:35`<br>`src/renderer/AxisGizmo.ts:90` | 四處重複定義數值截斷函式（`Math.min(max, Math.max(min, value))`） |
| 檔名淨化 (`sanitizeFileStem` / `sanitizeFilenameBase` / `sanitizeCifBlockName`) | `src/components/SnapshotModal.tsx:61`<br>`src/components/electronic/ElectronicExportModal.tsx:38`<br>`src/components/AnalysisPanel.tsx:118`<br>`src/io/cifWriter.ts:24`<br>`src/components/ExportModal.tsx:59` | 多處各自以正規表達式清理檔名與 CIF data block 名稱 |
| `collectCalculationNodes` | `src/components/electronic/sections/ElectronicSourceFermiSection.tsx:27`<br>`src/project/projectScanner.ts:548` | 重複遞迴遍歷 `ProjectTreeNode` 收集計算目錄節點，UI 層應直接匯入 `src/project/` 版本 |
| `isAbortError` | `src/hooks/useElectronicWorkspace.ts:640`<br>`src/project/handleStorage.ts:207` | 重複檢查 `AbortError` 例外名稱 |
| `stripZipExtension` | `src/hooks/useProjectWorkspace.ts:326`<br>`src/project/liveFolderSync.ts:193` | 重複剝除 `.zip` 副檔名邏輯 |
| `isPoscarName` / `isContcarName` | `src/hooks/useStructureAnalysis.ts:178,183`<br>`src/project/projectScanner.ts:85,98` | 重複判定 VASP POSCAR/CONTCAR 檔名規則 |
| `extractSpeciesBlocks` | `src/io/cifParser.ts:652`<br>`src/io/xyzParser.ts:48` | 重複將原子列表壓縮為有序 `species` / `counts` 區塊，可抽出為 `src/io/` 共用輔助 |
| `clampPrecision` / `formatNumber` | `src/io/cifWriter.ts:10,15`<br>`src/io/xyzWriter.ts:10,15`<br>（參考 `src/core/poscarWriter.ts:12`） | `cifWriter` 與 `xyzWriter` 幾乎逐字重複（`src/core/poscarWriter.ts` 受唯讀契約保護不可更動，僅整合 `src/io/` 內部） |
| `setPointerCaptureSafe` / `releasePointerCaptureSafe` | `src/motion/useMagneticSheet.ts:367,377`<br>`src/motion/useTactilePress.ts:120,130` | 動效層兩處重複實作安全指標捕獲封裝，可共用至 `src/motion/` 內部工具 |
| `isRecord` | `src/io/projectArchive.ts:75`<br>`src/project/electronicCacheCodec.ts:320` | 重複實作 `typeof v === 'object' && v !== null && !Array.isArray(v)` 守衛 |
| `VALID_COLOR_PALETTES` | `src/hooks/useViewportSettings.ts:53`<br>`src/io/projectArchive.ts:58` | 重複硬編碼色票白名單 `Set(['cpk', 'vesta', 'muted'])`，應以 `src/viewer/` 為單一真實來源 |
| `parseVaspFloat` | `src/analysis/electronic/fermiAndReciprocal.ts:29`<br>（對照 `src/core/poscarParser.ts:35`） | Fortran `D`/`d` 指數浮點解析與 `core` 重複（因 `src/core/` 唯讀，此項僅標註不可回改 `core`） |
| `SHADING_STYLES` | `src/renderer/PolyhedraLayer.ts:27`<br>`src/renderer/ViewportMaterials.ts:24` | 渲染層兩處重複宣告著色風格常數陣列 |
| `UP_Y` / `X_AXIS` | `src/renderer/CrystalViewport.ts:116-117`<br>`src/renderer/VectorFieldLayer.ts:18-19` | 渲染層重複宣告唯讀單位軸 `THREE.Vector3` 常數 |
| `formatSignedPct` / `formatTabOptionLabel` | `src/components/AnalysisPanel.tsx:92,97`<br>`src/components/BatchAnalysisModal.tsx:85,91` | 定量分析與批次分析對話框重複實作百分比格式化與分頁標籤字串 |
| 直接存取 `window.localStorage` 包裝 | `src/hooks/useViewportSettings.ts:61-70`<br>`src/hooks/useElectronicWorkspace.ts:180-186`<br>`src/i18n/I18nContext.tsx:33-38,95-100` | 三處各自撰寫 `try/catch` 封裝直接呼叫瀏覽器 `window.localStorage`，未統一經由 `src/platform/`（對照 ADR-63 平台邊界） |

### 2.3 CSS 冗餘檢查（`src/index.css`）

- **自訂 Class 掃描結果**：共定義 **8** 個自訂類別（`.dark`、`.font-mono`、`.instrument-slider`、`.math-formula`、`.modal-shell-close-btn`、`.progress-indeterminate-bar`、`.tabular-nums`、`.tactile-press-surface`），**全數皆有實際元件或腳本引用（0 個冗餘 Class）**。
- **CSS 自訂屬性掃描結果**：所有定義於 `:root` 與 `.dark` 的語意色彩與排版變數皆有 `var(...)` 參照（**0 個未引用變數**）。

### 2.4 過渡層、未使用桶檔與 ADR 保護項現況

| 項目路徑 | 類型 | 實際引用處（數量） | ADR 保護與處置建議 |
|---|---|---|---|
| `src/components/warningBannerLogic.ts` | 過渡轉匯出層 | **3 處**：`src/components/WarningBanner.tsx`、`src/components/index.ts`、`tests/components/warningBannerLogic.test.ts` | **受 ADR-63 脈絡約束**（`v1.0.0` `A1-01` 為消除 `hooks -> components` 反向依賴所留之相容轉匯出）。待上述 3 處改直接匯入 `src/hooks/warningBannerLogic` 後即可安全下線 |
| `src/components/index.ts` | 未使用桶檔 | **0 處**（`src/` 與 `tests/` 均無任何匯入） | Fan-out 高達 **31** 卻完全無人引用，且仍引用廢棄之 `EditorToolbar` 與轉匯出檔，可直接移除以消除冗餘圖邊 |
| `src/components/EditorToolbar.tsx:106` | 遺留空元件 | 僅由 `src/components/index.ts` 匯出 | 已由同檔 `ViewportEditorBars` 取代，移除未使用桶檔後可一併刪除 |
| `src/viewer/types.ts:266` (`bondTolerance: 1.15`) 與 `src/io/projectArchive.ts` 舊檔反序列化 | 舊檔相容層 | `sceneBuilder.ts`、`projectArchive.ts` 及回歸測試 | **受 ADR-03 保護，不可刪除**（維持 M1-M9 舊 `.cellstudio.json` 與自動鍵結容差相容性） |
| `src/components/useWorkspacePanelSlices.ts` | 渲染穩定化層 | `src/App.tsx` | **受 ADR-64 保護，不可刪除**（以 `useMemo` 維持各面板 `React.memo` 參照穩定性） |
| `src/platform/webPlatform.ts:66` (`setTimeout(..., 1000)` 延遲釋放 Blob URL) | 瀏覽器相容保護 | `downloadBlobFile` | **受 ADR-63 / Safari 下載行為保護，不可刪除** |

---

## 3. 潛在 Bug 與生命週期體檢（6 大類）

> 檢核摘要：共發現 **13** 項確認問題（**High: 1**、**Med: 10**、**Low: 2**）；其中第 1 類與第 2 類經全量掃描與核心元件逐檔驗證後確認無實質資源洩漏。

| 嚴重度 | 類別 | `file:line` | 具體問題與觸發條件 |
|---|---|---|---|
| 無異常 | 1. 監聽器 / 計時器 / Observer / RAF | 全站檢核（`src/components/`、`src/hooks/`、`src/motion/`、`src/renderer/`） | **已檢核無異常**。所有 `addEventListener`、`ResizeObserver`、`requestAnimationFrame` 與元件 `copyTimerRef`、`useSwipeDismissDrawer`、`useModalMotion` 之 `setTimeout` 均於 `useEffect` cleanup 或 `dispose()` 正確成對清理（`src/platform/webPlatform.ts:66` 之單次 1000ms `URL.revokeObjectURL` 屬刻意設計之瀏覽器下載保護，非洩漏） |
| 無異常 | 2. ObjectURL / Three.js / 離屏 Canvas | 全站檢核（`src/renderer/`、`SnapshotModal.tsx`、`ElectronicExportModal.tsx`） | **已檢核無異常**。`CrystalViewport`、各 `*Layer.ts`、`ViewportMaterials` 皆完整實作幾何/材質/紋理 `.dispose()`；`ViewportSnapshotExporter.ts:411-414` 與兩處匯出預覽對話框皆於 `finally` / cleanup 執行 `canvas.width = 0; canvas.height = 0` 與 `URL.revokeObjectURL` |
| **High** | 6. 狀態不同步 / StrictMode 雙重副作用 | `src/components/ViewportCanvas.tsx:162-219` | **React 19 StrictMode 相機狀態靜默遺失**：首次掛載時 Effect 2（`L208`）消費一次性 `consumePendingCameraStateRef.current?.()`；接著 StrictMode 執行 Effect 1 cleanup（`L195`）將 `lastCameraResetTokenRef.current` 重置為 `''`；二次掛載重跑 Effect 2 時 `consumePendingCameraStateRef` 已回傳 `null`，導致還原之相機視角被重設為預設視角 |
| **Med** | 3. 非同步競態 / 缺 unmount guard | `src/hooks/useEditorSession.ts:825-846` | 全域視窗 `drop` 事件處理函式啟動 `void (async () => { ... await isZipSignature(file); ... await file.text(); })()`，**完全缺少 `try/catch`**（拖入資料夾或不可讀檔案將產生未捕捉 Promise rejection），且**無世代號（seq）守衛**，快速連續拖放或切分頁時舊檔案讀取完成會覆寫新結構 |
| **Med** | 3. 非同步競態 / 狀態卡死 | `src/hooks/useSymmetryState.ts:183-207` | `runSymmetryAnalysis` 的 `finally` 區塊僅於 `editorRef.current.current === reqStructure && symprecRef.current === reqSymprec` 時才執行 `setIsSymmetryAnalyzing(false)`；若 WASM 計算期間結構被編輯為超過 500 原子或使用者切離對稱頁籤導致未觸發新一輪分析，`isSymmetryAnalyzing` 將永久卡在 `true` |
| **Med** | 3. 非同步競態 / 跨分頁覆寫 | `src/hooks/useProjectElectronicBridge.ts:294-331` | `handleReloadStaleResource` 等待 `loadProjectNodeStructure` 期間無世代號守衛，亦未於 `await` 後驗證目標分頁仍為當前作用中分頁；重載中途切換分頁會將舊節點結構誤寫入新分頁 |
| **Med** | 3. 非同步競態 / 缺 unmount guard | `src/components/ImportModal.tsx:213-308, 348-394` | `readFileAndLoad`（且 `L292` 之 `await isZipSignature(file)` 位於 `try/catch` 之外）、`triggerProject*` 與 `handleDrop` 非同步流程皆缺乏 `mountedRef` 與世代號守衛；對話框關閉後或雙重拖放完成時仍會呼叫過期 `onLoadText()` / `onClose()` / `setLocalErrorKey` |
| **Med** | 3. 非同步競態 / 跨分頁覆寫 | `src/components/VectorOverlaySection.tsx:180-222` | `handleDiffFileSelected` 非同步 `await file.text()` 期間閉包捕獲舊 `structure`，無世代號與 unmount guard；檔案讀取期間切換分頁或修改結構會把舊結構的位移差向量誤套用至錯誤分頁 |
| **Med** | 3. 非同步競態 / 缺 cleanup 失效 | `src/hooks/useStructureAnalysis.ts:750-808` | 外部參照結構載入 `useEffect` 雖遞增 `loadSeqRef`，但**未回傳 cleanup 函式遞增 `loadSeqRef`**，且早退分支未使前序請求失效；切換離開分析面板或卸載元件後，執行中請求完成仍會寫入過期 `setCachedExternalRef` / `setReferenceLoadError` |
| **Med** | 4. IndexedDB 連線生命週期異常 | `src/project/projectStorage.ts:602-613` | `createIndexedDbProjectStorage` 永久快取單例 `dbPromise`，未綁定 `db.onversionchange` 與 `db.onclose` 清除快取參照與 `cachedFileSizesByPath`；一旦閒置連線被瀏覽器回收或多分頁升級版本，後續所有 IDB 交易皆永久拋出 `InvalidStateError` |
| **Med** | 4. File System Access 權限誤判 | `src/project/handleStorage.ts:412-425` | `resolveFileHandleByRelativePath` 的 `catch` 區塊無差別將所有錯誤（含使用中途權限遭撤銷之 `NotAllowedError` / `SecurityError`）包裝為 `HandleStorageError('ENTRY_NOT_FOUND')`，未呼叫同檔 `L445` 既有的 `isLikelyPermissionError(err)` 改拋 `'PERMISSION_DENIED'`，導致呼叫端無法觸發重新授權流程 |
| **Med** | 5. 檔案解析 OOM / 未捕捉 RangeError | `src/analysis/electronic/eigenvalParser.ts:82-93`<br>`src/analysis/electronic/procarParser.ts:137-161` | 僅檢核標頭整數 `Number.isSafeInteger(n) && n > 0` 即直接配置 `new Float64Array(nKpoints * nBands)` / `new Float32Array(nSpecies * nOrbitals * nKpoints * nBands)`，未比對 `lines.length` 或設定上限；損毀或惡意超大標頭值將拋出 `RangeError: Invalid typed array length` 或造成瀏覽器 OOM，而非預期之 `ElectronicParseError` |
| **Med** | 6. StrictMode 雙重副作用寫入 | `src/hooks/useProjectWorkspace.ts:1100-1178` | `setGroupOverride`（`L1111`）、`resetGroupOverride`（`L1124`）、`toggleNodeExpanded`（`L1156`）與 `setNodeExpanded`（`L1173`）四處皆在 `setState(prev => ...)` 純更新函式內部直接呼叫非同步 IndexedDB 寫入 `persistUiPatch(...)`；在 React 19 `StrictMode` 雙重呼叫更新器下，每次點擊展開或切換設定皆觸發兩次並發 IDB 寫入交易 |
| **Low** | 3. 非同步競態 / 缺 unmount guard | `src/components/electronic/ElectronicExportModal.tsx:284-307` | `handleDownload` 等待高解析（最高 600 DPI）`rasterizeSvgToPngBlob` 完成時無卸載守衛；若使用者於轉檔期間關閉對話框，轉檔完成後仍會意外觸發下載或更新已卸載元件狀態 |
| **Low** | 3. 非同步並發重入 | `src/hooks/appVersionController.ts:320-390` | `checkForUpdates()` 缺乏執行中去重鎖（in-flight dedupe）與 `await reg.update()` / `waitForInstallingWorker` 後的 `disposed` 檢核，快速連點檢查更新可能產生重複狀態覆寫 |

> **第 5 類其餘邊界已驗證安全項目**：`src/viewer/bondDetection.ts`（`MAX_SHELL_HALF_WIDTH = 4` 與零原子/退化體積保護）、`src/project/zipReader.ts`（0-byte / `< 22` bytes EOCD 驗證）、`src/analysis/electronic/doscarParser.ts`（先檢查 `lines.length < 6 + nGrid` 後再配置緩衝）、`src/analysis/electronic/plotLayout.ts`（單 k 點 `kSpan` 下界 `1e-9` 防除零）、`src/editor/slabBuilder.ts` 與 `src/analysis/structure/latticeMetrics.ts` / `perovskiteTolerance.ts`（空原子陣列與退化晶胞守衛）均已有防禦性檢查。

---

## 4. 依賴耦合熱點與分層健檢

### 4.1 Fan-in（被匯入次數）Top 10

| 排名 | 檔案路徑（全 `src/` 含桶檔） | Fan-in | 排名（非桶檔） | 非桶檔實質核心路徑 | Fan-in |
|---:|---|---:|---:|---|---:|
| 1 | `src/core/index.ts` | 54 | 1 | `src/core/types.ts` | 14 |
| 2 | `src/i18n/index.ts` | 53 | 2 | `src/viewer/types.ts` | 10 |
| 3 | `src/components/ui/index.ts` | 40 | 3 | `src/motion/reducedMotion.ts` | 9 |
| 4 | `src/viewer/index.ts` | 37 | 4 | `src/analysis/electronic/types.ts` | 8 |
| 5 | `src/hooks/index.ts` | 21 | 5 | `src/analysis/structure/types.ts` | 8 |
| 6 | `src/motion/index.ts` | 18 | 6 | `src/core/math.ts` | 8 |
| 7 | `src/project/index.ts` | 18 | 7 | `src/io/types.ts` | 8 |
| 8 | `src/editor/index.ts` | 17 | 8 | `src/project/types.ts` | 8 |
| 9 | `src/core/types.ts` | 14 | 9 | `src/components/AppHeader.tsx` | 7 |
| 10 | `src/analysis/electronic/index.ts` | 13 | 10 | `src/project/handleStorage.ts` | 7 |

### 4.2 Fan-out（匯入內部 + 外部模組總數）Top 10

| 排名 | 檔案路徑 | 總 Fan-out | 內部模組 | 外部套件 | 耦合備註 |
|---:|---|---:|---:|---:|---|
| 1 | `src/components/index.ts` | 31 | 31 | 0 | **0 人引用之廢棄桶檔**，移除即可立即消除 |
| 2 | `src/App.tsx` | 27 | 26 | 1 | 頂層編排殼層，承載最多跨子系統依賴 |
| 3 | `src/components/WorkspaceModalsHost.tsx` | 22 | 20 | 2 | 集中掛載全部 10 個對話框，屬預期聚合點 |
| 4 | `src/components/InspectorPanel.tsx` | 18 | 16 | 2 | 3D 右側面板聚合點，含多個子區段與圖示 |
| 5 | `src/hooks/index.ts` | 14 | 14 | 0 | Hooks 桶檔 |
| 6 | `src/components/electronic/ElectronicPlotCanvas.tsx` | 13 | 11 | 2 | 電子結構主畫布，耦合繪圖引擎、動效與頂部列 |
| 7 | `src/renderer/CrystalViewport.ts` | 13 | 11 | 2 | 3D 渲染主控類別，匯入所有圖層、材質與數學模組 |
| 8 | `src/viewer/index.ts` | 12 | 12 | 0 | Viewer 桶檔 |
| 9 | `src/components/ControlPanel.tsx` | 11 | 10 | 1 | 3D 顯示控制區段（並列第 9：`ProjectTreeSidebar.tsx`、`ElectronicControlPanel.tsx`、`useWorkspaceTabs.ts` 皆為 11） |
| 10 | `src/components/ProjectTreeSidebar.tsx` | 11 | 10 | 1 | 左側專案樹容器（同分：`ElectronicControlPanel.tsx` 11、`useWorkspaceTabs.ts` 11） |

### 4.3 循環依賴（Circular Imports）檢測

- **執行期（Value-only）循環依賴**：**0 組**（全部靜態值匯入構成嚴格有向無環圖 DAG）。
- **含型別（Type-only / 混合）循環依賴**：**1 個強連通元件（SCC，涵蓋 4 個檔案）**：
  - `src/platform/webTypes.ts:10`（`import type`） -> `src/project/handleStorage.ts:11`（值匯入 `getDefaultPickerHost`） -> `src/platform/webTypes.ts`
  - `src/project/handleStorage.ts:15`（值匯入） -> `src/project/projectStorage.ts:21`（`import type`） -> `src/project/handleStorage.ts`
  - `src/project/projectStorage.ts:22`（值匯入） -> `src/project/projectScanner.ts:15`（`import type`） -> `src/project/handleStorage.ts`
  - **解耦建議**：將原生句柄型別（`FileSystem*HandleLike`、`FileSystemPickerHost`）與 `PersistedProjectHandleRecord` 抽離至純型別檔 `src/platform/handleTypes.ts`（零值匯入），即可一次打破整組 4 檔型別循環。

### 4.4 `docs/ARCHITECTURE.md` 分層隔離矩陣健檢

| 分層規則（依 `docs/ARCHITECTURE.md` §2） | 檢核結果 | 違規數 | 說明與待改善項目 |
|---|---|---:|---|
| 無頭層（`core` / `editor` / `io` / `viewer` / `analysis/*`）零 React / Three / DOM / Node / WASM | 通過 | 0 | `plotLayout.ts` 中 `'out-of-window'` 經確認為字串字面值，無 DOM `window` 依賴 |
| `src/hooks/` 零匯入 `src/components/`（ADR-63） | 通過 | 0 | `warningBannerLogic.ts` 已遷入 `src/hooks/`，完全零反向匯入 |
| `@spglib/moyo-wasm` 僅限 `src/symmetry/` 匯入 | 通過 | 0 | 僅 `src/symmetry/moyoAdapter.ts` 匯入 |
| Three.js 僅限 `src/renderer/` 匯入，且 `src/renderer/` 零 React 匯入 | 通過 | 0 | 渲染與 React 狀態嚴格隔離 |
| `src/project/` 僅允許 `projectStorage` / `handleStorage` / `liveFolderSync` 接觸 IDB / FS Access API | 通過 | 0 | 其餘掃描、配對、分組、ZIP、編解碼模組均維持純無頭實作 |
| `src/platform/` 宿主 API 單向邊界（ADR-63） | **待改善** | **2 類邊界耦合** | 1. 雙向依賴：`src/platform/types.ts:9`、`webTypes.ts:10`、`webPlatform.ts:9,15` 反向依賴 `src/project/`，而 `handleStorage.ts:11` 又依賴 `src/platform/webTypes.ts`。<br>2. 仍有 3 處直接讀取 `window.localStorage`（`useViewportSettings.ts:63`、`useElectronicWorkspace.ts:181`、`I18nContext.tsx:33,95`），尚未收斂經由 `src/platform/` |
