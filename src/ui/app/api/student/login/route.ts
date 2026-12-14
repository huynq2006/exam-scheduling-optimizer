import { NextResponse } from "next/server";
import { handleLoginRequest } from "@/lib/login-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ALIAS TƯƠNG THÍCH NGƯỢC của `/api/auth/login`.
 *
 * Giữ lại cho các script/curl và bản client cũ đang gọi `/api/student/login`
 * với body `{ maSv, password }`. Logic y hệt endpoint chính: xác thực, đặt
 * cookie phiên HttpOnly, áp dụng rate-limit.
 *
 * Tương thích ngược ở mức phản hồi: ngoài `{user}` còn trả `{student}` (hình
 * dạng cũ: maSv, hoTen, lop, khoa, khoaHoc, email) để client cũ không phải sửa.
 *
 * Khác trước đây: KHÔNG còn trả dữ liệu khi chưa xác thực, và mã không tồn tại
 * / sai mật khẩu trả cùng một thông báo (401) để không dò được danh sách MSSV.
 *
 * Code mới nên dùng `/api/auth/login`.
 */
export async function POST(request: Request) {
  return handleLoginRequest(request, { includeLegacyStudent: true });
}

export function GET() {
  return NextResponse.json(
    { error: "Chỉ nhận POST. Code mới nên dùng /api/auth/login." },
    { status: 405 },
  );
}

