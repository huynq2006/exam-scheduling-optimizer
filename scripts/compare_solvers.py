"""So sánh CP-SAT và GA trên dữ liệu THẬT trong MySQL (mặc định) hoặc dữ liệu sinh trong bộ nhớ.

Cách dùng (từ gốc repo):

    .\\.venv\\Scripts\\python.exe scripts\\compare_solvers.py                      # đọc DB, 20s/20s
    .\\.venv\\Scripts\\python.exe scripts\\compare_solvers.py --cp-time 30 --ga-time 30
    .\\.venv\\Scripts\\python.exe scripts\\compare_solvers.py --memory 200 16 8 5  # không cần DB
    .\\.venv\\Scripts\\python.exe scripts\\compare_solvers.py --out docs/so-sanh-cp-sat-va-ga.md

Script in bảng markdown, (tuỳ chọn) ghi bảng vào file để chèn vào báo cáo, và tạo CSV trong
`data/exports/`. KHÔNG ghi gì vào DB — an toàn với dữ liệu nghiệp vụ.
"""
import argparse
import csv
import os
import sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "src", "algo"))

from compare_cli import build_problem, summarise  # noqa: E402
from exam_scheduler import schedule_cp_sat  # noqa: E402
from ga_scheduler import schedule_ga  # noqa: E402
from performance_index import performance_scores  # noqa: E402


