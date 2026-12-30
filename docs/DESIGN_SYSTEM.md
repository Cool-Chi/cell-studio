<!-- tpl: DESIGN_SYSTEM v1.0 | snapshot: software-dev-aistudio/v1.6.0 -->
# CellStudio 設計系統 (`DESIGN_SYSTEM.md`)

> 寫入者: AI Studio 於收尾 Phase 寫入 (AGENTS §5.3), 本機審. 色碼與物理常數以程式碼為準, 本檔僅存實碼指標 (`路徑#符號`); UI 原語紅線之家為 §3.

## 1. 語意 Token

| 語意角色 | 程式碼路徑#符號 |
| :--- | :--- |
| 畫布底色 (同步 3D/圖表) | `src/index.css#--color-canvas` |
| 導覽列/側欄/抽屜/Modal 主表面 | `src/index.css#--color-surface` |
| 軌道/指標/輸入框微底色 | `src/index.css#--color-surface-subtle` |
| 次要控制項懸停回饋 | `src/index.css#--color-surface-hover` |
| 1px 髮絲分隔線與邊框 | `src/index.css#--color-border` |
| 懸停邊框與滑桿軌道 | `src/index.css#--color-border-strong` |
| 主文字 (>13:1) | `src/index.css#--color-text` |
| 次要說明/標籤 (>=5.2:1) | `src/index.css#--color-text-muted` |
| 唯一主強調色 (主 CTA/啟用線/焦點環) | `src/index.css#--color-accent` |
| 主強調色懸停 | `src/index.css#--color-accent-hover` |
| 啟用項目淡底 | `src/index.css#--color-accent-subtle` |
| 主強調色按鈕文字 | `src/index.css#--color-accent-text` |
| 僅限真實警示 (含 `-subtle`) | `src/index.css#--color-warning` |
| 僅限破壞性/錯誤態 (含 `-subtle`) | `src/index.css#--color-danger` |
| 僅限成功回饋 (含 `-subtle`) | `src/index.css#--color-success` |

## 2. 字體與動效紀律

- 雙字體 `--font-sans`/`--font-mono`: 預覽/矩陣/路徑/電子碼/快捷鍵用 mono, 一般數值一律 sans+`.tabular-nums` (ADR-010, ADR-026)
- 3 級字號硬下限 13px (`--text-heading`/`--text-body`/`--text-sm`, 僅 `AppHeader` 品牌豁免); SVG (`plotLayout.ts`) >= 13 (ADR-039)
- 基礎動效 `--duration-ui`/`--ease-instrument`, reduced-motion, `color-scheme`, 細捲軸與 `.instrument-slider` 見 `src/index.css` (ADR-015)
- 物理動效由 `src/motion/spring.ts` (`MAX_FRAME_DT`/`stepSpring`) 驅動, 動畫期間嚴禁 `setState` 且須支援 reduced-motion 降級 (ADR-015)
- `useTactilePress` 採 `TACTILE_PRESS_SPRING`/`TACTILE_RELEASE_SPRING`/`TACTILE_REENTER_SPRING` 與 `HOLD_LOCK_DELAY_MS` (ADR-015, ADR-052)
- `useLiquidIndicator` 採 `LIQUID_FAST_SPRING`/`LIQUID_SLOW_SPRING` 雙緣交替驅動並以 `clip-path` 同步對比層 (ADR-015)
- `useExpandingTabs` 採 `TAB_FLIP_SPRING`/`TAB_SCROLL_SPRING`, `TAB_EXPAND_SCALE` (僅分頁>=2) 與 `TAB_MASK_FADE_PX` (ADR-015, ADR-017)
- `useMagneticSheet` 採 `SHEET_FOLLOW_SPRING` 與遲滯半徑; 行動 `half` 態採真實 Flex 重框與 `SHEET_HALF_MAX_HEIGHT_PX` (ADR-013, ADR-015)
- `useSwipeDismissDrawer` 採 `resolveDrawerSwipeAxis`, `isWithinDrawerEdgeGuard` 與 `shouldDismissDrawerOnRelease` 雙向滑關 (ADR-048, ADR-052)
- `useModalMotion` 控彈窗轉場; 主題切換掛 `data-theme-transitioning="true"` 凍結色票過渡並播 `triggerRadialThemeTransition` (ADR-015)

