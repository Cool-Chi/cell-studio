<a id="top"></a>

<div align="center">

<img src="public/icons/app-icon-192x192.png" alt="CellStudio logo" width="96" height="96" />

# CellStudio

**專為 VASP 計算材料打造的純前端離線 PWA：3D 晶體結構檢視編輯 × 出版級能帶／DOS 繪圖工作站**
*Client-side offline PWA for VASP computational materials: 3D crystal structure editor × publication-grade Band/DOS plotting workstation*

<p>
  <a href="https://cool-chi.github.io/cell-studio/">
    <img src="https://img.shields.io/badge/Launch_Live_PWA-0B0D10?style=for-the-badge&logo=googlechrome&logoColor=3B82F6" alt="Launch Live PWA" />
  </a>
  <a href="#zh-tw">
    <img src="https://img.shields.io/badge/繁體中文-說明文件-1D4ED8?style=for-the-badge" alt="繁體中文說明文件" />
  </a>
  <a href="#en">
    <img src="https://img.shields.io/badge/English-Documentation-191F26?style=for-the-badge" alt="English Documentation" />
  </a>
</p>

<p>
  <a href="https://github.com/Cool-Chi/cell-studio/actions/workflows/deploy.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/Cool-Chi/cell-studio/deploy.yml?style=flat-square&label=Deploy%20PWA&logo=githubactions&logoColor=white" alt="Deploy PWA Status" />
  </a>
  <img src="https://img.shields.io/badge/Version-v1.1.0-1D4ED8?style=flat-square" alt="Version v1.1.0" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.7" />
  <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/Three.js-0.172-000000?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js 0.172" />
  <img src="https://img.shields.io/badge/Vite-6%20%2B%20PWA-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite 6 + PWA" />
  <img src="https://img.shields.io/badge/Spglib-moyo--wasm%200.22-047857?style=flat-square" alt="moyo-wasm 0.22" />
  <!-- TODO: 補上 LICENSE 檔案後可於此加入 License 徽章 -->
</p>

<p>
  <a href="#zh-features">✨ 核心亮點</a> ·
  <a href="#zh-showcase">🖼️ 畫面預覽</a> ·
  <a href="#zh-compat">📱 跨裝置支援</a> ·
  <a href="#zh-quickstart">🚀 快速開始</a> ·
  <a href="#zh-docs">📚 架構文件</a> ·
  <a href="https://github.com/Cool-Chi/cell-studio/issues">🐛 回報問題</a>
</p>

</div>

---

<a id="zh-tw"></a>

## 繁體中文

<details>
<summary>📑 快速目錄 / Table of Contents</summary>

