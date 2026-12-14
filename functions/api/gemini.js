// functions/api/gemini.js
// Cầu nối duy nhất từ trình duyệt tới Gemini (text + TTS).
// Sửa các điểm so với bản cũ:
//   - Nhận đúng hợp đồng mà index.html gửi lên: { storeCode, model, payload:{contents, generationConfig} }
//     (bản cũ đọc "contents" ở cấp ngoài nên payload gửi đi luôn rỗng -> 400)
//   - Bỏ 2 lời gọi Vertex bằng "Bearer AQ..." (key API không phải OAuth token -> luôn 401)
//   - Dùng chung bộ xoay key + 3 đường truyền trong _gemini.js
//   - Trả kèm mã lỗi (code) để giao diện biết đang chặn vùng hay hết quota

import { callGemini, friendlyError } from "./_gemini.js";
import { getSbConfig, sbFetch } from "./_sb.js";

const JSON_HEADERS = { "Content-Type": "application/json" };

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const body = await request.json().catch(() => ({}));

    // Hỗ trợ cả 2 kiểu: { payload: {...} } (index.html) và kiểu phẳng cũ
    const src = body.payload && typeof body.payload === "object" ? body.payload : body;

    const model = String(body.model || src.model || env.TEXT_MODEL || "gemini-2.5-flash-lite");
    const contents = src.contents;

    if (!Array.isArray(contents) || contents.length === 0) {
      return json(
        {
          error: "Thiếu 'contents' trong yêu cầu. Giao diện phải gửi { model, payload: { contents } }.",
          code: "BAD_REQUEST",
        },
        400
      );
    }

    // Tùy chọn: chặn người lạ gọi ké API (bật bằng ENFORCE_STORE_CODE=true)
    if (String(env.ENFORCE_STORE_CODE || "") === "true") {
      const storeCode = String(body.storeCode || "").trim().slice(0, 20);
      if (!storeCode) return json({ error: "Thiếu mã kho.", code: "UNAUTHORIZED" }, 401);

      const sb = getSbConfig(env);
      if (sb.ready) {
        const rows = await sbFetch(
          env,
          `bhx_stores?store_code=eq.${encodeURIComponent(storeCode)}&select=store_code,is_active&limit=1`
        ).catch(() => []);
        const row = Array.isArray(rows) ? rows[0] : null;
        if (!row || row.is_active === false) {
          return json({ error: "Mã kho không hợp lệ hoặc đang bị khóa.", code: "UNAUTHORIZED" }, 401);
        }
      }
    }

    const payload = { contents };
    if (src.generationConfig) payload.generationConfig = src.generationConfig;
    if (src.systemInstruction) payload.systemInstruction = src.systemInstruction;
    if (src.safetySettings) payload.safetySettings = src.safetySettings;
    if (src.tools) payload.tools = src.tools;

    const result = await callGemini(env, {
      model,
      payload,
      apiKeys: body.apiKeys,
      location: body.location,
    });

    if (!result.ok) {
      const codes = [...new Set((result.errors || []).map((e) => e.code))];
      return json(
        {
          error: friendlyError(result.errors),
          code: codes[0] || "UNKNOWN",
          model,
          details: (result.errors || []).map((e) => ({
            mode: e.mode,
            status: e.status,
            code: e.code,
            message: String(e.message).slice(0, 300),
          })),
        },
        502
      );
    }

    // Trả nguyên văn phản hồi của Google (index.html đọc candidates[0]...)
    const res = new Response(JSON.stringify(result.data), { status: 200, headers: JSON_HEADERS });
    res.headers.set("X-Gemini-Via", result.via || "unknown");
    return res;
  } catch (err) {
    return json({ error: `Lỗi máy chủ Cloudflare Function: ${err.message}`, code: "SERVER_ERROR" }, 500);
  }
}
