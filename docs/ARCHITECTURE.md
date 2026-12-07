# ARCHITECTURE.md — CellStudio 系統架構與技術契約

本文件定義 `cell-studio` 的分層依賴、單向資料流、數學慣例與 3D 渲染效能契約。

## 1. 單向資料流與架構總覽
```text
ProjectIndex / IndexedDB Cache (src/project) ──► useProjectWorkspace ──► useElectronicWorkspace
                                                        │                          │
EditorState (src/editor) ─▶ StructureState (src/core) ─▶ RenderSceneData (src/viewer) ─▶ CrystalViewport (src/renderer)
        ▲                              │                                                          │
        │                              ├─▶ StructureAnalysisReport (src/analysis/structure)       │
        │                              └─▶ Band / DOS / PlotLayout (src/analysis/electronic) ────▶ ElectronicPlotCanvas / SVG & PNG Export
        └──────── React Hooks (src/hooks: useProjectWorkspace / useElectronicWorkspace / useWorkspaceTabs / useEditorSession / useViewportSettings / useSymmetryState / useStructureAnalysis / useKeyboardShortcuts)
```
- `src/App.tsx` 為純組合殼層：掛載 `I18nProvider`（`src/main.tsx`）、八個自訂 Hooks、`AppHeader`（含主畫布 `3D / Band & DOS` 切換）、`WorkspaceTabBar`、`ProjectTreeSidebar`（桌面左側邊欄／行動端滑出抽屜）、`CameraControlBar`、`EditorToolbar`、`ViewportCanvas`（常駐單一 WebGL Context）、`ElectronicPlotCanvas`、`InspectorPanel` / `ElectronicControlPanel` 與 9 個對話框。
- 禁止以 Three.js Mesh 狀態取代底層 `StructureState`；所有結構編輯函式（`src/core/operations.ts`）、歷史狀態機（`src/editor/history.ts`）、定量結構分析函式（`src/analysis/structure/`）、電子結構解析與 SVG 版面幾何（`src/analysis/electronic/`）與專案目錄掃描／ZIP 讀取（`src/project/` 核心）皆為純函式或無頭模組，嚴禁就地突變（Mutate）參數。

## 2. 分層依賴隔離矩陣

