# ARCHITECTURE.md: CellStudio 系統架構與技術契約（v1.0.0）

本文件定義 `cell-studio` 的分層依賴、單向資料流、數學慣例與 3D 渲染效能契約。

## 1. 單向資料流與架構總覽
```text
ProjectIndex / IndexedDB Cache (src/project) ──► useProjectWorkspace ──► useElectronicWorkspace
                                                        │                          │
EditorState (src/editor) ─▶ StructureState (src/core) ─▶ RenderSceneData (src/viewer) ─▶ CrystalViewport (src/renderer)
        ▲                              │                                                          │
        │                              ├─▶ StructureAnalysisReport (src/analysis/structure)       │
        │                              └─▶ Band / DOS / PlotLayout (src/analysis/electronic) ────▶ ElectronicPlotCanvas / SVG & PNG Export
        └──────── React Hooks (src/hooks: useDeviceProfile / useAppVersionCheck / useProjectWorkspace / useElectronicWorkspace / useWorkspaceTabs / useEditorSession / useViewportSettings / useSymmetryState / useStructureAnalysis / useKeyboardShortcuts)
```
- `src/App.tsx` 為輕量組合殼層：掛載 `I18nProvider`（`src/main.tsx` 同步初始化 Prompt 模式 PWA 更新偵測 `initPwaVersionUpdates`）、`src/hooks/` 自訂工作區 Hooks（含 7 大經 `useMemo` 參照穩定化之核心狀態 Hooks、`useDeviceProfile`、`useAppVersionCheck`、`useKeyboardShortcuts`，以及抽離自殼層之 `useWorkspaceChromeLayout`、`useWorkspaceModalControls`、`useProjectElectronicBridge`）、`AppHeader`、`WorkspaceBannerStack`（PWA 新版更新提示條＋磁碟異動提示條＋跨視圖 `WarningBanner`＋全畫布拖放 `WindowDragOverlay`）、`WorkspaceTabBar`、`ProjectTreeSidebar`（4 組 Props Slices＋`React.memo`）、`CameraControlBar`、`EditorToolbar`、`React.lazy` 延遲載入之 `ViewportCanvas`（常駐單一 WebGL Context）與 `ElectronicPlotCanvas`／`ElectronicControlPanel`、`RightPanelShell`＋`InspectorPanel`（5 組 Props Slices＋`React.memo`）、`useWorkspacePanelSlices`、四分區獨立 `ErrorBoundary` 與 `WorkspaceModalsHost`（統一掛載 10 個 `React.lazy` 對話框與內聯未存檔／髒分頁更新確認對話框）。
- 禁止以 Three.js Mesh 狀態取代底層 `StructureState`；所有結構編輯函式（`src/core/operations.ts`）、歷史狀態機（`src/editor/history.ts`）、定量結構分析函式（`src/analysis/structure/`）、電子結構解析與 SVG 版面幾何（`src/analysis/electronic/`）、專案目錄掃描／ZIP 讀取（`src/project/` 核心）、多裝置佈局決策引擎（`src/hooks/deviceProfile.ts`）與平台無頭抽象契約（`src/platform/types.ts`）皆為純函式或無頭模組，嚴禁就地突變（Mutate）參數。

## 2. 分層依賴隔離矩陣

