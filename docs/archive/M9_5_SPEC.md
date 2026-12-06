# CellStudio — M9.5 視覺風格、元素自訂配色、選取外框重構與設置面板排版規格書

## 1. 里程碑目標與嚴格邊界
- **M9.5 目標**：
  1. 新增**依元素自訂原子／離子顏色**（內建 3 套基礎色盤、支援「套用至全部同元素（全域預設）」開關與單分頁覆寫，並與半鍵、未手動覆寫之多面體及 UI 色點連動）。
  2. 新增 **4 種材質著色風格**（`Standard`、`Glossy / Ceramic`、`Matte`、`Toon / Technical`）、**2 項獨立視覺效果**（外輪廓描邊、景深霧化）與 **多面體優先（`Polyhedral`）** 幾何顯示模式。
  3. 重構選中／量測原子外框為 **方案 A（螢幕空間補償 `BackSide` 純輪廓描邊，零正面覆蓋）**，徹底解決手機等小視窗下選中原子變成淡藍實心球的問題。
  4. 同步支援 `SnapshotModal` 高解析 PNG 出圖與 `.cellstudio` 專案檔存取（向下相容舊檔）。
  5. 將 `Display` 分頁重整為可折疊分區，並於行動端底部面板頂部補回極簡上下文資訊（含目前選取原子數等，不回放冗長體積摘要）。
- **嚴格唯讀邊界**：
  - `src/core/`、`src/editor/`、`src/symmetry/`、`src/analysis/` **全數禁止修改**。
  - `src/io/` 僅允許修改 `src/io/projectArchive.ts`（序列化／反序列化新增顯示與配色欄位）；其餘解析器與寫出器（`cifParser`、`xyzParser`、`detectFormat` 等）嚴格唯讀。
  - 零新增 npm 套件（維持既有 `package.json`）。
- **設計系統與 i18n 紅線（依 `docs/DESIGN_SYSTEM.md`）**：
  - 零 `transition-all` / `transition: all`；零 `< 13px` 文字；零硬編碼 `slate/sky/emerald`；零嵌套圓角卡片與裝飾膠囊；維持 `ImportModal` 無 `accept=`。
  - UI 文案與程式碼中嚴禁出現 em-dash（`—`）或前後帶空白的 en-dash（` – `）。
  - 同步更新 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 並通過 `tests/i18n/i18n.test.ts`。
  - 所有動效與折疊過渡嚴格遵守 `prefers-reduced-motion: reduce`。

---

## 2. Phase 1：配色系統、渲染設定資料模型、多面體優先篩選與存檔擴充

**修改範圍**：`src/viewer/`、`src/hooks/`、`src/io/projectArchive.ts`、`tests/`（本階段不動 `src/renderer/` 與 UI 元件）。

### 2.1 三套內建色盤與三層優先級解析（`src/viewer/cpkPalette.ts`）
- 定義 `ColorPaletteId = 'cpk' | 'vesta' | 'muted'`：
  1. **`cpk`**（預設）：維持現有 CPK / Jmol 色盤（100% 向下相容既有色彩）。
  2. **`vesta`**：VESTA 經典科學繪圖色盤（調整常見元素如 `Cs`, `Rb`, `K`, `Pb`, `Sn`, `Ge`, `Mn`, `Cl`, `Br`, `I`, `O`, `F`, `Ti`, `Sr`, `Ba`, `Si`, `C`, `N`, `H` 等，其餘未覆寫元素優雅回退至 CPK）。
  3. **`muted`**：柔和論文風（低飽和、高區辨度之期刊配圖色調，白底與深底皆具良好對比）。
- 實作純函式 `resolveElementColor(symbol, paletteId, globalOverrides?, tabOverrides?): string`（回傳標準 `#rrggbb`）：
  - **三層覆寫優先級**：
    $$\text{基礎色盤預設 (Palette)} < \text{全域自訂覆寫 (Global)} < \text{單分頁覆寫 (Per-Tab)}$$
  - 提供輔助函式 `isValidHexColor(hex)` 與 `normalizeElementOverrides(record)`，確保外部輸入或舊版存檔異常值安全回退。

