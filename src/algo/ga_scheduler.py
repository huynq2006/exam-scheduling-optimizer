"""Bộ giải DI TRUYỀN (Genetic Algorithm) cho bài toán xếp lịch thi — dùng làm ĐỐI CHỨNG.

Mục đích duy nhất: so sánh với bộ giải CP-SAT của đồ án trên **cùng một dữ liệu** và **cùng một hàm
mục tiêu**. Không dùng trong luồng nghiệp vụ (route /api/solve vẫn gọi CP-SAT).

Hợp đồng dữ liệu giống `exam_scheduler.schedule_cp_sat`:

    schedule_ga(...) -> (sessions, registrations, unscheduled, stats)

Cách biểu diễn (chromosome): mỗi môn là một gene = mã khung giờ (chọn trong danh sách khung ĐỦ DÀI cho
môn đó). Sinh viên của một môn không bị chia phần như CP-SAT; việc **chia phòng** do bộ giải mã
(decoder) quyết định: xếp môn vào nhiều phòng cùng khung, phòng nào còn trống và đủ phần mềm.

Decoder bảo đảm mọi ràng buộc CỨNG (không trùng phòng/khung, đủ phần mềm, không vượt sức chứa, một SV
không thi 2 ca cùng khung), nên lời giải GA luôn hợp lệ về hình thức — khác biệt so với CP-SAT nằm ở
CHẤT LƯỢNG (số lượt vượt hai môn/ngày, nghỉ dưới 60 phút, số ca phòng, số chỗ bị bỏ) và ở chỗ GA
**không chứng minh được tối ưu**.
"""

import random
import time
from collections import defaultdict


def _minutes(value):
    """datetime.time -> số phút trong ngày."""
    return value.hour * 60 + value.minute


def _chromosome_seed(chromosome):
    """Seed ổn định theo nhiễm sắc thể.

    Decoder xáo trộn danh sách sinh viên khi chia phòng. Trước đây nó dùng
    chung RNG với vòng tiến hoá, nên cùng một nhiễm sắc thể được đánh giá nhiều
    lần lại cho kết quả khác nhau và làm tiêu hao RNG của GA. Seed riêng theo
    gene khiến `evaluate()` trở thành hàm thuần: cache được, và kết quả tái lập
    đúng với cùng seed.
    """
    seed = 0
    for gene in chromosome:
        seed = (seed * 1_000_003 + int(gene) + 1) & 0xFFFFFFFF
    return seed


def _slot_length_minutes(slot):
    return _minutes(slot["gio_ket_thuc"]) - _minutes(slot["gio_bat_dau"])


