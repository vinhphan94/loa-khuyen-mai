// relay/proxy.mjs
// Proxy nhỏ (0 thư viện) để đưa lời gọi Gemini ra khỏi vùng bị Google chặn.
// Chạy ở: Cloud Run asia-southeast1 (Singapore), VPS Singapore/HK/US, Fly.io, Render…
//
//   PORT=8080 node proxy.mjs
//
// Sau đó đặt trên Cloudflare Pages:  GEMINI_RELAY_URL = https://<địa-chỉ-proxy>
//
// Nguyên tắc: chỉ cho đi qua đúng các đường /v1beta/... của generativelanguage.
// Không log key, không cache nội dung.

import http from "node:http";

const PORT = Number(process.env.PORT || 8080);
const UPSTREAM = "https://generativelanguage.googleapis.com";
const ALLOWED_PREFIX = ["/v1beta/", "/v1/"];
const MAX_BODY = 8 * 1024 * 1024; // 8MB, đủ cho TTS dài

const server = http.createServer(async (req, res) => {
  const startedAt = Date.now();

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    return res.end();
  }

  const url = new URL(req.url, "http://localhost");
  if (!ALLOWED_PREFIX.some((p) => url.pathname.startsWith(p))) {
    res.writeHead(404, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "Chỉ nhận đường dẫn /v1beta/... " }));
  }

  try {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) {
        res.writeHead(413, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "Body quá lớn" }));
      }
      chunks.push(c);
    }
    const body = chunks.length ? Buffer.concat(chunks) : undefined;

    const upstream = await fetch(UPSTREAM + url.pathname + url.search, {
      method: req.method,
      headers: { "Content-Type": "application/json" },
      body,
    });

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, {
      "Content-Type": upstream.headers.get("content-type") || "application/json",
      "Access-Control-Allow-Origin": "*",
      "Content-Length": buf.length,
      "X-Relay-Ms": String(Date.now() - startedAt),
    });
    res.end(buf);
  } catch (err) {
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: `Relay lỗi: ${err.message}` }));
  }
});

server.listen(PORT, () => {
  console.log(`Gemini relay nghe cổng ${PORT}`);
});
