# DESIGN_SYSTEM.md — 設計系統、物理動效與 i18n 操作手冊

本文件彙整 CellStudio（Optical Crystallography / Precision Instrument）的視覺 Token、元件原語、靜態紅線與雙語（`en` / `zh-TW`）規範。

## 1. 雙主題語意 Token（`src/index.css`）

| CSS 變數 | Light（Gallery Porcelain） | Dark（Obsidian Instrument） | 用途 |
|---|---|---|---|
| `--color-canvas` | `#F5F7FA` | `#0B0D10` | 3D WebGL 畫布、電子圖表底色與頁面底色（同步 `CrystalViewport` 與 `theme-color`） |
| `--color-surface` | `#FFFFFF` | `#12161B` | 導覽列、左右側欄、行動抽屜、Modal 主表面 |
| `--color-surface-subtle` | `#EEF1F6` | `#191F26` | 分段軌道、指標平鋪微底色、輸入框底色 |
| `--color-surface-hover` | `#E4E9F1` | `#222A33` | 次要／無框控制項懸停回饋 |
| `--color-border` | `#D7DEE8` | `#262F3A` | `1px` 結構髮絲分隔線與輸入框邊框 |
| `--color-border-strong` | `#B8C3D4` | `#394656` | 懸停邊框與滑桿軌道 |
| `--color-text` | `#0F1722` | `#F1F5F9` | 主文字（對比度 `> 13:1`） |
| `--color-text-muted` | `#4A5668` | `#94A3B8` | 次要說明、欄位標籤與單位（對比度 `>= 5.2:1`） |
| `--color-accent` | `#1D4ED8` | `#3B82F6` | **唯一主強調色**：單一主 CTA、啟用分頁底線、焦點環 |
| `--color-accent-hover` | `#1E40AF` | `#2563EB` | 主強調色懸停態 |
| `--color-accent-subtle` | `#E8F0FE` | `#172544` | 啟用項目淡底提示 |
| `--color-accent-text` | `#FFFFFF` | `#FFFFFF` | 主強調色按鈕文字 |
| `--color-warning` / `-subtle` | `#B45309` / `#FEF3C7` | `#F59E0B` / `#2B1E08` | 僅限真實警示：`Modified`、POTCAR 異動、量測、大超胞、非自洽 $E_F$ |
| `--color-danger` / `-subtle` | `#BE123C` / `#FFE4E6` | `#F43F5E` / `#2E1018` | 僅限破壞性／錯誤態：刪除、解析失敗 |
| `--color-success` / `-subtle` | `#047857` / `#D1FAE5` | `#10B981` / `#06281E` | 僅限成功回饋：複製成功、POTCAR 順序一致 |