def schedule_ga(students, subjects, rooms, room_software, subject_software, slots,
                enrolled=None, min_subjects=3, max_subjects=5,
                alpha=10, beta=1, gamma=3, skip_penalty=1000,
                time_limit=20, seed=42, population=40, mutation_rate=0.08,
                elite=2, tournament=3, working_status="Working",
                random_scores=True, same_slot=(), blocked=None):
    """Chạy GA trong tối đa `time_limit` giây; trả về cùng cấu trúc như CP-SAT."""
    try:
        from exam_scheduler import build_enrollment  # dùng chung để đầu vào đồng nhất
    except ImportError:
        from .exam_scheduler import build_enrollment
    try:
        from exam_rules import compatible, exam_capacity
    except ImportError:
        from .exam_rules import compatible, exam_capacity
    try:
        from timetable_metrics import timetable_metrics
    except ImportError:
        from .timetable_metrics import timetable_metrics

    started = time.perf_counter()
    rnd = random.Random(seed)

    if enrolled is None:
        enrolled = build_enrollment(students, subjects, min_subjects, max_subjects)

    codes = [s["ma_mon"] for s in subjects]
    duration = {s["ma_mon"]: int(s["thoi_luong_phut"]) for s in subjects}
    enrolled = {c: list(enrolled.get(c, [])) for c in codes}
    size = {c: len(enrolled[c]) for c in codes}

    active = [r for r in rooms if r["tinh_trang"] == working_status]
    room_by_code = {r["ma_phong"]: r for r in active}
    subject_by_code = {s["ma_mon"]: s for s in subjects}
    capacity = {r["ma_phong"]: exam_capacity(r) for r in active}

    sw_room = defaultdict(set)
    for link in room_software:
        sw_room[link["ma_phong"]].add(link["ma_pm"])
    sw_subject = defaultdict(set)
    for link in subject_software:
        sw_subject[link["ma_mon"]].add(link["ma_pm"])

    ordered_slots = sorted(slots, key=lambda s: (str(s["ngay_thi"]), s["ca_thi"]))
    slot_codes = [s["ma_khung"] for s in ordered_slots]
    slot_len = {s["ma_khung"]: _slot_length_minutes(s) for s in ordered_slots}

    # Khung chồng lấn: dùng cùng phòng hoặc cùng sinh viên ở hai khung giao nhau
    # cũng là vi phạm, nên phải chặn theo tập khung giao, không chỉ theo mã khung.
    slot_by_code = {s["ma_khung"]: s for s in ordered_slots}

    def _slot_overlaps(a, b):
        sa, sb = slot_by_code[a], slot_by_code[b]
        return (sa["ngay_thi"] == sb["ngay_thi"]
                and _minutes(sa["gio_bat_dau"]) < _minutes(sb["gio_ket_thuc"])
                and _minutes(sb["gio_bat_dau"]) < _minutes(sa["gio_ket_thuc"]))

    overlapping = {
        t: {u for u in slot_codes if _slot_overlaps(t, u)} for t in slot_codes
    }

    # Khung hợp lệ theo thời lượng; phòng phù hợp phải khớp cả loại phòng
    # (Paper -> Classroom, thi trên máy -> Lab) và phần mềm, giống CP-SAT.
    allowed_slots, eligible_rooms = {}, {}
    for c in codes:
        allowed_slots[c] = [t for t in slot_codes if slot_len[t] >= duration[c]] or slot_codes[:1]
        eligible_rooms[c] = sorted(
            [r for r in capacity if capacity[r] > 0
             and compatible(subject_by_code[c], room_by_code[r], sw_subject[c], sw_room[r])],
            key=lambda r: -capacity[r],
        )

    # "Cùng khung" áp cho TỪNG môn (không tách môn sang nhiều khung). Vì chromosome
    # vốn đã là "một môn -> một khung", ràng buộc này tự thoả; không gộp các môn
    # same_slot khác nhau vào cùng một khung (chúng có thể khác thời lượng).
    blocked_cells = {tuple(pair) for pair in (blocked or ())}

    if not slot_codes:
        # Không có khung giờ: không thể tạo nhiễm sắc thể, mọi lượt đăng ký bị bỏ.
        unscheduled = [(sv, c) for c in codes for sv in enrolled[c]]
        stats = {
            "status": "GA",
            "solve_time": time.perf_counter() - started,
            "objective": float(skip_penalty) * len(unscheduled),
            "best_bound": None,
            "daily_excess": 0,
            "short_rest": 0,
            "room_sessions": 0,
            "peak_rooms": 0,
            "rooms_opened": 0,
            "sessions": 0,
            "unscheduled_subjects": len({code for _, code in unscheduled}),
            "parts": len(codes),
            "generations": 0,
            "population": 0,
            "trace": [],
        }
        return [], [], unscheduled, stats

    deadline = started + float(time_limit)


    # ------------------------------------------------------------------ #
    # Decoder: chromosome -> (sessions, registrations, unscheduled)
    # ------------------------------------------------------------------ #
    def decode(chromosome):
        plan_rnd = random.Random(_chromosome_seed(chromosome))
        slot_of_subject = dict(zip(codes, chromosome))
        per_slot = defaultdict(list)
        for c in codes:
            per_slot[slot_of_subject[c]].append(c)

        sessions, registrations, unscheduled = [], [], []
        room_slots = defaultdict(set)
        student_slots = defaultdict(set)
        ma_lich = 0

        for t in slot_codes:
            for c in sorted(per_slot.get(t, []), key=lambda code: -size[code]):
                if size[c] == 0:
                    continue
                if slot_len[t] < duration[c]:
                    # Không khung nào đủ dài (gene rơi vào khung ngắn): để unscheduled,
                    # không tạo ca sai thời lượng.
                    unscheduled.extend((sv, c) for sv in enrolled[c])
                    continue

                # Một SV không thể thi 2 ca chồng giờ -> SV vướng bị đẩy sang unscheduled.
                pending = []
                for sv in enrolled[c]:
                    if student_slots[sv] & overlapping[t]:
                        unscheduled.append((sv, c))
                    else:
                        pending.append(sv)
                if not pending:
                    continue
                plan_rnd.shuffle(pending)

                for r in eligible_rooms[c]:
                    if not pending:
                        break
                    if room_slots[r] & overlapping[t] or (r, t) in blocked_cells:
                        continue
                    take, pending = pending[:capacity[r]], pending[capacity[r]:]
                    if not take:
                        break
                    room_slots[r].add(t)
                    ma_lich += 1
                    sessions.append({"ma_lich": ma_lich, "ma_mon": c, "ma_phong": r, "ma_khung": t})
                    for seat, sv in enumerate(take, start=1):
                        student_slots[sv].add(t)
                        score = (round(min(10, max(0, plan_rnd.gauss(6.8, 1.6))), 2)
                                 if random_scores else None)
                        registrations.append({"ma_sv": sv, "ma_lich": ma_lich,
                                              "so_may": seat, "diem": score})
                for sv in pending:            # hết phòng trống trong khung này
                    unscheduled.append((sv, c))

        return sessions, registrations, unscheduled

    def objective_of(sessions, registrations, unscheduled):
        metrics = timetable_metrics(sessions, registrations, ordered_slots)
        cost = (alpha * metrics["daily_excess"]
                + beta * metrics["short_rest"]
                + gamma * metrics["room_sessions"]
                + skip_penalty * len(unscheduled))
        return cost, metrics

    def random_chromosome():
        return [rnd.choice(allowed_slots[c]) for c in codes]

    def evaluate(chromosome):
        sessions, registrations, unscheduled = decode(chromosome)
        cost, metrics = objective_of(sessions, registrations, unscheduled)
        return cost, {
            "sessions": sessions,
            "registrations": registrations,
            "unscheduled": unscheduled,
            "daily_excess": metrics["daily_excess"],
            "short_rest": metrics["short_rest"],
            "room_sessions": metrics["room_sessions"],
            "peak_rooms": metrics["peak_rooms"],
            "rooms_opened": len({s["ma_phong"] for s in sessions}),
        }

    return _evolve(rnd, evaluate, random_chromosome, codes, allowed_slots, population,
                   mutation_rate, elite, tournament, deadline, started)


