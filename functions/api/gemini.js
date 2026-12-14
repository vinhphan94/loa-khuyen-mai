import { getSbConfig, sbFetch, getEnvApiKeys, FALLBACK_STORES } from "./_sb.js";

const ALLOWED_MODELS = new Set([
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-flash-preview-tts"
]);

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function onRequestPost(context) {
  const headers = { "Content-Type": "application/json" };
  try {
    const { storeCode, model, payload } = await context.request.json();
    const code = String(storeCode || "").trim().slice(0, 20);
    const modelName = String(model || "").trim();

    if (!code) {
      return new Response(JSON.stringify({ error: "Vui lòng xác minh Mã kho trước khi sử dụng AI." }), { status: 401, headers });
    }
    if (!ALLOWED_MODELS.has(modelName)) {
      return new Response(JSON.stringify({ error: "Model AI không nằm trong danh sách cho phép." }), { status: 400, headers });
    }
    if (!payload || typeof payload !== "object") {
      return new Response(JSON.stringify({ error: "Dữ liệu yêu cầu không hợp lệ." }), { status: 400, headers });
    }

    const sb = getSbConfig(context.env);
    let authorized = false;
    let dbKeys = [];

    if (sb.ready) {
      const rows = await sbFetch(context.env, `bhx_stores?store_code=eq.${encodeURIComponent(code)}&select=store_code,is_active`);
      if (rows && rows.length > 0) {
        if (rows[0].is_active === false) {
          return new Response(JSON.stringify({ error: "Mã kho của bạn hiện đang tạm khóa." }), { status: 403, headers });
        }
        authorized = true;
      }
      const keyRows = await sbFetch(context.env, "bhx_api_keys?is_active=eq.true&select=api_key").catch(() => []);
      if (Array.isArray(keyRows)) {
        dbKeys = keyRows.map(r => (r.api_key || "").trim()).filter(Boolean);
      }
    }

    if (!authorized && FALLBACK_STORES[code]) {
      authorized = true;
    }
    if (!authorized) {
      return new Response(JSON.stringify({ error: "Mã kho không hợp lệ hoặc chưa được cấp quyền." }), { status: 401, headers });
    }

    const allKeys = shuffle([...new Set([...dbKeys, ...getEnvApiKeys(context.env)])]);
    if (!allKeys.length) {
      return new Response(JSON.stringify({ error: "Hệ thống chưa có API Key AI khả dụng." }), { status: 500, headers });
    }

    let lastError = "Lỗi kết nối AI";
    for (let i = 0; i < allKeys.length; i++) {
      const currentKey = allKeys[i];
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(currentKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json();

      if (res.ok) {
        return new Response(JSON.stringify(data), { headers });
      }

      lastError = data.error?.message || `Lỗi HTTP ${res.status}`;
      const canRetryNext = res.status === 429 || res.status === 403 || res.status === 402 || res.status === 400 ||
        /quota|rate|limit|exceeded|key|credit|depleted|billing/i.test(lastError);

      if (canRetryNext && i < allKeys.length - 1) {
        continue;
      }
      break;
    }

    if (/quota|rate|limit|exceeded|429/i.test(lastError)) {
      return new Response(JSON.stringify({
        error: "Các API Key hiện đang chạm giới hạn lượt/phút. Bạn vui lòng đợi khoảng 1 phút rồi bấm lại (hoặc dùng nút Tự ghép Spintax)."
      }), { status: 429, headers });
    }

    return new Response(JSON.stringify({ error: lastError }), { status: 502, headers });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500, headers });
  }
}
