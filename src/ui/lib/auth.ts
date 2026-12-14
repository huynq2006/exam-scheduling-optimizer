import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { findStudent } from "./repository";
import { env } from "./server-env";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  safeEqual,
  signSession,
  toUser,
  verifySession,
} from "./session";
import type { Role, User } from "./types";

/**
 * Xác thực & phân quyền phía server.
 *
 * Nguyên tắc: quyền được kiểm tra trong từng route handler đã chạy ở Node
 * runtime (chữ ký HMAC được verify thật). `middleware.ts` chỉ là lớp chặn sớm
 * dựa trên sự hiện diện của cookie.
 */

export const UNAUTHORIZED = "Chưa đăng nhập.";
export const FORBIDDEN = "Tài khoản không có quyền thực hiện thao tác này.";

export type AuthResult =
  | { ok: true; user: User }
  | { ok: false; response: NextResponse };

/** Người dùng của request hiện tại, `null` nếu chưa đăng nhập/hết hạn. */
export async function currentUser(): Promise<User | null> {
  const store = await cookies();
  const payload = verifySession(store.get(SESSION_COOKIE)?.value);
  return payload ? toUser(payload) : null;
}

/**
 * Bắt buộc đã đăng nhập, và (nếu có truyền) thuộc một trong các vai trò cho phép.
 *
 * Dùng ở đầu mỗi route handler:
 *   const auth = await requireRole("giaovu");
 *   if (!auth.ok) return auth.response;
 */
export async function requireRole(...allowed: Role[]): Promise<AuthResult> {
  const user = await currentUser();
  if (!user) {
    return { ok: false, response: NextResponse.json({ error: UNAUTHORIZED }, { status: 401 }) };
  }
  if (allowed.length > 0 && !allowed.includes(user.role)) {
    return { ok: false, response: NextResponse.json({ error: FORBIDDEN }, { status: 403 }) };
  }
  return { ok: true, user };
}

/**
 * Cookie chỉ nên đánh dấu `Secure` khi request thật sự đi qua HTTPS.
 *
 * `NODE_ENV=production` chưa đủ căn cứ: `npm run build && npm start` phục vụ
 * http://localhost, và nếu gắn `Secure` thì trình duyệt sẽ không gửi cookie →
 * đăng nhập xong vẫn bị 401. Khi chạy sau reverse proxy (nginx, Vercel,
 * Cloudflare) header `x-forwarded-proto` cho biết giao thức thật.
 */
export function isSecureRequest(request: Request): boolean {
  const forwarded = request.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0].trim().toLowerCase() === "https";
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

/** Gắn cookie phiên vào response đăng nhập. */
export function withSessionCookie(
  response: NextResponse,
  user: User,
  options: { secure?: boolean } = {},
): NextResponse {
  response.cookies.set({
    name: SESSION_COOKIE,
    value: signSession(user),
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: options.secure ?? process.env.NODE_ENV === "production",
    maxAge: SESSION_TTL_SECONDS,
  });
  return response;
}

export function clearSessionCookie(
  response: NextResponse,
  options: { secure?: boolean } = {},
): NextResponse {
  response.cookies.set({
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: options.secure ?? process.env.NODE_ENV === "production",
    maxAge: 0,
  });
  return response;
}

/* ------------------------------------------------------------------ */
/* Tài khoản giáo vụ                                                    */
/*                                                                      */
/* Trước đây username/mật khẩu nằm trong `lib/data.ts` (bundle client). */
/* Giờ chỉ đọc từ biến môi trường phía server, không bao giờ xuống       */
/* trình duyệt. Giá trị mặc định giữ nguyên `giaovu/giaovu` cho môi      */
/* trường đồ án; production PHẢI đặt GIAOVU_PASSWORD trong .env.        */
/* ------------------------------------------------------------------ */

export function staffUser(): User {
  return {
    username: env("GIAOVU_USERNAME") ?? "giaovu",
    name: env("GIAOVU_NAME") ?? "Nguyễn Thị Mai",
    dept: env("GIAOVU_DEPT") ?? "Phòng Đào tạo",
    email: env("GIAOVU_EMAIL") ?? "ntmai@university.edu.vn",
    role: "giaovu",
  };
}

export function isStaffUsername(username: string): boolean {
  return safeEqual(username.trim().toLowerCase(), staffUser().username.toLowerCase());
}

export function checkStaffCredentials(username: string, password: string): boolean {
  // Tính cả hai phép so sánh trước khi kết hợp, để không lộ "username đúng hay
  // sai" qua việc dừng sớm.
  const userOk = isStaffUsername(username);
  const passOk = safeEqual(password, env("GIAOVU_PASSWORD") ?? "giaovu");
  return userOk && passOk;
}

/* ------------------------------------------------------------------ */
/* Đăng nhập sinh viên                                                  */
/* ------------------------------------------------------------------ */

export type StudentLoginResult =
  | { ok: true; user: User }
  | { ok: false; status: number; message: string };

/**
 * Quy ước giữ nguyên: mật khẩu = MSSV (để sinh viên không phải nhớ thêm gì).
 * Đây KHÔNG phải cơ chế xác thực mạnh; xem mục "Hạn chế đã biết" trong docs.
 *
 * Mã không tồn tại và sai mật khẩu trả CÙNG một thông báo, tránh dò mã sinh viên.
 */
export async function loginStudent(rawMaSv: unknown, rawPassword: unknown): Promise<StudentLoginResult> {
  const maSv = String(rawMaSv ?? "").trim().toUpperCase();
  const password = String(rawPassword ?? "").trim();

  if (!maSv || !password) {
    return { ok: false, status: 400, message: "Vui lòng nhập đầy đủ mã sinh viên và mật khẩu." };
  }

  const wrong: StudentLoginResult = {
    ok: false,
    status: 401,
    message: "Sai mã sinh viên hoặc mật khẩu.",
  };

  // So không phân biệt hoa/thường: gõ "sv20210003" ở cả hai ô vẫn phải vào được.
  if (!safeEqual(password.toUpperCase(), maSv)) return wrong;

  try {
    const student = await findStudent(maSv);
    if (!student) return wrong;

    const user: User = {
      username: student.maSv,
      name: student.hoTen,
      dept: `Lớp ${student.lop} · ${student.khoa}`,
      email: student.email,
      role: "sinhvien",
      maSv: student.maSv,
      lop: student.lop,
      khoa: student.khoa,
      khoaHoc: student.khoaHoc,
    };
    return { ok: true, user };
  } catch (err) {
    console.error("[auth] Không tra được sinh viên trong MySQL.", err);
    return { ok: false, status: 503, message: "Không tra được cơ sở dữ liệu." };
  }
}
