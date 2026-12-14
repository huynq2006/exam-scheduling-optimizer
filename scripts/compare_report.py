"""Chạy nhiều seed CP-SAT vs GA và xuất báo cáo HTML đầy đủ.

Cách dùng (từ gốc repo, Python có `ortools`):

    .\\.venv\\Scripts\\python.exe scripts\\compare_report.py
    .\\.venv\\Scripts\\python.exe scripts\\compare_report.py --seeds 1-10 --cp-time 30 --jobs 4
    .\\.venv\\Scripts\\python.exe scripts\\compare_report.py --memory 200 16 8 5 --seeds 1-3 --cp-time 5
    .\\.venv\\Scripts\\python.exe scripts\\compare_report.py --seeds 1-20 --jobs 6 --out docs/bao-cao-so-sanh.html

Mặc định đọc dữ liệu THẬT từ MySQL master (giống `compare_solvers.py`); dùng `--memory` để
sinh dữ liệu trong bộ nhớ, không cần DB.

Báo cáo gồm: KPI, thống kê mean/std qua các seed, bảng so sánh từng seed (thanh ngang),
tổng hợp 5 nhóm vi phạm, biểu đồ hội tụ 50 thế hệ cuối của GA, và bảng chi tiết từng lần chạy.
Không ghi gì vào DB, không sửa logic hai bộ giải.
"""

import argparse
import os
import subprocess
import sys
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Console Windows mặc định cp1252 sẽ không in được tiếng Việt.
for stream in (sys.stdout, sys.stderr):
    try:
        stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "src", "algo"))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

from compare_cli import build_problem  # noqa: E402
from compare_solvers import payload_from_db, payload_from_memory  # noqa: E402
from comparison_report import (  # noqa: E402
    METRICS,
    _fmt,
    aggregate,
    build_report,
    parse_seeds,
    render_html,
    run_seeds,
)


def git_revision():
    try:
        return subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=ROOT, capture_output=True, text=True, timeout=5,
        ).stdout.strip() or None
    except Exception:  # noqa: BLE001 - thông tin phụ, thiếu cũng được
        return None


def instance_summary(problem):
    unique_students = {sv for svs in problem["enrolled"].values() for sv in svs}
    active = [r for r in problem["rooms"] if r["tinh_trang"] == "Working"]
    return {
        "students": len(unique_students),
        "subjects": len(problem["subjects"]),
        "rooms": len(active),
        "slots": len(problem["slots"]),
        "enrollments": sum(len(v) for v in problem["enrolled"].values()),
        "seats": sum(int(r["suc_chua"]) for r in active) * len(problem["slots"]),
    }


def print_summary(report):
    agg = report["aggregate"]
    print("\n" + "=" * 78)
    print(f"Tổng hợp {agg['n']} seed — CP-SAT thắng {agg['verdicts']['CP-SAT']}, "
          f"GA thắng {agg['verdicts']['GA']}, hòa {agg['verdicts']['hòa']}")
    print("=" * 78)
    print(f"{'Chỉ số':38}{'CP-SAT':>16}{'GA':>16}{'Tốt hơn':>8}")
    print("-" * 78)
    for metric in agg["metrics"]:
        if metric["key"] not in {
            "cost", "objective", "wall_time", "unscheduled", "coverage_pct",
            "daily_excess", "short_rest", "room_sessions", "peak_rooms", "total_violations",
        }:
            continue
        cp = metric["cp"]
        ga = metric["ga"]
        cp_text = "—" if not cp else _fmt(cp["mean"], metric["decimals"])
        ga_text = "—" if not ga else _fmt(ga["mean"], metric["decimals"])
        print(f"{metric['label']:38}{cp_text:>16}{ga_text:>16}{metric['winner']:>8}")
    print("-" * 78)
    perf = report["aggregate"].get("performance") or {}
    if perf.get("cp", {}).get("score") is not None:
        print(f"{'Điểm hiệu suất tổng hợp (0-100)':38}"
              f"{perf['cp']['score']:>16.1f}{perf['ga']['score']:>16.1f}"
              f"{('CP-SAT' if perf['cp']['score'] > perf['ga']['score'] else 'GA' if perf['ga']['score'] > perf['cp']['score'] else 'Hòa'):>8}")
        wins = perf.get("wins") or {}
        print(f"  Thắng theo điểm: CP-SAT {wins.get('CP-SAT', 0)} · "
              f"GA {wins.get('GA', 0)} · Hòa {wins.get('Hòa', 0)}")
    print(f"Thời gian bộ giải cộng dồn {report['timing']['solver_wall_sum']:.1f}s, "
          f"thời gian thực tế {report['timing']['wall_total']:.1f}s với "
          f"{report['timing']['jobs']} tiến trình "
          f"(hệ số {report['timing']['speedup']:.2f}×)")


