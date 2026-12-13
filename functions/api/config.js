import { getSbConfig, sbFetch } from "./_sb.js";

export async function onRequestGet(context) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  try {
    const sb = getSbConfig(context.env);
    if (!sb.ready) {
      return new Response(JSON.stringify({
        ready: false,
        settings: { banner_notice: "", lock_store_name: "false", visits_count: "1", generated_count: "0" },
        media: []
      }), { headers });
    }

    const [settingsRows, mediaRows] = await Promise.all([
      sbFetch(context.env, "bhx_settings?select=key,value").catch(() => []),
      sbFetch(context.env, "bhx_media?order=id.asc&select=*").catch(() => [])
    ]);

    const settings = {};
    (settingsRows || []).forEach(r => {
      if (r.key !== "admin_pin") settings[r.key] = r.value;
    });

    return new Response(JSON.stringify({
      ready: true,
      settings,
      media: mediaRows || []
    }), { headers });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500, headers });
  }
}
