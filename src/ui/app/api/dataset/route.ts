import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { fetchDataset, fetchStudentCount } from "@/lib/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Dữ liệu đầu vào cho các trang nghiệp vụ (học phần, phòng, khung giờ, đăng ký).
 *
 * CHỈ GIÁO VỤ. Trước đây ai gọi URL này cũng nhận được toàn bộ danh sách sinh
 * viên (họ tên, ngày sinh, email, lớp) — đó là rò rỉ dữ liệu cá nhân. Các trang
 * chỉ cần SỐ LƯỢNG sinh viên, nên route trả `studentCount`; cần chi tiết thì
 * dùng `/api/students` (có lọc + giới hạn số dòng).
 *
 * "Trung thực về dữ liệu" vẫn cần `students` để tính khoá dữ liệu (`datasetKey`),
 * nhưng việc đó diễn ra phía server trong /api/solve, không đi qua route này.
 */
export async function GET() {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  try {
    const [dataset, studentCount] = await Promise.all([
      fetchDataset("master"),
      fetchStudentCount("master"),
    ]);
    const { students: _students, ...rest } = dataset;
    return NextResponse.json({
      ...rest,
      studentCount,
      source: "mysql",
      fetchedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[api:dataset] Không đọc được dữ liệu từ MySQL.", err);
    return NextResponse.json({ error: "Không đọc được dữ liệu từ MySQL." }, { status: 503 });
  }
}

