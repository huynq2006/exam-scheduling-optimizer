import { query } from "./db";
import { isCompatible, slotMinutes } from "./utils";
import type { Dataset } from "./repository";
import type { Slot } from "./types";
import { createHash } from "node:crypto";

export function datasetKey(data: Dataset) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

export interface Seat {
  ma_pa: number; ma_lich: number; ma_mon: string; ma_khung: number;
  ma_phong: string; ma_sv: string; so_may: number; diem: number | null;
}

export function publishedSeats() {
  return query<Seat>(`SELECT l.*, d.ma_sv, d.so_may, d.diem FROM v_lich_thi_cong_bo l
    JOIN dang_ky_thi d USING(ma_lich) ORDER BY l.ma_lich, d.so_may`, [], "master");
}

export function overlaps(a: Slot, b: Slot) {
  return a.ngayThi === b.ngayThi && a.gioBd.padEnd(8, ":00") < b.gioKt.padEnd(8, ":00")
    && b.gioBd.padEnd(8, ":00") < a.gioKt.padEnd(8, ":00");
}

// Keep every unaffected booking, including machine/seat numbers.
export function repair(data: Dataset, seats: Seat[], incident: number, sameSlot: string[]) {
  const moved = seats.filter(s => s.ma_lich === incident);
  const old = moved[0];
  if (!old) throw new Error("Ca đã chọn không thuộc lịch đang công bố.");
  const remaining = seats.filter(s => s.ma_lich !== incident);
  const students = new Set(moved.map(s => s.ma_sv));
  const slots = new Map(data.slots.map(t => [t.maKhung, t]));
  const original = slots.get(old.ma_khung)!;
  const subject = data.subjects.find(s => s.maMon === old.ma_mon)!;
  const rank = (t: Slot) => t.maKhung === old.ma_khung ? 0 : t.ngayThi === original.ngayThi ? 1 : 2;
  const eligible = data.rooms.filter(r => r.tinhTrang === "Working" && isCompatible(subject, r))
    .sort((a,b) => b.sucChua - a.sucChua);
  for (const t of [...data.slots].sort((a,b) => rank(a) - rank(b))) {
    if (slotMinutes(t.gioBd,t.gioKt) < subject.thoiLuongPhut) continue;
    if (sameSlot.includes(old.ma_mon) && remaining.some(s => s.ma_mon === old.ma_mon && s.ma_khung !== t.maKhung)) continue;
    const busy = remaining.filter(s => overlaps(t,slots.get(s.ma_khung)!));
    if (busy.some(s => students.has(s.ma_sv))) continue;
    const rooms = eligible.flatMap(room => {
      if (room.maPhong === old.ma_phong && overlaps(t, original)) return [];
      const occupants = busy.filter(s => s.ma_phong === room.maPhong);
      if (occupants.some(s => s.ma_mon !== old.ma_mon || s.ma_khung !== t.maKhung)) return [];
      const used = new Set(occupants.map(s => s.so_may));
      const free = Array.from({length: room.sucChua}, (_, i) => i + 1).filter(n => !used.has(n));
      // Historical seat numbers can exceed today's exam limit.
      const available = free.slice(0, Math.max(0, room.sucChua - occupants.length));
      return [{room, available, session: occupants[0]?.ma_lich}];
    }).sort((a,b) => Number(b.session !== undefined) - Number(a.session !== undefined));
    if (rooms.reduce((sum, r) => sum + r.available.length, 0) < moved.length) continue;
    const result = [...remaining];
    let nextId = seats.reduce((max, s) => Math.max(max, s.ma_lich), 0);
    let offset = 0;
    for (const {room, available, session} of rooms) {
      if (offset === moved.length) break;
      if (!available.length) continue;
      const id = session ?? ++nextId;
      const group = moved.slice(offset, offset + available.length);
      group.forEach((s,i) => result.push({...s, ma_lich:id, ma_phong:room.maPhong, ma_khung:t.maKhung, so_may:available[i]}));
      offset += group.length;
    }
    return result;
  }
  throw new Error("Không đủ phòng trống phù hợp để chuyển riêng nhóm này. Hãy thử xếp lại toàn kỳ với cùng sự cố.");
}
