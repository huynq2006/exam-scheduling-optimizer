/**
 * Giới hạn số lần đăng nhập sai (chống dò mật khẩu / dò mã sinh viên).
 *
 * Bộ đếm nằm trong bộ nhớ tiến trình và neo vào `globalThis` để sống qua các
 * lần hot reload của Next.js dev.
 *
 * Hạn chế đã biết: nhiều instance hoặc restart sẽ reset bộ đếm. Muốn chính xác
 * tuyệt đối thì phải lưu ở Redis/DB — xem docs/he-thong-hoat-dong-va-luong-xu-ly-ngoai-le.md.
 */

/** Số lần sai tối đa trong một cửa sổ. */
export const MAX_ATTEMPTS = 10;
/** Cửa sổ đếm. */
export const WINDOW_MS = 5 * 60_000;
/** Thời gian khoá sau khi vượt ngưỡng. */
export const LOCK_MS = 15 * 60_000;

interface Entry {
  count: number;
  firstAt: number;
  lockedUntil: number;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Số giây phải chờ trước khi thử lại (0 nếu được phép). */
  retryAfterSeconds: number;
  /** Số lần còn lại trong cửa sổ hiện tại. */
  remaining: number;
}

const globalForLimiter = globalThis as unknown as {
  __loginAttempts?: Map<string, Entry>;
};

function registry(): Map<string, Entry> {
  if (!globalForLimiter.__loginAttempts) {
    globalForLimiter.__loginAttempts = new Map();
  }
  return globalForLimiter.__loginAttempts;
}

/** Ghi nhận một lần thử đăng nhập và cho biết có được tiếp tục hay không. */
export function consumeLoginAttempt(key: string, now: number = Date.now()): RateLimitResult {
  const map = registry();
  const entry = map.get(key);

  if (entry && entry.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000),
      remaining: 0,
    };
  }

  // Hết cửa sổ (hoặc chưa có) -> mở cửa sổ mới.
  if (!entry || now - entry.firstAt > WINDOW_MS) {
    map.set(key, { count: 1, firstAt: now, lockedUntil: 0 });
    return { allowed: true, retryAfterSeconds: 0, remaining: MAX_ATTEMPTS - 1 };
  }

  entry.count += 1;
  if (entry.count > MAX_ATTEMPTS) {
    entry.lockedUntil = now + LOCK_MS;
    return { allowed: false, retryAfterSeconds: Math.ceil(LOCK_MS / 1000), remaining: 0 };
  }

  return { allowed: true, retryAfterSeconds: 0, remaining: MAX_ATTEMPTS - entry.count };
}

/** Đăng nhập thành công thì xoá bộ đếm của khoá đó. */
export function resetLoginAttempts(key: string): void {
  registry().delete(key);
}

/** Chỉ dùng cho test. */
export function resetLoginLimiter(): void {
  registry().clear();
}
