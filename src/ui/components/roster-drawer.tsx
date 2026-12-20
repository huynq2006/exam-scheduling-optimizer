"use client";

import { useEffect, useMemo, useState } from "react";
import { StatusForm } from "./status-form";
import { Search, Users } from "lucide-react";
import { useRoster, useStatusMutations } from "@/lib/exam-status";
import { effectiveStatus } from "@/lib/status-shared";
import { examStatusOf, rowToneClass } from "@/lib/labels";
import { cn } from "@/lib/utils";
import type { RosterEntry, SolveRegistration, Student, StudentExamStatus } from "@/lib/types";
import { Badge, Button, EmptyState, Table, inputClass } from "./ui";
import { Drawer, StatusPill } from "./status-ui";

type Filter = "all" | "CAM_THI" | "CHUA_NOP_HOC_PHI" | "BINH_THUONG";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "Tất cả" },
  { id: "CAM_THI", label: "Cấm thi" },
  { id: "CHUA_NOP_HOC_PHI", label: "Chưa nộp học phí" },
  { id: "BINH_THUONG", label: "Bình thường" },
];

export interface RosterTarget {
  paper: boolean;
  maLich: number;
  tenMon: string;
  maMon: string;
  ngayThi: string;
  caThi: number;
  gioBd: string;
  gioKt: string;
  maPhong: string;
  toaNha: string;
  tang: number;
  sucChua: number;
}

/**
 * Bảng danh sách sinh viên của một ca thi.
 *
 * Nguyên tắc nghiệp vụ: cấm thi là ĐÁNH DẤU, không phải xoá. Sinh viên bị
 * cấm vẫn hiện trong danh sách, chỉ khác màu và có ghi chú; khi sinh viên
 * nộp học phí xong thì chỉ cần bỏ đánh dấu, không phải xếp lại ca.
 */
