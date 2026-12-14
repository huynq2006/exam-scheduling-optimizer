/* Kiểu dữ liệu bám theo hợp đồng của src/algo/exam_scheduler.py */

export type Role = "giaovu" | "sinhvien";

export interface User {
  username: string;
  name: string;
  dept: string;
  email: string;
  role: Role;
  /* Chỉ có khi role = "sinhvien" */
  maSv?: string;
  lop?: string;
  khoa?: string;
  khoaHoc?: number;
}

/* ------------------------------------------------------------------ */
/* Lịch thi của một sinh viên (chỉ đọc từ phương án đã công bố)         */
/* ------------------------------------------------------------------ */

export interface StudentExam {
  needsReview?: boolean;
  maLich: number;
  maMon: string;
  tenMon: string;
  soTinChi: number;
  thoiLuongPhut: number;
  hinhThuc: string;
  ngayThi: string;
  caThi: number;
  gioBd: string;
  gioKt: string;
  maPhong: string;
  tenPhong: string;
  toaNha: string;
  tang: number;
  sucChua: number;
  heDieuHanh: string;
  phanMemPhong: string[];
  soMay: number;
  diem: number | null;
  trangThai: ExamStatus | null;
  lyDo: string | null;
}

/* ------------------------------------------------------------------ */
/* Đầu vào của bộ giải (C, R, T, f, n)                                 */
/* ------------------------------------------------------------------ */

export interface Subject {
  maMon: string;
  tenMon: string;
  soTinChi: number;
  thoiLuongPhut: number;
  hinhThuc: "On-screen" | "Computer-based test" | "Practical" | "Paper";
  phanMem: string[];
}

export interface Room {
  loaiPhong: "Lab" | "Classroom";
  sucChuaVatLy: number;
  maPhong: string;
  tenPhong: string;
  toaNha: string;
  tang: number;
  sucChua: number;
  heDieuHanh: string;
  tinhTrang: "Working" | "Maintenance";
  phanMem: string[];
}

export interface Slot {
  maKhung: number;
  ngayThi: string;
  caThi: number;
  gioBd: string;
  gioKt: string;
}

export interface Student {
  maSv: string;
  hoTen: string;
  ngaySinh: string;
  gioiTinh: "Nam" | "Nu";
  email: string;
  lop: string;
  khoa: string;
}

/** Một dòng đăng ký môn: quyết định n[c] và các nhóm sinh viên trong mô hình. */
export interface Enrollment {
  maSv: string;
  maMon: string;
}

/* ------------------------------------------------------------------ */
/* Tham số mục tiêu của mô hình                                        */
/* ------------------------------------------------------------------ */

export interface SolverParams {
  sameSlot?: string[];
  incident?: number;
  localRepair?: boolean;
  dailyWeight: number;
  restWeight: number;
  roomWeight: number;
  timeLimit: number; // giây
  seed: number;
  workers: number;
  /** Thuật toán chạy: mặc định CP-SAT; "ga" chạy GA; "both" chạy song song cả hai. */
  algorithm?: "cp-sat" | "ga" | "both";
  /** Kích thước quần thể của GA (chỉ dùng khi algorithm = "ga"). */
  gaPopulation?: number;
}

/* ------------------------------------------------------------------ */
/* Đầu ra của bộ giải                                                  */
/* ------------------------------------------------------------------ */

export interface SolveSession {
  maLich: number;
  maMon: string;
  maPhong: string;
  maKhung: number;
}

export interface SolveRegistration {
  maSv: string;
  maLich: number;
  soMay: number;
  diem: number | null;
}

export interface SolveStats {
  status: string;
  solveTime: number;
  objective: number;
  bestBound: number;
  roomsOpened: number;
  sessions: number;
  unscheduledSubjects: number;
  dailyExcess?: number;
  shortRest?: number;
  peakRooms?: number;
  /** "CP-SAT" hoặc "GA" — thuật toán đã tạo ra phương án này. */
  algorithm?: string;
}

export interface ComparisonSide {
  algorithm: string;
  status: string;
  wall_time: number;
  solver_time: number;
  objective: number | null;
  cost: number | null;
  quality_cost?: number | null;
  performance?: { score: number | null; components: Record<string, number | null> };
  best_bound: number | null;
  sessions: number;
  rooms_opened: number;
  registrations: number;
  unscheduled: number;
  daily_excess: number;
  short_rest: number;
  room_sessions: number;
  peak_rooms: number;
  total_violations: number;
  feasible: boolean;
  violations: Record<string, number>;
}

export interface SolveComparison {
  verdict: string;
  parallelWall?: number;
  instance: {
    students: number;
    subjects: number;
    rooms: number;
    slots: number;
    enrollments: number;
    seats: number;
  };
  cp_sat: ComparisonSide;
  ga: ComparisonSide;
}

export interface SolveResult {
  sessions: SolveSession[];
  registrations: SolveRegistration[];
  unscheduled: { maSv: string; maMon: string }[];
  stats: SolveStats;
  comparison?: SolveComparison;
  slotSnapshot: Slot[];
  ranAt: string;
  params: SolverParams;
}

export interface ScheduleIssue {
  maLich: number;
  maMon: string;
  maPhong: string;
  reason: string;
}

export interface PublishedSchedule {
  issues: ScheduleIssue[];
  inputsChanged: boolean;
  maPa: number;
  sessions: SolveSession[];
  registrations: Pick<SolveRegistration, "maLich" | "maSv">[];
}

/* ------------------------------------------------------------------ */
/* Trạng thái dự thi của sinh viên                                     */
/*                                                                     */
/* Sinh viên bị cấm thi KHÔNG bị xoá khỏi ca thi. Trạng thái chỉ để    */
/* tô màu và ghi chú, phòng thi vẫn giữ đủ danh sách để đối chiếu.     */
/* ------------------------------------------------------------------ */

export type ExamStatus = "CHUA_NOP_HOC_PHI" | "CAM_THI";

export interface StudentExamStatus {
  maSv: string;
  /** null = áp dụng cho mọi học phần của sinh viên */
  maMon: string | null;
  trangThai: ExamStatus;
  lyDo: string | null;
  nguon: "IMPORT_CSV" | "THU_CONG";
  capNhatLuc: string;
}

/** Một dòng trong danh sách dự thi của một ca thi. */
export interface RosterEntry {
  maSv: string;
  hoTen: string;
  lop: string;
  khoa: string;
  soMay: number;
  diem: number | null;
  trangThai: ExamStatus | null;
  lyDo: string | null;
}

/* ------------------------------------------------------------------ */
/* Kết quả đọc một file CSV cấm thi                                    */
/* ------------------------------------------------------------------ */

export interface ImportRowError {
  dong: number;
  maSv: string;
  lyDo: string;
}

export interface ImportPreview {
  tenFile: string;
  tongDong: number;
  hopLe: number;
  /** Sinh viên có trong DB và sẽ được cập nhật */
  khop: number;
  /** Mã sinh viên không tồn tại trong DB */
  khongTonTai: number;
  /** Dòng bị bỏ vì trùng mã trong cùng file */
  trungLap: number;
  errors: ImportRowError[];
  rows: ImportPreviewRow[];
}

export interface ImportPreviewRow {
  dong: number;
  maSv: string;
  hoTen: string | null;
  lop: string | null;
  maMon: string | null;
  trangThai: ExamStatus;
  lyDo: string | null;
  hopLe: boolean;
  loi?: string;
}

