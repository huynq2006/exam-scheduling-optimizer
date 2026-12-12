import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import type { PublishedSchedule, SolveSession } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface PublishedRow {
  ma_pa: number;
  ma_lich: number | null;
  ma_mon: string;
  ma_phong: string;
  ma_khung: number;
  ma_sv: string | null;
}

export async function GET() {
  try {
    const rows = await query<PublishedRow>(
      `SELECT p.ma_pa, l.ma_lich, l.ma_mon, l.ma_phong, l.ma_khung,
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
      sessions: [...sessions.values()],
      registrations,
    } satisfies PublishedSchedule);
  } catch {
    return NextResponse.json({ error: "Không đọc được lịch thi đang công bố." }, { status: 503 });
  }
}