- [專案簡介與視覺展示](#zh-showcase)
- [核心功能亮點（v1.1.0）](#zh-features)
- [瀏覽器與跨裝置支援矩陣](#zh-compat)
- [快速開始與開發指令](#zh-quickstart)
- [架構與專案文件導覽](#zh-docs)
- [不在範圍內的功能](#zh-scope)
- [Switch to English](#en)

</details>

<a id="zh-showcase"></a>

### 專案簡介與視覺展示

CellStudio 為 VASP 計算材料工作流消除「本機桌機軟體才能檢視結構、看個能帶還要寫一次 Python 腳本」的切換成本。整體採用零後端純前端與離線 PWA 架構（核心演算與解析層完全無頭化、瀏覽器端 WASM 對稱性計算與 IndexedDB 二進位快取），從 Windows / macOS 桌面工作站、iPad / Surface 觸控筆平板到 Android 手機都能直接開啟本機計算目錄並即時視覺化。

> [!TIP]
> 直接前往 **[Live PWA (GitHub Pages)](https://cool-chi.github.io/cell-studio/)** 即可安裝離線應用程式；所有檔案皆僅於瀏覽器本機端處理，不會上傳至任何遠端伺服器。

<!-- TODO: 補上實際截圖／GIF 後將下方預留版位替換為 docs/images/ 等真實相對路徑圖片 -->
<div align="center">
<table>
  <tr>
    <td colspan="2" align="center">
      <strong>主視覺預覽（待補上實機截圖）</strong><br />
      <!-- TODO: 截圖主題 1 — 3D 晶體結構編輯與多面體著色視窗（展示多晶體分頁、配位多面體、化學鍵規則與 Inspector 面板） -->
      <sub>🖼️ 3D 晶體結構編輯與配位多面體著色視窗（含化學鍵引擎、對稱性分析與即時座標編輯）</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>出版級電子結構聯圖（待補上截圖）</strong><br />
      <!-- TODO: 截圖主題 2A — 出版級 Band Structure + DOS 聯圖（含懸停準星與 2.5x 向量放大鏡軌道讀數） -->
      <sub>📈 Band Structure + DOS 共 Y 軸聯圖（含懸停準星與 2.5x 向量放大鏡）</sub>
    </td>
    <td width="50%" align="center">
      <strong>平板／行動端響應式介面（待補上截圖）</strong><br />
      <!-- TODO: 截圖主題 2B — 行動端三段磁吸底部抽屜或平板觸控筆操作畫面 -->
      <sub>📱 雙軸自適應排版（平板觸控筆精細操作與行動端磁吸底部抽屜）</sub>
    </td>
  </tr>
</table>
</div>

<p align="right"><a href="#top">↑ 回到頂部</a></p>

---

<a id="zh-features"></a>

### 核心功能亮點（v1.1.0）

- **全規格 VASP 與多格式互通**：完整解析 VASP 4/5（含多種縮放因子、非連續元素、Fortran `D` 記號與 `Selective dynamics`）、CIF 1.1、XYZ 與 `.cellstudio.json` 完整工作區快照，並針對無副檔名 `POSCAR` / `CONTCAR` 取消系統選檔限制與偵測 `POTCAR` 元素順序異動。
- **零上傳專案樹、智慧電子群組與動態同步**：直接掛載本機計算資料夾句柄或惰性解壓 `.zip`（自動略過 `WAVECAR` / `CHGCAR` 等巨檔），由下而上識別複雜多層目錄下的能帶／DOS／SCF 群組，搭配雙引擎動態資料夾同步與 IndexedDB v2 二進位快取秒開曲線。
- **出版級能帶結構與態密度（DOS）雙視圖工作站**：單一 `[3D | 能帶與 DOS]` 零閃爍切換（常駐單一 WebGL Context），原生零依賴 SVG 引擎支援 `PROCAR` 串流投影（Colorline / Fatband）、`ISPIN=2` 鏡像 DOS、跨目錄自洽 $E_F$ 對齊、能隙與 $E_g$ 標註、`2.5x` 放大鏡及 `.svg` / 300–600 DPI `.png` 匯出。
- **VESTA 級混合化學鍵與多風格 3D 渲染**：結合動態格層掃描、Cordero/Shannon 化學合理性護欄與 Hoppe ECoN 首殼層截斷，提供 Boundary Mode 2 配體補齊、分段虛線鍵、`Standard` / `Glossy` / `Matte` / `Toon` 統一著色、三套色盤聯動與最高 4K 透明／白底出圖。
- **定量晶體結構分析與批次基準總表**：即時計算參考基準 $\Delta V\%$、智慧 $Z$ 值與偽立方常數 $a_{\mathrm{pc}}$、Shannon (1976) 容忍／八面體因子 $(t, \mu)$、$BX_6$ 畸變指數 $(D, \sigma^2, \phi)$，並可突破 12 分頁上限勾選專案節點批次比對並匯出 Markdown / CSV。
- **互動式晶體建模與離線空間群分析**：支援最多 12 個獨立工作分頁、50 步不可變 Undo/Redo、元素置換與增刪、$3\times 3$ 擴胞、對齊 $+z$ 軸之 `(hkl)` 表面切層、`MAGMOM`/弛豫位移 3D 向量場，以及按需動態載入 `@spglib/moyo-wasm` 的 230 種空間群與 Wyckoff 識別。
- **雙軸跨裝置人體工學與零重渲染物理動效**：依桌面、平板、觸控筆與行動裝置自動切換四態右側面板與抽屜手勢，全面使用原生 `ref` 物理彈簧動效（零 React Re-render，支援 `prefers-reduced-motion`）、Zen 純淨模式、`en` / `zh-TW` 雙語與 PWA 更新防護。

<details>
<summary>🔍 展開完整技術規格與演算法細節（v1.1.0）</summary>

1. **多格式 I/O 與專案存檔（`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`）**
   - 完整解析 VASP 4/5、三種縮放因子（正數統一縮放、負數目標體積、三軸獨立縮放）、非連續重複元素、Fortran `D` 科學記號、`Selective dynamics` 與 `CONTCAR` 尾端速度向量截斷。
   - 支援自動格式偵測、CIF 1.1 對稱展開與 `Cartn` 退回、標準／Extended XYZ 讀寫，以及 `.cellstudio.json` 完整工作區快照還原（含相機視角、配色、鍵結規則、晶面與向量場）；全站檔案選擇器與 `showOpenFilePicker()` 嚴格不設 `accept` 副檔名過濾，確保行動端可直接選取無副檔名 `POSCAR` / `CONTCAR`。
   - 匯出 `POSCAR` 強制 Unix `LF`（`\n`）、無 BOM、第 2 行正規化 `1.0` 與清理 `-0.0`；偵測元素順序異動時主動提示核對 `POTCAR`。
2. **專案檔案樹、原生句柄持久化與類 VS Code 動態同步**
   - 支援本機計算資料夾（原生 File System Access 句柄）與零依賴惰性 `.zip` 匯入（自動忽略 `WAVECAR` / `CHGCAR` 等巨檔並採 `handle-lazy` 毫秒級索引與 Read-Through 單檔快取，內建 `256 MB` 解壓上限防護）。
   - 內建階段語意由下而上電子群組分類（精準識別非對稱多層目錄如 `Vanilla/CsPbBr3_222`、`Mn/ISPIN2`、`K/{band, dos, scf}`，自動區分 Primary 與 Auxiliary 輔助計算如 `conv`/`relax`/`scf`/`bulk/*` 並支援持久化手動配對覆寫）。
   - 支援雙引擎動態資料夾同步（Desktop Chromium 133+ `FileSystemObserver` 即時監聽；Chrome Android 132+ 前景 `'active-only'` 輕量探測＋手動同步），搭配非中斷頂部異動提示條；原生句柄與非句柄環境皆支援 Write-Through＋Cache-First IndexedDB v2 緊湊 `Float32Array` 電子二進位 LRU 快取（30/80 MB 與 25% 剩餘配額防護，具備 `onversionchange` / `onclose` 斷線自癒）。
3. **VASP 能帶結構（Band Structure）與態密度（DOS）出版級繪圖**
   - 單一雙向智慧 `[3D | 能帶與 DOS]` 切換（常駐單一 WebGL Context、0px 位移鎖定），支援同材料 3D ⇄ 電子結構自動快取連動與頂列原地真實串流進度條。
   - 原生零依賴 SVG 繪圖引擎，支援 `EIGENVAL`、`PROCAR` 串流解析投影能帶（Colorline 漸層著色與 Fatband 粗細映射，含 Fortran 負號黏連正規防呆與維度上限檢查）、`DOSCAR` Total & PDOS（含高斯展寬、DOS 軸預設 `120` 固定範圍 `10..200` 與軌域差異線型）、Band + DOS 共 Y 軸並排聯圖、倒晶格 $k$ 路徑距離與斷點 `X|K` 校正、跨目錄自洽費米能階（$E_F$，讀檔尾 `256 KB` `OUTCAR`）優先解析與 `ISPIN=2` 自旋極化（鏡像 DOS 與雙自旋能帶）。
   - 內建自動帶隙（$E_g$）與直接／間接判定、多組簡併 VBM/CBM 循環標註、能隙區斷口（Energy Axis Break `//`）、`[-8, +8]` eV 精細能量視窗與 `Full range / Auto` 一鍵切換、跨群組鎖定能量視窗與繪圖偏好持久化、滑鼠／觸控筆即時懸停與觸控防遮擋 `2.5x` 向量放大鏡（含前 3 大軌域佔比讀數），以及預設期刊白底（Publication Light）無損 `.svg` 與 300 / 600 DPI `.png` 出版匯出。
4. **VESTA 級化學鍵引擎、視覺著色風格與元素配色系統**
   - 內建三層混合化學鍵偵測（動態格層 Periodic Image Shell Search、Cordero 共價／Shannon 離子護欄、Hoppe ECoN 自適應首殼層截斷）、VESTA Boundary Mode 2 邊界配體補齊、單批次 3D 實體實線／偶數分段虛線鍵與鍵結規則表 UI。
   - 提供 `Standard` / `Glossy` / `Matte` / `Toon` 四種跨原子／鍵結／多面體統一著色風格、外輪廓描邊、景深霧效（透明 PNG 自動隔離）、`CPK` / `VESTA` / `Muted` 三套色盤與三層覆寫優先級（全域基礎色盤支援跨分頁選擇性同步，並同步連動 3D 結構與能帶／PDOS 曲線色）、多面體優先模式（切入自動啟用、未手動干預時切離自動收回）與螢幕空間等像素選取／量測純輪廓。
5. **定量晶體結構分析與突破 12 分頁上限之批次基準總表**
   - 檢視側欄 `分析` 分頁採帶等寬純文字摘要之折疊區段，計算基準對照 $\Delta V\%$ 與三軸變化、智慧 $Z$ 值與偽立方常數 $a_{\mathrm{pc}} = (V/Z)^{1/3}$、Shannon (1976) 離子半徑容忍因子 $t$ 與八面體因子 $\mu$（含 Sn/Mn 價態預設）、三模式鍵長／陽離子間距、$BX_6$ 畸變指數 $D$、鍵角變異數 $\sigma^2$、傾角 $\phi$ 與 3D 高亮聯動；定量分析層採獨立動態格層掃描並設 `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` 防護極端扁平晶胞。
   - `BatchAnalysisModal` 支援「已開啟分頁」與「專案勾選節點」雙來源批次對照（自動對齊專案基準），一鍵複製 Markdown 報表或匯出 UTF-8 CSV。
6. **互動編輯、表面切層、對稱性與高解析 PNG 出圖**
   - 多晶體分頁上限 12（單擊專案節點直接開啟固定分頁，首次點擊自動替換未改動範例分頁）；支援批次選取、置換、刪增原子（含 `> 2000` 原子自動關閉鍵結／多面體降載防護）、位移、`Selective dynamics`、$3\times 3$ 擴胞、`(hkl)` 表面切層（自動對齊 $+z$ 相容 `IDIPOL = 3`）、`(hkl)` 密勒晶面與 3D 向量場（`MAGMOM` / 三欄表 / 自適應 MIC 弛豫位移差）。
   - 透過按需動態載入之 `@spglib/moyo-wasm` 離線偵測 230 種空間群、Wyckoff 等效軌道與慣用／原胞標準化；支援最高 4K 透明／白底／畫布背景 PNG 出圖、軟體 WebGL `fenceSync` 釋放與 `webglcontextlost` 自動恢復。
7. **跨裝置自適應、無頭重構與工程品質守門（v1.1.0）**
   - 內建雙軸裝置與輸入能力引擎（`DeviceProfile`），依桌面、平板、觸控筆與行動裝置自動切換四態右側面板（`docked` / `overlay-drawer` / `compact-landscape` / `bottom-sheet`）與雙態左側專案樹，粗指標裝置自動放大熱區至 `>= 36px`。
   - 具備固定側欄平滑滑動、行動端三段跟手磁吸底部抽屜、左右雙向覆蓋抽屜滑動關閉、無捲軸橫滑工具列與圓形擴散主題切換，全數動效零 React 重渲染並支援 `prefers-reduced-motion` 降級；提供純淨展示模式（Zen，`F`）、快捷鍵彈窗（`?`）、PWA `prompt` 更新與未存檔分頁棄改確認保護、分層 React `ErrorBoundary` 與 `en` / `zh-TW` 雙語介面。
   - `v1.1.0` 完成全站模組化拆解（`src/renderer/Viewport*.ts`、`src/project/{storage,sync,grouping,scanner}/`、`src/hooks/{project,electronic,viewport,analysis}/` 零 React 控制器與 `src/analysis/electronic/plot/`），並導入 `scripts/verify-guards.mjs` 靜態 AST 守門維持 0 循環依賴、0 分層違規與設計系統 6 項紅線全數淨空。

</details>

<p align="right"><a href="#top">↑ 回到頂部</a></p>

---

<a id="zh-compat"></a>

### 瀏覽器與跨裝置支援矩陣

| 裝置 / 瀏覽器 | 原生句柄持久化 | 動態資料夾同步 | 離線與電子結構快取 | 介面佈局特色 |
|---|---|---|---|---|
| **Desktop Chromium 133+** (Chrome / Edge) | ✅ 完整支援本機資料夾與 `.zip` 句柄 | ✅ `FileSystemObserver` 即時事件監聽 | ✅ Workbox 離線預快取 + IndexedDB v2 二進位秒開 | 固定側欄雙軌工作區與鍵盤快捷鍵 |
| **平板／觸控筆混合裝置** (iPad / Android 平板 / Surface) | ⚡ 依瀏覽器核心支援（Chrome Android 132+ 原生／iPad 自動降級） | ⚡ 前景探測或手動重新同步 | ✅ IndexedDB v2 結構與解析二進位 LRU 快取 | 桌面級比例繪圖管線、懸停準星與 `2.5x` 長按放大鏡、`>= 36px` 熱區 |
| **Chrome Android 132+** | ✅ 支援本機目錄／`.zip` 句柄與 `handle-lazy` 快速索引 | ⚡ 降級為前景 `'active-only'` 輕量探測＋手動同步鈕 | ✅ Write-Through + Cache-First `Float32Array` 秒開快取 | 三段磁吸底部抽屜、雙向覆蓋側欄滑動關閉 |
| **Safari / Firefox 等現代瀏覽器** | ⚠️ 降級為傳統資料夾／`.zip` 上傳匯入 | ⚠️ 透過重新匯入更新專案 | ✅ 完整 Workbox PWA 離線支援與 IndexedDB v2 快取 | 響應式單欄／抽屜自適應、完整 3D 與 SVG 繪圖功能 |

<p align="right"><a href="#top">↑ 回到頂部</a></p>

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

| 指令 | 執行內容 | 說明 |
|---|---|---|
| `npm run dev` | `vite` | 啟動本機開發伺服器 |
| `npm run typecheck` | `tsc --noEmit` | TypeScript 嚴格型別檢查 |
| `npm run guard` | `node scripts/verify-guards.mjs` | 零依賴 AST 靜態守門（設計系統 6 紅線、分層邊界、0 循環依賴） |
| `npm test` | `vitest run` | 執行全量單元與 Hook 回歸測試 |
| `npm run build` | `vite build` | 建置正式版與 PWA Service Worker（GitHub Pages 子路徑可用 `VITE_BASE_PATH=/cell-studio/`） |
| `npm run check` | `tsc --noEmit && npm run guard && vitest run && vite build` | 發版前完整型別、守門、測試與建置總驗證 |

> [!TIP]
> Windows PowerShell 環境請改執行 `npm.cmd run check`；模擬 GitHub Pages 子路徑建置時請先設定 `$env:VITE_BASE_PATH='/cell-studio/'`。

<p align="right"><a href="#top">↑ 回到頂部</a></p>

---

<a id="zh-docs"></a>

### 架構與專案文件導覽

| 文件 | 內容定位 |
|---|---|
| [`PROJECT_STATE.md`](PROJECT_STATE.md) | 專案目前版本（`v1.1.0`）、架構決策摘要、完整里程碑路線圖與 `src/` / `tests/` 檔案結構總覽 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 單向資料流、無頭與渲染分層隔離矩陣、座標／`renderOrder` 數學契約與 `manualChunks` 動態分包策略 |
| [`docs/COMPONENTS.md`](docs/COMPONENTS.md) | UI 元件總覽與切片規範（`RightPanelShell`、`InspectorPanel`、`ProjectTreeSidebar`、電子繪圖圖層與懶載入彈窗） |
| [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md) | Porcelain／Obsidian 語意色彩 Token、字級規範、6 項靜態掃描紅線與零 Re-render 物理動效契約 |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | 架構決策記錄（`ADR-01`–`ADR-69`），詳載物理演算、VASP I/O 防呆、二進位快取與非同步競態防線 |
| [`docs/PLAYBOOKS.md`](docs/PLAYBOOKS.md) | 新增 3D 圖層、可 Undo 操作、電子結構功能、UI 元件與白名單／Tag 發版之標準檢核清單 |

<p align="right"><a href="#top">↑ 回到頂部</a></p>

---

<a id="zh-scope"></a>

### 不在範圍內的功能

> [!NOTE]
> 為維持純前端瀏覽器的記憶體安全與高互動響應速度，以下計算項目不在本專案目標範圍內：
> - `CHGCAR` / `LOCPOT` / `ELFCAR` 三維體積資料與等值面渲染
> - 粉末 X 光繞射（XRD）模擬

<p align="right"><a href="#top">↑ 回到頂部</a></p>

---

<a id="en"></a>

## English

<details>
<summary>📑 Table of Contents</summary>

- [Overview & Showcase](#en-showcase)
- [Key Features (v1.1.0)](#en-features)
- [Browser & Device Compatibility](#en-compat)
- [Getting Started & Scripts](#en-quickstart)
- [Architecture & Documentation](#en-docs)
- [Out of Scope](#en-scope)
- [切換至繁體中文](#zh-tw)

</details>

<a id="en-showcase"></a>

### Overview & Showcase

CellStudio removes the constant context switch between standalone desktop crystal viewers and ad-hoc plotting scripts for VASP computational materials workflows. Built strictly as a zero-backend client-side Web App and offline-capable PWA, it pairs headless physics/electronic engines, dynamic WASM symmetry analysis, and compact IndexedDB binary caching to run seamlessly across desktop workstations, stylus tablets, and mobile browsers.

> [!TIP]
> Launch the hosted **[Live PWA (GitHub Pages)](https://cool-chi.github.io/cell-studio/)** directly in your browser for offline installation. All VASP structures and electronic data stay strictly on your local device.

<!-- TODO: Replace the placeholder slots below with relative screenshot/GIF paths (e.g. docs/images/...) once captured -->
<div align="center">
<table>
  <tr>
    <td colspan="2" align="center">
      <strong>Hero Preview (Screenshot TODO)</strong><br />
      <!-- TODO: Screenshot 1 — 3D crystal structure editor & polyhedral shading viewport showing pinned tabs, bond rules, and Inspector -->
      <sub>🖼️ 3D Crystal Structure Editor & Polyhedral Shading Viewport (Hybrid Bonding, Symmetry, & Live Inspector)</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Publication Band + DOS Plot (Screenshot TODO)</strong><br />
      <!-- TODO: Screenshot 2A — Linked Band Structure + DOS SVG plot with hover crosshair and 2.5x orbital magnifier loupe -->
      <sub>📈 Linked Band Structure & DOS SVG Workstation (Hover Crosshair & 2.5x Orbital Loupe)</sub>
    </td>
    <td width="50%" align="center">
      <strong>Tablet & Mobile Ergonomics (Screenshot TODO)</strong><br />
      <!-- TODO: Screenshot 2B — Mobile 3-stage magnetic bottom sheet or tablet stylus interaction workflow -->
      <sub>📱 Dual-Axis Responsive Layout (Tablet Stylus Precision & Mobile Magnetic Bottom Sheet)</sub>
    </td>
  </tr>
</table>
</div>

<p align="right"><a href="#top">↑ Back to Top</a></p>

---

<a id="en-features"></a>

### Key Features (v1.1.0)

- **Full-Spec VASP & Multi-Format Interop**: Parses VASP 4/5 (including all scale-factor conventions, non-contiguous species, Fortran `D` exponents, and `Selective dynamics`), CIF 1.1, XYZ, and `.cellstudio.json` workspace snapshots, with extensionless mobile pickers and `POTCAR` species-order alerts.
- **Zero-Upload Project Tree, Smart Electronic Grouping & Live Sync**: Mounts local directories via native File System Access handles or lazy `.zip` archives (`WAVECAR`/`CHGCAR` auto-skipped), infers Band/DOS/SCF stages bottom-up across nested directories, and pairs dual-engine live sync with IndexedDB v2 binary caching.
- **Publication-Grade Band Structure & DOS Workstation**: Single `[3D | Band & DOS]` toggle over one persistent WebGL context (`0px` shift), rendering headless SVG plots with streaming `PROCAR` projections (Colorline/Fatband), `ISPIN=2` spin polarization, cross-directory SCF Fermi alignment, $E_g$ callouts, `2.5x` magnifier loupe, and `.svg` / 300–600 DPI `.png` export.
- **VESTA-Grade Hybrid Bonding & Multi-Style 3D Rendering**: Combines dynamic periodic shell search, Cordero/Shannon chemical guards, and Hoppe ECoN adaptive first-shell cutoffs with Boundary Mode 2 ligand completion, segmented dashed bonds, four unified shading modes (`Standard`/`Glossy`/`Matte`/`Toon`), three color palettes, and up to 4K PNG export.
- **Quantitative Structure Analysis & Beyond-12-Tab Batch Benchmark**: Computes reference volume/axis deltas ($\Delta V\%$), smart $Z$ and pseudocubic $a_{\mathrm{pc}}$, Shannon (1976) $t/\mu$ factors, and $BX_6$ distortion metrics ($D, \sigma^2, \phi$), plus dual-source Markdown/CSV batch comparison across checked project nodes.
- **Interactive Crystal Editing & Offline Symmetry Analysis**: Supports up to 12 pinned tabs, 50-step immutable Undo/Redo, species substitution, vacancy/interstitial edits, $3\times 3$ supercells, $+z$-aligned `(hkl)` slab building, 3D vector overlays (`MAGMOM`/relaxation diffs), and on-demand `@spglib/moyo-wasm` 230-space-group detection.
- **Dual-Axis Ergonomics & Zero-Re-Render Motion**: Adapts right-panel geometry and drawer gestures across desktop, tablet, stylus, and mobile screens using `ref`-driven spring animations (`prefers-reduced-motion` aware), Zen mode (`F`), `en`/`zh-TW` localization, and PWA `prompt` update guards.

<details>
<summary>🔍 Expand Full Technical Specifications & Algorithm Details (v1.1.0)</summary>

1. **Multi-Format I/O & Project Archives (`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`)**
   - Full VASP 4/5 parsing supporting positive uniform scale, negative target volume, and per-axis scale lines, non-contiguous species blocks, Fortran `D` exponents, `Selective dynamics`, and `CONTCAR` trailing velocity truncation.
   - Auto-format detection, CIF 1.1 symmetry expansion with `Cartn` fallback, standard/Extended XYZ read-write, and full `.cellstudio.json` workspace restoration (camera, palette, bond rules, planes, and vectors); file pickers and `showOpenFilePicker()` enforce zero `accept` filters so extensionless `POSCAR`/`CONTCAR` files work on mobile.
   - Strict Unix `LF` (`\n`), BOM-free, normalized `1.0` scaling line `POSCAR` export with `-0.0` cleanup and automatic `POTCAR` species-order mismatch warnings.
2. **Project File Tree, Native Handle Persistence & VS Code-Style Live Sync**
   - Native File System Access directory/ZIP handle mounting and zero-dependency lazy `.zip` indexing (`handle-lazy` read-through caching, `256 MB` inflate guard, automatic large-file blacklist for `WAVECAR` / `CHGCAR`).
   - Bottom-up stage-semantic electronic grouping (handles asymmetric nested trees such as `Vanilla/CsPbBr3_222`, `Mn/ISPIN2`, `K/{band, dos, scf}`, separates Primary vs. Auxiliary `conv`/`relax`/`scf`/`bulk/*` folders, and persists manual pairing overrides).
   - Dual-engine live sync (`FileSystemObserver` on Desktop Chromium 133+; foreground `active-only` probing + manual sync on Chrome Android 132+) with non-disruptive stale-file banners; Write-Through + Cache-First IndexedDB v2 compact `Float32Array` binary LRU caching (30/80 MB + 25% free-quota guards with `onversionchange`/`onclose` self-healing).
3. **Publication-Grade VASP Band Structure & DOS Plotting**
   - Single bidirectional `[3D | Band & DOS]` switcher preserving one persistent WebGL context (`0px` layout shift) with cache-first cross-view linkage and in-place header streaming progress.
   - Zero-dependency headless SVG layout engine supporting `EIGENVAL`, streaming `PROCAR` projections (Colorline & Fatband with Fortran negative-sign glue protection and dimension caps), `DOSCAR` Total & PDOS (Gaussian smearing, default DOS axis `120` over `10..200`, orbital-distinct line styles), linked Band + DOS layouts, reciprocal $k$-path scaling with `X|K` discontinuities, cross-directory SCF Fermi-level resolution (tail `256 KB` `OUTCAR` reader), and `ISPIN=2` spin polarization.
   - Automatic band gap ($E_g$) & direct/indirect detection, degenerate VBM/CBM marker cycling, energy axis break (`//`), `[-8, +8]` eV fine energy window with `Full range / Auto` toggle, cross-group energy-window locking & persisted plot preferences, mouse/pen hover crosshair + `2.5x` vector magnifier loupe with Top-3 orbital readouts, and Publication Light `.svg` + 300 / 600 DPI `.png` export.
4. **VESTA-Grade Bonding Engine, Unified Shading & Element Color System**
   - 3-layer hybrid bond detection (dynamic periodic image shell search, Cordero covalent / Shannon ionic guards, Hoppe ECoN adaptive first-shell cutoff), VESTA Boundary Mode 2 ligand completion, single-batch 3D solid & segmented dashed bonds, and Bond Rules UI.
   - Unified `Standard` / `Glossy` / `Matte` / `Toon` shading across atoms, bonds, and polyhedra, silhouette outlines, depth cueing (isolated from transparent PNG exports), `CPK` / `VESTA` / `Muted` 3-tier color palettes (with selective cross-tab global sync and Band/PDOS color linkage), auto-enabling/auto-retracting polyhedral display style, and screen-space selection/measurement outlines.
5. **Quantitative Structure Analysis & Cross-Project Batch Benchmark**
   - Collapsible `Analysis` sections with live monospace summaries for reference volume/axis deltas ($\Delta V\%$), smart $Z$ and pseudocubic $a_{\mathrm{pc}} = (V/Z)^{1/3}$, Shannon (1976) $t/\mu$ factors (with Sn/Mn valence defaults), 3-mode bond/cation distances, $BX_6$ distortion $D$, bond-angle variance $\sigma^2$, tilt angle $\phi$, and 3D highlight linkage (guarded by `MAX_ANALYSIS_SHELL_HALF_WIDTH = 24` for skewed cells).
   - Dual-source `BatchAnalysisModal` (open tabs or checked project nodes beyond the 12-tab cap) with one-click Markdown copy and UTF-8 CSV export.
6. **Interactive Editing, Slab Builder, Symmetry & High-Res PNG Export**
   - Up to 12 independent pinned tabs (single-clicking a project node opens a pinned tab directly, replacing an untouched default sample tab on first click), batch selection, substitution, vacancy/interstitial edits (auto-throttling bonds/polyhedra above `2000` atoms), $3\times 3$ supercells, $+z$-aligned `(hkl)` Surface Slab Builder (`IDIPOL = 3`), `(hkl)` lattice planes, and 3D vector overlays (`MAGMOM` / tables / adaptive MIC relaxation diffs).
   - On-demand `@spglib/moyo-wasm` offline 230-space-group, Wyckoff, and standardization analysis; up to 4K transparent/white/canvas PNG snapshots; software WebGL `fenceSync` cleanup; and automatic `webglcontextlost` recovery.
7. **Multi-Device Ergonomics, Headless Modularity & AST Guards (v1.1.0)**
   - Dual-axis `DeviceProfile` adapting right-panel modes (`docked` / `overlay-drawer` / `compact-landscape` / `bottom-sheet`), left project drawer modes, and `>= 36px` touch targets across desktop, tablet, stylus, and mobile screens.
   - Smooth docked rail transitions, 3-stage magnetic mobile bottom sheet, bidirectional swipe-to-dismiss overlay drawers, radial theme transitions, and zero-re-render spring motion with `prefers-reduced-motion` support; Zen presentation mode (`F`), `?` shortcuts modal, PWA `prompt` update banner with dirty-tab guard, layered `ErrorBoundary`, and full `en` / `zh-TW` localization.
   - `v1.1.0` completes full headless modularization (`src/renderer/Viewport*.ts`, `src/project/{storage,sync,grouping,scanner}/`, zero-React controllers in `src/hooks/{project,electronic,viewport,analysis}/`, and `src/analysis/electronic/plot/`) backed by zero-dependency `scripts/verify-guards.mjs` maintaining 0 dependency cycles, 0 layer violations, and full design-system compliance.

</details>

<p align="right"><a href="#top">↑ Back to Top</a></p>

---

<a id="en-compat"></a>

### Browser & Device Compatibility

| Device / Browser | Native Handle Persistence | Live Folder Sync | Offline & Electronic Cache | UI Layout & Input |
|---|---|---|---|---|
| **Desktop Chromium 133+** (Chrome / Edge) | ✅ Full local directory & `.zip` handle persistence | ✅ Real-time `FileSystemObserver` events | ✅ Workbox precache + IndexedDB v2 binary instant reopen | Docked dual-rail workspace & keyboard shortcuts |
| **Tablets & Stylus/Hybrid** (iPad / Android Tablet / Surface) | ⚡ Core-dependent (native on Android Chrome 132+ / fallback on iPadOS) | ⚡ Foreground probing or manual resync | ✅ IndexedDB v2 structure & parsed binary LRU cache | Desktop-grade live SVG resize, pen crosshair, `2.5x` loupe, `>= 36px` targets |
| **Chrome Android 132+** | ✅ Local directory/`.zip` handles with `handle-lazy` indexing | ⚡ Foreground `'active-only'` lightweight probe + manual sync button | ✅ Write-Through + Cache-First `Float32Array` instant reopen | 3-stage magnetic bottom sheet & bidirectional swipe-to-dismiss drawers |
| **Safari / Firefox & Others** | ⚠️ Fallback to standard folder/ZIP picker import | ⚠️ Refresh via re-import | ✅ Full offline Workbox PWA & IndexedDB v2 caching | Responsive drawer layout with full 3D & SVG feature parity |

<p align="right"><a href="#top">↑ Back to Top</a></p>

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
| `npm run guard` | `node scripts/verify-guards.mjs` | Zero-dep AST guard (6 design redlines, layer isolation, 0 dependency cycles) |
| `npm test` | `vitest run` | Execute the unit and hook regression test suite |
| `npm run build` | `vite build` | Build production assets & PWA Service Worker (`VITE_BASE_PATH=/cell-studio/` for subpath deploy) |
| `npm run check` | `tsc --noEmit && npm run guard && vitest run && vite build` | Full pre-release verification pipeline |

> [!TIP]
> On Windows PowerShell, run `npm.cmd run check`; to verify the GitHub Pages subpath build locally, set `$env:VITE_BASE_PATH='/cell-studio/'` beforehand.

<p align="right"><a href="#top">↑ Back to Top</a></p>

---

<a id="en-docs"></a>

### Architecture & Documentation

| Document | Description |
|---|---|
| [`PROJECT_STATE.md`](PROJECT_STATE.md) | Current release status (`v1.1.0`), core engineering decisions, milestone roadmap, and full `src/` / `tests/` tree |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Unidirectional data flow, headless/renderer isolation matrix, coordinate/`renderOrder` math, and `manualChunks` splitting |
| [`docs/COMPONENTS.md`](docs/COMPONENTS.md) | UI component inventory and slice boundaries (`RightPanelShell`, `InspectorPanel`, `ProjectTreeSidebar`, plot layers, lazy modals) |
| [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md) | Porcelain/Obsidian semantic tokens, typography rules, 6 static scan redlines, and zero-re-render motion contracts |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Architecture Decision Records (`ADR-01`–`ADR-69`) covering physics bounds, VASP I/O guards, caching, and async races |
| [`docs/PLAYBOOKS.md`](docs/PLAYBOOKS.md) | Step-by-step checklists for adding 3D layers, undoable edits, electronic features, UI components, and tag releases |

<p align="right"><a href="#top">↑ Back to Top</a></p>

---

<a id="en-scope"></a>

### Out of Scope

> [!NOTE]
> To preserve client-side memory safety and responsive interaction across mobile and desktop browsers, the following remain intentionally excluded:
> - `CHGCAR` / `LOCPOT` / `ELFCAR` 3D volumetric data & isosurface rendering
> - Powder X-ray diffraction (XRD) simulation

<p align="right"><a href="#top">↑ Back to Top</a></p>
