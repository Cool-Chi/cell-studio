<!-- tpl: DECISIONS v1.1 | snapshot: software-dev-aistudio/v1.6.0 -->
# CellStudio 決策索引 (`DECISIONS.md`)

> 冷啟動只讀本檔. 任務觸及某 ADR 所涵蓋之區域時, 才讀 `docs/decisions/ADR-NNN.md` 全文 (檔名見索引「全文位置」). 新增 ADR 須同次提交寫入索引列與葉節點; 葉節點含檔頭表 (ID, 標題, 狀態, 日期, 取代關係) 與四節 (決策內容, 為何如此設計 (Why), 嚴禁改回事項, 對應程式碼位置). 索引結論為摘要, 與全文衝突時以全文為準.

## 1. 核心約束

- `setState` updater 嚴禁 I/O 副作用; 保留相機重播, IDB 自癒, 權限歸類, 解析上限與 `openNodeSeqRef` 防護 (ADR-068)
- 保留世代檢查, `AbortSignal` 回滾, `electronicCacheGuard`, `stop()` 中止, 離屏畫布歸零與格層上限 24 (ADR-065)
- PWA 更新禁移全域 `anyTabDirty` (含背景會話) 攔截, `allowNextUnloadOnce()` 單次性與 5000ms 重設保護 (ADR-066)
- 雙視圖共用分頁列 (各<=16), RAM LRU<=4; 切專案/清快取須逐出熱池並保留每分頁獨立 `fermiOverride` (ADR-073)
- 延遲載入之對話框/電子區/WASM 禁改回同步匯入; 核心與輔助 Hook 須維持 `useMemo` 與 `React.memo` 切片 (ADR-064)
- 電子快取全模式共用 Cache-First; `hydrate`/`reconnect` 有快取禁阻塞全掃, 異動依路徑精準失效 (ADR-056)
- 電子群組禁恢復 `slice(0,6)` 截斷, 禁將 `conv`/`test` 列 Primary, 保留 `groupOverrides` 持久化 (ADR-040)

## 2. ADR 索引

