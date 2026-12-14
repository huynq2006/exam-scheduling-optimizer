import path from "node:path";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { pythonCandidates, runPythonCli } from "@/lib/python";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Xuất báo cáo HTML từ kết quả đang hiển thị ở trang "Đối chứng thuật toán".
 *
 * Route KHÔNG chạy lại bộ giải: chỉ nhận các dòng kết quả client đang có, dựng đúng cấu trúc
 * báo cáo rồi gọi `scripts/render_report.py` (dùng chung `comparison_report.render_html`)
 * để trả về một file HTML tự chứa. Không ghi gì vào DB.
 */

const PROJECT_ROOT = path.resolve(process.cwd(), "..", "..");
const CLI = path.join(PROJECT_ROOT, "scripts", "render_report.py");
const MAX_ROWS = 400;

const ROW_KEYS = [
  "seed", "algorithm", "status", "wall_time", "solver_time", "objective", "cost",
  "quality_cost", "performance", "best_bound",
  "gap_pct", "generations", "population", "trace", "sessions", "rooms_opened",
  "registrations", "unscheduled", "subjects_scheduled", "slots_used", "subjects_total",
  "enrollments_total", "coverage_pct", "daily_excess", "short_rest", "room_sessions",
  "peak_rooms", "violations", "total_violations", "feasible",
] as const;

const INSTANCE_KEYS = ["students", "subjects", "rooms", "slots", "enrollments", "seats"] as const;

interface ReportBody {
  results?: Record<string, unknown>[];
  instance?: Record<string, unknown>;
  params?: Record<string, unknown>;
  source?: string;
  title?: string;
}

function toNumber(value: unknown, fallback = 0): number {
  // Số(null) === 0, nên phải chặn null/undefined trước khi ép kiểu để fallback có tác dụng.
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function sanitizeRow(
  raw: Record<string, unknown>,
  instance: Record<string, number>,
  params: { alpha: number; beta: number; gamma: number; skipPenalty: number },
) {
  const row: Record<string, unknown> = {};
  for (const key of ROW_KEYS) {
    if (key === "trace") {
      row.trace = Array.isArray(raw.trace)
        ? raw.trace.slice(0, 500).map((v) => toNumber(v))
        : [];
      continue;
    }
    row[key] = raw[key] ?? null;
  }
  row.enrollments_total = toNumber(row.enrollments_total, instance.enrollments);
  row.subjects_total = toNumber(row.subjects_total, instance.subjects);
  row.coverage_pct = toNumber(
    row.coverage_pct,
    instance.enrollments > 0 ? (toNumber(row.registrations) / instance.enrollments) * 100 : 0,
  );
  // Kết quả cũ chưa có cost: tính lại bằng đúng công thức chung (không dùng objective
  // nội bộ của CP-SAT vì đã cộng big-M).
  if (row.cost === null || row.cost === undefined) {
    row.cost =
      params.alpha * toNumber(row.daily_excess) +
      params.beta * toNumber(row.short_rest) +
      params.gamma * toNumber(row.room_sessions) +
      params.skipPenalty * toNumber(row.unscheduled);
  }
  return row;
}

/** Thời gian thực tế ước lượng: mỗi seed chạy CP-SAT và GA song song, các seed nối tiếp. */
function timingOf(rows: Record<string, unknown>[]) {
  const perSeed = new Map<number, number>();
  let sum = 0;
  for (const row of rows) {
    const wall = toNumber(row.wall_time);
    sum += wall;
    const seed = toNumber(row.seed);
    perSeed.set(seed, Math.max(perSeed.get(seed) ?? 0, wall));
  }
  const wallTotal = [...perSeed.values()].reduce((a, b) => a + b, 0) || sum || 1;
  return {
    wall_total: wallTotal,
    solver_wall_sum: sum,
    jobs: 2,
    speedup: wallTotal > 0 ? sum / wallTotal : 1,
  };
}

export async function POST(request: Request) {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  let body: ReportBody;
  try {
    body = (await request.json()) as ReportBody;
  } catch {
    return NextResponse.json({ error: "Tham số gửi lên không phải JSON hợp lệ." }, { status: 400 });
  }

  if (!Array.isArray(body.results) || body.results.length === 0) {
    return NextResponse.json({ error: "Chưa có kết quả so sánh để xuất." }, { status: 400 });
  }
  if (body.results.length > MAX_ROWS) {
    return NextResponse.json({ error: "Quá nhiều dòng kết quả để xuất báo cáo." }, { status: 400 });
  }

  const rawInstance = body.instance ?? {};
  const instance = Object.fromEntries(
    INSTANCE_KEYS.map((key) => [key, toNumber(rawInstance[key])]),
  ) as Record<(typeof INSTANCE_KEYS)[number], number>;

  const rawParams = body.params ?? {};
  const alpha = toNumber(rawParams.alpha, toNumber(rawParams.dailyWeight, 10));
  const beta = toNumber(rawParams.beta, toNumber(rawParams.restWeight, 1));
  const gamma = toNumber(rawParams.gamma, toNumber(rawParams.roomWeight, 3));
  const timeLimit = toNumber(rawParams.timeLimit, 60);
  const params = {
    alpha,
    beta,
    gamma,
    skipPenalty: toNumber(rawParams.skipPenalty, 1000),
    timeLimit,
    gaTimeLimit: toNumber(rawParams.gaTimeLimit, timeLimit),
    gaPopulation: toNumber(rawParams.gaPopulation, 40),
    workers: toNumber(rawParams.workers, 4),
  };

  const rows = body.results.map((row) => sanitizeRow(row, instance, params));
  const report = {
    title: typeof body.title === "string" ? body.title.slice(0, 200) : undefined,
    generated_at: new Date().toLocaleString("vi-VN"),
    source: typeof body.source === "string" ? body.source.slice(0, 300) : "Trang Đối chứng thuật toán",
    instance,
    params,
    results: rows,
    timing: timingOf(rows),
    provenance: {},
  };

  const payload = JSON.stringify(report);
  const errors: string[] = [];
  for (const candidate of pythonCandidates()) {
    const label = `${candidate.cmd} ${candidate.args.join(" ")}`.trim();
    try {
      const result = await runPythonCli(candidate, CLI, payload, PROJECT_ROOT);
      if (result.code !== 0 || !result.stdout.trim().startsWith("<!doctype")) {
        errors.push(`${label}: ${result.stderr.trim().slice(0, 1500) || `exit ${result.code}`}`);
        continue;
      }
      return new NextResponse(result.stdout, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": 'attachment; filename="bao-cao-so-sanh-cp-sat-ga.html"',
          "Cache-Control": "no-store",
        },
      });
    } catch (err) {
      errors.push(`${label}: ${(err as Error).message}`);
    }
  }

  return NextResponse.json(
    {
      error: "Không tạo được báo cáo HTML. Cần Python có `ortools` (đặt EXAM_SCHEDULER_PYTHON trong .env).",
      detail: errors,
    },
    { status: 503 },
  );
}
