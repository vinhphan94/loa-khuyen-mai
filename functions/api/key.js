import { getSbConfig, sbFetch, getEnvApiKeys, FALLBACK_STORES } from "./_sb.js";

export async function onRequestPost(context) {
  const headers = { "Content-Type": "application/json" };
  try {
    const { storeCode } = await context.request.json();
    const code = String(storeCode || "").trim().slice(0, 20);
    if (!code) {
      return new Response(JSON.stringify({ error: "Vui lòng nhập Mã kho siêu thị của bạn!" }), { status: 400, headers });
    }

    const sb = getSbConfig(context.env);
    let storeInfo = null;
    let dbKeysCount = 0;

    if (sb.ready) {
      const rows = await sbFetch(context.env, `bhx_stores?store_code=eq.${encodeURIComponent(code)}&select=*`);
      if (rows && rows.length > 0) {
        const s = rows[0];
        if (s.is_active === false) {
          return new Response(JSON.stringify({
            error: `Mã kho "${code}" (${s.full_name}) hiện đang tạm khóa. Liên hệ user 101455 - Phan Thanh Vinh.`
          }), { status: 403, headers });
        }
        storeInfo = {
          storeCode: s.store_code,
          fullName: s.full_name,
          ttsName: s.tts_name
        };

        const newCount = (Number(s.login_count) || 0) + 1;
        await sbFetch(context.env, `bhx_stores?store_code=eq.${encodeURIComponent(code)}`, {
          method: "PATCH",
          body: JSON.stringify({ login_count: newCount, last_login_at: new Date().toISOString() })
        }).catch(() => {});

        await sbFetch(context.env, "bhx_logs", {
          method: "POST",
          body: JSON.stringify({
            store_code: s.store_code,
            store_name: s.full_name,
            action_type: "login",
            detail: "Xác minh đăng nhập siêu thị"
          })
        }).catch(() => {});
      }

      const keyRows = await sbFetch(context.env, "bhx_api_keys?is_active=eq.true&select=id").catch(() => []);
      if (Array.isArray(keyRows)) dbKeysCount = keyRows.length;
    }

    if (!storeInfo && FALLBACK_STORES[code]) {
      storeInfo = {
        storeCode: code,
        fullName: FALLBACK_STORES[code].fullName,
        ttsName: FALLBACK_STORES[code].ttsName
      };
    }

    if (!storeInfo) {
      return new Response(JSON.stringify({
        error: `Mã kho "${code}" chưa được cấp quyền hoặc không tồn tại. Vui lòng liên hệ user 101455 - Phan Thanh Vinh để được hỗ trợ.`
      }), { status: 401, headers });
    }

    const totalKeys = dbKeysCount + getEnvApiKeys(context.env).length;
    if (totalKeys <= 0) {
      return new Response(JSON.stringify({
        error: "Hệ thống chưa có API Key AI hoạt động. Admin vui lòng vào Quản trị Admin để thêm API Key."
      }), { status: 500, headers });
    }

    // Bảo mật: Tuyệt đối không gửi chuỗi API Key về trình duyệt
    return new Response(JSON.stringify({
      verified: true,
      totalKeys,
      storeCode: storeInfo.storeCode,
      fullName: storeInfo.fullName,
      ttsName: storeInfo.ttsName
    }), { headers });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500, headers });
  }
}
