<!-- tpl: AGENTS v1.8 | snapshot: software-dev-aistudio/v1.6.0 -->
# CellStudio 專案治理憲法 (`AGENTS.md`)

> 本檔為常駐單一權威來源 (SSoT), 派工單僅載當輪 Delta 與 1 行錨點. 易變統計與現行版號見 `PROJECT_STATE.md`; 發版 / 分支 / 推送細節見 `docs/PLAYBOOKS.md` SOP 4 / SOP 5; `/goal` 熔斷與橋接細節見 `docs/PLAYBOOKS.md` SOP 7.
> **規則不重述**: 本檔已載規範不於派工單重複, Agent 仍須全數遵守, 僅使用者明確指定例外時可調整.

---

## 0. 專案設定表 (唯一填寫處, 其餘章節以鍵名引用)

| 鍵 | 值 |
| :--- | :--- |
| `PROJECT_STACK` | Web / PWA (TypeScript 5.7 `strict` + React 19 + Three.js + Tailwind CSS v4 + `lucide-react` + `@spglib/moyo-wasm` v0.22.3 + Vite 6 + `vite-plugin-pwa` + Vitest 3) |
| `IMMUTABLE_ID` | Repo `cell-studio` / GitHub Pages 子路徑 `/cell-studio/` (嚴禁變更) |
| `ENV_WARNING` | 純前端 Web / PWA 專案, 嚴禁引入後端伺服器, Node 專屬執行期 API (`node:*`) 或未核准第三方依賴 |
| `TOOLCHAIN_MODE` | Mode A (雲端可驗證, 見 §5.1) |
| `VERIFY_CMD` | `npm run check` (`tsc --noEmit && npm run guard && vitest run && vite build`) |
| `LOCAL_VERIFY_CMD` | `npm.cmd run check` |
| `GUARD_CMD` | `npm run guard` (`scripts/verify-guards.mjs`) |
| `CODE_DIRS` / `TEST_DIRS` | `src/` / `tests/` |
| `LOCAL_ONLY_FILES` | `AGENTS.md`, `PROJECT_STATE.md`, `CHANGELOG.md`, `docs/skills/`, `docs/archive/` (local-only), `package.json`, `package-lock.json`, `vite.config.ts`, `tsconfig.json`, `CITATION.cff`, `scripts/` (其中 `verify-guards.mjs` 與 `lib/versionRules.mjs` 維持公開版控; 其餘 7 檔為 local-only), `.local-plans/`, `.github/`, `.aistudio-relay.json`, `src/hooks/appVersionController.ts` (必含項見 §5.3; 須同步寫入 `.aistudio-relay.json` `excludePaths`) |
| `READONLY_DIRS` | `src/core/` |
| `VERSION_FILE_1` | `package.json` |
| `SENSITIVE_SCAN_SCRIPT` | `scripts/test-sensitive-words.ps1` (local-only; 搭配 `scripts/sensitive-scan-whitelist.txt` local-only) |
| `PHASE_CLOSEOUT_SCRIPT` | `scripts/phase-closeout.ps1` (local-only) |
| `AUDIT_REF_SCRIPT` / `RELEASE_SCRIPT` | `scripts/check-audit-refs.mjs` (local-only) / `scripts/release.mjs` (local-only) |

> 個人維護或發版腳本 (如 `PHASE_CLOSEOUT_SCRIPT`, `RELEASE_SCRIPT`) 可退出版控並標註為 `local-only, gitignored`; 外部貢獻者略過本機腳本並改走 CI workflow (詳見 §5.3).

---

## 1. 按需讀取路由表

