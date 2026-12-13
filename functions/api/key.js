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

// Lấy toàn bộ API Key (hỗ trợ cả định dạng AQ. mới lẫn AIza...)
function getAvailableApiKeys(env) {
  const rawList = [];
  if (env.GEMINI_API_KEY) rawList.push(env.GEMINI_API_KEY);
  for (let i = 2; i <= 10; i++) {
    if (env[`GEMINI_API_KEY_${i}`]) {
      rawList.push(env[`GEMINI_API_KEY_${i}`]);
    }
  }
  const keys = rawList
    .join(",")
    .split(/[\s,;]+/)
    .map(k => k.replace(/^["']+|["']+$/g, "").trim())
    .filter(k => (k.startsWith("AQ.") || k.startsWith("AIza")) && k.length >= 20);
  return [...new Set(keys)];
}

// Xáo trộn ngẫu nhiên thứ tự key để chia tải đều giữa các siêu thị
function shuffleKeys(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export async function onRequestPost(context) {
  try {
    const { storeCode } = await context.request.json();
    const apiKeys = getAvailableApiKeys(context.env);

    if (!apiKeys.length) {
      return new Response(
        JSON.stringify({
          error: "Không tìm thấy API Key hợp lệ trên Cloudflare. Hãy kiểm tra biến GEMINI_API_KEY và bấm Retry deployment."
        }),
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

    const balancedKeys = shuffleKeys(apiKeys);

    return new Response(
      JSON.stringify({
        apiKey: balancedKeys[0],
        apiKeys: balancedKeys,
        totalKeys: balancedKeys.length,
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