### 2.2 視口設定型別與多面體優先幾何模式（`src/viewer/types.ts`、`src/viewer/sceneBuilder.ts`）
- 擴充 `src/viewer/types.ts`：
  - `DisplayMode` 新增 `'polyhedral'`（共 4 種：`'ball-and-stick' | 'space-filling' | 'stick' | 'polyhedral'`）。
  - 新增 `ShadingStyle = 'standard' | 'glossy' | 'matte' | 'toon'`。
  - `ViewportSettings` 新增：
    - `colorPalette: ColorPaletteId`（預設 `'cpk'`）
    - `elementColorOverrides: Record<string, string>`（單分頁覆寫，預設 `{}`）
    - `shadingStyle: ShadingStyle`（預設 `'standard'`）
    - `silhouetteOutline: boolean`（預設 `false`）
    - `depthCueing: boolean`（預設 `false`）
- 擴充 `src/viewer/sceneBuilder.ts`：
  - 建構原子與半鍵（Half-bond）資料時，接受合併後的 `resolvedElementColors`（依三層優先級計算），確保半鍵自動繼承元素自訂顏色。
  - 實作 `'polyhedral'` 顯示模式邏輯：
    - 接收當前啟用且成功建構的多面體清單（或對應之中心原子 ID 與配位鍵結集合）。
    - 自動隱藏「已被包覆於已渲染多面體內部的中心原子與其配位鍵（例如鈣鈦礦之 $B$ 球與 $B\text{-}X$ 鍵）」，保留未包覆原子（如 $A$ 位陽離子）與半透明配位多面體，清楚呈現八面體架構與傾斜角。
    - **邊界防呆**：若目前尚未啟用任何多面體規則或產生 0 顆多面體時，不隱藏任何原子與鍵結（退回顯示原原子／鍵結，避免畫面變空）。

### 2.3 全域預設開關與持久化（`src/hooks/useViewportSettings.ts`、`src/hooks/workspaceTabs.ts`、`src/hooks/useWorkspaceTabs.ts`）
- 於瀏覽器 `localStorage` 新增全域元素顏色覆寫儲存（鍵值 `cellstudio.globalElementColors.v1`，並記憶「套用至全部同元素（全域預設）」開關狀態，預設開啟或可一鍵切換，缺損 JSON 安全回退 `{}`）。
- 定義「全域預設開關」明確行為：
  - **開啟時**：修改某元素顏色直接寫入 `globalElementColors` 並立即生效於所有已開啟與新開分頁；同時清除當前分頁對該元素的局部 `elementColorOverrides[symbol]`，避免單分頁舊值遮蓋全域設定。
  - **關閉時**：僅寫入當前分頁的 `elementColorOverrides[symbol]`，不影響其他分頁。
  - 提供 `resetElementColor(symbol, applyGlobally)` 與 `resetAllElementColors(applyGlobally)` 操作。
- 確認 `workspaceTabs.ts` 分頁快照完整保存並還原新增的 5 個 `ViewportSettings` 欄位。

### 2.4 `.cellstudio` 專案檔同步（`src/io/projectArchive.ts`）
- 序列化與反序列化 `colorPalette`、`elementColorOverrides`、`shadingStyle`、`silhouetteOutline`、`depthCueing` 及 `'polyhedral'` 顯示模式。
- 嚴格保持向下相容：讀取 M9 以前建立的 `.cellstudio` 專案檔時，缺省欄位自動補上預設值且不報錯。

### 2.5 Phase 1 單元測試（`tests/`）
- 新增／擴充測試覆蓋：
  - 3 套色盤查表與三層優先級解析（`palette < global < per-tab`）、不合法 hex 回退。
  - `sceneBuilder` 半鍵顏色繼承與 `'polyhedral'` 模式正確隱藏中心原子／內部鍵、無多面體時安全回退不清空畫面。
  - `projectArchive` 新欄位 round-trip 與舊版 JSON 向下相容。
  - `workspaceTabs` 分頁切換保留各自 `elementColorOverrides` 與新渲染設定。

