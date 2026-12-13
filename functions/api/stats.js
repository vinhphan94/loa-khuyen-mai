import { getSbConfig, sbFetch } from "./_sb.js";

export async function onRequest(context) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  try {
    let type = "read";
    let storeCode = "";
    let storeName = "";
    let detail = "";

    if (context.request.method === "POST") {
      try {
        const body = await context.request.json();
        type = body.type || "read";
        storeCode = body.storeCode || "";
        storeName = body.storeName || "";
        detail = body.detail || "";
      } catch (_) {}
    }

    const sb = getSbConfig(context.env);
    if (!sb.ready) {
      return new Response(JSON.stringify({ visits: 1, generated: 0 }), { headers });
    }

    const rows = await sbFetch(context.env, "bhx_settings?key=in.(visits_count,generated_count)&select=key,value").catch(() => []);
    let visits = 0;
    let generated = 0;
    (rows || []).forEach(r => {
      if (r.key === "visits_count") visits = parseInt(r.value, 10) || 0;
      if (r.key === "generated_count") generated = parseInt(r.value, 10) || 0;
    });

    if (type === "visit") {
      visits += 1;
      await sbFetch(context.env, "bhx_settings", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify({ key: "visits_count", value: String(visits) })
      }).catch(() => {});
    } else if (type === "generate") {
      generated += 1;
      await sbFetch(context.env, "bhx_settings", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify({ key: "generated_count", value: String(generated) })
      }).catch(() => {});

      if (storeCode) {
        const sRows = await sbFetch(context.env, `bhx_stores?store_code=eq.${encodeURIComponent(storeCode)}&select=generate_count`).catch(() => []);
        if (sRows && sRows.length) {
          const nextGen = (Number(sRows[0].generate_count) || 0) + 1;
          await sbFetch(context.env, `bhx_stores?store_code=eq.${encodeURIComponent(storeCode)}`, {
            method: "PATCH",
            body: JSON.stringify({ generate_count: nextGen })
          }).catch(() => {});
        }
        await sbFetch(context.env, "bhx_logs", {
          method: "POST",
          body: JSON.stringify({
            store_code: storeCode,
            store_name: storeName,
            action_type: "generate",
            detail: detail || "Tạo file audio khuyến mãi"
          })
        }).catch(() => {});
      }
    }

    return new Response(JSON.stringify({ visits, generated }), { headers });
  } catch (err) {
    return new Response(JSON.stringify({ visits: 1, generated: 0, error: err.message }), { headers });
  }
}
