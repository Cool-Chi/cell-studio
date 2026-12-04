# CellStudio 元件索引（Component Index）

本文件彙整 `src/App.tsx`、`src/components/*.tsx` 與 `src/components/ui/*.tsx` 的正式 UI 名稱、元件路徑與入口觸發點，供 M7 後續維護與多語言（i18n）對照使用。

## 1. 應用根殼層與工作區元件

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| CellStudio Workspace / CellStudio 工作區 | `App` — `src/App.tsx`（由 `src/main.tsx` 掛載） | 組合四大自訂 Hooks（視口、編輯工作階段、對稱性、快捷鍵）並協調工作區與對話框生命週期。 |
| Top Navigation Header / 頂部導覽列 | `AppHeader` — `src/components/AppHeader.tsx`（常駐於 `App.tsx` 頂部） | 顯示品牌字標、結構公式與來源、`Modified` 狀態、`Inspect / Measure` 切換與匯入／快照／匯出／主題／側欄動作。 |
| Camera Control Bar / 相機控制條 | `CameraControlBar` — `src/components/CameraControlBar.tsx`（常駐於 `App.tsx` 視口左上角） | 提供 `Ortho / Persp` 投影切換、晶軸方向對齊（`a, b, c, a*, b*, c*`）與視角重設按鈕。 |
| Floating Editor Dock & Selection Bar / 浮動編輯工具塢與選取動作列 | `EditorToolbar` — `src/components/EditorToolbar.tsx`（常駐於 `App.tsx` 視口底部置中；選取原子時原地切換） | 在預設模式提供歷史／選取／建模工具，並在 `inspect` 模式選取原子時自動切換為批次置換與編輯動作列。 |
| 3D Crystal Viewport / 3D 晶體視口 | `ViewportCanvas` — `src/components/ViewportCanvas.tsx`（常駐於 `App.tsx` 中央主畫布） | 掛載 Three.js `CrystalViewport` 與 2D `AxisGizmo`，並投影顯示 3D 量測點標籤、距離與鍵角覆蓋層。 |
| Warning & Status Banner / 狀態與警示橫幅 | `WarningBanner` — `src/components/WarningBanner.tsx`（當有解析錯誤、操作錯誤、I/O 警示或通知時於視口上方顯示） | 以語意色票統一呈現檔案解析錯誤、結構警示、操作失敗與一般操作提示訊息。 |
| Overlapping Hit Menu / 重疊原子選取選單 | `HitDisambiguationMenu` — `src/components/HitDisambiguationMenu.tsx`（點擊重疊原子候選時由 `App.tsx` 於點擊座標開啟） | 在多顆原子射線重疊時列出候選原子與索引，讓使用者精確選取目標原子。 |

## 2. 右側檢視面板與子區段

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| Inspector Sidebar / 檢視側欄 | `InspectorPanel` — `src/components/InspectorPanel.tsx`（桌面右側欄或行動底部抽屜，由 `AppHeader` 收合／展開） | 提供 `Inspect`、`Display`、`Symmetry` 三分頁切換，並呈現結構摘要、晶格參數、量測與多面體指標。 |
| Atom Editor / 原子編輯器 | `AtomEditSection` — `src/components/AtomEditSection.tsx`（內嵌於 `InspectorPanel` 的 `Inspect` 分頁） | 提供單顆與多顆選取原子的元素置換、分數／笛卡兒座標編輯、相對位移與 `Selective dynamics` 旗標設定。 |
| Display Controls / 顯示控制面板 | `ControlPanel` — `src/components/ControlPanel.tsx`（內嵌於 `InspectorPanel` 的 `Display` 分頁） | 控制顯示樣式、主題、晶胞外框、`Selective dynamics` 標記、原子／鍵結縮放與元素對自訂鍵長截斷。 |
| Coordination Polyhedra / 配位多面體設定 | `PolyhedraSection` — `src/components/PolyhedraSection.tsx`（內嵌於 `ControlPanel` 內部） | 控制配位多面體顯示開關、透明度、稜線可視性與中心－配體元素對規則增刪。 |
| Lattice Planes / (hkl) 晶面設定 | `LatticePlaneSection` — `src/components/LatticePlaneSection.tsx`（內嵌於 `ControlPanel` 內部） | 新增、編輯與切換密勒指數 `(hkl)` 晶面的偏移、顏色、透明度與外框線顯示。 |
| Vector Overlay / 3D 向量場設定 | `VectorOverlaySection` — `src/components/VectorOverlaySection.tsx`（內嵌於 `ControlPanel` 內部） | 支援匯入 `MAGMOM`、三欄向量表或計算弛豫前後位移差，並調整 3D 箭頭縮放、著色模式與圖例。 |
| Symmetry & Wyckoff / 對稱性與 Wyckoff 分析 | `SymmetryPanel` — `src/components/SymmetryPanel.tsx`（內嵌於 `InspectorPanel` 的 `Symmetry` 分頁） | 調整 `symprec` 容差執行空間群分析、點擊選取 `Wyckoff` 等效軌道，並轉換慣用胞或原胞。 |

