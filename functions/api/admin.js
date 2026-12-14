import { getSbConfig, sbFetch, getEnvApiKeys } from "./_sb.js";

function sanitizeHttpUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol === "http:" || u.protocol === "https:") return u.toString();
  } catch (_) {}
  return "";
}

async function getLockoutState(env, ip) {
  const key = `admin_fail_${ip}`;
  try {
    const rows = await sbFetch(env, `bhx_settings?key=eq.${encodeURIComponent(key)}&select=value`);
    if (rows && rows.length && rows[0].value) {
      return JSON.parse(rows[0].value);
    }
  } catch (_) {}
  return { count: 0, lockedUntil: 0 };
}

async function setLockoutState(env, ip, state) {
  const key = `admin_fail_${ip}`;
  await sbFetch(env, "bhx_settings", {
    method: "POST",
    headers: { "Prefer": "resolution=merge-duplicates" },
    body: JSON.stringify({ key, value: JSON.stringify(state) })
  }).catch(() => {});
}

async function checkAdminPin(env, pin, ip) {
  const state = await getLockoutState(env, ip);
  const now = Date.now();
  if (state.lockedUntil && now < state.lockedUntil) {
    const minsLeft = Math.ceil((state.lockedUntil - now) / 60000);
    return { ok: false, locked: true, minsLeft };
  }

  const inputPin = String(pin || "").trim();
  if (!inputPin) return { ok: false, locked: false };

  let expected = (env.ADMIN_PIN || "").trim();
  try {
    const rows = await sbFetch(env, "bhx_settings?key=eq.admin_pin&select=value");
    if (rows && rows.length && rows[0].value) {
      expected = rows[0].value.trim();
    }
  } catch (_) {}

  if (expected && inputPin === expected) {
    if (state.count > 0) {
      await setLockoutState(env, ip, { count: 0, lockedUntil: 0 });
    }
    return { ok: true, locked: false };
  }

  const nextCount = (state.count || 0) + 1;
  const lockedUntil = nextCount >= 5 ? now + 15 * 60 * 1000 : 0;
  await setLockoutState(env, ip, { count: lockedUntil ? 0 : nextCount, lockedUntil });
  return { ok: false, locked: Boolean(lockedUntil), minsLeft: 15 };
}

