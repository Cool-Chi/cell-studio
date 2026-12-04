# CellStudio — M8 行動裝置體驗優化與多晶體分頁工作區規格書（Mobile UX & Multi-Crystal Tabs）

## 1. 里程碑目標與嚴格邊界
- **M8 目標**：針對手機與平板（含直屏與橫屏）的真實操作痛點，完成三項高優先度改進，同時讓桌面端同步受惠於多晶體工作流：
  1. **多晶體分頁工作區（Multi-Crystal Workspace Tabs）**：支援同時開啟多個晶體結構（如未摻雜 vs 摻雜、塊材 vs Slab、POSCAR vs CONTCAR）並一鍵無縫切換，完整保留各分頁獨立的編輯歷史、顯示設定、多面體／晶面／向量場與 3D 相機視角。
  2. **行動端三段式抽屜與 3D 視口動態重框（Live Viewport Reframing）**：根治手機開啟底部面板後晶體被遮擋或視窗過小的問題，讓使用者在調整 `Display` / `Inspect` / `Symmetry` 時，上方仍保有 `55%–62%` 乾淨且自動置中縮放的完整 3D 晶體視窗。
  3. **行動端觸控底層與人體工學優化**：改善 3D 觸控點選容差與雙指縮放防誤觸、擴大手機頂部列觸控熱區並收斂低頻次動作、優化橫屏手機與平板版面自適應。
- **本階段不可違反的架構鐵律**：
  1. **領域與核心層零修改**：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/` **嚴禁修改任何檔案或公開簽章**。
  2. **單一 WebGL Context 原則**：多晶體分頁全程共用單一 `CrystalViewport` 實例，嚴禁為每個分頁建立獨立 WebGLRenderer（避免行動裝置 GPU OOM 或突破瀏覽器 Context 上限）。
  3. **零新增 npm 依賴**：維持既有 `package.json`。
  4. **設計系統與雙語 100% 合規（依 `docs/DESIGN_SYSTEM.md`）**：
     - 全面使用 `src/index.css` 語意 CSS 變數與 `src/components/ui/` 原語。
     - 零 `< 13px` 文字（禁 `text-xs`、`text-[10px]`–`text-[12px]`）、零 `transition-all`、零硬編碼 `slate/sky/emerald`、零 em-dash (`—`) 與帶空白 en-dash (` – `)、零嵌套卡片與裝飾性膠囊。
     - `ImportModal` 維持**無 `accept=` 屬性**。
     - 所有新增介面文案必須同步加入 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts`，並通過 `tests/i18n/i18n.test.ts` 鍵值與插值一致檢查。
- **分階段單一區塊集中實作（Phase 1 → Phase 2 → Phase 3）**：
  - 每階段先進入 **Plan Mode** 確認變更範圍，白名單回流後必過 `npm.cmd run check` 與 `docs/DESIGN_SYSTEM.md` 靜態掃描。

---

## 2. Phase 1：多晶體分頁工作區（Multi-Crystal Workspace Tabs）

### 2.1 設計與記憶體邊界
- **分頁上限**：`MAX_WORKSPACE_TABS = 8`（超過時以非阻斷通知提示使用者先關閉閒置分頁，保護行動裝置記憶體）。
- **全域狀態（跨分頁共享）**：`theme`（`'dark' | 'light'`）、`locale`（`'en' | 'zh-TW'`）、`desktopInspectorOpen`、`xyzVacuumPadding`。
- **獨立分頁狀態（`WorkspaceTab`）**：
  - `id: string`（唯一識別碼）
  - `sourceLabel: string`、`activeSampleId: string | null`
  - `editor: EditorState`（各自獨立的 `baseState`, `cleanState`, `current`, `past`, `future`, `isDirty`, `selectedAtomIds`, `multiSelectMode`）
  - `settings: ViewerSettings`（獨立保留顯示樣式、鍵長、多面體規則、晶面、向量設定、投影模式；`theme` 切換時同步所有分頁）
  - `vectorField: VectorFieldData | null`
  - `cameraState: CameraSnapshotState | null`
  - `symprec: number`、`symmetryAnalysis: SymmetryAnalysisResult | null`
  - `ioWarnings: readonly IoWarning[]`
  - `interactionMode: InteractionMode`、`measurementKeys: readonly string[]`、`activeAxisPreset: AxisPreset | null`

