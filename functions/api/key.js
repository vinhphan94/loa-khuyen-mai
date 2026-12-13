export async function onRequestPost(context) {
  try {
    const { pin } = await context.request.json();
    const apiKey = context.env.GEMINI_API_KEY;
    const expectedPin = (context.env.APP_PIN || "bhx2026").trim();

    if (!apiKey) {
      return new Response(JSON.stringify({ error: "Chưa cấu hình GEMINI_API_KEY trên Cloudflare" }), { status: 500 });
    }
    if (!pin || pin.trim().toLowerCase() !== expectedPin.toLowerCase()) {
      return new Response(JSON.stringify({ error: "Sai mật khẩu nội bộ! Hãy nhập đúng mã được cấp (mặc định: bhx2026)." }), { status: 401 });
    }

    return new Response(JSON.stringify({ apiKey }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
}