## 3. 互動對話框（Modals）

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| Load Crystal Structure or Project / 匯入晶體結構或專案 | `ImportModal` — `src/components/ImportModal.tsx`（由 `AppHeader` `Import` 按鈕觸發） | 支援無副檔名限制選檔、拖放、文字貼上、`XYZ` 真空緩衝設定與內建示範結構載入。 |
| Export Structure and Project / 匯出結構與專案 | `ExportModal` — `src/components/ExportModal.tsx`（由 `AppHeader` `Export` 主按鈕觸發） | 提供 `POSCAR`、`CIF (P1)`、`XYZ`、`Project (.cellstudio.json)` 四格式即時預覽、`POTCAR` 順序檢查與 Unix `LF` 下載。 |
| Export Publication Snapshot / 匯出高解析 PNG 出圖 | `SnapshotModal` — `src/components/SnapshotModal.tsx`（由 `AppHeader` `Snapshot` 按鈕觸發） | 設定解析度預設、透明／純白／畫布背景與覆蓋層開關，產生輕量預覽並匯出高解析 PNG。 |
| Build Supercell / 建構超胞 | `SupercellModal` — `src/components/SupercellModal.tsx`（由 `EditorToolbar` `Supercell` 按鈕觸發） | 支援倍數或 $3\times 3$ 整數矩陣擴胞、即時預估晶格／原子數，並提供 `> 2000` 原子自動關閉鍵結防護。 |
| Surface Slab Builder / 表面切層建模器 | `SlabBuilderModal` — `src/components/SlabBuilderModal.tsx`（由 `EditorToolbar` `Slab` 按鈕觸發） | 依 `(hkl)` 方向、層數、真空層、正交化與終止面候選建構表面模型，並支援固定底層原子。 |
| Add Atom / 新增原子 | `AddAtomModal` — `src/components/AddAtomModal.tsx`（由 `EditorToolbar` `Add atom` 或 `Insert midpoint` 觸發） | 驗證元素符號、填寫選取質心座標、換算分數／笛卡兒座標，並提示 `< 0.8 Å` 重疊警示。 |
| Batch Select Atoms / 批次選取原子 | `BatchSelectModal` — `src/components/BatchSelectModal.tsx`（由 `EditorToolbar` `Batch select` 按鈕觸發） | 依元素、分數座標切層或 MIC 球半徑篩選原子，支援取代／聯集／差集模式與快速全選／反選。 |
| Unsaved Modifications Confirmation / 未存檔變更確認 | `ModalShell`（inline）— `src/App.tsx`（有未存檔變更且觸發載入新結構時由 `pendingLoad` 開啟） | 在覆蓋當前結構前提示使用者確認放棄未存檔變更或取消載入。 |

## 4. 基礎 UI 原語（`src/components/ui/`）

| 正式 UI 名稱（英文 / 繁體中文） | 元件名稱與檔案路徑（含入口觸發點） | 一句話職責 |
|---|---|---|
| Button / 標準按鈕 | `Button` — `src/components/ui/Button.tsx`（全站各元件與對話框呼叫） | 提供 `primary`、`secondary`、`ghost`、`danger` 四種語意變體與一致焦點外環及過渡動效。 |
| Segmented Control / 連接式分段切換器 | `SegmentedControl` — `src/components/ui/SegmentedControl.tsx`（全站模式、分頁與容差切換呼叫） | 以 `radiogroup` 語意實作單選分段切換與鍵盤方向鍵導覽。 |
| Switch / 切換開關 | `Switch` — `src/components/ui/Switch.tsx`（側欄與對話框布林選項呼叫） | 取代原生核取方塊，提供帶標籤、說明與無障礙 `switch` 角色的開關控制項。 |
| Modal Shell / 對話框統一骨架 | `ModalShell` — `src/components/ui/ModalShell.tsx`（所有對話框外層容器） | 統一桌面置中與行動底部抽屜版面、`Escape`／背板關閉、焦點還原與單一主 CTA Footer 結構。 |
| Section Header / 區段標題列 | `SectionHeader` — `src/components/ui/SectionHeader.tsx`（側欄與對話框各區段頂部呼叫） | 以 `1px` 髮絲頂部分隔線、Sentence case 標題與選填右側動作取代巢狀邊框卡片。 |
| Slider Field / 數值滑桿欄 | `SliderField` — `src/components/ui/SliderField.tsx`（顯示控制與圖層設定呼叫） | 組合欄位標籤、`tabular-nums` 即時數值讀數與高對比 `.instrument-slider` 滑桿。 |