| 目錄 | 職責定位 | React | Three.js | DOM / WebGL | `node:*` | WASM (`@spglib/moyo-wasm`) | 變更規則 |
|---|---|:---:|:---:|:---:|:---:|:---:|---|
| `src/core/` | M1 物理、數學、POSCAR I/O 與基本編輯 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | **唯讀穩定**（禁止改公開簽章與物理演算） |
| `src/editor/` | Undo/Redo、`cleanState`、批次選取、Slab 建模 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 僅純 TS 不可變邏輯 |
| `src/io/` | 格式自動偵測、CIF/XYZ 讀寫、`.cellstudio.json` | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 純 TS 無頭序列化／解析 |
| `src/viewer/` | M9.9 三層混合化學鍵引擎、Boundary Mode 2 邊界補齊、三套色盤與三層配色、多面體優先篩選、凸包、多面體、`(hkl)`、向量場 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 純 TS 視覺投影資料建構 |
| `src/analysis/structure/` | M9 定量結構分析（Periodic Image Shell Search、$t/\mu$、鍵長、$D/\sigma^2/\phi$、MD/CSV） | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 純 TS 無頭分析，僅唯讀引用 `src/core/{types,math,elements}`，嚴禁引用 `i18n` |
| `src/analysis/electronic/` | M10 VASP 電子結構解析（`EIGENVAL`/`PROCAR` 串流/`DOSCAR`/`KPOINTS`/`OUTCAR` 尾端 $E_F$）、帶隙計算與無頭 SVG 版面幾何（`plotLayout.ts`） | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | 純 TS 無頭引擎，零外部繪圖套件；`PROCAR` 投影權重壓縮為扁平 `Float32Array` |
| `src/project/` | M9.7/M10/M10.5 無頭專案掃描、階段語意電子群組化（`electronicGrouping.ts`）、跨目錄電子檔配對（`electronicPairing.ts`）、惰性串流 ZIP（`zipReader.ts`）、原生檔案系統句柄（`handleStorage.ts`）、雙引擎動態資料夾同步（`liveFolderSync.ts`）與 IndexedDB v2 快取／二進位編解碼（`projectStorage.ts`、`electronicCacheCodec.ts`） | 嚴禁 | 嚴禁 | 僅 `projectStorage.ts`／`handleStorage.ts` 允許 `indexedDB`／File System Access API | 嚴禁 | 嚴禁 | 嚴禁將原始 `PROCAR`/`OUTCAR` 寫入 IndexedDB；`handle-light` 模式僅存 `meta` 與必要結構；非 Handle 模式之 `electronic_cache` 嚴守 30/80 MB＋25% 剩餘空間 LRU 配額 |
| `src/symmetry/` | `@spglib/moyo-wasm` v0.22.3 適配與標準化晶胞 | 嚴禁 | 嚴禁 | 嚴禁 | 嚴禁 | **唯一允許** | 嚴禁在其他層直接匯入 `moyo-wasm` |
| `src/renderer/` | `CrystalViewport`、`AxisGizmo`、實線／分段虛線單批次化學鍵、四種統一著色與方案 A 純輪廓圖層協調 | 嚴禁 | 允許 | 允許 | 嚴禁 | 嚴禁 | 僅負責 WebGL 渲染、拾取與截圖合成 |
| `src/hooks/` | 狀態機、專案樹／動態同步與快取、電子結構雙軌工作區（`useElectronicWorkspace`）、多晶體與預覽分頁、鍵結規則自動協調、三層元素色、三層 `useMemo`、結構分析、對稱快取、快捷鍵 | 允許 | 嚴禁 | `window`/theme | 嚴禁 | 嚴禁 | 不含 JSX |
| `src/motion/` | 二階阻尼彈簧、觸控滑出、液態切換、主題擴散、IME／磁吸抽屜 | 允許 | 嚴禁 | `RAF`/View Transitions | 嚴禁 | 嚴禁 | 純 DOM `ref` 直寫，動畫期零 `setState` |
| `src/components/` | UI 原語（`ui/`）、工作區面板、電子結構互動圖表／控制面板／出版匯出（`electronic/`）、化學鍵規則表、專案檔案樹側欄／抽屜與 Modals | 允許 | 嚴禁 | 允許 | 嚴禁 | 嚴禁 | 視覺投影外殼，遵循 `DESIGN_SYSTEM.md` |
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
   - 連續物理動畫（`useTactilePress`、`useLiquidIndicator`、`useExpandingTabs`、`useMagneticSheet`）一律於 `requestAnimationFrame` 內透過 `ref` 直接寫入 GPU 合成屬性（`transform`、`opacity`、`clip-path`、`--tactile-dim-alpha`），動畫進行中嚴禁呼叫 `setState`。
   - 行動端三段抽屜拖曳期間僅以 `fixed` GPU `translate3d` 跟手磁吸，保持流內佔位高度不變，待定錨歸位後才一次性提交 `sheetSnap`，確保 3D 視口 `ResizeObserver` 僅於最終定錨時重框一次。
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
7. **M10.5 階段語意電子群組、原生句柄零複製串流、IndexedDB v2 二進位快取與雙引擎動態同步契約（`src/project/`、`src/hooks/useProjectWorkspace.ts`、`src/hooks/useElectronicWorkspace.ts`）**：
   - `electronicGrouping.ts` 將 VASP 專案目錄依語意階段（`band`、`dos`、`scf`、`relax`、`conv`、`generic`）收斂為零截斷 `ElectronicGroup[]`（Primary 與 Auxiliary 雙層級、嚴格排除 `conv`/`test`、多變體共享 `scf`/`relax` 回退、無碰撞 `displayName` 與手動覆寫 `groupOverrides` 持久化至專案 `meta`）。
   - `projectStorage.ts`（IndexedDB `cellstudio-project-cache` v2）新增 `handles`（持久化本機目錄與 `.zip` 句柄）與 `electronic_cache`（透過 `electronicCacheCodec.ts` 以結構化複製直接保存 `Float64Array`/`Float32Array` 解析結果，嚴守單筆 `<= 30 MB`、總量 `<= 80 MB` 且不超過剩餘配額 `25%` 之 LRU 淘汰）。原生句柄掛載時採 `cacheMode: 'handle-light'`（僅存 `meta` 與必要結構）並以 `scanDirectoryHandle` 黑名單短路（不呼叫 `getFile()`）與零複製磁碟串流直接讀取大型檔案。
   - `liveFolderSync.ts`（`ProjectFolderWatcher`）以雙引擎同步本機目錄：引擎 A（`FileSystemObserver`）於路徑黑名單過濾後採 `400ms` 防抖，遇 `errored`/`unknown` 自動重掃並降級；引擎 B 監聽前景 `focus`/`visibilitychange` 採 `3000ms` 節流；搭配全平台手動 `syncNow()`（含 `.zip` 指紋檢查）與權限失效靜默降回 `'prompt'` 保留既有檔案樹。磁碟異動不中斷當前工作視角，僅以脫離文檔流之頂部浮動橫幅提示（`isRemoved` 僅提供忽略鈕）。

