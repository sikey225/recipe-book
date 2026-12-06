# 我的食譜手帳（Recipe Book PWA）

專為**手機單手使用**與 **AI 食譜（Gemini 烘焙 Skill / ChatGPT）** 打造的純靜態個人食譜管理網站。

## 核心特色
- **純前端規則解析（免 API Key）**：直接貼上 AI 產出的食譜，自動辨識 6 區塊烘焙結構（品項與簡介、熱量估算、模具與設備、材料與烘焙百分比 Markdown 表格／條列、烘烤參數、製作步驟、備註與小撇步），也相容一般日常料理食譜，並依你的模具與常備食材自動掛標籤。
- **焙茶可可質感介面**：淡燕麥奶紙感底色＋深焙可可棕主色，無成品照也乾淨耐看；烘焙食譜會將「🔥 烘烤參數」與「⚡ 熱量估算」醒目呈現。
- **防誤觸閱讀模式＋一鍵重設**：進廚房點一下食材劃掉、點步驟打勾，絕不誤觸彈出手機鍵盤；進度自動暫存，下次重做點「↺ 重設」即可一鍵清空勾選。
- **AI 微調閉環與版本管理**：支援「📋 複製給 AI」（一鍵打包食譜＋試做微調筆記貼回 Gemini）、「📑 另存副本」衍生新口味，以及可自訂的快速標籤庫。
- **本機優先＋GAS Google Drive JSON 手動備份**：離線秒開，有未備份變更時右上角自動亮起提醒小點，隨時一鍵備份／還原到你 Google Drive 的 JSON 檔（覆蓋前自動保留上一版 `recipes-backup.prev.json`）。

---

## 1. 部署到 GitHub Pages（零建置）

這個專案完全不需要 npm 或打包，直接放上 GitHub Pages 即可：

1. 在 GitHub 建立一個新 Repository（例如 `recipe-book`）。
2. 把本資料夾內的所有檔案（`index.html`、`styles.css`、`manifest.json`、`sw.js`、`icon.svg`、`js/`、`gas/`）推送到 `main` 分支。
3. 進入 Repository 的 **Settings → Pages**：
   - **Source** 選擇 `Deploy from a branch`
   - **Branch** 選擇 `main` / `/ (root)`，按 **Save**。
4. 等約 1 分鐘即可透過 `https://<你的帳號>.github.io/<repo名稱>/` 開啟網站。
5. **手機加入主畫面（PWA）**：
   - **iOS Safari**：點底部「分享」→「加入主畫面」。
   - **Android Chrome**：點右上角選單 →「加到主畫面」或「安裝應用程式」。

---

## 2. 設定 GAS Google Drive JSON 備份

1. 前往 [Google Apps Script](https://script.google.com/) 點「新專案」。
2. 打開本專案的 [`gas/Code.gs`](./gas/Code.gs)，把內容**全部複製貼上**覆蓋原本的 `Code.gs`。
3. 將第 14 行的 `SECRET_TOKEN` 改成你自己的密鑰，例如：
   ```javascript
   const SECRET_TOKEN = 'my-baking-secret-2026';
   ```
4. 點右上角 **「部署」→「新增部署作業」**：
   - 類型選擇 **「網頁應用程式」**
   - 執行身分：**我**
   - 誰可以存取：**所有人**（透過你的 `SECRET_TOKEN` 保護，瀏覽器從 GitHub Pages 呼叫需要此設定）
5. 按「部署」並完成 Google Drive 存取授權，複製產生的 **網頁應用程式網址**（結尾為 `/exec`）。
6. 打開你的食譜網站 → 點右上角 **「☁️ 備份」** → 貼上網址與剛才設定的密鑰 → 點 **「測試連線」**，成功後就能隨時手動備份或還原！

> 備份檔會存放在你 Google Drive 根目錄下的 `RecipeBookBackup/recipes-backup.json`，每次更新前會自動將舊版備份到 `recipes-backup.prev.json`。

---

## 3. 本機預覽測試

如果想在電腦先試用，在本資料夾執行任一簡易靜態伺服器即可（因使用 ES Modules，請勿直接雙擊 `index.html`）：

```bash
python -m http.server 8080
```

接著用瀏覽器打開 `http://localhost:8080` 即可體驗。