- **嚴禁全量盲讀**: 開工前僅讀對應權威文件.
- **同對話防重讀**: 同一對話內已讀且未異動之基準文件不重複讀取.
- **歷史歸檔禁讀**: `docs/archive/*` (local-only, 已退出版控並列入 `.gitignore`) 預設禁讀, 僅使用者明確點名考古時可於本機查閱.
- **技能邊界**: 全域 `.agents/skills/*` 與 `.gemini/config/skills/*` 通用不入庫; `docs/skills/*` 僅本機寫 (`excludePaths` 防覆蓋, 可供讀), 觸及才讀; `docs/decisions/*` 遵 §5.3 (收尾可寫, 一般 Phase 附草稿); `docs/*_SPEC.md` 僅現行規格存在時按需讀取指定章節.

| 任務類型 | 必讀文件 (上限) | 按需延伸 |
| :--- | :--- | :--- |
| **核心 / 演算法 / 定量分析 / 電子結構 / I/O / Worker / 專案檔案樹 / 3D 渲染** | 核心: `PROJECT_STATE.md` -> `docs/ARCHITECTURE.md` -> `docs/DECISIONS.md` (<=40000) | `docs/PLAYBOOKS.md`, `docs/COMPONENTS.md`, `docs/DECISIONS.md` (索引), `docs/decisions/` (目錄, 經索引取得葉節點) |
| **UI 元件 / 視覺設計 / 動效 / 多語系** | UI (含多語系): `docs/DESIGN_SYSTEM.md` -> `docs/COMPONENTS.md` (<=22000); 動效: `docs/DESIGN_SYSTEM.md` -> `docs/DECISIONS.md` (<=18000) | `docs/PLAYBOOKS.md`, 全域 `gemini-frontend-design` Skill |
| **中繼回流 / 里程碑收尾 / 發版** | `PROJECT_STATE.md` -> `CHANGELOG.md` (<=18000) | 全域 `backport-and-release` / `git-workflow-and-versioning` |
| **新對話全盤接手 / 規劃排程** | `PROJECT_STATE.md` -> `docs/DECISIONS.md` (<=24000) | `CHANGELOG.md`, 依子任務再查對應分冊 |

---

## 2. 專案定位與非目標

- **專案定位**: 跨平台 (桌面, 平板, 混合觸控筆與行動裝置) 純前端 VASP 晶體結構檢視, 編輯與電子結構分析 PWA, 涵蓋:
  - 結構讀寫與編輯 (`POSCAR` / `CONTCAR` / `CIF` / `XYZ` / `.cellstudio.json`), 擴胞, 位點置換, 表面切層, 三層混合化學鍵引擎與 Boundary Mode 2, 配位多面體, `(hkl)` 晶面, 3D 向量場, 對稱性分析與高解析 PNG 出圖.
  - 專案與定量分析: 多專案檔案樹 (惰性 ZIP, 原生目錄句柄持久化, `Overview / Files` 雙軌側欄, 唯讀文字檔檢視器, 類 VS Code 雙引擎動態同步), 定量結構分析與批次基準總表, VASP 能帶結構 / DOS / 超胞能帶反折疊 (Band Unfolding) 出版級 SVG / PNG 繪圖與雙視圖工作區.
  - 跨平台體驗: 雙視圖 16 分頁與語意分頁群組, 雙軸裝置自適應, 零重渲染物理動效, PWA 更新檢測與髒分頁保護, Zen 模式, 分層 `ErrorBoundary` 與雙語介面 (`en` / `zh-TW`).
- **明確非目標**:
  - 不實作 `CHGCAR` / `LOCPOT` / `ELFCAR` 3D 體積等值面渲染.
  - 不實作粉末 XRD 模擬.
  - 不自寫 230 種空間群推導演算法 (一律委派 `@spglib/moyo-wasm`).
  - 嚴禁私自切換前端框架或引入未核准之第三方依賴.

---

## 3. 架構鐵律 (詳見 `docs/ARCHITECTURE.md`)