## 2. 字體、3 級字號與動效紀律
- **雙字體系統**：`--font-sans`（`"IBM Plex Sans", ...`）與 `--font-mono`（`"IBM Plex Mono", ...`）。`--font-mono` 用於原始文字檔預覽框（`ImportModal` / `ExportModal`）、`SupercellModal` $3\times 3$ 矩陣格、檔案路徑、電子結構角色代碼（`C P D B E`）與快捷鍵按鍵標記；一般數值一律 `--font-sans` + `.tabular-nums`。
- **3 級內文字號（硬下限 `13px`）**：`--text-heading`（`1rem` / `16px`）、`--text-body`（`0.875rem` / `14px`）、`--text-sm`（`0.8125rem` / `13px`）；僅 `AppHeader` 品牌字標 `CellStudio` 豁免為 `1.125rem`（`18px`、`tracking-[-0.03em]`）。電子結構 SVG 圖表（`plotLayout.ts`）於 `viewBox` 內所有文字字級同樣強制 `>= 13`。
- **動效與卷軸**：`--duration-ui: 180ms`、`--ease-instrument: cubic-bezier(0.22, 1, 0.36, 1)`，搭配 `@media (prefers-reduced-motion: reduce)`；`:root` / `.dark` 設定對應 `color-scheme`，搭配全域細捲軸與 `.instrument-slider`。
- **物理彈簧常數與手勢／轉場規則（`src/motion/`）**：
  - 全部物理動效由 `src/motion/spring.ts`（`dt <= 1/30`、子步積分）驅動，動畫期間零 React `setState`，且支援 `prefers-reduced-motion: reduce` 瞬時降級：
    - `useTactilePress`：`sinkScale = 0.94`、`sinkTranslateY = 1.5px`、`cancelRadius = 44px`、`HOLD_LOCK_DELAY_MS = 70`、`touchSlop = 8px`；按下 `ζ=0.85, k=920`、回彈 `ζ=0.82, k=620`、滑回 `ζ=0.85, k=880`（`threshold = 0.002`）。
    - `useLiquidIndicator`：`fastSpring` `ζ=0.82, k=550`、`slowSpring` `ζ=0.88, k=380`（`threshold = 0.5`）。
    - `useExpandingTabs`：FLIP 重排 `ζ=0.78, k=460`、自動捲入 `ζ=0.88, k=360`、選中擴張 `1.05×`（僅分頁數 `>= 2`）、雙向 `32px` 漸層遮罩。
    - `useMagneticSheet`：遲滯 `enterRadius = 72px` / `exitRadius = 90px`、切換 `0.85×`、阻尼彈簧 `ζ=0.85, k=520`（`threshold = 0.5`）；行動端 `half` 態高度上限 `min(48dvh, 440px)`。
    - `useSwipeDismissDrawer`：左側專案檔案樹行動抽屜左滑關閉手勢；軸向意圖鎖定（`8px` 門檻，`|dy| > |dx| * 1.15` 放行垂直捲動）、邊緣系統返回防誤觸（`isWithinEdgeSwipeGuard`）、跟手 `translate3d` 與遮罩透明度同步、向右微阻尼（`<= 12px`），放手達 `30%` 寬度或速度 `vx <= -0.45 px/ms` 順暢關閉。
    - `useModalMotion`：一般進場 Scrim `180ms` / Panel `220ms`（`translateY 8px, scale 0.98`）；輸入型進場 Scrim `200ms` / Panel `250ms`（`translateY 20px, scale 0.92`）；統一退場 `150ms`。
  - **View Transitions 主題切換（`radialThemeTransition.ts`）**：`::view-transition-old(root)` 與 `::view-transition-new(root)` 關閉預設動畫並設 `mix-blend-mode: normal`，切換期間於 `<html>` 掛載 `data-theme-transitioning="true"` 凍結子元件色票過渡，同步重繪 Three.js 畫布後，對 `::view-transition-new(root)` 播放 `400ms`（夾限 `200..700ms`）`ease-out` 圓形 `clipPath` 擴散。

## 3. UI 原語（`src/components/ui/`）與硬性紅線
- **基礎原語**：`Button`（`primary`/`secondary`/`ghost`/`danger`）、`SegmentedControl`（`radiogroup`）、`Switch`（`switch`）、`ModalShell`（桌面置中／行動抽屜與單一主 CTA Footer）、`SectionHeader` 與 `CollapsibleSection`（`1px` 髮絲頂部線、純 CSS Grid 列高平滑折疊與等寬純文字 `summary`）、`SliderField`（標籤 + `tabular-nums` + 滑桿）、`DualRangeSlider`（雙端點能量視窗滑桿）。完整元件目錄見 `docs/COMPONENTS.md`。
- **設計紅線**：單一強調色；每區／頂部列／Modal Footer 至多 1 個 `primary` 按鈕；零 `transition-all`；零 `< 13px`（禁 `text-xs`、`text-[10px]`、`text-[11px]`、`text-[12px]`，含 SVG `viewBox` 字級 `>= 13`）；零硬編碼 `slate-*`/`sky-*`/`emerald-*`；零 em-dash (`—`) 與帶空白 en-dash (` – `)；零 `uppercase` + `tracking-` 眉標；零巢狀圓角卡片與裝飾性膠囊；英文全採 Sentence case；全站所有 `<input type="file">` 嚴禁 `accept=` 屬性（原生 `showOpenFilePicker()` 亦不設副檔名白名單）。

