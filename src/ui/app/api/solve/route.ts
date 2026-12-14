import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_PARAMS, profileName } from "@/lib/data";
import { NextResponse } from "next/server";
import { fetchDataset } from "@/lib/repository";
import { datasetKey, overlaps, publishedSeats, repair } from "@/lib/incident";
import {
  publishBothPlans,
  saveDraft,
  ScheduleConflictError,
  type SolvedPlan,
} from "@/lib/schedule-persistence";
import { requireRole } from "@/lib/auth";
import { saveComparison } from "@/lib/comparison";
import type { SolverParams } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROJECT_ROOT = path.resolve(process.cwd(), "..", "..");
const CLI_SOLVE = path.join(PROJECT_ROOT, "src", "algo", "solve_cli.py");
const CLI_COMPARE = path.join(PROJECT_ROOT, "src", "algo", "compare_cli.py");

/**
 * Ứng viên Python, xếp theo thứ tự ưu tiên.
 *
 * Không phải Python nào trên máy cũng cài được ortools: bản MSYS2/MinGW
 * (C:\msys64) báo tag mingw_x86_64_ucrt nên pip không có wheel nào khớp.
 * Vì vậy phải dò xem trình nào import được ortools thật, chứ không đoán
 * theo đường dẫn.
 */
function pythonCandidates(): Array<{ cmd: string; args: string[] }> {
  const out: Array<{ cmd: string; args: string[] }> = [];
  const push = (cmd: string, args: string[] = []) => {
    if (cmd && !out.some((c) => c.cmd === cmd && c.args.join(" ") === args.join(" "))) {
      out.push({ cmd, args });
    }
  };

  if (process.env.EXAM_SCHEDULER_PYTHON) push(process.env.EXAM_SCHEDULER_PYTHON);

  // Bản CPython chính thức của Windows (có wheel ortools).
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const pyRoot = path.join(localAppData, "Programs", "Python");
    try {
      for (const dir of fs.readdirSync(pyRoot)) {
        if (!/^Python3\d+$/.test(dir)) continue;
        push(path.join(pyRoot, dir, "python.exe"));
      }
    } catch {
      /* không có thư mục này thì bỏ qua */
    }
  }

  // Trình py launcher: tự chọn bản CPython mới nhất đã cài.
  push("py", ["-3"]);
  push("python3");
  push("python");
  return out;
}

/**
 * Kết quả dò `import ortools` được nhớ lại.
 *
 * Mỗi lần dò là một tiến trình Python mới (khởi động + import OR-Tools mất
 * khoảng 0,5–1 giây); lần xếp lịch nào cũng dò lại là lãng phí. Nhớ kết quả
 * trong 10 phút, riêng kết quả thất bại chỉ nhớ 1 phút để cài ortools xong
 * không phải restart server.
 */
const ortoolsProbe = new Map<string, { ok: boolean; at: number }>();
const ORTOOLS_OK_TTL = 10 * 60_000;
const ORTOOLS_FAIL_TTL = 60_000;

function hasOrtools(candidate: { cmd: string; args: string[] }): Promise<boolean> {
  const key = `${candidate.cmd} ${candidate.args.join(" ")}`;
  const cached = ortoolsProbe.get(key);
  if (cached && Date.now() - cached.at < (cached.ok ? ORTOOLS_OK_TTL : ORTOOLS_FAIL_TTL)) {
    return Promise.resolve(cached.ok);
  }

  return new Promise((resolve) => {
    const finish = (ok: boolean) => {
      ortoolsProbe.set(key, { ok, at: Date.now() });
      resolve(ok);
    };
    const child = spawn(
      candidate.cmd,
      [...candidate.args, "-c", "import ortools.sat.python.cp_model"],
      { cwd: PROJECT_ROOT, windowsHide: true },
    );
    const timer = setTimeout(() => {
      child.kill();
      finish(false);
    }, 20_000);
    child.on("error", () => {
      clearTimeout(timer);
      finish(false);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      finish(code === 0);
    });
  });
}

