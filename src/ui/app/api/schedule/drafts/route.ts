import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { approveDraft, ScheduleConflictError } from "@/lib/schedule-persistence";

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (id !== null) {
    if (!/^[1-9][0-9]*$/.test(id)) return NextResponse.json({error:"Mã phương án sai."},{status:400});
    const sessions = await query(`SELECT l.ma_lich AS id,l.ma_mon AS subject,l.ma_phong AS room,
        k.ngay_thi AS day,k.gio_bat_dau AS start,k.gio_ket_thuc AS finish,COUNT(*) AS total
      FROM lich_thi l JOIN phuong_an p USING(ma_pa) JOIN dang_ky_thi d USING(ma_lich)
      JOIN khung_gio k USING(ma_khung) WHERE p.ma_pa=? AND p.trang_thai='CHO_DUYET'
      GROUP BY l.ma_lich,l.ma_mon,l.ma_phong,k.ngay_thi,k.gio_bat_dau,k.gio_ket_thuc
      ORDER BY k.ngay_thi,k.gio_bat_dau,l.ma_phong`,[Number(id)],"master");
    return NextResponse.json(sessions);
  }
  const rows = await query(`WITH seats AS (
    SELECT l.ma_pa,l.ma_mon,l.ma_khung,l.ma_phong,d.ma_sv,k.ngay_thi
    FROM lich_thi l JOIN dang_ky_thi d USING(ma_lich) JOIN khung_gio k USING(ma_khung)
  ), active AS (SELECT s.* FROM seats s JOIN phuong_an p USING(ma_pa) WHERE p.cong_bo=1)
  SELECT p.ma_pa AS id, CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(p.ghi_chu,':',2),':',-1) AS UNSIGNED) AS base,COUNT(*) AS total,COUNT(DISTINCT s.ma_phong) AS rooms,
    SUM(IF(a.ngay_thi<>s.ngay_thi,1,0)) AS days,
    SUM(IF(a.ngay_thi=s.ngay_thi AND a.ma_khung<>s.ma_khung,1,0)) AS times,
    SUM(IF(a.ma_khung=s.ma_khung AND a.ma_phong<>s.ma_phong,1,0)) AS roomsOnly
    FROM phuong_an p JOIN seats s USING(ma_pa)
    LEFT JOIN active a ON a.ma_sv=s.ma_sv AND a.ma_mon=s.ma_mon
    WHERE p.trang_thai='CHO_DUYET' AND p.ghi_chu LIKE 'draft:%'
    GROUP BY p.ma_pa ORDER BY p.ma_pa DESC`, [], "master");
  return NextResponse.json(rows);
}

export async function POST(req: Request) {
  try {
    const {id} = await req.json();
    if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({error:"Mã phương án sai."},{status:400});
    await approveDraft(id);
    return NextResponse.json({ok:true});
  } catch(e) {
    return NextResponse.json({error:(e as Error).message},{status:e instanceof ScheduleConflictError ? 409 : 500});
  }
}
