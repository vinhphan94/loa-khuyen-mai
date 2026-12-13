export async function onRequestPost(context) {
  try {
    const { campaignName, campaignHint, storeName, products } = await context.request.json();
    const apiKey = context.env.GEMINI_API_KEY;
    if (!apiKey) {
      return new Response(JSON.stringify({ error: "Chưa cấu hình GEMINI_API_KEY trên Cloudflare" }), { status: 500 });
    }

    const productLines = products
      .map((p, idx) => {
        const orig = p.orig ? ` | Giá gốc: ${p.orig}` : "";
        return `${idx + 1}. Sản phẩm: ${p.name}${orig} | Giá giảm/Ưu đãi: ${p.sale}`;
      })
      .join("\n");

    const prompt = `Bạn là MC chuyên thu âm loa khuyến mãi cho hệ thống siêu thị Bách Hóa Xanh. Hãy viết một kịch bản đọc loa thật sôi nổi, vui tươi, hấp dẫn và cuốn hút khách hàng.

Thông tin chương trình:
- Tên siêu thị: ${storeName || "Bách Hóa Xanh"}
- Chương trình khuyến mãi: ${campaignName}
- Bối cảnh/Thông điệp chính: ${campaignHint}

Danh sách sản phẩm áp dụng:
${productLines}

Yêu cầu bắt buộc để tối ưu cho AI Text-to-Speech đọc tiếng Việt chuẩn nhất:
1. Mở đầu chào mừng thật hào hứng gắn với tên siêu thị "${storeName || "Bách Hóa Xanh"}" và tên chương trình "${campaignName}".
2. Đổi TOÀN BỘ đơn vị và ký hiệu tiền sang chữ tiếng Việt dễ đọc (ví dụ: 800Gr -> 800 gam, 1L -> 1 lít, 5Kg -> 5 ký, 800ml -> 800 mi-li-lít, 65000 hoặc 65.000đ hoặc 65k -> 65 nghìn đồng).
3. Viết đa dạng câu dẫn cho từng sản phẩm (không lặp lại một khuôn mẫu nhàm chán), chèn dấu ba chấm (...) ngay trước mức giá giảm sốc để tạo nhịp dừng gây chú ý, và viết IN HOA các cụm từ ăn tiền như GIẢM SỐC, MUA 1 TẶNG 1, MUA 2 TẶNG 2, MUA 5 TẶNG 5, DUY NHẤT HÔM NAY.
4. Kết thúc bằng lời mời gọi khách hàng ghé mua sắm thật thân thiện, nhiệt tình.
5. Chỉ trả về đúng nội dung kịch bản để đọc, tuyệt đối không viết lời giải thích hay tiêu đề thừa.`;

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      }
    );

    const data = await res.json();
    if (!res.ok) {
      return new Response(JSON.stringify({ error: data.error?.message || "Lỗi gọi AI gợi ý kịch bản" }), { status: res.status });
    }

    const script = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
    return new Response(JSON.stringify({ script: script.trim() }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
}