### 2.2 模組與變更範圍
- **新增 `src/hooks/workspaceTabs.ts`**（純 TS 狀態機，零 React / DOM 依賴，完整單元測試）：
  - 定義 `WorkspaceTab`、`WorkspaceTabsState`、`MAX_WORKSPACE_TABS`。
  - 提供純函式：`createWorkspaceTab`、`addWorkspaceTab`、`switchWorkspaceTab`、`closeWorkspaceTab`（關閉最後一個分頁時自動保留或重建預設示範分頁，確保工作區永不為空）、`duplicateWorkspaceTab`（深複製當前 `StructureState` 與設定至新分頁，便於摻雜／切層前後對照）、`updateTabSnapshot`、`hasAnyDirtyTab`。
- **新增 `src/hooks/useWorkspaceTabs.ts`**：
  - 協調單一 `CrystalViewport` 與多分頁切換：
    1. 切換分頁前，先透過 `viewportRef.current?.getCameraState()` 擷取即將離開分頁的即時相機姿態並寫入快照。
    2. 切換至目標分頁時，將其 `cameraState` 寫入既有 `pendingCameraStateRef` 並遞增 `structureKey`，複用 M5 既有的無縫相機還原機制（若為首次開啟且 `cameraState === null`，則自動 `resetView()`）。
  - `beforeunload` 保護改為 `hasAnyDirtyTab(tabs)`：只要任一分頁有未匯出變更即攔截離頁。
  - 關閉單一 `isDirty === true` 分頁時，觸發既有 `ModalShell` 確認對話框（區分「關閉分頁」與「覆蓋當前分頁」文案）。
- **新增 `src/components/WorkspaceTabBar.tsx`**：
  - 位於 `AppHeader` 下方的薄型橫向捲動分頁條（桌面 `h-9`、`36px`；行動 `h-10`、`40px` 觸控友善，隱藏厚重捲軸並支援觸控橫滑）。
  - 每個分頁項目：
    - 顯示簡短標題（`formula` 或 `sourceLabel` 截斷顯示，附完整 `title`）。
    - 未存檔時僅以語意強調字元 `*`（`text-[var(--color-warning)]`）標示，禁止使用裝飾性膠囊或假狀態燈點。
    - 內建關閉按鈕 `×`（行動端點擊熱區 $\ge 28\text{px}$，僅單一分頁時隱藏或提示）。
    - 使用 `1px` 分隔線與啟用分頁底線（`border-b-2 border-[var(--color-accent)]`），符合 `DESIGN_SYSTEM.md`。
  - 分頁條尾端提供精簡操作：
    - `+` 新增分頁按鈕（開啟 `ImportModal` 且預設目標為 `New tab`）。
    - 複製當前分頁按鈕（`Duplicate tab`，一鍵複製目前晶體與視角做 A/B 對照編輯）。
- **修改 `src/components/ImportModal.tsx` 與 `src/App.tsx`**：
  - `ImportModal` 頂部或動作區加入 `SegmentedControl`：`New tab`（當可新增分頁且由 `+` 開啟時預設）vs `Replace current`（達分頁上限時禁用 `New tab` 並說明）。
  - 拖放檔案至視窗時：若當前分頁為未修改的初始預設範本則直接取代，若已載入自訂檔案或已編輯且未達上限，預設直接開於新分頁（不中斷既有工作）。
- **測試與文檔**：
  - 新增 `tests/hooks/workspaceTabs.test.ts`（覆蓋新增、切換、相機快照寫入、複製、關閉最後分頁保底、上限阻擋、`hasAnyDirtyTab`）。
  - 補齊 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 分頁文案。

---

## 3. Phase 2：行動端三段式抽屜與 3D 視口動態重框（Mobile Sheet & Live Viewport Reframing）

### 3.1 解決「開啟面板後晶體視窗過小」的核心版面重構
將行動端（`< md`）的 `InspectorPanel` 面板從原本寫死 `fixed` + `h-[58vh]` 的單段覆蓋模式，重構為 **三段式高度（`MobileSheetSnap = 'collapsed' | 'half' | 'full'`）＋真實視口重框**：

