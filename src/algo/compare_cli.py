"""CLI so sánh CP-SAT và GA trên CÙNG một dữ liệu — chạy SONG SONG hai tiến trình.

Dùng cho:
  * POST /api/solve (algorithm = "both") — chạy cả hai, trả phương án của cả hai để route lưu;
  * POST /api/solve/compare — chỉ đo, không lưu;
  * scripts/compare_solvers.py — xuất báo cáo.

Payload (stdin, camelCase như UI):
    {
      "subjects": [{"maMon","thoiLuongPhut","phanMem":[ten_pm]}],
      "rooms":    [{"maPhong","sucChua","tinhTrang","phanMem":[ten_pm]}],
      "slots":    [{"maKhung","ngayThi","caThi","gioBd","gioKt"}],
      "students": [{"ma_sv","lop"}],
      "enrollment": [{"maSv","maMon"}],
      "includePlans": true|false,        # true: trả kèm sessions/registrations của cả 2
      "params": {"alpha","beta","gamma","skipPenalty","timeLimit","seed","workers",
                 "gaTimeLimit","gaPopulation","randomScores"}
    }

Kết quả (stdout): {instance, cp_sat, ga, verdict, params, parallel: true}
"""

import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import time as dtime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

try:
    from performance_index import performance_scores  # noqa: E402
except ImportError:  # pragma: no cover - khi import dạng package
    from .performance_index import performance_scores  # noqa: E402


def _time(value):
    if isinstance(value, dtime):
        return value
    hour, minute = str(value).split(":")[:2]
    return dtime(int(hour), int(minute))


def build_problem(payload):
    """Chuyển payload của UI thành tham số cho 2 bộ giải (cùng một dữ liệu)."""
    subjects = [
        {"ma_mon": s["maMon"], "thoi_luong_phut": int(s["thoiLuongPhut"]),
         "hinh_thuc": s.get("hinhThuc", "On-screen")}
        for s in payload["subjects"]
    ]
    rooms = [
        {"ma_phong": r["maPhong"], "suc_chua": int(r["sucChua"]),
         "tinh_trang": r.get("tinhTrang", "Working"),
         "loai_phong": r.get("loaiPhong", "Lab")}
        for r in payload["rooms"]
    ]
    room_software = [
        {"ma_phong": r["maPhong"], "ma_pm": pm}
        for r in payload["rooms"] for pm in r.get("phanMem", [])
    ]
    subject_software = [
        {"ma_mon": s["maMon"], "ma_pm": pm}
        for s in payload["subjects"] for pm in s.get("phanMem", [])
    ]
    slots = [
        {"ma_khung": int(s["maKhung"]), "ngay_thi": s["ngayThi"], "ca_thi": int(s["caThi"]),
         "gio_bat_dau": _time(s["gioBd"]), "gio_ket_thuc": _time(s["gioKt"])}
        for s in payload["slots"]
    ]
    enrolled = {s["ma_mon"]: [] for s in subjects}
    for row in payload["enrollment"]:
        if row["maMon"] in enrolled:
            enrolled[row["maMon"]].append(row["maSv"])

    return {
        "students": payload.get("students", []),
        "subjects": subjects,
        "rooms": rooms,
        "slots": slots,
        "room_software": room_software,
        "subject_software": subject_software,
        "enrolled": enrolled,
    }



