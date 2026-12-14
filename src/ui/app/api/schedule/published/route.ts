import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { scheduleIssues } from "@/lib/schedule-issues";
import { datasetKey } from "@/lib/incident";
import { fetchDataset } from "@/lib/repository";
import { query } from "@/lib/db";
import type { PublishedSchedule, SolveSession } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface PublishedRow {
  ma_pa: number;
  ghi_chu: string | null;
  ma_lich: number | null;
  ma_mon: string;
  ma_phong: string;
  ma_khung: number;
  ma_sv: string | null;
}

/**
 * Lịch thi đang công bố. CHỈ GIÁO VỤ: response chứa bảng phân bổ sinh viên vào
 * ca thi (`registrations`, tức mã sinh viên + ca của họ). Sinh viên xem lịch của
 * mình qua `/api/student/[maSv]/schedule` (tự giới hạn trong chính mình).
 */
export async function GET() {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  try {
    const rows = await query<PublishedRow>(
      `SELECT p.ma_pa, p.ghi_chu, l.ma_lich, l.ma_mon, l.ma_phong, l.ma_khung,
              d.ma_sv
         FROM phuong_an p
         LEFT JOIN lich_thi l ON l.ma_pa = p.ma_pa
         LEFT JOIN dang_ky_thi d ON d.ma_lich = l.ma_lich
        WHERE p.trang_thai = 'DA_CONG_BO'
        ORDER BY l.ma_lich, d.ma_sv`,
      [],
      "master",
    );
    const plan = rows[0];
    if (!plan) return NextResponse.json(null);

    // Lịch cũ có thể chưa lưu mã kiểm tra dữ liệu. Vẫn kiểm tra từng ca.
    const fingerprint = plan.ghi_chu?.match(/^draft:[0-9]+:([a-f0-9]{64})$/)?.[1];
    const [issues, inputsChanged] = await Promise.all([
      scheduleIssues(plan.ma_pa),
      fingerprint ? fetchDataset("master").then((data) => datasetKey(data) !== fingerprint) : false,
    ]);
    const sessions = new Map<number, SolveSession>();
    const registrations: PublishedSchedule["registrations"] = [];
    for (const row of rows) {
      if (row.ma_lich === null) continue;
      if (!sessions.has(row.ma_lich)) {
        sessions.set(row.ma_lich, {
          maLich: row.ma_lich,
          maMon: row.ma_mon,
          maPhong: row.ma_phong,
          maKhung: row.ma_khung,
        });
      }
      if (row.ma_sv !== null) {
        registrations.push({
          maSv: row.ma_sv,
          maLich: row.ma_lich,
        });
      }
    }
    return NextResponse.json({
      maPa: plan.ma_pa,
      issues,
      inputsChanged,
      sessions: [...sessions.values()],
      registrations,
    } satisfies PublishedSchedule);
  } catch {
    return NextResponse.json({ error: "Không đọc được lịch thi đang công bố." }, { status: 503 });
  }
}
