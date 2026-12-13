export async function onRequest(context) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    let type = "read";
    if (context.request.method === "POST") {
      try {
        const body = await context.request.json();
        if (body && (body.type === "visit" || body.type === "generate")) {
          type = body.type;
        }
      } catch (_) {}
    }

    // Ưu tiên lưu vĩnh viễn bằng Cloudflare KV nếu đã gắn binding STATS_KV
    const kv = context.env.STATS_KV;
    if (kv) {
      let visits = parseInt((await kv.get("visits")) || "0", 10);
      let generated = parseInt((await kv.get("generated")) || "0", 10);

      if (type === "visit") {
        visits += 1;
        await kv.put("visits", String(visits));
      } else if (type === "generate") {
        generated += 1;
        await kv.put("generated", String(generated));
      }

      return new Response(JSON.stringify({ visits, generated, storage: "kv" }), { headers });
    }

    // Dự phòng bằng Cloudflare Edge Cache (chạy ngay không cần cấu hình thêm)
    const cache = caches.default;
    const cacheKey = new Request("https://loa-khuyen-mai-internal.stats/counter");
    let visits = 0;
    let generated = 0;

    const cached = await cache.match(cacheKey);
    if (cached) {
      try {
        const data = await cached.json();
        visits = Number(data.visits) || 0;
        generated = Number(data.generated) || 0;
      } catch (_) {}
    }

    if (type === "visit") visits += 1;
    if (type === "generate") generated += 1;

    const payload = JSON.stringify({ visits, generated, storage: "edge" });
    if (type === "visit" || type === "generate") {
      await cache.put(
        cacheKey,
        new Response(payload, {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=31536000"
          }
        })
      );
    }

    return new Response(payload, { headers });
  } catch (err) {
    return new Response(JSON.stringify({ visits: 1, generated: 0, error: err.message }), { headers });
  }
}
