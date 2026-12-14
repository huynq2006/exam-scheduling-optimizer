import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "./server-env";
import type { Role, User } from "./types";

/**
 * Phiên đăng nhập dạng cookie có chữ ký (stateless).
 *
 * Định dạng: `base64url(payload JSON).base64url(HMAC-SHA256)`.
 * Payload chứa thông tin hiển thị của người dùng + `exp`, KHÔNG chứa mật khẩu.
 *
 * Vì sao không dùng JWT: dự án không có dependency nào cho việc này và nhu cầu
 * chỉ là "một cookie không thể sửa được". HMAC-SHA256 của `node:crypto` là đủ,
 * không thêm gói, không phải quản lý khoá ngoài.
 *
 * Module này thuần (không phụ thuộc next/headers) để test được trực tiếp.
 */

export const SESSION_COOKIE = "exam_session";

/** 8 giờ — đủ một ca làm việc, hết hạn thì phải đăng nhập lại. */
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

/**
 * Khoá dự phòng CHỈ dùng khi chạy dev mà chưa đặt SESSION_SECRET.
 * Ở production, thiếu khoá thì ném lỗi thay vì chạy với khoá ai cũng biết.
 */
const DEV_SECRET = "dev-only-session-secret-do-not-use-in-production";

let warnedAboutDevSecret = false;

export interface SessionPayload extends User {
  /** Issued at (giây, epoch) */
  iat: number;
  /** Expires at (giây, epoch) */
  exp: number;
}

function secret(): string {
  const value = env("SESSION_SECRET");
  if (value && value.length >= 16) return value;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Thiếu SESSION_SECRET (tối thiểu 16 ký tự) trong .env — không thể ký phiên đăng nhập.",
    );
  }
  if (!warnedAboutDevSecret) {
    warnedAboutDevSecret = true;
    console.warn(
      "[auth] Chưa đặt SESSION_SECRET — đang dùng khoá chỉ dành cho dev. " +
        "Đặt biến này trong .env trước khi triển khai.",
    );
  }
  return DEV_SECRET;
}

function sign(body: string): Buffer {
  return createHmac("sha256", secret()).update(body).digest();
}

export function signSession(user: User, ttlSeconds: number = SESSION_TTL_SECONDS): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = { ...user, iat: now, exp: now + ttlSeconds };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${sign(body).toString("base64url")}`;
}

/** Trả `null` với mọi trường hợp không hợp lệ: thiếu, sai chữ ký, sai định dạng, hết hạn. */
export function verifySession(token: string | undefined | null): SessionPayload | null {
  if (!token) return null;

  const dot = token.lastIndexOf(".");
  if (dot <= 0 || dot === token.length - 1) return null;

  const body = token.slice(0, dot);
  const signature = Buffer.from(token.slice(dot + 1), "base64url");
  const expected = sign(body);
  if (signature.length !== expected.length) return null;
  if (!timingSafeEqual(signature, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.exp !== "number" || parsed.exp * 1000 <= Date.now()) return null;
    if (parsed.role !== "giaovu" && parsed.role !== "sinhvien") return null;
    if (typeof parsed.username !== "string" || !parsed.username) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Bỏ `iat`/`exp` để trả về đúng hình dạng `User` cho client. */
export function toUser(payload: SessionPayload): User {
  return {
    username: payload.username,
    name: payload.name,
    dept: payload.dept,
    email: payload.email,
    role: payload.role,
    ...(payload.role === "sinhvien"
      ? {
          maSv: payload.maSv,
          lop: payload.lop,
          khoa: payload.khoa,
          khoaHoc: payload.khoaHoc,
        }
      : {}),
  };
}

/** So sánh hằng thời gian, tránh rò rỉ qua thời gian phản hồi. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function isRole(value: unknown): value is Role {
  return value === "giaovu" || value === "sinhvien";
}
