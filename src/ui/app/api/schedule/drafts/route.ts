import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { query } from "@/lib/db";
import { approveDraft, ScheduleConflictError } from "@/lib/schedule-persistence";

/**
 * Hàng đợi phương án chờ duyệt. CHỈ GIÁO VỤ — dữ liệu gồm mã sinh viên và toàn
 * bộ lịch thi nháp, không được lộ ra ngoài.
 */
export async function GET(req: Request) {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  try {
    return await loadDrafts(req);
  } catch (err) {
    console.error("[api:drafts] Không đọc được danh sách phương án nháp.", err);
    return NextResponse.json({ error: "Không đọc được danh sách phương án nháp." }, { status: 503 });
  }
}

async function loadDrafts(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (id !== null) {
    if (!/^[1-9][0-9]*$/.test(id)) return NextResponse.json({error:"Mã phương án sai."},{status:400});
    if (new URL(req.url).searchParams.get("changes") === "1") {
      const changes = await query(`WITH current_seats AS (
        SELECT l.ma_mon,l.ma_phong,l.ma_khung,d.ma_sv,d.so_may,k.ngay_thi,k.gio_bat_dau,r.loai_phong
        FROM lich_thi l JOIN phuong_an p USING(ma_pa) JOIN dang_ky_thi d USING(ma_lich)
        JOIN khung_gio k USING(ma_khung) JOIN phong_may r USING(ma_phong) WHERE p.cong_bo=1
      )
      SELECT d.ma_sv AS student,sv.ho_ten AS studentName,l.ma_mon AS subject,
        CONCAT(DATE_FORMAT(a.ngay_thi,'%d/%m/%Y'), ' ', TIME_FORMAT(a.gio_bat_dau,'%H:%i'),' · ',a.ma_phong,
               IF(a.loai_phong='Classroom',' · Ghế ',' · Máy '),a.so_may) AS previous,
        CONCAT(DATE_FORMAT(k.ngay_thi,'%d/%m/%Y'),' ',TIME_FORMAT(k.gio_bat_dau,'%H:%i'),' · ',l.ma_phong,
               IF(r.loai_phong='Classroom',' · Ghế ',' · Máy '),d.so_may) AS next,
        IF(a.ma_khung=l.ma_khung AND a.ma_phong=l.ma_phong AND a.so_may<>d.so_may,1,0) AS seatOnly
      FROM lich_thi l JOIN phuong_an p USING(ma_pa) JOIN dang_ky_thi d USING(ma_lich)
      JOIN sinh_vien sv ON sv.ma_sv=d.ma_sv
      JOIN khung_gio k USING(ma_khung) JOIN phong_may r USING(ma_phong)
      LEFT JOIN current_seats a ON a.ma_sv=d.ma_sv AND a.ma_mon=l.ma_mon
      WHERE p.ma_pa=? AND p.trang_thai='CHO_DUYET'
        AND (a.ma_sv IS NULL OR a.ma_khung<>l.ma_khung OR a.ma_phong<>l.ma_phong OR a.so_may<>d.so_may)
      ORDER BY d.ma_sv,l.ma_mon`,[Number(id)],"master");
      return NextResponse.json(changes);
    }
    const sessions = await query(`SELECT l.ma_lich AS id,l.ma_mon AS subject,l.ma_phong AS room,
        DATE_FORMAT(k.ngay_thi,'%Y-%m-%d') AS day,k.gio_bat_dau AS start,k.gio_ket_thuc AS finish,COUNT(*) AS total
      FROM lich_thi l JOIN phuong_an p USING(ma_pa) JOIN dang_ky_thi d USING(ma_lich)
      JOIN khung_gio k USING(ma_khung) WHERE p.ma_pa=? AND p.trang_thai='CHO_DUYET'
      GROUP BY l.ma_lich,l.ma_mon,l.ma_phong,k.ngay_thi,k.gio_bat_dau,k.gio_ket_thuc
      ORDER BY k.ngay_thi,k.gio_bat_dau,l.ma_phong`,[Number(id)],"master");
    return NextResponse.json(sessions);
  }
  const includePublished = new URL(req.url).searchParams.get("baseline") === "1";
  const rows = await query(`WITH seats AS (
    SELECT l.ma_pa,l.ma_mon,l.ma_khung,l.ma_phong,d.ma_sv,d.so_may,k.ngay_thi,k.gio_bat_dau,k.gio_ket_thuc,l.ma_lich
    FROM lich_thi l JOIN dang_ky_thi d USING(ma_lich) JOIN khung_gio k USING(ma_khung)
  ), active AS (SELECT s.* FROM seats s JOIN phuong_an p USING(ma_pa) WHERE p.cong_bo=1)
  , visits AS (
    SELECT ma_pa, ROW_NUMBER() OVER student_day AS exam_num,
      TIME_TO_SEC(gio_bat_dau)-LAG(TIME_TO_SEC(gio_ket_thuc)) OVER student_day AS gap_seconds
    FROM seats WINDOW student_day AS (PARTITION BY ma_pa,ma_sv,ngay_thi ORDER BY gio_bat_dau,ma_lich)
  ), quality AS (
    SELECT ma_pa,SUM(exam_num>2) AS dailyExcess, SUM(IF(gap_seconds BETWEEN 0 AND 3599,1,0)) AS shortRest
    FROM visits GROUP BY ma_pa
  ), sessions AS (SELECT DISTINCT ma_pa,ma_lich,ngay_thi,gio_bat_dau,gio_ket_thuc FROM seats),
  events AS (
    SELECT ma_pa,ngay_thi,gio_bat_dau AS at_time,1 AS delta FROM sessions
    UNION ALL SELECT ma_pa,ngay_thi,gio_ket_thuc,-1 FROM sessions
  ), utilization AS (
    SELECT ma_pa,SUM(SUM(delta)) OVER (PARTITION BY ma_pa,ngay_thi ORDER BY at_time) AS concurrent_rooms
    FROM events GROUP BY ma_pa,ngay_thi,at_time
  ), peak AS (SELECT ma_pa,MAX(concurrent_rooms) AS peakRooms FROM utilization GROUP BY ma_pa)
  SELECT p.ma_pa AS id,p.ten_pa AS title,DATE_FORMAT(p.tao_luc,'%d/%m/%Y %H:%i') AS created,MAX(q.dailyExcess) AS dailyExcess,MAX(q.shortRest) AS shortRest,
    MAX(peak.peakRooms) AS peakRooms,COUNT(DISTINCT s.ma_lich) AS roomSessions, IF(p.cong_bo=1,0,CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(p.ghi_chu,':',2),':',-1) AS UNSIGNED)) AS base,COUNT(*) AS total,COUNT(DISTINCT s.ma_phong) AS rooms,
    SUM(IF(a.ngay_thi<>s.ngay_thi,1,0)) AS days,
    SUM(IF(a.ngay_thi=s.ngay_thi AND a.ma_khung<>s.ma_khung,1,0)) AS times,
    SUM(IF(a.ma_khung=s.ma_khung AND a.ma_phong<>s.ma_phong,1,0)) AS roomsOnly,
    SUM(IF(a.ma_khung=s.ma_khung AND a.ma_phong=s.ma_phong AND a.so_may<>s.so_may,1,0)) AS seatsOnly
    FROM phuong_an p JOIN seats s USING(ma_pa) JOIN quality q USING(ma_pa) JOIN peak USING(ma_pa)
    LEFT JOIN active a ON a.ma_sv=s.ma_sv AND a.ma_mon=s.ma_mon
    WHERE (p.trang_thai='CHO_DUYET' AND p.ghi_chu LIKE 'draft:%') OR (?=1 AND p.cong_bo=1)
    GROUP BY p.ma_pa ORDER BY p.ma_pa DESC`, [includePublished ? 1 : 0], "master");
  return NextResponse.json(rows);
}

export async function POST(req: Request) {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  try {
    const {id} = await req.json();
    if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({error:"Mã phương án sai."},{status:400});
    await approveDraft(id);
    return NextResponse.json({ok:true});
  } catch(e) {
    // Xung đột lịch là lỗi nghiệp vụ, thông điệp do hệ thống soạn nên trả được.
    // Lỗi khác (SQL, kết nối) chỉ ghi log, không trả chi tiết ra ngoài.
    if (e instanceof ScheduleConflictError) {
      return NextResponse.json({error: e.message},{status:409});
    }
    console.error("[api:drafts] Không duyệt được phương án.", e);
    return NextResponse.json({error:"Không duyệt được phương án."},{status:500});
  }
}
