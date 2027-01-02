<!-- tpl: PROJECT_STATE v1.0 | snapshot: software-dev-aistudio/v1.6.0 -->
# CellStudio 專案狀態 (`PROJECT_STATE.md`)

> 本檔為本機專屬, AI Studio 嚴禁修改 (見 `AGENTS.md` §5.3); 收尾 Phase 之數據包由本機回流時統一寫入. 易變統計僅存於下表「現行實測基準」列, 他處以指標引用.

| 欄 | 值 |
| :--- | :--- |
| **專案名稱** | CellStudio (Repo: `cell-studio`) |
| **目前版本** | `v1.3.11` |
| **當前階段** | `v1.3.12` 能帶邊緣分析: 拋物線載子有效質量與 VBM/CBM 主導軌域歸屬 (Phase 1~2) 已完成並直交 `main` (待人工視覺驗收後發版) |
| **現行實測基準** | 原始碼 298 TS/TSX + 1 CSS (`src/` 299 檔); 測試 108 測試檔 / 996 測試案例; `npm run guard` 0 違規 / 0 循環依賴; 主包 461.01 kB / gzip 103.76 kB (`< 500 kB`, 0 警告, 專屬解析 Worker 36.75 kB); ADR 94 筆 |
| **最後更新** | 2027-01-02 |

---

## 1. 決策與規範指標

| 主題 | 權威來源 |
| :--- | :--- |
| 決策與 Why | `docs/DECISIONS.md` (跨平台架構, 分層隔離, 數學慣例與對稱性引擎見 ADR-001, ADR-009, ADR-010, ADR-015, ADR-019, ADR-032, ADR-063, ADR-064, ADR-065, ADR-067, ADR-076) |
| 分層與邊界 | `docs/ARCHITECTURE.md`; 鐵律見 `AGENTS.md` §3 |
| 紅線與靜態守門 | `AGENTS.md` §4; `GUARD_CMD` |
| 分支, 提交, 發版 | `docs/PLAYBOOKS.md` SOP 4 / SOP 5 |
| `/goal` 連續執行與熔斷 | `docs/PLAYBOOKS.md` SOP 7 |
| 各版變更 | `CHANGELOG.md` |
| 寫入邊界與本機專屬檔 | `AGENTS.md` §5.3 |
| 版號宣告與 6 處同步 | `VERSION_FILE_1`; `scripts/lib/versionRules.mjs`; `AGENTS.md` §6.2 |

## 2. 路線圖與里程碑