| ID | 標題 | 一句話結論 | 全文位置 |
| :--- | :--- | :--- | :--- |
| **ADR-001** | 渲染: 原生Three.js | 採用原生命令式 Three.js; 禁止引入 `@react-three/fiber` 或 `@react-three/drei`. | ADR-001.md |
| **ADR-002** | 匯入: 選檔禁加accept | ImportModal 選檔框須留空 accept 以相容無副檔名 POSCAR/CONTCAR; 禁止加上 `accept` 屬性. | ADR-002.md |
| **ADR-003** | 化學鍵: 舊版倍率1.15 | `bondTolerance` 預設維持 `1.15` 供無 `bondSpecs` 舊檔退回; 禁止改回 `1.2` 或破壞相容性. | ADR-003.md |
| **ADR-004** | 渲染: WebGL透明緩衝 | WebGL 須設 `alpha: true` 截圖當幀擷取; 禁止刪 `alpha` 或常駐 `preserveDrawingBuffer`. | ADR-004.md |
| **ADR-005** | 匯出: POSCAR與警示 | POSCAR 強制 LF 無 BOM, 縮放 `1.0` 與 octet-stream; 禁止 CRLF/BOM, `text/plain` 或藏 POTCAR 警告. | ADR-005.md |
| **ADR-006** | 切層: Slab對齊+z軸 | Slab 以 SO(3) 對齊 +z 支援 `orthogonalizeC`; 禁止移旋轉或破 `makeSupercell`/`setSelectiveDynamics`. | ADR-006.md |
| **ADR-007** | 截圖: 自動預覽與釋放 | SnapshotModal 1280px/140ms 自動預覽配 previewSeqRef; 禁止無上限預覽, 恢復手動鈕或漏 revokeObjectURL (預設由 ADR-081 修訂). | ADR-007.md |
| **ADR-008** | 效能: 大結構2000降載 | 逾 2000 原子自動關鍵結與多面體 (`LARGE_STRUCTURE_ATOM_THRESHOLD`); 禁止移除載入/擴胞/切層/標準化降載. | ADR-008.md |
| **ADR-009** | PWA: 子路徑與wasm快取 | `VITE_BASE_PATH` 同步 base 與 start_url; 禁止寫死根目錄 `/`, 禁恢復舊圖示檔名或移除 `.wasm` 預快取. | ADR-009.md |
| **ADR-010** | 依賴: UI動效零新增 | UI/i18n/動效維持零新增第三方依賴; 禁止安裝外部 UI 庫, `framer-motion` 或 `i18next`. | ADR-010.md |
| **ADR-011** | Git: 雙遠端白名單回流 | 回流僅限 `src/`, `tests/` 白名單且只推 `origin`; 嚴禁 merge `aistudio/main` 或 push `aistudio`. | ADR-011.md |
| **ADR-012** | 工作區: 單WebGL分頁 | 16 分頁共用單一 WebGL 並還原切換視角; 禁止為各分頁建獨立 `CrystalViewport` 或 `WebGLRenderer`. | ADR-012.md |
| **ADR-013** | 行動端: Flex重框抽屜 | `half` 態採真實 Flex 重框, 定錨才設 `sheetSnap`; 禁止改純 `fixed` 或 `pointermove` 中 `setState`. | ADR-013.md |
| **ADR-014** | 拾取: 觸控門檻與多指 | 3D 觸控拾取採 6/12px 雙門檻, 多指守衛與 10px 近鄰補救; 禁止觸控門檻縮回 `6px` 或移除多指狀態守衛. | ADR-014.md |
| **ADR-015** | 動效: 零重渲染與降級 | `src/motion/` 僅操作 DOM ref 合成屬性; 禁止於 `rAF` 動畫迴圈呼叫 `setState` 或省略 reduced-motion 降級. | ADR-015.md |
| **ADR-016** | 渲染: PMREM與補光降級 | PMREM 復原與切背景重建; 禁止移 `canRenderHalfFloatFbo`, `visibilitychange`/`pageshow` 重建或 5 光源降級. | ADR-016.md |
| **ADR-017** | 工具列: 藏捲軸滾輪橫滑 | ViewportEditorBars 隱藏捲軸採滾輪橫滑與遮罩; 禁止恢復常駐原生橫捲軸或於行動觸控端顯示 `<`/`>` 箭頭. | ADR-017.md |
| **ADR-018** | 渲染: AxisGizmo軸長 | AxisGizmo 由內半徑反推軸長並採線性深度透明度; 禁止改回固定軸長, `z=0` 兩段跳變或分離即時與 PNG 管線. | ADR-018.md |
| **ADR-019** | 結構分析: 週期殼層搜尋 | `analysis/structure/` 獨立實作多層週期殼層搜尋; 禁止耦合 `src/viewer/` 或簡化單胞 MIC 漏映像. | ADR-019.md |
| **ADR-020** | 結構分析: ABX3之Z值 | ABX3 晶格計算優先取 Z=N_B 避摻雜超胞 GCD 陷阱並留覆寫; 禁止於 ABX3 改回元素計數 GCD 為預設 Z. | ADR-020.md |
| **ADR-021** | 結構分析: 成對距離截斷 | 分層截斷 (`adaptive`/`halide-fixed`) 並分列鍵長與陽離子間距; 禁止將陽離子間距標鍵長或氧化物套固定截斷. | ADR-021.md |
| **ADR-022** | 結構分析: Shannon半徑 | t 與 mu 採內建 Shannon 離子半徑自動判氧化態並可覆寫; 禁止以 DFT 鍵長比取代 Shannon 離子半徑. | ADR-022.md |
| **ADR-023** | 配色: 三層優先與跟色 | 色盤採 `Palette<Global<Per-Tab`, 自動多面體留空 `colorHex`; 禁止破優先序或寫死靜態 CPK 色碼. | ADR-023.md |
| **ADR-024** | 渲染: 著色統一與去霧 | 四著色風格跨原子/鍵結/多面體統一材質; 禁止 `transparent` PNG 截圖留霧效或多面體脫離著色切換. | ADR-024.md |
| **ADR-025** | 渲染: BackSide輪廓 | 選取/量測高光採等像素 `BackSide` 純輪廓且量測優先; 禁止退回 `FrontSide` 覆蓋球或取消出圖解析度厚度補償. | ADR-025.md |
| **ADR-026** | 介面: 折疊區與行動底列 | 顯示分頁採 7 區 Grid 折疊, 行動底列僅顯化學式與選取/量測; 禁止 `transition-all` 或塞回體積/裝飾膠囊. | ADR-026.md |
| **ADR-027** | 掃描: 巢狀節點與黑名單 | 巢狀目錄皆標計算節點, 0-byte CONTCAR 退 POSCAR; 禁止限葉節點, 移 WAVECAR/CHGCAR 黑名單或靜默讀空檔. | ADR-027.md |
| **ADR-028** | ZIP: 惰性讀EOCD解壓 | Blob.slice 掃 EOCD 原生單檔解壓; 禁止引 JSZip 或整包 .zip 載入 ArrayBuffer. | ADR-028.md |
| **ADR-029** | 快取: IDB輕量結構配額 | IDB files 存 <=2MB/50MB 結構, 滿額降級記憶體; 禁止寫 DOSCAR/OUTCAR/WAVECAR 或滿額中斷匯入. | ADR-029.md |
| **ADR-030** | 分頁: 單擊固定頁與上限 | 單擊一律開固定分頁(首點換未改範例); 禁止恢復斜體預覽覆寫, 靜默覆寫已改頁或破 16 上限與單一 WebGL. | ADR-030.md |
| **ADR-031** | 分析: 按需對照與批次表 | 按需解析基準與同層 POSCAR, 批次表支援勾選節點; 禁止改 analysis/structure/, 強迫開分頁或限 16 節點. | ADR-031.md |
| **ADR-032** | 鍵結: 三層偵測與夾限 | 三層引擎採 Cordero/Shannon/ECoN 與動態格層; 禁止回單層 MIC, 中點夾限改 max 或 elements.ts 寫常數. | ADR-032.md |
| **ADR-033** | 邊界: 單向補配體與BFS | Mode 2 陽離子單向補配體, 分子 BFS 限純非金屬(<=64); 禁止陰離子反向補齊或 Si/Ge/Sb 類金屬入 BFS. | ADR-033.md |
| **ADR-034** | 渲染: 虛線鍵與多面體同步 | 單一 `InstancedMesh` 繪製偶數分段虛線鍵; 禁止獨立渲染器或逐鍵 Mesh, 禁相鄰段相連及恢復重複邊界開關. | ADR-034.md |
| **ADR-035** | 能帶: 無頭SVG與剔除 | 自建 plotLayout 無頭 SVG 同源繪圖並剔除視窗外能帶; 禁止引 Plotly/D3/ECharts 或畫布與匯出拆雙座標. | ADR-035.md |
| **ADR-036** | 解析: PROCAR串流防黏連 | PROCAR 串流壓 Float32Array 防負號黏連; 禁止 file.text() 整讀或僅 split(/\s+/) 切 k 點. | ADR-036.md |
| **ADR-037** | 費米: OUTCAR尾讀優先序 | OUTCAR 尾讀 256KB 依序輪詢多候選取 E-fermi(同級 dos/scf 優先, 全失配無 DOSCAR 備援時非阻斷告警); 禁止整讀或非自洽排 dos/scf 前. | ADR-037.md |
| **ADR-038** | 快取: 電子三層留畫布 | IDB 存 <=4MB KPOINTS/EIGENVAL/DOSCAR; 禁止寫 PROCAR/OUTCAR 或切能帶卸載 ViewportCanvas. | ADR-038.md |
| **ADR-039** | 匯出: 出版白底與高DPI | 出版匯出預設白底與 300/600 DPI 離屏點陣; 禁止預設改深底, SVG 字級 <13 或省略 revokeObjectURL. | ADR-039.md |
| **ADR-040** | 專案: 電子群組與覆寫 | 群組區分主輔並持久化 `groupOverrides`; 禁止恢復 `slice(0,6)` 截斷, 禁將 `conv`/`test` 列 Primary 或移除覆寫. | ADR-040.md |
| **ADR-041** | 句柄: 零複製串流與快取 | 句柄走 handle-lazy 串流與結構化複製電子快取; 禁止黑名單呼 getFile(), 陣列轉 JSON 存 IDB 或逾 30MB. | ADR-041.md |
| **ADR-042** | 同步: 雙引擎監看與提示條 | FileSystemObserver(400ms)配前景(3000ms)浮動提示; 禁止自動覆蓋使用中狀態, 移防抖節流或降級清空樹. | ADR-042.md |
| **ADR-043** | 匯入: 原生句柄零accept | 優先原生選取器並以魔數驗 `.zip`; 禁止 `input` 加 `accept=`, 禁 `await` 後取句柄及對 `.zip` 設副檔名白名單. | ADR-043.md |
| **ADR-044** | 句柄: 懶載限流與前景探測 | 句柄走 handle-lazy 限流(6/4)且前景僅 active-only 探測; 禁止全量預提取, 移並發上限或前景全樹遞迴掃描. | ADR-044.md |
| **ADR-045** | 頂部列: 視圖路由與快捷鍵 | 單一主 Export 路由與 Zen 頂部列常駐; 禁止重複主匯出鈕, 能帶放行 3D 快捷鍵或隱藏頂部列 (局部由 ADR-057/ADR-081 修訂). | ADR-045.md |
| **ADR-046** | 橫幅: 警示過濾與淡出 | 錯誤常駐, 資訊提示首載 3500ms 淡出; 禁止錯誤自消, 能帶顯 3D 警示, 綁 structureKey, 不穩回呼或觸控懸停鎖死. | ADR-046.md |
| **ADR-047** | 面板: 折疊持久化與緊湊列 | 折疊與繪圖偏好經 platform 持久化留智慧預設; 禁止全展開, 直寫 localStorage, updater 寫入或省驗證. | ADR-047.md |
| **ADR-048** | 互動: 滑關抽屜與四邊界 | 左滑抽屜走 ref, 四區 ErrorBoundary, hooks 全 i18n; 禁止拖曳 setState, 移邊界或硬編碼英文. | ADR-048.md |
| **ADR-049** | 版面: 雙軸裝置輸入引擎 | deviceProfile 代 767px 斷點; 禁止私呼 matchMedia(767px) 或桌機窄窗/平板入 bottom-sheet. | ADR-049.md |
| **ADR-050** | 側欄: 平板抽屜與互斥 | <1180/900px 側欄退 overlay-drawer 且互斥; 禁止寫回衝突之 md:flex/md:hidden 或雙抽屜同開. | ADR-050.md |
| **ADR-051** | 頂部列: 四級外顯與觸控區 | 四級外顯配 supportsHoverReveal, 主切換 < wide 純圖示; 禁止斷點代懸停, 重複鈕, 空 More 或熱區 <36px (相機鈕由 ADR-081 併下載選單). | ADR-051.md |
| **ADR-052** | 手勢: 雙向抽屜與指標分離 | 雙向滑關, 可逆觸控按壓, 分 pen/touch; 禁止觸控 setPointerCapture, 滑出作廢, pen -104px 或 pointerleave 清準星. | ADR-052.md |
| **ADR-053** | 視口: 觸控自癒與DPR | 主指標與 visibilitychange 清殘留多指並動態設 DPR<=2; 禁止移 isSoftwareGl 鎖 DPR=1 或留指標鎖死拾取. | ADR-053.md |
| **ADR-054** | 介面: HUD淨空與側欄 | 收合留 48px 淨空, 能量 ±8 eV, docked 側欄滑動; 禁止去淨空/展開, 用 transition-all 或套 compact-landscape. | ADR-054.md |
| **ADR-055** | 進度: 串流真實值與讓步 | 串流取真實 totalBytes 與 PROCAR 讓步; 禁止寫死假進度, 引 DOM/React, 改物理值或用 transition-all. | ADR-055.md |
| **ADR-056** | 快取: 全模式二進位快取 | 全模式共用 Cache-First 並依路徑失效; 禁止句柄跳過快取, 禁存原始 PROCAR/OUTCAR 及有快取時阻塞全掃. | ADR-056.md |
| **ADR-057** | 頂部列: 雙向切換0位移 | 雙向切換 (< wide 純圖示) 鎖 Export 左保右側 0px 位移與末兩層路徑; 禁止重複鈕, xl:inline 藏路徑或去 title (相機鈕由 ADR-081 併選單). | ADR-057.md |
| **ADR-058** | 電子圖: 頂列進度與DOS軸 | 頂列原地換進度, dosMax 預設 120 跨群組保留; 禁止推擠畫布進度區, 重設 dosMax, 改動態上限或恢復能量窗雙鈕. | ADR-058.md |
| **ADR-059** | 多面體: 樣式自動啟收 | 切入 polyhedral 自動啟收配位多面體; 禁止停用自動開啟, 強關手動接管態或將暫態旗標寫入 .cellstudio.json. | ADR-059.md |
| **ADR-060** | 更新: Prompt與版本 | 注入 __APP_VERSION__ 採 prompt 更新; 禁止動 VITE_BASE_PATH/manifest/.wasm, 背景強重整或漏離線降級. | ADR-060.md |
| **ADR-061** | 色盤: 全域同步與無競態 | 全域色盤僅同步無自訂分頁 (ADR-023); 禁止覆寫自訂分頁, 清 elementColorOverrides 或在 updater 寫入. | ADR-061.md |
| **ADR-062** | 提示: 載入閘門與去重下拉 | CONTCAR/XYZ 僅實際載入顯例行提示; 禁止 infoOnlyWarnings 耦合切分頁/視圖/跨專案, 或在電子面板恢復群組下拉. | ADR-062.md |
| **ADR-063** | 架構: 跨平台I/O單向層 | src/platform/ 統一宿主 I/O; 禁止繞過取 Blob/剪貼簿/句柄/localStorage 或 hooks 匯入 components. | ADR-063.md |
| **ADR-064** | 效能: 延遲分包與切片 | 對話框/電子區/WASM 延遲載入並切片; 禁止改回同步匯入, 移 Hook `useMemo`, 依賴整物件或扁平化破 `React.memo`. | ADR-064.md |
| **ADR-065** | 非同步: 世代與離屏守衛 | 強制世代與快取守衛及離屏釋放; 禁止移除世代檢查, Abort 回滾, 快取守衛, `stop()` 中止, 畫布歸零及格層上限 24. | ADR-065.md |
| **ADR-066** | 更新: PWA狀態與髒攔截 | 區分離線/錯誤態先確認髒頁; 禁止移全域 anyTabDirty 攔截, allowNextUnloadOnce() 單次性或 5000ms 重設. | ADR-066.md |
| **ADR-067** | 架構: 無環分層與拆解 | 歸零循環並拆無 React Hook 與 7 領域 i18n; 禁止 platform 引 project, 旁路 localStorage 或子模組引 React. | ADR-067.md |
| **ADR-068** | 生命週期: 純更新器防護 | 嚴禁 setState updater 含 I/O; 禁移相機重播, IDB 自癒, 權限歸類, 解析上限及 openNodeSeqRef/onSuperseded. | ADR-068.md |
| **ADR-069** | 渲染: 視口8子模組契約 | 視口拆 8 無環模組; 禁止 RenderLoop 先於 polyhedraLayer, 熱路徑配 Vector3/Matrix4 或漏清 fenceSync. | ADR-069.md |
| **ADR-070** | 多專案: IDB v3與會話 | IDB v3 動態配額 LRU 並隔離會話; 禁止移命名空間鍵與遷移, 淘汰註冊表/meta/handles, 漏停監看/逐熱池/髒攔截. | ADR-070.md |
| **ADR-071** | 側欄: 雙軌視圖與原始檔 | 分 Overview (階段壓縮) 與 Files 原始檔; 禁止恢復扁平群組清單, 破 isAuxiliary 收合, 藏 Files 檔案或移批次分析. | ADR-071.md |
| **ADR-072** | 檢視器: 唯讀文字檔切片 | >2MB 採 Head/Tail 切片與 22px 捲動; 禁止寫 IDB/快取, OUTCAR 預設 Head, 移 lazy 邊界或鍵盤穿透. | ADR-072.md |
| **ADR-073** | 工作區: 能帶多分頁與熱池 | 雙視圖共用分頁列 (各<=16) 與 4 槽熱池; 禁止隱藏分頁列, 破 16/4 上限, 取消獨立 `fermiOverride` 或漏逐熱池. | ADR-073.md |
| **ADR-074** | 分頁: 群組Portal與拖動 | 選單走 body Portal 且拖動零 setState; 禁止混用 groupId, 回 z-10, 恢復冗餘鈕, 強拉捲軸, 硬編碼色票或嵌卡片. | ADR-074.md |
| **ADR-075** | WAVECAR: 隔離與切片 | 三源 O(1) 切片隔離; 禁止掃描期 getFile(), 入 files/IDB, 誤升 Primary, Deflate 全解壓或封 diff 通知. | ADR-075.md |
| **ADR-076** | 反折疊: 無頭核心與Worker | TS 核心配 ES Worker; 禁止引 React/DOM, 改 tsconfig lib, 反向匯入, 近似常數, 阻塞主執行緒或 3D 展開. | ADR-076.md |
| **ADR-077** | 反折疊: 向量散點與快取 | 雙弧 path 併散點濾鬼態寫快取; 禁止逐點 circle, 破 60 節點/<13px, 離單源, 漏門檻/複 PROCAR, 存 WAVECAR 或頂部加鈕. | ADR-077.md |
| **ADR-078** | 效能: 三層useMemo隔離 | 視口分三層 useMemo 隔離幾何/晶面/向量投影; 嚴禁改著色, 描邊, 霧效或透明度重跑 buildRenderScene 或重切晶面. | ADR-078.md |
| **ADR-079** | 編輯: 同步Ref與視角防護 | useEditorSession 採 editorRef 與 pendingCameraStateRef; 禁止連續編輯閉包過期或重設覆寫載入視角. | ADR-079.md |
| **ADR-080** | 對稱: 雙鍵快取與競態防護 | useSymmetryState 維雙鍵快取且僅低於上限防抖自動分析; 禁止移除上限或略過世代與結構/symprec 比對. | ADR-080.md |
| **ADR-081** | 出圖: 解耦預設與下載整合 | 3D/電子出圖共用解耦比例解析度矩陣, 頂列 3D 相機併入下載選單並加 Shift+S; 禁止破壞 1280px 預覽上限與右側 0px 位移. | ADR-081.md |
| **ADR-082** | 電子圖: 動態邊距圖例拖曳與記憶 | 能量軸 E_VBM 下標與動態邊距, 純能帶/投影圖例補齊, 圖例 (rx,ry) 零重渲染拖曳與 64 筆能隙 LRU 記憶; 禁止脫離單源或拖曳 setState. | ADR-082.md |
| **ADR-083** | 投影: 全開關分組色盤與配色鎖定 | 依元素摺疊全開關分組 (LORBIT=11 次展開), 單一切換器, 12 色 body Portal 色盤與跨頁鎖色; 禁止恢復增刪列, 移出 Portal 或污染 3D. | ADR-083.md |
| **ADR-084** | 量測: 多筆可關閉 2D 疊層與 Alt+點擊重疊選單 | 多筆量測 ref 零重渲染可關閉 2D 標籤, 預設直選最上層且僅 Alt+點擊開重疊選單 (1-9 快選), 左上角全模式清空與 3D M/Esc; 禁旋轉 setState 或穿透拾取. | ADR-084.md |
| **ADR-085** | 選取: 3D 畫布 2D 框選與無重渲染選取框 | 獨立框選模式 (B/Esc) 鎖 OrbitControls 並由 DOM ref 零重渲染繪選取框, 支援取代/Shift 聯集/Alt 差集; 禁拖曳 setState, 漏鎖控制或命中隱藏原子. | ADR-085.md |
| **ADR-086** | 顯隱: 非破壞單原子隱藏與端點鍵追蹤 | `ViewerSettings.hiddenAtomIds` 非破壞顯隱 (H/Shift+H) 同步濾鍵結/多面體並於 `RenderBondHalf` 留端點鍵; 禁污染 StructureState/isDirty 或誤選隱藏原子. | ADR-086.md |
| **ADR-087** | 標註: 簡報級高亮圖層與截圖同步 | `highlightAnnotations` 走 Tier-2 更新, 單一 bondMesh 原地加粗變色, 4.5 多色 BackSide 描邊與 9 鍵角扇形, 整合 PNG 出圖與 finally 復原; 禁破單一 bondMesh 或引入 Bloom. | ADR-087.md |
| **ADR-088** | 電子資料夾: 拆頁懶載與分流選單 | 暫態記憶體 `ProjectIndex` 自動拆頁隔離 3D 專案樹, 僅首頁即刻解析餘為冷分頁按需入 4 槽熱池, `+` 依能力分流並零 `accept`; 禁同步全解析, 寫入 3D 專案樹或掃描期讀 WAVECAR. | ADR-088.md |
| **ADR-089** | 視口: AxisGizmo懸浮視角面板與剪貼簿讀取 | AxisGizmo 懸浮面板以 DOM ref 零重渲染同步歐拉角, 支援步進微調/負軸/180°翻轉, 經 `PlatformClipboard.readText` 讀貼視角 (含手動降級) 與 3 組工作區書籤; 禁拖曳 `setState` 或繞過 `src/platform/` 讀剪貼簿. | ADR-089.md |
| **ADR-090** | 匯出: 雙欄零捲動彈窗與Gizmo預設關閉 | `ModalShell` 新增 `wide` (`max-w-[960px]`), `SnapshotModal` 預設 `includeGizmo: false` 並與 `ExportModal` 全 4 分頁改採桌機左右雙欄零外層捲動佈局; 禁動既有機組寬度, 弱化 POTCAR 警示或破 1280px 預覽上限. | ADR-090.md |
| **ADR-091** | 範本: 純記憶體內建VASP專案與冷啟動四重守衛 | 內建 `CsPbBr3` VASP 專案範本採純記憶體會話零寫入 IDB, 經 `BASE_URL` 驗證 `manifest.json` 載入, 以四重冷啟動守衛防覆蓋且行動端靜默載入不自動展開抽屜, 並於 `ImportModal` `'project'` 分頁提供平鋪入口; 禁寫入 IDB, 硬寫根路徑 `/` 或破壞單結構 3 範例. | ADR-091.md |
| **ADR-092** | 觀測: 無頭截圖穩定TestId與零重渲染就緒訊號 | 固定綁定唯一 `main-view-3d`/`main-view-electronic`/`import-builtin-project-demo-btn` 選擇器, 並暴露 `data-webgl-ready`/`data-render-frame`/`data-software-gl` (限 DOM ref 直寫), `data-electronic-status`/`data-plot-ready` 與 `data-built-in-demo-status`; 禁於每幀呼叫 `setState`, 禁複製 testid 至疊層或由 JSX props 覆寫幀計數. | ADR-092.md |
| **ADR-093** | 解析: DOSCAR串流化與電子解析Worker下沉 | DOSCAR/PROCAR 改採三源零複製 payload (`blob`/`deflate-blob`/`bytes`) 下沉專屬 ES Worker 並以單次 `terminate()` 達成硬搶佔取消與 Transferable 回傳, 4 槽熱池禁駐留原始 `doscarText`; 禁將 DOSCAR 寫入文字/IDB 讀穿快取, 禁破壞先 PROCAR 後 DOSCAR 順序或 WAVECAR 切片契約. | ADR-093.md |
| **ADR-094** | 帶邊分析: 載子有效質量與主導軌域歸屬整合 | `bandEdgeAnalysis.ts` 無頭引擎獨立計算拋物線有效質量 (`m_e*`/`m_h*`) 與 VBM/CBM 主導軌域, 工作區以獨立 `useMemo` 解耦繪圖滑桿重算並統一以 `resolveActiveSpinGap` 解析自旋能隙, 採平面子區併入 `ElectronicBandGapSection`; 禁寫入 IDB `electronic_cache`, 禁增第 6 折疊區或動 `ElectronicProjectionSection`. | ADR-094.md |
