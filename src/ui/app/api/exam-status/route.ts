import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { clearStatus, fetchAllStatuses, StatusInputError, upsertStatus } from "@/lib/status";
import type { ExamStatus } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID: ExamStatus[] = ["CHUA_NOP_HOC_PHI", "CAM_THI"];

/** Toàn bộ trạng thái đang có hiệu lực. CHỈ GIÁO VỤ (kèm mã sinh viên + lý do). */
export async function GET() {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  try {
    const statuses = await fetchAllStatuses();
    return NextResponse.json({ statuses });
  } catch (err) {
    console.error("[api:exam-status] Không đọc được trạng thái dự thi.", err);
    return NextResponse.json({ error: "Không đọc được trạng thái dự thi." }, { status: 503 });
  }
}

/**
 * Đặt hoặc cập nhật trạng thái cho một sinh viên. CHỈ GIÁO VỤ.
 *
 * Người thực hiện lấy từ phiên đăng nhập, không lấy từ body (trước đây CSV import
 * nhận `nguoiImport` do client gửi nên có thể mạo danh).
 */
export async function POST(request: Request) {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  let body: {
    maSv?: string;
    maMon?: string | null;
    trangThai?: string;
    lyDo?: string | null;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Body không phải JSON hợp lệ." }, { status: 400 });
  }

  if (!body || typeof body.maSv !== "string" || (body.maMon != null && typeof body.maMon !== "string")) {
    return NextResponse.json({ error: "Kiểm tra lại mã sinh viên và mã học phần." }, { status: 400 });
  }
  const maSv = body.maSv.trim().toUpperCase();
  if (!maSv) {
    return NextResponse.json({ error: "Thiếu mã sinh viên." }, { status: 400 });
  }

  const trangThai = body.trangThai as ExamStatus;
  if (!VALID.includes(trangThai)) {
    return NextResponse.json(
      { error: `Trạng thái không hợp lệ. Chỉ nhận: ${VALID.join(", ")}.` },
      { status: 400 },
    );
  }

  const maMon = body.maMon?.trim().toUpperCase() || null;
  const lyDo = body.lyDo ? String(body.lyDo).trim().slice(0, 255) : null;

  try {
    await upsertStatus({ maSv, maMon, trangThai, lyDo }, "THU_CONG");
    return NextResponse.json({ ok: true, maSv, maMon, trangThai });
  } catch (err) {
    if (err instanceof StatusInputError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error("[api:exam-status] Không lưu được trạng thái.", err);
    return NextResponse.json(
      { error: "Không lưu được trạng thái. Vui lòng thử lại." },
      { status: 503 },
    );
  }
}

/** Bỏ đánh dấu, đưa sinh viên về trạng thái bình thường. CHỈ GIÁO VỤ. */
export async function DELETE(request: Request) {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const maSv = (url.searchParams.get("maSv") ?? "").trim().toUpperCase();
  const maMonRaw = url.searchParams.get("maMon");
  const maMon = maMonRaw ? maMonRaw.trim().toUpperCase() : null;

  if (!maSv) {
    return NextResponse.json({ error: "Thiếu mã sinh viên." }, { status: 400 });
  }

  try {
    await clearStatus(maSv, maMon);
    return NextResponse.json({ ok: true, maSv, maMon });
  } catch (err) {
    console.error("[api:exam-status] Không xoá được trạng thái.", err);
    return NextResponse.json({ error: "Không xoá được trạng thái." }, { status: 503 });
  }
}

