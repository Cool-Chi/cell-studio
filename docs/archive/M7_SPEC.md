# CellStudio — M7 前端設計系統與架構重構規格書（Design System & UI Architecture Overhaul）

## 1. 里程碑目標與嚴格邊界
- **M7 目標**：在 M1–M6 全部核心與進階功能穩定通過驗收（`v0.6.0`、21 個測試檔、179 個案例全數通過）的基礎上，完成兩大工程與設計任務：
  1. **架構瘦身與狀態解耦**：將目前達 `63.4 KB` 的 `src/App.tsx` 拆解為職責單一的自訂 Hooks（`src/hooks/`），並建立統一的基礎 UI 原語層（`src/components/ui/`），消除 18 個元件間重複的樣式與互動邏輯，同時完整保留既有分層 `useMemo` 效能隔離邊界。
  2. **全面導入 `gemini-frontend-design` 設計系統**：重構全站 18 個 UI 元件與主工作區，建立專為晶體光學與計算材料儀器量身打造的視覺語言、雙主題色票、嚴格字體與 3 級字號紀律、零裝飾雜訊版面與校準動效，達成桌面與行動雙端高精細度產品品質。
- **本階段不可違反的架構鐵律**：
  1. **無頭與領域層零修改**：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/` **嚴禁修改任何邏輯或公開簽章**。
  2. **零新增 npm 依賴**：維持既有 `package.json`（React 19、Tailwind CSS v4、`lucide-react`、Three.js、Vite 6、Vitest 3），不引入任何第三方 UI 元件庫或動畫套件。
  3. **既有功能與保護機制 100% 無回歸**：
     - `ImportModal` 檔案選擇器維持**無 `accept` 屬性限制**（確保 Android / iOS 可選取無副檔名 `POSCAR` / `CONTCAR`）。
     - `ExportModal` 維持置頂 POTCAR 順序異動警示、四格式分頁與無副檔名 `application/octet-stream` Unix `LF` 下載。
     - `App.tsx` / `useEditorSession` 維持 `isDirty` 未存檔防護、`beforeunload` 攔截、`> 2000` 原子自動降載提示、`pendingCameraStateRef` 視角還原不被 `resetView()` 覆蓋、以及 `AtomSite.id` 向量場生命週期清理。
     - `SnapshotModal` 維持 `<= 1280px` 輕量預覽與 `Preview outdated` 提示。
     - 所有 179 個既有自動化測試必須維持 100% 通過。
- **僅允許的渲染層微調**：僅允許同步更新 `src/renderer/CrystalViewport.ts` 與 `src/renderer/AxisGizmo.ts` 內的 Light／Dark 畫布背景常數色值，使 WebGL 畫布與 M7 新雙主題表面無縫融合；禁止改動渲染演算法、拾取與截圖管線。
- **AI Studio 分階段執行規範**：
  - 本階段拆分為 **Phase 0（本機設計 Token 與字體配置）→ Phase 1（`App.tsx` Hooks 拆解 + `src/components/ui/` 原語建立 + 渲染器背景色同步）→ Phase 2A（工作區骨架與所有檢視／控制面板重構）→ Phase 2B（全 7 個 Modal 重構 + 靜態規範掃描 + 雙端實機視覺審查）**。
  - 每一階段進入實作前皆須先在 **Plan Mode** 確認變更清單，每階段白名單回流後皆須通過 `npm.cmd run check`（`tsc --noEmit && vitest run && vite build`）。

---

## 2. 設計系統規格（對齊 `gemini-frontend-design`）

### 2.1 視覺方向：Optical Crystallography / Precision Instrument
明確摒棄通用「暖米白＋鐵鏽紅」與現行通用「藍灰 `slate`＋`sky`」套版，改採受晶體光學顯微鏡與精密實驗儀器啟發的冷冽建築級雙主題色票，確保所有文字與控制項皆符合 **WCAG AA（$\ge 4.5:1$）** 對比度：

| 語意 Token（CSS 變數） | Light（Gallery Porcelain） | Dark（Obsidian Instrument） | 用途與對比說明 |
|---|---|---|---|
| `--color-canvas` | `#F5F7FA` | `#0B0D10` | 3D WebGL 畫布與頁面底色（同步至 `CrystalViewport` 與 `theme-color`） |
| `--color-surface` | `#FFFFFF` | `#12161B` | 頂部導覽列、右側欄、行動抽屜、Modal 主表面 |
| `--color-surface-subtle` | `#EEF1F6` | `#191F26` | 區段微調底色、SegmentedControl 軌道、輸入框底色 |
| `--color-surface-hover` | `#E4E9F1` | `#222A33` | 次要與無框控制項懸停回饋 |
| `--color-border` | `#D7DEE8` | `#262F3A` | 1px 結構髮絲分隔線與輸入框邊框 |
| `--color-border-strong` | `#B8C3D4` | `#394656` | 互動元素懸停邊框與聚焦參考 |
| `--color-text` | `#0F1722` | `#F1F5F9` | 主文字（對比度 $> 13:1$） |
| `--color-text-muted` | `#4A5668` | `#94A3B8` | 次要說明、欄位標籤與數據單位（對比度 $\ge 5.2:1$） |
| `--color-accent` | `#1D4ED8` | `#3B82F6` | **全站唯一主強調色（Mineral Cobalt）**，限用於單一主 CTA、啟用分頁與焦點環 |
| `--color-accent-hover` | `#1E40AF` | `#2563EB` | 主強調色懸停狀態 |
| `--color-accent-subtle` | `#E8F0FE` | `#172544` | 啟用狀態淡底提示 |
| `--color-accent-text` | `#FFFFFF` | `#FFFFFF` | 主強調色按鈕文字（對比度 $\ge 4.5:1$） |
| `--color-warning` | `#B45309` | `#F59E0B` | **僅限真實語意狀態**：`Modified`、POTCAR 異動警示、Measure 量測模式、大超胞提示 |
| `--color-warning-subtle` | `#FEF3C7` | `#2B1E08` | 警示橫幅淡底 |
| `--color-danger` | `#BE123C` | `#F43F5E` | **僅限破壞性／錯誤狀態**：刪除動作、解析錯誤、操作失敗 |
| `--color-danger-subtle` | `#FFE4E6` | `#2E1018` | 錯誤橫幅淡底 |
| `--color-success` | `#047857` | `#10B981` | **僅限成功回饋**：剪貼簿複製成功、存檔／匯出完成通知 |