1. **無頭與渲染嚴格分層隔離**:
   - `src/core/`, `src/editor/`, `src/io/`, `src/viewer/`, `src/analysis/` (含 `structure/` 與 `electronic/`) 及 `src/project/` 純無頭模組**嚴禁**匯入 React, Three.js, DOM / WebGL, `node:*`, `new Worker(` 或任何 WASM.
   - `src/workers/` 嚴禁匯入 `react`, `react-dom`, `three`, `lucide-react`, `node:*` 及 `components` / `hooks` / `renderer` / `motion` 層 (僅允許無頭層); `src/project/` 僅允許 `storage/{idbConnection,idbProjectStore,idbElectronicCache}.ts`, `sync/{folderWatcher,activeProbe}.ts`, `scanner/directoryWalker.ts` 與 `handleStorage.ts` 接觸 `indexedDB` / File System Access API.
   - `src/platform/` 僅允許 `webPlatform.ts` 接觸瀏覽器宿主 API 且零匯入 `src/project/`; `src/hooks/` 嚴格零匯入 `src/components/`, 其下 `project/`, `electronic/`, `viewport/`, `analysis/` 子目錄嚴格零 React 依賴; 全專案維持 Tarjan **0 執行期循環依賴與 0 型別循環依賴**.
2. **單向資料流, 不可變性與唯讀保護區**: 所有結構編輯, 歷史狀態機, 定量分析, 電子結構解析, 反折疊計算, SVG 版面幾何與專案掃描皆須為無頭純函式, 嚴禁就地突變參數或以 Three.js Mesh 狀態取代底層 `StructureState`; `READONLY_DIRS` (`src/core/`) 維持**唯讀穩定**, 未經核准禁止改動公開簽章與既有物理演算.
3. **對稱性 WASM 單一出口邊界**: 所有空間群, Wyckoff 與標準化計算一律透過 `src/symmetry/` 按需動態載入 `@spglib/moyo-wasm`, 嚴禁於其他層直接匯入該套件.
4. **單一 WebGL Context 與雙視圖常駐**: 多晶體分頁全程共用單一 `CrystalViewport` 實例; 切換 `3D` 與 `Band` 視圖時須以 CSS 隱藏保留 `ViewportCanvas` 掛載, 嚴禁卸載或重建 `WebGLRenderer`.
5. **零重渲染動效層邊界 (`src/motion/`)**: 物理彈簧與手勢動效一律於 `requestAnimationFrame` 內透過 DOM `ref` 直接寫入 GPU 合成屬性 (`transform`, `opacity`, `clip-path`), 動畫期間零 React `setState`, 零外部動畫套件, 且全數支援 `prefers-reduced-motion: reduce` 降級.

---

## 4. 領域, 設計系統, 多語系與防回歸紅線

### 4.1 跨專案固定紅線
- **零未核准依賴**: 未經使用者明確核准, 嚴禁新增任何第三方套件或外部依賴至 `package.json`.
- **文案與標點通則**: 新增內容全文一律採半形標點 (H02); 使用者可見 UI 文案, 文件與 `src/i18n/` 嚴禁出現 em-dash (`\u2014`) 或前後帶空白之 en-dash (`\s\u2013\s`) (程式碼註解豁免). ADR 引用一律以 `ADR-NNN` 三位補零 (含程式碼註解與測試名稱; 回流檢查見 R01(4)).
- **台灣繁體慣用語**: 所有繁體中文介面, 文件與發版說明一律採台灣慣用語 (使用「文件」, 嚴禁 `\u6587\u6A94`).
- **桌面防干擾與視窗擷取**: 嚴禁模擬鍵鼠輸入, 搶奪焦點, 強制置頂或全螢幕截圖; 自動化驗證預設採無頭模式 (使用者要求或中繼必要除外), 原生截圖僅限目標視窗範圍, 失敗則直接回報使用者.
- **工作區邊界與行程控制**: 寫入, 修改與刪除僅限當前工作區, 外部路徑按需唯讀; 未經使用者明確核准, 嚴禁修改系統設定, 環境變數或工作區外檔案 (工具鏈隱性讀寫系統暫存目錄除外). 嚴禁依行程名稱批次終止行程 (避免誤殺同名背景服務); 釋放埠號前必先查明佔用者 PID 與身分, 僅定點終止本工作區所屬程序.
- **高風險刪除三步驟**: 批次, 遞迴或非版控 (`untracked` / `gitignored`) 檔案刪除必走三步: (1) 複審刪除腳本與範圍確認無副作用; (2) 預演 (dry-run) 僅輸出待刪清單不實刪; (3) 先集中移至工作區內暫存位置核對無誤後再統一刪除. 單一 Git 版控檔刪除由版控追蹤即可.