---

## 3. Phase 2：3D 渲染管線升級、方案 A 選取純輪廓與高解析 PNG 同步

**修改範圍**：`src/renderer/CrystalViewport.ts`、`src/renderer/PolyhedraLayer.ts`、`src/components/ViewportCanvas.tsx`、`src/components/SnapshotModal.tsx`（僅需時微調呼叫參數）、`tests/`。

### 3.1 四種材質著色風格（`standard` / `glossy` / `matte` / `toon`）
- 針對原子球體、化學鍵圓柱與配位多面體實作統一的材質風格切換（禁止出現霧面原子配反光塑膠鍵的割裂感）：
  - **`standard`**：維持現有 `MeshStandardMaterial` PBR 表現與 M8.5 `PMREM / RoomEnvironment` 復原與補光降級機制。
  - **`glossy`（高光陶瓷，類 VESTA）**：低粗糙度（`roughness ~ 0.14`）、搭配清漆層或高鏡面反射高光（`MeshPhysicalMaterial` clearcoat 或等效低粗糙 PBR 參數），呈現飽滿晶球光澤。
  - **`matte`（霧面消光，期刊論文風）**：高粗糙度（`roughness ~ 0.85`）、零金屬度（`metalness = 0`）、柔和漫反射抑制刺眼高光，適合白底論文插圖與高密度超胞。
  - **`toon`（技術插圖階梯著色）**：以程式動態產生 3–4 階 `THREE.DataTexture`（`NearestFilter`）驅動 `MeshToonMaterial`，呈現明確明暗分階；同時保留配位多面體半透明可讀性與 WebGL Context 復原時自動重建 `DataTexture`。
- 須確保 WebGL Context 遺失復原（`handleContextRestored`）與資源釋放（`dispose`）不產生材質或紋理洩漏。

### 3.2 外輪廓描邊（`silhouetteOutline`）與景深霧化（`depthCueing`）
- **外輪廓描邊（獨立開關）**：
  - 採 `THREE.BackSide` 反向外殼實作（套用於原子球體，並視視覺清晰度搭配鍵結或精細線框），線寬隨視口與相機距離做螢幕空間夾限補償（維持約 `1.5–2px` 乾淨細邊），依 Light / Dark 主題自動選用高對比描邊色（淺色畫布採深墨灰／近黑、深色畫布採極深輪廓或柔和亮邊確保清晰）。
  - 支援透明背景高解析 PNG 出圖完整保留外輪廓。
- **景深霧化（獨立開關）**：
  - 使用 `THREE.Fog`，顏色同步當前畫布背景色（Light / Dark），`near` / `far` 依相機至晶體包圍球（Bounding Sphere）的距離動態計算，確保旋轉、縮放與正交／透視切換時前後淡化過渡自然，不把近處晶體洗白或遠處完全吃掉。
  - **透明背景 PNG 保護規則**：於 `captureSnapshot` 執行透明背景（`transparent`）截圖時，暫時停用 `scene.fog` 並於截圖完成後立即還原，杜絕遠處原子邊緣染上黑／白背景雜邊。

