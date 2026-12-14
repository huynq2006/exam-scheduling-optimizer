import { NextResponse } from "next/server";
import {
  checkStaffCredentials,
  isSecureRequest,
  isStaffUsername,
  loginStudent,
  staffUser,
  withSessionCookie,
} from "./auth";
import { consumeLoginAttempt, resetLoginAttempts } from "./rate-limit";
import type { User } from "./types";

/**
 * Xử lý đăng nhập dùng chung cho:
 *   - POST /api/auth/login          (endpoint chính)
 *   - POST /api/student/login       (alias tương thích ngược, body `{maSv, password}`)
 *
 * Nhận `{username | maSv, password}`. Trình tự: thử tài khoản giáo vụ (biến môi
 * trường) -> thử sinh viên (MySQL). Sai quá nhiều lần thì trả 429.
 */

function clientKey(request: Request, username: string): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0].trim() || request.headers.get("x-real-ip") || "local";
  return `${ip}:${username.trim().toLowerCase()}`;
}

export interface LoginOptions {
  /**
   * Trả thêm trường `student` (hình dạng cũ) cho `/api/student/login`, để script
   * và bản client trước đây vẫn đọc được `body.student` mà không phải sửa.
   * Chỉ áp dụng khi đăng nhập THÀNH CÔNG nên đây là dữ liệu của chính người đó.
   */
  includeLegacyStudent?: boolean;
}

export async function handleLoginRequest(
  request: Request,
  options: LoginOptions = {},
): Promise<NextResponse> {
  let body: { username?: unknown; maSv?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu gửi lên không hợp lệ." }, { status: 400 });
  }

  const username = String(body.username ?? body.maSv ?? "").trim();
  const password = String(body.password ?? "").trim();
  if (!username || !password) {
    return NextResponse.json(
      { error: "Vui lòng nhập đầy đủ tên đăng nhập (hoặc mã sinh viên) và mật khẩu." },
      { status: 400 },
    );
  }

  const key = clientKey(request, username);
  const limit = consumeLoginAttempt(key);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Sai quá nhiều lần. Thử lại sau ${Math.ceil(limit.retryAfterSeconds / 60)} phút.` },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  let user: User;
  if (isStaffUsername(username)) {
    if (!checkStaffCredentials(username, password)) {
      return NextResponse.json({ error: "Mật khẩu không đúng." }, { status: 401 });
    }
    user = staffUser();
  } else {
    const result = await loginStudent(username, password);
    if (!result.ok) {
      return NextResponse.json({ error: result.message }, { status: result.status });
    }
    user = result.user;
  }

  resetLoginAttempts(key);

  const legacy = options.includeLegacyStudent && user.role === "sinhvien"
    ? {
        student: {
          maSv: user.maSv,
          hoTen: user.name,
          lop: user.lop,
          khoa: user.khoa,
          khoaHoc: user.khoaHoc,
          email: user.email,
        },
      }
    : {};

  return withSessionCookie(NextResponse.json({ user, ...legacy }), user, {
    secure: isSecureRequest(request),
  });
}