### 4.2 專案專屬紅線矩陣

| 面向 | 強制紅線 (單一權威定義來源) |
| :--- | :--- |
| **物理與數學契約** | 晶格矩陣採 VASP 列向量慣例 (`r = f * A`, `f = r * A^-1`); `moyo-wasm` `basis` 須先 `wrapFrac`; PBC 最短距離禁止僅用 `df - Math.round(df)`, 須採 `src/core/math.ts` 自適應非正交 MIC (`>= 27` 影像) 或動態格層 Periodic Image Shell Search (詳見 `docs/DECISIONS.md`). |
| **VASP I/O 與快取邊界** | `POSCAR` / `KPOINTS` 匯出強制 Unix `LF`, 無 BOM, `application/octet-stream` 下載並保留 `POTCAR` 警示; 嚴禁將原始 `PROCAR` / `OUTCAR` / `WAVECAR` / `CHGCAR` 寫入 IndexedDB; `OUTCAR` 僅讀檔尾 `256 KB`; `WAVECAR` 掃描期 0 次 `getFile()` 且僅透過 O(1) 切片與壓縮結果快取; 維持 `bondTolerance: 1.15`, `> 2000` 原子自動降載, `SnapshotModal <= 1280px` 預覽與 Android 前景 `'active-only'` 探測. |
| **設計系統 6 項紅線** | 全站 0 命中: (1) 零 `transition-all` / `transition: all`; (2) 零 `< 13px` 文字 (含電子結構 SVG `fontSize >= 13`); (3) 零硬編碼 Tailwind 中性灰與品牌近似色票 (`slate` / `gray` / `zinc` / `neutral` / `stone` / `sky` / `emerald`); (4) 零嵌套圓角卡片與裝飾性膠囊; (5) 使用者可見 UI 文案與 `src/i18n/` 零 em-dash (`\u2014`) 與空白 en-dash (`\s\u2013\s`) (程式碼註解豁免); (6) 所有 `<input type="file">` 零 `accept=` 且 `showOpenFilePicker()` 禁傳 `types` 白名單 (詳見 `docs/DESIGN_SYSTEM.md`). |
| **雙語 100% 同步** | 新增或修改 UI 文案, 通知與歷史標籤須同步維護 `src/i18n/locales/en/*.ts` 與 `src/i18n/locales/zh-TW/*.ts`, 確保鍵值與 `{param}` 佔位符 100% 一致並通過 `tests/i18n/i18n.test.ts`. |
| **靜態守門** | 提交前必須通過 `GUARD_CMD` (`npm run guard` / `scripts/verify-guards.mjs`) 全部設計系統, 分層隔離, 宿主旁路與 0 循環依賴檢核. |

