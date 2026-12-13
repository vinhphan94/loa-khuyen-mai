const FALLBACK_STORES = {
  "30397": { fullName: "BHX_CTH_PHI - Chợ Hòa Mỹ", ttsName: "Bách Hóa Xanh Chợ Hòa Mỹ" },
  "4972": { fullName: "BHX_HGI_PHI - Mỹ Quới (Vòng xoay Cây Dương)", ttsName: "Bách Hóa Xanh Mỹ Quới" }
};

export function getSbConfig(env) {
  const url = (env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = (env.SUPABASE_SERVICE_KEY || env.SUPABASE_KEY || "").trim();
  return { url, key, ready: Boolean(url && key) };
}

export async function sbFetch(env, path, options = {}) {
  const { url, key, ready } = getSbConfig(env);
  if (!ready) throw new Error("Chưa cấu hình SUPABASE_URL và SUPABASE_SERVICE_KEY trên Cloudflare.");
  const headers = {
    "apikey": key,
    "Authorization": `Bearer ${key}`,
    "Content-Type": "application/json",
    ...(options.headers || {})
  };
  const res = await fetch(`${url}/rest/v1/${path}`, { ...options, headers });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  if (!res.ok) {
    const msg = (data && (data.message || data.error || data.hint)) || `Lỗi Supabase HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

export function getEnvApiKeys(env) {
  const raw = [];
  if (env.GEMINI_API_KEY) raw.push(env.GEMINI_API_KEY);
  for (let i = 2; i <= 10; i++) {
    if (env[`GEMINI_API_KEY_${i}`]) raw.push(env[`GEMINI_API_KEY_${i}`]);
  }
  return [...new Set(
    raw.join(",")
      .split(/[\s,;]+/)
      .map(k => k.replace(/^["']+|["']+$/g, "").trim())
      .filter(k => (k.startsWith("AIza") || k.startsWith("AQ.")) && k.length >= 20)
  )];
}

export { FALLBACK_STORES };
