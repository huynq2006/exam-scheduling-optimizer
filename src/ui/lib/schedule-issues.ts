import { query } from "./db";
import type { ScheduleIssue } from "./types";

// Cùng một nguồn kiểm tra cho lịch giáo vụ và lịch cá nhân.
// Chỉ lấy mã lỗi, tránh gửi thông tin sinh viên khác trong chi_tiet.
export const sessionIssuesSql = `
  SELECT ma_pa, ma_lich, CONVERT(loai USING utf8mb4) COLLATE utf8mb4_bin AS loai FROM v_vi_pham
  UNION ALL
  SELECT l.ma_pa, l.ma_lich, 'CA_QUA_NGAN'
    FROM lich_thi l JOIN mon_thi m USING(ma_mon) JOIN khung_gio k USING(ma_khung)
   WHERE TIME_TO_SEC(TIMEDIFF(k.gio_ket_thuc,k.gio_bat_dau)) < 60 * m.thoi_luong_phut`;

const reasons: Record<string, string> = {
  SAI_LOAI_PHONG: "Loại phòng không phù hợp với hình thức thi",
  VUOT_SUC_CHUA: "Sĩ số vượt số chỗ thi",
  THIEU_PHAN_MEM: "Phòng thiếu phần mềm cho bài thi",
  PHONG_BAO_TRI: "Phòng đang bảo trì",
  SV_TRUNG_KHUNG_GIO: "Sinh viên bị trùng giờ thi",
  PHONG_TRUNG_GIO: "Phòng có hai ca trùng giờ",
  SO_MAY_NGOAI_PHONG: "Số máy hoặc ghế vượt sức chứa",
  CA_QUA_NGAN: "Ca ngắn hơn thời lượng bài thi",
  NGOAI_DANG_KY: "Có sinh viên không còn đăng ký môn này",
};

export async function scheduleIssues(maPa: number): Promise<ScheduleIssue[]> {
  const rows = await query<{ maLich: number; maMon: string; maPhong: string; loai: string }>(
    `SELECT DISTINCT l.ma_lich AS maLich, l.ma_mon AS maMon, l.ma_phong AS maPhong, i.loai
       FROM lich_thi l
       JOIN (
         ${sessionIssuesSql}
         UNION ALL
         SELECT t.ma_pa, t.ma_lich, 'NGOAI_DANG_KY'
           FROM lich_thi t JOIN dang_ky_thi d USING(ma_lich)
           LEFT JOIN dang_ky_mon e ON e.ma_sv=d.ma_sv AND e.ma_mon=t.ma_mon
          WHERE e.ma_sv IS NULL
       ) i USING(ma_pa, ma_lich)
      WHERE l.ma_pa=? ORDER BY maLich, i.loai`,
    [maPa],
    "master",
  );
  return rows.map(({ loai, ...session }) => ({
    ...session,
    reason: reasons[loai] ?? "Cần kiểm tra lại ca thi",
  }));
}
