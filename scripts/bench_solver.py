"""Benchmark bộ giải CP-SAT so với greedy cho nhiều quy mô dữ liệu (KHÔNG chạm DB).

Usage (chạy từ gốc repo, dùng .venv có ortools):

    .\\.venv\\Scripts\\python.exe scripts\\bench_solver.py <n_sv> <n_mon> <n_phong> <n_ngay> <time_limit> [seed] [synth_mon]

    n_mon      : số môn lấy từ catalogue của scripts/generate_data.py (tối đa 22)
    synth_mon  : nếu > 0, sinh thêm bấy nhiêu môn tổng hợp (mã SUBxxxx, phần mềm ngẫu nhiên)
                 để mô phỏng campus lớn có nhiều học phần

Ví dụ:
    python scripts/bench_solver.py 200 16 8 5 30
    python scripts/bench_solver.py 5000 0 40 20 90 42 300

Số liệu in ra (mỗi dòng một sự kiện):
    [INSTANCE] kích thước bài toán: SV, môn, phòng, khung, đăng ký, số nhóm SV,
               số biến x tối đa, số ràng buộc C4, tổng số ghế khả dụng
    [GREEDY]   thời gian, số ca, chỉ số chất lượng, số xung đột khung của greedy
    [CPSAT ]   thời gian, status (OPTIMAL/FEASIBLE/UNKNOWN), objective, best_bound, gap, ...

Dùng để tái lập bảng số liệu trong docs/he-thong-hoat-dong-va-luong-xu-ly-ngoai-le.md (mục 17).
"""
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "src", "algo"))

from scripts.generate_data import (  # noqa: E402
    build_enrollment,
    generated_exam_schedule,
    generated_room_software,
    generated_rooms,
    generated_software,
    generated_students,
    generated_subject_software,
    generated_subjects,
    generated_time_slots,
)
from exam_scheduler import schedule_cp_sat  # noqa: E402
from timetable_metrics import timetable_metrics  # noqa: E402


def synth_subjects(n, software, seed=42):
    """Sinh n môn tổng hợp (catalogue của repo chỉ có 22 môn) để mô phỏng campus lớn."""
    import random

    rnd = random.Random(seed)
    durations = [60, 90, 120, 150]
    forms = ["On-screen", "Computer-based test", "Practical"]
    subjects = []
    for i in range(1, n + 1):
        subjects.append({
            "ma_mon": f"SUB{i:04d}",
            "ten_mon": f"Mon thi {i}",
            "so_tin_chi": rnd.choice([2, 3, 3, 4]),
            "thoi_luong_phut": rnd.choice(durations),
            "hinh_thuc": rnd.choice(forms),
        })
    links = []
    for subject in subjects:
        k = rnd.choice([0, 0, 1, 1, 2])
        for pm in rnd.sample(software, min(k, len(software))):
            links.append({"ma_mon": subject["ma_mon"], "ma_pm": pm["ma_pm"]})
    return subjects, links


def greedy_stats(sessions, registrations, slots):
    """Chỉ số chất lượng và số xung đột (một SV thi 2 ca cùng khung) của một lời giải bất kỳ."""
    metrics = timetable_metrics(sessions, registrations, slots)

    slot_of = {s["ma_lich"]: s["ma_khung"] for s in sessions}
    per_slot = {}
    for r in registrations:
        k = slot_of.get(r["ma_lich"])
        if k is None:
            continue
        per_slot[(r["ma_sv"], k)] = per_slot.get((r["ma_sv"], k), 0) + 1
    conflicts = sum(1 for c in per_slot.values() if c > 1)
    return metrics, conflicts


def build_instance(n_sv, n_mon, n_phong, n_ngay, seed=42, synth=0):
    import random

    from faker import Faker

    random.seed(seed)
    Faker.seed(seed)
    software = generated_software()
    students = generated_students(n_sv)
    rooms = generated_rooms(n_phong)
    if synth:
        subjects, subject_sw = synth_subjects(synth, software, seed)
    else:
        subjects = generated_subjects(n_mon)
        subject_sw = generated_subject_software(subjects)
    slots = generated_time_slots(n_ngay)
    room_sw = generated_room_software(rooms)
    enrolled = build_enrollment(students, [s["ma_mon"] for s in subjects])
    return {
        "students": students,
        "subjects": subjects,
        "rooms": rooms,
        "slots": slots,
        "room_sw": room_sw,
        "subject_sw": subject_sw,
        "enrolled": enrolled,
    }


