import { NextResponse } from "next/server";
import { clearSessionCookie, isSecureRequest } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Đăng xuất: xoá cookie phiên. Gọi được cả khi cookie đã hết hạn. */
export async function POST(request: Request) {
  return clearSessionCookie(NextResponse.json({ ok: true }), {
    secure: isSecureRequest(request),
  });
}