### PowerShell 靜態違規掃描指令（須全數無輸出）
```powershell
$ui = @("index.html","src/index.css","src/App.tsx") + (Get-ChildItem src/components -Recurse -Filter *.tsx).FullName
Select-String -Path $ui -Pattern 'transition-all|transition:\s*all'
Select-String -Path $ui -Pattern 'text-[(8|9|10|11|12)px]|\btext-xs\b'
Select-String -Path $ui -Pattern '—| – '
Select-String -Path $ui -Pattern '\b(slate|sky|emerald)-\d{2,3}\b'
Select-String -Path $ui -Pattern 'uppercase.*tracking-|tracking-.*uppercase'
Select-String -Path $ui -Pattern 'accept='
```

## 4. 多語言系統（`src/i18n/`）與術語對照
- **架構**：`types.ts`、`en.ts`、`zh-TW.ts`、`I18nContext.tsx`、`index.ts`；透過 `useI18n()` / `t(key, params)` 支援 `{param}` 插值。
- **持久化與偵測**：鍵名 `cellstudio.locale` 存於 `localStorage`；無紀錄時依 `navigator.language`（`zh*` → `zh-TW`，其餘 `en`）決定初始語系，同步更新 `document.documentElement.lang`，於 `AppHeader` 切換 `EN / 繁中`。
- **覆蓋範圍與測試**：已完成 i18n Phase 1–3（涵蓋全部 UI 元件、Modal 與 `src/hooks/` 動態通知及 Undo/Redo 標籤）；`tests/i18n/i18n.test.ts` 強制檢查 `en` / `zh-TW` 鍵值對齊、非空與 `{...}` 佔位符一致；匯出之 `POSCAR` / `CIF` / `XYZ` 檔案註解維持 ASCII/英文。

| 英文（Sentence case） | 繁體中文標準術語 | 英文（Sentence case） | 繁體中文標準術語 |
|---|---|---|---|
| Unit cell | 晶胞 | Coordination polyhedra | 配位多面體 |
| Supercell | 擴胞 / 超晶胞 | Miller index `(hkl)` | 密勒指數 `(hkl)` |
| Surface slab | 表面切層 | Space group | 空間群 |
| Vacuum thickness | 真空層厚度 | Symmetry tolerance | 對稱容差 |
| Fractional / Direct | 分數座標 | Standardize cell | 標準化晶胞 |
| Cartesian `(Å)` | 笛卡兒座標 `(Å)` | Conventional / Primitive cell | 慣用晶胞 / 原胞 |
| Selective dynamics | 選擇性動力學 | Bond rules | 化學鍵規則 |
| Tolerance / Octahedral factor | 容忍因子 / 八面體因子 | Octahedral distortion / tilting | 八面體畸變 / 傾斜角 |
| Band structure | 能帶結構 | Density of states (DOS) | 態密度 |
| Fermi level | 費米能階 | Band gap (Direct / Indirect) | 帶隙（直接 / 間接） |
| Gaussian smearing | 高斯展寬 | Publication light | 期刊白底出版模式 |
| Zen / Presentation mode | 純淨展示模式 | Live folder sync | 動態資料夾同步 |

- **保留不強譯縮寫與符號**：`CellStudio`、`VASP`、`POSCAR`、`CONTCAR`、`CIF`、`XYZ`、`POTCAR`、`INCAR`、`KPOINTS`、`EIGENVAL`、`PROCAR`、`DOSCAR`、`OUTCAR`、`PBC`、`MAGMOM`、`Wyckoff`、`(hkl)`、`Å`、`CN`、`ECoN`、`VBM`、`CBM`、`DOS`、`PDOS`、`ISPIN`、`LORBIT`、`Δd`、`Δf`、`Δr`、`P1`、`PNG`、`SVG`、`DPI`、`MIC`、`PWA`。
