"use client";
import { PublishedWarning } from "@/components/published-warning";
import { PAGE_TITLES } from "@/lib/page-titles";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import Link from "next/link";
import { CheckCircle2, ChevronRight, Filter, Play, X } from "lucide-react";
import type { PublishedSchedule } from "@/lib/types";
import { useDataset } from "@/lib/dataset";
import { useAllStatuses } from "@/lib/exam-status";
import { cn, formatDate, percent, weekdayOf } from "@/lib/utils";
import { caWithTime } from "@/lib/labels";
import { effectiveStatus } from "@/lib/status-shared";
import { RosterDrawer, type RosterTarget } from "@/components/roster-drawer";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  PageHeader,
  Progress,
  Table,
  selectClass,
} from "@/components/ui";

export default function SolutionPage() {
  const [result, setResult] = useState<PublishedSchedule | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [scheduleVersion, setScheduleVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/schedule/published", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Không đọc được lịch thi đang công bố.");
        return response.json() as Promise<PublishedSchedule | null>;
      })
      .then((published) => {
        if (!controller.signal.aborted) setResult(published);
      })
      .catch(() => {
        if (!controller.signal.aborted) setScheduleError("Không đọc được lịch thi đang công bố.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setScheduleLoading(false);
      });
    return () => controller.abort();
  }, [scheduleVersion]);
  const { subjects: SUBJECTS, rooms: ROOMS, slots: SLOTS, loading, error, reload } = useDataset();
  const { statuses, error: statusError, loading: statusLoading, reload: reloadStatuses } = useAllStatuses();

  const [day, setDay] = useState("all");
  const [mon, setMon] = useState("all");
  const [onlyProblem, setOnlyProblem] = useState(false);
  const [open, setOpen] = useState<RosterTarget | null>(null);

  const ROOM_BY_CODE = useMemo(() => new Map(ROOMS.map((r) => [r.maPhong, r])), [ROOMS]);
  const SLOT_BY_CODE = useMemo(() => new Map(SLOTS.map((s) => [s.maKhung, s])), [SLOTS]);
  const SUBJECT_BY_CODE = useMemo(() => new Map(SUBJECTS.map((s) => [s.maMon, s])), [SUBJECTS]);

  /**
   * Mỗi ca thi được làm giàu thêm số sinh viên bị vướng trạng thái.
   *
   * Tính từ danh sách đăng ký của bộ giải (maLich -> maSv) chứ không gọi
   * thêm API cho từng ca: 16 ca thì 16 request là lãng phí, mà dữ liệu đã
   * có sẵn trong bộ nhớ.
   */
  const [showFilters, setShowFilters] = useState(false);
  const [view, setView] = useState("rooms");
  const [room, setRoom] = useState("");
  const [shift, setShift] = useState("");
  const [building, setBuilding] = useState("");
  const [mode, setMode] = useState("");
  useEffect(() => {
    const d = new URLSearchParams(location.search).get("day");
    if (d) setDay(d);
    if (matchMedia("(max-width: 639px)").matches) setView("list");
  }, []);
  const allRows = useMemo(() => {
    if (!result) return [];
    return result.sessions
      .map((s) => {
        const slot = SLOT_BY_CODE.get(s.maKhung);
        const room = ROOM_BY_CODE.get(s.maPhong);
        const subject = SUBJECT_BY_CODE.get(s.maMon);
        const seats = result.registrations.filter((r) => r.maLich === s.maLich);

        let camThi = 0;
        let chuaNop = 0;
        for (const reg of seats) {
          const eff = effectiveStatus(statuses, reg.maSv, s.maMon);
          if (eff?.trangThai === "CAM_THI") camThi += 1;
          else if (eff?.trangThai === "CHUA_NOP_HOC_PHI") chuaNop += 1;
        }

        return {
          ...s,
          ngayThi: slot?.ngayThi ?? "",
          caThi: slot?.caThi ?? 0,
          gioBd: slot?.gioBd ?? "",
          gioKt: slot?.gioKt ?? "",
          paper: subject?.hinhThuc === "Paper",
          tenMon: subject?.tenMon ?? s.maMon,
          sucChua: room?.sucChua ?? 0,
          toaNha: room?.toaNha ?? "",
          tang: room?.tang ?? 0,
          soSv: seats.length,
          camThi,
          chuaNop,
        };
      })
      .sort(
        (a, b) =>
          a.ngayThi.localeCompare(b.ngayThi) || a.caThi - b.caThi || a.maPhong.localeCompare(b.maPhong),
      );
  }, [result, statuses, ROOM_BY_CODE, SLOT_BY_CODE, SUBJECT_BY_CODE]);

  const rooms = ROOMS.filter((r) => (!room || room === r.maPhong) && (!building || building === r.toaNha));
  const slots = SLOTS.filter(
    (t) => (day === "all" || day === t.ngayThi) && (!shift || String(t.caThi) === shift),
  ).sort((a, b) => a.ngayThi.localeCompare(b.ngayThi) || a.gioBd.localeCompare(b.gioBd));
  const rows = allRows.filter(
    (s) =>
      slots.some((t) => t.maKhung === s.maKhung) &&
      rooms.some((r) => r.maPhong === s.maPhong) &&
      (mon === "all" || mon === s.maMon) &&
      (!mode || mode === (s.paper ? "Giấy" : "Máy")) &&
      (!onlyProblem || s.camThi + s.chuaNop > 0),
  );
  function cell(s: (typeof allRows)[number]) {
    return (
      <button key={s.maLich} onClick={() => setOpen(s)} className="calendar-cell mb-1">
        <strong>{s.tenMon}</strong>
        <br />
        {s.maPhong} · {s.soSv}/{s.sucChua} · {s.paper ? "Giấy" : "Máy"}
        {s.camThi + s.chuaNop > 0 && (
          <span className="block text-amber-800">
            {s.camThi} cấm thi · {s.chuaNop} chưa nộp phí
          </span>
        )}
      </button>
    );
  }
  const weeks = new Map<string, string[]>();
  for (const d of new Set(slots.map((s) => s.ngayThi))) {
    const date = new Date(d + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const key = date.toISOString().slice(0, 10);
    weeks.set(key, [...(weeks.get(key) ?? []), d]);
  }
  if (loading || scheduleLoading || (statusLoading && !open)) {
    return (
      <>
        <PageHeader eyebrow="Tổ chức thi" title={PAGE_TITLES["published-schedule"]} desc="Đang tải dữ liệu…" />
        <Card>
          <p className="py-10 text-center text-[13px] text-ink-500">Đang tải dữ liệu…</p>
        </Card>
      </>
    );
  }

  if (error || scheduleError || statusError) {
    return (
      <>
        <PageHeader eyebrow="Tổ chức thi" title={PAGE_TITLES["published-schedule"]} desc="Không đọc được dữ liệu." />
        <Card>
          <div className="py-8 text-center">
            <p className="text-[13px] font-medium text-rose-700">Không kết nối được cơ sở dữ liệu</p>
            <p className="mx-auto mt-2 max-w-lg text-[12.5px] leading-relaxed text-ink-500">
              {scheduleError ?? statusError ?? error}
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-4"
              onClick={() => {
                if (error) reload();
                if (statusError) reloadStatuses();
                if (scheduleError) {
                  setScheduleError(null);
                  setScheduleLoading(true);
                  setScheduleVersion((version) => version + 1);
                }
              }}
            >
              Thử lại
            </Button>
          </div>
        </Card>
      </>
    );
  }

  if (!result) {
    return (
      <>
        <PageHeader eyebrow="Tổ chức thi" title={PAGE_TITLES["published-schedule"]} desc="Lịch sẽ hiện ở đây sau khi công bố." />
        <Card>
          <EmptyState title="Chưa công bố lịch thi" icon={<Play className="h-6 w-6" />} />
          <div className="flex justify-center pb-6">
            <Link href="/schedule-run">
              <Button variant="primary">
                <Play className="h-4 w-4" />
                Lập lịch thi
              </Button>
            </Link>
          </div>
        </Card>
      </>
    );
  }

  const days = Array.from(new Set(SLOTS.map((s) => s.ngayThi)))
    .filter(Boolean)
    .sort();
  const subjectsUsed = Array.from(new Set(result.sessions.map((s) => s.maMon))).sort();

  const totalSeats = result.registrations.length;

  // Tổng số lượt dự thi bị ảnh hưởng, tính trên toàn bộ lịch chứ không chỉ dòng đang lọc.
  let totalCamThi = 0;
  let totalChuaNop = 0;
  for (const s of result.sessions) {
    for (const reg of result.registrations.filter((r) => r.maLich === s.maLich)) {
      const eff = effectiveStatus(statuses, reg.maSv, s.maMon);
      if (eff?.trangThai === "CAM_THI") totalCamThi += 1;
      else if (eff?.trangThai === "CHUA_NOP_HOC_PHI") totalChuaNop += 1;
    }
  }

  const perDay = days.map((d) => {
    const daySessions = result.sessions.filter((s) => SLOT_BY_CODE.get(s.maKhung)?.ngayThi === d);
    const seats = daySessions.reduce(
      (a, s) => a + result.registrations.filter((r) => r.maLich === s.maLich).length,
      0,
    );
    const cap = daySessions.reduce((a, s) => a + (ROOM_BY_CODE.get(s.maPhong)?.sucChua ?? 0), 0);
    return { day: d, sessions: daySessions.length, seats, cap, load: percent(seats, cap) };
  });

  return (
    <>
      <PageHeader
        eyebrow="Tổ chức thi"
        title={PAGE_TITLES["published-schedule"]}
        desc={`Lịch #${result.maPa} · ${totalSeats} lượt thi · ${result.sessions.length} lượt phòng trong ${days.length} ngày`}
      />
      <PublishedWarning schedule={result} />
      <Card>
        <div className="flex items-center flex-wrap gap-3 justify-between">
          <div className="flex gap-1 mb-3 flex-wrap">
            {[
              ["rooms", "Lịch theo phòng"],
              ["week", "Lịch theo tuần"],
              ["list", "Danh sách ca thi"],
            ].map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                aria-pressed={key === view}
                variant={key === view ? "primary" : "secondary"}
                onClick={() => setView(key)}
              >
                {label}
              </Button>
            ))}
          </div>
          <p className="mb-3 text-sm text-ink-600">
            Chọn một ca để xem sinh viên, sửa trạng thái hoặc đổi phòng.
          </p>
        </div>
        <details open={showFilters} onToggle={(e) => setShowFilters(e.currentTarget.open)}>
          <summary className="cursor-pointer text-sm font-medium mb-2">
            Bộ lọc lịch thi · {rows.length}/{allRows.length} lượt phòng{" "}
            {[
              day !== "all" ? formatDate(day) : "",
              mon !== "all" ? mon : "",
              building,
              room,
              shift ? "Ca " + shift : "",
              mode,
              onlyProblem ? "Có đánh dấu" : "",
            ]
              .filter(Boolean)
              .map((x) => " · " + x)}
          </summary>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-3 sm:items-end">
            <Field label="Ngày thi">
              <select className={selectClass} value={day} onChange={(e) => setDay(e.target.value)}>
                <option value="all">Tất cả ngày</option>
                {days.map((d) => (
                  <option key={d} value={d}>
                    {weekdayOf(d)}, {formatDate(d)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Học phần">
              <select className={selectClass} value={mon} onChange={(e) => setMon(e.target.value)}>
                <option value="all">Tất cả học phần</option>
                {subjectsUsed.map((m) => (
                  <option key={m} value={m}>
                    {SUBJECT_BY_CODE.get(m)?.tenMon ?? m}
                  </option>
                ))}
              </select>
            </Field>
            {(
              [
                [
                  "Tòa nhà",
                  building,
                  (v: string) => {
                    setBuilding(v);
                    setRoom("");
                  },
                  ROOMS.map((r) => r.toaNha),
                ],
                [
                  "Phòng",
                  room,
                  setRoom,
                  ROOMS.filter((r) => !building || building === r.toaNha).map((r) => r.maPhong),
                ],
                ["Ca", shift, setShift, SLOTS.map((t) => String(t.caThi))],
                ["Hình thức", mode, setMode, ["Giấy", "Máy"]],
              ] as const
            ).map(([label, v, set, values]) => (
              <Field label={label} key={label}>
                <select className={selectClass} value={v} onChange={(e) => set(e.target.value)}>
                  <option value="">Tất cả</option>
                  {Array.from(new Set(values))
                    .sort()
                    .map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                </select>
              </Field>
            ))}
            <div className="col-span-full flex flex-wrap items-center gap-2 pb-0.5">
              <label className="flex cursor-pointer items-center gap-1.5 text-[12.5px] text-ink-600">
                <input
                  type="checkbox"
                  checked={onlyProblem}
                  onChange={(e) => setOnlyProblem(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-ink-300 text-accent-600 focus:ring-accent-400"
                />
                Có sinh viên bị cấm thi ({totalCamThi} lượt) hoặc chưa nộp học phí ({totalChuaNop} lượt)
              </label>
              <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-500">
                <Filter className="h-3.5 w-3.5" />
                {rows.length}/{result.sessions.length} lượt phòng
              </span>
              {day !== "all" || mon !== "all" || onlyProblem || room || building || shift || mode ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDay("all");
                    setMon("all");
                    setOnlyProblem(false);
                    setRoom("");
                    setBuilding("");
                    setShift("");
                    setMode("");
                  }}
                >
                  <X className="h-3.5 w-3.5" />
                  Bỏ lọc
                </Button>
              ) : null}
            </div>
          </div>
        </details>
      </Card>

      <Card className="mt-4" padded={false}>
        {!rows.length && (onlyProblem || mon !== "all" || mode) ? (
          <EmptyState
            title="Không có ca nào khớp bộ lọc"
            desc="Mở Bộ lọc lịch thi và chọn Bỏ lọc để xem toàn bộ lịch."
          />
        ) : view === "rooms" ? (
          <div className="overflow-auto max-h-[65vh]">
            <table className="text-sm w-full border-separate border-spacing-0 text-left">
              <thead className="sticky top-0 z-20 bg-ink-50">
                <tr>
                  <th className="sticky left-0 bg-ink-50 p-3">Ngày và ca thi</th>
                  {rooms.map((r) => (
                    <th className="min-w-40 p-2" key={r.maPhong}>
                      {r.maPhong}
                      <small className="block font-normal">
                        {r.loaiPhong === "Lab" ? "Máy" : "Giấy"} · {r.sucChua} chỗ
                      </small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {slots.map((t) => (
                  <tr key={t.maKhung}>
                    <th className="sticky left-0 bg-white min-w-32 border-t p-2 text-xs">
                      {formatDate(t.ngayThi)} · Ca {t.caThi}
                      <div className="font-normal">
                        {t.gioBd} - {t.gioKt}
                      </div>
                    </th>
                    {rooms.map((r) => {
                      const visible = rows.filter((s) => s.maPhong === r.maPhong && s.maKhung === t.maKhung);
                      const busy = allRows.some(
                        (s) =>
                          s.maPhong === r.maPhong &&
                          s.ngayThi === t.ngayThi &&
                          s.gioBd < t.gioKt &&
                          s.gioKt > t.gioBd,
                      );
                      return (
                        <td
                          key={r.maPhong}
                          className="border-t border-l p-1 text-center text-ink-500 text-xs"
                        >
                          {visible.length
                            ? visible.map(cell)
                            : busy
                              ? "Đã có lịch"
                              : r.tinhTrang === "Maintenance"
                                ? "Bảo trì"
                                : "Trống"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : view === "week" ? (
          Array.from(weeks, ([key, dates]) => (
            <section className="p-3 overflow-auto" key={key}>
              <h3 className="font-semibold mb-2 text-sm">Tuần bắt đầu {formatDate(key)}</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th>Giờ thi</th>
                    {dates.map((d) => (
                      <th className="p-2 min-w-40" key={d}>
                        {weekdayOf(d)} · {formatDate(d)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from(
                    new Set(
                      slots.filter((t) => dates.includes(t.ngayThi)).map((t) => t.gioBd + " - " + t.gioKt),
                    ),
                  )
                    .sort()
                    .map((time) => (
                      <tr key={time}>
                        <th className="whitespace-nowrap p-2 text-xs">{time}</th>
                        {dates.map((d) => (
                          <td className="border p-1 align-top" key={d}>
                            {rows
                              .filter((s) => s.ngayThi === d && s.gioBd + " - " + s.gioKt === time)
                              .map(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
            </section>
          ))
        ) : rows.length ? (
          <>
            <div className="sm:hidden p-3">
              {rows.map((s) => (
                <div key={s.maLich} className="mb-3 text-xs">
                  {formatDate(s.ngayThi)} · {caWithTime(s.caThi, s.gioBd, s.gioKt)}
                  {cell(s)}
                </div>
              ))}
            </div>
            <div className="hidden sm:block">
              <Table>
                <thead>
                  <tr>
                    <th>Ngày và ca thi</th>
                    <th>Học phần</th>
                    <th>Phòng thi</th>
                    <th className="text-right">Sĩ số</th>
                    <th className="text-center">Trạng thái dự thi</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => {
                    const free = s.sucChua - s.soSv;
                    const hasProblem = s.camThi > 0 || s.chuaNop > 0;
                    return (
                      <tr
                        key={s.maLich}
                        onClick={() =>
                          setOpen({
                            maLich: s.maLich,
                            tenMon: s.tenMon,
                            maMon: s.maMon,
                            ngayThi: s.ngayThi,
                            caThi: s.caThi,
                            gioBd: s.gioBd,
                            gioKt: s.gioKt,
                            maPhong: s.maPhong,
                            toaNha: s.toaNha,
                            tang: s.tang,
                            sucChua: s.sucChua,
                            paper: s.paper,
                          })
                        }
                        className={cn(
                          "cursor-pointer transition-colors",
                          s.camThi > 0
                            ? "bg-rose-50/60 hover:bg-rose-50"
                            : s.chuaNop > 0
                              ? "bg-amber-50/50 hover:bg-amber-50"
                              : "",
                        )}
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setOpen(s);
                          }
                        }}
                        title="Xem danh sách sinh viên"
                      >
                        <td className="whitespace-nowrap">
                          <span className="font-medium text-ink-800">
                            {weekdayOf(s.ngayThi)}, {formatDate(s.ngayThi)}
                          </span>
                          <span className="ml-1.5 text-[11.5px] text-ink-400">
                            {caWithTime(s.caThi, s.gioBd, s.gioKt)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap">
                          <span className="font-medium text-ink-800">{s.tenMon}</span>
                          <span className="ml-1.5 font-mono text-[11.5px] text-ink-400">{s.maMon}</span>
                        </td>
                        <td className="whitespace-nowrap text-[12.5px]">
                          {s.maPhong}
                          <span className="ml-1 text-ink-400">
                            · {s.toaNha}, tầng {s.tang}
                          </span>
                        </td>
                        <td className="whitespace-nowrap text-right tabular-nums">
                          <span className="font-medium">{s.soSv}</span>
                          <span className="text-ink-400">/{s.sucChua}</span>
                          {free < 0 && <span className="ml-1 text-rose-700">Vượt {-free} chỗ</span>}
                          {free > 0 ? (
                            <span className="ml-1 text-[11px] text-ink-400">· {free} trống</span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap">
                          <div className="flex flex-wrap items-center justify-center gap-1.5">
                            {s.camThi ? <Badge tone="danger">{s.camThi} cấm thi</Badge> : null}
                            {s.chuaNop ? <Badge tone="warning">{s.chuaNop} chưa nộp HP</Badge> : null}
                            {!hasProblem ? (
                              <span className="inline-flex items-center gap-1 text-[11.5px] text-emerald-600">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Bình thường
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="text-right">
                          <ChevronRight className="ml-auto h-4 w-4 text-ink-300" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          </>
        ) : (
          <EmptyState
            title="Không có ca thi nào khớp bộ lọc"
            desc="Mở Bộ lọc lịch thi rồi chọn Bỏ lọc để xem cả kỳ thi."
            icon={<Filter className="h-6 w-6" />}
          />
        )}
      </Card>

      <Card className="mt-4">
        <CardHeader
          title="Tỷ lệ sử dụng chỗ thi theo ngày"
          desc="Chỉ tính những phòng có tổ chức thi trong từng ca."
        />
        <div className="mt-4 space-y-3">
          {perDay.map((d) => (
            <div key={d.day}>
              <div className="mb-1.5 flex items-baseline justify-between gap-3">
                <span className="text-[12.5px] font-medium text-ink-700">
                  {weekdayOf(d.day)}, {formatDate(d.day)}
                </span>
                <span className="text-[11.5px] tabular-nums text-ink-400">
                  {d.sessions} lượt phòng · {d.seats}/{d.cap} chỗ · {d.load}%
                </span>
              </div>
              <Progress value={d.load} tone={d.load > 90 ? "warning" : "info"} />
            </div>
          ))}
        </div>
      </Card>

      <RosterDrawer
        target={open}
        statuses={statuses}
        incident={open && <Repair key={open.maLich} target={open} />}
        onStatusChanged={reloadStatuses}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

function Repair({ target }: { target: RosterTarget }) {
  const { params, runSolver } = useApp();
  const { subjects } = useDataset();
  const [busy, setBusy] = useState(false);
  const [response, setResponse] = useState<{ ok: boolean; message: string }>();
  async function repair(localRepair: boolean) {
    setBusy(true);
    setResponse(undefined);
    try {
      setResponse(
        await runSolver({
          ...params,
          sameSlot: params.sameSlot ?? subjects.filter((s) => s.hinhThuc === "Paper").map((s) => s.maMon),
          incident: target.maLich,
          localRepair,
        }),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="p-4 bg-amber-50 text-sm">
      <summary className="cursor-pointer font-medium">
        Xử lý sự cố phòng {target.maPhong} · {formatDate(target.ngayThi)} · Ca {target.caThi}
      </summary>
      <p className="my-2">
        Chuyển riêng nhóm này sang phòng khác hoặc xếp lại cả kỳ. Lịch đang công bố giữ nguyên cho đến khi bạn
        duyệt bản nháp.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => repair(true)}>
          Tìm phòng khác cho nhóm này
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => repair(false)}>
          Tạo lại lịch cả kỳ
        </Button>
      </div>
      <p role="status">
        {busy ? "Đang tạo phương án…" : response?.message}{" "}
        {response?.ok && (
          <Link href="/review" className="underline">
            Duyệt phương án
          </Link>
        )}
      </p>
    </details>
  );
}
