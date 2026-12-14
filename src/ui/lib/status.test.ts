import { expect, it, vi } from "vitest";

vi.mock("./db", () => ({
  execute: vi.fn(),
  masterTransaction: vi.fn(),
  query: vi.fn(),
}));

import { execute, masterTransaction, query } from "./db";
import { commitImport, previewImport, upsertStatus } from "./status";

it("rejects the entire preview when any CSV record has an unclosed quote", async () => {
  const preview = await previewImport(
    "broken.csv",
    'ma_sv,trang_thai\nSV1,CAM_THI\nSV2,"CAM_THI',
  );

  expect(preview).toMatchObject({
    tongDong: 1,
    hopLe: 0,
    khop: 0,
    khongTonTai: 0,
    trungLap: 0,
    rows: [],
    errors: [{ dong: 3, maSv: "", lyDo: "Ngoặc kép chưa được đóng." }],
  });
  expect(query).not.toHaveBeenCalled();
});

const student = { ma_sv: "SV1", ho_ten: "An", lop: "A" };
const input = { maSv: "SV1", maMon: "M1", trangThai: "CAM_THI" as const, lyDo: null };
const csv = "ma_sv,ma_mon,trang_thai\nSV1,M1,CAM_THI";

function transaction() {
  const write = vi.fn();
  const connection = { execute: write } as unknown as import("mysql2/promise").PoolConnection;
  vi.mocked(masterTransaction).mockImplementation((work) => work(connection));
  return { connection, write };
}

it("xem trước phân biệt cặp chưa đăng ký với trạng thái toàn kỳ", async () => {
  vi.mocked(query)
    .mockResolvedValueOnce([student])
    .mockResolvedValueOnce([{ ma_mon: "M1" }])
    .mockResolvedValueOnce([]);
  const result = await previewImport("qa.csv", csv + "\nSV1,,CHUA_NOP_HOC_PHI");
  expect(result.hopLe).toBe(1);
  expect(result.rows[0].loi).toContain("chưa đăng ký học phần M1");
  expect(result.rows[1].hopLe).toBe(true);
  expect(vi.mocked(query).mock.calls.slice(-3).every(([, , source]) => source === "master")).toBe(true);
});

it("kiểm tra lại đăng ký trước khi ghi từng dòng CSV", async () => {
  const { write } = transaction();
  vi.mocked(query)
    .mockResolvedValueOnce([student])
    .mockResolvedValueOnce([{ ma_mon: "M1" }])
    .mockResolvedValueOnce([{ ma_sv: "SV1", ma_mon: "M1" }])
    .mockResolvedValueOnce([{ subject: "M1", registered: null }]);
  vi.mocked(execute).mockResolvedValue({ insertId: 1, affectedRows: 1 });
  const result = await commitImport("qa.csv", csv, null);
  expect(result).toMatchObject({ soThanhCong: 0, soLoi: 1 });
  expect(result.errors[0].lyDo).toContain("chưa đăng ký");
  expect(write).not.toHaveBeenCalled();
});

it.each([
  [[], "Không tìm thấy sinh viên SV1"],
  [[{ subject: null, registered: null }], "Không tìm thấy học phần M1"],
  [[{ subject: "M1", registered: null }], "chưa đăng ký học phần M1"],
] as const)("từ chối lưu thủ công khi phạm vi sai %s", async (scope, message) => {
  const { write } = transaction();
  vi.mocked(query).mockResolvedValueOnce([...scope]);
  await expect(upsertStatus(input)).rejects.toThrow(message);
  expect(write).not.toHaveBeenCalled();
});

it("giữ đánh dấu toàn kỳ và theo môn là hai phạm vi riêng", async () => {
  const { connection, write } = transaction();
  vi.mocked(query)
    .mockResolvedValueOnce([{ subject: null, registered: null }])
    .mockResolvedValueOnce([{ subject: "M1", registered: "M1" }]);
  await upsertStatus({ ...input, maMon: null });
  await upsertStatus(input);
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining("FOR SHARE"), ["M1", "SV1"], connection);
  expect(write).toHaveBeenCalledTimes(2);
  expect(write.mock.calls.map((call) => call[1][1])).toEqual([null, "M1"]);
});
