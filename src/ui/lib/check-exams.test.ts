import { describe, expect, it } from "vitest";
import { checkExams } from "./check-exams";
import type { Dataset } from "./dataset";
import { calendar } from "./calendar";
import type { StudentExam } from "./types";
import type { Room, Subject } from "./types";

const subject: Subject = {
  maMon: "CSDL",
  tenMon: "Cơ sở dữ liệu",
  soTinChi: 3,
  thoiLuongPhut: 90,
  hinhThuc: "Practical",
  phanMem: ["SQL"],
};
const lab: Room = {
  maPhong: "A201",
  tenPhong: "A201",
  toaNha: "A",
  tang: 2,
  loaiPhong: "Lab",
  sucChua: 30,
  sucChuaVatLy: 30,
  heDieuHanh: "Windows",
  tinhTrang: "Working",
  phanMem: ["SQL"],
};

function fixture(): Dataset {
  const students = Array.from({ length: 50 }, (_, i) => ({
    maSv: String(i),
    hoTen: "Test",
    lop: "A",
    khoa: "B",
    email: "",
    ngaySinh: "",
    gioiTinh: "Nam" as const,
  }));
  return {
    subjects: [subject],
    rooms: [lab],
    students,
    enrollment: students.map(({ maSv }) => ({ maSv, maMon: "CSDL" })),
    slots: [
      { maKhung: 1, caThi: 1, ngayThi: "2026-11-16", gioBd: "07:00", gioKt: "09:00" },
      { maKhung: 2, caThi: 2, ngayThi: "2026-11-16", gioBd: "09:00", gioKt: "11:00" },
    ],
  };
}
describe("Kiểm tra trước khi chạy", () => {
  it("50 sinh viên, phòng 30 chỗ, bắt buộc cùng giờ", () => {
    expect(checkExams(fixture(), ["CSDL"]).errors[0].error).toContain("20 chỗ");
  });
  it("chỉ đề nghị tách nhóm nếu các ca không trùng giờ đủ chỗ", () => {
    const d = fixture();
    expect(checkExams(d, ["CSDL"]).errors[0].canSplit).toBe(true);
    d.slots[1].gioBd = "08:30";
    expect(checkExams(d, ["CSDL"]).errors[0].canSplit).toBe(false);
  });
  it("không đề nghị chia ca khi thiếu phòng thi giấy", () => {
    const d = fixture();
    d.subjects = [{ ...subject, hinhThuc: "Paper" }];
    const course = checkExams(d).courses[0];
    expect(course.canSplit).toBe(false);
    expect(course.error).toContain("phòng thường");
  });
  it("cho chia hai ca liền nhau", () => {
    const check = checkExams(fixture());
    expect(check.blocked).toBe(false);
    expect(check.warnings[0].warning).toContain("2 ca");
  });
  it("không cộng hai ca giao nhau", () => {
    const d = fixture();
    d.slots[1].gioBd = "08:30";
    expect(checkExams(d).blocked).toBe(true);
  });
  it("loại phòng thiếu phần mềm và phòng bảo trì", () => {
    const d = fixture();
    d.rooms = [
      { ...lab, phanMem: [] },
      { ...lab, maPhong: "A202", tinhTrang: "Maintenance" },
    ];
    expect(checkExams(d).errors[0].rooms).toHaveLength(0);
  });
  it("phát hiện ca quá ngắn", () => {
    const d = fixture();
    d.subjects = [{ ...subject, thoiLuongPhut: 150 }];
    expect(checkExams(d).errors[0].error).toContain("150 phút");
  });
  it("phát hiện đăng ký trùng", () => {
    const d = fixture();
    d.enrollment.push(d.enrollment[0]);
    expect(checkExams(d).issues[0]).toContain("trùng");
  });
  it("lịch cá nhân giữ giờ Việt Nam khi đổi sang UTC", () => {
    const e = {
      ...subject,
      ...fixture().slots[0],
      ...lab,
      maLich: 1,
      soMay: 2,
      diem: null,
      trangThai: null,
      lyDo: null,
      phanMemPhong: [],
    } as StudentExam;
    const text = calendar([e]);
    expect(text).toContain("DTSTART:20261116T000000Z");
    expect(text).toContain("DTEND:20261116T020000Z");
    expect(text).toContain("Máy 2");
  });
});
