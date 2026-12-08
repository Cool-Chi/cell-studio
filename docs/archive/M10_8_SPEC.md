# CellStudio — M10.8 跨裝置精準判別、平板響應式佈局與觸控混合交互規格書

## 1. 里程碑目標、拍板決策與嚴格邊界
- **M10.8 目標**：徹底解除既有單一寬度斷點（`max-width: 767px`）對實體裝置與輸入能力的誤判，根治小米 Pad 7 直立模式頂部按鈕溢出螢幕、雙側欄擠壓中央畫布與 UI 錯位，以及電腦螢幕直立視窗誤入行動端底部抽屜與 WAAPI FLIP 圖表管線等問題；同步完善觸控、鍵盤保護殼（混合輸入）與觸控筆的操作體驗。
- **已拍板核心決策**：
  1. **平板直立模式（如 Pad 7 `~712–800 × 1066–1164`）**：右側設置面板採 **底部磁吸三段抽屜（`collapsed / half / full`）**，與左側覆蓋檔案樹抽屜完全不互斥擠壓，畫布永遠 100% 滿寬。
  2. **平板橫屏模式（如 Pad 7 `~1066–1164 × 712–776`）**：左側專案檔案樹採 **覆蓋式左抽屜（左滑關閉）**、右側設置面板採 **固定右側欄（可開合）**，確保中央 3D 與 Band+DOS 聯圖保有充裕寬度（僅寬度 `>= 1200px` 寬屏桌面同時固定雙側欄）。
  3. **電腦窄／直立視窗（鍵鼠 `fine`、寬度 `< 960px`）**：左右面板皆採 **覆蓋式側邊抽屜**（不推擠畫布、絕不出現手機底部抽屜），且 `ElectronicPlotCanvas` **強制維持 Pipeline A（即時 `ResizeObserver`）**，絕不落入行動端 WAAPI FLIP。
  4. **觸控與混合輸入全套精修**：納入 `AppHeader` 三級分層防溢位收納、`@media (hover: hover)` 修正平板隱形動作鈕、`>= 36px` 觸控熱區與滑桿觸控放大、預覽分頁單鍵釘選、`useTactilePress` 雙軸捲動讓步、`useSwipeDismissDrawer` 左右對稱抽屜手勢、`ElectronicPlotCanvas` 觸控筆／手指區分與點擊空白清十字準線，以及 `CrystalViewport` 系統手勢多指防呆與動態 DPR 同步。
- **嚴格唯讀邊界**：
  - `src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/analysis/`、`src/project/` **全數禁止修改**。
  - `src/renderer/` 僅允許於 `src/renderer/CrystalViewport.ts` 進行多指狀態防護與 DPR 監聽微調，不得更動任何材質、光源、成鍵或截圖管線。
  - 嚴守 `AGENTS.md`、`docs/DECISIONS.md` 與 `docs/DESIGN_SYSTEM.md` 全部紅線（零新增 npm 套件、單一 WebGL Context、零 Re-render 動效、6 項靜態掃描 0 命中與雙語同步）。

---

## 2. Phase 1：雙軸裝置與輸入能力引擎 ＋ 底層手勢物理升級

**修改範圍**：新增 `src/hooks/deviceProfile.ts`、`src/hooks/useDeviceProfile.ts`、`tests/hooks/deviceProfile.test.ts`，更新 `src/hooks/index.ts`、`src/motion/useSwipeDismissDrawer.ts`、`src/motion/useTactilePress.ts`、`tests/motion/useSwipeDismissDrawer.test.ts`、`tests/motion/spring.test.ts`（或新增雙軸讓步測試）。**本階段不更動任何 React UI 元件**。

### 2.1 純無頭多裝置與佈局決策引擎（`src/hooks/deviceProfile.ts`）
定義純函式 `resolveDeviceProfile(signals: DeviceEnvironmentSignals): DeviceProfile`（零 `window` 依賴，100% 可單元測試）：
- **輸入訊號 `DeviceEnvironmentSignals`**：
  - `viewportWidth: number`、`viewportHeight: number`
  - `screenShortEdge: number`（瀏覽器取 `Math.min(screen.width, screen.height)`，異常時回退 `Math.min(viewportWidth, viewportHeight)`）
  - `anyFinePointer: boolean`（`(any-pointer: fine)`）
  - `anyHover: boolean`（`(any-hover: hover)`）
  - `anyCoarsePointer: boolean`（`(any-pointer: coarse)`）
  - `primaryCoarsePointer: boolean`（`(pointer: coarse)`）
  - `primaryHover: boolean`（`(hover: hover)`）
  - `maxTouchPoints: number`
  - `lastPointerType: 'mouse' | 'touch' | 'pen' | null`