export async function onRequestPost(context) {
  const headers = { "Content-Type": "application/json" };
  try {
    const body = await context.request.json();
    const { pin, action } = body;
    const clientIp = (context.request.headers.get("CF-Connecting-IP") || "unknown").replace(/[^a-zA-Z0-9.:_-]/g, "").slice(0, 64);

    const sb = getSbConfig(context.env);
    if (!sb.ready) {
      return new Response(JSON.stringify({
        error: "Chưa gắn SUPABASE_URL và SUPABASE_SERVICE_KEY trên Cloudflare Pages!"
      }), { status: 500, headers });
    }

    const auth = await checkAdminPin(context.env, pin, clientIp);
    if (!auth.ok) {
      if (auth.locked) {
        return new Response(JSON.stringify({
          error: `Nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau ${auth.minsLeft || 15} phút.`
        }), { status: 429, headers });
      }
      return new Response(JSON.stringify({ error: "Sai mật khẩu Admin!" }), { status: 401, headers });
    }

    // 1. Tải dữ liệu trang quản trị (KHÔNG gửi SUPABASE_SERVICE_KEY về trình duyệt)
    if (action === "dashboard") {
      const [stores, keys, media, logs, settingsRows, requests] = await Promise.all([
        sbFetch(context.env, "bhx_stores?order=last_login_at.desc.nullslast,store_code.asc&select=*"),
        sbFetch(context.env, "bhx_api_keys?order=id.desc&select=id,label,api_key,is_active,status_note,created_at"),
        sbFetch(context.env, "bhx_media?order=id.desc&select=*"),
        sbFetch(context.env, "bhx_logs?order=id.desc&limit=60&select=*"),
        sbFetch(context.env, "bhx_settings?select=key,value"),
        sbFetch(context.env, "bhx_store_requests?order=id.desc&limit=100&select=*").catch(() => [])
      ]);

      const settings = {};
      (settingsRows || []).forEach(r => {
        if (r.key !== "admin_pin" && !r.key.startsWith("admin_fail_")) {
          settings[r.key] = r.value;
        }
      });

      // Che bớt API key ngay từ server trước khi trả về giao diện Admin
      const maskedKeys = (keys || []).map(k => ({
        id: k.id,
        label: k.label,
        masked_key: k.api_key && k.api_key.length > 14 ? `${k.api_key.slice(0, 8)}...${k.api_key.slice(-6)}` : "***",
        is_active: k.is_active,
        status_note: k.status_note,
        created_at: k.created_at
      }));

      return new Response(JSON.stringify({
        stores: stores || [],
        keys: maskedKeys,
        envKeysCount: getEnvApiKeys(context.env).length,
        media: media || [],
        logs: logs || [],
        requests: requests || [],
        settings
      }), { headers });
    }

    // 2. Thêm / Cập nhật 1 kho hoặc Import hàng loạt
    if (action === "upsert_stores") {
      const items = Array.isArray(body.items) ? body.items.slice(0, 500) : [];
      const clean = items
        .map(it => ({
          store_code: String(it.store_code || "").trim().slice(0, 20),
          full_name: String(it.full_name || "").trim().slice(0, 150),
          tts_name: (String(it.tts_name || "").trim() || String(it.full_name || "").trim()).slice(0, 150),
          is_active: it.is_active !== false
        }))
        .filter(it => it.store_code && it.full_name);

      if (!clean.length) {
        return new Response(JSON.stringify({ error: "Danh sách mã kho trống hoặc sai định dạng." }), { status: 400, headers });
      }

      await sbFetch(context.env, "bhx_stores", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify(clean)
      });
      return new Response(JSON.stringify({ ok: true, count: clean.length }), { headers });
    }

    // 2b. Duyệt hoặc từ chối yêu cầu thêm mã kho
    if (action === "review_request") {
      const reqId = Number(body.id);
      const decision = body.decision;
      const rows = await sbFetch(context.env, `bhx_store_requests?id=eq.${reqId}&select=*`);
      if (!rows || !rows.length) {
        return new Response(JSON.stringify({ error: "Không tìm thấy yêu cầu này." }), { status: 404, headers });
      }
      const reqItem = rows[0];

      if (decision === "approved") {
        const finalCode = String(body.store_code || reqItem.store_code || "").trim().slice(0, 20);
        const finalFull = String(body.full_name || reqItem.full_name || "").trim().slice(0, 150);
        const finalTts = String(body.tts_name || reqItem.tts_name || finalFull).trim().slice(0, 150);

        await sbFetch(context.env, "bhx_stores", {
          method: "POST",
          headers: { "Prefer": "resolution=merge-duplicates" },
          body: JSON.stringify([{
            store_code: finalCode,
            full_name: finalFull,
            tts_name: finalTts,
            is_active: true
          }])
        });
      }

      await sbFetch(context.env, `bhx_store_requests?id=eq.${reqId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: decision === "approved" ? "approved" : "rejected" })
      });

      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    if (action === "delete_request") {
      await sbFetch(context.env, `bhx_store_requests?id=eq.${Number(body.id)}`, {
        method: "DELETE"
      });
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    // 3. Khóa / Mở khóa hoặc Xóa kho
    if (action === "toggle_store") {
      await sbFetch(context.env, `bhx_stores?store_code=eq.${encodeURIComponent(body.store_code)}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: Boolean(body.is_active) })
      });
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    if (action === "delete_store") {
      await sbFetch(context.env, `bhx_stores?store_code=eq.${encodeURIComponent(body.store_code)}`, {
        method: "DELETE"
      });
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    // 4. Quản lý API Key AI
    if (action === "add_key") {
      const apiKey = String(body.api_key || "").replace(/^["']+|["']+$/g, "").trim();
      const label = String(body.label || "").trim().slice(0, 80) || "Key dự phòng";
      if (!apiKey || apiKey.length < 20 || (!apiKey.startsWith("AIza") && !apiKey.startsWith("AQ."))) {
        return new Response(JSON.stringify({ error: "API Key không hợp lệ (phải bắt đầu bằng AIza hoặc AQ.)." }), { status: 400, headers });
      }
      await sbFetch(context.env, "bhx_api_keys", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify({ label, api_key: apiKey, is_active: true, status_note: "Sẵn sàng" })
      });
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    if (action === "toggle_key") {
      await sbFetch(context.env, `bhx_api_keys?id=eq.${Number(body.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: Boolean(body.is_active) })
      });
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    if (action === "delete_key") {
      await sbFetch(context.env, `bhx_api_keys?id=eq.${Number(body.id)}`, {
        method: "DELETE"
      });
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    // 5. Lưu thông tin Nhạc nền / Audio mẫu / Logo BHX
    if (action === "save_media") {
      const media_type = String(body.media_type || "").trim();
      const ref_key = String(body.ref_key || "").trim().slice(0, 80);
      const title = String(body.title || "").trim().slice(0, 150);
      const file_url = sanitizeHttpUrl(body.file_url);

      if (!["music", "sample", "logo"].includes(media_type) || !file_url) {
        return new Response(JSON.stringify({ error: "Dữ liệu media hoặc URL không hợp lệ." }), { status: 400, headers });
      }

      if (media_type === "sample" || media_type === "logo") {
        await sbFetch(
          context.env,
          `bhx_media?media_type=eq.${encodeURIComponent(media_type)}&ref_key=eq.${encodeURIComponent(ref_key)}`,
          { method: "DELETE" }
        ).catch(() => {});
      }
      await sbFetch(context.env, "bhx_media", {
        method: "POST",
        body: JSON.stringify({ media_type, ref_key, title, file_url })
      });
      if (media_type === "logo") {
        await sbFetch(context.env, "bhx_settings", {
          method: "POST",
          headers: { "Prefer": "resolution=merge-duplicates" },
          body: JSON.stringify({ key: "bhx_logo_url", value: file_url })
        }).catch(() => {});
      }
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    if (action === "delete_media") {
      await sbFetch(context.env, `bhx_media?id=eq.${Number(body.id)}`, {
        method: "DELETE"
      });
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    // 6. Lưu cấu hình chung & đổi mật khẩu Admin
    if (action === "save_settings") {
      const updates = [];
      if (typeof body.banner_notice === "string") {
        updates.push({ key: "banner_notice", value: body.banner_notice.trim().slice(0, 300) });
      }
      if (typeof body.lock_store_name === "string") {
        updates.push({ key: "lock_store_name", value: body.lock_store_name === "true" ? "true" : "false" });
      }
      if (typeof body.home_ad_enabled === "string") {
        updates.push({ key: "home_ad_enabled", value: body.home_ad_enabled === "true" ? "true" : "false" });
      }
      if (typeof body.home_ad_image === "string") {
        updates.push({ key: "home_ad_image", value: sanitizeHttpUrl(body.home_ad_image) });
      }
      if (typeof body.home_ad_link === "string") {
        updates.push({ key: "home_ad_link", value: sanitizeHttpUrl(body.home_ad_link) });
      }
      if (body.new_admin_pin && String(body.new_admin_pin).trim().length >= 6) {
        updates.push({ key: "admin_pin", value: String(body.new_admin_pin).trim().slice(0, 64) });
      } else if (body.new_admin_pin && String(body.new_admin_pin).trim().length > 0) {
        return new Response(JSON.stringify({ error: "Mật khẩu Admin mới phải có ít nhất 6 ký tự." }), { status: 400, headers });
      }
      if (updates.length) {
        await sbFetch(context.env, "bhx_settings", {
          method: "POST",
          headers: { "Prefer": "resolution=merge-duplicates" },
          body: JSON.stringify(updates)
        });
      }
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    // 7. Xóa nhật ký cũ
    if (action === "clear_logs") {
      await sbFetch(context.env, "bhx_logs?id=gt.0", { method: "DELETE" });
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    return new Response(JSON.stringify({ error: "Hành động không hỗ trợ." }), { status: 400, headers });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500, headers });
  }
}
