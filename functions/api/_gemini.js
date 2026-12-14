// functions/api/_gemini.js
// Bộ gọi Gemini dùng chung cho toàn bộ Functions (gemini.js / tts.js / script.js).
//
// Ba đường truyền, tự thử theo thứ tự:
//   1. Vertex AI  + Service Account  (không bị chặn theo vùng, cần billing)
//   2. Relay      + key AQ.          (GEMINI_RELAY_URL trỏ tới proxy ở vùng Google hỗ trợ)
//   3. Trực tiếp  + key AQ.          (chỉ chạy khi máy chủ ở vùng được hỗ trợ)
//
// Ghi chú quan trọng: key AQ. là API key của Gemini API, KHÔNG phải OAuth token.
// Vì vậy không bao giờ gửi nó bằng header "Authorization: Bearer" tới Vertex AI —
// làm vậy chỉ nhận 401 và làm chậm mỗi lần gọi thêm 2 round-trip vô ích.

const TOKEN_CACHE = { accessToken: "", exp: 0, saEmail: "" };

function jsonHeaders() {
  return { "Content-Type": "application/json" };
}

/* ------------------------------------------------------------------ */
/* 1. Gộp toàn bộ key có trong môi trường (AQ_GEMINI_KEYS + GEMINI_API_KEY*) */
/* ------------------------------------------------------------------ */
export function getKeys(env) {
  const raw = [];
  const push = (v) => {
    if (typeof v === "string" && v.trim()) raw.push(v);
  };
  push(env.AQ_GEMINI_KEYS);
  push(env.GEMINI_API_KEY);
  push(env.GEMINI_KEYS);
  for (let i = 2; i <= 12; i++) push(env[`GEMINI_API_KEY_${i}`]);

  const list = raw
    .join(",")
    .split(/[\s,;]+/)
    .map((k) => k.replace(/^["']+|["']+$/g, "").trim())
    .filter((k) => k.length >= 20 && /^(AQ\.|AIza)/.test(k));

  return [...new Set(list)];
}

/* ------------------------------------------------------------------ */
/* 2. Service Account -> access token (ký JWT bằng WebCrypto)          */
/* ------------------------------------------------------------------ */
function b64url(bytes) {
  const b = new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToDer(pem) {
  const b64 = String(pem)
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function readSA(env) {
  const raw = env.GCP_SA_JSON;
  if (!raw) return null;
  try {
    const sa = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!sa.client_email || !sa.private_key) return null;
    return sa;
  } catch (_) {
    return null;
  }
}

export async function vertexAccessToken(env) {
  const sa = readSA(env);
  if (!sa) return { ok: false, error: "Chưa cấu hình GCP_SA_JSON (Service Account JSON)" };

  const now = Math.floor(Date.now() / 1000);
  if (TOKEN_CACHE.accessToken && TOKEN_CACHE.exp - 60 > now && TOKEN_CACHE.saEmail === sa.client_email) {
    return { ok: true, token: TOKEN_CACHE.accessToken };
  }

  try {
    const header = { alg: "RS256", typ: "JWT" };
    const claim = {
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    };
    const unsigned =
      b64url(new TextEncoder().encode(JSON.stringify(header))) +
      "." +
      b64url(new TextEncoder().encode(JSON.stringify(claim)));

    const cryptoKey = await crypto.subtle.importKey(
      "pkcs8",
      pemToDer(sa.private_key),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await crypto.subtle.sign(
      { name: "RSASSA-PKCS1-v1_5" },
      cryptoKey,
      new TextEncoder().encode(unsigned)
    );
    const jwt = `${unsigned}.${b64url(sig)}`;

    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: jwt,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      return {
        ok: false,
        error: data.error_description || data.error || `oauth HTTP ${res.status}`,
      };
    }

    TOKEN_CACHE.accessToken = data.access_token;
    TOKEN_CACHE.exp = now + (Number(data.expires_in) || 3600);
    TOKEN_CACHE.saEmail = sa.client_email;
    return { ok: true, token: data.access_token };
  } catch (e) {
    return { ok: false, error: `Ký JWT thất bại: ${e.message}` };
  }
}

/* ------------------------------------------------------------------ */
/* 3. Phân loại lỗi để trả về đúng việc cần sửa                        */
/* ------------------------------------------------------------------ */
export function classify(status, message) {
  const m = String(message || "");
  if (/User location is not supported/i.test(m)) return "REGION_BLOCKED";
  if (/billing/i.test(m)) return "BILLING_REQUIRED";
  if (/API key not valid|API_KEY_INVALID|API key expired/i.test(m)) return "KEY_INVALID";
  if (/CREDENTIALS_MISSING|UNAUTHENTICATED|invalid authentication/i.test(m)) return "AUTH_INVALID";
  if (/PERMISSION_DENIED|IAM_PERMISSION_DENIED/i.test(m)) return "PERMISSION_DENIED";
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(m)) return "QUOTA";
  if (status === 404 || /is not found|NOT_FOUND|not supported/i.test(m)) return "MODEL_UNAVAILABLE";
  if (status === 400) return "BAD_REQUEST";
  return "UNKNOWN";
}

async function postJson(url, headers, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch (_) {
    data = { raw: text.slice(0, 400) };
  }
  return { ok: res.ok, status: res.status, data };
}

/* ------------------------------------------------------------------ */
/* 4. Hàm gọi chính                                                    */
/* ------------------------------------------------------------------ */
export async function callGemini(env, opts) {
  const { model, payload, apiKeys = [], location } = opts;
  const errors = [];

  const keys = [...getKeys(env), ...(Array.isArray(apiKeys) ? apiKeys.map(String) : [])]
    .map((k) => k.trim())
    .filter(Boolean);
  const uniqKeys = [...new Set(keys)];

  /* --- Đường 1: Vertex AI + Service Account --- */
  if (readSA(env)) {
    const t = await vertexAccessToken(env);
    if (!t.ok) {
      errors.push({ mode: "vertex-sa", status: 0, code: "SA_AUTH", message: t.error });
    } else {
      const loc = location || env.GCP_LOCATION || "us-central1";
      const project = env.GCP_PROJECT_ID || readSA(env).project_id || "";
      const host =
        loc === "global" ? "aiplatform.googleapis.com" : `${loc}-aiplatform.googleapis.com`;
      const url = `https://${host}/v1/projects/${encodeURIComponent(
        project
      )}/locations/${encodeURIComponent(loc)}/publishers/google/models/${encodeURIComponent(
        model
      )}:generateContent`;

      const r = await postJson(url, { ...jsonHeaders(), Authorization: `Bearer ${t.token}` }, payload);
      if (r.ok) return { ok: true, data: r.data, via: "vertex-sa" };

      const msg = r.data?.error?.message || `HTTP ${r.status}`;
      errors.push({ mode: "vertex-sa", status: r.status, code: classify(r.status, msg), message: msg });
    }
  }

  /* --- Đường 2: Relay ở vùng hợp lệ, dùng key AQ. --- */
  const relay = String(env.GEMINI_RELAY_URL || "").trim().replace(/\/+$/, "");
  if (relay && uniqKeys.length) {
    for (const key of uniqKeys) {
      const url = `${relay}/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(key)}`;
      const r = await postJson(url, jsonHeaders(), payload);
      if (r.ok) return { ok: true, data: r.data, via: "relay" };

      const msg = r.data?.error?.message || `HTTP ${r.status}`;
      const code = classify(r.status, msg);
      errors.push({ mode: "relay", status: r.status, code, message: msg });
      if (code === "REGION_BLOCKED" || code === "BAD_REQUEST") break;
    }
  }

  /* --- Đường 3: Gọi trực tiếp generativelanguage --- */
  for (const key of uniqKeys) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(key)}`;
    const r = await postJson(url, jsonHeaders(), payload);
    if (r.ok) return { ok: true, data: r.data, via: "direct" };

    const msg = r.data?.error?.message || `HTTP ${r.status}`;
    const code = classify(r.status, msg);
    errors.push({ mode: "direct", status: r.status, code, message: msg });
    // Chặn vùng / request sai thì đổi key cũng vô nghĩa -> dừng luôn
    if (code === "REGION_BLOCKED" || code === "BAD_REQUEST") break;
  }

  return { ok: false, errors };
}

/* ------------------------------------------------------------------ */
/* 5. Câu thông báo lỗi thân thiện cho người dùng cuối                  */
/* ------------------------------------------------------------------ */
export function friendlyError(errors) {
  const codes = new Set((errors || []).map((e) => e.code));
  if (codes.has("REGION_BLOCKED"))
    return "Google đang chặn theo vùng máy chủ (User location is not supported). Cần bật Service Account hoặc trỏ GEMINI_RELAY_URL sang vùng được hỗ trợ.";
  if (codes.has("QUOTA"))
    return "Hết hạn mức trong phút/ngày của key hiện tại. Thêm key khác hoặc chờ sang ngày.";
  if (codes.has("BILLING_REQUIRED"))
    return "Project Google chưa bật billing nên model này không dùng được.";
  if (codes.has("SA_AUTH"))
    return "Service Account chưa lấy được access token (sai JSON / thiếu quyền / chưa bật API).";
  if (codes.has("PERMISSION_DENIED"))
    return "Service Account thiếu quyền (cần role roles/aiplatform.user) hoặc API chưa được bật.";
  if (codes.has("MODEL_UNAVAILABLE"))
    return "Model không tồn tại ở endpoint/phiên bản này — kiểm tra lại tên model.";
  if (codes.has("KEY_INVALID") || codes.has("AUTH_INVALID"))
    return "Key không hợp lệ hoặc đã bị thu hồi.";
  return "Không gọi được Gemini. Mở /api/diag để xem chi tiết từng đường truyền.";
}
