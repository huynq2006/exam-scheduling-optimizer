import type { Dataset } from "./dataset";
import { isCompatible, slotMinutes } from "./utils";

export function checkExams(data: Dataset, sameSlot?: string[]) {
  const counts = new Map<string, number>();
  const issues: string[] = [];
  const registrations = new Set<string>();
  const students = new Set(data.students.map((s) => s.maSv));
  const subjects = new Set(data.subjects.map((s) => s.maMon));
  if (!subjects.size) issues.push("Chưa có học phần.");
  if (!data.enrollment.length) issues.push("Chưa có đăng ký học phần.");
  if (!data.slots.length) issues.push("Chưa có khung giờ thi.");
  for (const { maSv, maMon } of data.enrollment) {
    const key = JSON.stringify([maSv, maMon]);
    if (!students.has(maSv)) issues.push("Thiếu thông tin sinh viên " + maSv);
    if (!subjects.has(maMon)) issues.push("Thiếu học phần " + maMon);
    if (registrations.has(key)) issues.push("Đăng ký trùng " + maSv + " / " + maMon);
    registrations.add(key);
    counts.set(maMon, (counts.get(maMon) ?? 0) + 1);
  }
  const courses = data.subjects.map((subject) => {
    const count = counts.get(subject.maMon) ?? 0;
    const common = sameSlot?.includes(subject.maMon) ?? subject.hinhThuc === "Paper";
    const rooms = data.rooms
      .filter((room) => room.tinhTrang === "Working" && room.sucChua > 0 && isCompatible(subject, room))
      .sort((a, b) => b.sucChua - a.sucChua);
    const capacity = rooms.reduce((sum, r) => sum + r.sucChua, 0);
    const periods = data.slots.filter((t) => slotMinutes(t.gioBd, t.gioKt) >= subject.thoiLuongPhut);
    // Chọn ca kết thúc sớm nhất để đếm số ca không giao nhau tối đa trong mỗi ngày.
    let free = 0;
    const ends = new Map<string, string>();
    for (const t of [...periods].sort((a, b) => a.gioKt.localeCompare(b.gioKt))) {
      if ((ends.get(t.ngayThi) ?? "") > t.gioBd) continue;
      free++;
      ends.set(t.ngayThi, t.gioKt);
    }
    const limit = capacity * (common ? Math.min(1, free) : free);
    let error = "",
      warning = "";
    if (!count) warning = "Chưa có đăng ký";
    else if (!rooms.length)
      error = subject.hinhThuc === "Paper" ? "Thiếu phòng thường" : "Thiếu phòng máy phù hợp";
    else if (!periods.length) error = "Cần ca dài ít nhất " + subject.thoiLuongPhut + " phút";
    else if (count > limit)
      error = "Thiếu ít nhất " + (count - limit) + (common ? " chỗ trong cùng ca" : " chỗ trong kỳ");
    else if (count > capacity) warning = "Cần ít nhất " + Math.ceil(count / capacity) + " ca";
    const canSplit = common && count > capacity && count <= capacity * free;
    const advice = !count
      ? "Kiểm tra đăng ký nếu môn này có tổ chức thi."
      : !rooms.length
        ? subject.hinhThuc === "Paper"
          ? "Kiểm tra phòng thường đang hoạt động."
          : "Kiểm tra phòng máy và phần mềm yêu cầu."
        : !free
          ? "Kiểm tra giờ bắt đầu và kết thúc của các ca."
          : canSplit
            ? "Bổ sung phòng hoặc cho phép chia ca nếu quy chế môn thi cho phép."
            : count > limit
              ? "Cần thêm phòng phù hợp hoặc thêm ca thi."
              : warning
                ? "Mỗi ca có tối đa " + capacity + " chỗ phù hợp."
                : "";
    return { subject, count, common, rooms, capacity, periods, free, canSplit, advice, error, warning };
  });
  const errors = courses.filter((c) => c.error);
  const warnings = courses.filter((c) => c.warning);
  return { courses, issues, errors, warnings, blocked: !!(errors.length || issues.length) };
}