- **輸出 `DeviceProfile`**：
  1. **`inputProfile: 'fine' | 'touch' | 'hybrid'`**：
     - 具 `(anyFinePointer && (anyCoarsePointer || maxTouchPoints > 0))` -> `'hybrid'`（平板接鍵盤保護殼或觸控筆電）。
     - 僅具 `anyCoarsePointer || maxTouchPoints > 0` -> `'touch'`。
     - 僅具 `anyFinePointer` -> `'fine'`。
     - **無頭／JSDOM 測試環境防退化**：當 `anyFinePointer`、`anyCoarsePointer` 皆為 `false` 且 `maxTouchPoints === 0` 時，依 `viewportWidth < 768` 回退 `'touch'`、否則 `'fine'`。
  2. **`deviceClass: 'phone' | 'tablet' | 'desktop'`**：
     - `inputProfile === 'fine'` -> 恆為 **`'desktop'`**（任何窄／直立電腦視窗絕不誤判為手機）。
     - `inputProfile === 'hybrid'` 且 `!primaryCoarsePointer && primaryHover && screenShortEdge >= 900` -> **`'desktop'`**（觸控筆電）。
     - 其餘觸控／混合裝置依實體短邊判別：`screenShortEdge < 600` -> **`'phone'`**；`screenShortEdge >= 600` -> **`'tablet'`**（精準對應小米 Pad 7 等平板，無論直屏、橫屏或系統分屏）。
  3. **佈局與管線模式（作為全站唯一真理來源，取代散落之 `md:` 顯隱）**：
     - `projectTreeMode: 'docked' | 'overlay-drawer'`：
       - `viewportWidth >= 1200` -> `'docked'`；
       - `viewportWidth < 1200` -> `'overlay-drawer'`（涵蓋手機、平板直／橫屏與電腦窄視窗）。
     - `inspectorMode: 'docked' | 'overlay-drawer' | 'bottom-sheet' | 'compact-landscape'`：
       - `deviceClass === 'desktop'`：`viewportWidth >= 960` -> `'docked'`；`viewportWidth < 960` -> `'overlay-drawer'`（決策 `3.A`）。
       - `deviceClass === 'tablet'`：直屏或窄分屏（`viewportHeight > viewportWidth || viewportWidth < 900`）-> `'bottom-sheet'`（決策 `1.A`）；橫屏寬態（`viewportWidth >= 900 && viewportWidth >= viewportHeight`）-> `'docked'`（決策 `2.A`）。
       - `deviceClass === 'phone'`：橫屏短螢幕（`viewportHeight <= 520 && viewportWidth > viewportHeight`）-> `'compact-landscape'`；其餘 -> `'bottom-sheet'`。
     - `electronicPlotPipeline: 'desktop-resize' | 'mobile-sheet-flip'`：
       - **嚴格等價於 `inspectorMode === 'bottom-sheet' ? 'mobile-sheet-flip' : 'desktop-resize'`**（電腦直立視窗恆走 Pipeline A）。
     - `headerTier: 'compact' | 'medium' | 'wide'`：
       - `< 640px` -> `'compact'`；`640px <= width < 1024px` -> `'medium'`；`>= 1024px` -> `'wide'`。
     - `isCompactAxisBar: boolean`：當主畫布預估寬度偏窄（`inspectorMode === 'bottom-sheet' || inspectorMode === 'compact-landscape' || viewportWidth < 900`）時為 `true`，收合 `CameraControlBar` 晶軸為 `Axes` 展開鈕。
     - `supportsHoverReveal: boolean`：`primaryHover && lastPointerType !== 'touch'`（平板純觸控或最近以手指操作時為 `false`，動作按鈕常駐可見）。
     - `hasAnyFinePointer: boolean`：`anyFinePointer && anyHover`（供 `EditorToolbar` 支援平板外接觸控板顯示左右微捲動箭頭）。
     - `useTouchTargetSizing: boolean`：`deviceClass !== 'desktop' || inputProfile === 'touch'`（手機與平板穩定套用 `>= 36px` 觸控熱區，避免混合輸入頻繁切換造成按鈕尺寸跳動）。