/** Chạy một script Python trong src/algo, ghi payload vào stdin, đọc stdout. */
function runCli(
  candidate: { cmd: string; args: string[] },
  payload: string,
  script: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(candidate.cmd, [...candidate.args, script], {
      cwd: PROJECT_ROOT,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
    child.stdin.write(payload);
    child.stdin.end();
  });
}

interface DatasetPayload {
  subjects: unknown[];
  rooms: unknown[];
  slots: unknown[];
  students: Array<{ ma_sv: string; lop: string }>;
  enrollment: Array<{ maSv: string; maMon: string }>;
}

interface CompareRow {
  algorithm: string;
  status: string;
  wall_time: number;
  solver_time: number;
  objective: number | null;
  cost?: number | null;
  best_bound: number | null;
  sessions: number;
  rooms_opened: number;
  registrations: number;
  unscheduled: number;
  daily_excess: number;
  short_rest: number;
  room_sessions: number;
  peak_rooms: number;
  total_violations: number;
  plan: SolvedPlan;
}

interface CompareOutput {
  instance: Record<string, number>;
  cp_sat: CompareRow;
  ga: CompareRow;
  verdict: string;
  parallel_wall: number;
  params: Record<string, unknown>;
}

/** Bỏ phần `plan` (rất lớn) trước khi lưu vào cột JSON của bảng so sánh. */
function stripPlan(row: CompareRow): Record<string, unknown> {
  const { plan: _plan, ...rest } = row;
  return rest;
}

/** Chuyển một dòng so sánh thành `stats` mà UI đang dùng. */
function toStats(row: CompareRow, algorithm: string) {
  return {
    status: row.status,
    solve_time: row.solver_time,
    objective: row.cost ?? row.objective ?? 0,
    best_bound: row.best_bound ?? 0,
    rooms_opened: row.rooms_opened,
    sessions: row.sessions,
    unscheduled_subjects: 0,
    daily_excess: row.daily_excess,
    short_rest: row.short_rest,
    room_sessions: row.room_sessions,
    peak_rooms: row.peak_rooms,
    algorithm,
  };
}

/**
 * Chạy CẢ HAI thuật toán song song, lưu cả hai phương án, công bố phương án tốt hơn.
 *
 * Ưu tiên chọn người thắng: (1) ít chỗ chưa xếp, (2) ít vi phạm, (3) hàm mục tiêu thấp.
 * Phương án còn lại được lưu ở trạng thái NHAP (bản nháp) để đối chiếu.
 */
