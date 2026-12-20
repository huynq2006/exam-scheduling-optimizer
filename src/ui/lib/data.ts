import type { SolverParams, User } from "./types";

/* ------------------------------------------------------------------ */
/* Tài khoản demo                                                      */
/* Một vai trò duy nhất: giáo vụ làm toàn bộ công việc xếp lịch,       */
/* kể cả chỉnh mức ưu tiên.                                            */
/*                                                                     */
/* Lưu ý: đây là tài khoản đăng nhập, KHÔNG phải dữ liệu nghiệp vụ.    */
/* Học phần / phòng máy / khung giờ / sinh viên / đăng ký môn đọc từ   */
/* MySQL qua `lib/dataset.tsx` và `lib/repository.ts`.                 */
/* ------------------------------------------------------------------ */

export interface Account extends User {
  password: string;
}

export const ACCOUNTS: Account[] = [
  {
    username: "giaovu",
    password: "giaovu",
    name: "Nguyễn Thị Mai",
    dept: "Phòng Đào tạo",
    email: "ntmai@university.edu.vn",
    role: "giaovu",
  },
];

/* ------------------------------------------------------------------ */
/* Tham số mặc định của hàm mục tiêu và bộ giải                        */
/* ------------------------------------------------------------------ */

export const SCHEDULING_PROFILES = [
  {title: "Cân bằng", desc: "Giảm số buổi thi dồn sát nhau và số lần phải mở phòng.",
    weights: {dailyWeight: 10, restWeight: 1, roomWeight: 3}},
  {title: "Giãn cách các bài thi", desc: "Hạn chế thi quá hai môn một ngày hoặc nghỉ dưới một giờ giữa hai bài.",
    weights: {dailyWeight: 20, restWeight: 3, roomWeight: 2}},
  {title: "Giảm số lượt sử dụng phòng", desc: "Ưu tiên dùng ít lượt phòng hơn. Một phòng dùng hai ca tính là hai lượt.",
    weights: {dailyWeight: 10, restWeight: 1, roomWeight: 8}},
];

export const DEFAULT_PARAMS: SolverParams = {
  ...SCHEDULING_PROFILES[0].weights,
  timeLimit: 60, seed: 42, workers: 4,
};

export function profileName(params: SolverParams) {
  const profile = SCHEDULING_PROFILES.find(({weights}) =>
    weights.dailyWeight === params.dailyWeight && weights.restWeight === params.restWeight &&
    weights.roomWeight === params.roomWeight);
  return profile?.title ?? "Trọng số tùy chỉnh";
}

/* ------------------------------------------------------------------ */
/* Ràng buộc cứng của mô hình, đánh số đúng như trong exam_scheduler.py */
/* ------------------------------------------------------------------ */

export const HARD_CONSTRAINTS = [
  {
    id: "C1",
    title: "Mỗi nhóm thi một lần",
    formula: "Σ_t y[c,t] + skip[c] = 1",
    desc: "Mỗi nhóm sinh viên của một môn được xếp vào một ca. Nhóm còn thiếu chỗ được ghi vào danh sách chưa xếp.",
  },
  {
    id: "C2",
    title: "Một phòng, một ca mỗi khung giờ",
    formula: "Σ_{c,t đang diễn ra} x[c,r,t] ≤ 1",
    desc: "Phòng chỉ trống từ lúc ca trước kết thúc, kể cả khi hai ca mang mã khác nhau.",
  },
  {
    id: "C3",
    title: "Tổng chỗ ngồi phủ hết sĩ số",
    formula: "Tổng chỗ của các phòng đã mở ≥ Tổng sĩ số các nhóm của môn trong ca",
    desc: "Mỗi phòng nhận tối đa 30 người. Nếu phòng chỉ có 18 chỗ thì chỉ được xếp 18 sinh viên.",
  },
  {
    id: "C4",
    title: "Sinh viên không trùng giờ thi",
    formula: "Σ_{c∈g,t đang diễn ra} y[c,t] ≤ 1",
    desc: "Hai ca của cùng một sinh viên có thể nối tiếp nhau. Thời gian thi của hai ca phải tách biệt.",
  },
  {
    id: "C5",
    title: "Môn có ca khi và chỉ khi có phòng",
    formula: "Số phòng mở cho môn trong ca ≤ Số sinh viên của môn thi ca đó",
    desc: "Môn được coi là đã xếp chỉ khi thực sự có ít nhất một phòng nhận.",
  },
  {
    id: "D/L/P",
    title: "Chất lượng lịch",
    formula: "wD × D + wL × L + wP × P",
    desc: "D đếm các lượt vượt hai môn/ngày. L đếm các khoảng nghỉ dưới 60 phút giữa hai ca kế tiếp của một sinh viên trong ngày. P đếm mỗi lần một phòng tổ chức thi.",
  },
  {
    id: "f[c,r]",
    title: "Phòng phù hợp với môn thi",
    formula: "Thi giấy → phòng thường | Thi máy → phòng máy đủ phần mềm",
    desc: "Phòng bảo trì được loại trước khi xếp cả hai hình thức thi.",
  },
];
