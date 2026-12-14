// functions/api/gemini.js
export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const body = await request.json();
    const {
      apiKeys = [],
      model = "gemini-2.5-flash",
      contents,
      generationConfig,
      systemInstruction,
      location = "us-central1"
    } = body;

    const envKeys = (env.AQ_GEMINI_KEYS || "")
      .split(/[\n,]+/)
      .map((k) => k.trim())
      .filter(Boolean);

    const candidateKeys = Array.from(
      new Set([...envKeys, ...(Array.isArray(apiKeys) ? apiKeys : [])])
    ).filter(Boolean);

    if (candidateKeys.length === 0) {
      return new Response(
        JSON.stringify({ error: "Chưa có khóa AQ. nào trong AQ_GEMINI_KEYS hoặc danh sách gửi lên." }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    const projectId = env.GCP_PROJECT_ID || "684914691876";
    const payload = { contents };
    if (generationConfig) payload.generationConfig = generationConfig;
    if (systemInstruction) payload.systemInstruction = systemInstruction;

    const attemptErrors = [];

    for (const key of candidateKeys) {
      const calls = [
        // 1. Gọi Vertex AI publisher endpoint dùng Bearer AQ...
        {
          label: "vertex-bearer",
          url: `https://${location}-aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(
            model
          )}:generateContent`,
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json"
          }
        },
        // 2. Gọi Vertex AI project endpoint dùng Bearer AQ...
        {
          label: "vertex-project-bearer",
          url: `https://${location}-aiplatform.googleapis.com/v1/projects/${encodeURIComponent(
            projectId
          )}/locations/${encodeURIComponent(
            location
          )}/publishers/google/models/${encodeURIComponent(model)}:generateContent`,
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json"
          }
        },
        // 3. Gọi Gemini API chuẩn với tham số key=AQ...
        {
          label: "generativelanguage-key",
          url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            model
          )}:generateContent?key=${encodeURIComponent(key)}`,
          headers: {
            "Content-Type": "application/json"
          }
        }
      ];

      for (const item of calls) {
        const res = await fetch(item.url, {
          method: "POST",
          headers: item.headers,
          body: JSON.stringify(payload)
        });

        const data = await res.json().catch(() => ({}));

        if (res.ok) {
          return new Response(JSON.stringify(data), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }

        attemptErrors.push({
          keyPreview: `${key.slice(0, 7)}...`,
          mode: item.label,
          status: res.status,
          message: data?.error?.message || `HTTP ${res.status}`
        });
      }
    }

    return new Response(
      JSON.stringify({
        error: "Không gọi thành công với khóa AQ. qua các endpoint đã thử.",
        details: attemptErrors
      }),
      { status: 502, headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: `Lỗi máy chủ Cloudflare Function: ${err.message}` }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
