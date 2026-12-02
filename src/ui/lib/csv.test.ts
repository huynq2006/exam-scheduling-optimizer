import { describe, expect, it } from "vitest";
import { missingColumns, parseCsv, toDraftRows } from "./csv";

describe("parseCsv", () => {
  it("keeps a quoted multiline cell in one row", () => {
    const parsed = parseCsv('ma_sv,trang_thai,ly_do\nSV1,CAM_THI,"Line one\nLine two"');

    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].cells[2]).toBe("Line one\nLine two");
    expect(parsed.errors).toEqual([]);
  });

  it("reports an unterminated quote at the starting physical line", () => {
    const parsed = parseCsv('ma_sv,trang_thai\nSV1,"CAM_THI');

    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0].line).toBe(2);
    expect(parsed.rows).toEqual([]);
  });

  it("strips a BOM and detects a comma delimiter", () => {
    const parsed = parseCsv("\uFEFFma_sv,trang_thai\nSV1,CAM_THI");

    expect(parsed.headers).toEqual(["ma_sv", "trang_thai"]);
    expect(parsed.delimiter).toBe(",");
  });

  it("detects a semicolon delimiter", () => {
    const parsed = parseCsv("ma_sv;trang_thai\nSV1;CAM_THI");

    expect(parsed.delimiter).toBe(";");
    expect(parsed.rows[0].cells).toEqual(["SV1", "CAM_THI"]);
  });

  it("unescapes doubled quotes", () => {
    const parsed = parseCsv('ma_sv,ly_do\nSV1,"He said ""no"""');

    expect(parsed.rows[0].cells[1]).toBe('He said "no"');
  });

  it("normalizes CRLF inside a quoted cell to LF", () => {
    const parsed = parseCsv('ma_sv,ly_do\r\nSV1,"Line one\r\nLine two"');

    expect(parsed.rows[0].cells[1]).toBe("Line one\nLine two");
  });

  it("skips blank physical lines while preserving row line numbers", () => {
    const parsed = parseCsv("ma_sv,trang_thai\r\n\r\nSV1,CAM_THI\r\n \r\nSV2,CAM_THI");

    expect(parsed.rows.map((row) => row.line)).toEqual([3, 5]);
  });
});

describe("CSV helpers", () => {
  it("finds required columns that are missing", () => {
    const parsed = parseCsv("ma_sv,ly_do\nSV1,Reason");

    expect(missingColumns(parsed.headers)).toEqual(["trang_thai"]);
  });

  it("preserves multiline reasons in draft rows", () => {
    const parsed = parseCsv('ma_sv,trang_thai,ly_do\nSV1,CAM_THI,"Line one\nLine two"');

    expect(toDraftRows(parsed)[0].lyDo).toBe("Line one\nLine two");
  });
});