def main():
    ap = argparse.ArgumentParser(
        description="Chạy nhiều seed CP-SAT vs GA và xuất báo cáo HTML",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("--memory", nargs=4, metavar=("N_SV", "N_MON", "N_PHONG", "N_NGAY"),
                    help="dùng dữ liệu sinh trong bộ nhớ thay vì đọc MySQL")
    ap.add_argument("--seeds", default="1-5",
                    help="danh sách seed, vd '1-5' hoặc '1,2,3,7' (mặc định 1-5)")
    ap.add_argument("--cp-time", type=float, default=20.0, help="giới hạn thời gian CP-SAT (giây)")
    ap.add_argument("--ga-time", type=float, default=None,
                    help="giới hạn thời gian GA (giây), mặc định bằng --cp-time")
    ap.add_argument("--ga-population", type=int, default=40, help="kích thước quần thể GA")
    ap.add_argument("--workers", type=int, default=4, help="số worker của CP-SAT")
    ap.add_argument("--jobs", type=int, default=2,
                    help="số tiến trình chạy song song (mặc định 2: CP-SAT + GA mỗi seed)")
    ap.add_argument("--data-seed", type=int, default=42, help="seed sinh dữ liệu (chỉ với --memory)")
    ap.add_argument("--daily-weight", type=float, default=10.0, help="alpha: phạt vượt 2 môn/ngày")
    ap.add_argument("--rest-weight", type=float, default=1.0, help="beta: phạt nghỉ < 60 phút")
    ap.add_argument("--room-weight", type=float, default=3.0, help="gamma: phạt ca phòng")
    ap.add_argument("--skip-penalty", type=float, default=1000.0, help="phạt mỗi chỗ bị bỏ")
    ap.add_argument("--out", default=os.path.join("data", "exports", "so-sanh-ga-cp-sat.html"),
                    help="đường dẫn file HTML đầu ra")
    ap.add_argument("--json", default=None, help="tuỳ chọn: ghi thêm dữ liệu thô dạng JSON")
    args = ap.parse_args()

    if args.cp_time <= 0:
        ap.error("--cp-time phải > 0")
    if args.jobs < 1:
        ap.error("--jobs phải >= 1")

    try:
        seeds = parse_seeds(args.seeds)
    except ValueError as exc:
        ap.error(str(exc))

    ga_time = args.ga_time if args.ga_time is not None else args.cp_time
    if args.memory:
        payload = payload_from_memory(*[int(x) for x in args.memory], seed=args.data_seed)
        source = ("dữ liệu sinh trong bộ nhớ · "
                  f"SV={args.memory[0]} · môn={args.memory[1]} · "
                  f"phòng={args.memory[2]} · ngày={args.memory[3]} · data-seed={args.data_seed}")
    else:
        try:
            payload = payload_from_db()
        except Exception as exc:  # noqa: BLE001 - hướng dẫn người dùng khi DB chưa chạy
            print(f"Không đọc được dữ liệu từ MySQL: {exc}\n"
                  "Kiểm tra cụm Docker/`.env`, hoặc chạy với --memory để không cần DB.",
                  file=sys.stderr)
            return 2
        source = "MySQL master (dữ liệu thật trong DB)"

    params = {
        "alpha": args.daily_weight,
        "beta": args.rest_weight,
        "gamma": args.room_weight,
        "skipPenalty": args.skip_penalty,
        "timeLimit": args.cp_time,
        "gaTimeLimit": ga_time,
        "gaPopulation": args.ga_population,
        "workers": args.workers,
        "randomScores": False,
    }
    payload["params"] = params
    problem = build_problem(payload)
    instance = instance_summary(problem)

    print(f"Dữ liệu: {source}")
    print(f"Instance: {instance['students']:,} SV · {instance['subjects']} học phần · "
          f"{instance['rooms']} phòng · {instance['slots']} khung · "
          f"{instance['enrollments']:,} lượt đăng ký")
    print(f"Seeds: {seeds} · CP-SAT {args.cp_time:g}s · GA {ga_time:g}s · "
          f"jobs={args.jobs} · workers={args.workers}\n")

    def progress(done, total, row):
        print(f"[{done:>3}/{total}] seed={row['seed']:<3} {row['algorithm']:<6} "
              f"status={row['status']:<9} mục tiêu={_fmt(row['objective'], 2):>12} "
              f"bỏ={row['unscheduled']:<4} vi phạm={row['total_violations']:<3} "
              f"thời gian={row['wall_time']:.1f}s", flush=True)

    results, timing = run_seeds(problem, params, seeds, jobs=args.jobs, on_progress=progress)

    report = build_report(
        results=results,
        timing=timing,
        instance=instance,
        params=params,
        source=source,
        generated_at=datetime.now().astimezone().strftime("%Y-%m-%d %H:%M:%S %Z"),
        provenance={
            "python": sys.version.split()[0],
            "git": git_revision(),
        },
    )

    out_path = os.path.join(ROOT, args.out)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as fh:
        fh.write(render_html(report))

    print_summary(report)
    print(f"\nĐã ghi báo cáo HTML: {os.path.relpath(out_path, ROOT)}")

    if args.json:
        json_path = os.path.join(ROOT, args.json)
        os.makedirs(os.path.dirname(json_path), exist_ok=True)
        import json

        slim = {**report, "results": [
            {k: v for k, v in row.items() if k != "trace"} for row in results
        ]}
        with open(json_path, "w", encoding="utf-8") as fh:
            json.dump(slim, fh, ensure_ascii=False, indent=2)
        print(f"Đã ghi dữ liệu thô: {os.path.relpath(json_path, ROOT)}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