## 3. UI 原語與靜態守門

- 基礎原語 (`src/components/ui/`): Button, SegmentedControl(iconOnly), Switch, ModalShell, SectionHeader, CollapsibleSection (ADR-010, ADR-026)
- 數值原語 (`src/components/ui/`): SliderField, DualRangeSlider; 完整元件清冊見 `docs/COMPONENTS.md` (ADR-010, ADR-026)
- 單一強調色; 每區/頂部列/Modal Footer 至多 1 個 `primary` 按鈕; 禁巢狀圓角卡片, 裝飾膠囊與 `uppercase`+`tracking-` 眉標; 英文採 Sentence case (ADR-026, ADR-045, ADR-074)
- 零 `transition-all` 或 `transition: all` (Guard design/no-transition-all)
- 零 `< 13px` 字級 (禁 `text-xs`/SVG `< 13`) (ADR-039, Guard design/min-font-size-13px, Guard design/svg-min-font-size-13)
- 零硬編碼灰階與品牌近似色盤 (Guard design/no-hardcoded-palette)
- UI 與 i18n 零禁用破折號, 註解豁免 (Guard design/no-em-or-spaced-en-dash)
- 選檔禁 `accept=` 與 picker `types` (ADR-002, ADR-043, Guard design/no-file-accept, Guard design/no-picker-extension-filter)
- 靜態檢核以 `npm run guard` (`scripts/verify-guards.mjs`) 為主要自動化權威, 下方保留 6 項速查指令供人工抽檢與引用錨點對齊 (ADR-026)

### PowerShell 靜態違規速查錨點 (須全數無輸出)

```powershell
$ui = @("index.html","src/index.css","src/App.tsx") + (Get-ChildItem src/components -Recurse -Filter *.tsx).FullName
Select-String -Path $ui -Pattern 'transition-all|transition:\s*all'
Select-String -Path $ui -Pattern 'text-[(8|9|10|11|12)px]|\btext-xs\b'
Select-String -Path $ui -Pattern '\u2014| \u2013 '
Select-String -Path $ui -Pattern '\b(slate|gray|zinc|neutral|stone|sky|emerald)-\d{2,3}\b'
Select-String -Path $ui -Pattern 'uppercase.*tracking-|tracking-.*uppercase'
Select-String -Path $ui -Pattern 'accept='
```

## 4. 多語系與術語對照

- 架構: `src/i18n/` (`I18nContext.tsx`/`locales/`), 經 `useI18n()`/`t()` 插值 (ADR-010, ADR-067)
- 持久化: 經 `src/platform/` 存 `LOCALE_STORAGE_KEY`, 依 `navigator.language` 同步 `lang` (ADR-063)
- `tests/i18n/i18n.test.ts` 強制驗鍵值與佔位符; 匯出 POSCAR/CIF/XYZ 註解維持 ASCII/英文 (ADR-005, ADR-048)
- 保留不強譯: VASP 檔名與專有縮寫 (PBC/MAGMOM/Wyckoff/ECoN/VBM/CBM/DOS/PDOS/ISPIN/LORBIT/MIC/PWA) 與符號 (ADR-010, ADR-048)

| 英文 | 繁中術語 | 英文 | 繁中術語 |
|---|---|---|---|
| Unit cell/Supercell | 晶胞/擴胞 | Coordination polyhedra | 配位多面體 |
| Surface slab/Vacuum | 表面切層/真空層 | Miller index (hkl) | 密勒指數 (hkl) |
| Fractional/Cartesian | 分數/笛卡兒座標 | Space group/Tolerance | 空間群/對稱容差 |
| Selective dynamics | 選擇性動力學 | Standardize/Conv./Prim. | 標準化/慣用/原胞 |
| Tolerance/Octahedral | 容忍/八面體因子 | Octahedral distortion | 八面體畸變/傾斜角 |
| Band structure/DOS | 能帶結構/態密度 | Fermi level/Band gap | 費米能階/能隙 |
| Gaussian smearing | 高斯展寬 | Bond rules | 化學鍵規則 |
| Zen/Publication light | 純淨展示/期刊白底 | Live folder sync | 動態資料夾同步 |
