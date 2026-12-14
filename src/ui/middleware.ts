import { NextResponse, type NextRequest } from "next/server";

/**
 * Lớp chặn sớm ở biên (Edge runtime).
 *
 * NHIỆM VỤ: chặn request chưa đăng nhập trước khi vào route handler / trang, và
 * điều hướng người dùng về đúng khu vực của vai trò mình.
 *
 * GIỚI HẠN: Edge runtime không có `node:crypto`, nên ở đây CHỈ đọc `role`/`exp`
 * từ payload (chưa verify chữ ký). Quyết định phân quyền thật nằm trong từng
 * route handler qua `requireRole()` (Node runtime, verify HMAC thật). Nếu ai đó
 * sửa cookie để `exp` xa hơn thì middleware cho qua, nhưng route handler vẫn trả
 * 401 vì chữ ký sai. Không có dữ liệu nào được trả về nếu thiếu cookie hợp lệ.
 */

const SESSION_COOKIE = "exam_session";

/** API công khai: đăng nhập và các thông tin cần để dựng phiên. */
const PUBLIC_API = new Set([
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/me",
  "/api/student/login",
]);

/** Trang chỉ dành cho sinh viên; sinh viên mở trang khác sẽ bị đưa về đây. */
const STUDENT_PAGES = ["/my-exams", "/my-exam-rooms"];

const HOME_BY_ROLE: Record<string, string> = {
  giaovu: "/overview",
  sinhvien: "/my-exams",
};

interface PeekedSession {
  role?: string;
  exp?: number;
}

/** Đọc payload KHÔNG verify chữ ký — chỉ dùng để quyết định điều hướng. */
function peekSession(token: string | undefined): PeekedSession | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  try {
    const body = token.slice(0, dot).replace(/-/g, "+").replace(/_/g, "/");
    const padded = body.padEnd(body.length + ((4 - (body.length % 4)) % 4), "=");
    return JSON.parse(atob(padded)) as PeekedSession;
  } catch {
    return null;
  }
}

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const session = peekSession(request.cookies.get(SESSION_COOKIE)?.value);
  const authenticated =
    !!session && typeof session.exp === "number" && session.exp * 1000 > Date.now();

  // --- Tầng API -----------------------------------------------------
  if (pathname.startsWith("/api/")) {
    if (PUBLIC_API.has(pathname)) return NextResponse.next();
    if (!authenticated) {
      return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
    }
    return NextResponse.next();
  }

  // --- Tầng trang ----------------------------------------------------
  if (pathname === "/login") {
    if (authenticated) {
      const home = HOME_BY_ROLE[session?.role ?? ""] ?? "/overview";
      return NextResponse.redirect(new URL(home, request.url));
    }
    return NextResponse.next();
  }

  if (!authenticated) {
    const url = new URL("/login", request.url);
    if (pathname !== "/") url.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(url);
  }

  // Sinh viên không vào khu vực nghiệp vụ của giáo vụ (và ngược lại thì để
  // AppShell điều hướng, vì danh sách trang của giáo vụ dài và hay đổi).
  if (session?.role === "sinhvien") {
    const allowed = STUDENT_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
    if (!allowed) return NextResponse.redirect(new URL("/my-exams", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Bỏ qua tài nguyên tĩnh của Next.js và các file có đuôi tĩnh.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|css|js|txt|map|woff2?)$).*)",
  ],
};
