# PROJECT_STATE.md — CellStudio

- **專案名稱**：CellStudio（Repo：`cell-studio`）
- **目前版本**：`v0.0.0-init`
- **當前階段**：M1 — 無頭核心引擎（規劃與初始化中）
- **最後更新**：2026-12-03

---

## 1. 已定案之技術與架構決策
- **跨平台架構**：純前端 Web App + PWA（TypeScript + Vite + React + Three.js），預留未來以 Tauri 封裝 Windows 桌面版之彈性。
- **核心設計**：強制分離 `src/core/`（零 UI 依賴、純函式、不可變 `StructureState`）與 3D 渲染層。
- **數學慣例**：全面採用 VASP 列向量慣例（$\mathbf{r} = \mathbf{f}\mathbf{A}$），非正交晶胞一律以 27 影像搜尋實作 MIC。
- **對稱性引擎（預定於 M4）**：整合 `moyo-wasm`，不自行手刻空間群演算法。

---

## 2. 里程碑路線圖（Roadmap）

### M1：無頭核心引擎（Core Engine + Unit Tests）— `[進行中]`
- 規格書：`docs/M1_SPEC.md`
- [ ] 初始化專案設定（`package.json`, `tsconfig.json`, `vitest` 配置與 `npm run check`）
- [ ] `src/core/types.ts`（核心不可變資料結構）
- [ ] `src/core/elements.ts`（週期表常數與 POTCAR 後綴正規化）
- [ ] `src/core/math.ts`（3x3 矩陣、Direct/Cartesian 轉換、非正交 MIC 與鄰居搜尋）
- [ ] `src/core/poscarParser.ts`（涵蓋 VASP 4/5、負體積縮放、CONTCAR 速度截斷等 Edge Cases）
- [ ] `src/core/poscarWriter.ts`（元素重排提示、LF 輸出、Selective dynamics 完整性）
- [ ] `src/core/operations.ts`（置換、刪除、新增、Wrap、固定旗標、一般 $3\times 3$ 矩陣擴胞）
- [ ] `tests/core/` 全數單元測試與 Round-trip 精度驗證（誤差 $< 10^{-10}$ Å）通過

### M2：跨平台 3D 檢視器（3D Viewer + PWA）— `[未開始]`
- 串接 Three.js（`InstancedMesh`）繪製球棍模型、晶胞框、跨 PBC 成鍵、$a/b/c$ 軸向視角與正交/透視投影切換、兩點鍵長與三點鍵角量測。

### M3：圖形化互動編輯器（Interactive Editor）— `[未開始]`
- 觸控防誤觸選取（射線候選清單 + 元素/切層/半徑篩選器）、原子置換/空位/間隙編輯、介面一鍵擴胞、Undo/Redo 歷史紀錄與 POSCAR 安全匯出。

### M4：進階視覺與對稱性（Polyhedra & Symmetry）— `[未開始]`
- 半透明配位多面體（Coordination Polyhedra）深度排序渲染、整合 `moyo-wasm` 辨識空間群與對稱等效點批次置換、高解析度透明 PNG 匯出。

---

## 3. 目前檔案結構

```text
cell-studio/
├── AGENTS.md
├── PROJECT_STATE.md
└── docs/
    └── M1_SPEC.md
```

---

## 4. 下一步行動（Next Actions）
1. 建立 `package.json`、`tsconfig.json` 與基本專案骨架。
2. 依 `docs/M1_SPEC.md` 進入 M1 實作計畫審查（Plan Mode）。
3. 建立 `tests/core/fixtures/` 邊界測試樣本，展開 M1 核心模組實作與 `npm run check` 驗收。