| 里程碑 | 版本 | 核心交付摘要 | 狀態 | 歸檔規格書 |
| :--- | :--- | :--- | :--- | :--- |
| **M1~M7** | `v0.1.0~v0.8.0` | 無頭核心引擎, 3D 檢視器與 PWA, 互動編輯器, 多面體與對稱性引擎, 多格式互通, 晶面/切層/向量場, 設計系統與雙語文件體系 | 已完成 | `docs/archive/M1_SPEC.md` ~ `M7_SPEC.md` (local-only) |
| **M8~M9.9** | `v0.9.0~v0.10.9` | 行動裝置與多晶體分頁工作區, 零重渲染物理動效, 定量結構分析與批次表, 視覺渲染與三層配色, 專案檔案樹/惰性 ZIP/IDB 快取, 三層混合化學鍵引擎 | 已完成 | `docs/archive/M8_SPEC.md` ~ `M9_9_SPEC.md` (local-only) |
| **M10~M10.8.4** | `v0.11.0~v0.13.3` | VASP 能帶與 DOS 繪圖工作區, 階段電子群組與原生句柄持久化, 雙視圖統一與 Zen 模式, 雙軸裝置自適應與串流進度快取 | 已完成 | `docs/archive/M10_SPEC.md` ~ `M10_8_SPEC.md` (local-only) |
| **v1.0.0** | `v1.0.0` | 系統強化 (Phase 1~3): 跨平台抽象 `src/platform/`, 非同步世代與離屏防線, 動態分包與巨型模組拆解, 高價值測試與雙路徑總檢 | 已完成 | `docs/archive/V1_0_HARDENING_SPEC.md`, `V1_AUDIT_LEDGER.md`, `PROJECT_STATE_ARCHIVE.md` (local-only) |
| **v1.0.1** | `v1.0.1` | 收尾微調: 輔助 Hook 參照穩定化, `React.Profiler` 重繪探針與 DW-04/DW-06 競態回歸補強 | 已完成 | `docs/archive/PROJECT_STATE_ARCHIVE.md` (local-only) |
| **v1.1.0** | `v1.1.0` | 程式碼健檢與模組化重構 (Phase 1A~6B): 0 循環依賴, 嚴格模式與解析防呆, i18n/電子繪圖/專案/Hook/視口無環拆解與 UX 精進 | 已完成 | `docs/archive/PHASE0_AUDIT_REPORT.md`, `PRE_PHASE6_AUDIT_REPORT.md`, `PROJECT_STATE_ARCHIVE.md` (local-only) |
| **v1.2.0** | `v1.2.0` | 多專案工作區 (Phase 1~5): IDB v3 多專案與動態配額, 雙軌側欄, 唯讀文字檢視器, 能帶多分頁與熱池, 語意分頁群組與四級頂部列 | 已完成 | `docs/archive/V1_2_SPEC.md`, `PROJECT_STATE_ARCHIVE.md` (local-only) |
| **v1.3.0** | `v1.3.0` | 超胞能帶反折疊 (Phase 0~5): 無頭反折疊核心, `WAVECAR` 隔離與三源切片, ES Web Worker, 向量 SVG 散點與雙 UI 入口 | 已完成 | `docs/archive/V1_3_SPEC.md`, `PROJECT_STATE_ARCHIVE.md` (local-only) |
| **v1.3.1** | `v1.3.1` | 繪圖排版與出圖強化 (Phase 1~3): 能量軸零點連動/下標與動態邊距, 純能帶圖例修正與零重渲染拖曳, 3D/電子出圖解耦, 下載選單整合與 `Shift+S` 截圖快捷鍵, 全站「能隙」統一與每圖能隙索引記憶 | 已完成 | `docs/archive/V1_3_1_AUDIT_REPORT.md` (local-only) |
| **v1.3.2** | `v1.3.2` | 全站窄窗防裁切與高頻操作圖示化 (Phase 1, 2A, 2B, 2C): `SegmentedControl` 圖示與 `iconOnly` 模式, `ElectronicCanvasTopBar` 容器寬度自適應與橫捲遮罩, `AppHeader` 主視圖切換器小視窗純圖示化, 面板窄窗溢出修復與電子/3D/分析/專案側欄 P1 圖示化 | 已完成 | `docs/archive/V1_3_2_UI_ICON_AUDIT_REPORT.md` (local-only) |
| **v1.3.3** | `v1.3.3` | 投影軌域與自旋樣式優化 (Phase 1, 2): 12 色雙底通用色盤與 body Portal 色盤彈窗, `PROCAR`/`DOSCAR` 軌域聯集提取, 依元素預設摺疊全開關分組 (`LORBIT=11` 次級展開) 與單一預設切換器, 跨分頁記憶體配色鎖定 (`lockProjectionColors`) | 已完成 | `docs/archive/V1_3_3_AUDIT_REPORT.md` (local-only) |
| **v1.3.4** | `v1.3.4` | 3D 量測工作流與拾取優化 (Phase 1, 2): 多筆常駐量測模型與鍵長/鍵角分流狀態機, 3D 多線/夾角圓弧與高解析 PNG 2D 縮放合成, 零重渲染可關閉 2D 標籤層, 預設直選最上層與 `Alt+點擊` 重疊選單 (1-9 快選), 左上角次級量測條/全模式清空鈕與 `M`/`Esc` 3D 快捷鍵 | 已完成 | `docs/archive/V1_3_4_3D_INTERACTION_AUDIT_REPORT.md` (local-only) |
| **v1.3.5** | `v1.3.5` | 多原子框選, 單原子顯隱與簡報高亮出圖 (Phase 1~3): 零 GC 2D 矩形框選引擎與跨裝置手勢隔離 (`B` 鍵與 `Shift+拖曳`), 單原子非破壞顯隱與 Boundary Mode 2 / 多面體防復活聯動 (`H`/`Shift+H`), 原子/鍵結/鍵角自訂高亮標註圖層與簡報級 PNG 出圖同步 | 已完成 | `docs/archive/V1_3_4_3D_INTERACTION_AUDIT_REPORT.md` (local-only) |
| **v1.3.6** | `v1.3.6` | 行動端介面精修與電子結構匯入重構 (Phase 1~2): 窄窗正交/透視純圖示與量測單行橫捲條, 行動端頂列外顯檢視/量測切換且維持右側零位移, 電子頂列移除重複能隙與上傳鈕, 電子頁籤列 `+` 能力偵測分流選單與多計算子目錄自動拆頁擷取 (暫態記憶體索引隔離, 冷分頁懶載與 4 槽 LRU) | 已完成 | `docs/V1_3_6_MOBILE_AND_ELECTRONIC_AUDIT_REPORT.md` |
| **v1.3.7** | `v1.3.7` | 晶軸指示器視角面板與零捲動出圖/匯出重排 (Phase 1~2): 左下角可點擊 `AxisGizmo` 懸浮視角面板 (歐拉角編輯, 角度+縮放複製貼上與手動貼上降級, 一鍵套用全部 3D 分頁相對框景對齊, 步進微調, 反向晶軸與 180 度翻轉, 3 組視角書籤), 截圖預設關閉晶軸指示器, `ModalShell` 桌機寬幅檔位與 `SnapshotModal` / `ExportModal` 全 4 分頁左右雙欄零外層捲動佈局 | 已完成 | `docs/archive/V1_3_7_GIZMO_AND_EXPORT_UI_AUDIT_REPORT.md` (local-only) |
| **v1.3.8** | `v1.3.8` | 內建 VASP 專案範本與無頭 GPU 截圖重排 (Phase 1~3): `cspbbr3-demo` 清單契約與純記憶體零 IDB 載入管線, 冷啟動四重防覆蓋守衛與行動端不遮擋, `ImportModal` 內建專案範本入口與雙語同步, 總覽項目 `CsPbBr3` 與資料夾名稱分離, 無頭截圖穩定測試識別碼與零重渲染就緒訊號, PWA 範本快取規則與 4 張桌機/行動硬體 GPU 實機截圖更新 | 已完成 | `docs/archive/V1_3_8_SAMPLE_AND_SCREENSHOT_AUDIT_REPORT.md` (local-only) |
| **v1.3.9** | `v1.3.9` | 超胞能帶反折疊實測收斂修復與防呆強化 (Phase 1~2): Hybrid/HSE06 `scfKpointOffset` 嚴格能帶區段匹配與越界警告, 結構化 `UnfoldingDiagnostics` 保留/回滾與 IDB 快取鍵強化 (`referenceEFermi`/`gammaHalfAxis`/`scfKpointOffset` 與輕量標頭還原), 獨立暴力 `WAVECAR` 測試夾具重構, `ElectronicUnfoldingSection` 分級診斷橫幅與條件式 `vasp_gam` (`NGXhalf / NGZhalf`) 單行下拉覆寫 | 已完成 | `docs/archive/V1_3_9_BAND_UNFOLDING_AUDIT_REPORT.md` (local-only) |
| **v1.3.10** | `v1.3.10` | 電子結構解析器極端格式加固與能隙契約修正 (Phase 1~2): Fortran 缺 `E` 指數與標頭/離子編號黏連修復, HSE06 混合權重 0-權重濾波對齊, `PROCAR` `ISPIN=1` `[0,2]` 佔據數歸一化, 非磁 16 欄 SOC `DOSCAR` 消歧與 `OUTCAR`/`PROCAR` `isNonCollinear` 端對端透傳, `fermiMode='manual'` 切入 `method='fermi'` 即時重算能隙, `OUTCAR` 256 KB 檔尾多候選輪詢與非阻斷提示, 無 `E_F` 絕對能量軸雙語回退及 `evaluatePlotCrosshair` Spin-down 隔離 | 已完成 | `docs/archive/V1_3_10_ELECTRONIC_PARSERS_AUDIT_REPORT.md` (local-only) |
| **v1.3.11** | `v1.3.11` | 大型 `DOSCAR` 串流化與電子解析 Web Worker 下沉重構 (Phase 1~2): 無頭 `Uint8Array` 切行與零正則數值掃描器 (`vaspNumberScanner.ts`), `parseDoscarStream` 單趟串流與 `ADR-068` 防 OOM 上限, `PROCAR` 位元組掃描與 SOC O(1) 跳列, `electronicParser.worker.ts` 專屬 ES Worker 與 `worker.terminate()` 硬搶佔取消, 三源零複製 (`blob` / `deflate-blob` 炸彈防護 / `bytes`) 接線, `phase: 'doscar'` 進度回報與 4 槽 `hotCacheRef` 去除 `doscarText` 駐留 | 已完成 | `docs/archive/V1_3_11_ELECTRONIC_WORKER_AUDIT_REPORT.md` (local-only) |
| **v1.3.12** | `v1.3.12` | 能帶邊緣分析 (Phase 1~2): 無頭帶邊物理核心 (`bandEdgeAnalysis.ts`: 獨立 CODATA `HBAR_SQ_OVER_ME_EV_A2`, 斷點/零步長重複頂點/轉折隔離分支掃描, 縮放 3x3 `Float64` 高斯消去拋物線載子有效質量 `m_e*`/`m_h*`, VBM/CBM 簡併帶群三層主導軌域歸屬與 `primToSuperKIndex` 零複製反折疊查表, `resolveActiveSpinGap` 共用輔助), `useElectronicWorkspace` 獨立 `useMemo` 與繪圖滑桿解耦且零 IDB 寫入, `ElectronicBandGapSection` 平面雙子區 (`LORBIT=11` `lm` 次軌域展開鈕與剪貼簿摘要擴充), 雙語 100% 同步, `ADR-094` 與真實 VASP 獨立 Python 交叉驗算 | 待人工視覺驗收 | `docs/archive/V1_3_12_BAND_EDGE_ANALYSIS_AUDIT_REPORT.md` (local-only) |