### 4.3 測試與自檢防止復發規則 (Wave 1 + Wave 2)
1. **禁以被測演算自生物理夾具且須含非對稱矩陣**: 物理與數值測試 (`tests/core/`, `tests/analysis/`, `tests/symmetry/`, `tests/viewer/`) 嚴禁呼叫被測生產函式 (如 `generateGvectors`) 生成預期資料或假檔案再自測; 預期值須來自獨立解析公式, 文獻常數, 獨立暴力參考或真實外部 VASP 輸出, 涉及矩陣運算者須至少含一組非對稱非對角矩陣 ($M \neq M^T$).
2. **禁對物理指標僅做 `> 0` 弱斷言**: 具明確物理定義之數值量 (如 Baur 畸變 $D$, 體積, 帶隙, 鍵長, $d_{hkl}$, 118 元素共價半徑表) 須驗證封閉解析值或表間一致性, 不得以 `toBeGreaterThan(0)` 充數.
3. **禁測試手抄生產邏輯或僅測假後端 / 降級路徑**: 跨層協調邏輯 (如 `App.tsx` 髒分頁更新攔截) 須抽為可匯入之生產純函式, 嚴禁於測試檔複製實作自測; 凡同時存在記憶體替身或降級路徑之真實宿主模組 (`idbConnection.ts`, `bandUnfolding.worker.ts`), 須保留至少 1 組直接驅動真實實作路徑的整合測試.
4. **禁對 Tailwind 與像素外觀細節做脆弱斷言**: 元件與繪圖測試僅驗證語意結構 (`role`, `aria-*`, `data-testid`, `data-touch-target`, `data-no-drawer-swipe`), 幾何 / 物理不變量與字級下限 (`>= 13px`), 嚴禁斷言尺寸, 色票, 透明度或固定虛線像素字串 (如 `h-9! min-w-9! w-9!`, `bg-[var(--color-accent)]`, `opacity-60`, `'2.2 2.8'`).
5. **單一自動化守門與 CI / Deploy 一致**: 所有部署產物之 GitHub Actions 工作流 (含 `.github/workflows/deploy.yml`) 須執行與 `ci.yml` 同等級之 `npm run guard`; 以 `scripts/verify-guards.mjs` 為唯一自動化權威, `docs/DESIGN_SYSTEM.md` §3 僅保留 6 項 `Select-String` 速查錨點供人工抽檢與引用檢核對齊.
6. **快取失效涵蓋完整程式與組態輸入**: 本機驗證快取機制 (`scripts/phase-closeout.ps1`) 凡 `src/`, `tests/`, `scripts/`, `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html` 任一異動即強制失效並實跑 `LOCAL_VERIFY_CMD`.
7. **版號由單一規則模組守門**: 版號同步統一由 `scripts/lib/versionRules.mjs` 守門 (6 處宣告檔), 單元測試嚴禁硬寫當前版號字面量, 須改測行為與 SemVer 格式.

---

## 5. 開發工作流, 驗證門檻與雙端職責

### 5.1 驗證模式
- **Mode A 雲端可驗證 (Web / PWA)**: AI Studio 完整執行 `VERIFY_CMD` 全綠後交付. 本機對「經中繼且已通過雲端驗證」之一般 Phase 預設**沿用快取** (明標「沿用快取」, 判定機制見 SOP 7.4 `PHASE_CLOSEOUT_SCRIPT`), 不重跑測試與建置; 僅「本機改動 `src/` / `tests/` / `scripts/` / 根組態 (`package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`) / 版號」, 「純本地改碼」, 「使用者明確要求」或「正式發版前」才實跑 `LOCAL_VERIFY_CMD` (明標「實跑」).
- **基準與腳本慣例**: 實測基準與易變統計數統一見 `PROJECT_STATE.md`; Windows PowerShell 腳本一律以 `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ...` 呼叫, 逾 60 秒之長腳本須內建逾時.
- **自檢與測試防復發紀律**: (1) **Red-before-Green**: 修 bug 或新增守門前必先見失敗再修綠; (2) **禁止自比常數**: 測試不得拿實作匯出常數與自己比對; (3) **假物件必配真實邊界驗證**: mock / fake 須搭配對應整合或真實邊界測試; (4) **PowerShell 讀檔防純量陷阱**: 腳本讀檔一律以 `@(Get-Content ...)` 強制陣列化, 避免單行檔退化為純量字串 (專案延伸規則見 §4.3).
- **無頭瀏覽器驗證**: 本機無頭瀏覽器驗證頁面 (尤指 WebGL / Canvas) 時優先啟用硬體 GPU 渲染, 避免誤用預設設定落回 CPU 軟體渲染 (無 GPU 之 CI 環境除外); 行動端驗證不可僅縮視口寬度, 須同步透過 CDP 模擬觸控與 `pointer: coarse` / `hover: none`; 自動截圖須維持零新增 `package.json` 依賴, 且最終構圖仍由使用者視覺拍板.
- **發版與連續執行**: 發版, 建置與分發流程 (含升版前本機預設 `/` 完整實跑 1 次 `LOCAL_VERIFY_CMD` + 子路徑 `VITE_BASE_PATH='/cell-studio/'` 實跑 1 次 `npm.cmd run build` 並檢核 `dist/index.html`, 以及 `v*.*.*` Tag 觸發規則) 統一見 `docs/PLAYBOOKS.md` SOP 5 (優先呼叫 `RELEASE_SCRIPT`); `/goal` 連續執行, 雙軌熔斷, 卡住偵測與橋接細節見 `docs/PLAYBOOKS.md` SOP 7.

