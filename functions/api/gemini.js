export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const body = await request.json();
    const {
      apiKeys = [],
      model = "gemini-2.5-flash",
      contents,
      generationConfig,
      location = "us-central1"
    } = body;

    // Ưu tiên danh sách key từ biến môi trường nếu có, sau đó mới tới key gửi lên
    const envKeys = (env.AQ_GEMINI_KEYS || "")
      .split(/[\n,]+/)
      .map((k) => k.trim())
      .filter(Boolean);

    const candidateKeys = Array.from(
      new Set([...envKeys, ...(Array.isArray(apiKeys) ? apiKeys : [])])
    ).filter(Boolean);

    if (candidateKeys.length === 0) {
      return new Response(
        JSON.stringify({ error: "Chưa có API Key nào được cấu hình để thử gọi." }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    const errors = [];

    for (const key of candidateKeys) {
      const isAqKey = key.startsWith("AQ.");

      // Thử endpoint chuẩn trước, và thử thêm endpoint theo vùng (location) cho khóa AQ.
      const endpoints = isAqKey
        ? [
            `https://${location}-aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`
          ]
        : [
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`
          ];

      for (const url of endpoints) {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents, generationConfig })
        });

        const data = await res.json().catch(() => ({}));

        if (res.ok) {
          return new Response(JSON.stringify(data), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }

        const msg = data?.error?.message || `HTTP ${res.status}`;
        errors.push({
          keyPreview: `${key.slice(0, 6)}...`,
          endpoint: url.split("?")[0],
          status: res.status,
          message: msg
        });

        // Nếu không phải lỗi vùng/hạn mức thì dừng thử endpoint thứ 2 của cùng 1 key
        const isLocationOrQuota =
          res.status === 429 ||
          /location|region|not supported|quota|permission/i.test(msg);
        if (!isLocationOrQuota) break;
      }
    }

    return new Response(
      JSON.stringify({
        error: "Tất cả API Key thử nghiệm đều bị từ chối hoặc không hỗ trợ vùng.",
        details: errors
      }),
      { status: 502, headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: `Lỗi máy chủ trung gian: ${err.message}` }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