## 3. 檔案結構索引

| 路徑 | 職責 |
| :--- | :--- |
| `src/core/` | M1 無頭核心引擎 (VASP 解析/匯出, 自適應 MIC, 基礎晶體運算; `READONLY_DIRS`) |
| `src/editor/` | 無頭結構編輯狀態, Undo/Redo, 批次選取與 Slab Builder |
| `src/io/` | 多格式互通 (CIF / XYZ / `.cellstudio.json`) 與格式工具 |
| `src/viewer/` | 無頭三層混合化學鍵引擎, Boundary Mode 2, 色盤, 多面體, `(hkl)` 晶面與向量場 |
| `src/analysis/` | 無頭定量晶體結構分析 (`structure/`) 與 VASP 能帶/DOS/反折疊與 SVG 繪圖 (`electronic/`) |
| `src/project/` | 多專案掃描 (`scanner/`), 階段群組 (`grouping/`), 動態同步 (`sync/`), IDB v3 快取 (`storage/`), 惰性 ZIP 與二進位編解碼 |
| `src/platform/` | 跨平台宿主 I/O 單一收斂層 (剪貼簿, Blob, 句柄挑選器, `PlatformStorage`; 零反向依賴 `src/project/`) |
| `src/symmetry/` | `@spglib/moyo-wasm` 唯一隔離適配層與按需動態載入 |
| `src/workers/` | ES Module Web Worker (`bandUnfolding.worker.ts`, `electronicParser.worker.ts`) 與零複製傳輸契約 |
| `src/hooks/` | 參照穩定 Hooks 與零 React 控制器子目錄 (`project/`, `electronic/`, `viewport/`, `analysis/`); 零匯入 `src/components/` |
| `src/motion/` | 零 Re-render 物理動效, 觸控手勢與可逆按壓 (僅操作 DOM `ref`) |
| `src/renderer/` | `CrystalViewport` 協調器, 無環 `Viewport*.ts` 子模組, 圖層與 `AxisGizmo` |
| `src/components/` | React UI 元件, 雙視圖工作區, `React.lazy` 對話框與 `React.memo` 切片面板 |
| `src/i18n/` | 零依賴 `en` / `zh-TW` 雙語領域子字典 (`locales/`) 與 Context |
| `tests/` | Vitest 單元與整合測試套件 (對應 `src/` 分層結構, 含 `helpers/` 與 `scripts/`) |
| `docs/` | 治理與架構基準文件, `decisions/` ADR 葉節點 (`archive/` 為本機歸檔, local-only) |
| `scripts/` | 公開版控腳本: 靜態守門 (`verify-guards.mjs`) 與版號規則 (`lib/versionRules.mjs`); 其餘 7 檔 (快照/斷言/收尾/引用檢查/敏感字掃描與白名單/發版輔助) 為本機專屬 (local-only) |

## 4. 下一步

1. **完成 `v1.3.12` 人工視覺驗收**: 檢視能帶工作區 `ElectronicBandGapSection` 載子有效質量 (`m_h*`/`m_e*`) 與帶邊主導軌域平面子區 (含窄窗 `320px-360px` 換行與 `LORBIT=11` `lm` 展開互動).
2. **執行 `v1.3.12` 正式發版**: 視覺驗收通過後依 `docs/PLAYBOOKS.md` SOP 5 整理 `CHANGELOG.md`, 透過 `scripts/release.mjs` 完成升版, 雙路徑建置驗證, 建立 `v1.3.12` Annotated Tag 與兩段式推送 `origin`.