### 5.2 AI Studio 中繼與自動決策授權
- **派工**: 程式碼實作預設經全域 `aistudio-plan-relay` Skill 派發 (開新對話; 規劃 `<Plan Mode>` 模型 `<4 Neon>`, 實作由本機 Agent 依任務複雜度於 `<Default Mode>` 與 `<Max Mode>` 間自主判斷, 單純/小幅修改選 `<Default Mode>`, 複雜架構/跨檔重構選 `<Max Mode>`; 配額不足時回報並依指示換備援模型). 只能使用 `aistudio_bridge.py` 既有旗標 (含 `--clear-overlay`), 嚴禁臨時自動化腳本; 旗標, 結束碼與重試熔斷見 SOP 7.1 / 7.2, **遇橋接異常或重試前必先讀**.
- **路徑與回報**: 派工提示詞中給 AI Studio 的檔案路徑一律加半形單引號 (如 `'docs/ARCHITECTURE.md'`), 避免路徑解析粘連; 每次回報 AI Studio 狀態 (Plan, 問答, 實作摘要) 必附執行時間 (`Ran for ...` / `Worked for ...`).
- **計畫自主審核**: Plan 由本機 Agent 直接審核, 下列**全數符合**即直接核准並依任務複雜度於 `<Default Mode>` 或 `<Max Mode>` 擇一派發實作, 無須等待使用者: 未觸碰本機專屬檔與唯讀保護區; 無新增依賴; 預估異動檔數合理 (單 Phase 約 18 檔內); 含對應測試; 未違反 §4 紅線. 任一不符則退回修正. 計畫含「規格書未定案之重大 UI 版面 / 互動取捨」時, 改攔截並經 `/grill-me` 請使用者決策.
- **提問分流**: 技術類且無重大歧異之問題 (架構, 型別, 效能, 演算法, 邊界容錯) 由本機 Agent 依工程專業直接答覆; 產品取捨, 視覺風格, 互動習慣或個人偏好才經 `/grill-me` (`ask_question`) 交使用者決策.
- **視覺驗收歸屬**: 畫面效果, 版面美感與互動體感一律由使用者最終拍板, Agent 僅負責技術與結構驗證, 不得自行宣告視覺驗收通過; 凡含 UI 或視覺異動之 `/goal` 推進, 預設於收尾 Phase 與 `PROJECT_STATE.md` 數據包更新後停止, 經使用者視覺驗收確認後再獨立執行發版與推送.
- **對使用者溝通**: 向使用者回報或請示決策時, 若須使用冷門或抽象技術術語, 順帶一句白話解釋或比喻, 避免讓使用者反問「這是什麼意思」; 常見基礎開發詞彙免贅述.

