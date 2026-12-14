"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, BarChart3, Download, FlaskConical, Loader2, Play, Sparkles } from "lucide-react";
import { useApp } from "@/lib/store";
import { useDataset } from "@/lib/dataset";
import { formatDateTime } from "@/lib/utils";
import { Badge, Button, Card, CardHeader, PageHeader, Stat } from "@/components/ui";

/**
 * Đối chứng CP-SAT vs GA trên dữ liệu đang có trong DB.
 *
 * Hai chế độ:
 *   - "1 lần": chạy mỗi bộ giải một lần với seed hiện tại.
 *   - "3 seed": chạy lặp 3 seed rồi lấy trung bình (GA dao động theo seed, nên đây là
 *     cách so sánh công bằng hơn).
 *
 * KHÔNG ghi gì vào DB: cả hai bộ giải chỉ chạy trong bộ nhớ (compare_cli.py).
 */

interface SolverRow {
  algorithm: string;
  status: string;
  wall_time: number;
  solver_time: number;
  objective: number | null;
  best_bound: number | null;
  generations?: number | null;
  sessions: number;
  rooms_opened: number;
  registrations: number;
  unscheduled: number;
  subjects_scheduled: number;
  daily_excess: number;
  short_rest: number;
  room_sessions: number;
  peak_rooms: number;
  violations: Record<string, number>;
  total_violations: number;
  feasible: boolean;
}

interface CompareResult {
  instance: {
    students: number;
    subjects: number;
    rooms: number;
    slots: number;
    enrollments: number;
    seats: number;
  };
  cp_sat: SolverRow;
  ga: SolverRow;
  verdict: string;
  python?: string;
  params: { timeLimit: number; gaTimeLimit: number; seed: number; gaPopulation: number };
}

interface Aggregate {
  seeds: number[];
  cp: Record<string, number>;
  ga: Record<string, number>;
  wins: { cp_sat: number; ga: number; tie: number };
}

const NUMERIC_KEYS = [
  "objective",
  "daily_excess",
  "short_rest",
  "room_sessions",
  "peak_rooms",
  "wall_time",
  "unscheduled",
  "registrations",
  "sessions",
  "rooms_opened",
  "total_violations",
] as const;

function aggregate(results: CompareResult[]): Aggregate {
  const acc: Aggregate = {
    seeds: results.map((r) => r.params.seed),
    cp: {},
    ga: {},
    wins: { cp_sat: 0, ga: 0, tie: 0 },
  };
  for (const key of NUMERIC_KEYS) {
    acc.cp[key] = average(results.map((r) => Number(r.cp_sat[key] ?? 0)));
    acc.ga[key] = average(results.map((r) => Number(r.ga[key] ?? 0)));
  }
  for (const r of results) {
    const cpKey = [r.cp_sat.unscheduled, r.cp_sat.total_violations, r.cp_sat.objective ?? 0];
    const gaKey = [r.ga.unscheduled, r.ga.total_violations, r.ga.objective ?? 0];
    const a = cpKey.join(",");
    const b = gaKey.join(",");
    if (a < b) acc.wins.cp_sat += 1;
    else if (b < a) acc.wins.ga += 1;
    else acc.wins.tie += 1;
  }
  return acc;
}