| 目錄 | 職責定位 | React | Three.js | DOM / WebGL | `node:*` | WASM (`@spglib/moyo-wasm`) | 變更規則 |
|---|---|:---:|:---:|:---:|:---:|:---:|---|
| `src/core/` | M1 物理、數學、POSCAR I/O 與基本編輯 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | **唯讀穩定**（禁止改公開簽章與物理演算） |
| `src/editor/` | Undo/Redo、`cleanState`、批次選取、Slab 建模 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 僅純 TS 不可變邏輯 |
| `src/io/` | 格式自動偵測、CIF/XYZ 讀寫、`.cellstudio.json` | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 純 TS 無頭序列化／解析 |
| `src/viewer/` | M9.9 三層混合化學鍵引擎、Boundary Mode 2 邊界補齊、三套色盤與三層配色、多面體優先篩選、凸包、多面體、`(hkl)`、向量場 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 純 TS 視覺投影資料建構 |
| `src/analysis/structure/` | M9 定量結構分析（Periodic Image Shell Search 含 `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 防呆、$t/\mu$、鍵長、$D/\sigma^2/\phi$、MD/CSV） | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 純 TS 無頭分析，僅唯讀引用 `src/core/{types,math,elements}`，嚴禁引用 `i18n` |
| `src/analysis/electronic/` | M10/M10.8.1 VASP 電子結構解析（`EIGENVAL`/`PROCAR` 串流與 55ms 節流讓步/`DOSCAR`/`KPOINTS`/`OUTCAR` 尾端 $E_F$）、帶隙計算與無頭 SVG 版面幾何（`plotLayout.ts`，含直立 `48px` HUD 淨空與 `±8 eV` 精細能量軌道計算） | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 純 TS 無頭引擎，零外部繪圖套件；`PROCAR` 投影權重壓縮為扁平 `Float32Array` 並於無頭事件迴圈安全讓步繪製幀 |
| `src/platform/` | v1.0.0 跨平台 I/O 抽象層（`types.ts`、`webTypes.ts`、`webPlatform.ts`：剪貼簿、Blob 下載、檔案與目錄句柄挑選器、`localStorage`、Service Worker 註冊橋接） | 嚴禁 | 嚴禁 | 僅 `webPlatform.ts` 封裝瀏覽器宿主 API | 嚴禁 | 嚴禁 | 零 React/Three/WASM/hooks/components 依賴；所有 Web 宿主 I/O 統一收斂至此以便未來桌面封裝替換 |
| `src/project/` | M9.7–v1.0.0 無頭專案掃描（`DIR_WALK_CONCURRENCY = 6`，含即時掃描／探測進度回報）、階段語意電子群組化與同材料雙向配對（`electronicGrouping.ts`）、跨目錄電子檔配對（`electronicPairing.ts`）、惰性串流 ZIP（`zipReader.ts`）、原生檔案系統句柄與並發限流（`handleStorage.ts`，`DEFAULT_HANDLE_READ_CONCURRENCY = 4`、單次解析 `openHandleFileStreamWithMeta()` 回傳真實 `totalBytes`）、雙引擎動態資料夾同步（`liveFolderSync.ts`，含 `active-only` 前景輕量探測、`stop()` 嚴格中止不回寫與同步進度轉發）與 IndexedDB v2 快取／二進位編解碼（`projectStorage.ts`、`electronicCacheCodec.ts`，支援 `structureFormula` 與 `sourcePaths` Diff 精準失效） | 嚴禁 | 嚴禁 | 僅 `projectStorage.ts`／`handleStorage.ts`／`liveFolderSync.ts` 允許 `indexedDB`／File System Access API | 嚴禁 | 嚴禁 | 嚴禁將原始 `PROCAR`/`OUTCAR` 寫入 IndexedDB；原生句柄掛載採 `handle-lazy` 零預提取與 read-through 單檔快取；全模式（含原生句柄）共用 Write-Through＋Cache-First `electronic_cache`，嚴守 30/80 MB＋25% 剩餘空間 LRU 配額 |
| `src/symmetry/` | `@spglib/moyo-wasm` v0.22.3 動態按需載入適配與標準化晶胞 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | **唯一允許** | 嚴禁在其他層直接匯入 `moyo-wasm`；維持動態 `import()` 按需初始化避免首屏載入 WASM |
| `src/renderer/` | `CrystalViewport`（拆解 `ViewportMaterials.ts`、`ViewportSnapshotExporter.ts`、`ViewportPicking.ts`）、`AxisGizmo`、實線／分段虛線單批次化學鍵、四種統一著色、方案 A 純輪廓圖層協調、過期多指自癒與動態 DPR 同步 | 嚴禁 | 允許 | 允許 | 嚴禁 | 嚴禁 | 僅負責 WebGL 渲染、拾取與截圖合成 |
| `src/hooks/` | 雙軸多裝置與輸入能力引擎（`deviceProfile.ts` / `useDeviceProfile.ts`）、PWA 版本與更新控制器（`appVersionController.ts` / `useAppVersionCheck.ts`，含 `'error'`/`'offline'`、`SKIP_WAITING`/`controllerchange` 與 5000ms 重設）、純邏輯 `warningBannerLogic.ts`、工作區殼層組合 Hooks（`useWorkspaceChromeLayout`、`useWorkspaceModalControls`、`useProjectElectronicBridge`）、專案樹／動態同步與快取、電子結構雙軌工作區與繪圖偏好持久化、12 分頁固定開啟與選擇性全域基礎色盤同步狀態機、三層 `useMemo`、結構分析、對稱快取、雙視圖隔離快捷鍵（7 大核心 Hooks 皆以 `useMemo` 穩定回傳參照） | 允許 | 嚴禁 | `window`/theme/`localStorage` | 嚴禁 | 嚴禁 | 不含 JSX；**嚴禁匯入 `src/components/`**（`A1-01`）；純工具函式維持零 React 依賴以供單元測試直測 |
| `src/motion/` | 二階阻尼彈簧、雙軸捲動讓步觸控微沉（`useTactilePress`）、液態切換、主題擴散、IME／磁吸抽屜與左右雙向覆蓋抽屜滑動關閉（`useSwipeDismissDrawer`） | 允許 | 嚴禁 | `RAF`/View Transitions | 嚴禁 | 嚴禁 | 純 DOM `ref` 直寫，動畫期零 `setState` |
| `src/components/` | UI 原語（`ui/`）、分層容錯邊界（`ErrorBoundary`）、共用面板骨架（`RightPanelShell`）、橫幅堆疊（`WorkspaceBannerStack`）、延遲對話框宿主（`WorkspaceModalsHost`）、切片組裝（`useWorkspacePanelSlices`）、專案樹子模組（`project/*`）、電子結構互動圖表／控制面板子區段與交互 Hooks（`electronic/*`、`electronic/sections/*`）、快捷鍵速查與 Modals | 允許 | 嚴禁 | 允許 | 嚴禁 | 嚴禁 | 視覺投影外殼，遵循 `DESIGN_SYSTEM.md`；大型面板以 `React.memo` 搭配 Props Slices 阻斷無關重繪 |
| `src/i18n/` | 零依賴強型別雙語系統（`en` / `zh-TW`） | `Context` | 嚴禁 | `localStorage`/`html` | 嚴禁 | 嚴禁 | 鍵值與 `{param}` 佔位符須 100% 對齊 |

## 3. 核心數學與雙重選取語意
1. **列向量慣例（Row-Vector）**：晶格矩陣 $\mathbf{A}$ 三列依序為 $\mathbf{a}_1, \mathbf{a}_2, \mathbf{a}_3$（Å）。分數座標 $\mathbf{f}$ 與笛卡兒座標 $\mathbf{r}$ 換算固定為 $\mathbf{r} = \mathbf{f}\mathbf{A}$、$\mathbf{f} = \mathbf{r}\mathbf{A}^{-1}$。
2. **非正交最小影像慣例（MIC）**：計算 PBC 最短距離禁止僅用 `df - Math.round(df)`；必須呼叫 `src/core/math.ts` 自適應非正交 MIC（至少遍歷 27 個鄰近週期影像 $n_1, n_2, n_3 \in \{-1, 0, 1\}$）。
3. **`@spglib/moyo-wasm` 座標與基底契約**（`src/symmetry/moyoAdapter.ts`）：
   - `MoyoCell.lattice.basis` 為三條基底列向量串接 `[...lattice[0], ...lattice[1], ...lattice[2]]`。
   - 送入 `moyo-wasm` 前須將原子座標以 `wrapFrac` 歸一至 `[0, 1)`，避免越界座標或數值漂移誤判對稱性。
4. **`AtomSite.id` vs `instanceKey` 雙語意分離**：
   - **`AtomSite.id`**：晶胞內實體原子的穩定識別碼，用於結構編輯、批次選取集合（`selectedAtomIds`）與 3D 向量場生命週期修剪。
   - **`instanceKey`**：週期性擴展後（含邊界影像原子）每顆視覺實例的唯一鍵，專供 3D 射線拾取消歧（`HitDisambiguationMenu`）、跨邊界配位多面體與量測點（`measurementKeys`）使用。

## 4. Three.js 渲染圖層與 `renderOrder` 契約
`CrystalViewport.ts` 負責相機、光源、四種材質著色（`standard` / `glossy` / `matte` / `toon`，含程式動態 4 階 `DataTexture`）、單一批次實線＋偶數分段 3D 虛線化學鍵（`InstancedMesh`）、`BackSide` 輪廓描邊（含虛線分段防縫隙貼合補償）、`depthCueing` 動態線性霧效、方案 A 螢幕空間等像素選取／量測純輪廓、拾取與截圖協調，並組合三個獨立圖層：
- `PolyhedraLayer.ts`：Two-Pass Convex Transparency（`BackSide` + `FrontSide`）與稜線，並同步套用與原子／化學鍵一致之四種著色風格。
- `LatticePlaneLayer.ts`：`(hkl)` 凸多邊形面（`polygonOffset`）與閉合 `LineLoop` 邊框，支援 `setStyle` 零重建更新。
- `VectorFieldLayer.ts`：雙 `InstancedMesh`（箭桿＋箭頭）渲染原子向量場，含極短向量防倒插。
- **WebGL 上下文與出圖**：`new THREE.WebGLRenderer({ alpha: true })`，平時**不**開啟 `preserveDrawingBuffer`；`captureSnapshot` 於離屏目標合成 3D 場景與透明 `AxisGizmo`，同步輸出實線／分段虛線鍵與邊界補齊原子，並依輸出解析度按比例重算方案 A 輪廓厚度、於透明背景強制隔離霧效、於純白背景自動切換白底霧色與深墨輪廓。

| `renderOrder` | 渲染物件 | 備註 |
|---|---|---|
| `0`（預設） | 原子球體（含邊界補齊原子）、化學鍵（實線與分段虛線共用單一 `InstancedMesh`）、`BackSide` 輪廓描邊、向量場箭頭（`VectorFieldLayer`） | 實心不透明主體與全域細輪廓 |
| `1` | `PolyhedraLayer` 背面（`backMesh`） | 雙通道半透明第一通道 |
| `2` | `PolyhedraLayer` 正面（`frontMesh`）、晶胞座標軸線（`axisLines`） | 雙通道半透明第二通道 |
| `3` | `PolyhedraLayer` 多面體稜線（`edgeLines`）、`Selective dynamics` 標記線 | 結構輔助線條 |
| `4` | 選取純輪廓（`selectedHighlightMesh`）、`LatticePlaneLayer` 晶面（`faceMesh`） | 方案 A `BackSide` 螢幕空間補償外殼；晶面啟用 `polygonOffset` 避免 Z-fighting |
| `5` | 量測純輪廓（`measurementHighlightMesh`）、`LatticePlaneLayer` 晶面邊框（`borderLine`） | 量測態覆蓋選取態優先顯示，不遮蔽原始球面色 |
| `10` | 量測虛線（`measurementLine`） | `depthTest: false`，確保穿透晶體可見 |

## 5. 效能隔離與競態防護契約
1. **三層 `useMemo` 隔離（`src/hooks/useViewportSettings.ts`）**：
   - **Tier 1（`sceneSettings` → `sceneData`）**：刻意剔除純樣式與純渲染器欄位（`polyhedronOpacity`、`showPolyhedronEdges`、`showSelectiveDynamics`、`showUnitCell`、`theme`、`projection`、`shadingStyle`、`silhouetteOutline`、`depthCueing`、`latticePlanes`、`vectorOverlay`），切換著色風格、描邊、景深霧效或透明度**絕不重跑** `buildRenderScene`（不重算成鍵與 3D 凸包）；僅 `colorPalette`、`globalElementColors` 與 `elementColorOverrides` 異動時投影新元素色。
   - **Tier 2（`latticePlaneGeoKey` → `latticePlanesData`）**：僅鍵合 `id:h,k,l:offset:enabled` 與 `structure.lattice`；調整晶面顏色或透明度不重切 12 稜多邊形。
   - **Tier 3（`vectorFieldRenderData`）**：獨立執行 `buildVectorField(sceneData.atoms, vectorField, vectorOverlaySettings)`；`structure` 異動時依 `AtomSite.id` 自動修剪過期向量。
2. **非同步與視角防護**：
   - `useEditorSession` 透過 `editorRef` 避免快速連續編輯閉包過期；`pendingCameraStateRef` 確保載入 `.cellstudio.json` 後視角還原不被 `resetView()` 覆蓋。
   - `useSymmetryState` 維護 `(StructureState, symprec)` 雙鍵快取，僅在原子數 `<= 500`（`SYMMETRY_AUTO_ATOM_LIMIT`）時 300ms 防抖自動分析，非同步回傳前比對 `editorRef.current.current` 與 `symprecRef.current` 丟棄過期結果。
3. **物理動效零 Re-render 契約（`src/motion/`）**：
   - 連續物理動畫（`useTactilePress`、`useLiquidIndicator`、`useExpandingTabs`、`useMagneticSheet`、`useSwipeDismissDrawer`）一律於 `requestAnimationFrame` 或原生指標監聽內透過 `ref` 直接寫入 GPU 合成屬性（`transform`、`opacity`、`clip-path`、`--tactile-dim-alpha`），動畫進行中嚴禁呼叫 `setState`。
   - 行動端底部三段抽屜拖曳期間僅以 `fixed` GPU `translate3d` 跟手磁吸，保持流內佔位高度不變，待定錨歸位後才一次性提交 `sheetSnap`，確保 3D 視口 `ResizeObserver` 僅於最終定錨時重框一次；左側專案檔案樹抽屜由 `useSwipeDismissDrawer` 驅動 `8px` 軸向意圖鎖定（`|dy| > |dx| * 1.15` 放行垂直捲動）、左滑 `1:1` 跟手與遮罩同步淡出、右拉 `<= 12px` 橡皮筋阻尼、邊緣系統返回防誤觸與 `30%` 距離或 `-0.45 px/ms` 速度關閉結算。
4. **M9.7 專案掃描、惰性 ZIP 與 IndexedDB 輕量快取契約（`src/project/`）**：
   - `zipReader.ts` 僅透過 `Blob.slice()` 讀取檔尾 EOCD 與 Central Directory 索引，單檔按需提取採原生 `DecompressionStream('deflate-raw')`，絕不整包解壓巨型 `WAVECAR`/`CHGCAR`。
   - `projectStorage.ts` 透過 `cellstudio-project-cache`（v1：`meta` 與 `files` 雙 store）僅快取 `role === 'structure'` 且 `0 < size <= 2 MB` 的結構檔文字（單專案總上限 `50 MB`，優先快取各目錄代表結構）；若 IndexedDB 禁用或配額滿則無縫降級至記憶體會話快取。
   - `useStructureAnalysis` 與 `BatchAnalysisModal` 支援按需解析快取中的專案基準與同資料夾 `POSCAR`，並以每批 8 檔讓出事件迴圈方式批次分析超過 12 分頁上限之已勾選專案節點。
5. **M9.9 化學鍵規則與 Boundary Mode 2 同步契約（`src/viewer/bondChemistry.ts`、`src/viewer/bondDetection.ts`、`src/viewer/sceneBuilder.ts`、`src/viewer/polyhedra.ts`）**：
   - 依晶面間距 $h_i = V / \|\mathbf{a}_j \times \mathbf{a}_k\|$ 動態計算週期掃描格層，透過三層混合演算法（化學極性與多元骨架過濾 → 物理半徑護欄＋Hoppe ECoN 首殼層識別 → 次殼層中點上限夾限）產生方向性 `BondSpec[]`。
   - `sceneBuilder.ts` 於 `completeBoundaryLigands: true` 時以 VESTA Boundary Mode 2 僅自 `primaryAtoms` 中心原子單向補齊外部配體與純非金屬有機分子（上限 64 顆，排除類金屬與金屬鍵），補齊原子標記 `isBoundaryCompleted: true` 且仍保有真實 `atomId` 與 `imageShift` 供拾取／量測／選取高光使用。
   - `polyhedra.ts` 同步讀取 `bondSpecs` 截斷上限與 `completeBoundaryLigands` 邊界補齊模式，跳過 `isBoundaryCompleted` 作為多面體中心，並於 `PolyhedraSection` 提供一鍵同步鍵結上限操作。
6. **M10 電子結構串流解析、雙視圖共用單一 WebGL Context 與同源 SVG 出圖契約（`src/analysis/electronic/`、`src/hooks/useElectronicWorkspace.ts`、`src/components/electronic/`）**：
   - 切換主畫布 `3D` 與 `Band & DOS` 時，`ViewportCanvas` 以 CSS 隱藏常駐 DOM 掛載（保留單一 `WebGLRenderer` 與相機狀態，絕不卸載重建），右側控制欄無縫切換為 `ElectronicControlPanel`。
   - 大型 `PROCAR` 透過 `extractZipEntryStream` / `File.stream()` 逐塊串流解析並壓縮為扁平 `Float32Array`（支援 `AbortSignal` 取消與分批進度回報）；`OUTCAR` 僅透過 `extractZipEntryTailText` 或 `File.slice` 讀取最後 `256 KB` 提取最後一筆 `E-fermi`；IndexedDB 嚴格禁止寫入 `PROCAR`/`OUTCAR`，僅於 `50 MB` 預算內快取單檔 `<= 4 MB` 之 `KPOINTS`/`EIGENVAL`/`DOSCAR`。
   - `plotLayout.ts` 以純無頭 TS 同時驅動 `ElectronicPlotCanvas` 即時互動渲染與 `ElectronicExportModal` 離線 SVG / 300–600 DPI PNG 匯出（含能量視窗自動剔除、`ISPIN=2` 鏡像 DOS、M9.5 三層元素色盤即時連動與 Publication Light 強制純白出版模式）。
7. **M10.5 / M10.5.1 / M10.5.2 階段語意電子群組、句柄懶載入、二進位快取與動態資料夾同步契約（`src/project/`、`src/hooks/useProjectWorkspace.ts`、`src/hooks/useElectronicWorkspace.ts`）**：
   - `electronicGrouping.ts` 將 VASP 專案目錄依語意階段（`band`、`dos`、`scf`、`relax`、`conv`、`generic`）收斂為零截斷 `ElectronicGroup[]`（Primary 與 Auxiliary 雙層級、嚴格排除 `conv`/`test`、多變體共享 `scf`/`relax` 回退、無碰撞 `displayName` 與手動覆寫 `groupOverrides` 持久化至專案 `meta`），並提供 `findElectronicGroupForStructureNode` 與 `findPrimaryStructureNodeForElectronicGroup` 支援 3D 結構節點與電子群組之同材料雙向一鍵互跳。
   - `projectStorage.ts`（IndexedDB `cellstudio-project-cache` v2）維護 `handles` 與 `electronic_cache`（透過 `electronicCacheCodec.ts` 以結構化複製保存 `Float64Array`/`Float32Array`，嚴守單筆 `<= 30 MB`、總量 `<= 80 MB` 且不超過剩餘配額 `25%` 之 LRU 淘汰）。原生句柄掛載採 `cacheMode: 'handle-lazy'`（跳過首次匯入全量預提取，改由按需讀取與 read-through 單檔快取寫入），搭配 `scanDirectoryHandle` 黑名單短路（`DIR_WALK_CONCURRENCY = 6`）、句柄讀取並發上限（`DEFAULT_HANDLE_READ_CONCURRENCY = 4`）與延遲 0-byte `CONTCAR` 讀取時自動回退同目錄 `POSCAR`，消除行動端瀏覽器句柄耗盡與首次載入卡頓。
   - `liveFolderSync.ts`（`ProjectFolderWatcher`）以雙引擎同步本機目錄：引擎 A（`FileSystemObserver`）於路徑黑名單過濾後採 `400ms` 防抖，遇 `errored`/`unknown` 自動重掃並降級；引擎 B 監聽前景 `focus`/`visibilitychange` 採 `3000ms` 節流，對原生目錄句柄改採 `scope: 'active-only'`（`ACTIVE_PROBE_CONCURRENCY = 4`，僅輕量探測 0–6 個使用中檔案，不觸發全樹遍歷，且進行全量同步時自動讓路）；搭配全平台手動 `syncNow()`（含 `.zip` 指紋檢查）與權限失效靜默降回 `'prompt'` 保留既有檔案樹。磁碟異動僅以脫離文檔流之頂部浮動橫幅（接入 `useExitPresence` `180ms/140ms` 非對稱進退場）提示。
8. **M10.7 雙視圖統一工作流、繪圖偏好持久化與分層容錯隔離契約（`src/App.tsx`、`src/hooks/useElectronicWorkspace.ts`、`src/hooks/useKeyboardShortcuts.ts`、`src/components/ErrorBoundary.tsx`）**：
   - `AppHeader` 隨 `activeCanvasView` 動態切換上下文標題與單一主 `Export` CTA 路由（`3D -> ExportModal`、`Band & DOS -> ElectronicExportModal`），支援保留頂部列之 Zen Mode（進出時還原左右側欄展開狀態）；`useKeyboardShortcuts` 依主視圖嚴格隔離 3D 編輯快捷鍵（`Ctrl/Cmd+Z`、`Delete` 等在能帶視圖完全靜音），全域保留 `F`、`?`、`Esc`。
   - `WarningBanner` 掛載於雙視圖共用外層，於 `Band & DOS` 視圖自動隱藏 3D 專屬解析警示；透過純無頭計時器與首次載入閘門 `warningBannerLogic.ts` 將 `infoNotice` 與 `CONTCAR` 速度截斷／`XYZ` 包圍盒等純資訊解析提示分離，皆採 `3500ms` 穩定自動消失（僅 `pointerType === 'mouse'` 懸停、鍵盤聚焦或展開明細時暫停，並僅於實際載入／重載時觸發一次）＋`useExitPresence` `150ms` 平滑淡出；結構警告與錯誤維持常駐直到手動關閉。
   - `useElectronicWorkspace.ts` 將跨群組繪圖偏好（`layout`、`projectionMode`、`dosSmearingSigma`、`lineWidth`、`fillOpacity`、`aspectPreset`、`fontScale`、`lockEnergyWindow` 與鎖定時之 `[energyMin, energyMax]`）以嚴格執行期驗證持久化至 `localStorage`（鍵值 `cellstudio-electronic-plot-prefs-v1`）；勾選 `lockEnergyWindow` 立即捕獲當下視窗並於切換群組時覆寫，重設預設時同步清除持久化偏好。
   - `src/App.tsx` 以四個獨立 `ErrorBoundary` 分別隔離左側專案檔案樹、3D `ViewportCanvas`、`ElectronicPlotCanvas` 與右側檢視／電子控制面板（搭配 `resetKey` 隨分頁或群組切換自動恢復），並於切換 `3D ⇄ Band & DOS` 時僅套用 `150ms` 純 `opacity` 淡入（零 WebGL 重建，嚴守 ADR-38）。
9. **M10.8 跨裝置雙軸能力決策引擎、四態佈局與輸入物理精修契約（`src/hooks/deviceProfile.ts`、`src/hooks/useDeviceProfile.ts`、`src/motion/`、`src/renderer/CrystalViewport.ts`）**：
   - `resolveDeviceProfile(signals)` 以純無頭 TS 解耦兩條獨立軸線：`inputProfile`（`'fine' | 'touch' | 'hybrid'`）與 `deviceClass`（`'phone' | 'tablet' | 'desktop'`），單一輸出 `projectTreeMode`（`docked` / `overlay-drawer`）、`inspectorMode`（`docked` / `overlay-drawer` / `compact-landscape` / `bottom-sheet`）、`electronicPlotPipeline`（`desktop-resize` / `mobile-sheet-flip`）、`headerTier`（`compact` / `medium` / `full`）及能力旗標（`isCompactAxisBar`、`supportsHoverReveal`、`hasAnyFinePointer`、`useTouchTargetSizing`）；`useDeviceProfile()` 同步將 `data-device-class`、`data-input-profile`、`data-touch-targets` 寫入 `<html>` 驅動全域觸控熱區 CSS。
   - **平板與桌面直立窄視窗保護**：`deviceClass === 'desktop'`（即便為 `720×1280` 窄直立視窗）與 `tablet` 皆恆走 `electronicPlotPipeline: 'desktop-resize'`（純即時 `ResizeObserver` Pipeline A），絕不落入 `bottom-sheet` 或 `mobile-sheet-flip`；`width < 1180px` 時左側欄自動退為 `overlay-drawer`，`width < 900px` 時右側面板退為可右滑關閉之 `overlay-drawer`（寬度統一 `344px`，左右覆蓋抽屜互斥開啟並與 `docked` 開合記憶分離）。
   - **手勢與指標防呆**：`useSwipeDismissDrawer` 支援 `side: 'left' | 'right'` 與左右 `20px` 邊緣手勢保護；`useTactilePress` 採 `Math.hypot(dx, dy) > touchSlop` 雙軸捲動讓步；`ElectronicPlotCanvas` 區分 `mouse`（`0px` 偏移 Shift 放大鏡）、`pen`（即時懸停十字準星＋長按 `-36px` 微距放大鏡）與 `touch`（`-104px` 防手指遮擋放大鏡＋輕點繪圖框外 `< 8px` 清除準星）；`CrystalViewport` 於 `handlePointerDown` 自癒過期多指 ID、`visibilitychange` 隱藏清空指標狀態，並於 `handleResize` 動態同步 `setPixelRatio`（上限 `2`、軟體 WebGL 鎖 `1`）。
10. **M10.8.1 電子圖表精修、固定側欄動效、真實串流進度與原生句柄秒開電子快取契約（`src/analysis/electronic/`、`src/project/`、`src/hooks/`、`src/components/`）**：
   - **直立 HUD 防遮擋與能量視窗精細軌道**：`plotLayout.ts` 於 `plotPipeline === 'mobile-sheet-flip'` 且抽屜收合態保留 `48px` 底部淨空避免 `PlotCrosshairHud` 遮擋橫軸高對稱點與 DOS 刻度，同時維持無跳動單調回收與 WAAPI FLIP；能量視窗滑桿預設提供對稱 `[-8, +8]` eV 精細軌道（以實際資料範圍鉗制），於標題列 `Auto` 鈕旁提供 `±8 eV` / `完整範圍` 切換（超界視窗自動展開完整範圍，超界時切回 `±8 eV` 自動重設回預設 Auto `-4 ~ +4 eV`）。
   - **固定側欄平滑滑動動效**：僅套用於 `docked` 狀態之左側 `ProjectTreeSidebar`（`268px`）與右側 `InspectorPanel` / `ElectronicControlPanel`（`344px`），採外層 `width` 過渡搭配內層固定寬度 GPU `translate3d` 滑動與 `opacity` 淡入淡出（手機 `compact-landscape` 與 `bottom-sheet` 維持原狀，`prefers-reduced-motion: reduce` 立即切換），並於橫屏寬容度下保持流暢無文字擠壓。
   - **真實流式載入與掃描進度系統**：`openHandleFileStreamWithMeta()` 單次解析句柄並回傳真實 `totalBytes`（目錄 `file.size` 或 ZIP Central Directory `uncompressedSize`）；`parseProcarStream` 採 `55ms` 節流進度回報與無頭 `setTimeout(0)` 繪製幀讓步（零物理數值變動、零 DOM/React 依賴）；`scanDirectoryHandle` 與 `ProjectFolderWatcher` 回傳真實目錄／檔案掃描與探測計數；`ElectronicPlotCanvas`、`ProjectTreeSidebar` 與 `BatchAnalysisModal` 全面移除寫死 `25%` 假進度，明確呈現檔名／階段／真實百分比，總數未知時採純 GPU `transform` 之 `.progress-indeterminate-bar` 平滑動畫（含 `prefers-reduced-motion` 靜態降級）。
   - **全模式電子快取秒開與免全量重掃恢復連線**：`useElectronicWorkspace` 在所有模式（含原生目錄與 `.zip` 句柄）皆啟用 Write-Through＋Cache-First `electronic_cache`（同時保存 `structureFormula` 與 `sourcePaths`）；原生句柄模式採用穩定群組路徑快取鍵（`projectId + groupId + sorted relativePaths`，不受 `handle-lazy` 延遲 `size: 0` 影響），重開 App 即便 `handlePermission === 'prompt'` 仍可 0 磁碟讀取秒開先前瀏覽過之電子圖表與化學式，未命中快取時於畫布顯示非中斷提示條附內聯「恢復連線」按鈕；當 `liveFolderSync` 偵測到 `modifiedPaths` / `removedPaths` 時自動呼叫 `invalidateElectronicCacheByPaths` 精準失效受影響群組；`hydrate()`（已授權）與 `reconnectHandle()` 若已有有效快取 `ProjectIndex` 皆跳過阻塞式全量目錄重掃，直接綁定句柄並啟動監看器由事件或手動 `Sync` 驅動更新。
11. **M10.8.2 雙向智慧視圖切換、固定頂部列定位、原地進度替換、DOS 軸預設與單擊開新分頁契約（`src/App.tsx`、`src/components/AppHeader.tsx`、`src/hooks/workspaceTabs.ts`、`src/components/electronic/`）**：
   - **單一雙向智慧 `[3D | Band & DOS]` 切換與 0px 位移頂部列**：移除 `AppHeader` 獨立跨視圖跳轉按鈕（含行動 `More` 選單對應項）；寬屏下將僅 3D 顯示之 `Snapshot` 移至中央 `Inspect / Measure` 旁，並將 `[3D | Band & DOS]` 分段切換鈕固定置於右側 `Import` 緊鄰左側，使雙視圖切換時右側操作群組保持 0px 水平位移；`App.tsx` 以 `handleChangeMainView` 統一雙向智慧連動（`3D -> Band & DOS` 自動以快取優先載入對應材料電子群組，`Band & DOS -> 3D` 自動聚焦已開分頁或開啟固定新分頁）；頂部列與畫布頂列透過 `formatLeafGroupName` / `formatLeafStructureFolder` 僅顯示末層名稱（完整路徑保留於 `title`）。
   - **單擊專案節點一律開啟固定新分頁**：移除斜體預覽分頁、`Pin` 鈕與重複 `+` 開啟鈕；僅開啟未改動之啟動預設 `CsPbBr3` 範例分頁時，首次單擊就地替換該預設分頁為正式固定分頁；後續單擊（與同目錄檔位切換）一律開啟正式固定分頁（已開啟同 `(projectNodeId, projectFilePath)` 則直接聚焦，達 12 分頁上限則提示不覆寫）。
   - **電子圖表進度條原地替換（0px 垂直跳動）**：移除獨立載入進度條區塊，將 `ElectronicPlotCanvas` 頂列鎖定固定高度（寬屏 `h-11`、中窄屏 `h-10`），載入中原地替換頂列內容為階段／檔名／真實百分比（或 GPU 不定動畫）與取消鈕（涵蓋初始空態與 Zen Mode 載入）。
   - **DOS 軸預設與能量視窗單鈕狀態切換**：`DEFAULT_ELECTRONIC_PLOT_SETTINGS.dosMax` 設為 `120`，滑桿固定為 `10..200` 整數刻度（`step=1`）並保留 `Auto` 自動適配資料峰值（`dosMax: null`），跨群組切換時於 `resolvePlotSettingsForGroupSwitch` 保留使用者目前 `dosMax` 或 `Auto` 設定；能量視窗標題列以單一狀態切換鈕 `resolveEnergyWindowActionMode` 取代雙鈕（預設 Auto 精細軌道下顯示「完整範圍」，展開或手動微調後顯示「自動」一鍵復歸）。
12. **M10.8.3 多面體樣式聯動、PWA 版本更新檢測、全域配色同步與提示自動淡出契約（`v0.13.2`）**：
   - **多面體顯示樣式自動啟用與條件式收回**：`useViewportSettings.ts` 以純狀態機 `applyDisplayStyleTransition` 與每分頁暫態旗標 `polyhedraAutoEnabled` 管理樣式切換：切入 `'polyhedral'` 時自動設 `showPolyhedra: true` 並於無啟用規則時自動偵測（或重新啟用既有停用規則）；若原先為隱藏且後續未手動干預多面體開關或規則，切回其他樣式時自動隱藏回 `false`；任何手動多面體操作（開關、Auto-Detect、增刪改規則）立即清除暫態旗標，保留使用者意圖。
   - **PWA Prompt 模式版本更新檢測**：`vite.config.ts` 僅注入編譯期常數 `__APP_VERSION__ = '0.13.2'` 與 `registerType: 'prompt'`（不更動 `VITE_BASE_PATH`、`manifest` 與 `.wasm` 預快取）；`src/main.tsx` 啟動 `initPwaVersionUpdates(registerSW)`，`appVersionController.ts` / `useAppVersionCheck.ts` 提供頂部非中斷更新橫幅（與磁碟異動橫幅垂直堆疊不重疊）以及 `ShortcutsModal` 版本號展示（`v0.13.2`）與手動「檢查更新」五態雙語回饋（`checking` / `up-to-date` / `update-available` / `offline` / `unsupported`）。
   - **全域基礎色盤與元素色跨分頁同步**：`useViewportSettings.ts` 持久化 `globalColorPalette`（`localStorage` 鍵 `cellstudio.globalColorPalette.v1`）並記錄分頁 `hasCustomColorPalette`；開啟「全域預設」切換基礎色盤（`CPK / VESTA / Muted`）時透過 `syncWorkspaceColorPalette` 同步所有未手動單獨覆寫過色盤之已開啟分頁與後續新分頁，單獨覆寫過色盤或個別元素色之分頁維持獨立設定（嚴守 ADR-23 `Palette < Global < Per-Tab`）；全域元素色突變於 `setSettings` 外同步計算，消除 React 19 StrictMode 競態。
   - **系統提示與 `CONTCAR` 載入提示穩定自動淡出**：`warningBannerLogic.ts` 與 `WarningBanner.tsx` 移除會隨父元件重渲染變動之回呼依賴、將 `warnings` 拆分為自動淡出之 `infoOnlyWarnings`（`VELOCITY_BLOCK_STRIPPED` / `XYZ_GENERATED_BBOX`）與常駐之 `persistentWarnings`，並以 `pointerType === 'mouse'` 保護指標懸停暫停，根治行動端觸控與連續載入計時器失效問題。
13. **M10.8.4 載入提示首次觸發閘門、電子控制面板群組切換精簡與版本回退對齊契約（`v0.13.3`）**：
   - **分離結構切換鍵與首次載入提示閘門**：`src/hooks/warningBannerLogic.ts` 提供純狀態機 `reduceInfoWarningsGate` 與 `shouldTriggerInfoWarningsBanner`；`useEditorSession.ts` 維護獨立之 `loadNoticeKey` 與 `infoWarningsEligible`，僅在實際寫入新結構／專案檔、顯式磁碟重載或 `useWorkspaceTabs.ts` 以 `isFreshLoad: true` 開啟新分頁／專案首開時遞增授權；切換既有 3D 分頁、複製分頁、關閉分頁回落及離開 3D 切換至「能帶與 DOS」皆清除授權（切回 3D 不重彈），而 Channel 3 持久性警告仍由 `structureKey` 獨立驅動。
   - **精簡電子控制面板頂部與版本常數對齊**：`ElectronicControlPanel.tsx` 移除與左側專案樹重疊之頂部 `electronic-group-switcher` 下拉選單與冗餘 `onSelectElectronicGroup` 屬性，保留「資料來源」區段內目前群組名稱與手動配對覆寫。
14. **v1.0.0 系統強化：跨平台抽象、動態分包、模組拆解、參照穩定性與非同步一致性契約（`v1.0.0`）**：
   - **平台層收斂與單向依賴零逆流（`A1-01`）**：建立 `src/platform/`（`types.ts`、`webTypes.ts`、`webPlatform.ts`）統一收斂剪貼簿、Blob 下載、原生檔案／目錄句柄挑選器、`localStorage` 與 Service Worker 註冊橋接；將 `warningBannerLogic.ts` 移入 `src/hooks/`（`src/components/warningBannerLogic.ts` 僅作相容轉匯出），確保 `src/hooks/` 零匯入 `src/components/`。
   - **動態分包與按需載入**：`src/App.tsx` 以 `React.lazy` 延遲載入 `ViewportCanvas`、`ElectronicPlotCanvas` 與 `ElectronicControlPanel`，`WorkspaceModalsHost.tsx` 以 `React.lazy` 延遲載入全部 10 個對話框；`src/symmetry/moyoAdapter.ts` 改採動態 `import('@spglib/moyo-wasm')` 按需載入 WASM；`vite.config.ts` 以 `manualChunks` 切分 `react-vendor`、`three-vendor`、`three-addons`、`lucide-vendor`、`i18n`、`motion`、`project-engine`、`crystal-core` 與 `structure-analysis` 獨立 chunk。
   - **T1 巨型檔案拆解與 7 大 Hook 參照穩定性（`A3-03`）**：拆解 `App.tsx`（抽離 `useWorkspaceChromeLayout`、`useWorkspaceModalControls`、`useProjectElectronicBridge`、`WorkspaceBannerStack`、`WorkspaceModalsHost`、`useWorkspacePanelSlices`）、共用右側骨架 `RightPanelShell.tsx`、`ProjectTreeSidebar` 子模組（`project/{ProjectConnectionBar,ProjectElectronicGroupList,ProjectTreeFileView}`）、`ElectronicControlPanel` 四子區段（`electronic/sections/*`）、`ElectronicPlotCanvas` 子模組與交互 Hooks（`ElectronicCanvasTopBar`、`ElectronicEmptyState`、`usePlotMobileFlip`、`usePlotPointerLoupe`）與 `CrystalViewport` 子模組（`ViewportMaterials.ts`、`ViewportSnapshotExporter.ts`、`ViewportPicking.ts`），並清除無用骨架檔。7 大核心 Hooks（`useEditorSession`、`useViewportSettings`、`useSymmetryState`、`useStructureAnalysis`、`useWorkspaceTabs`、`useProjectWorkspace`、`useElectronicWorkspace`）均以 `useMemo` 穩定回傳參照，搭配 `InspectorPanel`（5 組 Props Slices＋`React.memo`）與 `ProjectTreeSidebar`（4 組 Props Slices＋`React.memo`），使無關 UI 狀態更新時子面板零多餘重繪。
   - **非同步世代、快取一致性、WebGL 生命週期、PWA 更新與病態晶胞防護（`DW-01`–`DW-08` / `A4-04`）**：
     - `DW-01`：`BatchAnalysisModal` 統一以 `onOpenProjectNode` 呼叫節點開啟，搭配 `openNodeSeqRef` 防止快速連點搶焦點。
     - `DW-02`：`useElectronicWorkspace` 透過世代號與 `AbortSignal` 嚴格中止過期載入，中途呼叫 `cancelElectronicLoad()` 完整還原前次已提交群組之標題／`activeGroup`／`activeSourcePaths`；切至失敗群組時清除殘留舊曲線。
     - `DW-03`：`useElectronicWorkspace` 整合 `electronicCacheGuard` 寫穿世代守衛，若來源檔案於串流期間發生磁碟異動，阻擋過期 Write-Through 覆寫 `electronic_cache`。
     - `DW-04`：`useProjectWorkspace` 以 `importSeqRef` 保護冷啟動 `hydrate()` 與 `reconnectHandle()`，若使用者在途匯入新專案則丟棄過期快取還原。
     - `DW-05`：`ProjectFolderWatcher.stop()` 嚴格中止在途與排隊中之 `manual` 同步（`while` 佇列消費），禁止回呼或寫回快取。
     - `DW-06`：`handleSetGroupOverride` 重載時合併既有配對覆寫，且 `useEditorSession.handleExportSuccess` 於 React 提交前同步更新 `editorRef.current = next`，消除緊接載入或更新判斷之髒狀態漂移。
     - `DW-07`：`CrystalViewport` 與出圖管線完善 `webglcontextlost` 渲染鎖定恢復、4K/600DPI 離屏畫布緩衝區即時歸零、`SnapshotModal` 卸載遲到 `ObjectURL` 防洩漏與跨投影分頁重設時序。
     - `DW-08`：`neighborSearch.ts` 導入 `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 上限鉗制，防止極度扁平病態晶胞（$h_i \approx 10^{-3}\,\text{Å}$）引發週期格層指數級主執行緒凍結。
     - `A4-02` / `A4-04`：`appVersionController.ts` 與 `useWorkspaceModalControls.ts` 區分更新檢測 `'error'`／`'offline'` 狀態、以 `SKIP_WAITING` 搭配 `controllerchange` 交接並設 `5000ms` `isApplyingUpdate` 自動重設，且於任一分頁未存檔（`anyTabDirty`）時攔截更新並彈出應用內確認框，確認後透過單次 `allowNextUnloadOnce()` 放行重整。


