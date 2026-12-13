// =========================================================================
// DANH SÁCH MÃ KHO SIÊU THỊ ĐƯỢC PHÉP SỬ DỤNG HỆ THỐNG
// Muốn thêm siêu thị mới: copy 1 khối bên dưới, đổi Mã kho và Tên siêu thị
// =========================================================================
const DANH_SACH_KHO = {
  "30397": {
    fullName: "BHX_CTH_PHI - Chợ Hòa Mỹ",
    ttsName: "Bách Hóa Xanh Chợ Hòa Mỹ"
  },
  "4972": {
    fullName: "BHX_HGI_PHI - Mỹ Quới (Vòng xoay Cây Dương)",
    ttsName: "Bách Hóa Xanh Mỹ Quới"
  }
  // Ví dụ thêm kho mới (bỏ dấu // ở đầu các dòng dưới để dùng):
  // ,"12345": {
  //   fullName: "BHX_CTH_XXX - Tên Siêu Thị Mới",
  //   ttsName: "Bách Hóa Xanh Tên Siêu Thị Mới"
  // }
};

export async function onRequestPost(context) {
  try {
    const { storeCode } = await context.request.json();
    const apiKey = context.env.GEMINI_API_KEY;

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "Chưa cấu hình GEMINI_API_KEY trên Cloudflare" }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    const code = String(storeCode || "").trim();
    if (!code) {
      return new Response(
        JSON.stringify({ error: "Vui lòng nhập Mã kho siêu thị của bạn!" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    const storeInfo = DANH_SACH_KHO[code];
    if (!storeInfo) {
      return new Response(
        JSON.stringify({
          error: `Mã kho "${code}" chưa được cấp quyền hoặc không tồn tại. Vui lòng liên hệ user 101455 - Phan Thanh Vinh để được hỗ trợ.`
        }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        apiKey,
        storeCode: code,
        fullName: storeInfo.fullName,
        ttsName: storeInfo.ttsName
      }),
      { headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err.message }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