| 狀態 | 高度與定位 | 3D 視口行為 | 適用情境 |
|---|---|---|---|
| **`collapsed`**（預設收合） | 底部常駐摘要列 `h-12` + `safe-area-inset-bottom` | 佔滿剩餘全螢幕高度；顯示底部浮動 `ViewportEditorBars` 與左下 `AxisGizmo` | 純 3D 檢視、旋轉縮放、快速點選原子與建模 |
| **`half`**（點開面板預設進入） | 參與 `<main>` 垂直 `flex-col` 版面流，佔 **`38dvh`–`40dvh`**（約 `min(40dvh, 340px)`，含頂部把手與分頁列） | **上半部 3D 視口真實收縮至 `flex-1 min-h-0`（保留約 `55%–60%` 畫面高度）**；`ResizeObserver` 自動重算比例並讓整顆晶體**完整居中顯示於上半部可見區域**，零遮擋、可即時互動 | 邊調 `Display`（多面體透明度、鍵長、晶面、向量）或 `Inspect`（原子座標／置換）邊即時觀察完整晶體變化 |
| **`full`**（展開閱讀態） | `fixed` 向上覆蓋至 **`78dvh`**（保留頂部露出一小段 3D 視口與 `AppHeader`，點擊上半部露出區可退回 `half` 或收合） | 不再進一步壓縮 WebGL 高度，維持穩定不變形 | 瀏覽長設定清單（如多組 `(hkl)` 晶面、配對截斷清單、`Wyckoff` 軌道表） |

### 3.2 抽屜互動與手勢規格（`InspectorPanel.tsx` + `App.tsx`）
1. **頂部觸控把手列（Drag Handle + 快捷段位按鈕）**：
   - 支援在抽屜頂部把手上**垂直觸控滑動手勢（Pointer Events）**：上滑一階（`collapsed → half → full`）、下滑一階（`full → half → collapsed`），門檻 `36px`（僅在把手列生效，不與內部 `overflow-y-auto` 捲動衝突）。
   - 把手列右側保留明確點擊按鈕（不依賴隱藏手勢）：`half` 態顯示「展開更多 / 收合」，`full` 態顯示「半高 / 收合」，確保單手點擊與滑動皆直覺。
2. **`half` 態下的視口減負規則（騰出最大晶體視野）**：
   - 當行動端面板處於 `half` 或 `full` 態時：
     - **自動隱藏一般編輯工具塢**（`ViewportEditorBars` 僅在 `collapsed` 態，或 `half` 態且處於選取原子需要快速置換時以緊湊單列呈現），避免底部工具塢與抽屜重複佔用空間。
     - `ViewportCanvas` 內的左下角 `AxisGizmo` 依抽屜狀態自動貼齊視口左下角：
       - `collapsed` 態：`bottom-[calc(6.75rem+env(safe-area-inset-bottom))]`（避開浮動工具塢）。
       - `half` 態：`bottom-3 left-3`（直接貼於上半部 3D 視口左下角，緊湊且不擋晶體）。
3. **橫屏手機／短高度裝置自適應（Landscape Guard）**：
   - 當裝置寬度 `< 768px` 但視口高度過短（如橫屏手機 `max-height: 520px`）時，自動將展開後的檢視面板切換為**右側停靠側欄（`w-[min(320px,48vw)]`）**而非底部彈出，確保橫屏時晶體左右並排依然寬敞可用。
4. **`CameraControlBar.tsx` 行動端可收合精簡化**：
   - 在桌面（`>= md`）維持現行完整展開條。
   - 在手機（`< md`），預設收合為緊湊單一浮動控制組（顯示當前投影 `Ortho/Persp` + 軸向展開鈕 `Axes` + `Reset`），點擊 `Axes` 才展開 `a, b, c, a*, b*, c*` 列；於 `half` 態時可進一步減少遮擋上半部晶體視野。

---

## 4. Phase 3：行動端觸控底層與頂部列人體工學精修（Touch Ergonomics & Polish）

### 4.1 3D 觸控拾取強化（`src/renderer/CrystalViewport.ts`）
1. **區分滑鼠與觸控之 Tap / Drag 門檻**：
   - `MOUSE_TAP_THRESHOLD_PX = 6`（`mouse` / `pen`）。
   - `TOUCH_TAP_THRESHOLD_PX = 12`（`touch`），大幅降低手機單指點擊微晃導致選不到原子的挫敗感。