### 2.2 React 響應式 Hook（`src/hooks/useDeviceProfile.ts`）
- 監聽 `window.resize`（以 `requestAnimationFrame` 合併）、`screen.orientation` / `orientationchange`、四組指標媒體查詢（`(any-pointer: fine)`、`(any-hover: hover)`、`(any-pointer: coarse)`、`(pointer: coarse)`、`(hover: hover)`），以及於 `window` 掛載被動捕獲 `pointerdown`（即時更新 `lastPointerType` 並在值未變更時零重渲染）。
- 同步將 `data-device-class`、`data-input-profile` 與 `data-touch-targets` 寫入 `document.documentElement` 供全域 CSS（如滑桿觸控熱區）零 JS 讀取。

### 2.3 底層手勢物理升級（`src/motion/`）
- **`useSwipeDismissDrawer.ts` 支援左右對稱抽屜**：
  - `UseSwipeDismissDrawerOptions` 新增 `side?: 'left' | 'right'`（預設 `'left'`，完全向下相容既有呼叫）。
  - 純數學函式對稱化：`side === 'right'` 時，允許向右拖曳 `dx >= 0`（夾限 `[0, drawerWidth]`）與向左橡皮筋阻尼（`>= -12px`）、右滑距離 `>= 30%` 或速度 `>= +0.45 px/ms` 關閉，並改以右緣 `20px`（`window.innerWidth - 20`）作為系統返回手勢保護帶。
  - 補齊 `tests/motion/useSwipeDismissDrawer.test.ts` 對 `side: 'right'` 的完整案例。
- **`useTactilePress.ts` 雙軸觸控捲動讓步**：
  - 於 `onPointerMove` 觸控未鎖定（`< 70ms`）階段，將原本僅檢查 `Math.abs(e.clientX - gesture.startX) > touchSlop` 升級為雙軸位移檢查（`Math.hypot(dx, dy) > touchSlop`），避免在平板／手機設定面板內的按鈕上開始上下捲動時誤觸 `setPointerCapture` 截斷捲動。

### 2.4 Phase 1 單元測試
- 新增 `tests/hooks/deviceProfile.test.ts` 覆蓋 7 種真實矩陣：
  1. 桌面寬屏（`1920×1080`, `fine`）-> 雙固定、`wide`、Pipeline A。
  2. 電腦窄／直立視窗（`600×1000`, `720×1080`, `fine`）-> 雙覆蓋抽屜、`medium`/`compact`、**嚴格 Pipeline A（絕非 `bottom-sheet`）**。
  3. 小米 Pad 7 直屏（`744×1133`, `touch` / `hybrid`）-> 左覆蓋抽屜、右 `bottom-sheet`、`medium`、Pipeline B、`supportsHoverReveal = false`。
  4. 小米 Pad 7 橫屏（`1133×744`, `touch` / `hybrid`）-> 左覆蓋抽屜、右固定側欄、`wide`、Pipeline A。
  5. 手機直屏（`390×844`, `touch`）-> 左覆蓋抽屜、右 `bottom-sheet`、`compact`、Pipeline B。
  6. 手機橫屏（`844×390`, `touch`）-> 左覆蓋抽屜、右 `compact-landscape`、Pipeline A。
  7. JSDOM 無指標媒體查詢預設環境回退相容性。

---

## 3. Phase 2：多裝置佈局重構、頂部列防溢位與雙管線徹底解耦

**修改範圍**：`src/App.tsx`、`src/components/AppHeader.tsx`、`src/components/ProjectTreeSidebar.tsx`、`src/components/InspectorPanel.tsx`、`src/components/electronic/ElectronicControlPanel.tsx`、`src/components/electronic/ElectronicPlotCanvas.tsx`、`src/i18n/en.ts`、`src/i18n/zh-TW.ts`、`tests/`。