- **單一主強調色紀律**：移除現行工具列中 `Import`（天藍）與 `Export POSCAR`（翠綠）雙強色按鈕互相競爭的作法。每個導覽列、面板區段與 Modal 內**最多僅保留 1 個 `variant="primary"` 主 CTA 按鈕**（頂部欄以 `Export` 為主 CTA，`Import` 採簡潔次要按鈕）。

### 2.2 字體與 3 級字號紀律（嚴格執行）
1. **最多 2 套字體**（透過 `index.html` `<link rel="preconnect">` 載入，並配置優雅系統字體退回以確保 PWA 離線可用）：
   - **主介面無襯線字體（`--font-sans`）**：`"IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`。
   - **原始碼／矩陣等寬字體（`--font-mono`）**：`"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`。
   - **數字排版規則**：所有一般介面數字（晶格參數 $a, b, c, \alpha, \beta, \gamma$、體積、原子數、鍵長、鍵角、畸變指數、滑桿數值、Wyckoff 多重度）一律使用 **`--font-sans` 搭配 `font-variant-numeric: tabular-nums`**；**`--font-mono` 僅限用於**原始文字檔案預覽／貼上框（`POSCAR` / `CIF` / `XYZ` / `MAGMOM` / `.cellstudio.json`）與 $3 \times 3$ 矩陣輸入格。
