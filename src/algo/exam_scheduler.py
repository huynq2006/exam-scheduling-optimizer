"""CP-SAT exam scheduling with coverage first, then daily excess, short rests and room sessions."""
import random
from collections import defaultdict
from math import isfinite

# pyrefly: ignore[missing-import]
from ortools.sat.python import cp_model


from src.algo.exam_rules import compatible, exam_capacity, overlap_groups, seconds
from src.algo.timetable_metrics import timetable_metrics


def build_enrollment(students, subjects, min_subjects=3, max_subjects=5):
    """Random enrolment, same rule as the greedy generator. Replace by a DB read of dang_ky_mon."""
    codes = [s["ma_mon"] for s in subjects]
    enrolled = {c: [] for c in codes}
    for stu in students:
        k = min(random.randint(min_subjects, max_subjects), len(codes))
        for c in random.sample(codes, k):
            enrolled[c].append(stu["ma_sv"])
    return enrolled


def schedule_cp_sat(students, subjects, rooms, room_software, subject_software, slots,
                    enrolled=None, min_subjects=3, max_subjects=5,
                    alpha=10, beta=1, gamma=3, skip_penalty=1000,
                    time_limit=30, seed=42, workers=8,
                    working_status="Working", random_scores=True,
                    split_subjects=True, max_part_size=None, same_slot=(), blocked=None):
    """
    Returns (sessions, registrations, unscheduled, stats) - the first three have exactly the
    shape of the greedy scheduler, so insert_sessions / insert_registrations stay unchanged.

    Flexible subjects are grouped by class and student ID in batches that fit the
    smallest eligible room. Batches may share rooms or use different slots.
    same_slot subjects stay together. max_part_size can further reduce batch size.
    """
    if any(not isfinite(w) or w < 0 for w in (alpha, beta, gamma, skip_penalty)):
        raise ValueError("Scheduling weights must be finite and non-negative")
    if enrolled is None:
        enrolled = build_enrollment(students, subjects, min_subjects, max_subjects)
    if max_part_size is not None and max_part_size < 1:
        raise ValueError("max_part_size must be positive")

    C = [s["ma_mon"] for s in subjects]
    unknown = sorted(set(enrolled) - set(C))
    if unknown:
        raise ValueError(f"Enrolment references unknown subject code(s): {', '.join(unknown)}")
    enrolled = {c: list(enrolled.get(c, [])) for c in C}
    n = {c: len(enrolled[c]) for c in C}
    duration = {s["ma_mon"]: s["thoi_luong_phut"] for s in subjects}

    active = [r for r in rooms if r["tinh_trang"] == working_status]
    R = [r["ma_phong"] for r in active]
    K = {r["ma_phong"]: exam_capacity(r) for r in active}

    T = [sl["ma_khung"] for sl in slots]
    slot_day = {sl["ma_khung"]: sl["ngay_thi"] for sl in slots}
    slot_len = {sl["ma_khung"]: (seconds(sl["gio_ket_thuc"]) - seconds(sl["gio_bat_dau"])) / 60
                for sl in slots}
    days = sorted(set(slot_day.values()))

    sw_room = defaultdict(set)
    for link in room_software:
        sw_room[link["ma_phong"]].add(link["ma_pm"])
    sw_need = defaultdict(set)
    for link in subject_software:
        sw_need[link["ma_mon"]].add(link["ma_pm"])

    eligible_rooms = {s["ma_mon"]: {r["ma_phong"] for r in active
                                    if K[r["ma_phong"]] > 0 and compatible(s, r, sw_need[s["ma_mon"]], sw_room[r["ma_phong"]])}
                      for s in subjects}


    # variables (only for valid pairs / slots long enough for the subject)
    blocked_set = set(blocked or ())
    ok_slot = {(c, t): slot_len[t] >= duration[c] for c in C for t in T}
    valid_slots = {c: [t for t in T if ok_slot[c, t]] for c in C}

    # Sức chứa thực tế của môn c tại từng ca t (đã trừ phòng bị blocked ở ca t)
    slot_cap = {}
    for c in C:
        for t in valid_slots[c]:
            raw_cap = sum(K[r] for r in eligible_rooms[c] if (r, t) not in blocked_set)
            slot_cap[c, t] = min(max_part_size, raw_cap) if max_part_size else raw_cap

    # Phân loại môn: môn 1 ca (single_slot) vs môn cần rải nhiều ca (multi_slot)
    multi_slot = set()
    if split_subjects:
        for c in C:
            if c in same_slot or not valid_slots[c]:
                continue
            min_cap = min(slot_cap[c, t] for t in valid_slots[c])
            if n[c] > min_cap:
                multi_slot.add(c)
    single_slot = [c for c in C if c not in multi_slot]

    f = {(c, r): r in eligible_rooms[c] for c in C for r in R}
    model = cp_model.CpModel()

    y = {(c, t): model.NewBoolVar(f"y_{c}_{t}") for c in C for t in valid_slots[c]}
    x = {(c, r, t): model.NewBoolVar(f"x_{c}_{r}_{t}")
         for c in C for r in R for t in valid_slots[c] if f[c, r] and (r, t) not in blocked_set}
    w = {r: model.NewBoolVar(f"w_{r}") for r in R}

    # Biến cho môn 1 ca
    skip = {c: model.NewBoolVar(f"skip_{c}") for c in single_slot}

    # Biến phân bổ động cho môn nhiều ca
    u = {(c, t): model.NewIntVar(0, min(n[c], slot_cap[c, t]), f"u_{c}_{t}")
         for c in multi_slot for t in valid_slots[c]}
    a = {(sv, c, t): model.NewBoolVar(f"a_{sv}_{c}_{t}")
         for c in multi_slot for sv in enrolled[c] for t in valid_slots[c] if slot_cap[c, t] > 0}
    skip_sv = {(sv, c): model.NewBoolVar(f"skip_{sv}_{c}")
               for c in multi_slot for sv in enrolled[c]}

    def X(c, r, t):
        return x.get((c, r, t), 0)

    def Y(c, t):
        return y.get((c, t), 0)

    def A(sv, c, t):
        return a.get((sv, c, t), 0)

    # C1, C3, C5 cho môn 1 ca
    for c in single_slot:
        model.Add(sum(Y(c, t) for t in T) + skip[c] == 1)
        for t in valid_slots[c]:
            model.Add(sum(X(c, r, t) for r in R) >= y[c, t])
            for r in R:
                if (c, r, t) in x:
                    model.Add(x[c, r, t] <= y[c, t])
            model.Add(sum(K[r] * X(c, r, t) for r in R) >= n[c] * y[c, t])

    # C1, C3, C5 động cho môn nhiều ca
    for c in multi_slot:
        for sv in enrolled[c]:
            model.Add(sum(A(sv, c, t) for t in valid_slots[c]) + skip_sv[sv, c] == 1)
        for t in valid_slots[c]:
            model.Add(sum(A(sv, c, t) for sv in enrolled[c]) == u[c, t])
            model.Add(u[c, t] <= min(n[c], slot_cap[c, t]) * y[c, t])
            model.Add(u[c, t] >= y[c, t])
            model.Add(sum(X(c, r, t) for r in R) >= y[c, t])
            for r in R:
                if (c, r, t) in x:
                    model.Add(x[c, r, t] <= y[c, t])
            model.Add(sum(K[r] * X(c, r, t) for r in R) >= u[c, t])

    # C2: Không trùng phòng ở các ca giao nhau
    overlaps = overlap_groups(slots)
    for simultaneous in overlaps:
        for r in R:
            model.Add(sum(X(c, r, t) for c in C for t in simultaneous) <= 1)

    # C4 & C8: Gom nhóm cho SV chỉ thi môn 1 ca; xét từng cá nhân cho SV có thi môn nhiều ca
    subj_of = defaultdict(set)
    for c in C:
        for sv in enrolled[c]:
            subj_of[sv].add(c)

    pure_single_groups = defaultdict(int)
    mixed_students = []
    for sv, cs in subj_of.items():
        if cs & multi_slot:
            mixed_students.append((sv, cs))
        else:
            pure_single_groups[frozenset(cs)] += 1

    groups = list(pure_single_groups)
    p = {(gi, d): model.NewIntVar(0, len(C), f"p_{gi}_{d}")
         for gi in range(len(groups)) for d in days}
    p_sv = {(sv, d): model.NewIntVar(0, len(C), f"psv_{sv}_{d}")
            for sv, _ in mixed_students for d in days}

    for gi, cs in enumerate(groups):
        for simultaneous in overlaps:
            model.Add(sum(Y(c, t) for c in cs for t in simultaneous) <= 1)
        for d in days:
            model.Add(p[gi, d] >= sum(Y(c, t) for c in cs for t in T if slot_day[t] == d) - 1)

    for sv, cs in mixed_students:
        cs_single = cs - multi_slot
        cs_multi = cs & multi_slot
        for simultaneous in overlaps:
            model.Add(
                sum(Y(c, t) for c in cs_single for t in simultaneous)
                + sum(A(sv, c, t) for c in cs_multi for t in simultaneous) <= 1
            )
        for d in days:
            model.Add(
                p_sv[sv, d] >= sum(Y(c, t) for c in cs_single for t in T if slot_day[t] == d)
                + sum(A(sv, c, t) for c in cs_multi for t in T if slot_day[t] == d) - 1
            )

    # C7: Mở phòng
    for (c, r, t), var in x.items():
        model.Add(var <= w[r])

    # Hàm mục tiêu
    open_cost = alpha * len(T) * sum(w.values())
    split_cost = (gamma - alpha) * sum(x.values()) if x else 0
    pressure = (sum(pure_single_groups[cs] * p[gi, d] for gi, cs in enumerate(groups) for d in days)
                + sum(p_sv.values()))
    unscheduled_expr = sum(skip[c] * n[c] for c in single_slot) + sum(skip_sv.values())

    secondary_range = (abs(alpha) * len(T) * len(R) + abs(gamma - alpha) * len(x)
                       + abs(beta) * sum(n.values()) * max(1, len(days)) * max(1, len(C)))
    skip_penalty = max(skip_penalty, secondary_range + 1)
    model.Minimize(open_cost + split_cost + beta * pressure + skip_penalty * unscheduled_expr)

    # Give the solver a feasible starting point even on a short interactive run.
 # Give the solver a feasible starting point even on a short interactive run.
    busy_students = defaultdict(set)
    room_use = {}
    hint_y = {}
    hint_a = set()
    conflicts = defaultdict(set)
    for group in overlaps:
        for t in group:
            conflicts[t].update(group)
    day_counts = defaultdict(int)

    for c in sorted(C, key=lambda c: (-n[c], c)):
        if c in single_slot:
            choices = []
            for t in valid_slots[c]:
                if any(conflicts[t] & busy_students[sv] for sv in enrolled[c]):
                    continue
                options = [
                    (-K[r], r) for r in sorted(eligible_rooms[c])
                    if (c, r, t) in x and not any((r, k) in room_use for k in conflicts[t])
                ]
                selected, left = [], n[c]
                for neg_cap, r in sorted(options):
                    if left <= 0:
                        break
                    selected.append(r)
                    left += neg_cap
                if left <= 0:
                    cost = sum(day_counts[sv, slot_day[t]] for sv in enrolled[c]) + len(selected)
                    choices.append((cost, t, selected))
            if choices:
                _, t, selected = min(choices)
                hint_y[c] = t
                for r in selected:
                    room_use[r, t] = c
                for sv in enrolled[c]:
                    busy_students[sv].add(t)
                    day_counts[sv, slot_day[t]] += 1
        else:
            # Gợi ý phân bổ từng sinh viên của môn nhiều ca vào các ca còn sức chứa
            avail_cap = {
                t: sum(K[r] for r in eligible_rooms[c]
                       if (c, r, t) in x and not any((r, k) in room_use for k in conflicts[t]))
                for t in valid_slots[c]
            }
            used_in_slot = defaultdict(int)
            for sv in enrolled[c]:
                best_t, best_cost = None, None
                for t in valid_slots[c]:
                    if (conflicts[t] & busy_students[sv]) or used_in_slot[t] >= avail_cap[t]:
                        continue
                    cost = (day_counts[sv, slot_day[t]], used_in_slot[t] == 0)
                    if best_cost is None or cost < best_cost:
                        best_cost, best_t = cost, t
                if best_t is not None:
                    hint_a.add((sv, c, best_t))
                    used_in_slot[best_t] += 1
                    busy_students[sv].add(best_t)
                    day_counts[sv, slot_day[best_t]] += 1

            for t, cnt in used_in_slot.items():
                if cnt <= 0:
                    continue
                hint_y[c, t] = 1
                options = [
                    (-K[r], r) for r in sorted(eligible_rooms[c])
                    if (c, r, t) in x and not any((r, k) in room_use for k in conflicts[t])
                ]
                left = cnt
                for neg_cap, r in sorted(options):
                    if left <= 0:
                        break
                    room_use[r, t] = c
                    left += neg_cap

    for (c, t), var in y.items():
        val = int(hint_y.get(c) == t) if c in single_slot else int((c, t) in hint_y)
        model.AddHint(var, val)
    for c, var in skip.items():
        model.AddHint(var, int(c not in hint_y))
    for (sv, c, t), var in a.items():
        model.AddHint(var, int((sv, c, t) in hint_a))
    for (c, t), var in u.items():
        model.AddHint(var, sum(1 for sv in enrolled[c] if (sv, c, t) in hint_a))
    for (sv, c), var in skip_sv.items():
        model.AddHint(var, int(not any((sv, c, t) in hint_a for t in valid_slots[c])))
    for (c, r, t), var in x.items():
        model.AddHint(var, int(room_use.get((r, t)) == c))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.random_seed = seed
    solver.parameters.num_workers = workers
    status = solver.Solve(model)
    status_name = solver.StatusName(status)

    sessions, registrations, unscheduled = [], [], []
    shortages = {}
    for code in same_slot:
        if code in n:
            best_capacity = max(
                (sum(K[r] for r in eligible_rooms[code] if (code, r, t) in x) for t in T), default=0
            )
            if n[code] > best_capacity:
                shortages[code] = n[code] - best_capacity
    stats = {"status": status_name, "solve_time": solver.WallTime(), "capacity_shortages": shortages}
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        for c in C:
            unscheduled.extend((sv, c) for sv in enrolled[c])
        return sessions, registrations, unscheduled, stats

    # decode: seat students room by room
    chosen = defaultdict(list)  # (c, t) -> [rooms]
    for (c, r, t), var in x.items():
        if solver.Value(var):
            chosen[c, t].append(r)

    ma_lich = 0
    for (c, t), room_list in sorted(chosen.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        if c in multi_slot:
            pending = [sv for sv in enrolled[c] if (sv, c, t) in a and solver.Value(a[sv, c, t])]
        else:
            pending = enrolled[c][:]
        random.shuffle(pending)
        for r in sorted(room_list, key=lambda rr: -K[rr]):
            group = pending[:K[r]]
            pending = pending[K[r]:]
            if not group:
                continue
            ma_lich += 1
            sessions.append({"ma_lich": ma_lich, "ma_mon": c, "ma_phong": r, "ma_khung": t})
            for seat, sv in enumerate(group, start=1):
                score = round(min(10, max(0, random.gauss(6.8, 1.6))), 2) if random_scores else None
                registrations.append({"ma_sv": sv, "ma_lich": ma_lich, "so_may": seat, "diem": score})

    for c in single_slot:
        if solver.Value(skip[c]):
            unscheduled.extend((sv, c) for sv in enrolled[c])
    for (sv, c), var in skip_sv.items():
        if solver.Value(var):
            unscheduled.append((sv, c))

    stats.update(timetable_metrics(sessions, registrations, slots))
    stats.update(objective=solver.ObjectiveValue(), best_bound=solver.BestObjectiveBound(),
                 rooms_opened=len({s["ma_phong"] for s in sessions}), sessions=len(sessions),
                 unscheduled_subjects=sum(solver.Value(v) for v in skip.values()),   # = skipped parts
                 parts=len(C))
    return sessions, registrations, unscheduled, stats
