import path from "node:path";
import { NextResponse } from "next/server";
import { fetchDataset } from "@/lib/repository";
import { requireRole } from "@/lib/auth";
import { fetchLatestComparison } from "@/lib/comparison";
import { pythonCandidates, runPythonCli } from "@/lib/python";
import type { SolverParams } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * So sánh CP-SAT và GA trên CHÍNH dữ liệu đang có trong DB.
 *
 * Route này KHÔNG ghi gì vào DB: cả hai bộ giải chỉ chạy trong bộ nhớ (qua
 * `src/algo/compare_cli.py`) rồi trả bảng chỉ số để đối chiếu. Nhờ vậy có thể
 * chạy nhiều lần để minh hoạ mà không làm thay đổi lịch đang công bố.
 */

const PROJECT_ROOT = path.resolve(process.cwd(), "..", "..");
const CLI = path.join(PROJECT_ROOT, "src", "algo", "compare_cli.py");

interface CompareParams extends SolverParams {
  /** Thời gian chạy GA (giây). Mặc định = timeLimit của CP-SAT. */
  gaTimeLimit?: number;
  /** Kích thước quần thể GA. */
  gaPopulation?: number;
}

/**
 * Trả kết quả so sánh ĐÃ LƯU (lần chạy "cả hai thuật toán" gần nhất).
 * Nhờ vậy mở trang "So sánh hiệu năng" là thấy ngay, không phải chạy lại.
 */
export async function GET() {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  try {
    const latest = await fetchLatestComparison();
    if (!latest) return NextResponse.json({ latest: null });
    return NextResponse.json({
      latest: {
        maSs: latest.maSs,
        taoLuc: latest.taoLuc,
        verdict: latest.ketLuan,
        instance: latest.duLieu,
        cp_sat: latest.cpSat,
        ga: latest.ga,
        params: latest.thamSo,
        maPaCpSat: latest.maPaCpSat,
        maPaGa: latest.maPaGa,
        maPaCongBo: latest.maPaCongBo,
      },
    });
  } catch (err) {
    console.error("[api:compare] Không đọc được kết quả so sánh đã lưu.", err);
    return NextResponse.json(
      { error: "Không đọc được kết quả so sánh đã lưu." },
      { status: 503 },
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  let body: CompareParams;
  try {
    body = (await request.json()) as CompareParams;
  } catch {
    return NextResponse.json({ error: "Tham số gửi lên không phải JSON hợp lệ." }, { status: 400 });
  }

  let dataset;
  try {
    dataset = await fetchDataset("master");
  } catch (err) {
    console.error("[api:compare] Không đọc được dữ liệu đầu vào từ MySQL.", err);
    return NextResponse.json(
      { error: "Không đọc được dữ liệu đầu vào từ MySQL." },
      { status: 503 },
    );
  }

  if (!dataset.subjects.length || !dataset.rooms.length || !dataset.slots.length) {
    return NextResponse.json(
      { error: "Dữ liệu chưa đủ để so sánh (cần học phần, phòng máy, khung giờ)." },
      { status: 409 },
    );
  }
  if (!dataset.enrollment.length) {
    return NextResponse.json({ error: "Chưa có lượt đăng ký môn." }, { status: 409 });
  }

  const payload = JSON.stringify({
    subjects: dataset.subjects,
    rooms: dataset.rooms,
    slots: dataset.slots,
    students: dataset.students.map((s) => ({ ma_sv: s.maSv, lop: s.lop })),
    enrollment: dataset.enrollment,
    params: {
      ...body,
      gaTimeLimit: body.gaTimeLimit ?? body.timeLimit,
      gaPopulation: body.gaPopulation ?? 40,
      randomScores: false,
    },
  });

  const errors: string[] = [];
  for (const candidate of pythonCandidates()) {
    const label = `${candidate.cmd} ${candidate.args.join(" ")}`.trim();
    try {
      const result = await runPythonCli(candidate, CLI, payload, PROJECT_ROOT);
      if (result.code !== 0 || !result.stdout.trim()) {
        errors.push(`${label}: ${result.stderr.trim().slice(0, 500) || `exit ${result.code}`}`);
        continue;
      }
      const parsed = JSON.parse(result.stdout);
      return NextResponse.json({ ...parsed, python: label });
    } catch (err) {
      errors.push(`${label}: ${(err as Error).message}`);
    }
  }

  return NextResponse.json(
    {
      error:
        "Không chạy được script so sánh. Cần Python có `ortools` (đặt EXAM_SCHEDULER_PYTHON trong .env).",
      detail: errors,
    },
    { status: 503 },
  );
}
