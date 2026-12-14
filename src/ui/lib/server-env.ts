import fs from "node:fs";
import path from "node:path";

/**
 * Đọc biến môi trường phía server.
 *
 * Next.js chỉ tự nạp `.env` nằm trong `src/ui`, còn `.env` thật của dự án ở gốc
 * repo. Hàm này đọc file đó một lần rồi bổ sung vào `process.env` (không ghi đè
 * biến đã có, nên biến do môi trường/CI đặt vẫn thắng).
 *
 * CHỈ dùng trong module phía server (route handler, middleware, lib server).
 */
let loaded = false;

export function loadRootEnv(): void {
  if (loaded) return;
  loaded = true;

  const candidates = [
    path.resolve(process.cwd(), "..", "..", ".env"),
    path.resolve(process.cwd(), "..", ".env"),
    path.resolve(process.cwd(), ".env"),
  ];

  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (key && process.env[key] === undefined) process.env[key] = value;
    }
    break;
  }
}

/** Trả `undefined` cho cả trường hợp biến rỗng, để `?? fallback` hoạt động đúng. */
export function env(key: string): string | undefined {
  loadRootEnv();
  const value = process.env[key];
  return value === undefined || value === "" ? undefined : value;
}
