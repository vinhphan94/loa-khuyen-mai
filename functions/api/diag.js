// functions/api/diag.js
// Chẩn đoán: mở https://<domain>/api/diag trên trình duyệt để biết chính xác
// key nào sống, đường truyền nào chết, model nào không tồn tại.
// Thêm ?tts=1 để thử luôn model TTS (có tính phí 1 lần gọi rất nhỏ).

import { getKeys, callGemini, readSA, vertexAccessToken, friendlyError } from "./_gemini.js";

const H = { "Content-Type": "application/json" };

function j(o, s = 200) {
  return new Response(JSON.stringify(o, null, 2), { status: s, headers: H });
}

export async function onRequestGet(context) {
  const { env, request } = context;
  const url = new URL(request.url);
  const wantTts = url.searchParams.get("tts") === "1";

  const keys = getKeys(env);
  const sa = readSA(env);
  const textModel = env.TEXT_MODEL || "gemini-2.5-flash-lite";
  const ttsModel = env.TTS_MODEL || "gemini-2.5-flash-preview-tts";

  const out = {
    thoi_gian: new Date().toISOString(),
    cau_hinh: {
      so_key_AQ: keys.length,
      key_dau_tien: keys.length ? `${keys[0].slice(0, 6)}… (${keys[0].length} ký tự)` : null,
      service_account: sa ? sa.client_email : null,
      project_id: env.GCP_PROJECT_ID || (sa && sa.project_id) || null,
      location: env.GCP_LOCATION || "us-central1",
      relay: env.GEMINI_RELAY_URL || null,
      enforce_store_code: env.ENFORCE_STORE_CODE === "true",
      text_model: textModel,
      tts_model: ttsModel,
    },
    kiem_tra: {},
    ket_qua: [],
  };

  // 1) Service Account lấy được token chưa
  if (sa) {
    const t = await vertexAccessToken(env);
    out.kiem_tra.service_account_token = t.ok ? "OK" : `FAIL: ${t.error}`;
  } else {
    out.kiem_tra.service_account_token = "chưa cấu hình GCP_SA_JSON";
  }

  // 2) Thử model chữ
  const r1 = await callGemini(env, {
    model: textModel,
    payload: { contents: [{ parts: [{ text: "Trả lời đúng một chữ: OK" }] }] },
  });
  out.ket_qua.push({
    muc: `text:${textModel}`,
    thanh_cong: r1.ok,
    qua_duong: r1.via || null,
    tra_loi: r1.ok ? (r1.data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim().slice(0, 60) : null,
    loi: r1.ok ? null : friendlyError(r1.errors),
    chi_tiet: r1.ok
      ? null
      : (r1.errors || []).map((e) => ({
          duong: e.mode,
          http: e.status,
          ma: e.code,
          thong_bao: String(e.message).slice(0, 240),
        })),
  });

  // 3) Thử model TTS (tùy chọn)
  if (wantTts) {
    const r2 = await callGemini(env, {
      model: ttsModel,
      payload: {
        contents: [{ parts: [{ text: "Xin chào, đây là bài kiểm tra giọng đọc." }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Aoede" } } },
        },
      },
    });
    const parts = r2.data?.candidates?.[0]?.content?.parts || [];
    const inline = parts.find((p) => p.inlineData)?.inlineData;
    out.ket_qua.push({
      muc: `tts:${ttsModel}`,
      thanh_cong: Boolean(r2.ok && inline && inline.data),
      qua_duong: r2.via || null,
      mime: inline?.mimeType || null,
      so_byte_pcm: inline?.data ? Math.round((inline.data.length * 3) / 4) : 0,
      loi: r2.ok ? (inline ? null : "Không có dữ liệu âm thanh") : friendlyError(r2.errors),
      chi_tiet: r2.ok
        ? null
        : (r2.errors || []).map((e) => ({
            duong: e.mode,
            http: e.status,
            ma: e.code,
            thong_bao: String(e.message).slice(0, 240),
          })),
    });
  }

  return j(out);
}
