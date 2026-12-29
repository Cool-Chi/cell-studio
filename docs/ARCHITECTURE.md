<!-- tpl: ARCHITECTURE v1.0 | snapshot: tpl-2026.12.5 -->
# CellStudio 架構契約 (`ARCHITECTURE.md`)

> 寫入者: AI Studio 於收尾 Phase 寫入 (AGENTS §5.3), 本機審. 規則皆附 ADR 或 Guard 指標; 常數只留實碼指標 (`路徑#符號`), 數值以程式碼為準; 沿革見 git 與 `CHANGELOG.md`; 現行版號與統計見 `PROJECT_STATE.md`. 鐵律總綱見 AGENTS §3.

## 1. 總覽與資料流

CellStudio 為純前端 VASP 晶體結構編輯與電子結構分析 PWA. `src/App.tsx` 為薄組合殼層, 掛載 `I18nProvider`, 核心與輔助工作區 Hooks (含四大零 React 控制器子目錄), 雙視圖共用 `WorkspaceTabBar`, 採 `React.memo` 切片隔離之左右側欄, 延遲載入之常駐單一 WebGL `ViewportCanvas` 與電子結構畫布/控制面板, 四分區獨立 `ErrorBoundary` 及延遲對話框宿主 `WorkspaceModalsHost`.

1. 檔案與專案輸入: 經 `src/platform/` 選取器, 惰性 `zipReader` 或原生句柄匯入結構與 VASP 專案 (`src/project/`).
2. 索引與動態同步: 無頭掃描與群組化建置 `ProjectIndex` 與雙軌側欄, 雙引擎監看器同步磁碟異動 (`src/project/`).
3. 編輯與會話狀態: `useEditorSession` 以不可變 `EditorState` 與 `StructureState` 管理編輯, 撤銷與跨專案分頁會話 (`src/core/`, `src/editor/`).
4. 視覺投影與結構分析: 無頭建置 `RenderSceneData` (`src/viewer/`), 並分流至定量結構分析與批次基準表 (`src/analysis/structure/`).
5. 電子結構與反折疊: 無頭解析 VASP 電子檔與 SVG 版面 (`src/analysis/electronic/`), 大型 `WAVECAR` 交由 ES Worker 展開 (`src/workers/`).
6. 渲染與同源輸出: `CrystalViewport` 渲染 3D 場景與高解析截圖 (`src/renderer/`); 互動圖表與匯出共用同源無頭 SVG (`src/components/electronic/`).
7. 裝置與物理動效: 雙軸 `deviceProfile` 決策跨裝置版面 (`src/hooks/deviceProfile.ts`), 手勢與彈簧動效由 `src/motion/` 經 DOM `ref` 直寫.

為何如此: 禁止以 Three.js Mesh 狀態取代底層 `StructureState`; 核心編輯, 歷史狀態機, 定量分析, 電子解析, 反折疊, SVG 版面幾何, 專案無頭引擎與平台純契約皆為無頭純函式, 嚴禁就地突變參數. 如此確保全數物理與解析演算法可脫離瀏覽器獨立單測, 並維持單向資料流與零循環依賴.

為何如此: 雙視圖共用單一常駐 WebGL Context 與統一分頁列, 對話框, 電子畫布與 `@spglib/moyo-wasm` 全採延遲按需載入, 避免行動端 GPU OOM 與首屏解析延遲; 各核心與輔助 Hook 以 `useMemo` 搭配 Props Slices 阻斷無關重繪.

## 2. 分層隔離

### 2.1 依賴方向與契約常數表

