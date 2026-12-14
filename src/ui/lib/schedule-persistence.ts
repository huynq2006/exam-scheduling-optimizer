import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { sessionIssuesSql } from "./schedule-issues";
import { datasetKey } from "./incident";
import { fetchDataset } from "./repository";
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

export interface SolvedPlan {
  sessions: SolvedSession[];
  registrations: SolvedRegistration[];
  /** Sinh viên chưa xếp được (chỉ để trả về UI, không ghi vào DB). */
  unscheduled?: Array<{ maSv: string; maMon: string }>;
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

export async function saveDraft(
  sessions: SolvedSession[],
  registrations: SolvedRegistration[],
  slotSnapshot: Slot[],
  base: number, dataKey: string, title: string,
): Promise<{ maPa: number; sessionIds: Map<number, number> }> {
  return masterTransaction(async (connection) => {
    const [rows] = await connection.query<DatabaseSlotRow[]>(
      `SELECT ma_khung, DATE_FORMAT(ngay_thi, '%Y-%m-%d') AS ngay_thi,
              ca_thi, IF(SECOND(gio_bat_dau) = 0, TIME_FORMAT(gio_bat_dau, '%H:%i'), TIME_FORMAT(gio_bat_dau, '%H:%i:%s')) AS gio_bat_dau,
              IF(SECOND(gio_ket_thuc) = 0, TIME_FORMAT(gio_ket_thuc, '%H:%i'), TIME_FORMAT(gio_ket_thuc, '%H:%i:%s')) AS gio_ket_thuc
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
      [title, `draft:${base}:${dataKey}`],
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
      `SELECT COUNT(*) AS count FROM (${sessionIssuesSql}) issues WHERE ma_pa = ?`,
      [maPa],
    );
    if (Number(violationRows[0]?.count ?? 0) > 0) {
      throw new ScheduleConflictError(
        "Lịch do bộ giải tạo vi phạm ràng buộc dữ liệu; phương án chưa được công bố.",
      );
    }

    await connection.execute("UPDATE phuong_an SET trang_thai='CHO_DUYET' WHERE ma_pa=?", [maPa]);
    return { maPa, sessionIds };
  });
}

export async function approveDraft(id: number) {
  return masterTransaction(async connection => {
    const [plans] = await connection.query<RowDataPacket[]>(
      "SELECT ma_pa,trang_thai,ghi_chu FROM phuong_an ORDER BY ma_pa FOR UPDATE");
    const active = plans.find(p => p.trang_thai === "DA_CONG_BO");
    const draft = plans.find(p => p.ma_pa === id);
    if (active?.ma_pa === id) return;
    const key = datasetKey(await fetchDataset(connection));
    if (draft?.trang_thai !== "CHO_DUYET" || draft.ghi_chu !== `draft:${active?.ma_pa ?? 0}:${key}`)
      throw new ScheduleConflictError("Lịch công bố hoặc dữ liệu đầu vào đã thay đổi. Hãy tạo bản nháp mới.");
    const [errors] = await connection.query<RowDataPacket[]>(`SELECT loai FROM (${sessionIssuesSql}) issues WHERE ma_pa=? LIMIT 1`, [id]);
    const [coverage] = await connection.query<RowDataPacket[]>(`
      SELECT (SELECT COUNT(*) FROM dang_ky_mon) AS expected, COUNT(*) AS actual,
             COUNT(DISTINCT e.ma_sv,e.ma_mon) AS matched
        FROM lich_thi l JOIN dang_ky_thi d USING(ma_lich)
        LEFT JOIN dang_ky_mon e ON e.ma_sv=d.ma_sv AND e.ma_mon=l.ma_mon WHERE l.ma_pa=?`,[id]);
    const c = coverage[0];
    if (errors.length || !Number(c.actual) || c.expected !== c.actual || c.actual !== c.matched)
      throw new ScheduleConflictError("Bản nháp có vi phạm hoặc không khớp danh sách đăng ký.");
    if (active) await connection.execute("UPDATE phuong_an SET trang_thai='LUU_TRU' WHERE ma_pa=?", [active.ma_pa]);
    await connection.execute("UPDATE phuong_an SET trang_thai='DA_CONG_BO' WHERE ma_pa=?", [id]);
  }, true);
}

type Connection = Parameters<Parameters<typeof masterTransaction>[0]>[0];

/**
 * Chụp lại khung giờ và so với snapshot bộ giải đã dùng.
 * Nếu lệch (ai đó sửa `khung_gio` trong lúc xếp lịch) thì không được ghi.
 */
async function readAndCheckSlots(connection: Connection, slotSnapshot: Slot[]) {
  const [rows] = await connection.query<DatabaseSlotRow[]>(
    `SELECT ma_khung, DATE_FORMAT(ngay_thi, '%Y-%m-%d') AS ngay_thi,
            ca_thi, IF(SECOND(gio_bat_dau) = 0, TIME_FORMAT(gio_bat_dau, '%H:%i'), TIME_FORMAT(gio_bat_dau, '%H:%i:%s')) AS gio_bat_dau,
            IF(SECOND(gio_ket_thuc) = 0, TIME_FORMAT(gio_ket_thuc, '%H:%i'), TIME_FORMAT(gio_ket_thuc, '%H:%i:%s')) AS gio_ket_thuc
       FROM khung_gio
      ORDER BY ma_khung
      FOR UPDATE`,
  );
  const current = rows.map((row) => ({
    maKhung: Number(row.ma_khung),
    ngayThi: row.ngay_thi,
    caThi: Number(row.ca_thi),
    gioBd: row.gio_bat_dau,
    gioKt: row.gio_ket_thuc,
  }));
  const expected = [...slotSnapshot].sort((a, b) => a.maKhung - b.maKhung);
  const changed =
    current.length !== expected.length ||
    current.some((slot, index) => {
      const want = expected[index];
      return (
        slot.maKhung !== want.maKhung ||
        slot.ngayThi !== want.ngayThi ||
        slot.caThi !== want.caThi ||
        slot.gioBd !== want.gioBd ||
        slot.gioKt !== want.gioKt
      );
    });
  if (changed) {
    throw new ScheduleConflictError(
      "Khung giờ đã thay đổi trong lúc đang xếp lịch. Hãy tải lại dữ liệu và chạy lại.",
    );
  }
  return current;
}

/** Ghi một phương án (phuong_an + lich_thi + dang_ky_thi) ở trạng thái NHAP. */
async function insertPlan(connection: Connection, plan: SolvedPlan, note: string) {
  const sessionById = new Map<number, SolvedSession>();
  for (const session of plan.sessions) {
    if (sessionById.has(session.ma_lich)) {
      throw new ScheduleConflictError("Bộ giải trả về mã ca thi bị trùng.");
    }
    sessionById.set(session.ma_lich, session);
  }

  const registrationsBySession = new Map<number, number>();
  for (const registration of plan.registrations) {
    if (!sessionById.has(registration.ma_lich)) {
      throw new ScheduleConflictError("Đăng ký thi tham chiếu ca thi không tồn tại.");
    }
    registrationsBySession.set(
      registration.ma_lich,
      (registrationsBySession.get(registration.ma_lich) ?? 0) + 1,
    );
  }
  if (plan.sessions.some((session) => !registrationsBySession.has(session.ma_lich))) {
    throw new ScheduleConflictError("Có ca thi không có sinh viên được xếp.");
  }

  const [planResult] = await connection.execute<ResultSetHeader>(
    "INSERT INTO phuong_an (ten_pa, trang_thai, ghi_chu) VALUES (?, 'NHAP', ?)",
    ["Phương án xếp lịch tự động", note.slice(0, 255)],
  );
  const maPa = Number(planResult.insertId);

  const sessionIds = new Map<number, number>();
  for (const session of plan.sessions) {
    const [insertResult] = await connection.execute<ResultSetHeader>(
      "INSERT INTO lich_thi (ma_pa, ma_mon, ma_phong, ma_khung) VALUES (?, ?, ?, ?)",
      [maPa, session.ma_mon, session.ma_phong, session.ma_khung],
    );
    sessionIds.set(session.ma_lich, Number(insertResult.insertId));
  }

  // Chỗ ngồi là phần lớn nhất (hàng nghìn dòng): ghi theo lô thay vì mỗi dòng
  // một round-trip. Trong transaction nên hoặc tất cả cùng rollback.
  const registrationRows: Array<[string, number, number, number | null]> = [];
  for (const registration of plan.registrations) {
    const maLich = sessionIds.get(registration.ma_lich);
    if (maLich === undefined) {
      throw new ScheduleConflictError("Không ánh xạ được ca thi cho đăng ký sinh viên.");
    }
    registrationRows.push([registration.ma_sv, maLich, registration.so_may, registration.diem]);
  }
  const BATCH = 500;
  for (let start = 0; start < registrationRows.length; start += BATCH) {
    await connection.query(
      "INSERT INTO dang_ky_thi (ma_sv, ma_lich, so_may, diem) VALUES ?",
      [registrationRows.slice(start, start + BATCH)],
    );
  }

  return { maPa, sessionIds };
}

/** Kiểm tra phương án vừa ghi bằng view v_vi_pham (rỗng = hợp lệ). */
async function assertNoViolations(connection: Connection, maPa: number, label: string) {
  const [rows] = await connection.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS count FROM v_vi_pham WHERE ma_pa = ?",
    [maPa],
  );
  if (Number(rows[0]?.count ?? 0) > 0) {
    throw new ScheduleConflictError(
      `Phương án ${label} vi phạm ràng buộc dữ liệu; chưa được công bố.`,
    );
  }
}

/** Đưa một phương án lên DA_CONG_BO, phương án cũ chuyển LUU_TRU. */
async function markPublished(connection: Connection, maPa: number) {
  await connection.execute(
    "UPDATE phuong_an SET trang_thai = 'LUU_TRU' WHERE trang_thai = 'DA_CONG_BO'",
  );
  await connection.execute("UPDATE phuong_an SET trang_thai = 'DA_CONG_BO' WHERE ma_pa = ?", [
    maPa,
  ]);
}

export interface BothPlansResult {
  maPaCpSat: number;
  maPaGa: number;
  maPaPublished: number;
  publishedAlgorithm: "CP-SAT" | "GA";
  sessionIds: Map<number, number>;
}

/**
 * Ghi CẢ HAI phương án trong cùng một transaction, công bố phương án thắng.
 *
 * Phương án còn lại được giữ ở trạng thái `NHAP` (bản nháp): vẫn nằm trong DB để
 * đối chiếu/kiểm toán, sinh viên không thấy vì `v_lich_thi_cong_bo` chỉ đọc
 * phương án `DA_CONG_BO`, và trigger vẫn cho phép sửa nếu muốn dùng sau.
 */
export async function publishBothPlans(
  cpPlan: SolvedPlan,
  gaPlan: SolvedPlan,
  slotSnapshot: Slot[],
  winner: "CP-SAT" | "GA",
): Promise<BothPlansResult> {
  return masterTransaction(async (connection) => {
    await readAndCheckSlots(connection, slotSnapshot);

    const cp = await insertPlan(connection, cpPlan, "CP-SAT · tạo từ giao diện (chạy song song).");
    await assertNoViolations(connection, cp.maPa, "CP-SAT");

    const ga = await insertPlan(connection, gaPlan, "GA · tạo từ giao diện (chạy song song).");
    await assertNoViolations(connection, ga.maPa, "GA");

    const published = winner === "GA" ? ga : cp;
    await markPublished(connection, published.maPa);

    return {
      maPaCpSat: cp.maPa,
      maPaGa: ga.maPa,
      maPaPublished: published.maPa,
      publishedAlgorithm: winner,
      sessionIds: published.sessionIds,
    };
  });
}
