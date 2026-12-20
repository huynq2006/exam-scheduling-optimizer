import { describe, expect, it } from "vitest";
import { explainUnscheduledConflicts } from "./solve-diagnostics";
import type { Dataset } from "./repository";

function fixture(overlappingSlots: boolean): Dataset {
  return {
    students: [
      {
        maSv: "SV1",
        hoTen: "Nguyễn An",
        ngaySinh: "2004-01-01",
        gioiTinh: "Nam",
        email: "sv1@example.edu.vn",
        lop: "CNTT1",
        khoa: "CNTT",
      },
    ],
    subjects: [
      {
        maMon: "M1",
        tenMon: "Môn A",
        soTinChi: 3,
        thoiLuongPhut: 60,
        hinhThuc: "On-screen",
        phanMem: [],
      },
      {
        maMon: "M2",
        tenMon: "Môn B",
        soTinChi: 3,
        thoiLuongPhut: 60,
        hinhThuc: "On-screen",
        phanMem: [],
      },
    ],
    rooms: [],
    enrollment: [],
    slots: [
      { maKhung: 1, ngayThi: "2027-01-04", caThi: 1, gioBd: "07:00", gioKt: "09:00" },
      ...(overlappingSlots
        ? [{ maKhung: 2, ngayThi: "2027-01-04", caThi: 2, gioBd: "08:00", gioKt: "10:00" }]
        : []),
    ],
  };
}

describe("explainUnscheduledConflicts", () => {
  it("explains a second exam left unscheduled when only one slot exists", () => {
    const details = explainUnscheduledConflicts(
      fixture(false),
      [{ maSv: "SV1", maMon: "M2" }],
      [{ ma_lich: 1, ma_mon: "M1", ma_khung: 1 }],
      [{ ma_sv: "SV1", ma_lich: 1 }],
    );

    expect(details).toEqual([
      "Nguyễn An (SV1) chưa xếp được Môn B (M2): tất cả ca đủ thời lượng đều trùng với Môn A (M1), 04/01/2027 07:00–09:00",
    ]);
  });

  it("explains two distinct slots when every slot overlaps the student's scheduled exam", () => {
    const details = explainUnscheduledConflicts(
      fixture(true),
      [{ maSv: "SV1", maMon: "M2" }],
      [{ ma_lich: 1, ma_mon: "M1", ma_khung: 1 }],
      [{ ma_sv: "SV1", ma_lich: 1 }],
    );

    expect(details[0]).toContain("tất cả ca đủ thời lượng đều trùng");
    expect(details[0]).toContain("Môn A (M1), 04/01/2027 07:00–09:00");
  });

  it("does not claim a student conflict when another suitable slot is free", () => {
    const data = fixture(true);
    data.slots.push({
      maKhung: 3,
      ngayThi: "2027-01-04",
      caThi: 3,
      gioBd: "13:00",
      gioKt: "15:00",
    });

    expect(
      explainUnscheduledConflicts(
        data,
        [{ maSv: "SV1", maMon: "M2" }],
        [{ ma_lich: 1, ma_mon: "M1", ma_khung: 1 }],
        [{ ma_sv: "SV1", ma_lich: 1 }],
      ),
    ).toEqual([]);
  });
});