### 3.1 `AppHeader.tsx` 三級響應式防溢位（徹底解決右上角按鈕跑出螢幕）
- 導入 `headerTier`（`'compact' | 'medium' | 'wide'`）、`inspectorMode` 與 `useTouchTargetSizing`，取代容易在中寬度撐爆的 `sm:` / `md:` 硬切：
  - **左側區塊**：允許 `min-w-0 flex-1` 適度收縮（而非無條件 `shrink-0`），僅於 `>= xl`（`1280px`）展開副標與來源檔名；`headerTier === 'medium'` 僅保留專案樹鈕、品牌字標與精簡上下文不撐寬。
  - **中間區塊**：保留 `3D / Band & DOS` 切換器；`crossViewJumpTarget` 僅於 `headerTier === 'wide'` 顯示於頂部列（`compact` 與 `medium` 統一收入 `More` 選單）；`Inspect / Measure` 在 `medium` 僅顯示圖示、在 `wide` 顯示圖示＋文字。
  - **右側區塊**：
    - `Import`、`Export` 主按鈕與 **右上角面板開關鈕（當 `inspectorMode === 'docked' || inspectorMode === 'overlay-drawer'` 時永遠顯示）** 具備最高優先級，嚴禁被推出視口。
    - `headerTier === 'compact' || headerTier === 'medium'` 時，**保留 `More` 選單按鈕**並將低頻項目（`Snapshot`、`Zen`、`Shortcuts`、`Locale`、`Theme`、`crossViewJumpTarget`）收納其中；僅於 `headerTier === 'wide'`（`>= 1024px`）才展開至頂部列。
    - 當 `inspectorMode === 'bottom-sheet' || inspectorMode === 'compact-landscape'` 時，不於頂部列重複顯示桌機版右側欄切換鈕（改由底部抽屜或浮動開啟鈕控制）。

### 3.2 左右側欄與覆蓋抽屜統一架構（`App.tsx`、`ProjectTreeSidebar.tsx`、`InspectorPanel.tsx`、`ElectronicControlPanel.tsx`）
- **統一側欄寬度常數**：定義並統一右側面板寬度為 `344px`（修正原 `App.tsx` `ErrorBoundary` `md:w-[336px]` 與內部 `w-[344px]` 的 `8px` 落差）；左側檔案樹固定寬度為 `268px`、覆蓋抽屜寬度為 `min(84vw, 312px)`；右側覆蓋抽屜（供電腦窄視窗 `< 960px` 使用）寬度為 `min(88vw, 344px)`。
- **徹底移除衝突的 Tailwind `md:hidden` / `hidden md:flex` 顯隱控制**：
  - **`ProjectTreeSidebar.tsx`**：由 `mode: 'docked' | 'overlay-drawer'` 決定呈現為固定左側欄或全高覆蓋式左抽屜（附 `useSwipeDismissDrawer({ side: 'left' })`）。
    - 在平板橫屏（`1133×744`）與直屏（`744×1133`）及電腦窄視窗（`< 1200px`），檔案樹皆為覆蓋式左抽屜，挑完結構或電子群組自動收合，且 `App.tsx` 還原專案快取時**僅於 `projectTreeMode === 'docked'` 才自動展開**（避免平板一進畫面被檔案樹蓋住）。
  - **`InspectorPanel.tsx` 與 `ElectronicControlPanel.tsx`**：由 `inspectorMode: 'docked' | 'overlay-drawer' | 'bottom-sheet' | 'compact-landscape'` 四選一直接渲染，不再依賴 `md:` 切換顯示：
    - `'docked'`：桌面寬屏與平板橫屏固定右側欄（`344px`）。
    - `'overlay-drawer'`：電腦窄／直立視窗（`< 960px`）使用右側滑出覆蓋抽屜（`fixed inset-y-0 right-0 z-50 w-[min(88vw,344px)]`，附 `useSwipeDismissDrawer({ side: 'right' })`、遮罩點擊與 `Escape` 關閉、開啟時與左側覆蓋抽屜互斥），絕不推擠中央畫布也不會切為手機底部抽屜。
    - `'bottom-sheet'`：手機直屏與平板直屏使用既有 `useMagneticSheet` 三段底部磁吸抽屜（畫布 100% 滿寬，徹底解決平板直立左右擠壓）。
    - `'compact-landscape'`：手機短橫屏沿用既有右側停靠抽屜與浮動開啟鈕。
- **`App.tsx` 主容器方向同步**：改由 `inspectorMode === 'bottom-sheet'` 決定直向堆疊或橫向佈局（移除 `md:flex-row` 造成的平板直立橫向錯位），且底部抽屜遮罩僅於 `inspectorMode === 'bottom-sheet'` 掛載。

### 3.3 `ElectronicPlotCanvas.tsx` 嚴格雙管線隔離與平板頂列防折行
- 將 `ElectronicPlotCanvas` 的管線控制來源由寬度假設改為明確的 `plotPipeline: 'desktop-resize' | 'mobile-sheet-flip'`（等價於 `inspectorMode === 'bottom-sheet'`）：
  - **電腦直立視窗（`desktop-resize`）**：零 `pb-12` 底部留白、強制 Pipeline A 即時 `ResizeObserver` 填滿預覽視窗、SVG `transform` 恆為 `'none'`、HUD 常駐不隱藏。
  - **平板／手機直屏（`mobile-sheet-flip`）**：明確保留 `pb-12` 給底部收合列並走 Pipeline B（60fps 磁吸跟手＋定錨 240ms WAAPI FLIP），不受螢幕寬度 `>= 768px` 的 Tailwind `md:pb-0` 誤覆寫。
