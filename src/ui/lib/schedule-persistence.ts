import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { masterTransaction } from "./db";
import type { Slot } from "./types";

interface SolvedSession {
  ma_lich: number;
  ma_mon: string;
  ma_phong: string;
  ma_khung: number;
}

interface SolvedRegistration {
  ma_sv: string;
  ma_lich: number;
  so_may: number;
  diem: number | null;
}

interface DatabaseSlotRow extends RowDataPacket {
  ma_khung: number;
  ngay_thi: string;
  ca_thi: number;
  gio_bat_dau: string;
  gio_ket_thuc: string;
}

export class ScheduleConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScheduleConflictError";
  }
}

export async function publishSchedule(
  sessions: SolvedSession[],
  registrations: SolvedRegistration[],
  slotSnapshot: Slot[],
): Promise<{ maPa: number; sessionIds: Map<number, number> }> {
  return masterTransaction(async (connection) => {
    const [rows] = await connection.query<DatabaseSlotRow[]>(
      `SELECT ma_khung, DATE_FORMAT(ngay_thi, '%Y-%m-%d') AS ngay_thi,
              ca_thi, TIME_FORMAT(gio_bat_dau, '%H:%i') AS gio_bat_dau,
              TIME_FORMAT(gio_ket_thuc, '%H:%i') AS gio_ket_thuc
         FROM khung_gio
        ORDER BY ma_khung
        FOR UPDATE`,
    );
    const currentSlots = rows.map((row) => ({
      maKhung: Number(row.ma_khung),
      ngayThi: row.ngay_thi,
      caThi: Number(row.ca_thi),
      gioBd: row.gio_bat_dau,
      gioKt: row.gio_ket_thuc,
    }));
    const expectedSlots = [...slotSnapshot].sort((a, b) => a.maKhung - b.maKhung);
    if (
      currentSlots.length !== expectedSlots.length ||
      currentSlots.some((slot, index) => {
        const expected = expectedSlots[index];
        return (
          slot.maKhung !== expected.maKhung ||
          slot.ngayThi !== expected.ngayThi ||
          slot.caThi !== expected.caThi ||
          slot.gioBd !== expected.gioBd ||
          slot.gioKt !== expected.gioKt
        );
      })
    ) {
      throw new ScheduleConflictError(
        "Khung giờ đã thay đổi trong lúc đang xếp lịch. Hãy tải lại dữ liệu và chạy lại.",
      );
    }

    const sessionById = new Map<number, SolvedSession>();
    for (const session of sessions) {
      if (sessionById.has(session.ma_lich)) {
        throw new ScheduleConflictError("Bộ giải trả về mã ca thi bị trùng.");
      }
      if (!currentSlots.some((slot) => slot.maKhung === session.ma_khung)) {
        throw new ScheduleConflictError(`Khung giờ ${session.ma_khung} không còn tồn tại.`);
      }
      sessionById.set(session.ma_lich, session);
    }

    const registrationsBySession = new Map<number, number>();
    for (const registration of registrations) {
      if (!sessionById.has(registration.ma_lich)) {
        throw new ScheduleConflictError("Đăng ký thi tham chiếu ca thi không tồn tại.");
      }
      registrationsBySession.set(
        registration.ma_lich,
        (registrationsBySession.get(registration.ma_lich) ?? 0) + 1,
      );
    }
    if (sessions.some((session) => !registrationsBySession.has(session.ma_lich))) {
      throw new ScheduleConflictError("Có ca thi không có sinh viên được xếp.");
    }

    const [planResult] = await connection.execute<ResultSetHeader>(
      `INSERT INTO phuong_an (ten_pa, trang_thai, ghi_chu)
       VALUES (?, 'NHAP', ?)`,
      ["Phương án xếp lịch tự động", "Tạo từ giao diện xếp lịch bằng bộ giải CP-SAT."],
    );
    const maPa = Number(planResult.insertId);
    const sessionIds = new Map<number, number>();

    for (const session of sessions) {
      const [insertResult] = await connection.execute<ResultSetHeader>(
        `INSERT INTO lich_thi (ma_pa, ma_mon, ma_phong, ma_khung)
         VALUES (?, ?, ?, ?)`,
        [maPa, session.ma_mon, session.ma_phong, session.ma_khung],
      );
      sessionIds.set(session.ma_lich, Number(insertResult.insertId));
    }

    for (const registration of registrations) {
      const maLich = sessionIds.get(registration.ma_lich);
      if (maLich === undefined) {
        throw new ScheduleConflictError("Không ánh xạ được ca thi cho đăng ký sinh viên.");
      }
      await connection.execute(
        `INSERT INTO dang_ky_thi (ma_sv, ma_lich, so_may, diem)
         VALUES (?, ?, ?, ?)`,
        [registration.ma_sv, maLich, registration.so_may, registration.diem],
      );
    }

    const [violationRows] = await connection.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS count FROM v_vi_pham WHERE ma_pa = ?",
      [maPa],
    );
    if (Number(violationRows[0]?.count ?? 0) > 0) {
      throw new ScheduleConflictError(
        "Lịch do bộ giải tạo vi phạm ràng buộc dữ liệu; phương án chưa được công bố.",
      );
    }

    await connection.execute(
      `UPDATE phuong_an
          SET trang_thai = 'LUU_TRU'
        WHERE trang_thai = 'DA_CONG_BO'`,
    );
    await connection.execute(
      "UPDATE phuong_an SET trang_thai = 'DA_CONG_BO' WHERE ma_pa = ?",
      [maPa],
    );

    return { maPa, sessionIds };
  });
}