2. **嚴格 3 級內文字號與 `13px` 硬下限**：
   - `--text-heading`: `1rem`（`16px`，`line-height: 1.35`，`letter-spacing: -0.015em`）— Modal 標題、結構化學式主標題 `<h2>`。
   - `--text-body`: `0.875rem`（`14px`，`line-height: 1.5`）— 內文、段落、清單、主要按鈕、輸入框、分頁標籤、檢視列。
   - `--text-sm`: `0.8125rem`（`13px`，`line-height: 1.4`）— 欄位標籤、次要說明、工具列操作項、表格表頭、3D 量測覆蓋標籤。
   - **豁免項目**：頂部導覽品牌字標 `CellStudio` 設定為 `1.125rem`（`18px`、`font-semibold`、`letter-spacing: -0.03em`），使其在單行導覽中具備明確視覺主導性。
   - **強制清零**：**全站禁止出現任何 `< 13px`（`0.8125rem`）文字**——全面清除既有程式碼中的所有 `text-[10px]`、`text-[11px]` 與 `text-xs`（`12px`）。
3. **Sentence case 與文案紀律**：
   - 全站標題、按鈕、分頁、欄位標籤與表頭全面改採 **Sentence case**（僅保留專有名詞與標準縮寫，如 `CellStudio`、`VASP`、`POSCAR`、`CONTCAR`、`CIF`、`XYZ`、`PBC`、`MAGMOM`、`PNG`、`Wyckoff`、`Å`、`CN`、`Δd`、`(hkl)`）。
   - **禁止**加寬字距之 `ALL CAPS` 微標籤（如 `tracking-wider uppercase`）。
   - **全面禁止**在任何 HTML、JSX 或 TS 產生的 UI 文案中出現全形／半形破折號 **em-dash (`—`)** 與 **帶空白 en-dash (` – `)**（包含 `index.html` 的 `<title>` 須改為 `CellStudio | VASP Crystal Editor`；範圍或化學鍵對改用緊湊連字號如 `Pb-Br`、`P1-P2` 或斜線 `/`）。

### 2.3 空間佈局與工作區結構
1. **開屏即工作區**：零行銷 Hero 橫幅；啟動直接呈現佔據螢幕絕大部分面積的即時 3D 晶體視口。
2. **單行精簡桌面導覽列（`h-13` / `52px`）**：
   - **移除現行兩列式頂部工具欄**（不再於 Header 下方疊加第二條全寬 `EditorToolbar`），最大化 3D 畫布垂直視野。
   - 頂部單行導覽包含：
     - 左側：`CellStudio` 品牌字標（`18px`）+ 純排版呈現之結構公式與檔名（`CsPbBr₃ · POSCAR`，**禁止使用裝飾性灰色膠囊底框**）+ 僅在 `isDirty === true` 時顯示的語意 `Modified` 狀態字樣。
     - 中央：連接式分段切換器 `SegmentedControl`（`Inspect` / `Measure`）。
     - 右側：`Import`（次要按鈕）、`Snapshot`（次要按鈕）、`Export`（頂部唯一 `primary` 主 CTA 按鈕）、主題切換圖示鈕、桌面右側欄收合圖示鈕。
3. **視口內精密浮動工具塢（Canvas Instrument Dock）**：
   - **左上角浮動相機控制條**：連接式 `Ortho` / `Persp` 分段切換器 + 緊湊晶軸對齊控制（`a, b, c, a*, b*, c*`）+ 重設視角按鈕；於 `< lg` 窄螢幕時自動維持精簡不折行。
   - **底部置中統一編輯工具塢（桌面 `bottom-4`；行動 `< md` 貼齊收合抽屜上方 `bottom-13`）**：
     - 單一連續儀器浮動表面（取代 11 個分散有框按鈕牆），以 `1px` 細線區隔三組無框幽靈控制項：歷史（`Undo` / `Redo` / `Reset`）、選取（`Multi-select` 開關 / `Batch select`）、建模（`Supercell` / `Slab` / `Add atom` / `Wrap [0,1)`）。
     - **上下文自動切換**：當 `selectedAtomIds.size > 0 && interactionMode === 'inspect'` 時，此同一浮動工具塢直接切換為 **Selection Action Bar**（顯示純文字計數 `N selected`、快速元素置換、自訂輸入、`Select equivalent`、`Insert midpoint`、`Delete`、`Done`），徹底避免桌面與行動端出現雙層重疊浮動列。
