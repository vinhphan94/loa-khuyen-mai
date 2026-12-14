import { getSbConfig, sbFetch } from "./_sb.js";

const ALLOWED_FOLDERS = new Set(["logos", "music", "samples", "ads"]);
const ALLOWED_MIME_PREFIXES = ["audio/", "image/"];
const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15MB

async function checkAdminPin(env, pin) {
  const inputPin = String(pin || "").trim();
  if (!inputPin) return false;
  let expected = (env.ADMIN_PIN || "").trim();
  try {
    const rows = await sbFetch(env, "bhx_settings?key=eq.admin_pin&select=value");
    if (rows && rows.length && rows[0].value) {
      expected = rows[0].value.trim();
    }
  } catch (_) {}
  return Boolean(expected) && inputPin === expected;
}

export async function onRequestPost(context) {
  const headers = { "Content-Type": "application/json" };
  try {
    const form = await context.request.formData();
    const pin = form.get("pin");
    const folder = String(form.get("folder") || "").trim();
    const file = form.get("file");

    const ok = await checkAdminPin(context.env, pin);
    if (!ok) {
      return new Response(JSON.stringify({ error: "Sai mật khẩu Admin!" }), { status: 401, headers });
    }

    if (!ALLOWED_FOLDERS.has(folder)) {
      return new Response(JSON.stringify({ error: "Thư mục lưu trữ không hợp lệ." }), { status: 400, headers });
    }

    if (!file || typeof file === "string") {
      return new Response(JSON.stringify({ error: "Chưa chọn file tải lên." }), { status: 400, headers });
    }

    if (file.size > MAX_FILE_BYTES) {
      return new Response(JSON.stringify({ error: "Dung lượng file vượt quá giới hạn 15MB." }), { status: 400, headers });
    }

    const mime = (file.type || "").toLowerCase();
    if (!ALLOWED_MIME_PREFIXES.some(p => mime.startsWith(p))) {
      return new Response(JSON.stringify({ error: "Chỉ cho phép tải lên file âm thanh hoặc hình ảnh." }), { status: 400, headers });
    }

    const sb = getSbConfig(context.env);
    if (!sb.ready) {
      return new Response(JSON.stringify({ error: "Chưa cấu hình Supabase trên Cloudflare." }), { status: 500, headers });
    }

    const rawExt = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
    const safeExt = rawExt || "bin";
    const safeName = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${safeExt}`;
    const uploadUrl = `${sb.url}/storage/v1/object/bhx-audio/${safeName}`;

    const arrayBuf = await file.arrayBuffer();
    const res = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        "apikey": sb.key,
        "Authorization": `Bearer ${sb.key}`,
        "Content-Type": mime || "application/octet-stream",
        "x-upsert": "true"
      },
      body: arrayBuf
    });

    if (!res.ok) {
      const errText = await res.text();
      return new Response(JSON.stringify({ error: "Lỗi lưu file trên Supabase Storage: " + errText }), { status: 502, headers });
    }

    const fileUrl = `${sb.url}/storage/v1/object/public/bhx-audio/${safeName}`;
    return new Response(JSON.stringify({ ok: true, file_url: fileUrl }), { headers });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500, headers });
  }
}
