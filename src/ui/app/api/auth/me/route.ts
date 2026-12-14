import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Người dùng của phiên hiện tại.
 *
 * Client dùng route này khi tải trang thay vì tin `user` trong localStorage:
 * nguồn sự thật duy nhất là cookie HttpOnly (client không đọc/sửa được).
 */
export async function GET() {
  const user = await currentUser();
  return NextResponse.json({ user });
}