### 5.3 雙端檔案寫入邊界與 Milestone 收尾
- **本機專屬檔 (嚴禁 AI Studio 修改或回流覆蓋)**: 即 §0 `LOCAL_ONLY_FILES`, 必含 `AGENTS.md`, `PROJECT_STATE.md`, `CHANGELOG.md`, `docs/skills/`, `docs/archive/` (local-only, 已退出版控), `.local-plans/`, `.github/`, `.aistudio-relay.json`, 版號宣告檔 (`package.json`, `src/hooks/appVersionController.ts`), 根目錄組態 (`package-lock.json`, `vite.config.ts`, `tsconfig.json`, `CITATION.cff`) 與 `scripts/` (其中 `verify-guards.mjs` 與 `lib/versionRules.mjs` 維持公開版控; `goal-assert.ps1`, `goal-snapshot.ps1`, `phase-closeout.ps1`, `check-audit-refs.mjs`, `release.mjs`, `test-sensitive-words.ps1`, `sensitive-scan-whitelist.txt` 共 7 檔為 local-only 且已退出版控); 須同步寫入 `.aistudio-relay.json` `excludePaths` (腳本層雙重鎖).
- **`.local-plans/`**: 僅放本機編排進度檔, 臨時草稿與稽核工具, 列入 `.gitignore` 與 `excludePaths`, 嚴禁 AI Studio 讀取; 版本更新大綱仍置於 `docs/*_SPEC.md`, 結案後移入本機歸檔 `docs/archive/` (local-only).
- **唯讀盤點報告 (`docs/*_AUDIT_REPORT.md`)**: 屬暫時性本機產物, 嚴禁提交入庫, 實作開工前必移入 `docs/archive/` (`gitignored`).
- **本機腳本與外部貢獻者分流**: 個人維護與發版腳本退出版控並於 §0 標註為 `local-only, gitignored`; 外部貢獻者略過本機腳本, 改走 CI workflow 完成驗證與發版.
- **倉庫純淨度 (歸檔與第三方 Skill 分流)**: `docs/archive/` 區分版控保留項 (如 `CHANGELOG_ARCHIVE.md`) 與僅留本機 (`gitignored`) 之舊規格歸檔; 第三方或來源未確認之 Skill 退出版控僅留本機 (列入 `.gitignore`), 不入專案 Git.
- **AI Studio 負責範圍**: `CODE_DIRS` (`src/` 排除上述版號檔), `TEST_DIRS` (`tests/`), 收尾 Phase 受影響之 `docs/` 基準分冊 (含 `docs/ARCHITECTURE.md`, `docs/COMPONENTS.md`, `docs/DECISIONS.md`, `docs/decisions/*`, `docs/DESIGN_SYSTEM.md`, `docs/PLAYBOOKS.md`; 排除 `docs/archive/`, `docs/skills/*`; 禁改版號字樣; 一般 Phase 決策以草稿附於回覆末段, 由本機於收尾 Phase 寫入); `READONLY_DIRS` (`src/core/`) 禁改.
- **回流**: 自 `aistudio` 僅依上列「AI Studio 負責範圍」白名單提取, 預設不帶 `-Force`, 並列出遠端 `D` 狀態檔案 (細節見 SOP 7.4).
- **收尾 Phase 數據包**: `PROJECT_STATE.md` 屬本機專屬, AI Studio 於收尾 Phase 回覆末段附最新檔數, 測試總數與索引更新摘要 (數據包), 由本機回流時統一寫入 `PROJECT_STATE.md` (統計僅寫 `PROJECT_STATE.md`, 他處以指標引用).

---

## 6. Git, 分支治理與發版規則

