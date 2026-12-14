import type { StudentExam } from "./types";
function escapeText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/[,;]/g, "\\$&");
}
function stamp(date: Date) {
  return date.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
}
function fold(line: string) {
  let size = 0,
    output = "";
  const encoder = new TextEncoder();
  for (const c of line) {
    const bytes = encoder.encode(c).length;
    if (size + bytes > 75) {
      output += "\r\n ";
      size = 1;
    }
    size += bytes;
    output += c;
  }
  return output;
}
export function calendar(exams: StudentExam[]) {
  const now = stamp(new Date());
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Exam Scheduler//VI"];
  for (const e of exams) {
    const time = (t: string) => stamp(new Date(e.ngayThi + "T" + t + "+07:00"));
    lines.push(
      "BEGIN:VEVENT",
      "UID:" + e.maLich + "-" + e.maMon + "@exam.local",
      "DTSTAMP:" + now,
      "DTSTART:" + time(e.gioBd),
      "DTEND:" + time(e.gioKt),
      "SUMMARY:" + escapeText(e.tenMon),
      "LOCATION:" + escapeText(e.maPhong + " - " + e.toaNha + ", tầng " + e.tang),
      "DESCRIPTION:" +
        escapeText(
          (e.hinhThuc === "Paper" ? "Chỗ " : "Máy ") +
            e.soMay +
            (e.trangThai === "CAM_THI"
              ? " - Cấm thi"
              : e.trangThai === "CHUA_NOP_HOC_PHI"
                ? " - Chưa nộp học phí"
                : ""),
        ),
      "END:VEVENT",
    );
  }
  return [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
}
export function downloadCalendar(exams: StudentExam[]) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([calendar(exams)], { type: "text/calendar;charset=utf-8" }));
  link.download = "lich-thi.ics";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
