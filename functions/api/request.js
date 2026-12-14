import { getSbConfig, sbFetch } from "./_sb.js";

export async function onRequestPost(context) {
  const headers = { "Content-Type": "application/json" };
  try {
    const body = await context.request.json();
    const storeCode = String(body.storeCode || "").trim().slice(0, 20);
    const fullName = String(body.fullName || "").trim().slice(0, 150);
    const ttsName = (String(body.ttsName || "").trim() || fullName).slice(0, 150);
    const requesterNote = String(body.requesterNote || "").trim().slice(0, 150);

    if (!storeCode || !fullName) {
      return new Response(
        JSON.stringify({ error: "Vui lòng nhập đầy đủ Mã kho và Tên siêu thị!" }),
        { status: 400, headers }
      );
    }

    if (!/^[a-zA-Z0-9_-]{2,20}$/.test(storeCode)) {
      return new Response(
        JSON.stringify({ error: "Mã kho chỉ được chứa chữ cái, số hoặc dấu gạch ngang (2-20 ký tự)." }),
        { status: 400, headers }
      );
    }

    const sb = getSbConfig(context.env);
    if (!sb.ready) {
      return new Response(
        JSON.stringify({ error: "Hệ thống chưa kết nối Supabase." }),
        { status: 500, headers }
      );
    }

    // Giới hạn tối đa 25 thư đang chờ duyệt để chống spam làm đầy hộp thư
    const allPending = await sbFetch(
      context.env,
      "bhx_store_requests?status=eq.pending&select=id,store_code"
    ).catch(() => []);

    if (Array.isArray(allPending) && allPending.length >= 25) {
      return new Response(
        JSON.stringify({ error: "Hộp thư yêu cầu hiện đang đầy. Vui lòng liên hệ trực tiếp user 101455 - Phan Thanh Vinh." }),
        { status: 429, headers }
      );
    }

    const existing = await sbFetch(
      context.env,
      `bhx_stores?store_code=eq.${encodeURIComponent(storeCode)}&select=store_code,full_name,is_active`
    ).catch(() => []);

    if (existing && existing.length > 0) {
      const st = existing[0];
      if (st.is_active === false) {
        return new Response(
          JSON.stringify({
            error: `Mã kho "${storeCode}" (${st.full_name}) đã có trên hệ thống nhưng đang tạm khóa. Vui lòng liên hệ user 101455 - Phan Thanh Vinh.`
          }),
          { status: 400, headers }
        );
      }
      return new Response(
        JSON.stringify({
          error: `Mã kho "${storeCode}" (${st.full_name}) đã được kích hoạt sẵn rồi! Bạn hãy nhập mã kho ở khung xác minh phía trên để dùng ngay.`
        }),
        { status: 400, headers }
      );
    }

    const alreadyPending = (allPending || []).some(r => r.store_code === storeCode);
    if (alreadyPending) {
      return new Response(
        JSON.stringify({
          ok: true,
          message: `Yêu cầu cấp quyền cho mã kho "${storeCode}" đã được gửi trước đó và đang chờ Admin duyệt!`
        }),
        { headers }
      );
    }

    await sbFetch(context.env, "bhx_store_requests", {
      method: "POST",
      body: JSON.stringify({
        store_code: storeCode,
        full_name: fullName,
        tts_name: ttsName,
        requester_note: requesterNote,
        status: "pending"
      })
    });

    return new Response(
      JSON.stringify({
        ok: true,
        message: `Đã gửi yêu cầu cấp quyền cho mã kho ${storeCode} (${fullName}) thành công! Vui lòng chờ Admin duyệt.`
      }),
      { headers }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500, headers });
  }
}
