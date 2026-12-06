/**
 * Google Apps Script (GAS) Web App 同步客戶端
 * 使用 Content-Type: text/plain 避開瀏覽器 CORS preflight，
 * 讓 GitHub Pages 靜態網站能穩定與 GAS Web App 交換 JSON 備份。
 */

function validateGasUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) {
    throw new Error('請先填入 GAS Web App 網址');
  }
  if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/.test(trimmed)) {
    throw new Error('網址格式看起來不像正式部署的 GAS Web App（應以 https://script.google.com/macros/s/.../exec 結尾）');
  }
  return trimmed;
}

async function callGas(url, token, body) {
  const cleanUrl = validateGasUrl(url);
  if (!String(token || '').trim()) {
    throw new Error('請先填入自訂備份密鑰（Token）');
  }

  let response;
  try {
    response = await fetch(cleanUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({
        ...body,
        token: String(token).trim()
      }),
      redirect: 'follow'
    });
  } catch (err) {
    throw new Error('無法連線到 GAS（請確認網路正常，且 GAS 部署權限為「所有人」）');
  }

  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('GAS 回傳了非 JSON 內容（請確認部署權限是否設為「任何人 / Anyone」而非僅限自己）');
  }

  if (!json.ok) {
    throw new Error(json.error || 'GAS 執行失敗');
  }
  return json;
}

export async function pingGas(url, token) {
  return callGas(url, token, { action: 'ping' });
}

export async function backupToGas(url, token, payload) {
  return callGas(url, token, {
    action: 'backup',
    data: payload
  });
}

export async function restoreFromGas(url, token) {
  return callGas(url, token, {
    action: 'restore'
  });
}