def summarise(label, sessions, registrations, unscheduled, stats, problem, wall_time, weights=None):
    """Gộp thống kê bộ giải + đánh giá độc lập (validator) thành một dòng bảng."""
    from validator import evaluate as evaluate_plan

    plan = evaluate_plan(
        sessions=sessions,
        registrations=registrations,
        subjects=problem["subjects"],
        rooms=problem["rooms"],
        room_software=problem["room_software"],
        subject_software=problem["subject_software"],
        slots=problem["slots"],
    )
    # Chi phí chung, cùng công thức cho cả hai bộ giải. Không dùng objective nội bộ
    # của CP-SAT vì nó nhân big-M cho chỗ bỏ nên khác thang với GA.
    w = weights or {}
    quality_cost = (
        float(w.get("alpha", 0)) * plan["daily_excess"]
        + float(w.get("beta", 0)) * plan["short_rest"]
        + float(w.get("gamma", 0)) * plan["room_sessions"]
    )
    cost = quality_cost + float(w.get("skipPenalty", w.get("skip_penalty", 0))) * len(unscheduled)
    objective = stats.get("objective")
    best_bound = stats.get("best_bound")
    gap_pct = None
    if objective not in (None, 0) and best_bound is not None:
        gap_pct = (objective - best_bound) / abs(objective) * 100.0
    return {
        "algorithm": label,
        "status": stats.get("status"),
        "wall_time": round(wall_time, 2),
        "solver_time": round(float(stats.get("solve_time") or 0), 2),
        "objective": objective,
        "cost": round(cost, 2),
        "quality_cost": round(quality_cost, 2),
        "best_bound": best_bound,
        "gap_pct": gap_pct,
        "generations": stats.get("generations"),
        "population": stats.get("population"),
        "trace": list(stats.get("trace") or []),
        "sessions": plan["sessions"],
        "rooms_opened": plan["rooms_opened"],
        "registrations": plan["registrations"],
        "unscheduled": len(unscheduled),
        "subjects_scheduled": plan["subjects_scheduled"],
        "slots_used": plan["slots_used"],
        "daily_excess": plan["daily_excess"],
        "short_rest": plan["short_rest"],
        "room_sessions": plan["room_sessions"],
        "peak_rooms": plan["peak_rooms"],
        "violations": plan["violations"],
        "total_violations": plan["total_violations"],
        "feasible": plan["feasible"],
    }


def _base_kwargs(problem, params):
    """Tham số chung cho cả hai bộ giải (cùng dữ liệu, cùng hàm mục tiêu)."""
    return dict(
        students=problem["students"],
        subjects=problem["subjects"],
        rooms=problem["rooms"],
        room_software=problem["room_software"],
        subject_software=problem["subject_software"],
        slots=problem["slots"],
        enrolled=problem["enrolled"],
        alpha=float(params.get("dailyWeight", params.get("alpha", 10))),
        beta=float(params.get("restWeight", params.get("beta", 1))),
        gamma=float(params.get("roomWeight", params.get("gamma", 3))),
        skip_penalty=float(params.get("skipPenalty", 1000)),
        random_scores=bool(params.get("randomScores", False)),
        same_slot=params.get("sameSlot", []),
        blocked={tuple(pair) for pair in params.get("blocked", [])},
    )


def _cp_workers(requested):
    """Số worker CP-SAT khi phải chia CPU với GA (1 lõi).

    Trước đây lấy nguyên `workers` của UI: máy 4 lõi mà đặt 4 worker thì GA
    tranh CPU với CP-SAT, hai bên cùng chậm và chạy song song không còn lợi
    thế. Chừa ít nhất một lõi cho GA, không vượt quá số lõi thực.
    """
    cpus = os.cpu_count() or 2
    return max(1, min(int(requested), max(1, cpus - 1)))


def run_cp_sat_worker(args):
    """Chạy CP-SAT trong tiến trình riêng (gọi qua ProcessPoolExecutor)."""
    from exam_scheduler import schedule_cp_sat

    problem, params = args
    started = time.perf_counter()
    sessions, registrations, unscheduled, stats = schedule_cp_sat(
        **_base_kwargs(problem, params),
        time_limit=float(params.get("timeLimit", 60)),
        seed=int(params.get("seed", 42)),
        workers=_cp_workers(params.get("workers", 4)),
    )
    stats["algorithm"] = "CP-SAT"
    return {
        "sessions": sessions,
        "registrations": registrations,
        "unscheduled": unscheduled,
        "stats": stats,
        "wall": time.perf_counter() - started,
    }


def run_ga_worker(args):
    """Chạy GA trong tiến trình riêng (gọi qua ProcessPoolExecutor)."""
    from ga_scheduler import schedule_ga

    problem, params = args
    started = time.perf_counter()
    sessions, registrations, unscheduled, stats = schedule_ga(
        **_base_kwargs(problem, params),
        time_limit=float(params.get("gaTimeLimit", params.get("timeLimit", 60))),
        seed=int(params.get("seed", 42)),
        population=int(params.get("gaPopulation", 40)),
    )
    stats["algorithm"] = "GA"
    return {
        "sessions": sessions,
        "registrations": registrations,
        "unscheduled": unscheduled,
        "stats": stats,
        "wall": time.perf_counter() - started,
    }



