import { execute, query } from "./db";

/**
 * Lưu / đọc kết quả so sánh CP-SAT vs GA.
 *
 * Khi người dùng bấm "Xếp lịch" ở chế độ chạy cả hai thuật toán, kết quả so sánh được
 * ghi vào bảng `so_sanh_thuat_toan`. Nhờ vậy màn hình "So sánh hiệu năng" mở ra là
 * thấy ngay, không phải chạy lại bộ giải (đỡ tốn vài chục giây mỗi lần xem).
 */

export interface ComparisonPayload {
  thamSo: Record<string, unknown>;
  duLieu: Record<string, unknown>;
  cpSat: Record<string, unknown>;
  ga: Record<string, unknown>;
  ketLuan: string;
  maPaCpSat?: number | null;
  maPaGa?: number | null;
  maPaCongBo?: number | null;
}

export interface ComparisonRecord extends ComparisonPayload {
  maSs: number;
  taoLuc: string;
}

interface ComparisonRow {
  ma_ss: number;
  tao_luc: string;
  tham_so: unknown;
  du_lieu: unknown;
  cp_sat: unknown;
  ga: unknown;
  ket_luan: string | null;
  ma_pa_cp_sat: number | null;
  ma_pa_ga: number | null;
  ma_pa_cong_bo: number | null;
}

/** mysql2 có thể trả cột JSON dạng chuỗi hoặc object — chuẩn hoá cả hai. */
function asObject<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

export async function saveComparison(payload: ComparisonPayload): Promise<number> {
  const result = await execute(
    `INSERT INTO so_sanh_thuat_toan
       (tham_so, du_lieu, cp_sat, ga, ket_luan, ma_pa_cp_sat, ma_pa_ga, ma_pa_cong_bo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      JSON.stringify(payload.thamSo),
      JSON.stringify(payload.duLieu),
      JSON.stringify(payload.cpSat),
      JSON.stringify(payload.ga),
      payload.ketLuan,
      payload.maPaCpSat ?? null,
      payload.maPaGa ?? null,
      payload.maPaCongBo ?? null,
    ],
  );
  return result.insertId;
}

export async function fetchLatestComparison(): Promise<ComparisonRecord | null> {
  const rows = await query<ComparisonRow>(
    `SELECT ma_ss, tao_luc, tham_so, du_lieu, cp_sat, ga, ket_luan,
            ma_pa_cp_sat, ma_pa_ga, ma_pa_cong_bo
       FROM so_sanh_thuat_toan
      ORDER BY ma_ss DESC
      LIMIT 1`,
    [],
    // Đọc MASTER: kết quả vừa ghi ở master, đọc slave sẽ thấy dữ liệu cũ.
    "master",
  );
  if (!rows.length) return null;

  const row = rows[0];
  return {
    maSs: Number(row.ma_ss),
    taoLuc: String(row.tao_luc),
    thamSo: asObject<Record<string, unknown>>(row.tham_so, {}),
    duLieu: asObject<Record<string, unknown>>(row.du_lieu, {}),
    cpSat: asObject<Record<string, unknown>>(row.cp_sat, {}),
    ga: asObject<Record<string, unknown>>(row.ga, {}),
    ketLuan: row.ket_luan ?? "—",
    maPaCpSat: row.ma_pa_cp_sat === null ? null : Number(row.ma_pa_cp_sat),
    maPaGa: row.ma_pa_ga === null ? null : Number(row.ma_pa_ga),
    maPaCongBo: row.ma_pa_cong_bo === null ? null : Number(row.ma_pa_cong_bo),
  };
}