4. **右側檢視面板（桌面寬度擴展至 `w-[344px]` 以從容容納 `13px`/`14px` 排版）與行動底部抽屜**：
   - 頂部三格等寬分頁：`Inspect`、`Display`、`Symmetry`。
   - **嚴禁卡片內嵌卡片（Zero Nested Card-in-Card）**：檢視面板與各 Modal 內部一律透過充足留白、**`1px` 髮絲水平分隔線**與局部無框微底色區（`bg-[var(--color-surface-subtle)]`）組織資訊，拆除現行 `InspectorPanel`、`ControlPanel`、`PolyhedraSection`、`LatticePlaneSection`、`VectorOverlaySection`、`AtomEditSection`、`SymmetryPanel` 內部的多層圓角邊框盒。

### 2.4 反模式強制清零與校準動效
- **零裝飾性雜訊**：
  - 區段直接以 `<h2>` / `<h3>` 開頭，**禁止**任何標題上方眉標（eyebrow / kicker）。
  - **禁止**非互動裝飾性膠囊徽章、分類標籤或外框計數盒（如原 `sourceLabel` 灰底框、`{N} selected` 藍底框），改以純字重與色彩層級傳達資訊。
  - **禁止**裝飾性編號前綴（`01`, `02`）與假狀態燈點（移除原 `Export POSCAR` 按鈕上的小圓點，由頂部語意 `Modified` 狀態清晰呈現）。
- **非按鈕選擇控制項**：所有模式、樣式、主題、投影、容差（`symprec`）、向量來源、向量著色、匯出格式與解析度選擇，一律改用 `SegmentedControl`、`Switch`、`Tabs` 或 `<select>`，杜絕多顆獨立邊框按鈕並排形成的按鈕牆。
- **校準動效與無障礙**：
  - 全站互動過渡統一為 `180ms`、`cubic-bezier(0.22, 1, 0.36, 1)`，**明確指定過渡屬性**（如 `transition-[background-color,border-color,color,opacity,transform]`）。
  - **全站禁止 `transition-all` 與 `transition: all`**，禁止無意義待命動畫（僅保留真實非同步載入指示之旋轉圖示）。
  - 於 `src/index.css` 全域加入 `@media (prefers-reduced-motion: reduce)`，將所有過渡與動畫降為近即時。

---

## 3. 架構重構與目錄規劃

