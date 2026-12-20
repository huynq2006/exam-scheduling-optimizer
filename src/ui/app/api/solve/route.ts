import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_PARAMS, profileName } from "@/lib/data";
import { NextResponse } from "next/server";
import { fetchDataset } from "@/lib/repository";
import { datasetKey, overlaps, publishedSeats, repair } from "@/lib/incident";
import { saveDraft, ScheduleConflictError } from "@/lib/schedule-persistence";
import { explainUnscheduledConflicts } from "@/lib/solve-diagnostics";
import type { SolverParams } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROJECT_ROOT = path.resolve(process.cwd(), "..", "..");
const CLI = path.join(PROJECT_ROOT, "src", "algo", "solve_cli.py");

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

/** Chạy một lệnh Python ngắn, trả về true nếu import được ortools. */
function hasOrtools(candidate: { cmd: string; args: string[] }): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(
      candidate.cmd,
      [...candidate.args, "-c", "import ortools.sat.python.cp_model"],
      { cwd: PROJECT_ROOT, windowsHide: true },
    );
    const timer = setTimeout(() => {
      child.kill();
      resolve(false);
    }, 20_000);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

function runSolver(
  candidate: { cmd: string; args: string[] },
  payload: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(candidate.cmd, [...candidate.args, CLI], {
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

export async function POST(request: Request) {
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
    return NextResponse.json(
      {
        error: "Không đọc được dữ liệu đầu vào từ MySQL.",
        detail: (err as Error).message,
      },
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
    return NextResponse.json(
      { error: "Chưa có lượt đăng ký môn để xếp lịch." },
      { status: 409 },
    );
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
  const payload = JSON.stringify({
    subjects: dataset.subjects,
    rooms: dataset.rooms,
    slots: dataset.slots,
    students: dataset.students.map((s) => ({ ma_sv: s.maSv, lop: s.lop })),
    enrollment: dataset.enrollment,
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
      const result = await runSolver(candidate, payload);
      if (result.code !== 0 || !result.stdout.trim()) {
        return NextResponse.json(
          {
            error: "Bộ giải không thể tạo lịch.",
            detail: result.stderr.trim().slice(0, 1000),
          },
          { status: 422 },
        );
      }

      let solved;
      try {
        solved = JSON.parse(result.stdout);
      } catch (err) {
        return NextResponse.json(
          {
            error: "Bộ giải trả về kết quả không hợp lệ.",
            detail: (err as Error).message,
          },
          { status: 502 },
        );
      }

      if (solved.unscheduled?.length) {
        const conflictDetails = explainUnscheduledConflicts(
          dataset,
          solved.unscheduled,
          solved.sessions ?? [],
          solved.registrations ?? [],
        );
        const remainingMessage = `Còn ${solved.unscheduled.length} lượt đăng ký chưa xếp.`;
        const capacityDetails = Object.entries(solved.stats.capacity_shortages ?? {})
          .map(([code, count]) => `${code} thiếu ít nhất ${count} chỗ trong cùng một khung.`);
        return NextResponse.json(
          {
            error: solved.stats.status === "UNKNOWN"
              ? "Hết thời gian tính trước khi tìm được lịch. Có thể thử tăng thời gian."
              : [
                  remainingMessage,
                  ...conflictDetails.slice(0, 3),
                  ...capacityDetails,
                  conflictDetails.length > 3
                    ? `Còn ${conflictDetails.length - 3} lượt chưa xếp có xung đột giờ tương tự.`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" "),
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
        return NextResponse.json(
          {
            error:
              err instanceof ScheduleConflictError
                ? err.message
                : "Không thể ghi và công bố phương án vào cơ sở dữ liệu.",
            detail: (err as Error).message,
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