def _evolve(rnd, evaluate, random_chromosome, codes, allowed_slots, population,
            mutation_rate, elite, tournament, deadline, started):
    """Vòng tiến hoá: khởi tạo ngẫu nhiên, chọn lọc tournament, lai ghép đều, đột biến, ưu tú."""
    import time as _time

    pop = [random_chromosome() for _ in range(max(4, int(population)))]
    scored = sorted(((evaluate(ch)[0], ch) for ch in pop), key=lambda item: item[0])
    best_cost, best_chromosome = scored[0][0], scored[0][1]
    generation = 0
    trace = [best_cost]

    while _time.perf_counter() < deadline and generation < 20_000:
        generation += 1
        parents = [ch for _, ch in scored]
        # Cùng một cá thể được chọn nhiều lần trong tournament; đánh giá lại mỗi
        # lần là nhân chi phí decode lên ~7 lần mỗi thế hệ. Dùng lại điểm đã có.
        parent_cost = {tuple(ch): cost for cost, ch in scored}

        children = [ch for _, ch in scored[:max(1, elite)]]        # ưu tú giữ nguyên
        while len(children) < len(scored):
            a = min(rnd.sample(parents, min(tournament, len(parents))),
                    key=lambda ch: parent_cost[tuple(ch)])
            b = min(rnd.sample(parents, min(tournament, len(parents))),
                    key=lambda ch: parent_cost[tuple(ch)])
            child = [a[i] if rnd.random() < 0.5 else b[i] for i in range(len(codes))]
            for i, c in enumerate(codes):
                if rnd.random() < mutation_rate:
                    child[i] = rnd.choice(allowed_slots[c])
            children.append(child)

        scored = sorted(((evaluate(ch)[0], ch) for ch in children), key=lambda item: item[0])
        if scored[0][0] < best_cost:
            best_cost, best_chromosome = scored[0][0], scored[0][1]
        trace.append(scored[0][0])

    cost, detail = evaluate(best_chromosome)
    sessions = detail["sessions"]
    registrations = detail["registrations"]
    unscheduled = detail["unscheduled"]

    stats = {
        "status": "GA",
        "solve_time": _time.perf_counter() - started,
        "objective": float(cost),
        "best_bound": None,        # GA không có cận tin cậy => không chứng minh được tối ưu
        "daily_excess": detail["daily_excess"],
        "short_rest": detail["short_rest"],
        "room_sessions": detail["room_sessions"],
        "peak_rooms": detail["peak_rooms"],
        "rooms_opened": detail["rooms_opened"],
        "sessions": len(sessions),
        "unscheduled_subjects": len({code for _, code in unscheduled}),
        "parts": len(codes),
        "generations": generation,
        "population": len(pop),
        "trace": trace[-50:],
    }
    return sessions, registrations, unscheduled, stats