```text
cell-studio/
├── index.html                           # [Phase 0] 載入 IBM Plex Sans/Mono、移除 title em-dash、更新 theme-color
├── src/
│   ├── index.css                        # [Phase 0] Tailwind v4 @theme + Light/Dark CSS 變數 + 3 級字號 + reduced-motion
│   ├── hooks/                           # [Phase 1 新增] 自 App.tsx 拆解之狀態與副作用 Hooks
│   │   ├── useViewportSettings.ts       # settings, vectorField, interactionMode, 3 層隔離 useMemo, pick/disambiguation, theme sync
│   │   ├── useEditorSession.ts          # editor, load/save/archive/edit/undo/redo/supercell/slab, beforeunload, window drag-drop
│   │   ├── useSymmetryState.ts          # symprec, 雙鍵快取, 300ms 防抖自動分析, 競態防護, equivalent/standardize
│   │   ├── useKeyboardShortcuts.ts      # Ctrl/Cmd+Z, Y, Shift+Z, Delete/Backspace, Escape
│   │   └── index.ts
│   ├── components/
│   │   ├── ui/                          # [Phase 1 新增] 設計系統基礎原語（零第三方 UI 依賴）
│   │   │   ├── Button.tsx               # primary / secondary / ghost / danger；明確 transition；>= 13px
│   │   │   ├── SegmentedControl.tsx     # 連接式單選切換器（role="radiogroup"）
│   │   │   ├── Switch.tsx               # 切換開關（role="switch"）取代原生 checkbox
│   │   │   ├── ModalShell.tsx           # 統一 Modal 骨架（標題無眉標、單一主 CTA、Escape/背板關閉）
│   │   │   ├── SectionHeader.tsx        # 1px 頂部分隔線 + Sentence case <h3> + 選填右側動作
│   │   │   ├── SliderField.tsx          # 標籤 + tabular-nums 數值 + 客製滑桿
│   │   │   └── index.ts
│   │   ├── AppHeader.tsx                # [Phase 2A 新增] 單行精簡頂部導覽列
│   │   ├── CameraControlBar.tsx         # [Phase 2A 新增] 視口左上角浮動相機／投影／軸向條
│   │   ├── EditorToolbar.tsx            # [Phase 2A 重構] 統一浮動工具塢與上下文選取動作列
│   │   ├── ViewportCanvas.tsx           # [Phase 2A 重構] 13px 量測標籤、新 Gizmo 定位與失聯提示
│   │   ├── WarningBanner.tsx            # [Phase 2A 重構] 高對比語意警示列
│   │   ├── HitDisambiguationMenu.tsx    # [Phase 2A 重構] 精簡候選選單
│   │   ├── InspectorPanel.tsx           # [Phase 2A 重構] 無嵌套卡片右側欄／行動底部抽屜
│   │   ├── ControlPanel.tsx             # [Phase 2A 重構] 導入 SegmentedControl / Switch / SliderField
│   │   ├── AtomEditSection.tsx          # [Phase 2A 重構] 無嵌套卡片原子編輯區
│   │   ├── PolyhedraSection.tsx         # [Phase 2A 重構] 無嵌套卡片多面體規則區
│   │   ├── LatticePlaneSection.tsx      # [Phase 2A 重構] 無嵌套卡片 (hkl) 晶面區
│   │   ├── VectorOverlaySection.tsx     # [Phase 2A 重構] 連接式分頁與向量設定區
│   │   ├── SymmetryPanel.tsx            # [Phase 2A 重構] SegmentedControl symprec 與 Wyckoff 軌道列表
│   │   ├── ImportModal.tsx              # [Phase 2B 重構] 導入 ModalShell（嚴格保留無 accept 限制）
│   │   ├── ExportModal.tsx              # [Phase 2B 重構] 導入 ModalShell 與連接式格式分頁
│   │   ├── SupercellModal.tsx           # [Phase 2B 重構] 導入 ModalShell 與連接式模式切換
│   │   ├── SlabBuilderModal.tsx         # [Phase 2B 重構] 導入 ModalShell 與終止面選擇器
│   │   ├── AddAtomModal.tsx             # [Phase 2B 重構] 導入 ModalShell
│   │   ├── BatchSelectModal.tsx         # [Phase 2B 重構] 導入 ModalShell 與連接式篩選分頁
│   │   ├── SnapshotModal.tsx            # [Phase 2B 重構] 導入 ModalShell 與解析度選單
│   │   └── index.ts
│   ├── renderer/
│   │   ├── CrystalViewport.ts           # [Phase 1 微調] 僅同步 Light(#F5F7FA) / Dark(#0B0D10) 畫布背景色
│   │   └── AxisGizmo.ts                 # [Phase 1 微調] 僅同步 Light / Dark 底色與文字對比色
│   └── App.tsx                          # [Phase 1/2A 瘦身] 降至 ~250 行純組合殼層
```

---

## 4. 分階段實作規格（Phase 0 → Phase 1 → Phase 2A → Phase 2B）

### Phase 0：設計 Token 與字體基礎（本機先行完成）
1. **`index.html`**：
   - 新增 Google Fonts `<link rel="preconnect" href="https://fonts.googleapis.com">` 與 `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>`，載入 `IBM Plex Sans:wght@400;500;600;700` 與 `IBM Plex Mono:wght@400;500;600`（`display=swap`）。
   - `<title>` 更新為 `CellStudio | VASP Crystal Editor`（零 em-dash）。
   - `<meta name="theme-color" content="#0B0D10" />`，`<body>` 使用語意底色與文字類別。
