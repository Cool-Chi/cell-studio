# CellStudio — M9.9 VESTA 級化學鍵判定引擎、邊界配體補齊與元素對規則表規格書

## 1. 里程碑目標與嚴格邊界
- **M9.9 目標**：徹底取代舊版單一全局 `bondTolerance` 共價倍率演算法，建立貼近 VESTA 準確度與體感的 **三層混合化學鍵引擎**（化學極性與多元骨架過濾 + Cordero/Shannon 半徑護欄與 Hoppe ECoN 自適應第一殼層截斷 + 可編輯元素對規則表），實作 **VESTA Boundary Mode 2（自動補齊晶胞邊界外配體，確保邊界八面體與分子不被切斷）**，新增單一規則之 **實線／虛線鍵結** 樣式，並同步 `.cellstudio` 存檔與高解析 PNG 出圖。
- **已拍板核心決策**：
  1. **三層混合演算法**：結合化學極性／電負度分類、Cordero (2008) 共價半徑與 Shannon 離子半徑護欄、Hoppe ECoN 自適應殼層偵測，並將結果實體化為 VESTA 式元素對規則表（`BondSpec`）。
  2. **多元離子晶體 $A$ 位預設隱藏**：在三元以上離子晶體（如 $\text{CsPbBr}_3$、$\text{SrTiO}_3$）中，預設僅啟用 $B\text{-}X$ 骨架鍵；$A\text{-}X$（如 `Cs-Br`）仍保留於規則清單（附精確建議截斷）但預設 `enabled: false`，供使用者一鍵開啟。二元離子鹽（如 `NaCl`、`CsCl`、`MgO`）之唯一陽離子則預設啟用。
  3. **VESTA 邊界補齊（Boundary Mode 2）**：預設開啟「補齊晶胞邊界配體（`completeBoundaryLigands: true`）」，確保落在晶胞邊界上的配位多面體（例如邊界 `Pb` 八面體）與有機小分子完整呈現。
  4. **虛線鍵與存檔同步**：每條規則支援 `solid` / `dashed` 切換，且完整鍵結規則與邊界補齊設定同步寫入分頁快照與 `.cellstudio` 專案檔（向下相容含舊 `bondTolerance` 之檔案）。
  5. **移除舊 `bondTolerance` 滑桿**：自 UI 移除全局鍵長容差滑桿，全面改由「自動偵測 + 元素對規則表」取代，保持 `Display` 面板簡潔。
- **嚴格唯讀邊界**：
  - `src/core/`、`src/editor/`、`src/symmetry/`、`src/analysis/`、`src/project/` **全數禁止修改**（化學常數表新增於 `src/viewer/bondChemistry.ts`，不動 `src/core/elements.ts`；M9 結構分析維持獨立截斷口徑不受影響）。
  - `src/io/` 僅允許修改 `src/io/projectArchive.ts`（序列化／反序列化鍵結規則與向下相容讀取）；其餘 I/O 模組嚴格唯讀。
  - **零新增 npm 套件**：維持既有 `package.json`。