### 3.3 方案 A：選中與量測原子之螢幕空間補償純輪廓描邊
- **徹底移除正面半透明藍色覆蓋層／發光填色**：選中或量測狀態下，原子本體正面 100% 維持原有元素色彩與立體光影，絕不在手機小視窗變成淡藍實心球。
- **純輪廓幾何與螢幕空間補償**：
  - 為選中原子與量測端點原子建立獨立 `THREE.BackSide`（`depthWrite: false`）純輪廓外殼層，每幀相機投影或視口尺寸變動時更新外擴半徑 $\Delta r$：
    - **透視相機（Perspective）**：依原子到相機距離 $d$、垂直視角 `fov` 與畫布像素高度 $H$ 換算目標像素厚度（約 `2.5–3px`）對應之世界空間外擴量 $\Delta r$，並施加安全上下限避免極近或極遠失真。
    - **正交相機（Orthographic）**：依 `(top - bottom) / (zoom * H)` 換算對應之世界空間外擴量 $\Delta r$。
  - **多狀態與雙主題高對比色**：
    - 選中狀態：深色畫布採高對比亮青藍，淺色畫布採深鈷藍。
    - 量測端點狀態：採高對比琥珀／橘色，與一般選中明確區隔（若同時為選中與量測端點，優先呈現量測識別色）。
  - 確認 M9 分析分頁點擊單顆八面體（同時高亮 7 顆原子）或橋接鍵角（3 顆原子）時，每個原子皆可清楚辨認自身元素顏色與層次。

### 3.4 多面體顏色繼承與高解析 PNG 同步
- `PolyhedraLayer.ts`：當多面體規則未手動覆寫顏色（或跟隨中心元素）時，自動讀取三層解析後的元素顏色；若使用者於 `PolyhedraSection` 指定了自訂多面體色則維持手動色。
- `CrystalViewport.captureSnapshot`：確保高解析 PNG 匯出 100% 還原自訂元素顏色、著色風格、外輪廓描邊、多面體優先模式與景深霧化（透明背景自動隔離霧化）。

---

## 4. Phase 3：設置面板摺疊重整、元素配色器、行動底部列極簡資訊與文檔收尾

**修改範圍**：`src/components/`、`src/App.tsx`、`src/i18n/`、`docs/`、`PROJECT_STATE.md`。

### 4.1 新增元素配色控制元件（`src/components/ElementColorSection.tsx`）
- 嚴守 `docs/DESIGN_SYSTEM.md`（髮絲線分區、無嵌套圓角卡片、所有文字 `>= 13px`、按鈕使用 `Button` 原語與 `useTactilePress`）：
  1. **基礎色盤切換**：`SegmentedControl` 3 段切換（`CPK` / `VESTA` / `柔和論文 (Muted)`），沿用 M8.5 液態指示器。
  2. **「套用至全部同元素（全域預設）」開關**：使用 `Switch` 原語並附簡短一行說明，讓使用者清楚當前調整作用於全域或僅當前分頁。
  3. **當前結構元素清單**：僅列出目前晶體實際包含的元素（依化學式或元素序排列），每列包含：
     - 可點擊色票（整合原生 `<input type="color">` 與高對比邊框，觸控區 `>= 36px`）
     - 元素符號與目前生效之 `#RRGGBB`（`tabular-nums`）
     - 來源狀態極簡純文字標示（僅於已覆寫時顯示如「全域」／「本頁」，零裝飾膠囊）與單元素還原按鈕
  4. **底部重設鈕**：僅在有自訂顏色時啟用「重設全部自訂顏色」。
- 同步既有元件（如 `AtomEditSection`、`PolyhedraSection` 等顯示元素色點之處）改讀取解析後的最新元素顏色，確保 UI 與 3D 畫面一致。

### 4.2 `Display` 分頁折疊重整（`src/components/ControlPanel.tsx` & `src/components/InspectorPanel.tsx`）
- 將 `Display` 分頁整理為清晰的**可折疊 `SectionHeader` 區段**（展開／收合具平滑無跳動過渡且遵守 `prefers-reduced-motion: reduce`、零 `transition-all`）：
  1. **渲染風格與效果**（預設展開）：
     - 著色風格 4 選 1（`Standard` / `Glossy` / `Matte` / `Toon`）
     - 外輪廓描邊（`Switch`）
     - 景深霧化（`Switch`）
  2. **元素顏色**（預設展開）：嵌入 `ElementColorSection`。
  3. **顯示與球棍比例**（預設展開）：
     - 幾何模式擴充為 4 選項（`球棍` / `填充` / `棍狀` / `多面體`）；選用「多面體」且尚未啟用任何多面體規則時，於下方顯示純色語意提示引導展開「配位多面體」區段。
     - 既有半徑倍率、鍵長容差、晶胞框、邊界延伸等控制項完整保留。
  4. **配位多面體**（預設折疊，若已有啟用規則則於標題旁顯示簡潔計數）。
  5. **晶面（Miller Planes）**（預設折疊，若已有啟用晶面則顯示計數）。
  6. **向量場（Vector Field）**（預設折疊，若已載入向量則顯示狀態）。
