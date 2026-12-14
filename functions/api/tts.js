// functions/api/tts.js
// Đọc văn bản thành giọng nói bằng Gemini TTS.
// Khác bản cũ:
//   - Dùng chung bộ key + 3 đường truyền (_gemini.js), không còn phụ thuộc mỗi GEMINI_API_KEY
//   - Model lấy từ env TTS_MODEL (mặc định gemini-2.5-flash-preview-tts)
//   - Trả về WAV-ready: kèm sampleRate để client biết cách bọc header

import { callGemini, friendlyError } from "./_gemini.js";

const JSON_HEADERS = { "Content-Type": "application/json" };

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });
}

export async function onRequestPost(context) {
  try {
    const { text, style, voice } = await context.request.json();
    if (!text || !String(text).trim()) {
      return json({ error: "Thiếu nội dung cần đọc." }, 400);
    }

    const model = context.env.TTS_MODEL || "gemini-2.5-flash-preview-tts";
    const fullPrompt = [style, text].filter(Boolean).join("\n\n");

    const result = await callGemini(context.env, {
      model,
      payload: {
        contents: [{ parts: [{ text: fullPrompt }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: voice || "Aoede" },
            },
          },
        },
      },
    });

    if (!result.ok) {
      return json(
        {
          error: friendlyError(result.errors),
          code: (result.errors[0] || {}).code || "UNKNOWN",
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

    const parts = result.data?.candidates?.[0]?.content?.parts || [];
    const audioBase64 = parts.find((p) => p.inlineData)?.inlineData?.data;
    if (!audioBase64) {
      return json({ error: "AI không trả về dữ liệu âm thanh.", code: "NO_AUDIO" }, 502);
    }

    // Gemini TTS trả PCM thô: 24 kHz, 16-bit, 1 kênh (mono)
    return json({
      audioBase64,
      format: "pcm_s16le",
      sampleRate: 24000,
      channels: 1,
      via: result.via,
    });
  } catch (err) {
    return json({ error: err.message, code: "SERVER_ERROR" }, 500);
  }
}