2. **多指手勢防誤觸守衛（Multi-Touch Guard）**：
   - 維護 `activePointerIds: Set<number>` 與 `gestureHadMultiTouch: boolean`。
   - 當 `activePointerIds.size >= 2` 時標記 `gestureHadMultiTouch = true` 並清空 `pointerDownPos`；直到所有手指完全離開螢幕（`activePointerIds.size === 0`）才重置，徹底杜絕雙指縮放／平移結束瞬間誤點原子。
3. **觸控小原子近鄰輔助拾取（Touch Hit Assist）**：
   - 僅當 `event.pointerType === 'touch'` 且精準 3D 射線未命中任何原子時，對可見原子實例執行輕量螢幕空間距離檢查：若最近原子之螢幕投影外緣距離點擊點 $\le 10\text{px}$（不影響精準命中的多候選消歧行為），自動補救回傳該最近原子，大幅提升 `Stick` 模式或遠距離縮放時點選小半徑原子（如 `H`, `O`, `Br`）的成功率。

### 4.2 `AppHeader.tsx` 行動端觸控熱區與收斂
- 消除手機端過窄的 `w-7!`（`28px`）按鈕，所有可點擊目標於 `< 640px` 至少達 `h-9 min-w-9`（`36px`）。
- 在 `< 640px` 窄螢幕下，將低頻次工具（`Snapshot`、語系切換 `EN / 繁中`、主題切換 `Dark / Light`）收斂至一個無障礙彈出選單按鈕（`MoreHorizontal` 圖示，按 `Escape` 或點擊外部關閉），讓手機頂部單行只留 5 個寬裕控制項：`CellStudio`、`Inspect / Measure`、`Import`、`Export`、`More`，徹底杜絕誤觸與擠壓；`>= 640px` 桌面與平板維持現有直接按鈕列。

### 4.3 `ModalShell.tsx` 與行動端滾動微調
- 確保行動端 Modal 於虛擬鍵盤彈出時（`dvh` 動態縮小時）標題與 Footer 主 CTA 固定可見、僅中間表單區捲動，並於行動端表單數字輸入框加上 `inputMode="decimal"`（關鍵欄位）以喚出友善數字鍵盤。

---

## 5. 自動化與實機驗收標準

### 5.1 統一驗證閘門
每階段皆須通過：
1. `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）**100% 零錯誤**（含既有全部測試 + 新增 `tests/hooks/workspaceTabs.test.ts` + `tests/i18n/i18n.test.ts`）。
2. `docs/DESIGN_SYSTEM.md` 第 3 節之 PowerShell 靜態違規掃描 **全部 0 筆命中**。
3. `git diff v0.8.0 -- src/core src/editor src/io src/symmetry src/viewer` **無任何輸出**。

### 5.2 實機與多視口驗收清單
- **多晶體分頁**：
  - 同時開啟 3 份結構（例如預設 `CsPbBr3`、複製分頁後做 `Sn` 摻雜、再匯入一份 `.cif` 或 `CONTCAR`）$\rightarrow$ 各別調整不同視角與多面體設定 $\rightarrow$ 來回切換分頁確認相機姿態、Undo 歷史、多面體與 `Modified` 狀態完全獨立且無閃爍。
  - 測試關閉含未存檔變更的分頁跳出確認視窗；關閉最後一個分頁安全保底不白屏。
- **手機直屏實機（`390×844` 與實體手機 PWA）**：
  - 開啟底部面板進入 `half` 態 $\rightarrow$ 確認上半部 3D 視窗佔比 `>= 55%`、晶體完整居中無遮擋、可即時旋轉縮放並觀察 `Display` 調整效果。
  - 測試上滑把手切至 `full` 態與下滑收合；測試雙指縮放不誤觸選取原子；測試單指點擊小原子成功率提升。
  - 檢查手機頂部列按鈕觸控舒適、`More` 選單可正常觸發 `Snapshot` / 語系 / 主題。
- **手機橫屏與平板（`844×390`、`1024×768`）**：
  - 橫屏展開面板自動採右側停靠，晶體視窗保持寬敞；切換 `en` / `zh-TW` 雙語與 `Light` / `Dark` 雙主題皆零溢位、零截斷。
- **文檔同步**：完成 Phase 3 後同步更新 `docs/COMPONENTS.md`（補入 `WorkspaceTabBar` 等新元件）與 `PROJECT_STATE.md`。