2. **`src/index.css`**：
   - 建立完整 `:root`（Light：Gallery Porcelain）與 `.dark`（Dark：Obsidian Instrument）CSS 變數。
   - 定義 `--text-heading`（`1rem`）、`--text-body`（`0.875rem`）、`--text-sm`（`0.8125rem`）與 `--ease-instrument: cubic-bezier(0.22, 1, 0.36, 1)`、`--duration-ui: 180ms`。
   - 提供 `.tabular-nums` 與客製高對比滑桿軌道樣式。
   - 加入 `@media (prefers-reduced-motion: reduce)` 全域規則。

### Phase 1：`App.tsx` Hooks 拆解與 `src/components/ui/` 原語（AI Studio）
1. **抽取四大自訂 Hooks（`src/hooks/`）**：
   - **`useViewportSettings.ts`**：完整承接 `App.tsx` 內三層效能隔離 `useMemo`（`sceneSettings` / `sceneData`、`latticePlaneGeoKey` / `latticePlanesData`、`vectorFieldRenderData`）、`vectorField` 隨原子替換之自動修剪、`.dark` 與 `meta[name="theme-color"]`（`#0B0D10` / `#F5F7FA`）同步、以及點選／消歧邏輯（保留 `isToggleMode` 點擊瞬間快照語意）。
   - **`useEditorSession.ts`**：完整承接 `editor`、`structureKey`、`cameraResetKey`、`pendingCameraStateRef`、跨格式匯入分流（`detectImportFormat` + POSCAR/CIF/XYZ/ProjectArchive）、`beforeunload` 僅於 `isDirty` 攔截、全視窗拖放、所有 `runEdit` / Undo / Redo / Supercell / Slab 操作，以及 `> 2000` 原子自動關閉 bonds & polyhedra 防護。
   - **`useSymmetryState.ts`**：完整承接雙鍵 `(StructureState, symprec)` 快取、`<= 500` 原子 300ms 防抖自動分析、非同步競態過期丟棄、`handleSelectEquivalent` 與 `handleStandardizeCell`。
   - **`useKeyboardShortcuts.ts`**：封裝全部鍵盤快捷鍵與 `isEditableElement` / `anyModalOpen` 防誤觸。
2. **建立 `src/components/ui/` 基礎原語**：
   - 所有原語強制字號 $\ge 13\text{px}$（`text-[var(--text-sm)]` 或 `text-[var(--text-body)]`）、明確 `transition-[...]`（零 `transition-all`）、Sentence case、清晰 `focus-visible` 強調色外環，且不引入任何新套件。
3. **同步 `CrystalViewport.ts` 與 `AxisGizmo.ts` 雙主題畫布背景色**：
   - Dark 畫布對齊 `#0B0D10`、Light 畫布對齊 `#F5F7FA`，確保 3D 場景與 UI 介面視覺連貫。

### Phase 2A：主工作區骨架與所有面板元件重構（AI Studio）
- 重構 `App.tsx`（掛載 `AppHeader`、`CameraControlBar`、重構後之 `EditorToolbar` / `ViewportEditorBars`、`ViewportCanvas`、`WarningBanner`、`HitDisambiguationMenu`、`InspectorPanel`）。
- 重構所有側欄子面板：`ControlPanel`、`AtomEditSection`、`PolyhedraSection`、`LatticePlaneSection`、`VectorOverlaySection`、`SymmetryPanel`。
- **強制逐項落實**：
  - 單行精簡桌面 Header（`CellStudio` 字標 `18px` 視覺領銜；`Export` 為單一 `primary` 按鈕；結構名與檔名為純排版無裝飾膠囊）。
  - 統一浮動底部工具塢與選取上下文切換列（移除桌面第二列固定工具列）。
  - 所有面板內部移除巢狀圓角邊框盒，改用 `SectionHeader`（`1px` 頂部分隔線）與留白／平鋪微底色；所有模式／開關改用 `SegmentedControl` / `Switch` / `SliderField`。
  - 行動端（`< md`）確認 `AxisGizmo` 高度定位位於浮動編輯列上方，不與 `ViewportEditorBars` 或收合的底部抽屜發生重疊。