def subject_groups(enrolled):
    """Nhóm sinh viên theo tập môn giống nhau (đúng như mô hình CP-SAT dùng)."""
    subj_of = {}
    for code, students in enrolled.items():
        for ma_sv in students:
            subj_of.setdefault(ma_sv, set()).add(code)
    return {ma_sv: cs for ma_sv, cs in subj_of.items()}



def main():
    if len(sys.argv) < 6:
        print(__doc__)
        return
    n_sv, n_mon, n_phong, n_ngay, tl = (int(x) for x in sys.argv[1:6])
    seed = int(sys.argv[6]) if len(sys.argv) > 6 else 42
    synth = int(sys.argv[7]) if len(sys.argv) > 7 else 0

    inst = build_instance(n_sv, n_mon, n_phong, n_ngay, seed, synth)
    active = [r for r in inst["rooms"] if r["tinh_trang"] == "Working"]
    n_enroll = sum(len(v) for v in inst["enrolled"].values())
    groups = {frozenset(cs) for cs in subject_groups(inst["enrolled"]).values()}
    n_x_ub = len(inst["subjects"]) * len(active) * len(inst["slots"])
    n_c4 = len(groups) * len(inst["slots"])
    seats = sum(r["suc_chua"] for r in active) * len(inst["slots"])

    print(f"[INSTANCE] sv={n_sv} mon={len(inst['subjects'])} phong={n_phong} (active={len(active)}) "
          f"ngay={n_ngay} khung={len(inst['slots'])} dang_ky={n_enroll} nhom_sv={len(groups)} "
          f"x_bien_ub={n_x_ub} c4_rang_buoc={n_c4} tong_ghe_kha_dung={seats}", flush=True)

    # ---------- 1. Greedy (baseline, thuần Python, không ràng buộc mục tiêu) ----------
    t0 = time.perf_counter()
    g_sessions, g_regs, g_unsched = generated_exam_schedule(
        inst["students"], inst["subjects"], inst["rooms"], inst["room_sw"],
        inst["subject_sw"], inst["slots"], enrolled=inst["enrolled"],
    )
    g_time = time.perf_counter() - t0
    g_metrics, g_conf = greedy_stats(g_sessions, g_regs, inst["slots"])
    print(f"[GREEDY] time={g_time:.2f}s sessions={len(g_sessions)} "
          f"registrations={len(g_regs)} unscheduled={len(g_unsched)} "
          f"rooms_used={len({s['ma_phong'] for s in g_sessions})} "
          f"daily_excess={g_metrics['daily_excess']} short_rest={g_metrics['short_rest']} "
          f"room_sessions={g_metrics['room_sessions']} peak_rooms={g_metrics['peak_rooms']} "
          f"xung_dot_khung={g_conf}", flush=True)

    # ---------- 2. CP-SAT (mô hình của đồ án) ----------
    t0 = time.perf_counter()
    sessions, regs, unsched, stats = schedule_cp_sat(
        students=[{"ma_sv": s["ma_sv"], "lop": s["lop"]} for s in inst["students"]],
        subjects=inst["subjects"],
        rooms=inst["rooms"],
        room_software=inst["room_sw"],
        subject_software=inst["subject_sw"],
        slots=inst["slots"],
        enrolled=inst["enrolled"],
        time_limit=tl,
        seed=seed,
        workers=8,
        random_scores=False,
    )
    wall = time.perf_counter() - t0
    obj = stats.get("objective")
    bound = stats.get("best_bound")
    gap = ""
    if obj not in (None, 0) and bound is not None:
        # CẢNH BÁO: gap chỉ có nghĩa khi không có môn bị bỏ; khi có skip, bound có thể âm.
        gap = f"{(obj - bound) / abs(obj) * 100:.2f}%"
    print(f"[CPSAT ] time={wall:.2f}s solver_time={stats.get('solve_time', 0):.2f} "
          f"status={stats.get('status')} sessions={len(sessions)} regs={len(regs)} "
          f"unscheduled={len(unsched)} parts={stats.get('parts')} "
          f"rooms_opened={stats.get('rooms_opened')} daily_excess={stats.get('daily_excess')} "
          f"short_rest={stats.get('short_rest')} room_sessions={stats.get('room_sessions')} "
          f"peak_rooms={stats.get('peak_rooms')} "
          f"objective={obj} best_bound={bound} gap={gap}", flush=True)


if __name__ == "__main__":
    main()
