---
name: cellstudio-backport-and-release
description: CellStudio 專案專屬之 AI Studio 唯讀白名單回流、歷史規格歸檔、合併保留分支與 origin 發版 SOP。當使用者要求「回流 AI Studio 變更」、「提取 aistudio diff」、「歸檔已完成規格書」、「合併至 main」或「打標發版 vX.Y.Z」時觸發。
---

# CellStudio Backport & Release SOP

本 Skill 封裝 `cell-studio` 本機 Agent 在 Phase 回流、里程碑結案與發版階段的標準高風險操作流程。

## 1. 絕對紅線（執行前必檢）
1. **嚴禁寫入或推送 `aistudio` 遠端**：`aistudio`（`https://github.com/Cool-Chi/cell-studio-aistudio.git`）僅作唯讀 `fetch` 來源，任何情況下禁止 `git push aistudio`。
2. **嚴禁直接合併 `aistudio/main`**：一律透過 Diff 審查與路徑白名單提取，禁止執行 `git merge aistudio/main`。
3. **本機免重複建置與測試**：凡已於 AI Studio 端通過 `npm run check` 與 6 項設計紅線掃描之變更，本機**不重複執行** `npm.cmd run check`、`vitest` 或 `vite build`（除非使用者明確要求或本次含純本地程式碼修改）。
4. **所有功能／修復分支合併後一律保留**：合併至 `main` 後**嚴禁刪除** `feat/*` 或 `fix/*` 分支（禁止 `git branch -d/-D`）。
5. **預設不主動推送**：一般 Phase 原子提交後不自動 `git push`；僅於使用者明確指示發布或推送時，才推送至 `origin`。
6. **Git 規範前置**：同一對話視窗首次執行 `commit`、`merge` 或 `tag` 前，必須先載入一次 `git-workflow-and-versioning` skill。

---

## 2. 流程 A：AI Studio 白名單回流（Phase 完成後執行）

### Step 1 — 確認本機分支與工作區
```powershell
git branch --show-current
git status --short
```
- 確認位於目標功能／修復分支且工作區乾淨（無未預期之髒檔）。

### Step 2 — 唯讀抓取並審查 Diff
```powershell
git fetch aistudio
git diff --name-status HEAD..aistudio/main
```
逐項檢核以下高風險異動：
- [ ] 是否誤改 `package.json`、`package-lock.json`、`vite.config.ts`、`index.html` 或 `.github/`？（若有，**一律排除不提取**，並回報使用者）
- [ ] 是否覆寫了本機分支近期獨有之修正（例如手機端效能微調或本機 ADR 修復）？
- [ ] 是否有 `D`（刪除）或 `R`（重命名）的檔案位於白名單內？（因 `git checkout` 不會自動刪除檔案，需另外 `git rm` 同步）

### Step 3 — 分級白名單提取
依任務階段選擇對應白名單：

- **一般實作 Phase（僅提取 `src/` 與 `tests/`）**：
```powershell
git checkout aistudio/main -- src tests
```

- **里程碑收尾 Phase（另含 AI Studio 端已同步之 4 份基準文檔）**：
```powershell
git checkout aistudio/main -- src tests docs/ARCHITECTURE.md docs/COMPONENTS.md docs/DECISIONS.md PROJECT_STATE.md
```

- 若 Step 2 發現白名單內有檔案被 AI Studio 刪除，於確認合理後手動移除：
```powershell
git rm <deleted-whitelist-path>
```

### Step 4 — 敏感字掃描與原子提交
```powershell
git status --short
git diff --stat
```
- 確認無殘留非白名單檔案、無敏感金鑰或憑證字樣。
- 依 `git-workflow-and-versioning` 執行原子化 Conventional Commit（說明修改動機與核心交付）。
- **停止於本地提交，不推送遠端**。

---

## 3. 流程 B：里程碑結案與歷史規格歸檔

當一個里程碑（如 `M10.7`、`M11`）全部 Phase 皆已回流完畢：
1. 將 `docs/` 根目錄下已結案之規格書移入 `docs/archive/`：
```powershell
git mv docs/M<X>_SPEC.md docs/archive/
```
2. 檢查 `PROJECT_STATE.md` 第 3 節檔案樹，移除已歸檔規格書的舊路徑列舉（不無故改動其餘章節）。
3. 若本次結案包含重大使用者可見功能更新，確認 `README.md` 版本號與功能總覽已同步。
4. 執行一次獨立的 `docs(...)` 原子提交。

---

## 4. 流程 C：合併至 `main`、打標與推送 `origin`（僅於使用者明確指示發版時執行）

### Step 0 — 發版前版號對齊與雙路徑驗證（升版發布 `vX.Y.Z` 必做）
1. 同步對齊三處版號常數為 `X.Y.Z`（並更新版本測試斷言與 `PROJECT_STATE.md` 版本狀態）：
   - `package.json` 頂層 `"version"`
   - `vite.config.ts` 之 `__APP_VERSION__`
   - `src/hooks/appVersionController.ts` 之 `FALLBACK_APP_VERSION`（同步核對 `tests/hooks/appVersionController.test.ts`）
2. 依序執行子路徑與預設路徑雙重 `npm.cmd run check`（最後執行預設 `/` 以恢復預設建置狀態）：
```powershell
$env:VITE_BASE_PATH = '/cell-studio/'; npm.cmd run check
Remove-Item Env:VITE_BASE_PATH -ErrorAction SilentlyContinue; npm.cmd run check
```
3. 雙路徑皆通過後，於來源功能／修復分支完成 `chore(release): align version to X.Y.Z ...` 原子提交。

### Step 1 — 合併至 `main`（保留來源分支）
```powershell
git checkout main
git status --short
git merge --no-ff <feat-or-fix-branch> -m "merge: integrate <feat-or-fix-branch>"
```
- **再次確認不執行 `git branch -d <feat-or-fix-branch>`**。

### Step 2 — 建立附註標籤（Annotated Tag）
```powershell
git tag -a vX.Y.Z -m "Release vX.Y.Z: <concise milestone summary>"
```

### Step 3 — 僅推送至 `origin`
```powershell
git push origin main
git push origin vX.Y.Z
```
- 驗證推送目標遠端為 `origin`（觸發 `.github/workflows/deploy.yml` 部署至 GitHub Pages）。

---

## 5. 完成回報格式
每次執行完畢回報以下精簡項目：
- 當前分支與 `git status --short` 結果
- 本次回流提取／略過之檔案摘要（若有攔截到非白名單或風險異動須明確列出）
- 新增之 Commit Hash 與主旨（若有發版則附 Tag 名稱與 `origin` 推送結果）
