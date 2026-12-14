import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { fetchStudentExams, findStudent } from "@/lib/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Lịch thi cá nhân của một sinh viên: chỉ các ca trong phương án ĐÃ CÔNG BỐ.
 *
 * Quyền: sinh viên chỉ xem được lịch CỦA CHÍNH MÌNH; giáo vụ xem được của bất kỳ
 * ai (phục vụ đối chiếu khi sinh viên khiếu nại).
 *
 * Không trả `email`, `ngaySinh`, `gioiTinh`: trang lịch thi không cần, và một ca
 * thi chỉ cần mã + họ tên + lớp là đủ để đối chiếu.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ maSv: string }> },
) {
  const auth = await requireRole("giaovu", "sinhvien");
  if (!auth.ok) return auth.response;

  const { maSv: raw } = await params;
  const maSv = decodeURIComponent(raw ?? "").trim().toUpperCase();

  if (!maSv) {
    return NextResponse.json({ error: "Thiếu mã sinh viên." }, { status: 400 });
  }

  if (auth.user.role === "sinhvien" && auth.user.maSv?.toUpperCase() !== maSv) {
    return NextResponse.json(
      { error: "Chỉ xem được lịch thi của chính mình." },
      { status: 403 },
    );
  }

  try {
    const [student, exams] = await Promise.all([findStudent(maSv), fetchStudentExams(maSv)]);

    if (!student) {
      return NextResponse.json(
        { error: "Mã sinh viên không tồn tại trong hệ thống." },
        { status: 404 },
      );
    }

    const { email: _email, ngaySinh: _ngaySinh, gioiTinh: _gioiTinh, ...profile } = student;

    return NextResponse.json({
      student: profile,
      exams,
      published: exams.length > 0,
      fetchedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[api:student-schedule] Không đọc được lịch thi từ cơ sở dữ liệu.", err);
    return NextResponse.json(
      { error: "Không đọc được lịch thi từ cơ sở dữ liệu." },
      { status: 503 },
    );
  }
}