def main():
    # Web gửi JSON UTF-8 qua stdin; console Windows mặc định cp1252 sẽ làm hỏng
    # dấu tiếng Việt nếu không ép lại encoding.
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass

    payload = json.loads(sys.stdin.read())
    params = payload.get("params") or {}
    include_plans = bool(payload.get("includePlans"))
    weights = {
        "alpha": float(params.get("dailyWeight", params.get("alpha", 10))),
        "beta": float(params.get("restWeight", params.get("beta", 1))),
        "gamma": float(params.get("roomWeight", params.get("gamma", 3))),
        "skipPenalty": float(params.get("skipPenalty", 1000)),
    }

    problem = build_problem(payload)
    unique_students = {sv for svs in problem["enrolled"].values() for sv in svs}
    active_rooms = [r for r in problem["rooms"] if r["tinh_trang"] == "Working"]
    instance = {
        "students": len(unique_students),
        "subjects": len(problem["subjects"]),
        "rooms": len(active_rooms),
        "slots": len(problem["slots"]),
        "enrollments": sum(len(v) for v in problem["enrolled"].values()),
        "seats": sum(int(r["suc_chua"]) for r in active_rooms) * len(problem["slots"]),
    }

    # Chạy SONG SONG: hai tiến trình Python độc lập, mỗi bộ giải một process.
    started = time.perf_counter()
    with ProcessPoolExecutor(max_workers=2) as pool:
        future_cp = pool.submit(run_cp_sat_worker, (problem, params))
        future_ga = pool.submit(run_ga_worker, (problem, params))
        cp_raw = future_cp.result()
        ga_raw = future_ga.result()
    parallel_wall = time.perf_counter() - started

    cp = summarise("CP-SAT", cp_raw["sessions"], cp_raw["registrations"],
                   cp_raw["unscheduled"], cp_raw["stats"], problem, cp_raw["wall"], weights)
    ga = summarise("GA", ga_raw["sessions"], ga_raw["registrations"],
                   ga_raw["unscheduled"], ga_raw["stats"], problem, ga_raw["wall"], weights)

    # Điểm hiệu suất tổng hợp trên cùng một seed: gắn vào từng dòng để UI/báo cáo dùng chung.
    performance = performance_scores(cp, ga)
    cp["performance"] = performance["cp"]
    ga["performance"] = performance["ga"]

    if include_plans:
        for target, raw in ((cp, cp_raw), (ga, ga_raw)):
            target["plan"] = {
                "sessions": raw["sessions"],
                "registrations": raw["registrations"],
                "unscheduled": [{"maSv": sv, "maMon": c} for sv, c in raw["unscheduled"]],
            }

    cp_key = (cp["unscheduled"], cp["total_violations"], cp["cost"])
    ga_key = (ga["unscheduled"], ga["total_violations"], ga["cost"])
    verdict = "CP-SAT" if cp_key < ga_key else ("GA" if ga_key < cp_key else "HÒA")

    json.dump({
        "instance": instance,
        "cp_sat": cp,
        "ga": ga,
        "verdict": verdict,
        "performance": {
            "cp_sat": performance["cp"],
            "ga": performance["ga"],
            "winner": performance["winner"],
            "weights": performance["weights"],
        },
        "parallel": True,
        "parallel_wall": round(parallel_wall, 2),
        "params": {
            "timeLimit": float(params.get("timeLimit", 60)),
            "gaTimeLimit": float(params.get("gaTimeLimit", params.get("timeLimit", 60))),
            "seed": int(params.get("seed", 42)),
            "gaPopulation": int(params.get("gaPopulation", 40)),
            "alpha": float(params.get("dailyWeight", params.get("alpha", 10))),
            "beta": float(params.get("restWeight", params.get("beta", 1))),
            "gamma": float(params.get("roomWeight", params.get("gamma", 3))),
            "skipPenalty": float(params.get("skipPenalty", 1000)),
        },
    }, sys.stdout, default=str)


if __name__ == "__main__":
    main()

