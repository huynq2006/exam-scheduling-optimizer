import { describe, expect, it } from "vitest";
import { seatLabel } from "./labels";
import { isCompatible, slotMinutes } from "./utils";
import type { Room, Subject } from "./types";

const subject: Subject = {
  maMon: "CSDL", tenMon: "Cơ sở dữ liệu", soTinChi: 3, thoiLuongPhut: 90,
  hinhThuc: "Practical", phanMem: ["SQL"],
};
const lab: Room = {
  maPhong: "A201", tenPhong: "A201", toaNha: "A", tang: 2, loaiPhong: "Lab",
  sucChua: 30, sucChuaVatLy: 60, heDieuHanh: "Windows", tinhTrang: "Working", phanMem: ["SQL"],
};

describe("Phòng và chỗ thi", () => {
  it("lọc theo loại phòng kể cả khi môn thi máy không cần phần mềm riêng", () => {
    const hall: Room = { ...lab, loaiPhong: "Classroom", phanMem: [] };
    const paper: Subject = { ...subject, hinhThuc: "Paper", phanMem: [] };
    expect(isCompatible(paper, hall)).toBe(true);
    expect(isCompatible(paper, lab)).toBe(false);
    expect(isCompatible({ ...subject, phanMem: [] }, hall)).toBe(false);
    expect(isCompatible(subject, lab)).toBe(true);
    expect(isCompatible(subject, { ...lab, phanMem: [] })).toBe(false);
  });

  it("ghi số ghế cho thi giấy và số máy cho thi máy", () => {
    expect(seatLabel("Paper", 2)).toBe("Ghế 2");
    expect(seatLabel("Practical", 2)).toBe("Máy 2");
  });

  it("không làm tròn một ca thiếu 30 giây thành đủ 60 phút", () => {
    expect(slotMinutes("08:00:30", "09:00")).toBe(59.5);
  });
});