export function RosterDrawer({
  target,
  seats,
  students,
  statuses,
  incident,
  onStatusChanged,
  onClose,
}: {
  target: RosterTarget | null;
  seats?: SolveRegistration[];
  students?: Map<string, Student>;
  statuses?: StudentExamStatus[];
  incident?: React.ReactNode;
  onStatusChanged?: () => void;
  onClose: () => void;
}) {
  const maLich = target?.maLich ?? null;
  const useLocal = Boolean(seats);
  const { data, loading, error, reload } = useRoster(useLocal ? null : maLich);
  const {
    busy,
    error: mutateError, setError: resetMutationError,
    setStatus,
    clearStatus,
  } = useStatusMutations(() => {
    if (!useLocal) reload();
    onStatusChanged?.();
  });

  const [filter, setFilter] = useState<Filter>("all");
  const [keyword, setKeyword] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<RosterEntry | null>(null);

  useEffect(() => {
    setFilter("all");
    setKeyword("");
    setEditing(null);
  }, [maLich]);

  const roster = useMemo<RosterEntry[]>(() => {
    if (useLocal && seats && target) {
      return [...seats]
        .sort((a, b) => a.soMay - b.soMay)
        .map((seat) => {
          const st = students?.get(seat.maSv);
          const eff = statuses ? effectiveStatus(statuses, seat.maSv, target.maMon) : null;
          return {
            maSv: seat.maSv,
            hoTen: st?.hoTen ?? seat.maSv,
            lop: st?.lop ?? "—",
            khoa: st?.khoa ?? "—",
            soMay: seat.soMay,
            diem: seat.diem,
            trangThai: eff?.trangThai ?? null,
            lyDo: eff?.lyDo ?? null,
          };
        });
    }
    return data?.roster ?? [];
  }, [useLocal, seats, target, students, statuses, data?.roster]);

  const counts = useMemo(
    () => ({
      all: roster.length,
      CAM_THI: roster.filter((r) => r.trangThai === "CAM_THI").length,
      CHUA_NOP_HOC_PHI: roster.filter((r) => r.trangThai === "CHUA_NOP_HOC_PHI").length,
      BINH_THUONG: roster.filter((r) => !r.trangThai).length,
    }),
    [roster],
  );

  const rows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return roster.filter((r) => {
      if (filter === "BINH_THUONG" && r.trangThai) return false;
      if (filter !== "all" && filter !== "BINH_THUONG" && r.trangThai !== filter) return false;
      if (!kw) return true;
      return (
        r.maSv.toLowerCase().includes(kw) ||
        r.hoTen.toLowerCase().includes(kw) ||
        r.lop.toLowerCase().includes(kw)
      );
    });
  }, [roster, filter, keyword]);

  if (!target) return null;

  return (
    <Drawer
      open
      onClose={onClose}
      width="max-w-3xl"
      title={
        <span className="flex flex-wrap items-center gap-2">
          Danh sách dự thi · {target.tenMon}
          <span className="font-mono text-[12px] font-normal text-ink-400">{target.maMon}</span>
        </span>
      }
      subtitle={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>
            Ca {target.caThi} · {target.gioBd}–{target.gioKt}
          </span>
          <span className="text-ink-300">·</span>
          <span>
            Phòng {target.maPhong} ({target.toaNha}, tầng {target.tang})
          </span>
          <span className="text-ink-300">·</span>
          <span>
            {roster.length}/{target.sucChua} chỗ
          </span>
        </span>
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-500">
          <span className="tabular-nums">
            {counts.CAM_THI} cấm thi · {counts.CHUA_NOP_HOC_PHI} chưa nộp HP
          </span>
          <span className="text-ink-400">{roster.length} sinh viên</span>
        </div>
      }
    >
      {incident}
      <div className="border-b border-ink-100 px-5 py-3">
        <div className="flex flex-wrap items-center gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "focus-ring rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-colors",
                filter === f.id
                  ? "bg-ink-900 text-white"
                  : "text-ink-500 hover:bg-ink-100 hover:text-ink-800",
              )}
            >
              {f.label}
              <span className={cn("ml-1.5 tabular-nums", filter === f.id ? "text-white/70" : "text-ink-400")}>
                {counts[f.id]}
              </span>
            </button>
          ))}
        </div>

        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-300" />
          <input
            className={cn(inputClass, "pl-8 text-[13px]")}
            placeholder="Lọc trong ca này theo mã sinh viên, họ tên hoặc lớp"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
      </div>

      {notice && (
        <p role="status" className="px-5 py-2 bg-emerald-50 text-sm">
          {notice}
        </p>
      )}

      {loading ? (
        <p className="py-12 text-center text-[13px] text-ink-500">Đang đọc danh sách…</p>
      ) : error ? (
        <div className="py-10 text-center">
          <p className="text-[13px] font-medium text-rose-700">Không đọc được danh sách</p>
          <p className="mx-auto mt-1.5 max-w-md text-[12px] text-ink-500">{error}</p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={reload}>
            Thử lại
          </Button>
        </div>
      ) : rows.length ? (
        <Table>
          <thead>
            <tr>
              <th className="w-14 text-center">{target.paper ? "Ghế" : "Máy"}</th>
              <th>Mã SV</th>
              <th>Họ và tên</th>
              <th>Lớp</th>
              <th>Trạng thái dự thi</th>
              <th className="text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const meta = examStatusOf(r.trangThai);
              return (
                <tr key={r.maSv} className={cn("group", rowToneClass(r.trangThai))}>
                  <td className="text-center tabular-nums text-[12.5px] text-ink-500">{r.soMay}</td>
                  <td className="whitespace-nowrap font-mono text-[12px] text-ink-600">{r.maSv}</td>
                  <td className="whitespace-nowrap font-medium text-ink-800">{r.hoTen}</td>
                  <td className="whitespace-nowrap text-[12.5px] text-ink-600">{r.lop}</td>
                  <td className="whitespace-nowrap">
                    <StatusPill trangThai={r.trangThai} />
                    {r.lyDo ? (
                      <p className="mt-0.5 max-w-[220px] truncate text-[11px] text-ink-400" title={r.lyDo}>
                        {r.lyDo}
                      </p>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap text-right">
                    <button
                      onClick={() => {
                        resetMutationError(null);setNotice("");
                        setEditing(editing?.maSv === r.maSv ? null : r);
                      }}
                      disabled={busy}
                      className={cn(
                        "focus-ring rounded px-2 py-1 text-[12px] font-medium text-ink-500 transition-opacity hover:bg-ink-100 hover:text-ink-800",
                        editing?.maSv === r.maSv ? "opacity-100" : "text-accent-700",
                      )}
                    >
                      {meta ? "Sửa trạng thái" : "Đánh dấu"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      ) : (
        <EmptyState
          title="Không có sinh viên nào khớp bộ lọc"
          desc="Thử bỏ từ khoá hoặc chọn nhóm khác."
          icon={<Users className="h-6 w-6" />}
        />
      )}

      {editing ? (
        <div className="sticky bottom-0 border-t border-ink-200 bg-white p-4 shadow-pop">
          <StatusForm
            key={editing.maSv}
            student={editing}
            fixed
            initial={target.maMon}
            courses={[{ code: target.maMon, name: target.tenMon }]}
            records={statuses ?? []}
            busy={busy}
            error={mutateError}
            onCancel={() => setEditing(null)}
            onSave={async (course, status, note) => {
              const ok = status
                ? await setStatus({ maSv: editing.maSv, maMon: course, trangThai: status, lyDo: note })
                : await clearStatus(editing.maSv, course);
              if (ok) {
                setNotice("Đã cập nhật " + editing.hoTen + " · " + course);
                setEditing(null);
              }
            }}
          />
        </div>
      ) : null}
    </Drawer>
  );
}