- 全專案嚴禁執行期與型別循環依賴 (Guard cycle/runtime, Guard cycle/type-or-value)
- 無頭層嚴禁匯入 UI/Hooks/Renderer/Motion/node:* (Guard arch/headless-isolation)
- 僅 `src/renderer/` 允許匯入 `three` (Guard arch/three-boundary)
- `src/renderer/` 嚴禁匯入 React (Guard arch/renderer-zero-react)
- `src/hooks/` 嚴禁匯入 `src/components/` (Guard arch/hooks-no-components)
- `src/analysis/` 嚴禁建立 `new Worker` (Guard arch/headless-no-worker)
- 禁止繞過 `src/platform/` 直接存取宿主 I/O (Guard arch/platform-bypass)
- 僅 `src/symmetry/` 允許匯入 `@spglib/moyo-wasm` 且維持動態按需載入 (ADR-064, Guard arch/moyo-wasm-boundary)
- `src/hooks/` 零 JSX, 四大控制器子目錄維持嚴格零 React (ADR-067, Guard arch/hooks-submodules-zero-react)
- `src/platform/` 僅 `webPlatform.ts` 接觸瀏覽器 API, 零 project/hooks/components 依賴 (ADR-063, ADR-067, Guard arch/platform-isolation)
- `src/workers/` 僅匯入 `core/types` 與 `unfolding/*`, 禁改 `tsconfig.json` `lib` (ADR-076, Guard arch/workers-isolation)
- `src/project/` 僅指定宿主檔接觸 IDB/FS API, 嚴禁寫入原始 PROCAR/OUTCAR/WAVECAR (ADR-029, ADR-038, ADR-075, ADR-077)
- UI 遵 `docs/DESIGN_SYSTEM.md`; UI/動效/i18n 零外部套件, 7 領域字典鍵值與 `{param}` 須 100% 同步 (ADR-010, ADR-067)
- 選檔框與挑選器禁設 `accept` 或 `types` 過濾 (ADR-002, ADR-043, Guard design/no-file-accept, Guard design/no-picker-extension-filter)