- 維持 `Inspect`、`Analysis`、`Symmetry` 三分頁既有功能不受影響。

### 4.3 行動端底部面板頂部極簡資訊（`src/components/InspectorPanel.tsx`）
- 於 M9 預留的行動端底部抽屜頂部列位置，放入高價值且極簡的單行上下文資訊（`>= 13px`、`tabular-nums`、零裝飾膠囊、不重現冗長 `XX 顆原子 · V=...`）：
  - 左側維持當前晶體化學式（或檔名縮寫）。
  - 依狀態精簡顯示最關鍵的一項即時資訊：
    - 若有選中原子：顯示 `已選 N 顆`（例如 `已選 7 顆`）；
    - 若處於量測模式且已有點選：顯示量測進度或數值提示；
    - 無選取時保持極致留白（僅顯示化學式與右側段位展開控制），維持精密儀器乾淨呼吸感。

### 4.4 雙語文案與基準文檔同步
- 同步補齊 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 所有新增鍵值，通過 `tests/i18n/i18n.test.ts`。
- Phase 3 本機回流後，由本地 Agent 更新 `docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`（補記三層配色優先級、方案 A 螢幕空間補償純輪廓、透明 PNG 隔離霧化與 `Polyhedral` 模式防呆決策）與 `PROJECT_STATE.md`。

---

## 5. 驗收標準（AI Studio 端執行）
1. **建置與測試**：`npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過，包含全部新增與既有單元測試。
2. **靜態紅線掃描**：`docs/DESIGN_SYSTEM.md` 全部 6 項掃描皆為 **0 筆命中**（零 `< 13px`、零 `transition-all`、零硬編碼色票、零 em-dash、零裝飾膠囊、`ImportModal` 無 `accept=`）。
3. **隔離驗證**：`src/core/`、`src/editor/`、`src/symmetry/`、`src/analysis/` 與 `src/io/`（`projectArchive.ts` 除外）零異動；`package.json` 零新增依賴。
4. **實機視口與視覺檢查（`390×844` 行動端 + `1280×720` 桌面端，Light / Dark 雙主題）**：
   - 在手機 `390×844` 選中單顆原子與從 M9 分析分頁高亮整顆八面體（7 顆原子）：確認呈現清晰細輪廓環，原子正面完全保留原色與光影，徹底消除淡藍實心球問題；切換正交／透視與縮放後外框寬度穩定。
   - 依序切換 `CPK` / `VESTA` / `Muted` 與開啟／關閉「全域預設」修改 `Br` 或 `Pb` 顏色：確認跨分頁同步、重整保留、半鍵與未自訂色多面體連動。
   - 依序切換 4 種著色風格（`Standard` / `Glossy` / `Matte` / `Toon`）、外輪廓描邊、景深霧化與 `Polyhedral` 幾何模式，畫面無閃爍與 WebGL 報錯。
   - 透過 `SnapshotModal` 匯出白底與透明背景 PNG：確認自訂配色、風格與外輪廓 100% 同步，且透明背景 PNG 無霧化邊緣色偏。
   - 儲存並重新匯入 `.cellstudio` 專案檔：確認新欄位完整還原，舊版 `.cellstudio` 仍可正常開啟。
   - 檢查行動端底部面板頂部列在無選取／選取多顆原子時排版俐落不換行，`Display` 分頁各折疊區段操作流暢且符合 `prefers-reduced-motion: reduce`。
