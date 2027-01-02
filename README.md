<!-- tpl: README v1.0 | snapshot: software-dev-aistudio/v1.6.0 -->
<a id="top"></a>

<div align="center">

<img src="docs/images/logo-transparent-512x512.png" alt="CellStudio logo" width="144" />

# CellStudio

**純前端離線 VASP 晶體結構編輯、能帶／DOS 與超胞能帶反折疊 PWA**<br />
*Client-side offline PWA for VASP crystal structure editing, band/DOS plotting, and supercell band unfolding*

<p>
  <a href="https://cool-chi.github.io/cell-studio/"><img src="https://img.shields.io/badge/Launch_Live_PWA-2563EB?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Launch Live PWA" /></a>
</p>

<p>
  <a href="#zh-tw">繁體中文</a> · <a href="#en">English</a>
</p>

<p>
  <a href="https://github.com/Cool-Chi/cell-studio/actions/workflows/deploy.yml"><img src="https://img.shields.io/github/actions/workflow/status/Cool-Chi/cell-studio/deploy.yml?style=flat-square&label=Deploy%20PWA&logo=githubactions&logoColor=white" alt="Deploy PWA Status" /></a>
  <a href="https://github.com/Cool-Chi/cell-studio/releases"><img src="https://img.shields.io/github/v/release/Cool-Chi/cell-studio?style=flat-square&label=Version&color=1D4ED8" alt="Latest Release" /></a>
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.7" />
  <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/Three.js-0.172-000000?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js 0.172" />
  <img src="https://img.shields.io/badge/Vite-6%20%2B%20PWA-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite 6 + PWA" />
  <img src="https://img.shields.io/badge/Spglib-moyo--wasm%200.22-047857?style=flat-square" alt="moyo-wasm 0.22" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0F766E?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <a href="#zh-features">核心功能</a> ·
  <a href="#zh-showcase">畫面預覽</a> ·
  <a href="#zh-compat">跨裝置支援</a> ·
  <a href="#zh-quickstart">快速開始</a> ·
  <a href="#zh-docs">架構文件</a> ·
  <a href="https://github.com/Cool-Chi/cell-studio/issues">回報問題</a>
</p>

</div>

---

<a id="zh-tw"></a>

## 繁體中文

<details>
<summary>快速目錄 / Table of Contents</summary>

