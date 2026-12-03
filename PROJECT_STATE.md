# PROJECT_STATE.md — CellStudio

- **專案名稱**：CellStudio（Repo：`cell-studio`）
- **目前版本**：`v0.2.0-dev`（M2 程式碼與自動化驗收完成，待實機瀏覽器確認後 merge 與 tag）
- **當前階段**：M2 — 跨平台 3D 檢視器與 PWA（已完成實作與自動化驗證）
- **最後更新**：2026-12-03

---

## 1. 已定案之技術與架構決策
- **跨平台架構**：純前端 Web App + PWA（TypeScript + Vite + React + Three.js），預留未來以 Tauri 封裝 Windows 桌面版之彈性。
- **核心設計**：強制分離 `src/core/`（零 UI 依賴、純函式、不可變 `StructureState`）與 3D 渲染層。
- **數學慣例**：全面採用 VASP 列向量慣例（$\mathbf{r} = \mathbf{f}\mathbf{A}$），非正交晶胞一律以 27 影像搜尋實作 MIC。
- **對稱性引擎（預定於 M4）**：整合 `moyo-wasm`，不自行手刻空間群演算法。

---

## 2. 里程碑路線圖（Roadmap）

### M1：無頭核心引擎（Core Engine + Unit Tests）— `[已完成]`
- 規格書：`docs/M1_SPEC.md`
- [x] 初始化專案設定（`package.json`, `tsconfig.json`, `vitest` 配置與 `npm run check`）
- [x] `src/core/types.ts`（核心不可變資料結構）與 `src/core/errors.ts`（自訂錯誤類別）
- [x] `src/core/elements.ts`（週期表常數與 POTCAR 後綴正規化）
- [x] `src/core/math.ts`（3x3 矩陣、Direct/Cartesian 轉換、非正交 MIC 與鄰居搜尋）
- [x] `src/core/poscarParser.ts`（涵蓋 VASP 4/5、負體積縮放、CONTCAR 速度截斷等 Edge Cases）
- [x] `src/core/poscarWriter.ts`（元素重排提示、LF 輸出、Selective dynamics 完整性）
- [x] `src/core/operations.ts`（置換、刪除、新增、Wrap、固定旗標、一般 $3\times 3$ 矩陣擴胞）
- [x] `tests/core/` 全數單元測試與 Round-trip 精度驗證（誤差 $< 10^{-10}$ Å）通過（4 個測試檔、75 個案例全數通過）

### M2：跨平台 3D 檢視器（3D Viewer + PWA）— `[已完成]`
- 規格書：`docs/M2_SPEC.md`
- [x] Phase 0：React 19 + Three.js + Tailwind CSS v4 + `lucide-react` + `vite-plugin-pwa` 骨架與純 Node `zlib` 生成 PWA 圖示
- [x] Phase 1（`src/viewer/` + `tests/viewer/`）：零 Three/DOM 依賴之視覺資料投影層（3D Cell List 成鍵、CPK 配色、實例量測、雙投影與軸向相機數學、3 組內建示範結構）
- [x] Phase 2（`src/renderer/` + `src/components/`）：`CrystalViewport`（`InstancedMesh` 重建＋`computeBoundingSphere()`、無縫 Ortho/Persp、Tap-vs-Drag 射線拾取）、DPR＋Painter's Algorithm `AxisGizmo`、響應式桌面側欄／行動底部抽屜、`HitDisambiguationMenu` 視窗鉗制、無 `accept` 限制匯入
- [x] `npm run check`（`tsc --noEmit && vitest run && vite build`）100% 通過（7 個測試檔、97 個案例全數通過，PWA SW 建置成功）

### M3：圖形化互動編輯器（Interactive Editor）— `[未開始]`
- 觸控防誤觸選取（射線候選清單 + 元素/切層/半徑篩選器）、原子置換/空位/間隙編輯、介面一鍵擴胞、Undo/Redo 歷史紀錄與 POSCAR 安全匯出。

### M4：進階視覺與對稱性（Polyhedra & Symmetry）— `[未開始]`
- 半透明配位多面體（Coordination Polyhedra）深度排序渲染、整合 `moyo-wasm` 辨識空間群與對稱等效點批次置換、高解析度透明 PNG 匯出。

---

## 3. 目前檔案結構

```text
cell-studio/
├── .gitattributes
├── .gitignore
├── AGENTS.md
├── PROJECT_STATE.md
├── index.html
├── package.json
├── package-lock.json
├── tsconfig.json
├── vite.config.ts
├── docs/
│   ├── M1_SPEC.md
│   └── M2_SPEC.md
├── public/
│   └── icons/ (icon.svg, pwa-192x192.png, pwa-512x512.png, pwa-maskable-512x512.png)
├── src/
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   ├── core/       (M1 無頭核心引擎)
│   ├── viewer/     (M2 純 TS 視覺資料投影層)
│   ├── renderer/   (M2 Three.js 渲染與 AxisGizmo)
│   └── components/ (M2 響應式 React UI)
└── tests/
    ├── core/       (4 test files, 75 tests, 11 fixtures)
    └── viewer/     (3 test files, 22 tests)
```

---

## 4. 下一步行動（Next Actions）
1. 啟動本地開發伺服器進行桌面與行動端實機瀏覽器驗收（拖放真實 POSCAR/CONTCAR、量測與 PWA 檢查）。
2. 確認無誤後將 `feat/m2-3d-viewer` 合併回 `main`、標記 `v0.2.0` 並推送至 `origin`。
3. 撰寫 `docs/M3_SPEC.md` 進入 M3（圖形化互動編輯器）。
