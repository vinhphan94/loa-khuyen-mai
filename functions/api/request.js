import { getSbConfig, sbFetch } from "./_sb.js";

export async function onRequestPost(context) {
  const headers = { "Content-Type": "application/json" };
  try {
    const body = await context.request.json();
    const storeCode = String(body.storeCode || "").trim();
    const fullName = String(body.fullName || "").trim();
    const ttsName = String(body.ttsName || "").trim() || fullName;
    const requesterNote = String(body.requesterNote || "").trim();

    if (!storeCode || !fullName) {
      return new Response(
        JSON.stringify({ error: "Vui lòng nhập đầy đủ Mã kho và Tên siêu thị!" }),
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

    // Kiểm tra xem mã kho đã có trong danh sách chính thức chưa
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

    // Kiểm tra xem đã có yêu cầu đang chờ duyệt cho mã kho này chưa
    const pendingRows = await sbFetch(
      context.env,
      `bhx_store_requests?store_code=eq.${encodeURIComponent(storeCode)}&status=eq.pending&select=id`
    ).catch(() => []);

    if (pendingRows && pendingRows.length > 0) {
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