| 常數 (路徑#符號) | 影響面 |
| :--- | :--- |
| `src/hooks/workspaceTabs.ts#MAX_WORKSPACE_TABS` | 3D 工作區分頁上限與單 WebGL 保護 |
| `src/hooks/electronic/electronicWorkspaceTypes.ts#MAX_ELECTRONIC_TABS` | 能帶與 DOS 分頁上限 |
| `src/hooks/electronic/electronicWorkspaceTypes.ts#MAX_ELECTRONIC_HOT_CACHE` | 電子 RAM LRU 熱池槽數 |
| `src/hooks/useEditorSession.ts#LARGE_STRUCTURE_ATOM_THRESHOLD` | 大結構自動停用鍵結與多面體門檻 |
| `src/symmetry/types.ts#SYMMETRY_AUTO_ATOM_LIMIT` | 對稱自動防抖分析原子數上限 |
| `src/analysis/structure/neighborSearch.ts#MAX_ANALYSIS_SHELL_HALF_WIDTH` | 病態扁平胞週期殼層搜尋上限 |
| `src/project/storage/storageTypes.ts#PROJECT_CACHE_DB_VERSION` | 多專案 IDB 結構版本與無損遷移 |
| `src/project/storage/storageTypes.ts#MAX_GLOBAL_PROJECT_CACHE_BYTES` | 跨專案結構與輕量檔 IDB 總配額 |
| `src/project/storage/storageTypes.ts#MAX_GLOBAL_ELECTRONIC_CACHE_BYTES` | 跨專案電子二進位快取總配額 |
| `src/project/storage/storageTypes.ts#MAX_ELECTRONIC_CACHE_ENTRY_BYTES` | 單筆電子二進位快取上限 |
| `src/project/zipReader.ts#MAX_ZIP_INFLATE_BYTES` | ZIP 單檔串流解壓防炸彈上限 |
| `src/hooks/project/projectFileReader.ts#FILE_VIEWER_FULL_LIMIT_BYTES` | 唯讀檢視器全文與區間切片門檻 |
| `src/analysis/electronic/procarParser.ts#MAX_PROCAR_WEIGHT_ELEMENTS` | PROCAR 投影權重防 OOM 上限 |
| `src/analysis/electronic/plot/unfoldGeometry.ts#MAX_UNFOLD_PATH_BUCKETS` | 反折疊複合向量路徑分桶上限 |
| `src/hooks/electronic/electronicWorkspaceTypes.ts#MAX_ELECTRONIC_GAP_PAIR_MEMORY_ENTRIES` | 每張電子圖簡併能隙配對 64 筆 LRU 記憶上限 |
| `src/io/imageExportPresets.ts#IMAGE_EXPORT_RESOLUTION_MATRIX` | 3D 與電子出圖共用之比例與解析度解耦預設矩陣 |
| `src/hooks/deviceProfile.ts#HeaderTier` | 頂部列外顯層級枚舉與跨裝置自適應 |
| `src/hooks/appVersionController.ts#AppUpdateStatus` | PWA 更新狀態枚舉與手動檢測回饋 |
| `src/components/WorkspaceModalsHost.tsx#WorkspaceModalsHost` | 延遲對話框集中掛載與錯誤隔離宿主 |

## 3. 核心領域

- `src/core/` 維持唯讀穩定, 禁止改公開簽章, 物理演算或寫入化學常數; POSCAR 匯出強制 LF 無 BOM 與 POTCAR 警示 (ADR-005, ADR-032)
- PBC 最短距離禁止僅用 `df - Math.round(df)`, 必須採 `src/core/math.ts` 非正交 MIC (>= 27 影像) 與多層週期殼層搜尋 (ADR-019, ADR-032)
- 化學鍵採三層混合偵測與中點上限夾限並留 `bondTolerance` 回退; Boundary Mode 2 僅單向補配體且分子 BFS 限純非金屬 (ADR-003, ADR-032, ADR-033)
- 定量結構分析獨立於渲染層且嚴禁引用 `i18n`, ABX3 取 `Z=N_B`, 鍵長與陽離子間距分列, `t`/`mu` 採內建 Shannon 離子半徑 (ADR-019, ADR-020, ADR-021, ADR-022)
- 表面切層以 SO(3) 對齊法向至 `+z` 並保留擴胞與 Selective dynamics 串接 (ADR-006)
- 反折疊無頭核心採 VASP `constant.inc` 與反轉投影迴圈, 能隙與游標吸附依光譜權重濾幽靈態並查表 PROCAR (ADR-076, ADR-077)

為何如此: 晶格矩陣採 VASP 列向量慣例 (`src/core/math.ts`: `r = f * A`, `f = r * A^-1`); 送入 `@spglib/moyo-wasm` 前須以 `wrapFrac` 歸一座標至 `[0, 1)` 並串接三列基底 (`src/symmetry/moyoAdapter.ts`), 避免越界漂移誤判對稱性.

為何如此: `AtomSite.id` 與 `instanceKey` 採雙語意分離 (`src/core/types.ts`, `src/viewer/types.ts`): `AtomSite.id` 為胞內實體原子穩定鍵, 供編輯, `selectedAtomIds` 與向量修剪; `instanceKey` 唯一標識含邊界影像之視覺實例, 供 3D 拾取消歧, 跨邊界多面體與量測點使用.

## 4. 宿主與效能

- 視口分三層 `useMemo` 隔離幾何/晶面/向量投影, 嚴禁改著色, 描邊, 霧效或透明度重跑 `buildRenderScene` 或重切晶面 (ADR-078)
- `useEditorSession` 採 `editorRef` 防連續編輯閉包過期, 並以 `pendingCameraStateRef` 防 `resetView` 覆寫載入視角 (ADR-079)
- `useSymmetryState` 維雙鍵快取, 僅原子數低於上限 (見 ARCH §2) 時防抖自動分析並比對狀態丟棄過期結果 (ADR-080)
- 多晶體與電子分頁共用單一常駐 WebGL Context 與分頁列 (見 ARCH §2), 切視圖採 CSS 隱藏嚴禁卸載重建 (ADR-012, ADR-030, ADR-038, ADR-073)
- 對話框, 電子區與 `moyo-wasm` 維持延遲載入; 核心與輔助 Hook 維持 `useMemo` 並以 Props Slices 搭配 `React.memo` 隔離重繪 (ADR-064)
- 大結構自動降載 (見 ARCH §2); 物理動效僅操作 DOM `ref` 合成屬性, 動畫期嚴禁 `setState` 並支援 reduced-motion (ADR-008, ADR-013, ADR-015, ADR-048)
- 惰性解壓 ZIP 單檔, PROCAR 串流讓步壓 `Float32Array`, OUTCAR 僅讀檔尾, 維防 OOM 上限與 DOS 截斷保留 (ADR-028, ADR-036, ADR-037, ADR-055, ADR-068)
- IDB 多專案採命名空間鍵與動態配額三階段 LRU (見 ARCH §2), 禁寫原始 PROCAR/OUTCAR/WAVECAR, 滿額降級記憶體 (ADR-029, ADR-038, ADR-041, ADR-070, ADR-075)
- 原生句柄採 `handle-lazy` 限流與雙引擎同步, 權限失效保留樹; WAVECAR 掃描零 `getFile()`, 僅 O(1) 切片與 diff 失效 (ADR-027, ADR-042, ADR-044, ADR-075)
- 全模式共用 Cache-First 電子快取與 RAM 熱池 (見 ARCH §2), 切專案須停監看逐熱池; 檢視器大檔切片零 IDB 寫入 (ADR-056, ADR-070, ADR-072, ADR-073)
- 嚴禁 `setState` updater 含 I/O 或通知副作用; 保留世代/Abort 回滾, 寫穿守衛, IDB 自癒與 `openNodeSeqRef` 防護 (ADR-065, ADR-068)
- 反折疊採 ES Worker 零複製回傳與降級執行; 繪圖與出版匯出採單源無頭 SVG (動態邊距, `E_VBM` 零點/下標與圖例相對座標 `(rx, ry)` 零重渲染拖曳) 與共用出圖比例/解析度解耦矩陣 (ADR-035, ADR-039, ADR-076, ADR-077, ADR-081, ADR-082, Guard design/svg-min-font-size-13)
- 雙軸 `deviceProfile` 代固定斷點, 桌機窄窗與平板不入 bottom-sheet, 覆蓋抽屜互斥並區分 mouse/pen/touch 互動 (ADR-049, ADR-050, ADR-051, ADR-052, ADR-053)
- PWA 採 prompt 更新並攔截全域未存檔頁, 保留單次 unload 放行; 快捷鍵分視圖隔離 (3D 專屬 `Shift+S` 截圖), 錯誤常駐, 資訊提示首載淡出 (ADR-045, ADR-046, ADR-060, ADR-062, ADR-066, ADR-081)
- 四區獨立 `ErrorBoundary` 隔離容錯; 電子群組分主輔留 `groupOverrides`, 色盤, 繪圖偏好與每圖 64 筆能隙配對記憶經 `src/platform/` 持久化 (ADR-023, ADR-040, ADR-047, ADR-048, ADR-061, ADR-082)
- 側欄分 Overview/Files 留批次分析, 單擊開固定頁且頂部列右側 0px 位移 (3D 截圖收斂至下載下拉選單); 進度原地換並留 DOS 軸與多面體意圖 (ADR-030, ADR-031, ADR-054, ADR-057, ADR-058, ADR-059, ADR-071, ADR-074, ADR-081)

為何如此: 大檔串流與句柄懶載防行動端 OOM, 寫穿與世代守衛阻慢速非同步污染切換後工作區; 單視口與四區容錯確保異常不波及未存檔編輯.

## 5. 渲染契約

| 層 (由底至頂) | 位置 (路徑#符號) |
| :--- | :--- |
| 多面體 | `src/renderer/PolyhedraLayer.ts#backMesh` |
| 軸/SD | `src/renderer/ViewportSceneVisuals.ts#axisLines` |
| 高光 | `src/renderer/ViewportSceneMeshes.ts#renderOrder` |
| 晶面 | `src/renderer/LatticePlaneLayer.ts#faceMesh` |
| 虛線 | `src/renderer/ViewportMeasurementOverlay.ts#measurementLine` |

- `renderOrder` 守主體<多面體/軸/SD<選取/晶面<量測/框<虛線, 值以實碼為準 (ADR-001, ADR-025, ADR-034)
- `polyhedraLayer` 先於 `ViewportRenderLoop`, 零 GC 且清 `fenceSync` (ADR-069)
- WebGL `alpha: true` 禁常駐 `preserveDrawingBuffer`, 截圖去霧留 PMREM (ADR-004, ADR-016, ADR-024)
