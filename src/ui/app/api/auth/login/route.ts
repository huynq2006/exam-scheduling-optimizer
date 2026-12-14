import { NextResponse } from "next/server";
import { handleLoginRequest } from "@/lib/login-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Đăng nhập duy nhất cho cả hai vai trò.
 *
 * Body: `{ username, password }` — với sinh viên thì `username` là MSSV.
 * Thành công: set cookie HttpOnly `exam_session` (chữ ký HMAC) + trả `{ user }`.
 *
 * Mật khẩu giáo vụ đọc từ `GIAOVU_USERNAME` / `GIAOVU_PASSWORD` trong .env,
 * không còn nằm trong bundle client.
 */
export async function POST(request: Request) {
  return handleLoginRequest(request);
}

/** Trả 405 rõ ràng thay vì để Next.js trả trang HTML. */
export function GET() {
  return NextResponse.json({ error: "Chỉ nhận POST." }, { status: 405 });
}