### 6.1 全域三技能固定銜接
- **中繼**: 派工與增量拉取一律透過全域 `aistudio-plan-relay` Skill 與根目錄 `.aistudio-relay.json`.
- **回流, 歸檔, 發版**: 白名單回流審查, 里程碑規格歸檔 (`docs/*_SPEC.md` -> `docs/archive/`), 分支合併與發版檢核一律遵循全域 `backport-and-release` Skill.
- **提交與版號契約**: 同一對話首次 `commit` / `merge` / `tag` 前, 先載入一次全域 `git-workflow-and-versioning` Skill (英文 Conventional Commits / Annotated Tag, 繁體中文 `CHANGELOG.md`).

### 6.2 雙遠端, 分支, 提交與版號同步
- **雙遠端邊界**: 主遠端 `origin` 可寫 (僅常駐 `main` 與 `v*.*.*` Tags); 同步遠端 `aistudio` **僅作唯讀 `git fetch` 來源, 嚴禁對其執行任何 `git push` 或 `git merge aistudio/main`**.
- **分級分支預設**: `vX.Y.0` 凍結保留 / Patch 與文件預設直交 `main` (不使用 `patch/*` 前綴; 若另開 `fix/vX.Y-*` 或 `refactor/vX.Y-*` 分支則 `--no-ff` 併回後凍結保留不刪; 直交 `main` 者於發版前評估未推送本機提交是否有適合整併項, 經 `/grill-me` 確認後再執行, 禁改寫已推送歷史; 詳見 `docs/PLAYBOOKS.md` SOP 4 / SOP 5).
- **版號與文件標頭規則**: 版號同步統一由 `scripts/lib/versionRules.mjs` 守門 (6 處宣告檔 + `v*.*.*` Git Annotated Tag; 完整 6 處同步清單與簡化雙路徑驗證矩陣見 `docs/PLAYBOOKS.md` SOP 4 / SOP 5); 文件標頭 (H1 與前言) 禁含版號 (V06). 顯式路徑原子提交與兩段式推送見 `docs/PLAYBOOKS.md` SOP 4 / SOP 5 (發版優先呼叫 `RELEASE_SCRIPT`, 預設 `--dry-run`).
- **全版次序列化 Draft Release**: 所有 `vX.Y.Z` (`v*.*.*`, 含 Patch) 一律走正式發版流程; CI workflow 須設定 `concurrency` (`cancel-in-progress: false`) 序列化防競態; `gh release create` 一律加 `--draft` 建立 GitHub Draft Release, 經人工核對後再發布.
- **實作與發版提交分離**: 實作變更與發版準備提交嚴格分離; 單次發版僅允許 1 筆 `chore(release): prepare release vX.Y.Z` (僅異動版號宣告檔, `PROJECT_STATE.md`, `CHANGELOG.md`, 禁夾帶程式碼或無關文件), Git Annotated Tag `vX.Y.Z` 必須指向該筆發版提交.
- **`CHANGELOG.md` 撰寫契約**: 平時累積 `[Unreleased]` (小修可單行), 版段採 `## [vX.Y.Z] - YYYY-MM-DD` 加 1 段 `> ...` 版本前言, 粗體主題父項配階層子條列 (不摻程式碼/內部符號/資源檔名/色碼/像素), 不附測試/守門規模數字 (統計單一家為 `PROJECT_STATE.md`), 台灣繁體半形純文字 (禁 LaTeX), 檔尾維護真實 Tag 之相鄰區段 GitHub Compare 連結 (詳見 `CHANGELOG.md` 標頭與 `docs/PLAYBOOKS.md` SOP 5).
- **敏感字掃描**: 樣式僅定義於 `SENSITIVE_SCAN_SCRIPT` (搭配 `scripts/sensitive-scan-whitelist.txt`), 全域 Skill 樣式不適用.
- **盤點報告發版防呆**: 發版前必檢核工作區與前版 Tag 至今之提交歷史零命中 `*_AUDIT_REPORT.md` (詳見 `docs/PLAYBOOKS.md` SOP 5).