- **頂部工具列防折行**：
  - 取代原本 `md:flex flex-wrap`（窄寬度會折成 2 行搶圖表高度），改依 `headerTier === 'wide'` 與否切換：寬態維持單行完整工具列；中／窄態（含平板直屏與電腦直立視窗）一律採單行 `h-10` 無捲軸水平微滑緊湊列（保留群組名、帶隙、版面／投影切換與帶隙標註鈕）。

---

## 4. Phase 3：觸控／鍵盤保護殼／觸控筆精修、3D 指標防呆與基準文檔收尾

**修改範圍**：`src/index.css`、`src/components/ProjectTreeSidebar.tsx`、`src/components/WorkspaceTabBar.tsx`、`src/components/CameraControlBar.tsx`、`src/components/EditorToolbar.tsx`、`src/components/electronic/ElectronicControlPanel.tsx`、`src/components/electronic/ElectronicPlotCanvas.tsx`、`src/components/ui/ModalShell.tsx`、`src/renderer/CrystalViewport.ts`、`src/i18n/en.ts`、`src/i18n/zh-TW.ts`、`docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`、`PROJECT_STATE.md`。

### 4.1 觸控與混合輸入熱區及顯隱修正
1. **`ProjectTreeSidebar.tsx` 懸停顯隱修正**：
   - 移除 `md:opacity-0 md:group-hover:opacity-100`，改由 `supportsHoverReveal`（對應真實 `hover: hover` 能力）控制：於純觸控或最近為觸控操作的平板，計算節點的「繪製能帶／DOS」、「釘選基準」、「開新分頁（`+`）」按鈕常駐柔和可見，不再隱形。
   - `useTouchTargetSizing` 為 `true` 時，側欄頂部操作鈕、樹狀列展開鈕與節點動作鈕熱區拉齊至 `>= 36px`（列表列高 `min-h-10`）。
2. **`index.css` 觸控滑桿放大**：
   - 針對 `[data-touch-targets="true"]`（及 `@media (pointer: coarse)`），將 `.instrument-slider` 垂直觸控區擴增並將滑塊圓鈕由 `14px` 放大至 `20px`（保持細軌道視覺，消除拖曳卡手）。
3. **`WorkspaceTabBar.tsx` 預覽分頁單鍵釘選與熱區**：
   - 當分頁處於 `tab.isPreview && tab.isActive` 且有 `onPinTab` 時，除保留 `onDoubleClick` 外，額外顯示一顆俐落的 `Pin` 圖示按鈕（讓平板／手機手指單擊即可將預覽分頁轉正釘選）。
   - `useTouchTargetSizing` 為 `true` 時，分頁列高度維持 `h-10`（不於 `md:` 縮回 `h-9`），關閉／釘選／新增按鈕熱區升級為 `36px`。
4. **`CameraControlBar.tsx` 與 `EditorToolbar.tsx`**：
   - `CameraControlBar` 改依 `isCompactAxisBar`（而非 `md:`）決定展開全部晶軸或收合為 `Axes` 鈕，避免平板直屏或窄畫布溢出；觸控態按鈕拉齊至 `min-h-9 min-w-9`。
   - `EditorToolbar` 改由 `hasAnyFinePointer`（支援 `(any-hover: hover) and (any-pointer: fine)`）決定顯示左右微捲動箭頭，使小米 Pad 7 接上官方鍵盤保護殼觸控板時亦享有流暢水平步進捲動；底部定位與 `pl-28` 依 `inspectorMode === 'bottom-sheet'` 精準對齊，避免平板直立時殘留桌機位移；觸控態按鈕升級為 `min-h-9`。
5. **`ElectronicControlPanel.tsx` 與 `ModalShell.tsx`**：
   - 觸控態放大 `ElectronicControlPanel` 軌域核取方塊外層點擊熱區、原生色票輸入（`h-8 w-9`）與刪除按鈕（`h-9 w-9`）；`ModalShell` 關閉按鈕於觸控態維持 `h-9 w-9`。

