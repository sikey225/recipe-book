/**
 * 我的食譜手帳 — Google Apps Script 雲端 JSON 備份後端
 *
 * 【部署步驟】
 * 1. 前往 https://script.google.com/ 建立新專案
 * 2. 將本檔案全部貼上覆蓋預設內容
 * 3. 修改下方 SECRET_TOKEN 成你自己的密鑰（例如一串好記的英數密碼）
 * 4. 點右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」
 *    - 執行身分：我
 *    - 誰可以存取：所有人（因為透過自訂 SECRET_TOKEN 保護，且瀏覽器跨網域呼叫需要）
 * 5. 授權後複製「網頁應用程式網址」（結尾為 /exec），貼回食譜網站的「備份與設定」頁即可！
 */

const SECRET_TOKEN = 'CHANGE_ME_TO_YOUR_SECRET_TOKEN';
const FOLDER_NAME = 'RecipeBookBackup';
const FILE_NAME = 'recipes-backup.json';
const PREV_FILE_NAME = 'recipes-backup.prev.json';

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateFolder() {
  const iter = DriveApp.getFoldersByName(FOLDER_NAME);
  if (iter.hasNext()) {
    return iter.next();
  }
  return DriveApp.createFolder(FOLDER_NAME);
}

function findFileInFolder(folder, name) {
  const iter = folder.getFilesByName(name);
  return iter.hasNext() ? iter.next() : null;
}

function doGet() {
  return jsonResponse({
    ok: true,
    service: 'RecipeBook GAS Backup',
    message: 'Web App 運作正常，請透過食譜手帳網站進行備份或還原。'
  });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: '未收到請求內容' });
    }

    const payload = JSON.parse(e.postData.contents);
    const token = String(payload.token || '').trim();

    if (!SECRET_TOKEN || SECRET_TOKEN === 'CHANGE_ME_TO_YOUR_SECRET_TOKEN') {
      return jsonResponse({
        ok: false,
        error: '請先在 GAS 的 Code.gs 修改 SECRET_TOKEN 後重新部署！'
      });
    }

    if (token !== SECRET_TOKEN) {
      return jsonResponse({ ok: false, error: '密鑰（Token）不正確' });
    }

    const action = payload.action;
    const folder = getOrCreateFolder();

    if (action === 'ping') {
      const file = findFileInFolder(folder, FILE_NAME);
      return jsonResponse({
        ok: true,
        hasBackup: !!file,
        lastUpdated: file ? file.getLastUpdated().toISOString() : null
      });
    }

    if (action === 'backup') {
      if (!payload.data || !Array.isArray(payload.data.recipes)) {
        return jsonResponse({ ok: false, error: '備份資料格式不正確' });
      }

      const content = JSON.stringify(payload.data, null, 2);
      const existing = findFileInFolder(folder, FILE_NAME);

      if (existing) {
        // 寫入新檔前，保留前一版到 recipes-backup.prev.json 防手滑覆蓋
        const oldContent = existing.getBlob().getDataAsString('UTF-8');
        const prevFile = findFileInFolder(folder, PREV_FILE_NAME);
        if (prevFile) {
          prevFile.setContent(oldContent);
        } else {
          folder.createFile(PREV_FILE_NAME, oldContent, MimeType.PLAIN_TEXT);
        }
        existing.setContent(content);
      } else {
        folder.createFile(FILE_NAME, content, MimeType.PLAIN_TEXT);
      }

      return jsonResponse({
        ok: true,
        count: payload.data.recipes.length,
        savedAt: new Date().toISOString(),
        fileName: FOLDER_NAME + '/' + FILE_NAME
      });
    }

    if (action === 'restore') {
      const existing = findFileInFolder(folder, FILE_NAME);
      if (!existing) {
        return jsonResponse({
          ok: false,
          error: 'Google Drive 裡還沒有找到備份檔（' + FOLDER_NAME + '/' + FILE_NAME + '）'
        });
      }

      const raw = existing.getBlob().getDataAsString('UTF-8');
      const data = JSON.parse(raw);

      return jsonResponse({
        ok: true,
        lastUpdated: existing.getLastUpdated().toISOString(),
        data: data
      });
    }

    return jsonResponse({ ok: false, error: '不支援的操作：' + action });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: 'GAS 內部錯誤：' + (err && err.message ? err.message : String(err))
    });
  }
}
