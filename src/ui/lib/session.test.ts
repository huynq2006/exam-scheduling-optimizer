import { beforeAll, describe, expect, it } from "vitest";
import { SESSION_TTL_SECONDS, signSession, toUser, verifySession } from "./session";
import type { User } from "./types";

/**
 * Cookie phiên là hàng rào duy nhất giữa "khách" và "giáo vụ", nên các tính chất
 * dưới đây phải luôn đúng: không sửa được nội dung, không kéo dài hạn, không tự
 * nâng quyền.
 */

const staff: User = {
  username: "giaovu",
  name: "Nguyễn Thị Mai",
  dept: "Phòng Đào tạo",
  email: "ntmai@university.edu.vn",
  role: "giaovu",
};

const student: User = {
  username: "SV20210003",
  name: "Trần Văn A",
  dept: "Lớp CNTT01 · Khoa CNTT",
  email: "a@example.edu.vn",
  role: "sinhvien",
  maSv: "SV20210003",
  lop: "CNTT01",
  khoa: "CNTT",
  khoaHoc: 2021,
};

beforeAll(() => {
  // Đặt trước khi gọi env(): biến đã có thì file .env không ghi đè.
  process.env.SESSION_SECRET = "test-secret-0123456789abcdef0123456789";
});

function decodePayload(token: string): Record<string, unknown> {
  const body = token.slice(0, token.lastIndexOf("."));
  return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
}

function encodePayload(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

describe("signSession / verifySession", () => {
  it("giữ nguyên thông tin người dùng sau khi ký và xác thực", () => {
    const payload = verifySession(signSession(staff));
    expect(payload).not.toBeNull();
    expect(payload?.username).toBe("giaovu");
    expect(payload?.role).toBe("giaovu");
    expect(toUser(payload!)).toEqual(staff);
  });

  it("giữ thông tin riêng của sinh viên", () => {
    const payload = verifySession(signSession(student));
    expect(toUser(payload!)).toEqual(student);
  });

  it("đặt hạn 8 giờ kể từ lúc ký", () => {
    const before = Math.floor(Date.now() / 1000);
    const payload = verifySession(signSession(staff));
    expect(payload!.exp).toBeGreaterThanOrEqual(before + SESSION_TTL_SECONDS - 2);
    expect(payload!.exp).toBeLessThanOrEqual(before + SESSION_TTL_SECONDS + 2);
  });

  it("không chấp nhận token bị đổi nội dung (nâng quyền)", () => {
    const token = signSession(student);
    const tampered = encodePayload({ ...decodePayload(token), role: "giaovu" });
    const forged = `${tampered}.${token.slice(token.lastIndexOf(".") + 1)}`;
    expect(verifySession(forged)).toBeNull();
  });

  it("không chấp nhận token bị kéo dài hạn", () => {
    const token = signSession(student);
    const farFuture = Math.floor(Date.now() / 1000) + 10 * 365 * 24 * 3600;
    const tampered = encodePayload({ ...decodePayload(token), exp: farFuture });
    const forged = `${tampered}.${token.slice(token.lastIndexOf(".") + 1)}`;
    expect(verifySession(forged)).toBeNull();
  });

  it("không chấp nhận chữ ký của token khác", () => {
    const mine = signSession(student);
    const other = signSession(staff);
    const mixed = `${mine.slice(0, mine.lastIndexOf("."))}.${other.slice(other.lastIndexOf(".") + 1)}`;
    expect(verifySession(mixed)).toBeNull();
  });

  it("từ chối token đã hết hạn", () => {
    expect(verifySession(signSession(student, -1))).toBeNull();
  });

  it("từ chối chuỗi rỗng, sai định dạng, hoặc vai trò lạ", () => {
    expect(verifySession(undefined)).toBeNull();
    expect(verifySession(null)).toBeNull();
    expect(verifySession("")).toBeNull();
    expect(verifySession("khong-co-dau-cham")).toBeNull();
    expect(verifySession("abc.")).toBeNull();

    const weirdRole = signSession({ ...student, role: "admin" as unknown as User["role"] });
    expect(verifySession(weirdRole)).toBeNull();
  });
});