### 4.2 `ElectronicPlotCanvas.tsx` 觸控筆／手指區分與十字準線體驗
- **觸控筆（`pen`）精準化**：
  - `pointerType === 'pen'` 移動時（包含懸停未壓下）直接驅動十字準線即時讀數，如同滑鼠般精準；觸控筆長按啟動放大鏡時不套用手指的 `-104px` 大幅上移偏移（改用無遮擋小偏移或直接對齊筆尖上方微距）。
- **手指（`touch`）點擊空白清除十字準線**：
  - 手指點選圖表讀數後保持最後一次十字準線供閱讀 HUD；若手指輕點於繪圖框外空白區（移動 `< 8px`），自動清除當前十字準線回歸乾淨圖表。

### 4.3 `CrystalViewport.ts` 系統手勢多指防呆與動態 DPR 同步
- **多指狀態自我修復**：在 `handlePointerDown` 中，若收到 `event.isPrimary === true` 且 `activePointerIds` 因平板系統手勢（三指截圖、邊緣浮窗拖曳）中斷而殘留過期 ID，自動清空過期指標集合並重置 `gestureHadMultiTouch = false`；同步於 `visibilitychange` 隱藏時清空指標追蹤狀態，杜絕單指拾取卡死。
- **動態 DPR 同步**：於 `handleResize` 中重算並同步 `renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2))`，確保跨不同縮放螢幕拖移視窗或平板系統解析度切換時畫質保持銳利且不超過 `2x` GPU 安全上限。

### 4.4 雙語文案與基準文檔同步（AI Studio 端於 Phase 3 一併完成）
- 補齊 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 新增鍵值（如預覽分頁釘選按鈕無障礙標籤與提示、覆蓋式右側抽屜無障礙標籤等），通過 `tests/i18n/i18n.test.ts`。
- 同步更新 4 份基準文檔：
  - `docs/ARCHITECTURE.md`（補入雙軸 `deviceProfile.ts` / `useDeviceProfile` 與四態 `inspectorMode` / `projectTreeMode` 佈局架構）。
  - `docs/COMPONENTS.md`（更新 `AppHeader` 三級收納、`ProjectTreeSidebar`／`InspectorPanel`／`ElectronicControlPanel` 覆蓋抽屜與底部抽屜分流、以及 `WorkspaceTabBar` 單鍵釘選）。
  - `docs/DECISIONS.md`（新增 ADR：雙軸裝置與輸入能力判別取代 `767px` 單一斷點、中寬度與平板雙側欄空間治理、移除衝突 Tailwind `md:` 顯隱、`hover: hover` 動作按鈕規則與 `pen`/`touch` 互動分離）。
  - `PROJECT_STATE.md`（標記 M10.8 完成、更新版本 `v0.13.0` 與最新測試統計）。

---

## 5. 驗收標準（AI Studio 端執行）
1. **建置與測試**：`npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過，含新增 `tests/hooks/deviceProfile.test.ts`、擴充 `tests/motion/useSwipeDismissDrawer.test.ts`、`tests/i18n/i18n.test.ts` 及全部既有測試。
2. **靜態紅線掃描**：`docs/DESIGN_SYSTEM.md` 全部 6 項掃描皆為 **0 筆命中**。
3. **唯讀邊界驗證**：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/analysis/`、`src/project/` 與 `package.json` 全數零異動。
4. **多裝置實機與視口矩陣驗證（Light / Dark 雙主題）**：
   - **小米 Pad 7 直屏模擬（`744×1133`，`pointer: coarse`）**：頂部列零溢位（無按鈕跑出螢幕）、左側檔案樹為覆蓋左抽屜（可左滑關閉）、右側面板為底部三段磁吸抽屜、中央 3D 與 Band+DOS 畫布 100% 滿寬無擠壓錯位、檔案樹動作鈕可見且可點擊。
   - **小米 Pad 7 橫屏模擬（`1133×744`，`pointer: coarse` 與 `hybrid`）**：左側檔案樹為覆蓋左抽屜、右側設置面板為固定側欄（`344px`）、中央畫布充裕、頂部列單行不溢位、電子圖表走 Pipeline A 即時縮放。
   - **電腦直立窄視窗（`600×1000` / `720×1080`，`pointer: fine`）**：絕不出現手機底部抽屜；點擊右上角按鈕以右側覆蓋抽屜開合設置面板（可右滑或點遮罩關閉）、開左抽屜與右抽屜互斥；電子圖表嚴格走 Pipeline A（無 WAAPI FLIP、無多餘 `48px` 底部留白）。
   - **手機直屏（`390×844`）與桌機寬屏（`1280×720`）**：確認既有 M8.5–M10.7 全部動效與雙固定側欄行為零回歸。