async function solveBoth(
  base: DatasetPayload,
  params: SolverParams,
  slots: Parameters<typeof publishBothPlans>[2],
) {
  const payload = JSON.stringify({
    ...base,
    includePlans: true,
    randomScores: false,
    params: { ...params, gaTimeLimit: params.timeLimit, gaPopulation: params.gaPopulation ?? 40 },
  });

  const errors: string[] = [];
  for (const candidate of pythonCandidates()) {
    const label = `${candidate.cmd} ${candidate.args.join(" ")}`.trim();
    if (!(await hasOrtools(candidate))) {
      errors.push(`${label}: không import được ortools`);
      continue;
    }

    let parsed: CompareOutput;
    try {
      const result = await runCli(candidate, payload, CLI_COMPARE);
      if (result.code !== 0 || !result.stdout.trim()) {
        return NextResponse.json(
          {
            error: "Không chạy được hai thuật toán.",
            detail: result.stderr.trim().slice(0, 1000) || `exit ${result.code}`,
          },
          { status: 422 },
        );
      }
      parsed = JSON.parse(result.stdout) as CompareOutput;
    } catch (err) {
      errors.push(`${label}: ${(err as Error).message}`);
      continue;
    }

    // Chỉ chọn trong số phương án xếp đủ chỗ; nếu cả hai đều thiếu chỗ thì không lưu.
    const candidates = [parsed.cp_sat, parsed.ga].filter((row) => row.unscheduled === 0);
    if (!candidates.length) {
      return NextResponse.json(
        {
          error: "Cả hai thuật toán đều còn chỗ chưa xếp được; chưa lưu phương án nào.",
          comparison: {
            verdict: parsed.verdict,
            cp_sat: stripPlan(parsed.cp_sat),
            ga: stripPlan(parsed.ga),
            instance: parsed.instance,
          },
        },
        { status: 409 },
      );
    }

    // Cùng thứ tự ưu tiên với compare_cli: ít chỗ chưa xếp → ít vi phạm → mục tiêu thấp.
    const rank = (row: CompareRow) => [
      row.unscheduled ?? 0,
      row.total_violations ?? 0,
      row.cost ?? row.objective ?? Number.MAX_SAFE_INTEGER,
    ];
    const winner = candidates.reduce((best, row) => {
      const a = rank(row);
      const b = rank(best);
      for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) return a[i] < b[i] ? row : best;
      }
      return best;
    });
    const winnerLabel = winner.algorithm === "GA" ? "GA" : "CP-SAT";
    return persistBoth(parsed, winner, winnerLabel, slots, label, params);
  }

  return NextResponse.json(
    {
      error:
        "Không chạy được bộ giải CP-SAT/GA: không có Python nào import được ortools. " +
        "Đặt biến môi trường EXAM_SCHEDULER_PYTHON trỏ tới python có ortools.",
      detail: errors,
    },
    { status: 503 },
  );
}


/** Lưu cả hai phương án + bảng so sánh, rồi trả kết quả cho UI. */
async function persistBoth(
  parsed: CompareOutput,
  winner: CompareRow,
  winnerLabel: "CP-SAT" | "GA",
  slots: Parameters<typeof publishBothPlans>[2],
  label: string,
  params: SolverParams,
) {
  let saved;
  try {
    saved = await publishBothPlans(parsed.cp_sat.plan, parsed.ga.plan, slots, winnerLabel);
  } catch (err) {
    console.error("[api:solve] Không lưu được hai phương án vào cơ sở dữ liệu.", err);
    return NextResponse.json(
      {
        error:
          err instanceof ScheduleConflictError
            ? err.message
            : "Không lưu được hai phương án vào cơ sở dữ liệu.",
      },
      { status: err instanceof ScheduleConflictError ? 409 : 500 },
    );
  }

  const sessions = winner.plan.sessions.map((session) => ({
    ...session,
    ma_lich: saved.sessionIds.get(session.ma_lich),
  }));
  const registrations = winner.plan.registrations.map((registration) => ({
    ...registration,
    ma_lich: saved.sessionIds.get(registration.ma_lich),
  }));

  let maSs: number | null = null;
  try {
    maSs = await saveComparison({
      thamSo: { ...params, gaTimeLimit: params.timeLimit },
      duLieu: parsed.instance,
      cpSat: stripPlan(parsed.cp_sat),
      ga: stripPlan(parsed.ga),
      ketLuan: parsed.verdict,
      maPaCpSat: saved.maPaCpSat,
      maPaGa: saved.maPaGa,
      maPaCongBo: saved.maPaPublished,
    });
  } catch (err) {
    // Lưu lịch sử so sánh thất bại không được làm hỏng việc công bố lịch.
    console.error("Không lưu được bảng so sánh:", (err as Error).message);
  }

  return NextResponse.json({
    algorithm: "CP-SAT+GA",
    published: saved.publishedAlgorithm,
    maPa: saved.maPaPublished,
    maPaCpSat: saved.maPaCpSat,
    maPaGa: saved.maPaGa,
    maSs,
    sessions,
    registrations,
    unscheduled: winner.plan.unscheduled,
    slotSnapshot: slots,
    stats: toStats(winner, winner.algorithm),
    comparison: {
      verdict: parsed.verdict,
      parallelWall: parsed.parallel_wall,
      cp_sat: stripPlan(parsed.cp_sat),
      ga: stripPlan(parsed.ga),
      instance: parsed.instance,
    },
    python: label,
  });
}


