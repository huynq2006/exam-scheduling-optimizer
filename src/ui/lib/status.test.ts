import { expect, it, vi } from "vitest";

vi.mock("./db", () => ({
  execute: vi.fn(),
  query: vi.fn(),
}));

import { query } from "./db";
import { previewImport } from "./status";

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
