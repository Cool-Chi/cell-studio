# DECISIONS.md — 關鍵工程決策與防回歸紅線（ADR）

本文件記錄 CellStudio 刻意採取的設計決策與「嚴禁改回」的防回歸邊界。修改相關程式碼前必須先確認未破壞下列條款。

| 編號 | 決策內容 | 為何如此設計（Why） | 嚴禁改回事項 | 對應程式碼位置 |
|---|---|---|---|---|
| **ADR-01** | 採用原生命令式 Three.js，禁用 `@react-three/fiber` | 需精準控制 `InstancedMesh` 重建、`computeBoundingSphere()`、雙通道多面體 `renderOrder` 與離屏高解析截圖合成，避免 React Reconciler 介入每幀渲染。 | 禁止引入 `@react-three/fiber` 或 `@react-three/drei`。 | `src/renderer/CrystalViewport.ts` |
| **ADR-02** | `<input type="file">` 嚴禁加上 `accept` 屬性 | VASP `POSCAR` / `CONTCAR` 通常無副檔名；Android 與 iOS 系統選檔器若設 `accept` 會導致無副檔名檔案反灰無法選取。 | 禁止在 `ImportModal` 的檔案輸入框新增 `accept="..."`。 | `src/components/ImportModal.tsx` |
| **ADR-03** | 預設鍵長容差鎖定 `bondTolerance: 1.15` | 相較 `1.2`，`1.15` 可避免氧化物、鈣鈦礦與金屬間距在熱擾動／弛豫構型下誤判過度成鍵。 | 禁止將 `DEFAULT_VIEWER_SETTINGS.bondTolerance` 改回 `1.2`。 | `src/viewer/types.ts`（L219） |
| **ADR-04** | `WebGLRenderer({ alpha: true })`，不常駐 `preserveDrawingBuffer` | `alpha: true` 支援透明背景 PNG 出圖；常駐 `preserveDrawingBuffer: true` 會阻礙雙重緩衝交換並降低高原子數場景幀率，改於截圖當幀同步渲染擷取。 | 禁止刪除 `alpha: true` 或將 `preserveDrawingBuffer` 設為常駐 `true`。 | `src/renderer/CrystalViewport.ts`（L201–205, L1108） |
| **ADR-05** | `POSCAR` 匯出強制 Unix `LF`、無 BOM、規範縮放因子與 `POTCAR` 警示 | 防止 Windows `CRLF` 或 UTF-8 BOM 導致伺服器端 VASP 讀取失敗；第 2 行固定正規化為 `1.0` 並清理 `-0.0`；下載 MIME 採 `application/octet-stream` 避免瀏覽器自動附加 `.txt`；元素分組重排時設定 `speciesOrderChanged: true` 提醒核對 `POTCAR`。 | 禁止輸出 `CRLF` / BOM、改用 `text/plain` 觸發強制副檔名，或隱藏 `POTCAR` 順序警告。 | `src/core/poscarWriter.ts`、`src/components/ExportModal.tsx` |
| **ADR-06** | 表面切層（Slab Builder）強制將 $c$ 軸正交對齊至 $+z$ | VASP 進行表面計算與偶極修正（`IDIPOL = 3`）要求真空層沿 $z$ 軸且垂直表面法向；引擎固定以 $SO(3)$ 剛體旋轉對齊法向至 $+z$，並支援 `orthogonalizeC` 與底層原子 `Selective dynamics` 固定。 | 禁止移除對齊 $+z$ 剛體旋轉或破壞與 `makeSupercell` / `setSelectiveDynamics` 的串接。 | `src/editor/slabBuilder.ts` |
| **ADR-07** | `SnapshotModal` 輕量預覽上限 `1280px` 並釋放 Object URL | 手機與一般螢幕即時預覽不需 4K 全尺寸渲染；以 `PREVIEW_MAX_EDGE = 1280` 防止 OOM 與卡頓，並於卸載或重新生成時呼叫 `URL.revokeObjectURL`。 | 禁止將預覽縮放為無上限 4K 渲染或移除 `URL.revokeObjectURL`。 | `src/components/SnapshotModal.tsx`（L38, L141） |
| **ADR-08** | 超過 `2000` 顆原子自動關閉鍵結與多面體 | 大超胞或大型表面模型若預設計算並繪製數萬根鍵結與凸包，會造成主執行緒與 GPU 瞬間卡頓；超過 `LARGE_STRUCTURE_ATOM_THRESHOLD = 2000` 時自動關閉並顯示可手動重開的提示。 | 禁止移除載入／擴胞／切層／標準化時的 `> 2000` 原子自動降載防護。 | `src/hooks/useEditorSession.ts`（L55）、`SupercellModal.tsx`、`SlabBuilderModal.tsx` |
| **ADR-09** | `VITE_BASE_PATH` 驅動子路徑 PWA 與 `.wasm` 離線預快取 | 支援本機 `/` 開發與 GitHub Pages `/cell-studio/` 子路徑並存：`vite.config.ts` 同步 `base`、`manifest.start_url`／`scope`，`manifest.icons` 採相對路徑，`index.html` 圖示採 `%BASE_URL%icons/icon.svg`，Workbox `globPatterns` 收錄 `**/*.wasm`。 | 禁止將 `base`、`start_url` 或圖示路徑寫死為根目錄 `/`，或移除 `.wasm` 預快取。 | `vite.config.ts`、`index.html`、`.github/workflows/deploy.yml` |
| **ADR-10** | UI 與 i18n 維持零新增第三方依賴 | 僅依賴既有 `React 19`、`Three.js`、`Tailwind CSS v4`、`lucide-react`、`@spglib/moyo-wasm`（v0.22.3），維持極輕量離線包體積與零供應鏈風險。 | 禁止安裝外部 UI 元件庫、動畫庫或 `i18next` 等第三方套件。 | `package.json`、`src/components/ui/`、`src/i18n/` |
| **ADR-11** | 雙遠端白名單回流，禁止直接合併 `aistudio/main` | AI Studio 同步庫可能改寫設定檔或覆寫本機修正；回流一律先審核 Diff 並只提取 `src/`、`tests/` 白名單範圍，且未經明確指定不寫入 `aistudio`。 | 禁止執行 `git merge aistudio/main`。 | `AGENTS.md`、`.aistudio-relay.json` |
