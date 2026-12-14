import { beforeEach, describe, expect, it } from "vitest";
import {
  LOCK_MS,
  MAX_ATTEMPTS,
  WINDOW_MS,
  consumeLoginAttempt,
  resetLoginAttempts,
  resetLoginLimiter,
} from "./rate-limit";

/**
 * Bộ đếm chống dò mật khẩu. Dùng mốc thời gian truyền vào (`now`) để test
 * không phải chờ thật.
 */

const KEY = "127.0.0.1:giaovu";
const T0 = 1_700_000_000_000;

beforeEach(() => {
  resetLoginLimiter();
});

describe("consumeLoginAttempt", () => {
  it(`cho phép ${MAX_ATTEMPTS} lần đầu trong một cửa sổ`, () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      const result = consumeLoginAttempt(KEY, T0 + i * 1000);
      expect(result.allowed).toBe(true);
      expect(result.remaining).toBe(MAX_ATTEMPTS - i - 1);
    }
  });

  it("chặn lần vượt ngưỡng và trả thời gian chờ", () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) consumeLoginAttempt(KEY, T0 + i * 1000);

    const blocked = consumeLoginAttempt(KEY, T0 + MAX_ATTEMPTS * 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBe(Math.ceil(LOCK_MS / 1000));
  });

  it("vẫn chặn trong suốt thời gian khoá", () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) consumeLoginAttempt(KEY, T0 + i * 1000);
    consumeLoginAttempt(KEY, T0 + MAX_ATTEMPTS * 1000);

    const halfway = consumeLoginAttempt(KEY, T0 + MAX_ATTEMPTS * 1000 + LOCK_MS / 2);
    expect(halfway.allowed).toBe(false);
    expect(halfway.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("mở lại sau khi hết thời gian khoá", () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) consumeLoginAttempt(KEY, T0 + i * 1000);
    consumeLoginAttempt(KEY, T0 + MAX_ATTEMPTS * 1000);

    const afterLock = consumeLoginAttempt(KEY, T0 + MAX_ATTEMPTS * 1000 + LOCK_MS + 1);
    expect(afterLock.allowed).toBe(true);
    expect(afterLock.remaining).toBe(MAX_ATTEMPTS - 1);
  });

  it("hết cửa sổ (không bị khoá) thì đếm lại từ đầu", () => {
    for (let i = 0; i < 3; i += 1) consumeLoginAttempt(KEY, T0 + i * 1000);

    const fresh = consumeLoginAttempt(KEY, T0 + WINDOW_MS + 1);
    expect(fresh.allowed).toBe(true);
    expect(fresh.remaining).toBe(MAX_ATTEMPTS - 1);
  });

  it("khoá theo từng khoá riêng biệt", () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) consumeLoginAttempt(KEY, T0 + i * 1000);
    expect(consumeLoginAttempt(KEY, T0 + 60_000).allowed).toBe(false);

    // Người dùng khác (IP khác) không bị ảnh hưởng.
    expect(consumeLoginAttempt("10.0.0.9:giaovu", T0 + 60_000).allowed).toBe(true);
  });
});

describe("resetLoginAttempts", () => {
  it("xoá bộ đếm sau khi đăng nhập thành công", () => {
    for (let i = 0; i < MAX_ATTEMPTS - 1; i += 1) consumeLoginAttempt(KEY, T0 + i * 1000);

    resetLoginAttempts(KEY);

    const afterReset = consumeLoginAttempt(KEY, T0 + 30_000);
    expect(afterReset.allowed).toBe(true);
    expect(afterReset.remaining).toBe(MAX_ATTEMPTS - 1);
  });

  it("mở khoá ngay cả khi đang trong thời gian phạt", () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) consumeLoginAttempt(KEY, T0 + i * 1000);
    expect(consumeLoginAttempt(KEY, T0 + 60_000).allowed).toBe(false);

    resetLoginAttempts(KEY);

    expect(consumeLoginAttempt(KEY, T0 + 60_000).allowed).toBe(true);
  });
});
