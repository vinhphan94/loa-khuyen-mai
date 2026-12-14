import { getSbConfig, sbFetch, getEnvApiKeys } from "./_sb.js";

async function checkAdminPin(env, pin) {
  const inputPin = String(pin || "").trim();
  if (!inputPin) return false;
  let expected = (env.ADMIN_PIN || "admin101455").trim();
  try {
    const rows = await sbFetch(env, "bhx_settings?key=eq.admin_pin&select=value");
    if (rows && rows.length && rows[0].value) {
      expected = rows[0].value.trim();
    }
  } catch (_) {}
  return inputPin === expected;
}

export async function onRequestPost(context) {
  const headers = { "Content-Type": "application/json" };
  try {
    const body = await context.request.json();
    const { pin, action } = body;

    const ok = await checkAdminPin(context.env, pin);
    if (!ok) {
      return new Response(JSON.stringify({ error: "Sai mật khẩu Admin!" }), { status: 401, headers });
    }

    const sb = getSbConfig(context.env);
    if (!sb.ready) {
      return new Response(JSON.stringify({
        error: "Chưa gắn SUPABASE_URL và SUPABASE_SERVICE_KEY trên Cloudflare Pages!"
      }), { status: 500, headers });
    }

    // 1. Tải toàn bộ dữ liệu trang quản trị
    if (action === "dashboard") {
      const [stores, keys, media, logs, settingsRows, requests] = await Promise.all([
        sbFetch(context.env, "bhx_stores?order=last_login_at.desc.nullslast,store_code.asc&select=*"),
        sbFetch(context.env, "bhx_api_keys?order=id.desc&select=*"),
        sbFetch(context.env, "bhx_media?order=id.desc&select=*"),
        sbFetch(context.env, "bhx_logs?order=id.desc&limit=60&select=*"),
        sbFetch(context.env, "bhx_settings?select=key,value"),
        sbFetch(context.env, "bhx_store_requests?order=id.desc&limit=100&select=*").catch(() => [])
      ]);
      const settings = {};
      (settingsRows || []).forEach(r => { if (r.key !== "admin_pin") settings[r.key] = r.value; });

      return new Response(JSON.stringify({
        stores: stores || [],
        keys: keys || [],
        envKeysCount: getEnvApiKeys(context.env).length,
        media: media || [],
        logs: logs || [],
        requests: requests || [],
        settings,
        supabaseUrl: sb.url,
        supabaseKey: sb.key
      }), { headers });
    }

    // 2. Thêm / Cập nhật 1 kho hoặc Import hàng loạt
    if (action === "upsert_stores") {
      const items = Array.isArray(body.items) ? body.items : [];
      const clean = items
        .map(it => ({
          store_code: String(it.store_code || "").trim(),
          full_name: String(it.full_name || "").trim(),
          tts_name: String(it.tts_name || "").trim() || String(it.full_name || "").trim(),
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
        const finalCode = String(body.store_code || reqItem.store_code || "").trim();
        const finalFull = String(body.full_name || reqItem.full_name || "").trim();
        const finalTts = String(body.tts_name || reqItem.tts_name || finalFull).trim();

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
      const label = String(body.label || "").trim() || "Key dự phòng";
      if (!apiKey || apiKey.length < 20) {
        return new Response(JSON.stringify({ error: "API Key không hợp lệ." }), { status: 400, headers });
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

    // 5. Lưu thông tin Nhạc nền / Audio mẫu / Logo BHX sau khi upload lên Supabase Storage
    if (action === "save_media") {
      const { media_type, ref_key, title, file_url } = body;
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
        updates.push({ key: "banner_notice", value: body.banner_notice.trim() });
      }
      if (typeof body.lock_store_name === "string") {
        updates.push({ key: "lock_store_name", value: body.lock_store_name });
      }
      if (typeof body.home_ad_enabled === "string") {
        updates.push({ key: "home_ad_enabled", value: body.home_ad_enabled });
      }
      if (typeof body.home_ad_image === "string") {
        updates.push({ key: "home_ad_image", value: body.home_ad_image.trim() });
      }
      if (typeof body.home_ad_link === "string") {
        updates.push({ key: "home_ad_link", value: body.home_ad_link.trim() });
      }
      if (body.new_admin_pin && String(body.new_admin_pin).trim().length >= 4) {
        updates.push({ key: "admin_pin", value: String(body.new_admin_pin).trim() });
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