function average(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function pick(a: number, b: number, direction: "lower" | "higher"): "CP-SAT" | "GA" | "hòa" {
  if (a === b) return "hòa";
  const cpBetter = direction === "lower" ? a < b : a > b;
  return cpBetter ? "CP-SAT" : "GA";
}

/** Giá trị số an toàn: bản ghi cũ có thể thiếu chỉ số, tránh in "undefined"/"NaN". */
function fmtNumber(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return Number.isInteger(value) ? `${value}` : value.toFixed(2);
}

/** So sánh 2 giá trị và trả về bên tốt hơn, dùng cho bảng chi tiết. */
function betterOf(key: string, cp: SolverRow, ga: SolverRow): string {
  const a = cp[key as keyof SolverRow];
  const b = ga[key as keyof SolverRow];
  const aNum = typeof a === "number" && Number.isFinite(a) ? a : null;
  const bNum = typeof b === "number" && Number.isFinite(b) ? b : null;
  // Bản ghi cũ trong DB có thể thiếu chỉ số mới thêm — không so sánh khi thiếu dữ liệu.
  if (aNum === null || bNum === null) return "—";
  if (key === "registrations") return pick(aNum, bNum, "higher");
  if (
    key === "wall_time" ||
    key === "unscheduled" ||
    key === "daily_excess" ||
    key === "short_rest" ||
    key === "room_sessions" ||
    key === "peak_rooms" ||
    key === "total_violations" ||
    key === "objective"
  ) {
    return pick(aNum, bNum, "lower");
  }
  return "—";
}

/** Hai thanh ngang so sánh trực quan một chỉ số. */
function MetricBar({
  label,
  cp,
  ga,
  unit = "",
  lowerBetter = true,
  hint,
}: {
  label: string;
  cp: number | null | undefined;
  ga: number | null | undefined;
  unit?: string;
  lowerBetter?: boolean;
  hint?: string;
}) {
  // Chỉ số có thể vắng trong bản ghi so sánh cũ: hiện "—" thay vì làm sập trang.
  const cpValue = typeof cp === "number" && Number.isFinite(cp) ? cp : null;
  const gaValue = typeof ga === "number" && Number.isFinite(ga) ? ga : null;
  const max = Math.max(cpValue ?? 0, gaValue ?? 0, 1e-9);
  const winner =
    cpValue === null || gaValue === null ? "—" : pick(cpValue, gaValue, lowerBetter ? "lower" : "higher");
  const delta =
    cpValue !== null && gaValue !== null && cpValue !== 0
      ? ((gaValue - cpValue) / Math.max(Math.abs(cpValue), Math.abs(gaValue))) * 100
      : 0;
  const fmt = (v: number | null) =>
    v === null ? "—" : Number.isInteger(v) ? `${v}` : v.toFixed(2);

  return (
    <div className="rounded-lg border border-ink-200 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12.5px] font-medium text-ink-700">{label}</p>
        <span
          className={`text-[11px] font-semibold ${
            winner === "CP-SAT" ? "text-emerald-700" : winner === "GA" ? "text-amber-700" : "text-ink-400"
          }`}
        >
          {winner === "—" ? "thiếu dữ liệu" : winner === "hòa" ? "hòa" : `${winner} tốt hơn`}
          {winner !== "—" && winner !== "hòa" && Math.abs(delta) >= 0.5
            ? ` · ${Math.abs(delta).toFixed(1)}%`
            : ""}
        </span>
      </div>

      <div className="mt-2 space-y-1.5">
        {[
          { name: "CP-SAT", value: cpValue, tone: "bg-emerald-500" },
          { name: "GA", value: gaValue, tone: "bg-sky-500" },
        ].map((row) => (
          <div key={row.name} className="flex items-center gap-2">
            <span className="w-[52px] shrink-0 text-[11px] text-ink-400">{row.name}</span>
            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-ink-100">
              <div
                className={`h-full rounded-full ${row.tone} transition-all`}
                style={{ width: row.value === null ? "0%" : `${Math.max(2, (row.value / max) * 100)}%` }}
              />
            </div>
            <span className="w-[76px] shrink-0 text-right text-[11.5px] font-semibold tabular-nums text-ink-700">
              {fmt(row.value)}
              {row.value === null ? "" : unit}
            </span>
          </div>
        ))}
      </div>

      {hint ? <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-400">{hint}</p> : null}
    </div>
  );
}

export default function AlgorithmComparePage() {
  const { params } = useApp();
  const { subjects, rooms, slots, enrollment, loading, error: dataError } = useDataset();

  const [mode, setMode] = useState<"single" | "multiseed">("single");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [single, setSingle] = useState<CompareResult | null>(null);
  const [multi, setMulti] = useState<{ results: CompareResult[]; agg: Aggregate } | null>(null);
  /** Kết quả đọc từ DB (sinh ra khi bấm "Xếp lịch" ở chế độ chạy cả hai thuật toán). */
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const autoRan = useRef(false);

  const workingRooms = rooms.filter((r) => r.tinhTrang === "Working").length;

  const runOnce = useCallback(
    async (seed: number): Promise<CompareResult> => {
      const res = await fetch("/api/solve/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...params,
          seed,
          gaTimeLimit: params.timeLimit,
          gaPopulation: params.gaPopulation ?? 40,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        const detail = Array.isArray(body?.detail) ? body.detail.join(" · ") : body?.detail;
        throw new Error([body?.error, detail].filter(Boolean).join(" — ") || `Lỗi ${res.status}`);
      }
      return body as CompareResult;
    },
    [params],
  );

  const run = useCallback(async () => {
    if (running) return;
    setRunning(true);
    setError(null);
    setSavedNote(null);
    setSavedAt(null);
    try {
      if (mode === "single") {
        setProgress("Đang chạy CP-SAT và GA song song…");
        setSingle(await runOnce(params.seed));
        setMulti(null);
      } else {
        const results: CompareResult[] = [];
        for (const seed of [1, 2, 3]) {
          setProgress(`Đang chạy seed ${seed}/3…`);
          results.push(await runOnce(seed));
        }
        setMulti({ results, agg: aggregate(results) });
        setSingle(null);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProgress(null);
      setRunning(false);
    }
  }, [mode, params, runOnce, running]);

  /**
   * Xuất kết quả đang hiển thị thành một file HTML tự chứa (tải về máy).
   * Không chạy lại bộ giải: route chỉ dựng báo cáo từ dữ liệu client đang có.
   */
  const exportReport = useCallback(async () => {
    if (exporting) return;
    const rows = single
      ? [
          { ...single.cp_sat, seed: single.params.seed },
          { ...single.ga, seed: single.params.seed },
        ]
      : (multi?.results.flatMap((r) => [
          { ...r.cp_sat, seed: r.params.seed },
          { ...r.ga, seed: r.params.seed },
        ]) ?? []);
    const instance = single?.instance ?? multi?.results[0]?.instance;
    if (!rows.length || !instance) return;

    setExporting(true);
    setError(null);
    try {
      const res = await fetch("/api/solve/compare/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          results: rows,
          instance,
          params: {
            ...params,
            gaTimeLimit: params.timeLimit,
            gaPopulation: params.gaPopulation ?? 40,
          },
          source: single
            ? "Trang Đối chứng thuật toán — 1 lần chạy"
            : `Trang Đối chứng thuật toán — ${multi?.results.length ?? 0} seed`,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        const detail = Array.isArray(body?.detail) ? body.detail.join(" · ") : body?.detail;
        throw new Error([body?.error, detail].filter(Boolean).join(" — ") || `Lỗi ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "bao-cao-so-sanh-cp-sat-ga.html";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setExporting(false);
    }
  }, [exporting, multi, params, single]);

  /**
   * Mở trang là hiện NGAY kết quả so sánh đã lưu (sinh ra khi bấm "Xếp lịch" ở chế độ
   * chạy cả hai thuật toán). Nếu chưa có và URL có `?auto=1` thì chạy mới.
   */
  useEffect(() => {
    if (autoRan.current || loading || dataError) return;
    autoRan.current = true;
    let cancelled = false;

    (async () => {
      try {
        const res = await fetch("/api/solve/compare", { cache: "no-store" });
        const body = await res.json();
        if (!cancelled && res.ok && body?.latest) {
          const latest = body.latest as CompareResult & {
            taoLuc?: string;
            maSs?: number;
            maPaCpSat?: number | null;
            maPaGa?: number | null;
            maPaCongBo?: number | null;
          };
          setSingle(latest);
          setSavedAt(latest.taoLuc ?? null);
          setSavedNote(
            [
              latest.maSs ? `bảng so sánh #${latest.maSs}` : null,
              latest.maPaCongBo ? `công bố phương án #${latest.maPaCongBo}` : null,
              latest.maPaCpSat ? `CP-SAT #${latest.maPaCpSat}` : null,
              latest.maPaGa ? `GA #${latest.maPaGa}` : null,
            ]
              .filter(Boolean)
              .join(" · "),
          );
          return;
        }
      } catch {
        /* không đọc được kết quả cũ thì thôi, để người dùng bấm chạy */
      }

      if (!cancelled && new URLSearchParams(window.location.search).get("auto") === "1") {
        void run();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loading, dataError, run]);

  const detailRows = useMemo(() => {
    const cp = single?.cp_sat;
    const ga = single?.ga;
    if (!cp || !ga) return [];
    return [
      { key: "status", label: "Trạng thái kết thúc", cp: cp.status, ga: ga.status, better: "—" },
      { key: "wall_time", label: "Thời gian chạy (giây)", cp: fmtNumber(cp.wall_time), ga: fmtNumber(ga.wall_time), better: betterOf("wall_time", cp, ga) },
      { key: "sessions", label: "Ca thi đã xếp", cp: fmtNumber(cp.sessions), ga: fmtNumber(ga.sessions), better: "—" },
      { key: "rooms_opened", label: "Phòng được mở", cp: fmtNumber(cp.rooms_opened), ga: fmtNumber(ga.rooms_opened), better: "—" },
      { key: "registrations", label: "Chỗ ngồi đã xếp", cp: fmtNumber(cp.registrations), ga: fmtNumber(ga.registrations), better: betterOf("registrations", cp, ga) },
      { key: "unscheduled", label: "Chỗ ngồi chưa xếp được", cp: fmtNumber(cp.unscheduled), ga: fmtNumber(ga.unscheduled), better: betterOf("unscheduled", cp, ga) },
      { key: "daily_excess", label: "Lượt vượt hai môn/ngày", cp: fmtNumber(cp.daily_excess), ga: fmtNumber(ga.daily_excess), better: betterOf("daily_excess", cp, ga) },
      { key: "short_rest", label: "Khoảng nghỉ dưới 60 phút", cp: fmtNumber(cp.short_rest), ga: fmtNumber(ga.short_rest), better: betterOf("short_rest", cp, ga) },
      { key: "room_sessions", label: "Ca phòng", cp: fmtNumber(cp.room_sessions), ga: fmtNumber(ga.room_sessions), better: betterOf("room_sessions", cp, ga) },
      { key: "peak_rooms", label: "Phòng cao điểm", cp: fmtNumber(cp.peak_rooms), ga: fmtNumber(ga.peak_rooms), better: betterOf("peak_rooms", cp, ga) },
      { key: "total_violations", label: "Vi phạm ràng buộc cứng", cp: fmtNumber(cp.total_violations), ga: fmtNumber(ga.total_violations), better: betterOf("total_violations", cp, ga) },
      { key: "objective", label: "Hàm mục tiêu", cp: fmtNumber(cp.objective), ga: fmtNumber(ga.objective), better: betterOf("objective", cp, ga) },
      { key: "best_bound", label: "Cận dưới (chứng nhận tối ưu)", cp: fmtNumber(cp.best_bound), ga: fmtNumber(ga.best_bound), better: "—" },
    ];
  }, [single]);

  const scoreWins = useMemo(() => {
    if (!single) return null;
    const keys = ["objective", "daily_excess", "short_rest", "room_sessions", "peak_rooms", "wall_time", "unscheduled", "total_violations"] as const;
    let cp = 0;
    let ga = 0;
    for (const key of keys) {
      const better = betterOf(key, single.cp_sat, single.ga);
      if (better === "CP-SAT") cp += 1;
      else if (better === "GA") ga += 1;
    }
    return { cp, ga, total: keys.length };
  }, [single]);


  if (loading) {
    return (
      <>
        <PageHeader eyebrow="Đối chứng" title="So sánh thuật toán" desc="Đang tải dữ liệu…" />
        <Card>
          <p className="py-10 text-center text-[13px] text-ink-500">Đang tải dữ liệu…</p>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Đối chứng"
        title="So sánh CP-SAT và GA"
        desc="Chạy hai thuật toán trên cùng dữ liệu trong DB, xem hiệu năng trực quan. Không ghi gì vào cơ sở dữ liệu."
      />

      {dataError ? (
        <Card>
          <div className="py-8 text-center">
            <p className="text-[13px] font-medium text-rose-700">Không đọc được dữ liệu</p>
            <p className="mx-auto mt-2 max-w-lg text-[12.5px] text-ink-500">{dataError}</p>
          </div>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat
            label="Sinh viên có đăng ký"
            value={`${new Set(enrollment.map((e) => e.maSv)).size}`}
            hint={`${enrollment.length} lượt đăng ký`}
            tone="info"
          />
          <Stat label="Học phần" value={`${subjects.length}`} hint="đầu vào của cả 2 thuật toán" />
          <Stat label="Phòng hoạt động" value={`${workingRooms}/${rooms.length}`} hint="phòng bảo trì bị loại" />
          <Stat label="Khung giờ" value={`${slots.length}`} hint={`${new Set(slots.map((s) => s.ngayThi)).size} ngày thi`} />
        </div>
      )}

      <Card className="mt-4">
        <CardHeader
          title="Thiết lập phép đo"
          desc={`Mỗi thuật toán chạy ${params.timeLimit}s · GA population ${params.gaPopulation ?? 40} · seed ${
            mode === "single" ? params.seed : "1, 2, 3"
          }`}
        />

        <div className="mt-3 inline-flex rounded-lg border border-ink-200 bg-ink-50 p-1">
          {[
            { key: "single" as const, label: "1 lần chạy", hint: "nhanh" },
            { key: "multiseed" as const, label: "3 seed", hint: "công bằng hơn, lâu hơn 3×" },
          ].map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => setMode(option.key)}
              aria-pressed={mode === option.key}
              className={`rounded-md px-3 py-1.5 text-[12.5px] font-medium transition ${
                mode === option.key
                  ? "bg-white text-ink-900 shadow-sm ring-1 ring-ink-200"
                  : "text-ink-500 hover:text-ink-700"
              }`}
            >
              {option.label}
              <span className="ml-1.5 text-[10.5px] font-normal text-ink-400">{option.hint}</span>
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-ink-100 pt-4">
          <Button variant="primary" onClick={run} disabled={running || Boolean(dataError)}>
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {running ? progress ?? "Đang chạy…" : "Chạy so sánh"}
          </Button>
          <Button
            variant="secondary"
            onClick={exportReport}
            disabled={exporting || (!single && !multi)}
            title={single || multi ? "Tải báo cáo HTML của kết quả đang hiển thị" : "Chạy so sánh trước"}
          >
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {exporting ? "Đang tạo…" : "Xuất báo cáo HTML"}
          </Button>
          <Link href="/schedule-run" className="text-[12px] font-medium text-accent-700 underline">
            Sang trang xếp lịch
          </Link>
          <span className="ml-auto flex items-center gap-1.5 text-[11.5px] text-ink-400">
            <FlaskConical className="h-3.5 w-3.5" />
            Không công bố lịch, không ghi DB
          </span>
        </div>

        {error ? (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg bg-rose-50 px-3.5 py-2.5 text-[12.5px] text-rose-800 ring-1 ring-inset ring-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="flex-1 leading-relaxed">{error}</span>
          </div>
        ) : null}
      </Card>


      {single ? (
        <div className="mt-4 animate-rise space-y-4">
          <Card>
            <CardHeader
              title="Hiệu năng trực quan — nhiều phương diện"
              desc={`Dữ liệu: ${single.instance.students} SV · ${single.instance.subjects} học phần · ${single.instance.rooms} phòng · ${single.instance.slots} khung · ${single.instance.enrollments} lượt đăng ký`}
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Badge tone="success">
                <BarChart3 className="mr-1 inline h-3 w-3" />
                {single.verdict} tốt hơn
              </Badge>
              {savedAt ? (
                <Badge tone="neutral">
                  Kết quả đã lưu {formatDateTime(savedAt)}
                  {savedNote ? ` · ${savedNote}` : ""}
                </Badge>
              ) : null}
              <Badge tone={single.cp_sat.status === "OPTIMAL" ? "success" : "warning"}>
                CP-SAT: {single.cp_sat.status}
              </Badge>
              <Badge tone="warning">GA: không có cận dưới</Badge>
              {scoreWins ? (
                <Badge tone={scoreWins.cp > scoreWins.ga ? "success" : "info"}>
                  CP-SAT thắng {scoreWins.cp}/{scoreWins.total} chỉ số · GA thắng {scoreWins.ga}/{scoreWins.total}
                </Badge>
              ) : null}
              {single.python ? <span className="text-[11px] text-ink-400">python: {single.python}</span> : null}
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <MetricBar
                label="Hàm mục tiêu (thấp = tốt)"
                cp={single.cp_sat.objective}
                ga={single.ga.objective}
                hint="dailyWeight·Σlượt vượt hai môn/ngày + restWeight·Σnghỉ dưới 60′ + roomWeight·Σca phòng + skipPenalty·Σchỗ bỏ"
              />
              <MetricBar label="Lượt vượt hai môn/ngày" cp={single.cp_sat.daily_excess} ga={single.ga.daily_excess} hint="Sinh viên thi quá 2 môn trong cùng ngày" />
              <MetricBar label="Nghỉ dưới 60 phút" cp={single.cp_sat.short_rest} ga={single.ga.short_rest} hint="Số cặp ca liên tiếp của một sinh viên cách nhau dưới 60 phút" />
              <MetricBar label="Ca phòng" cp={single.cp_sat.room_sessions} ga={single.ga.room_sessions} hint="Tổng số buổi phải bố trí phòng thi" />
              <MetricBar label="Phòng cao điểm" cp={single.cp_sat.peak_rooms} ga={single.ga.peak_rooms} hint="Số phòng mở nhiều nhất trong một khung giờ" />
              <MetricBar label="Thời gian chạy" cp={single.cp_sat.wall_time} ga={single.ga.wall_time} unit="s" hint="Bao gồm cả thời gian dựng mô hình của CP-SAT" />
              <MetricBar
                label="Chỗ chưa xếp được"
                cp={single.cp_sat.unscheduled}
                ga={single.ga.unscheduled}
                hint="0 là tốt nhất; lớn hơn 0 nghĩa là phương án không dùng được"
              />
              <MetricBar
                label="Chỗ ngồi đã xếp"
                cp={single.cp_sat.registrations}
                ga={single.ga.registrations}
                lowerBetter={false}
                hint="Càng cao càng tốt, tối đa bằng số lượt đăng ký"
              />
              <MetricBar label="Vi phạm ràng buộc cứng" cp={single.cp_sat.total_violations} ga={single.ga.total_violations} hint="Kiểm tra độc lập, tương ứng view v_vi_pham" />
              <MetricBar label="Ca thi" cp={single.cp_sat.sessions} ga={single.ga.sessions} hint="Chỉ để mô tả, không phải chỉ số chất lượng" />
              <MetricBar label="Phòng mở" cp={single.cp_sat.rooms_opened} ga={single.ga.rooms_opened} hint="Càng ít càng tốt về chi phí vận hành" />
            </div>

            <p className="mt-3 text-[11.5px] leading-relaxed text-ink-400">
              Hai thanh luôn cùng thang đo theo giá trị lớn hơn. <strong>xanh lá</strong> = CP-SAT,{" "}
              <strong>xanh dương</strong> = GA. GA dao động theo seed — chọn chế độ &ldquo;3 seed&rdquo; để
              so sánh ổn định hơn.
            </p>
          </Card>

          <Card>
            <CardHeader title="Bảng chi tiết" desc="Số liệu gốc của lần chạy này." />
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[620px] border-collapse text-[12.5px]">
                <thead>
                  <tr className="border-b border-ink-200 text-left text-[11.5px] uppercase tracking-wide text-ink-400">
                    <th className="py-2 pr-3 font-medium">Chỉ số</th>
                    <th className="py-2 pr-3 font-medium">CP-SAT</th>
                    <th className="py-2 pr-3 font-medium">GA</th>
                    <th className="py-2 font-medium">Tốt hơn</th>
                  </tr>
                </thead>
                <tbody>
                  {detailRows.map((row) => (
                    <tr key={row.key} className="border-b border-ink-100 last:border-0">
                      <td className="py-2 pr-3 text-ink-600">{row.label}</td>
                      <td
                        className={`py-2 pr-3 tabular-nums font-semibold ${
                          row.better === "CP-SAT" ? "text-emerald-700" : "text-ink-800"
                        }`}
                      >
                        {row.cp}
                      </td>
                      <td
                        className={`py-2 pr-3 tabular-nums font-semibold ${
                          row.better === "GA" ? "text-emerald-700" : "text-ink-800"
                        }`}
                      >
                        {row.ga}
                      </td>
                      <td className="py-2 text-ink-500">{row.better}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : null}


      {multi ? (
        <div className="mt-4 animate-rise space-y-4">
          <Card>
            <CardHeader
              title={`Trung bình ${multi.results.length} seed (${multi.agg.seeds.join(", ")})`}
              desc={`Số lần thắng theo bộ ưu tiên (chỗ chưa xếp → vi phạm → mục tiêu): CP-SAT ${multi.agg.wins.cp_sat} · GA ${multi.agg.wins.ga} · hòa ${multi.agg.wins.tie}`}
            />
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <MetricBar label="Hàm mục tiêu (TB)" cp={multi.agg.cp.objective} ga={multi.agg.ga.objective} />
              <MetricBar label="Vượt hai môn/ngày (TB)" cp={multi.agg.cp.daily_excess} ga={multi.agg.ga.daily_excess} />
              <MetricBar label="Nghỉ dưới 60 phút (TB)" cp={multi.agg.cp.short_rest} ga={multi.agg.ga.short_rest} />
              <MetricBar label="Ca phòng (TB)" cp={multi.agg.cp.room_sessions} ga={multi.agg.ga.room_sessions} />
              <MetricBar label="Phòng cao điểm (TB)" cp={multi.agg.cp.peak_rooms} ga={multi.agg.ga.peak_rooms} />
              <MetricBar label="Thời gian chạy (TB)" cp={multi.agg.cp.wall_time} ga={multi.agg.ga.wall_time} unit="s" />
              <MetricBar label="Chỗ chưa xếp (TB)" cp={multi.agg.cp.unscheduled} ga={multi.agg.ga.unscheduled} />
              <MetricBar label="Vi phạm (TB)" cp={multi.agg.cp.total_violations} ga={multi.agg.ga.total_violations} />
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[620px] border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-ink-200 text-left text-[11px] uppercase tracking-wide text-ink-400">
                    <th className="py-2 pr-3 font-medium">Seed</th>
                    <th className="py-2 pr-3 font-medium">CP-SAT: mục tiêu · vượt ngày · nghỉ ngắn · ca phòng · giây</th>
                    <th className="py-2 pr-3 font-medium">GA: mục tiêu · vượt ngày · nghỉ ngắn · ca phòng · giây</th>
                    <th className="py-2 font-medium">Ai thắng</th>
                  </tr>
                </thead>
                <tbody>
                  {multi.results.map((r) => (
                    <tr key={r.params.seed} className="border-b border-ink-100 last:border-0">
                      <td className="py-2 pr-3 font-semibold text-ink-700">{r.params.seed}</td>
                      <td className="py-2 pr-3 tabular-nums text-ink-600">
                        {fmtNumber(r.cp_sat.objective)} · {fmtNumber(r.cp_sat.daily_excess)} · {fmtNumber(r.cp_sat.short_rest)} · {fmtNumber(r.cp_sat.room_sessions)} · {fmtNumber(r.cp_sat.wall_time)}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-ink-600">
                        {fmtNumber(r.ga.objective)} · {fmtNumber(r.ga.daily_excess)} · {fmtNumber(r.ga.short_rest)} · {fmtNumber(r.ga.room_sessions)} · {fmtNumber(r.ga.wall_time)}
                      </td>
                      <td className="py-2 text-ink-500">{r.verdict}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : null}

      <p className="mt-4 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-ink-400">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        CP-SAT chỉ được coi là <em>tối ưu</em> khi trạng thái là <code>OPTIMAL</code> (khi đó cận dưới bằng giá
        trị mục tiêu). GA không có cận dưới nên không bao giờ chứng minh được tối ưu — nó chỉ là mốc đối
        chứng. Cả hai thuật toán dùng chung hàm mục tiêu và chung dữ liệu.
      </p>
    </>
  );
}

