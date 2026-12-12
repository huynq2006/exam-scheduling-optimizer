import { it, expect } from "vitest";
import { repair, type Seat } from "./incident";
import type { Dataset } from "./repository";

const data: Dataset = {
  subjects: [{maMon:"M",tenMon:"M",soTinChi:3,hinhThuc:"Practical",phanMem:[],thoiLuongPhut:60}],
  slots: [{maKhung:1,ngayThi:"2026-12-10",gioBd:"08:00",gioKt:"10:00",caThi:1}],
  rooms: ["A","B"].map(maPhong => ({maPhong,tenPhong:maPhong,toaNha:"A",tang:2,
    tinhTrang:"Working",loaiPhong:"Lab",sucChua:30,sucChuaVatLy:30,heDieuHanh:"",phanMem:[]})),
  enrollment:[], students:[],
};
const seats: Seat[] = Array.from({length:30}, (_,i) => ({
  ma_pa:5, ma_mon:"M", ma_khung:1, ma_lich:i<10?1:2, ma_phong:i<10?"A":"B",
  ma_sv:String(i), so_may:i<10?i+1:i-9, diem:null,
}));

it("merges 10 displaced students into the existing session with 20, preserving seat numbers", () => {
  const result = repair(data,seats,1,["M"]);
  expect(result).toHaveLength(30);
  expect(result.every(s => s.ma_phong==="B" && s.ma_lich===2 && s.ma_khung===1)).toBe(true);
  expect(result.slice(0,20)).toEqual(seats.slice(10));
  expect(result.slice(20).map(s=>s.so_may)).toEqual(Array.from({length:10},(_,i)=>i+21));
  expect(new Set(result.map(s=>s.ma_sv)).size).toBe(30);
});

it("keeps the 30-person limit and excludes other subjects", () => {
  expect(()=>repair(data,[...seats,{...seats[0],ma_sv:"extra"}],1,["M"])).toThrow();
  expect(()=>repair(data,seats.map(s=>s.ma_lich===2?{...s,ma_mon:"OTHER"}:s),1,["M"])).toThrow();
});
