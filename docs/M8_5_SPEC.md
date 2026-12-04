# CellStudio — M8.5 物理交互與微動效規格書（Tactile Motion & Fluid Transitions）

## 1. 里程碑目標與嚴格邊界
- **M8.5 目標**：將 6 組物理驅動的交互動效系統性導入 CellStudio 全站控制原語、彈窗容器、主題切換、多晶體分頁列與行動端三段式抽屜，顯著提升手機與桌面端的觸控回饋感與空間連續性。
- **納入技能範圍（第一梯隊）**：
  1. `liquid-tab-indicator`（液態分段指示器）
  2. `slide-out-cancel-tactile`（按鈕按壓下沉與滑出取消）
  3. `radial-theme-transition`（觸控點圓形擴散主題切換）
  4. `scoped-modal-transition`（局部作用域模態入退場與焦點陷阱）
  5. `ime-anchored-scoped-modal`（行動端軟鍵盤高度記憶首幀定錨）
  6. `expanding-tag-selection`（多晶體分頁擠開重排與尾端漸層淡出）
  7. `magnetic-attraction`（行動端三段式抽屜跟手磁吸吸附）
  - *備註*：`hold-to-delete-perimeter-ring` 屬第二梯隊，本階段不實作。
- **不可違反的架構鐵律**：
  1. **零新增 npm 套件**：維持既有 `package.json`，不引入 `framer-motion` 或其他動畫庫。
  2. **核心、領域與 WebGL 層嚴格唯讀**：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/`、`src/renderer/` **全數禁止修改**。
  3. **零 React Re-render 動畫管線**：所有連續物理動畫（彈簧、拖曳跟手、進度插值）皆由 `src/motion/` 以 `requestAnimationFrame` 直接操作 DOM `ref` 之 GPU 合成屬性（`transform`、`opacity`、`clip-path`），動畫進行中嚴禁呼叫 `setState`。
  4. **設計系統與 i18n 紅線（依 `docs/DESIGN_SYSTEM.md`）**：
     - 零 `transition-all` / `transition: all`；零 `< 13px` 文字；零硬編碼 `slate/sky/emerald`；零 em-dash (`—`) 與帶空白 en-dash (` – `)；維持 `ImportModal` 無 `accept=`。
     - 每個動效皆須實作 `prefers-reduced-motion: reduce` 降級路徑。
     - 若有新增無障礙文案或鍵值，同步更新 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 並通過 `tests/i18n/i18n.test.ts`。
- **分階段單一區塊集中實作（Phase 1 → Phase 2 → Phase 3）**：
  - 每階段先進入 **Plan Mode**，由 AI Studio 完成驗證與靜態掃描後再白名單回流本地提交。

---

## 2. Phase 1：物理動效核心引擎與基礎原語（`src/motion/` + `Button` + `SegmentedControl` + `InspectorPanel` Tabs）

### 2.1 新增無頭物理引擎與 Hooks（`src/motion/`）
建立獨立於業務與 3D 渲染的動效層（僅依賴瀏覽器 Web API 與 React，零領域耦合）：
1. **`src/motion/spring.ts`**（純 TS，零 DOM / React 依賴）：
   - `SpringConfig { dampingRatio: number; stiffness: number; threshold?: number }`
   - 實作標準二階阻尼彈簧積分器 `stepSpring(state, target, config, dt)`（限制單步 `dt <= 1/30` 並拆分子步防止分頁休眠後發散），支援飛行中切換目標並保留瞬時速度 `velocity`。
   - 實作純數學工具函式：
     - `computeSlideOutPressStrength(localX, localY, width, height, cancelRadius = 44): number`：
       邊界內回傳 `1`；邊界外計算超距 `dist = hypot(dx, dy)`，回傳 `Math.pow(clamp(1 - dist / cancelRadius, 0, 1), 1.35)`（`cancelRadius <= 0.5` 時回 `0`）。
     - `computeRadialMaxRadius(x, y, width, height): number`：`Math.hypot(Math.max(x, width - x), Math.max(y, height - y))`。
     - `resolveMagneticSnap1D(pointerPos, anchors, activeId, enterRadius, exitRadius)`: 單軸遲滯磁吸純函式（供 Phase 3 抽屜複用，先於核心層納入單元測試）。
2. **`src/motion/reducedMotion.ts`**：
   - 訂閱 `window.matchMedia('(prefers-reduced-motion: reduce)')`，提供 `getPrefersReducedMotion()` 與 `useReducedMotion()` Hook。
3. **`src/motion/useTactilePress.ts`**（對應 `slide-out-cancel-tactile`）：
   - 物理參數：
     - 縮放 `sinkScale = 0.94`、下沉 `sinkTranslateY = 1.5`（px）、暗化遮罩 `maxDeepenAlpha`（淺色 `0.14`、深色 `0.24`，可由呼叫端覆寫，例如分段器傳 `sinkScale: 1, sinkTranslateY: 0, maxDeepenAlpha: 0.08`）。
     - 按下彈簧 `ζ = 0.85, k = 920, threshold = 0.002`；放開／取消回彈 `ζ = 0.82, k = 620, threshold = 0.002`；滑回內部恢復 `ζ = 0.85, k = 880, threshold = 0.002`。
     - 手勢鎖定：`HOLD_LOCK_DELAY_MS = 70`；若 70ms 內水平位移超過 `touchSlop`（`8px`）則不鎖定、交還父層橫向捲動（保護 `WorkspaceTabBar` 與 `EditorToolbar` 橫滑）。
     - 滑出安全半徑：`44px`；滑出邊界期間停用彈簧改為 1:1 跟隨 `computeSlideOutPressStrength(...)`；滑出邊界後放開取消點擊（攔截並抑制 `onClick` 觸發）。
   - 渲染管線：透過 `ref` 直接寫入 `transform: translate3d(0, ${y}px, 0) scale(${s})` 與暗化 CSS 變數 `--tactile-dim-alpha`，動畫期間 **0 次 React re-render**。 - ReducedMotion：關閉縮放與位移，直接 `snap` 暗化回饋（界內 `1`、界外 `0`）。 4. **`src/motion/useLiquidIndicator.ts`**（對應 `liquid-tab-indicator`）： - 物理參數： - 雙邊緣狀態：`leadingEdge`（左緣 px）與 `trailingEdge`（右緣 px）。 - `fastSpring`：`ζ = 0.82, k = 550, threshold = 0.5`；`slowSpring`：`ζ = 0.88, k = 380, threshold = 0.5`。 - 方向判定：`movingRight = targetCenter >= currentCenter`。右移時 `leading` 用 slow、`trailing` 用 fast（右緣先衝、左緣拖尾拉伸後收攏）；左移對稱互換。 - 首次量測、僅容器尺寸變化（`ResizeObserver`）或 `ReducedMotion` 啟用時直接 `snap`，不播動畫；連點中斷時直接更新目標保留飛行速度。 - 渲染管線：每幀直接更新指示器 DOM 節點 `transform: translate3d(left, 0, 0)` 與 `width`（寬度 `<= 0.5px` 隱藏），並同步寫入上層反色文字容器之 `clip-path: inset(0 ${rightInset}px 0 ${leftInset}px round${radius}px)`。

### 2.2 套用目標元件（Phase 1 限定範圍）
- **`src/components/ui/Button.tsx`**：
  - 整合 `useTactilePress`（支援可選 `disableTactile` 屬性）；`disabled` 時停用；保留原鍵盤 `Enter` / `Space` 操作與高對比 `focus-visible` 外環。
  - 利用元素內建 `::after` 偽元素讀取 `--tactile-dim-alpha` 繪製暗化遮罩，不增加額外 DOM 節點。
- **`src/components/ui/SegmentedControl.tsx`**：
  - 導入 `useLiquidIndicator` 取代原本純靜態切換背景。
  - 實作雙層文字像素級反色裁切：底層為可互動未選中選項列（保留 `role="radiogroup"`、`role="radio"` 與方向鍵導覽），上層疊加 `aria-hidden="true" pointer-events-none` 的選中色文字列，透過 `clip-path` 與液態指示膠囊像素級同步裁切。
  - 每段套用 `useTactilePress({ sinkScale: 1, sinkTranslateY: 0, maxDeepenAlpha: 0.08 })`：僅輕微壓暗 8% 且支援滑出取消，不縮放文字。
- **`src/components/InspectorPanel.tsx`**（僅限頂部 `Inspect / Display / Symmetry` 分頁列）：
  - 以 `useLiquidIndicator` 驅動底部 `2px` 強調色指示條，使三分頁切換具備拉伸收攏的液態滑動感；本階段不動抽屜高度與手勢（留待 Phase 3）。
- **新增 `src/motion/index.ts`** 與單元測試 **`tests/motion/spring.test.ts`**（覆蓋彈簧收斂、中斷速度延續、滑出衰減曲線邊界值、圓形半徑計算、單軸磁吸遲滯雙閾值）。

---

## 3. Phase 2：圓形主題切換與彈窗／鍵盤定錨動效（`RadialTheme` + `ModalShell` + Popovers）

### 3.1 多波／防抖圓形擴散主題切換（對應 `radial-theme-transition`）
- **新增 `src/motion/radialThemeTransition.ts`**：
  - 介面：`triggerRadialThemeTransition(origin: { x: number; y: number } | null, commitTheme: () => void, options?: { durationMs?: number })`。
  - 圓心計算：取觸控／點擊按鈕之 `(clientX, clientY)`；若座標超出視口或來自鍵盤觸發（`origin === null`），退回畫面中心 `(innerWidth / 2, innerHeight / 2)`。
  - 最大半徑：`R = computeRadialMaxRadius(x, y, innerWidth, innerHeight)`。
  - 時長與曲線：預設 `400ms`（夾在 `200..700ms`），`ease-out`（`cubic-bezier(0, 0, 0.2, 1)`）。
  - **Web 原生實作與 WebGL 同步策略**：
    - 具備 `document.startViewTransition` 且非 `ReducedMotion` 時：
      1. 內建防抖鎖（進行中的轉場若遭快速連點，透過 `activeTransition.skipTransition()` 安全收尾再開新波，不閃爍、不卡死）。
      2. 在 `document.documentElement` 加上 `data-theme-transitioning="true"`（於 `src/index.css` 內將子元件背景／文字過渡暫時設為 `0ms`，對應原 SKILL 的 `LocalThemeTransitioning` 凍結規則）。
      3. 於 `startViewTransition(async () => { flushSync(commitTheme); await nextAnimationFrame(); })` 內同步提交 React 主題狀態並等待一幀，確保 Three.js `CrystalViewport` 在瀏覽器擷取新快照前完成背景色切換，**無須修改 `src/renderer/`**。
      4. 於 `transition.ready` 使用 Web Animations API 驅動 `::view-transition-new(root)` 的 `clipPath`：`circle(0px at Xpx Ypx)` $\rightarrow$ `circle(Rpx at Xpx Ypx)`，頁面尺寸零縮放。
      5. `transition.finished` 清除 `data-theme-transitioning`。
    - 降級：`ReducedMotion` 或不支援 View Transitions API 之瀏覽器直接呼叫 `commitTheme()` 瞬時切換。
- **接線點**：
  - `src/index.css`：新增 `::view-transition-old(root)`、`::view-transition-new(root)`（`animation: none; mix-blend-mode: normal`）與 `[data-theme-transitioning="true"] *` 凍結色票過渡規則。
  - `src/App.tsx`、`src/components/AppHeader.tsx`（含桌面主題鈕與行動端 `More` 選單內主題鈕）、`src/components/ControlPanel.tsx`（`Canvas theme` 分段切換）：點擊時傳遞指標座標給主題切換回呼。

### 3.2 模態入退場與行動端鍵盤首幀定錨（對應 `scoped-modal-transition` + `ime-anchored-scoped-modal`）
- **新增 `src/motion/useImeAnchor.ts`**（Web `window.visualViewport` 轉譯）：
  - 跨會話於模組層保存 `rememberedImeHeightPx`（行動觸控裝置預設 `300`，桌面非觸控預設 `0`）。
  - 監聽 `window.visualViewport` 的 `resize` 計算 `imeExtra = Math.max(0, window.innerHeight - visualViewport.height - visualViewport.offsetTop)`；當 `imeExtra > 120` 且穩定 `180ms` 後更新 `rememberedImeHeightPx`（避開系統鍵盤滑出半截值）。
  - 偵測手動收起鍵盤（曾經超過 `40px` 後降回低於峰值 `12px` 以上）並記錄最後收鍵盤時間戳 `lastImeDismissTime`（供 `280ms` 保護窗判定）。
- **新增 `src/motion/useModalMotion.ts`**：
  - 透過 `isRendered` 狀態保留退場播放期間的掛載生命週期（動畫完成後才卸載 DOM）。
  - **非對稱進退場時序（僅動畫 `opacity` 與 `transform`）**：
    - 一般模態（`isTextInput = false`）：Scrim 進場 `180ms` linear（`rgba(7, 8, 10, 0.58)`）；Panel 進場 `220ms` `cubic-bezier(0.2, 0.8, 0.2, 1)`，由 `opacity: 0, translateY(8px), scale(0.98)` 至最終態。
    - 輸入型模態（`isTextInput = true`，如 `AddAtomModal`、`ImportModal`、`SupercellModal`、`SlabBuilderModal`、`BatchSelectModal`）：Scrim 進場 `200ms` linear；Panel 進場 `250ms` `cubic-bezier(0.2, 0.8, 0.2, 1)`，由 `opacity: 0, translateY(20px), scale(0.92)` 至最終態。
    - 統一退場：Scrim 與 Panel 皆為 **`150ms`** 精準反向退場後卸載。
  - **IME 首幀定錨（僅行動觸控裝置且 `isTextInput = true`）**：
    - 開啟首幀以 `anchor = Math.max(rememberedImeHeightPx, currentImeExtra)` 直接透過 `transform: translateY(...)` 預留鍵盤上方可視空間，避免鍵盤升起時面板二次跳動；若實際鍵盤高於記憶值或鍵盤收起，以 `220ms cubic-bezier(0.4, 0, 0.2, 1)` 平滑調整位移。
  - **遮罩防誤關與邊緣返回保護**：
    - 忽略距視口左右邊緣 `< 28px` 之觸控點（不攔截 Android / iOS 系統側滑返回手勢）。
    - 點擊遮罩或按 `Escape` 時，若偵測到行動端軟鍵盤開啟、有輸入框聚焦或 `280ms` 內剛收鍵盤，優先 `blur()` 收起鍵盤；再次點擊才關閉彈窗。
  - **無障礙焦點陷阱（Focus Trap）**：
    - 實作完整 `Tab` / `Shift+Tab` 焦點循環鎖定於彈窗內部；關閉時精準還原焦點至觸發開啟前的原元件。
    - `ReducedMotion`：進退場時長壓縮為瞬時（`<= 1ms`）直接顯示／卸載，不播縮放與位移。
- **套用目標元件（Phase 2 限定範圍）**：
  - **`src/components/ui/ModalShell.tsx`**：整合 `useModalMotion` + `useImeAnchor` + Focus Trap，新增可選 `isTextInput?: boolean` 屬性。
  - **`src/components/ImportModal.tsx`、`AddAtomModal.tsx`、`SupercellModal.tsx`、`SlabBuilderModal.tsx`、`BatchSelectModal.tsx`**：於呼叫 `ModalShell` 處標記 `isTextInput`（不改業務邏輯）。
  - **`src/components/HitDisambiguationMenu.tsx`** 與 **`src/components/AppHeader.tsx`**（行動端 `More` 彈出選單）：套用 `scoped-modal-transition` 的非對稱進退場（`220ms` 進 / `150ms` 出、`translateY(8px)` + `scale(0.98)` + `opacity`），純合成層不重排。

---

## 4. Phase 3：多晶體分頁擠開重排、抽屜磁吸與全站觸控收尾（`WorkspaceTabBar` + `InspectorPanel` + Toolbars）

### 4.1 多晶體分頁擠開與重排補償（對應 `expanding-tag-selection`）
- **新增 `src/motion/useExpandingTabs.ts`** 並套用至 **`src/components/WorkspaceTabBar.tsx`**：
  - **選中擴張與鄰居讓位**：
    - 選中分頁以平滑插值強調（`scale` `1.0` $\rightarrow$ `1.05` 適配精密儀器 `h-9/h-10` 緊湊高度避免垂直裁切，並對鄰居加上左右各 `4px` 額外邊距、`z-index` 提升壓過鄰居）。
  - **列表增刪重排補償（FLIP 彈簧）**：
    - 僅在分頁**新增、複製或關閉導致數量／順序改變**時，記錄變動前後各分頁的 `offsetLeft` 差值（夾在 `±420px`），以 `spring(dampingRatio = 0.78, stiffness = 460)` 透過 `ref` 直接驅動 `transform: translate3d(dx, 0, 0)` 平滑歸位，消除關閉分頁時其他分頁瞬間跳格。
  - **選中分頁平滑捲入視野**：
    - 切換或新增分頁時，若目標分頁超出左右可視區（預留 `28px` 邊距），以 `spring(dampingRatio = 0.88, stiffness = 360)` 逐幀驅動 `scrollLeft`；`ReducedMotion` 下直接跳轉 `scrollLeft`。
  - **尾端漸層淡出遮罩（對應 Compose `DstIn` 32dp）**：
    - 監聽分頁列捲動狀態，當右側仍有可捲動內容（`scrollLeft + clientWidth < scrollWidth - 2`）時，動態套用 CSS `mask-image: linear-gradient(to right, #000 calc(100% - 32px), transparent 100%)`；滑到底自動解除，左側同理（若已右捲可套用對稱漸層）。
  - **觸控回饋**：每個分頁與 `+` / `Duplicate` / `×` 按鈕接入 `useTactilePress`（並保留 `70ms` 水平滑動讓步，避免影響橫向滑動分頁列）。

### 4.2 行動端三段式抽屜跟手磁吸（對應 `magnetic-attraction`）
- **新增 `src/motion/useMagneticSheet.ts`** 並套用至 **`src/components/InspectorPanel.tsx`**：
  - **三個磁吸錨點（1D 垂直高度軸）**：
    - `collapsed`（底部摘要列高度 `48px`）、`half`（`min(40dvh, 340px)`）、`full`（`78dvh`）。
  - **跟手拖曳與遲滯磁吸物理**：
    - 拖曳抽屜頂部把手時，不改 React 狀態，僅透過 `ref` 與 `requestAnimationFrame` 即時驅動抽屜位移／視覺預覽高度。
    - 套用 `magnetic-attraction` 遲滯雙閾值：`enterRadius = 72px`、`exitRadius = 90px`（`1.25×`），競爭目標切換閾值 `0.85×`，磁吸權重 `weight = clamp(1 - d / enterRadius, 0, 1)^1.6`。
    - 混合目標座標 `blended = lerp(pointerHeight, anchorHeight, weight)`，以阻尼彈簧 `ζ = 0.85, k = 520, threshold = 0.5` 追隨，創造靠近段位時的細膩吸附手感。
  - **鬆手提交與 3D 視口無抖動重框**：
    - 放手時依 `weight >= 0.35` 或快速滑動速度（`velocity` 門檻）決定最終段位，先完成磁吸回彈後**一次性提交 React `sheetSnap` 狀態**；因此上方 3D 視口的 `ResizeObserver` 僅在段位定錨時觸發重框，徹底避免拖曳途中每幀重算 WebGL 解析度造成手機掉幀。
  - **無障礙與降級**：
    - `ReducedMotion`：停用阻尼彈簧追隨，拖曳與鬆手直接 `snap` 至目標段位。
    - 完整保留把手列右側的明確按鈕（半高／展開／收合）與橫屏側欄自動切換守衛（`< 768px` 且 `max-height: 520px`）。

### 4.3 全站剩餘互動控制與基準文檔同步
- **`src/components/CameraControlBar.tsx`**（晶軸 `a, b, c, a*, b*, c*` 按鈕）與 **`src/components/EditorToolbar.tsx`**（底部浮動工具塢）：確認全數按鈕享有一致的 `useTactilePress` 觸控微沉與滑出取消，且橫滑工具塢不被手勢鎖定干擾。
- **基準文檔同步**：
  - 更新 `docs/ARCHITECTURE.md`（補入 `src/motion/` 分層依賴與零 Re-render 契約）。
  - 更新 `docs/DESIGN_SYSTEM.md`（補入物理彈簧常數表與 View Transitions 規則）。
  - 更新 `PROJECT_STATE.md`。

---

## 5. 驗收標準（AI Studio 端執行）
1. **建置與測試**：`npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過，包含新增 `tests/motion/spring.test.ts` 與全部既有測試（含 `workspaceTabs.test.ts`、`i18n.test.ts`）。
2. **靜態紅線掃描**：`docs/DESIGN_SYSTEM.md` 第 3 節全部 6 項掃描皆為 **0 筆命中**。
3. **隔離驗證**：`git diff v0.8.0 -- src/core src/editor src/io src/symmetry src/viewer` 無任何變更；`src/renderer/` 相較 M8 Phase 3 無任何變更。
4. **互動與降級檢查**：
   - `SegmentedControl` 與 `InspectorPanel` 三分頁切換呈現液態前後緣拉伸與文字反色裁切；快速連點流暢無跳動。
   - 手機 `390×844` 按住按鈕滑出超過 `44px` 放開確認取消觸發；橫向滑動 `WorkspaceTabBar` 與底部 `EditorToolbar` 不被誤鎖定。
   - 點擊主題切換鈕從按鈕位置圓形擴散切換雙主題，Three.js 畫布同步變色無閃爍。
   - 開啟 `AddAtomModal` / `ImportModal` 確認 `220ms/250ms` 進場與 `150ms` 退場、Tab 焦點鎖定與關閉還原焦點。
   - 新增／關閉多個晶體分頁時鄰近分頁彈簧滑順補位，溢出右側出現 `32px` 漸層淡出。
   - 手機拖曳底部抽屜把手感受三段磁吸回彈，鬆手後 3D 視口平順重框不掉幀。
   - 開啟系統／DevTools `prefers-reduced-motion: reduce` 後，上述全部動效均正確降級為瞬時切換。