- **設計系統與 i18n 紅線（依 `docs/DESIGN_SYSTEM.md`）**：
  - 零 `transition-all` / `transition: all`；零 `< 13px` 文字；零硬編碼 `slate/sky/emerald`；零嵌套圓角卡片與裝飾膠囊；維持 `ImportModal` 零 `accept=`。
  - UI 文案與程式碼中嚴禁出現 em-dash（`—`）或前後帶空白的 en-dash（` – `）（元素對標籤一律使用連字號，如 `Pb-Br`）。
  - 同步更新 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts` 並通過 `tests/i18n/i18n.test.ts`。

---

## 2. Phase 1：三層混合鍵結引擎、邊界補齊幾何與資料模型（`src/viewer/` + `src/hooks/` + `src/io/projectArchive.ts` + `tests/`）

**修改範圍**：`src/viewer/`、`src/hooks/`、`src/io/projectArchive.ts`、`tests/`（本階段不更動 `src/renderer/` 與 UI 元件，若現有 UI 暫時引用已移除之 `bondTolerance` 可保留極小相容介面並於 Phase 3 移除，確保 Phase 1 `npm run check` 100% 綠燈）。

### 2.1 化學屬性與參考半徑表（`src/viewer/bondChemistry.ts`）
純無頭常數表（零外部依賴，不改動 `src/core/elements.ts`）：
- **Cordero et al. (2008, *Dalton Trans.*) 共價半徑（Covalent Radii）**：涵蓋週期表常見元素（含高／低自旋過渡金屬合理預設值，例如 `Mn` 預設高自旋）。
- **Pauling 電負度（Electronegativity, $\chi$）**與 **元素化學分類**：
  - `alkali`（`Li, Na, K, Rb, Cs, Fr`）
  - `heavy-alkaline-earth`（`Ca, Sr, Ba, Ra`）
  - `light-alkaline-earth`（`Be, Mg`）
  - `framework-metal`（過渡金屬、後過渡金屬如 `Pb, Sn, Ge, Bi, Sb, In, Al, Ga`、鑭系／錒系）
  - `metalloid`（`B, Si, As, Te`）
  - `nonmetal-covalent`（`H, C, N, P`）
  - `anion-chalcogen-halogen`（`O, S, Se, F, Cl, Br, I`）
  - `noble-gas`（`He, Ne, Ar, Kr, Xe, Rn`，預設不參與自動成鍵）
- **離子／金屬參考半徑包絡**：提供常見陽離子（6/12 配位）與陰離子（6 配位）之 Shannon 離子半徑參考值，用於計算離子鍵物理上限護欄；另定義合理最高共價配位數（如 `H`: `1`，防分子結構過度連線）。

### 2.2 三層混合自動偵測引擎（`src/viewer/bondDetection.ts`）
實作純函式 `detectBondSpecs(structure: StructureState): BondSpec[]`：

1. **前置：動態格層週期性鄰居掃描（Periodic Image Shell Search）**
   - **禁止使用單層 MIC**：依三個晶面垂直間距 $h_i = V / \Vert{}\mathbf{a}_j \times \mathbf{a}_k\Vert{}$ 動態計算格層數 $N_i = \lceil R_{\max} / h_i + 0.5 \rceil$（並對單一結構內所有距離掃描套用安全上限如 $R_{\text{scan}} \le 5.5\text{ \AA}$ 與網格空間索引，確保 5 原子原胞、三斜／六方晶胞與大型超胞皆精確且快速）。
   - 僅排除 `(atomIndex === centerIndex && imageShift === [0, 0, 0])`，確保 5 原子原胞自映像成鍵正確。
   - 預設下限 `DEFAULT_MIN_BOND_LENGTH = 0.40 Å`（過濾無序 CIF 的重疊分裂位點）。

2. **第一層：結構化學體制識別與元素對篩選**
   - 統計結構中實際存在的元素集合，判定體制：
     - **純單質／合金（全為金屬或單一元素，不含顯著陰離子）**：允許同種與異種原子成鍵（採用金屬／共價半徑護欄 + ECoN 第一殼層）。
     - **離子／極性無機或雜化晶體（同時存在陰離子 `O, F, Cl, Br, I, S, Se, Te, N` 與金屬／類金屬）**：
       - **抑制同性離子假鍵**：
         - 不建立陽離子–陽離子規則（如 `Pb-Pb`, `Cs-Pb`, `Cs-Cs`）。
         - 不建立陰離子–陰離子規則（如 `Br-Br`, `Cl-Cl`），**除非**實際觀測到真實共價短鍵（例如過氧鍵 `O-O <= 1.65 Å`、雙硫鍵 `S-S <= 2.30 Å`、分子滷素 `I-I <= 2.90 Å` 且符合雙原子分子距離）。
       - **多元骨架過濾（VESTA 體感核心）**：
         - 計算結構中的陽離子族群：若同時存在**骨架金屬／類金屬**（如 `Pb, Sn, Ge, Mn, Ti, Si, Bi, Al` 等）與**大體積填充陽離子**（`alkali` 或 `heavy-alkaline-earth`），則：
           - `骨架陽離子 - 陰離子`（如 `Pb-Br`, `Sn-Br`, `Ti-O`）：產出規則且 **`enabled: true`**。
           - `填充陽離子 - 陰離子`（如 `Cs-Br`, `K-Br`, `Sr-O`, `Ba-O`）：仍計算精確 `[min, max]` 並產出規則，但設為 **`enabled: false`**（置於清單底部，供使用者一鍵啟用）。
         - 若結構為**二元離子晶體**（僅有填充陽離子與陰離子，如 `NaCl`, `CsCl`, `BaO`, `CaF2`），則該唯一陽離子–陰離子對設為 **`enabled: true`**。
     - **有機／分子共價區段（如 `C, H, N, O, S, P`）**：
       - 允許非金屬共價成鍵（如 `C-C`, `C-N`, `C-H`, `N-H`, `O-H`），不跨過有機分子把 `H` 誤連到重金屬，並對 `H` 啟用最高配位數 `1`（僅保留最近 1 顆合法共價鄰居）防止過密誤連。

3. **第二層：物理半徑護欄 + Hoppe ECoN 自適應第一殼層截斷**
   - 針對每個候選元素對 `(A, B)` 計算物理上限護欄 $R_{\text{guard}}$：
     - 非金屬共價對：$r_{\text{cov}}(A) + r_{\text{cov}}(B) + 0.45\text{ \AA}$（含 `H` 鍵結則採 $+ 0.35\text{ \AA}$ 避免誤抓氫鍵，氫鍵由使用者手動以虛線新增）。
     - 陽離子–陰離子對：$\max\big(r_{\text{cov}}(A) + r_{\text{cov}}(B) + 0.85,\; (r_{\text{ion}}(A) + r_{\text{ion}}(B)) \times 1.25\big)$（確保涵蓋八面體嚴重畸變與拉伸應變，例如 `Pb-Br` 護欄約 `3.75–3.95 Å`、`Ti-O` 約 `2.50 Å`、`Cs-Br` 約 `4.80 Å`）。
     - 金屬／單質對：$(r_{\text{cov}}(A) + r_{\text{cov}}(B)) \times 1.35$。
   - 在 $[0.40\text{ \AA}, R_{\text{guard}}]$ 內收集所有成對距離 $\{d_k\}$（若為空則不生成規則）：
     - 以 **Hoppe ECoN** 迭代求有效平均鍵長 $d_{\text{av}}$（初值 $d_{\text{av}}^{(0)} = \min d_k$，最多 20 次收斂至 $10^{-5}\text{ \AA}$）：
       $$w_k = \exp\!\left(1 - \left(\frac{d_k}{d_{\text{av}}}\right)^6\right), \qquad d_{\text{av}}^{\text{new}} = \frac{\sum_k d_k w_k}{\sum_k w_k}$$
     - 篩出第一配位殼層成員（$w_k \ge 0.05$），取最大距離 $d_{\text{1st,max}}$；若護欄內尚有殘餘較遠距離（$w_k < 0.05$），記錄最近次殼層 $d_{\text{2nd,min}}$。
     - 計算建議截斷上限：
       $$R_{\text{rec}} = \min\!\Big(R_{\text{guard}},\; \max(d_{\text{1st,max}} \times 1.08,\; d_{\text{1st,max}} + 0.15)\Big)$$
       若存在次殼層 $d_{\text{2nd,min}}$，進一步以中點夾限 $R_{\text{rec}} \le (d_{\text{1st,max}} + d_{\text{2nd,min}}) / 2$，並四捨五入至小數第 2 位（`0.01 Å`）。
   - 依規則優先序排序：已啟用之主骨架鍵（依出現頻率降序）→ 未啟用之次要鍵（如 `Cs-Br`）。

4. **第三層：規則表與輔助函式**
   - 提供 `createDefaultBondSpecForPair(structure, elementA, elementB)`（供 Phase 3「新增元素對」按鈕自動預填合理 `Min / Max`）。
   - 提供 `getSuggestedMaxLengthFromBondSpecs(bondSpecs, centerElement, ligandElement)`（供配位多面體規則與鍵結規則對齊截斷半徑）。

### 2.3 資料模型與 VESTA Boundary Mode 2 場景建構（`src/viewer/types.ts`、`src/viewer/sceneBuilder.ts`）
- **擴充 `src/viewer/types.ts`**：
  - `BondStyle = 'solid' | 'dashed'`
  - `BondSpec`:
    ```ts
    export interface BondSpec {
      id: string;
      elementA: string; // 規範為較低電負度（中心陽離子）在前，確保方向語意一致
      elementB: string;
      minLength: number; // 預設 0.40 Å
      maxLength: number;
      enabled: boolean;
      style: BondStyle;
      autoGenerated: boolean;
    }
    ```
  - `ViewportSettings`：
    - 新增 `bondSpecs: BondSpec[]`、`bondRulesMode: 'auto' | 'custom'`、`completeBoundaryLigands: boolean`（預設 `true`）。
    - 移除 `bondTolerance`（若為平滑銜接 Phase 3 拆階段建置，於 Phase 1 即可直接從 `ViewportSettings` 移除並於相關元件清理，或註明於 `projectArchive` 反序列化時靜默忽略舊欄位）。
  - `SceneBond` 新增 `style: BondStyle` 與 `specId: string`；`SceneAtom` 保留既有 `atomId` / `sourceAtomId` 契約並標記 `isBoundaryCompleted?: boolean`。
- **升級 `src/viewer/sceneBuilder.ts`**：
  - 建構化學鍵全面改採 `bondSpecs`（篩選 `enabled === true` 且距離落於 `[minLength, maxLength]`，並套用 `H` 最高配位數 `1` 過濾規則）。
  - **實作 VESTA Boundary Mode 2（`completeBoundaryLigands === true`）**：
    1. 先生成符合 `boundaryRange` 的主繪圖區原子（`primaryAtoms`）。
    2. 針對所有啟用的 `BondSpec`，對每個落在主繪圖區內的 `elementA`（中心原子；若為同種元素或純非金屬共價鍵則雙向檢索），以動態格層週期性搜尋找出 `[minLength, maxLength]` 內的 `elementB` 鄰居：
       - 若該鄰居影像 `(atomIndex, ix, iy, iz)` 已在原子表中，直接建立鍵結。
       - 若該鄰居落在主繪圖區外，將其補入為 `isBoundaryCompleted = true` 的配體原子（以 `(atomIndex, ix, iy, iz)` 嚴格去重）並建立鍵結。
    3. **有限度有機分子補齊（Bounded Molecular Completion）**：針對純非金屬共價鍵（雙端皆屬 `H, C, N, O, S, P` 且不屬於金屬配位），允許沿共價鍵做有限度 BFS 補齊跨邊界的完整小分子（單分子上限 `64` 顆原子、不跨入任何金屬／離子鍵），確保雜化鈣鈦礦中的有機陽離子與分子晶體完整無斷裂且絕不無限擴張。
    4. 當 `completeBoundaryLigands === false` 時，嚴格只連接主繪圖區內部原子（等同 VESTA Boundary Mode 1）。
  - 維持 `'polyhedral'` 模式正確運作：當隱藏被已渲染多面體包覆的中心原子與內部配位鍵時，同步包含邊界補齊所產生的八面體內部鍵。

### 2.4 狀態管理與 `.cellstudio` 存檔同步（`src/hooks/`、`src/io/projectArchive.ts`）
- **`useViewportSettings.ts` & `workspaceTabs.ts`**：
  - 載入新結構或開啟新分頁時（`bondRulesMode === 'auto'`），自動呼叫 `detectBondSpecs(structure)` 填入初始 `bondSpecs`。
  - 使用者編輯任一規則（切換啟用、修改 `Min/Max`、切換實線／虛線、新增或刪除規則）時，自動將 `bondRulesMode` 設為 `'custom'`，並於分頁快照中完整保存。
  - 提供「重新自動偵測（`resetBondSpecsAuto()`）」動作，依當前結構重算並回復 `bondRulesMode = 'auto'`。
  - 若結構發生元素取代編輯（如將 1 顆 `Pb` 換成 `Sn`）：於 `'auto'` 模式下自動重算補入 `Sn-Br`；於 `'custom'` 模式下保留使用者自訂規則，同時自動追加新出現元素之建議規則，避免取代後新原子無鍵結。
- **`src/io/projectArchive.ts`**：
  - 序列化與反序列化 `bondSpecs`、`bondRulesMode`、`completeBoundaryLigands`。
  - 向下相容 M9.7 及更早版本之 `.cellstudio` 檔案：若檔案不含 `bondSpecs`（僅含舊 `bondTolerance`），靜默忽略 `bondTolerance` 並自動以 `detectBondSpecs` 生成精準規則。

### 2.5 Phase 1 單元測試（`tests/`）
- 新增 **`tests/viewer/bondDetection.test.ts`**：
  - **5 原子理想立方 $\text{CsPbBr}_3$**（$a = 6.00\text{ \AA}$）：驗證 `Pb-Br` 啟用且截斷精準包住 `3.00 Å`、`Cs-Br` 存在清單但 `enabled: false`、`Br-Br` / `Pb-Pb` / `Cs-Pb` 不存在；驗證 Boundary Mode 2 將邊界 `Pb` 補齊為完整 6 配位（無斷鍵）。
  - **$2\times2\times2$ 拉伸／畸變摻雜超胞**（$\text{Cs}_8\text{Pb}_7\text{Sn}_1\text{Br}_{24}$，含刻意拉長至 `3.25 Å` 的 `Pb-Br` 鍵）：驗證 `Pb-Br`、`Sn-Br` 皆啟用且不斷鍵，`Cs-Br` 預設停用。
  - **氧化物鈣鈦礦 $\text{SrTiO}_3$**（$a = 3.91\text{ \AA}$）：驗證 `Ti-O` 啟用（`maxLength` 落於 `~2.10–2.45 Å`，不吞第二近鄰）、`Sr-O` 預設停用。
  - **二元離子鹽 $\text{NaCl}$**：驗證唯一陽離子對 `Na-Cl` 預設 `enabled: true`。
  - **純金屬／單質（`Si`、`hexagonal_hcp.vasp`）**：驗證同種原子正確成鍵。
  - **雜化／分子晶體（`h2o_molecule.xyz` 與模擬含 `C, N, H, Pb, I` 結構）**：驗證 `O-H` / `C-N` / `C-H` / `N-H` / `Pb-I` 全數準確且 `H` 配位數不超過 `1`。
  - **無序重疊 CIF（`disordered_and_dup.cif`）**：驗證 `minLength = 0.40 Å` 正確過濾超近重疊假鍵。
  - **三斜晶胞（`triclinic_perovskite.vasp`）**：驗證動態格層搜尋與邊界補齊零遺漏。
- 同步更新 `tests/viewer/sceneBuilder.test.ts`、`tests/io/projectArchive.test.ts`、`tests/hooks/workspaceTabs.test.ts`。

---

## 3. Phase 2：3D 虛線鍵結渲染、邊界補齊整合與高解析 PNG 同步（`src/renderer/`）

**修改範圍**：`src/renderer/CrystalViewport.ts`、`src/renderer/PolyhedraLayer.ts`、`src/viewer/polyhedra.ts`（如需邊界補齊多面體整合）、`tests/`。

### 3.1 實體 3D 分段虛線鍵結（`CrystalViewport.ts`）
- 支援依 `SceneBond.style` 分流渲染 `'solid'` 與 `'dashed'` 化學鍵：
  - **實線（`solid`）**：維持既有 `v0.10.8` 雙半鍵圓柱 `InstancedMesh`（預設半徑 `0.09 Å`）與全部 4 種材質風格（`standard` Blinn-Phong、`glossy`、`matte`、`toon`）。
  - **虛線（`dashed`）**：將每條虛線鍵沿鍵軸向量切分為等間距之 3D 迷你圓柱分段（例如依鍵長動態計算 `5–9` 段，段長約佔 `55%`、空隙約 `45%`，略細於實線約 `0.85×` 半徑），並依中點自然繼承兩端原子之半鍵元素顏色（整合至既有 `InstancedMesh` 批次渲染，零額外 Draw Call 爆炸）。
  - 確保虛線分段完整支援：
    - `standard`（Blinn-Phong）、`glossy`、`matte`、`toon` 全部 4 種著色風格；
    - `silhouetteOutline`（外輪廓描邊）與 `depthCueing`（景深霧化）；
    - `WebGLContextRestored` 復原與 `dispose()` 記憶體釋放。

### 3.2 邊界補齊原子與多面體／拾取協同
- **拾取與選取安全**：點選或量測邊界補齊產生的配體原子（`isBoundaryCompleted: true`）時，完整對應回原結構 `sourceAtomId` 並正確呈現方案 A 純輪廓選取外框，絕不導致點擊錯位或崩潰。
- **配位多面體一致性**：確認當 `completeBoundaryLigands === true` 且啟用 `PolyhedraLayer` 時，邊界處的八面體能與補齊後的配體鍵完美對齊（不出現鍵伸出邊界但多面體被切半，或多面體在外面懸空沒鍵的視覺錯位）。

### 3.3 高解析 PNG 出圖同步（`CrystalViewport.captureSnapshot`）
- 確認白底、深色底與透明背景高解析 PNG 出圖 100% 忠實還原虛線鍵結分段、半鍵配色、邊界補齊後的完整八面體與 `v0.10.8` Blinn-Phong 光學質感。

---

## 4. Phase 3：`Display` 面板 VESTA 式鍵結規則表 UI、多面體同步與基準文檔收尾

**修改範圍**：新增 `src/components/BondRulesSection.tsx`，更新 `src/components/ControlPanel.tsx`、`src/components/PolyhedraSection.tsx`、`src/App.tsx`、`src/i18n/en.ts`、`src/i18n/zh-TW.ts`、`docs/ARCHITECTURE.md`、`docs/COMPONENTS.md`、`docs/DECISIONS.md`、`PROJECT_STATE.md`。

### 4.1 移除舊 `bondTolerance` 滑桿並整合 `BondRulesSection.tsx`
嚴守 `docs/DESIGN_SYSTEM.md`（髮絲線分區、零嵌套圓角卡片、零裝飾膠囊、所有文字 `>= 13px`、`tabular-nums` 等寬數字、零 `transition-all`、零 em-dash、按鈕一律使用 `Button` 原語與 `useTactilePress`）：
1. **移除舊滑桿**：自 `ControlPanel.tsx` 的「顯示與球棍比例」區段移除原 `鍵長容差（Bond tolerance）` 滑桿，保留原子半徑倍率、鍵半徑、幾何模式（球棍／填充／棍狀／多面體）與邊界設定。
2. **新增可折疊分區「化學鍵規則（Bond Rules）」**（於 `Display` 分頁中，預設展開，標題旁以簡潔純文字顯示已啟用規則數如 `2 / 3`）：
   - **頂部控制列**：
     - 「補齊晶胞邊界配體（Complete boundary ligands）」開關（`Switch` 原語，預設開啟），簡短說明對應完整多面體／分子顯示。
     - 「重新自動偵測」按鈕（若使用者修改過規則呈現可用狀態，點擊重算並恢復自動模式）。
   - **元素對規則清單**：每列緊湊排版（支援手機 `390px` 與桌面 `344px` 不溢出不折壞）：
     - 啟用開關（核取方塊／切換鈕，例如於 $\text{CsPbBr}_3$ 可一鍵開啟預設關閉的 `Cs-Br`）。
     - 元素對標籤（附兩端即時解析之元素色點，使用連字號如 `Pb-Br`）。
     - `Min` 與 `Max`（單位 `Å`）數字輸入框（`inputMode="decimal"`，步進 `0.05`，防呆限制 `0 <= min < max <= 10`）。
     - 樣式切換鈕：`實線` / `虛線`（明確狀態提示，點擊即時切換 3D 畫面）。
     - 刪除按鈕（移除不需要的自訂規則）。
   - **「新增元素對」精簡列**：提供來源結構之元素 A、元素 B 下拉選單與「新增」按鈕；加入時自動以 `createDefaultBondSpecForPair` 預填物理合理 `Min / Max` 並立即啟用（若該元素對已存在則自動啟用並提示，不重複新增）。

### 4.2 配位多面體規則同步（`PolyhedraSection.tsx`）
- 新增多面體規則或調整中心／配體元素對時，若 `bondSpecs` 中存在對應元素對規則，自動預填該規則之 `maxLength` 作為多面體預設截斷半徑；並於多面體規則項目提供輕量「同步鍵結上限」快捷動作，讓鍵結與多面體口徑一鍵對齊。

### 4.3 雙語文案與基準文檔同步（AI Studio 端於 Phase 3 一併完成）
- 同步更新 `src/i18n/en.ts` 與 `src/i18n/zh-TW.ts`，通過 `tests/i18n/i18n.test.ts`。
- 同步更新基準文檔：
  - `docs/ARCHITECTURE.md`（補入 `bondChemistry.ts`、`bondDetection.ts` 與 VESTA Boundary Mode 2 流程）。
  - `docs/COMPONENTS.md`（補入 `BondRulesSection.tsx` 並移除舊 `bondTolerance` 描述）。
  - `docs/DECISIONS.md`（補記 M9.9 決策：三層混合化學鍵引擎 + Hoppe ECoN 自適應截斷、多元離子晶體 $A$ 位預設關閉但留表可切、VESTA Boundary Mode 2 單步補齊與有限度分子補齊、3D 實體分段虛線鍵、全面取代 `bondTolerance` 與舊檔向下相容）。
  - `PROJECT_STATE.md`（標記 M9.9 完成、更新版本 `v0.10.9` 與最新測試統計）。

---

## 5. 驗收標準（AI Studio 端執行）
1. **建置與測試**：`npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過，包含新增 `tests/viewer/bondDetection.test.ts` 與全部既有測試。
2. **靜態紅線掃描**：`docs/DESIGN_SYSTEM.md` 全部 6 項掃描皆為 **0 筆命中**（零 `< 13px`、零 `transition-all`、零硬編碼色票、零 em-dash、零裝飾膠囊、`ImportModal` 無 `accept=`）。
3. **隔離驗證**：`src/core/`、`src/editor/`、`src/symmetry/`、`src/analysis/`、`src/project/` 與 `src/io/`（`projectArchive.ts` 除外）全數零異動；`package.json` 零新增依賴。
4. **實機場景與視覺檢查（桌面 `1280×720` + 行動 `390×844`，Light / Dark 雙主題）**：
   - 開啟 5 原子與 $2\times2\times2$ 摻雜 $\text{CsPbBr}_3$：預設僅畫完整 `Pb-Br` / `Sn-Br` 八面體骨架（邊界八面體完整無截斷），`Cs-Br` 位於規則清單預設關閉；一鍵勾選 `Cs-Br` 並切為「虛線」，畫面立即呈現清晰 3D 雙色分段虛線。
   - 關閉「補齊晶胞邊界配體」開關，確認邊界外配體即時收起（切回嚴格晶胞內裁切）；重新開啟即時還原。
   - 開啟 `SrTiO3`、`NaCl`、`hexagonal_hcp.vasp`、`h2o_molecule.xyz`、`triclinic_perovskite.vasp`：各類晶體鍵結皆自動精準，無蜘蛛網誤連與異常斷鍵。
   - 透過 `SnapshotModal` 匯出白底／透明背景 PNG，確認虛線鍵與邊界補齊八面體 100% 還原。
   - 儲存並重新匯入 `.cellstudio` 專案檔，確認自訂規則、虛線樣式與邊界開關完整還原；匯入舊版（含 `bondTolerance`）專案檔可正常開啟無報錯。