### Phase 2B：全 7 個 Modal 重構與全面品質驗收（AI Studio + 本機）
- 將 `ImportModal`、`ExportModal`、`SupercellModal`、`SlabBuilderModal`、`AddAtomModal`、`BatchSelectModal`、`SnapshotModal` 與 `App.tsx` 的未存檔覆蓋確認對話框全面遷移至 `ModalShell` + `src/components/ui/` 原語。
- 確認每個 Modal：
  - 標題直接為 Sentence case `<h2>`（零眉標、零裝飾性分類標籤）。
  - Footer 最多 1 個 `primary` 按鈕（其餘取消／複製等使用 `secondary` / `ghost`）。
  - 原始檔案預覽與矩陣輸入維持 `--font-mono`，其餘數值參數一律 `--font-sans` + `tabular-nums`，零 `< 13px` 文字。
  - 所有文案清除 em-dash (`—`) 與帶空白 en-dash (` – `)。

---

## 5. 自動化與視覺審查驗收標準

### 5.1 建置與既有測試零回歸
每個 Phase 完成後執行：
```powershell
npm.cmd run check
```
- TypeScript 嚴格編譯 0 錯誤。
- 全部 21 個測試檔、179 個既有自動化測試 **100% 通過**（若於 Phase 1 新增 `tests/hooks/` 測試則一併通過）。
- 靜態架構隔離檢查：`src/core/`、`src/editor/`、`src/io/`、`src/symmetry/`、`src/viewer/` **零異動**。
- Vite + PWA Service Worker 建置成功。

### 5.2 `gemini-frontend-design` 靜態規範掃描（零違規門檻）
在 `index.html`、`src/index.css`、`src/App.tsx`、`src/components/**` 執行靜態掃描，以下項目**必須全數為 0 筆命中**：
1. `transition-all` 或 `transition:\s*all`。
2. `text-[(8|9|10|11|12)px]` 或 `text-xs`（確保零 `< 13px` 文字）。
3. 介面文案與 HTML 中的 em-dash（`—`）或帶空白 en-dash（` – `）。
4. `uppercase` 搭配 `tracking-` 之追蹤大寫微標籤／眉標。

### 5.3 跨視口實機視覺審查（Pre-Delivery Visual Critique）
啟動本地開發伺服器，於真實瀏覽器逐一檢視並核對截圖：
- **測試視口矩陣**：
  1. Desktop Wide：`1440 × 900`（Light + Dark 雙主題）。
  2. Desktop Laptop：`1280 × 720`（驗證單行 Header 絕不折行、不溢出、右側欄展開時 3D 畫布仍寬敞）。
  3. Mobile：`390 × 844`（Light + Dark 雙主題，驗證底部抽屜收合與展開、上下文切換工具塢與左下 `AxisGizmo` 零重疊、零水平捲動溢位）。
- **重點頁面檢核**：
  - 初始載入畫面（開屏直入 3D 晶體工作區、`CellStudio` 字標領銜、`IBM Plex Sans` 清晰載入）。
  - `Inspect` / `Display` / `Symmetry` 三分頁捲動至最底（確認無巢狀卡片、1px 分隔清晰、所有數值 `tabular-nums` 對齊、WCAG AA 對比明確）。
  - 選取原子後浮動工具塢切換為 Selection Action Bar，且不與任何畫面元件碰撞。
  - 依序開啟 7 個 Modal（`Import`、`Export`、`Supercell`、`Slab`、`Add Atom`、`Batch Select`、`Snapshot`）確認版面統一、單一主 CTA、手機端可順暢捲動不裁切。
  - 關閉網路驗證 PWA 離線啟動與系統退回字體排版維持完整無崩壞。