export async function POST(request: Request) {
  // Chạy bộ giải nghĩa là đọc toàn bộ dữ liệu, ghi phương án và gọi tiến trình
  // Python — chỉ giáo vụ được phép.
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  let params: SolverParams;
  try {
    params = (await request.json()) as SolverParams;
  } catch {
    return NextResponse.json({ error: "Tham số gửi lên không phải JSON hợp lệ." }, { status: 400 });
  }

  // Đầu vào lấy từ MySQL, không còn dùng hằng số trong bundle.
  let dataset;
  try {
    dataset = await fetchDataset("master");
  } catch (err) {
    console.error("[api:solve] Không đọc được dữ liệu đầu vào từ MySQL.", err);
    return NextResponse.json(
      { error: "Không đọc được dữ liệu đầu vào từ MySQL." },
      { status: 503 },
    );
  }

  if (!dataset.subjects.length || !dataset.rooms.length || !dataset.slots.length) {
    return NextResponse.json(
      {
        error:
          "Dữ liệu trong DB chưa đủ để xếp lịch (cần học phần, phòng thi và khung giờ). " +
          "Chạy scripts/generate_data.py để sinh dữ liệu.",
      },
      { status: 409 },
    );
  }
  if (!dataset.enrollment.length) {
    return NextResponse.json({ error: "Chưa có lượt đăng ký môn để xếp lịch." }, { status: 409 });
  }
  params = {...DEFAULT_PARAMS, ...params};
  if ([params.dailyWeight, params.restWeight, params.roomWeight].some(w => !Number.isFinite(w) || w < 0)) {
    return NextResponse.json({error:"Trọng số phải là số không âm."}, {status:400});
  }
  const seats = await publishedSeats();
  const base = seats[0]?.ma_pa ?? 0;
  const key = datasetKey(dataset);
  const sameSlot = params.sameSlot ?? dataset.subjects.filter(s => s.hinhThuc === "Paper").map(s => s.maMon);
  if (!Array.isArray(sameSlot) || sameSlot.some(c => !dataset.subjects.some(s => s.maMon === c)))
    return NextResponse.json({error:"Quy định chia ca chứa mã môn không hợp lệ."},{status:400});
  const incident = seats.find(s => s.ma_lich === params.incident);
  if (params.incident && !incident) return NextResponse.json({error:"Ca gặp sự cố đã thay đổi."},{status:409});
  const original = dataset.slots.find(t => t.maKhung === incident?.ma_khung);
  const blocked = original && incident ? dataset.slots.filter(t => overlaps(t,original)).map(t => [incident.ma_phong,t.maKhung]) : [];
  if (params.localRepair && incident) {
    try {
      const fixed = repair(dataset,seats,incident.ma_lich,sameSlot);
      for (const code of sameSlot) {
        if (new Set(fixed.filter(s => s.ma_mon === code).map(s => s.ma_khung)).size > 1)
          throw new Error("Lịch gốc đã chia ca môn " + code + ". Hãy xếp lại toàn kỳ.");
      }
      const sessions = [...new Map(fixed.map(s => [s.ma_lich,s])).values()];
      const saved = await saveDraft(sessions,fixed,dataset.slots,base,key,"Sửa cục bộ");
      return NextResponse.json({maPa:saved.maPa,localRepair:true,published:false});
    } catch(e) {
      return NextResponse.json({error:(e as Error).message},{status:409});
    }
  }

  const datasetPayload: DatasetPayload = {
    subjects: dataset.subjects,
    rooms: dataset.rooms,
    slots: dataset.slots,
    students: dataset.students.map((s) => ({ ma_sv: s.maSv, lop: s.lop })),
    enrollment: dataset.enrollment,
  };

  // Chế độ chạy CẢ HAI thuật toán song song: lưu cả hai phương án + bảng so sánh.
  if (params.algorithm === "both") {
    return solveBoth(datasetPayload, { ...params, sameSlot }, dataset.slots);
  }

  const payload = JSON.stringify({
    ...datasetPayload,
    params: {...params,sameSlot},
    blocked,
    randomScores: false,
  });

  const errors: string[] = [];
  for (const candidate of pythonCandidates()) {
    const label = `${candidate.cmd} ${candidate.args.join(" ")}`.trim();
    if (!(await hasOrtools(candidate))) {
      errors.push(`${label}: không import được ortools`);
      continue;
    }
    try {
      const result = await runCli(candidate, payload, CLI_SOLVE);
      if (result.code !== 0 || !result.stdout.trim()) {
        return NextResponse.json(
          { error: "Bộ giải không thể tạo lịch.", detail: result.stderr.trim().slice(0, 1000) },
          { status: 422 },
        );
      }

      let solved;
      try {
        solved = JSON.parse(result.stdout);
      } catch (err) {
        console.error("[api:solve] Bộ giải trả về JSON không hợp lệ.", err);
        return NextResponse.json(
          {
            error: "Bộ giải trả về kết quả không hợp lệ.",
          },
          { status: 502 },
        );
      }

      if (solved.unscheduled?.length) {
        return NextResponse.json(
          {
            error: solved.stats.status === "UNKNOWN" ? "Hết thời gian tính trước khi tìm được lịch. Có thể thử tăng thời gian."
              : [`Còn ${solved.unscheduled.length} lượt đăng ký chưa xếp.`, ...Object.entries(solved.stats.capacity_shortages ?? {})
                 .map(([code,n]) => `${code} thiếu ít nhất ${n} chỗ trong cùng một khung.`)].join(" "),
            unscheduled: solved.unscheduled,
            stats: solved.stats,
          },
          { status: 409 },
        );
      }
      if (!solved.sessions?.length) {
        return NextResponse.json(
          { error: "Bộ giải không tạo được ca thi nào; chưa lưu phương án." },
          { status: 409 },
        );
      }

      try {
        const saved = await saveDraft(
          solved.sessions,
          solved.registrations,
          dataset.slots, base, key, profileName(params),
        );
        const savedSessions = solved.sessions.map((session: { ma_lich: number }) => ({
          ...session,
          ma_lich: saved.sessionIds.get(session.ma_lich),
        }));
        const savedRegistrations = solved.registrations.map(
          (registration: { ma_lich: number }) => ({
            ...registration,
            ma_lich: saved.sessionIds.get(registration.ma_lich),
          }),
        );
        return NextResponse.json({
          ...solved,
          sessions: savedSessions,
          registrations: savedRegistrations,
          slotSnapshot: dataset.slots,
          maPa: saved.maPa,
          published: false,
          python: label,
        });
      } catch (err) {
        console.error("[api:solve] Không ghi được phương án nháp.", err);
        return NextResponse.json(
          {
            error:
              err instanceof ScheduleConflictError
                ? err.message
                : "Không thể ghi và công bố phương án vào cơ sở dữ liệu.",
          },
          { status: err instanceof ScheduleConflictError ? 409 : 500 },
        );
      }
    } catch (err) {
      errors.push(`${label}: ${(err as Error).message}`);
    }
  }

  return NextResponse.json(
    {
      error:
        "Không chạy được bộ giải CP-SAT: không có Python nào import được ortools. " +
        "Cài ortools cho một bản CPython chính thức của Windows " +
        "(python -m pip install ortools), hoặc đặt biến môi trường " +
        "EXAM_SCHEDULER_PYTHON trỏ tới python có ortools.",
      detail: errors,
    },
    { status: 503 },
  );
}