- [簡介與畫面預覽](#zh-showcase)
- [核心功能](#zh-features)
- [瀏覽器與跨裝置支援](#zh-compat)
- [快速開始與開發指令](#zh-quickstart)
- [架構與文件索引](#zh-docs)
- [不在範圍內的功能](#zh-scope)
- [Switch to English](#en)

</details>

<a id="zh-showcase"></a>

### 簡介與畫面預覽

CellStudio 是執行於瀏覽器的 VASP 結構檢視、晶體編輯、能帶／態密度（DOS）與超胞能帶反折疊（Band Unfolding）工具，採純前端與離線 PWA 架構。所有結構解析、Web Worker 能帶反折疊、`@spglib/moyo-wasm` 對稱性計算與 IndexedDB 二進位快取都在本機完成，不需後端伺服器，在桌面、平板（含觸控筆）與手機上都能直接開啟計算目錄。

> [!TIP]
> 開啟 [Live PWA (GitHub Pages)](https://cool-chi.github.io/cell-studio/) 即可安裝離線應用程式；所有檔案皆僅於瀏覽器本機端讀取與處理，不會上傳至任何伺服器。

<div align="center">
  <p>
    <img src="docs/images/preview-desktop-3d.png" alt="CellStudio 桌面版 3D 晶體結構檢視與編輯" width="920" /><br />
    <sub>桌面版: 3D 晶體結構檢視與專案樹 (CsPbBr3)</sub>
  </p>
  <p>
    <img src="docs/images/preview-desktop-electronic.png" alt="CellStudio 桌面版能帶結構與態密度 (DOS)" width="920" /><br />
    <sub>桌面版: 能帶結構, LORBIT=11 軌域投影與態密度 (DOS)</sub>
  </p>
  <table>
    <tr>
      <td align="center">
        <img src="docs/images/preview-mobile-3d.png" alt="CellStudio 行動版 3D 晶體結構檢視" width="300" /><br />
        <sub>行動版: 3D 晶體結構檢視</sub>
      </td>
      <td align="center">
        <img src="docs/images/preview-mobile-electronic.png" alt="CellStudio 行動版能帶結構與態密度 (DOS)" width="300" /><br />
        <sub>行動版: 能帶結構與態密度 (DOS)</sub>
      </td>
    </tr>
  </table>
</div>

---

<a id="zh-features"></a>

### 核心功能

- **內建 CsPbBr3 VASP 專案範本**: 首次開啟且尚無本機專案時自動以純記憶體會話載入完整立方鈣鈦礦 `CsPbBr3` 範例 (含弛豫結構, `band/` `LORBIT=11` `PROCAR` 軌域投影與 `dos/` 態密度, 零 IndexedDB 寫入且離線靜默降級), 亦可隨時於匯入彈窗一鍵重新載入.
- **VASP 與多格式讀寫**：支援 VASP 4/5（含各種縮放因子、非連續重複元素、Fortran `D` 記號與 `Selective dynamics`）、CIF 1.1、XYZ 與 `.cellstudio.json` 工作區快照。檔案選擇器不設 `accept` 副檔名過濾，方便行動裝置開啟無副檔名的 `POSCAR`／`CONTCAR`；匯出時會檢查元素順序是否異動並提示核對 `POTCAR`。
- **多專案管理、雙軌側欄與唯讀檢視器**：直接掛載本機計算資料夾句柄或惰性解壓 `.zip`（掃描期不讀取 `WAVECAR`／`CHGCAR` 本體，其中 `WAVECAR` 僅保留路徑索引供反折疊按需切片），支援頂部多專案即時切換與 IndexedDB v3 動態快取配額；側欄提供 `Overview`（融合電子群組與純 3D 容器、Compact Folders）與 `Files`（原始目錄瀏覽，含 `INCAR`／`KPOINTS`／`OSZICAR`／`OUTCAR` 與腳本檔）雙軌視圖，內建零依賴唯讀文字檔檢視器與雙引擎資料夾同步。
- **能帶結構、DOS 與帶邊分析**：以單一 `[3D | 能帶與 DOS]` 按鈕切換視圖（共用同一個 WebGL Context，不重新載入畫面），雙視圖共用分頁列支援最多 16 張電子結構分頁、4 槽位 RAM LRU 熱快取與每專案獨立工作區快照。原生 SVG 繪圖引擎搭配專屬 ES Web Worker 零複製串流解析大型 `DOSCAR`／`PROCAR`（支援百 MB 級檔案、即時進度與硬搶佔取消），支援 HSE06 混合權重濾波、Fortran 缺 `E` 指數與固定欄寬黏連容錯、非共線 SOC 16 欄消歧與 `LORBIT=12` `phase` 相容、手動 $E_F$ 即時能隙重算、拋物線載子有效質量（$m_e^*, m_h^*$ 各向異性與 $R^2$ 品質評估）、VBM／CBM 簡併帶群主導軌域歸屬與 `LORBIT=11` 次軌域展開、`2.5×` 放大鏡，以及 `.svg` 與 300／600 DPI `.png` 匯出。
- **超胞能帶反折疊（Band Unfolding）**：涵蓋前處理 `KPOINTS` 產生器（支援 $3\times 3$ 整數矩陣自動反推、Bravais 路徑預設、PBE `Reciprocal` 去重與 Hybrid HSE06 `IBZKPT` 整合）與後處理 ES Module Web Worker 演算（支援原生句柄、獨立檔與無壓縮 `.zip` 之 O(1) `WAVECAR` 切片，`ISPIN=1/2`、非共線 `SOC`、條件式 `vasp_gam` `NGXhalf`/`NGZhalf` 半網格切換、缺漏 k 點分級診斷告警與 `PROCAR` 軌域對齊）。繪圖採 100% 向量雙弧複合 `<path>` 權重散點、支援能隙幽靈能帶過濾與出版匯出，並僅快取壓縮結果至 IndexedDB。
- **化學鍵偵測與 3D 著色**：結合動態格層掃描、Cordero／Shannon 鍵長護欄與 Hoppe ECoN 首殼層截斷，支援 Boundary Mode 2 晶胞邊界配體補齊、分段虛線鍵、`Standard`／`Glossy`／`Matte`／`Toon` 四種著色風格、`CPK`／`VESTA`／`Muted` 色盤與最高 4K 透明／白底 PNG 出圖。
- **定量結構分析與批次比對**：即時計算參考基準 $\Delta V\%$、智慧 $Z$ 值與偽立方常數 $a_{\mathrm{pc}}$、Shannon (1976) 容忍／八面體因子 $(t, \mu)$，以及 $BX_6$ 畸變指數 $(D, \sigma^2, \phi)$；批次總表可勾選超過 16 分頁上限的專案節點並匯出 Markdown 或 CSV。
- **晶體編輯與離線空間群**：支援最多 16 個工作分頁、50 步不可變 Undo／Redo、元素置換與增刪原子、$3\times 3$ 擴胞、對齊 $+z$ 軸的 `(hkl)` 表面切層、`MAGMOM`／弛豫位移 3D 向量場，以及按需載入 `@spglib/moyo-wasm` 的 230 種空間群與 Wyckoff 識別。
- **跨裝置介面與雙語支援**：依桌面、平板、觸控筆與行動裝置自動切換四態右側面板與抽屜手勢，動效以原生 `ref` 操作合成層屬性（支援 `prefers-reduced-motion`），內建 Zen 純淨模式、`en`／`zh-TW` 雙語與 PWA 更新防護。

<details>
<summary>展開技術規格與演算法細節</summary>

1. **多格式 I/O 與專案存檔（`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`）**
   - 解析 VASP 4/5、三種縮放因子（正數統一縮放、負數目標體積、三軸獨立縮放）、非連續重複元素、Fortran `D` 科學記號、`Selective dynamics` 與 `CONTCAR` 尾端速度向量截斷。
   - 支援自動格式偵測、CIF 1.1 對稱展開與 `Cartn` 退回、標準／Extended XYZ 讀寫，以及 `.cellstudio.json` 完整工作區快照還原（相機視角、配色、鍵結規則、晶面與向量場）；全站 `<input type="file">` 與 `showOpenFilePicker()` 均不設 `accept` 或副檔名白名單。
   - 匯出 `POSCAR` 固定採 Unix `LF`（`\n`）、無 BOM、第 2 行正規化 `1.0` 與清理 `-0.0`；元素順序異動時主動提示核對 `POTCAR`。
2. **多專案檔案樹、雙軌側欄、唯讀檔案檢視器與資料夾同步**
   - 支援本機計算資料夾（原生 File System Access 句柄）與零依賴惰性 `.zip` 匯入（掃描期對 `WAVECAR` / `CHGCAR` 零 `getFile()`；`CHGCAR` 直接忽略，`WAVECAR` 僅記為 `CalculationBundle.wavecarFile` 供按需切片；其餘檔案採 `handle-lazy` 索引與 Read-Through 單檔快取，設 `256 MB` 解壓上限）；頂部多專案切換器支援多專案即時切換、快取用量顯示與單專案清除／移除。
   - 側欄採 `Overview`（融合電子群組與純 3D 容器、Compact Folders 壓縮、由下而上語意分類 Primary 與 `conv`/`test`/`relax`/`scf`/`bulk/*` 輔助計算並支援持久化手動配對）與 `Files`（原始目錄瀏覽，擴充支援 `INCAR`、`KPOINTS`、`OSZICAR`、`OUTCAR`、`*.slurm`、`*.py` 等檔案）雙軌視圖；內建三層解耦唯讀文字檔檢視器（`<= 2 MB` 全文／`> 2 MB` `128 KB` Head 與 `256 KB` Tail 切片、虛擬捲動與 `Ctrl/Cmd+F` 搜尋，嚴格零寫入 IndexedDB）。
   - 雙引擎動態同步：Desktop Chromium 133+ 使用 `FileSystemObserver` 即時監聽；Chrome Android 132+ 採前景 `'active-only'` 輕量探測＋手動同步，搭配頂部異動提示條；`diffEngine` 放行 `WAVECAR` 磁碟覆寫事件以自動失效過期反折疊快取。原生與非句柄環境皆支援 Write-Through＋Cache-First IndexedDB v3 `Float32Array` 二進位快取（動態配額 `50/80 MB × N`，受全域 `250/320 MB` 與 `25%` 剩餘空間鉗制，採三階段跨專案 LRU 且具備 `onversionchange` / `onclose` 斷線自癒）。
3. **VASP 能帶結構（Band Structure）、態密度（DOS）與帶邊分析**
   - 單一 `[3D | 能帶與 DOS]` 雙向切換（保留單一 WebGL Context、0px 位移鎖定），雙視圖共用統一分頁列支援最多 16 張電子結構分頁、4 槽位 RAM LRU 熱快取池（連動資料夾同步失效）與每專案獨立 3D／電子工作區快照（跨專案全域 `anyTabDirty` 防護），搭配同材料快取連動與頂列原地串流進度條。
   - 專屬 ES Web Worker (`src/workers/electronicParser.worker.ts`) 以零複製三源輸入與單趟位元組掃描解析大型 `DOSCAR` 與 `PROCAR`（支援百 MB 級檔案、即時百分比進度與單次任務 `worker.terminate()` 硬搶佔取消）；內建 HSE06 混合權重自動濾波、Fortran 缺 `E` 指數與固定欄寬黏連容錯、非共線 SOC 16 欄 `DOSCAR` 消歧、`LORBIT=12` `phase` 區塊相容與 `ISPIN=1` 佔據數歸一化。
   - 零依賴 SVG 繪圖引擎支援 `EIGENVAL`、`PROCAR` 投影能帶（Colorline 漸層著色與 Fatband 粗細映射）、`DOSCAR` Total & PDOS（高斯展寬、DOS 軸預設 `120` 範圍 `10..200` 與軌域差異線型）、Band + DOS 共 Y 軸聯圖、倒晶格 $k$ 路徑與斷點 `X|K` 校正、跨目錄自洽 $E_F$（讀檔尾 `256 KB` `OUTCAR` 多候選輪詢，並支援手動 $E_F$ 即時重算能隙與無 $E_F$ 絕對能量軸回退）及 `ISPIN=2` 自旋極化（鏡像 DOS 與雙自旋能帶）。
   - 支援自動能隙（$E_g$）與直接／間接判定、簡併 VBM/CBM 循環標註、純無頭拋物線載子有效質量（$m_e^*, m_h^*$ 各向異性分支、斷點與重複頂點隔離、$R^2$ 品質評估）與 VBM/CBM 簡併帶群主導軌域歸屬（支援 `LORBIT=11` `lm` 次軌域展開與純文字剪貼簿摘要，零 IndexedDB 落盤）、能隙區斷口（Energy Axis Break `//`）、`[-8, +8]` eV 能量視窗與 `Full range / Auto` 切換、跨群組鎖定能量視窗與偏好持久化、滑鼠／觸控筆懸停與 `2.5×` 放大鏡（含前 3 大軌域佔比讀數），以及預設白底（Publication Light）`.svg` 與 300 / 600 DPI `.png` 匯出。
4. **超胞能帶反折疊（Band Unfolding）前處理、Worker 演算與向量散點繪圖**
   - 前處理 `UnfoldingKpointsModal`（`React.lazy` 獨立分包）可從 `SupercellModal`、`EditorToolbar` 或 `ElectronicUnfoldingSection` 開啟，支援選擇目前 3D 分頁或專案 `POSCAR` 作為原胞、手動輸入或反推 $3\times 3$ 整數轉換矩陣 $M$（非整數殘差 `> 0.05` 顯示警示）、選用 Bravais 高對稱路徑預設與調整段點數、切換 PBE `Reciprocal` 去重與 Hybrid HSE06（整合 `IBZKPT` SCF 網格），並輸出含 `# CellStudio-Unfold v1` 中繼註解之 Unix `LF` 無 BOM `KPOINTS`。
   - 無頭核心（`src/analysis/electronic/unfolding/`）搭配 ES Module Web Worker（`src/workers/bandUnfolding.worker.ts`，無 Worker 環境自動降級主執行緒），透過原生句柄、獨立 `WAVECAR` 或 Store-only `.zip` 進行 O(1) 隨機切片讀取；支援 `WAVECAR` `45200`/`45210`、`ISPIN=1/2`、非共線 `SOC` 旋量與條件式 `vasp_gam`（`NGXhalf`/`NGZhalf`）半網格覆寫，以零 3D 網格 $O(N_{\text{pw}})$ 反轉迴圈計算光譜權重、透過 `primToSuperKIndex` 對齊 `PROCAR` 軌域投影，並於控制區呈現缺漏 k 點分級診斷告警橫幅。
   - 嚴禁將原始 `WAVECAR` 寫入 IndexedDB；僅快取壓縮後的 `UnfoldedBandData` 至 `electronic_cache`（Cache-First 查詢＋4 槽位 RAM 熱快取），並於取消、切分頁、切專案與重載過期資源時以 `AbortController` 中止在途任務。繪圖端以量化雙弧複合 `<path>`（`< 60` DOM 節點）呈現 `monochrome` / `weight-colormap` / `projected` 散點，同步支援 `2.5×` 放大鏡、Crosshair 權重讀數（`P 0.xx`）、幽靈能帶能隙過濾與單源 `.svg` / 300、600 DPI `.png` 匯出。
5. **化學鍵引擎、視覺著色風格與元素配色系統**
   - 三層混合化學鍵偵測（動態格層 Periodic Image Shell Search、Cordero 共價／Shannon 離子護欄、Hoppe ECoN 自適應首殼層截斷）、VESTA Boundary Mode 2 邊界配體補齊、單批次 3D 實體實線／偶數分段虛線鍵與鍵結規則表 UI。
   - 提供 `Standard` / `Glossy` / `Matte` / `Toon` 四種著色風格、外輪廓描邊、景深霧效（透明 PNG 自動隔離）、`CPK` / `VESTA` / `Muted` 三套色盤與三層覆寫優先級（全域基礎色盤可跨分頁選擇性同步，並連動 3D 結構與能帶／PDOS 曲線色）、多面體優先模式與螢幕空間選取／量測純輪廓。
6. **定量晶體結構分析與批次基準總表**
   - `分析` 分頁採等寬摘要折疊區段，計算基準對照 $\Delta V\%$ 與三軸變化、智慧 $Z$ 值與偽立方常數 $a_{\mathrm{pc}} = (V/Z)^{1/3}$、Shannon (1976) 離子半徑容忍因子 $t$ 與八面體因子 $\mu$（含 Sn/Mn 價態預設）、三模式鍵長／陽離子間距、$BX_6$ 畸變指數 $D$、鍵角變異數 $\sigma^2$、傾角 $\phi$ 與 3D 高亮聯動；分析層設 `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 防護極端扁平晶胞。
   - `BatchAnalysisModal` 支援「已開啟分頁」與「專案勾選節點」雙來源批次對照（自動對齊專案基準），可複製 Markdown 報表或匯出 UTF-8 CSV。
7. **互動編輯、表面切層、對稱性與高解析 PNG 出圖**
   - 多晶體分頁上限 16（單擊專案節點直接開啟固定分頁，首次點擊自動替換未改動範例分頁）；支援批次選取、置換、刪增原子（`> 2000` 原子自動關閉鍵結／多面體）、位移、`Selective dynamics`、$3\times 3$ 擴胞、`(hkl)` 表面切層（對齊 $+z$ 相容 `IDIPOL = 3`）、`(hkl)` 密勒晶面與 3D 向量場（`MAGMOM` / 三欄表 / 自適應 MIC 弛豫位移差）。
   - 按需動態載入 `@spglib/moyo-wasm` 離線偵測 230 種空間群、Wyckoff 等效軌道與慣用／原胞標準化；支援最高 4K 透明／白底／畫布背景 PNG 出圖、軟體 WebGL `fenceSync` 釋放與 `webglcontextlost` 自動恢復。
8. **跨裝置自適應、無頭模組架構與靜態守門**
   - 雙軸 `DeviceProfile` 依裝置與輸入型態切換四態右側面板（`docked` / `overlay-drawer` / `compact-landscape` / `bottom-sheet`）與雙態左側專案樹，粗指標裝置自動放大熱區至 `>= 36px`。
   - 固定側欄平滑滑動、行動端三段磁吸底部抽屜、左右雙向覆蓋抽屜滑動關閉與主題切換動效皆採零 React Re-render 實作；提供 Zen 模式（`F`）、快捷鍵彈窗（`?`）、PWA `prompt` 更新與未存檔分頁確認、分層 `ErrorBoundary` 與 `en` / `zh-TW` 雙語介面。
   - 全站採無頭與渲染嚴格分層架構（`src/renderer/Viewport*.ts`、`src/project/{storage,sync,grouping,scanner}/`、`src/hooks/{project,electronic,viewport,analysis}/` 零 React 控制器、`src/analysis/electronic/{plot,unfolding}/` 與 `src/workers/`），並透過 `scripts/verify-guards.mjs` 靜態 AST 守門維持 0 循環依賴與 0 分層違規。

</details>

---

<a id="zh-compat"></a>

### 瀏覽器與跨裝置支援

| 裝置 / 瀏覽器 | 原生句柄持久化 | 資料夾動態同步 | 離線與電子結構快取 | 介面佈局與輸入 |
|---|---|---|---|---|
| **Desktop Chromium 133+** (Chrome / Edge) | ✅ 本機資料夾與 `.zip` 句柄 | ✅ `FileSystemObserver` 即時監聽 | ✅ Workbox 預快取 + IndexedDB v3 二進位秒開 | 固定雙側欄工作區與鍵盤快捷鍵 |
| **平板／觸控筆混合裝置** (iPad / Android 平板 / Surface) | ⚡ 依瀏覽器核心支援（Android Chrome 132+ 原生／iPad 降級） | ⚡ 前景探測或手動同步 | ✅ IndexedDB v3 結構與解析快取 | 桌面級比例 SVG、懸停準星與 `2.5×` 長按放大鏡、`>= 36px` 熱區 |
| **Chrome Android 132+** | ✅ 本機目錄／`.zip` 句柄與 `handle-lazy` 索引 | ⚡ 前景 `'active-only'` 探測＋手動同步鈕 | ✅ Write-Through + Cache-First `Float32Array` 快取 | 三段磁吸底部抽屜、雙向覆蓋側欄滑動關閉 |
| **Safari / Firefox 等現代瀏覽器** | ⚠️ 降級為傳統資料夾／`.zip` 選取匯入 | ⚠️ 透過重新匯入更新 | ✅ 完整 Workbox 離線支援與 IndexedDB v3 快取 | 響應式抽屜自適應與完整 3D／SVG 功能 |

---

<a id="zh-quickstart"></a>

### 快速開始與開發指令

環境需求：**Node.js 20+**（GitHub Actions CI 使用 **Node.js 22**）。

```bash
git clone https://github.com/Cool-Chi/cell-studio.git
cd cell-studio
npm install
npm run dev
```

常用指令（定義於 `package.json`）：

| 指令 | 執行內容 | 用途 |
|---|---|---|
| `npm run dev` | `vite` | 啟動本機開發伺服器 |
| `npm run typecheck` | `tsc --noEmit` | TypeScript 嚴格型別檢查 |
| `npm run guard` | `node scripts/verify-guards.mjs` | 零依賴 AST 靜態守門（設計系統紅線、分層邊界、0 循環依賴） |
| `npm test` | `vitest run` | 執行全部單元與 Hook 回歸測試 |
| `npm run build` | `vite build` | 建置正式版與 PWA Service Worker（子路徑可用 `VITE_BASE_PATH=/cell-studio/`） |
| `npm run check` | `tsc --noEmit && npm run guard && vitest run && vite build` | 發版前型別、守門、測試與建置總驗證 |

> [!TIP]
> Windows PowerShell 環境請執行 `npm.cmd run check`；模擬 GitHub Pages 子路徑建置時先設定 `$env:VITE_BASE_PATH='/cell-studio/'`。

---

<a id="zh-docs"></a>

### 架構與文件索引

| 文件 | 說明 |
|---|---|
| [`AGENTS.md`](AGENTS.md) | 專案治理憲法、路由表、開發鐵律與發版邊界 |
| [`PROJECT_STATE.md`](PROJECT_STATE.md) | 目前版本, 實測基準 (檔數, 測試數與各項統計單一來源), 里程碑紀錄與 `src/` / `tests/` 檔案結構 |
| [`CHANGELOG.md`](CHANGELOG.md) | 繁體中文版本更新歷史與 Keep a Changelog 發版紀錄 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 單向資料流、無頭與渲染分層隔離矩陣、座標／`renderOrder` 慣例與 `manualChunks` 分包策略 |
| [`docs/COMPONENTS.md`](docs/COMPONENTS.md) | UI 元件索引與切片邊界（`RightPanelShell`、`InspectorPanel`、`ProjectTreeSidebar`、繪圖圖層與彈窗） |
| [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md) | Porcelain／Obsidian 色彩 Token、字級規範、6 項靜態紅線與零 Re-render 動效契約 |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | 架構決策記錄索引（收錄筆數見 [`PROJECT_STATE.md`](PROJECT_STATE.md)），涵蓋物理邊界、VASP I/O 防呆、反折疊、快取與競態防線 |
| [`docs/PLAYBOOKS.md`](docs/PLAYBOOKS.md) | 新增 3D 圖層、可 Undo 操作、電子結構功能、UI 元件與 Tag 發版檢核清單 |
| [`LICENSE`](LICENSE) | 本專案授權條款（MIT） |

---

<a id="zh-scope"></a>

### 不在範圍內的功能

> [!NOTE]
> 為維持純前端瀏覽器的記憶體安全與互動流暢度，以下項目不在支援範圍內：
> - `CHGCAR` / `LOCPOT` / `ELFCAR` 三維體積資料與等值面渲染
> - 粉末 X 光繞射（XRD）模擬

<p align="right"><a href="#top">↑ 回到頂部</a></p>

---

<a id="en"></a>

## English

<details>
<summary>Table of Contents</summary>

- [Overview & Screenshots](#en-showcase)
- [Core Features](#en-features)
- [Browser & Device Compatibility](#en-compat)
- [Getting Started & Scripts](#en-quickstart)
- [Architecture & Documentation](#en-docs)
- [Out of Scope](#en-scope)
- [切換至繁體中文](#zh-tw)

</details>

<a id="en-showcase"></a>

### Overview & Screenshots

CellStudio is a browser-based VASP crystal structure viewer, editor, band/DOS plotter, and supercell band unfolding tool built as a client-side Web App and offline PWA. Structure parsing, Web Worker band unfolding, `@spglib/moyo-wasm` symmetry analysis, and IndexedDB binary caching run locally in the browser with no backend server across desktop, stylus tablet, and mobile browsers.

> [!TIP]
> Open the [Live PWA (GitHub Pages)](https://cool-chi.github.io/cell-studio/) to install the offline app. All VASP structures and electronic data stay on your local device.

<div align="center">
  <p>
    <img src="docs/images/preview-desktop-3d.png" alt="CellStudio Desktop 3D Crystal Structure Viewer &amp; Editor" width="920" /><br />
    <sub>Desktop: 3D Crystal Structure Viewer &amp; Project Tree (CsPbBr3)</sub>
  </p>
  <p>
    <img src="docs/images/preview-desktop-electronic.png" alt="CellStudio Desktop Band Structure &amp; DOS" width="920" /><br />
    <sub>Desktop: Band Structure, LORBIT=11 Orbital Projections &amp; DOS</sub>
  </p>
  <table>
    <tr>
      <td align="center">
        <img src="docs/images/preview-mobile-3d.png" alt="CellStudio Mobile 3D Crystal Structure Viewer" width="300" /><br />
        <sub>Mobile: 3D Crystal Structure Viewer</sub>
      </td>
      <td align="center">
        <img src="docs/images/preview-mobile-electronic.png" alt="CellStudio Mobile Band Structure &amp; DOS" width="300" /><br />
        <sub>Mobile: Band Structure &amp; DOS</sub>
      </td>
    </tr>
  </table>
</div>

---

<a id="en-features"></a>

### Core Features

- **Built-in CsPbBr3 VASP Project Demo**: On first visit with no local projects, automatically mounts a complete cubic `CsPbBr3` VASP project in a pure-memory zero-IDB session (relaxed structure, `band/` with `LORBIT=11` `PROCAR` orbital projections, and `dos/` density of states, with silent offline fallback), and can be reloaded anytime from the Import modal.
- **VASP & Multi-Format I/O**: Parses VASP 4/5 (including all scale-factor conventions, non-contiguous species, Fortran `D` exponents, and `Selective dynamics`), CIF 1.1, XYZ, and `.cellstudio.json` workspace snapshots. File pickers impose zero `accept` filters for extensionless `POSCAR`/`CONTCAR` files, and exports warn on `POTCAR` species-order changes.
- **Multi-Project Tree, Dual-Track Sidebar & File Viewer**: Mounts local directories via File System Access handles or lazy `.zip` archives (zero `getFile()` on `WAVECAR`/`CHGCAR` during scan; `WAVECAR` retains path metadata for on-demand unfolding slices), supports instant multi-project switching with IndexedDB v3 dynamic cache quotas, pairs an `Overview` (merged electronic groups & 3D containers, Compact Folders) / `Files` (raw directory browsing for `INCAR`/`KPOINTS`/`OSZICAR`/`OUTCAR`/scripts) dual-track sidebar, and includes a zero-dependency read-only text viewer alongside dual-engine live sync.
- **Multi-Tab Band Structure, DOS & Band-Edge Analysis**: Single `[3D | Band & DOS]` toggle over one persistent WebGL context (`0px` shift), sharing a unified tab bar with up to 16 electronic tabs, a 4-slot RAM LRU hot cache, and per-project workspace snapshots. A dedicated ES Web Worker streams 100 MB-class `DOSCAR`/`PROCAR` files with zero-copy transfers, live progress, and hard-preemptive cancellation; parser hardening covers HSE06 mixed-weight auto-filtering, Fortran missing-`E` exponents and glued fixed-width headers, non-collinear SOC 16-column `DOSCAR` disambiguation with `LORBIT=12` `phase` support, and live manual-$E_F$ band gap recomputation. Built-in headless band-edge analysis reports anisotropic parabolic carrier effective masses ($m_e^*, m_h^*$) with $R^2$ quality grading alongside degenerate-group VBM/CBM orbital attribution (`LORBIT=11` `lm` expansion), `2.5×` loupe, and `.svg` / 300-600 DPI `.png` export.
- **Supercell Band Unfolding**: Covers pre-processing `KPOINTS` generation ($3\times 3$ integer matrix auto-inference, Bravais path presets, PBE `Reciprocal` deduplication, and Hybrid HSE06 `IBZKPT` merging) and post-processing ES Module Web Worker unfolding (`WAVECAR` O(1) slices across native handles, standalone files, and Store-only `.zip`; `ISPIN=1/2`, non-collinear `SOC`, conditional `vasp_gam` `NGXhalf`/`NGZhalf` toggle, tiered missing-k diagnostics, and `PROCAR` orbital alignment). Renders 100% vector dual-arc `<path>` spectral-weight scatter with ghost-state band gap filtering, single-source export parity, and compressed-only IndexedDB caching.
- **Hybrid Bonding & 3D Shading**: Combines dynamic periodic shell search, Cordero/Shannon chemical guards, and Hoppe ECoN first-shell cutoffs with Boundary Mode 2 ligand completion, segmented dashed bonds, four shading modes (`Standard`/`Glossy`/`Matte`/`Toon`), three color palettes, and up to 4K PNG export.
- **Quantitative Analysis & Batch Benchmark**: Computes reference volume/axis deltas ($\Delta V\%$), smart $Z$ and pseudocubic $a_{\mathrm{pc}}$, Shannon (1976) $t/\mu$ factors, and $BX_6$ distortion metrics ($D, \sigma^2, \phi$), plus Markdown/CSV batch comparison across checked project nodes beyond the 16-tab limit.
- **Crystal Editing & Offline Symmetry**: Supports up to 16 pinned tabs, 50-step immutable Undo/Redo, species substitution, vacancy/interstitial edits, $3\times 3$ supercells, $+z$-aligned `(hkl)` slab building, 3D vector overlays (`MAGMOM`/relaxation diffs), and on-demand `@spglib/moyo-wasm` 230-space-group detection.
- **Responsive Layout & Localization**: Adapts right-panel modes and drawer gestures across desktop, tablet, stylus, and mobile screens using `ref`-driven spring animations (`prefers-reduced-motion` aware), Zen mode (`F`), `en`/`zh-TW` localization, and PWA `prompt` update guards.

<details>
<summary>Expand Technical Specifications & Algorithm Details</summary>

1. **Multi-Format I/O & Project Archives (`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`)**
   - Full VASP 4/5 parsing supporting positive uniform scale, negative target volume, and per-axis scale lines, non-contiguous species blocks, Fortran `D` exponents, `Selective dynamics`, and `CONTCAR` trailing velocity truncation.
   - Auto-format detection, CIF 1.1 symmetry expansion with `Cartn` fallback, standard/Extended XYZ read-write, and `.cellstudio.json` workspace restoration (camera, palette, bond rules, planes, and vectors); file pickers and `showOpenFilePicker()` enforce zero `accept` filters.
   - Strict Unix `LF` (`\n`), BOM-free, normalized `1.0` scaling line `POSCAR` export with `-0.0` cleanup and automatic `POTCAR` species-order mismatch warnings.
2. **Multi-Project File Tree, Dual-Track Sidebar, Read-Only Viewer & Live Sync**
   - Native File System Access directory/ZIP handle mounting and zero-dependency lazy `.zip` indexing (zero `getFile()` on `WAVECAR` / `CHGCAR` during scan; `CHGCAR` skipped while `WAVECAR` is recorded on `CalculationBundle.wavecarFile` for on-demand slices; `handle-lazy` read-through caching with a `256 MB` inflate guard); the top multi-project switcher supports instant project switching, cache usage display, and per-project cache clear/removal.
   - Dual-track sidebar pairing `Overview` (merged electronic groups & 3D containers, Compact Folders, bottom-up Primary vs. Auxiliary `conv`/`test`/`relax`/`scf`/`bulk/*` classification with persisted manual pairing) and `Files` (raw directory tree covering `INCAR`, `KPOINTS`, `OSZICAR`, `OUTCAR`, `*.slurm`, `*.py`, and other scripts); includes a 3-layer zero-dependency read-only text file viewer (`<= 2 MB` full / `> 2 MB` `128 KB` Head & `256 KB` Tail slices, virtual scrolling, `Ctrl/Cmd+F` search, zero IndexedDB writes).
   - Dual-engine live sync (`FileSystemObserver` on Desktop Chromium 133+; foreground `'active-only'` probing + manual sync on Chrome Android 132+) with non-disruptive stale-file banners and `diffEngine` pass-through for `WAVECAR` overwrite invalidation; Write-Through + Cache-First IndexedDB v3 compact `Float32Array` binary caching (dynamic `50/80 MB × N` quotas capped at `250/320 MB` and `25%` free-space guard, 3-stage cross-project LRU, and `onversionchange`/`onclose` self-healing).
3. **Multi-Tab VASP Band Structure, DOS & Band-Edge Analysis**
   - Single bidirectional `[3D | Band & DOS]` switcher preserving one persistent WebGL context (`0px` layout shift) with a unified dual-view tab bar supporting up to 16 electronic tabs, a 4-slot RAM LRU hot cache (invalidated by live sync), per-project 3D/electronic workspace snapshots (with cross-project `anyTabDirty` guard), cache-first cross-view linkage, and in-place header streaming progress.
   - Dedicated ES Web Worker (`src/workers/electronicParser.worker.ts`) streams large `DOSCAR` and `PROCAR` files (100 MB-class) via zero-copy three-source inputs, single-pass byte scanning, live percentage progress, and hard-preemptive `worker.terminate()` cancellation; parser hardening handles HSE06 mixed-weight auto-filtering, Fortran missing-`E` exponents and glued fixed-width headers, non-collinear SOC 16-column `DOSCAR` disambiguation, `LORBIT=12` `phase` blocks, and `ISPIN=1` occupation normalization.
   - Zero-dependency SVG layout engine supporting `EIGENVAL`, `PROCAR` projections (Colorline & Fatband), `DOSCAR` Total & PDOS (Gaussian smearing, default DOS axis `120` over `10..200`, orbital-distinct line styles), linked Band + DOS layouts, reciprocal $k$-path scaling with `X|K` discontinuities, cross-directory SCF Fermi-level resolution (tail `256 KB` `OUTCAR` multi-candidate polling, live manual-$E_F$ band gap recomputation, and absolute-energy fallback), and `ISPIN=2` spin polarization.
   - Automatic band gap ($E_g$) & direct/indirect detection, degenerate VBM/CBM marker cycling, pure headless parabolic carrier effective mass ($m_e^*, m_h^*$ anisotropic branch splitting, break/duplicate-vertex guards, $R^2$ quality grading) and degenerate-group VBM/CBM dominant orbital attribution (`LORBIT=11` `lm` sub-orbital expansion and clipboard summary, zero IndexedDB persistence), energy axis break (`//`), `[-8, +8]` eV fine energy window with `Full range / Auto` toggle, cross-group energy-window locking & persisted plot preferences, mouse/pen hover crosshair + `2.5×` vector magnifier loupe with Top-3 orbital readouts, and Publication Light `.svg` + 300 / 600 DPI `.png` export.
4. **Supercell Band Unfolding (Pre-Processing, Worker Core & Vector Scatter)**
   - Lazy-loaded `UnfoldingKpointsModal` accessible from `SupercellModal`, `EditorToolbar`, and `ElectronicUnfoldingSection`: selects primitive cell from the active 3D tab or a project `POSCAR`, infers or edits the $3\times 3$ integer transformation matrix $M$ (warning on non-integer residuals `> 0.05`), applies Bravais high-symmetry path presets and segment density, switches between deduplicated PBE `Reciprocal` and Hybrid HSE06 (`IBZKPT` SCF mesh merging), and exports Unix `LF` BOM-free `KPOINTS` with `# CellStudio-Unfold v1` metadata.
   - Pure headless unfolding core (`src/analysis/electronic/unfolding/`) and thin ES Module Web Worker (`src/workers/bandUnfolding.worker.ts`, with automatic main-thread fallback) reading O(1) `WAVECAR` slices from native handles, standalone files, or Store-only `.zip` archives; supports `45200`/`45210`, `ISPIN=1/2`, non-collinear `SOC` spinors, conditional `vasp_gam` (`NGXhalf`/`NGZhalf`) half-grid override, zero-3D-grid $O(N_{\text{pw}})$ inverted-loop weight evaluation, tiered missing-k diagnostic banners, and `PROCAR` orbital alignment via `primToSuperKIndex`.
   - Never writes raw `WAVECAR` to IndexedDB; caches only compressed `UnfoldedBandData` in `electronic_cache` (Cache-First + 4-slot RAM hot cache) with `AbortController` cancellation/rollback on cancel, tab switch, project switch, or stale reload. Renders quantized dual-arc compound `<path>` scatter (`< 60` DOM nodes) across `monochrome` / `weight-colormap` / `projected` modes with ghost-state band gap filtering, crosshair `P` weight readouts, `2.5×` loupe support, and single-source `.svg` / 300-600 DPI `.png` export.
5. **Bonding Engine, Unified Shading & Element Color System**
   - 3-layer hybrid bond detection (dynamic periodic image shell search, Cordero covalent / Shannon ionic guards, Hoppe ECoN adaptive first-shell cutoff), VESTA Boundary Mode 2 ligand completion, single-batch 3D solid & segmented dashed bonds, and Bond Rules UI.
   - Unified `Standard` / `Glossy` / `Matte` / `Toon` shading across atoms, bonds, and polyhedra, silhouette outlines, depth cueing (isolated from transparent PNG exports), `CPK` / `VESTA` / `Muted` 3-tier color palettes (with selective cross-tab global sync and Band/PDOS color linkage), auto-enabling/auto-retracting polyhedral display style, and screen-space selection/measurement outlines.
6. **Quantitative Structure Analysis & Batch Benchmark**
   - Collapsible `Analysis` sections with live monospace summaries for reference volume/axis deltas ($\Delta V\%$), smart $Z$ and pseudocubic $a_{\mathrm{pc}} = (V/Z)^{1/3}$, Shannon (1976) $t/\mu$ factors (with Sn/Mn valence defaults), 3-mode bond/cation distances, $BX_6$ distortion $D$, bond-angle variance $\sigma^2$, tilt angle $\phi$, and 3D highlight linkage (guarded by `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` for skewed cells).
   - Dual-source `BatchAnalysisModal` (open tabs or checked project nodes beyond the 16-tab cap) with one-click Markdown copy and UTF-8 CSV export.
7. **Interactive Editing, Slab Builder, Symmetry & High-Res PNG Export**
   - Up to 16 independent pinned tabs (single-clicking a project node opens a pinned tab directly, replacing an untouched default sample tab on first click), batch selection, substitution, vacancy/interstitial edits (auto-throttling bonds/polyhedra above `2000` atoms), $3\times 3$ supercells, $+z$-aligned `(hkl)` Surface Slab Builder (`IDIPOL = 3`), `(hkl)` lattice planes, and 3D vector overlays (`MAGMOM` / tables / adaptive MIC relaxation diffs).
   - On-demand `@spglib/moyo-wasm` offline 230-space-group, Wyckoff, and standardization analysis; up to 4K transparent/white/canvas PNG snapshots; software WebGL `fenceSync` cleanup; and automatic `webglcontextlost` recovery.
8. **Multi-Device Ergonomics, Headless Modularity & AST Guards**
   - Dual-axis `DeviceProfile` adapting right-panel modes (`docked` / `overlay-drawer` / `compact-landscape` / `bottom-sheet`), left project drawer modes, and `>= 36px` touch targets across desktop, tablet, stylus, and mobile screens.
   - Smooth docked rail transitions, 3-stage magnetic mobile bottom sheet, bidirectional swipe-to-dismiss overlay drawers, radial theme transitions, and zero-re-render spring motion with `prefers-reduced-motion` support; Zen presentation mode (`F`), `?` shortcuts modal, PWA `prompt` update banner with dirty-tab guard, layered `ErrorBoundary`, and full `en` / `zh-TW` localization.
   - Strict headless/renderer separation across `src/renderer/Viewport*.ts`, `src/project/{storage,sync,grouping,scanner}/`, zero-React controllers in `src/hooks/{project,electronic,viewport,analysis}/`, `src/analysis/electronic/{plot,unfolding}/`, and `src/workers/`, enforced by zero-dependency `scripts/verify-guards.mjs` maintaining 0 dependency cycles and 0 layer violations.

</details>

---

<a id="en-compat"></a>

### Browser & Device Compatibility

| Device / Browser | Native Handle Persistence | Live Folder Sync | Offline & Electronic Cache | UI Layout & Input |
|---|---|---|---|---|
| **Desktop Chromium 133+** (Chrome / Edge) | ✅ Local directory & `.zip` handles | ✅ Real-time `FileSystemObserver` events | ✅ Workbox precache + IndexedDB v3 binary instant reopen | Docked dual-rail workspace & keyboard shortcuts |
| **Tablets & Stylus/Hybrid** (iPad / Android Tablet / Surface) | ⚡ Core-dependent (native on Android Chrome 132+ / fallback on iPadOS) | ⚡ Foreground probing or manual resync | ✅ IndexedDB v3 structure & parsed binary LRU cache | Desktop-grade SVG resize, pen crosshair, `2.5×` loupe, `>= 36px` targets |
| **Chrome Android 132+** | ✅ Local directory/`.zip` handles with `handle-lazy` indexing | ⚡ Foreground `'active-only'` probe + manual sync button | ✅ Write-Through + Cache-First `Float32Array` cache | 3-stage magnetic bottom sheet & bidirectional swipe drawers |
| **Safari / Firefox & Others** | ⚠️ Fallback to standard folder/ZIP picker import | ⚠️ Refresh via re-import | ✅ Offline Workbox PWA & IndexedDB v3 caching | Responsive drawer layout with full 3D & SVG parity |

---

<a id="en-quickstart"></a>

### Getting Started & Development

Requires **Node.js 20+** (GitHub Actions CI uses **Node.js 22**).

```bash
git clone https://github.com/Cool-Chi/cell-studio.git
cd cell-studio
npm install
npm run dev
```

Available scripts in `package.json`:

| Script | Underlying Command | Purpose |
|---|---|---|
| `npm run dev` | `vite` | Start local development server |
| `npm run typecheck` | `tsc --noEmit` | Run strict TypeScript type-checking |
| `npm run guard` | `node scripts/verify-guards.mjs` | Zero-dep AST guard (design redlines, layer isolation, 0 cycles) |
| `npm test` | `vitest run` | Execute the unit and hook regression test suite |
| `npm run build` | `vite build` | Build production assets & PWA Service Worker (`VITE_BASE_PATH=/cell-studio/` for subpath deploy) |
| `npm run check` | `tsc --noEmit && npm run guard && vitest run && vite build` | Full pre-release verification pipeline |

> [!TIP]
> On Windows PowerShell, run `npm.cmd run check`; to verify the GitHub Pages subpath build locally, set `$env:VITE_BASE_PATH='/cell-studio/'` beforehand.

---

<a id="en-docs"></a>

### Architecture & Documentation

| Document | Description |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Governance constitution, context routing table, architectural invariants, and release boundaries |
| [`PROJECT_STATE.md`](PROJECT_STATE.md) | Current release status, live metrics (single source of truth for counts), milestone roadmap, and full `src/` / `tests/` tree |
| [`CHANGELOG.md`](CHANGELOG.md) | Release history (Traditional Chinese, Keep a Changelog format) |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Unidirectional data flow, headless/renderer isolation matrix, coordinate/`renderOrder` math, and `manualChunks` splitting |
| [`docs/COMPONENTS.md`](docs/COMPONENTS.md) | UI component inventory and slice boundaries (`RightPanelShell`, `InspectorPanel`, `ProjectTreeSidebar`, plot layers, lazy modals) |
| [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md) | Porcelain/Obsidian semantic tokens, typography rules, 6 static scan redlines, and zero-re-render motion contracts |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Architecture Decision Records index (current count tracked in [`PROJECT_STATE.md`](PROJECT_STATE.md)) covering physics bounds, VASP I/O guards, band unfolding, caching, and async races |
| [`docs/PLAYBOOKS.md`](docs/PLAYBOOKS.md) | Step-by-step checklists for adding 3D layers, undoable edits, electronic features, UI components, and tag releases |
| [`LICENSE`](LICENSE) | Project license (MIT) |

---

<a id="en-scope"></a>

### Out of Scope

> [!NOTE]
> To preserve client-side memory safety and responsive interaction across mobile and desktop browsers, the following remain excluded:
> - `CHGCAR` / `LOCPOT` / `ELFCAR` 3D volumetric data & isosurface rendering
> - Powder X-ray diffraction (XRD) simulation

<p align="right"><a href="#top">↑ Back to Top</a></p>