def payload_from_db():
    """Đọc dữ liệu đầu vào từ MASTER theo đúng truy vấn của src/ui/lib/repository.ts."""
    sys.path.insert(0, os.path.join(ROOT, "src", "backend"))
    from db_helper import get_master_connection

    conn = get_master_connection()
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT m.ma_mon, m.thoi_luong_phut, m.hinh_thuc,
                       GROUP_CONCAT(DISTINCT pm.ten_pm ORDER BY pm.ten_pm SEPARATOR '||') AS phan_mem
                  FROM mon_thi m
                  LEFT JOIN mon_thi_phan_mem r ON r.ma_mon = m.ma_mon
                  LEFT JOIN phan_mem pm ON pm.ma_pm = r.ma_pm
                 GROUP BY m.ma_mon, m.thoi_luong_phut, m.hinh_thuc
                 ORDER BY m.ma_mon""")
            subjects = [{
                "maMon": r["ma_mon"], "thoiLuongPhut": int(r["thoi_luong_phut"]),
                "phanMem": [x for x in (r["phan_mem"] or "").split("||") if x],
            } for r in cur.fetchall()]

            cur.execute("""
                SELECT p.ma_phong, p.suc_chua, p.tinh_trang,
                       GROUP_CONCAT(DISTINCT pm.ten_pm ORDER BY pm.ten_pm SEPARATOR '||') AS phan_mem
                  FROM phong_may p
                  LEFT JOIN phong_may_phan_mem x ON x.ma_phong = p.ma_phong
                  LEFT JOIN phan_mem pm ON pm.ma_pm = x.ma_pm
                 GROUP BY p.ma_phong, p.suc_chua, p.tinh_trang
                 ORDER BY p.ma_phong""")
            rooms = [{
                "maPhong": r["ma_phong"], "sucChua": int(r["suc_chua"]),
                "tinhTrang": r["tinh_trang"],
                "phanMem": [x for x in (r["phan_mem"] or "").split("||") if x],
            } for r in cur.fetchall()]

            cur.execute("""
                SELECT ma_khung, DATE_FORMAT(ngay_thi, '%Y-%m-%d') AS ngay_thi, ca_thi,
                       TIME_FORMAT(gio_bat_dau, '%H:%i') AS gio_bd,
                       TIME_FORMAT(gio_ket_thuc, '%H:%i') AS gio_kt
                  FROM khung_gio ORDER BY ngay_thi, ca_thi""")
            slots = [{"maKhung": int(r["ma_khung"]), "ngayThi": r["ngay_thi"],
                      "caThi": int(r["ca_thi"]), "gioBd": r["gio_bd"], "gioKt": r["gio_kt"]}
                     for r in cur.fetchall()]

            cur.execute("SELECT ma_sv, lop FROM sinh_vien ORDER BY ma_sv")
            students = [{"ma_sv": r["ma_sv"], "lop": r["lop"]} for r in cur.fetchall()]

            cur.execute("SELECT ma_sv, ma_mon FROM dang_ky_mon ORDER BY ma_sv, ma_mon")
            enrollment = [{"maSv": r["ma_sv"], "maMon": r["ma_mon"]} for r in cur.fetchall()]
    finally:
        conn.close()

    return {"subjects": subjects, "rooms": rooms, "slots": slots,
            "students": students, "enrollment": enrollment}


def payload_from_memory(n_sv, n_mon, n_phong, n_ngay, seed=42):
    """Sinh dữ liệu trong bộ nhớ (không cần DB) để chạy thử nhanh."""
    import random

    from scripts.generate_data import (build_enrollment, generated_room_software,
                                       generated_rooms, generated_subject_software,
                                       generated_subjects, generated_time_slots)

    random.seed(seed)
    subjects_raw = generated_subjects(n_mon)
    rooms_raw = generated_rooms(n_phong)
    slots_raw = generated_time_slots(n_ngay)
    students_raw = [{"ma_sv": f"SV{i + 1:08d}", "lop": f"D21CNTT{(i % 12) + 1:02d}"}
                    for i in range(n_sv)]
    enrolled = build_enrollment(students_raw, [s["ma_mon"] for s in subjects_raw])

    sw_of_subject = defaultdict(set)
    for link in generated_subject_software(subjects_raw):
        sw_of_subject[link["ma_mon"]].add(link["ma_pm"])
    sw_of_room = defaultdict(set)
    for link in generated_room_software(rooms_raw):
        sw_of_room[link["ma_phong"]].add(link["ma_pm"])

    return {
        "subjects": [{"maMon": s["ma_mon"], "thoiLuongPhut": s["thoi_luong_phut"],
                      "hinhThuc": s["hinh_thuc"],
                      "phanMem": sorted(sw_of_subject[s["ma_mon"]])} for s in subjects_raw],
        "rooms": [{"maPhong": r["ma_phong"], "sucChua": r["suc_chua"],
                   "tinhTrang": r["tinh_trang"], "loaiPhong": r["loai_phong"],
                   "phanMem": sorted(sw_of_room[r["ma_phong"]])}
                  for r in rooms_raw],
        "slots": [{"maKhung": s["ma_khung"], "ngayThi": str(s["ngay_thi"]),
                   "caThi": s["ca_thi"], "gioBd": s["gio_bat_dau"].strftime("%H:%M"),
                   "gioKt": s["gio_ket_thuc"].strftime("%H:%M")} for s in slots_raw],
        "students": students_raw,
        "enrollment": [{"maSv": sv, "maMon": c} for c, svs in enrolled.items() for sv in svs],
    }


COLUMNS = [
    ("status", "Trạng thái"),
    ("wall_time", "Thời gian (s)"),
    ("sessions", "Ca thi"),
    ("rooms_opened", "Phòng mở"),
    ("registrations", "Chỗ đã xếp"),
    ("unscheduled", "Chỗ chưa xếp"),
    ("daily_excess", "Vượt hai môn/ngày"),
    ("short_rest", "Nghỉ dưới 60 phút"),
    ("room_sessions", "Ca phòng"),
    ("peak_rooms", "Phòng cao điểm"),
    ("total_violations", "Vi phạm"),
    ("cost", "Chi phí chung"),
    ("objective", "Hàm mục tiêu"),
]

LOWER_IS_BETTER = {
    "wall_time", "unscheduled", "daily_excess", "short_rest",
    "room_sessions", "peak_rooms", "total_violations", "cost", "objective",
}


def markdown_table(result):
    cp, ga = result["cp_sat"], result["ga"]
    inst = result["instance"]
    lines = [
        f"Dữ liệu: **{inst['students']} SV · {inst['subjects']} học phần · {inst['rooms']} phòng · "
        f"{inst['slots']} khung · {inst['enrollments']} lượt đăng ký · {inst['seats']} ghế-khung**",
        f"Tham số: `dailyWeight={result['params']['alpha']} restWeight={result['params']['beta']} "
        f"roomWeight={result['params']['gamma']} skipPenalty=1000 seed={result['params']['seed']}` · "
        f"CP-SAT `timeLimit={result['params']['timeLimit']}s` · GA "
        f"`timeLimit={result['params']['gaTimeLimit']}s`, population={result['params']['gaPopulation']}",
        "",
        "| Chỉ số | CP-SAT | GA | Bên tốt hơn |",
        "|---|---|---|---|",
    ]
    for key, label in COLUMNS:
        a, b = cp.get(key), ga.get(key)
        better = "—"
        if key == "registrations" and isinstance(a, int) and isinstance(b, int):
            better = "CP-SAT" if a > b else ("GA" if b > a else "hòa")
        elif isinstance(a, (int, float)) and isinstance(b, (int, float)) and key in LOWER_IS_BETTER:
            better = "CP-SAT" if a < b else ("GA" if b < a else "hòa")
        lines.append(f"| {label} | {a} | {b} | {better} |")

    lines += [
        "",
        f"| **Điểm hiệu suất tổng hợp** | **{cp['performance']['score']}** | "
        f"**{ga['performance']['score']}** | **{performance['winner']}** |",
    ]

    lines += [
        "",
        f"**Kết luận tự động:** **{result['verdict']}** thắng "
        "(ưu tiên: ít chỗ chưa xếp → ít vi phạm → chi phí chung thấp hơn).",
        "",
        "> CP-SAT chỉ được coi là *tối ưu* khi `status=OPTIMAL` (khi đó `best_bound == objective`). "
        "GA không có cận tin cậy nên không bao giờ chứng minh được tối ưu.",
    ]
    return "\n".join(lines)




def main():
    ap = argparse.ArgumentParser(description="So sánh CP-SAT và GA trên cùng một dữ liệu")
    ap.add_argument("--memory", nargs=4, metavar=("N_SV", "N_MON", "N_PHONG", "N_NGAY"),
                    help="dùng dữ liệu sinh trong bộ nhớ thay vì đọc MySQL")
    ap.add_argument("--cp-time", type=float, default=20.0, help="giới hạn thời gian CP-SAT (giây)")
    ap.add_argument("--ga-time", type=float, default=None, help="giới hạn thời gian GA (giây)")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--ga-population", type=int, default=40)
    ap.add_argument("--out", help="ghi bảng markdown vào file (vd: docs/so-sanh-cp-sat-va-ga.md)")
    args = ap.parse_args()

    if args.memory:
        payload = payload_from_memory(*[int(x) for x in args.memory], seed=args.seed)
    else:
        payload = payload_from_db()

    params = {
        "alpha": 1, "beta": 3, "gamma": 1, "skipPenalty": 1000,
        "timeLimit": args.cp_time, "gaTimeLimit": args.ga_time or args.cp_time,
        "seed": args.seed, "workers": 8, "gaPopulation": args.ga_population,
        "randomScores": False,
    }
    payload["params"] = params
    problem = build_problem(payload)

    import time

    t0 = time.perf_counter()
    cp_sessions, cp_regs, cp_unsched, cp_stats = schedule_cp_sat(
        students=problem["students"], subjects=problem["subjects"], rooms=problem["rooms"],
        room_software=problem["room_software"], subject_software=problem["subject_software"],
        slots=problem["slots"], enrolled=problem["enrolled"],
        alpha=1, beta=3, gamma=1, skip_penalty=1000,
        time_limit=params["timeLimit"], seed=args.seed, workers=8, random_scores=False)
    cp_wall = time.perf_counter() - t0

    t0 = time.perf_counter()
    ga_sessions, ga_regs, ga_unsched, ga_stats = schedule_ga(
        students=problem["students"], subjects=problem["subjects"], rooms=problem["rooms"],
        room_software=problem["room_software"], subject_software=problem["subject_software"],
        slots=problem["slots"], enrolled=problem["enrolled"],
        alpha=1, beta=3, gamma=1, skip_penalty=1000,
        time_limit=params["gaTimeLimit"], seed=args.seed,
        population=args.ga_population, random_scores=False)
    ga_wall = time.perf_counter() - t0

    weights = {"alpha": 1, "beta": 3, "gamma": 1, "skipPenalty": 1000}
    cp = summarise("CP-SAT", cp_sessions, cp_regs, cp_unsched, cp_stats, problem, cp_wall, weights)
    ga = summarise("GA", ga_sessions, ga_regs, ga_unsched, ga_stats, problem, ga_wall, weights)
    performance = performance_scores(cp, ga)
    cp["performance"] = performance["cp"]
    ga["performance"] = performance["ga"]

    unique_students = {sv for svs in problem["enrolled"].values() for sv in svs}
    active = [r for r in problem["rooms"] if r["tinh_trang"] == "Working"]
    cp_key = (cp["unscheduled"], cp["total_violations"], cp["cost"])
    ga_key = (ga["unscheduled"], ga["total_violations"], ga["cost"])
    result = {
        "instance": {
            "students": len(unique_students), "subjects": len(problem["subjects"]),
            "rooms": len(active), "slots": len(problem["slots"]),
            "enrollments": sum(len(v) for v in problem["enrolled"].values()),
            "seats": sum(int(r["suc_chua"]) for r in active) * len(problem["slots"]),
        },
        "params": params, "cp_sat": cp, "ga": ga,
        "performance": performance,
        "verdict": "CP-SAT" if cp_key < ga_key else ("GA" if ga_key < cp_key else "HÒA"),
    }

    table = markdown_table(result)
    print(table)

    os.makedirs(os.path.join(ROOT, "data", "exports"), exist_ok=True)
    csv_path = os.path.join(ROOT, "data", "exports", "so-sanh-cp-sat-va-ga.csv")
    with open(csv_path, "w", newline="", encoding="utf-8-sig") as fh:
        writer = csv.writer(fh)
        writer.writerow(["bo_giai"] + [label for _, label in COLUMNS])
        writer.writerow(["CP-SAT"] + [cp.get(k) for k, _ in COLUMNS])
        writer.writerow(["GA"] + [ga.get(k) for k, _ in COLUMNS])
    print(f"\nĐã ghi CSV: {os.path.relpath(csv_path, ROOT)}")

    if args.out:
        out_path = os.path.join(ROOT, args.out)
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        with open(out_path, "w", encoding="utf-8") as fh:
            fh.write("# So sánh CP-SAT và GA (kết quả chạy tự động)\n\n" + table + "\n")
        print(f"Đã ghi báo cáo: {args.out}")


if __name__ == "__main__":
    main()
