"""
CP-SAT exam scheduler - drop-in replacement for the greedy `generated_exam_schedule`.

Model (see dac_ta_toan_hoc): x[c,r,t], y[c,t], w[r], p[g,d]
Differences from the demo xep_lich_thi.py:
  * f[c,r] checks room type and, for computer exams, required software
  * a subject may be split over several rooms in the same slot (sum K_r * x >= n_c * y)
  * a student group = a distinct set of enrolled subjects (identical sets share constraints)
  * skip[c] slack makes the model always feasible; skipped subjects are reported as unscheduled
  * a subject too big for ONE slot (n_c > total seats of the rooms that fit it in one room-sized part)
    is split into parts "<ma_mon>#1", "<ma_mon>#2", ... (students grouped by class). Each part is a
    scheduling unit placed in its own slot, so a big subject is spread over several slots instead of
    being skipped. Sessions/unscheduled always report the ORIGINAL ma_mon.

Pure Python: it does NOT touch the database. Put it in src/algo/exam_scheduler.py.
"""
import random
from collections import defaultdict

# pyrefly: ignore[missing-import]
from ortools.sat.python import cp_model


from src.algo.exam_rules import compatible, exam_capacity, overlap_groups, seconds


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
                    alpha=1, beta=3, gamma=1, skip_penalty=1000,
                    time_limit=30, seed=42, workers=8,
                    working_status="Working", random_scores=True,
                    split_subjects=True, max_part_size=None, same_slot=(), blocked=None):
    """
    Returns (sessions, registrations, unscheduled, stats) - the first three have exactly the
    shape of the greedy scheduler, so insert_sessions / insert_registrations stay unchanged.

    split_subjects : split subjects that do not fit all eligible rooms into parts
    max_part_size  : cap on students per part; default = combined capacity of eligible rooms
    """
    if enrolled is None:
        enrolled = build_enrollment(students, subjects, min_subjects, max_subjects)
    if max_part_size is not None and max_part_size < 1:
        raise ValueError("max_part_size must be positive")

    C = [s["ma_mon"] for s in subjects]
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
                                    if compatible(s, r, sw_need[s["ma_mon"]], sw_room[r["ma_phong"]])}
                      for s in subjects}

    # Split only when all compatible rooms together cannot seat the subject in one slot.
    parent = {c: c for c in C}                       # unit id -> original ma_mon
    if split_subjects:
        lop_of = {s.get("ma_sv"): s.get("lop", "") for s in students}
        units, unit_enrolled = [], {}
        for c in C:
            eligible = eligible_rooms[c]
            cap = min(max_part_size, sum(K[r] for r in eligible)) if max_part_size else sum(K[r] for r in eligible)
            if c in same_slot or cap <= 0 or n[c] <= cap:              # fits (or can never be placed): keep as is
                units.append(c)
                unit_enrolled[c] = enrolled[c]
                continue
            ordered = sorted(enrolled[c], key=lambda sv: (lop_of.get(sv, ""), sv))
            for part, start in enumerate(range(0, n[c], cap), start=1):
                chunk = ordered[start:start + cap]
                uid = f"{c}#{part}"
                units.append(uid)
                unit_enrolled[uid] = chunk
                parent[uid] = c
                duration[uid] = duration[c]
        C, enrolled = units, unit_enrolled
        n = {c: len(enrolled[c]) for c in C}

    # Use the original subject requirements for every part.
    f = {(c, r): r in eligible_rooms[parent[c]] for c in C for r in R}

    # student groups = distinct sets of enrolled subjects (weighted by how many students share them)
    subj_of = defaultdict(set)
    for c in C:
        for sv in enrolled[c]:
            subj_of[sv].add(c)
    group_count = defaultdict(int)
    for sv, cs in subj_of.items():
        group_count[frozenset(cs)] += 1
    groups = list(group_count)

    model = cp_model.CpModel()

    # variables (only for valid pairs / slots long enough for the subject)
    ok_slot = {(c, t): slot_len[t] >= duration[c] for c in C for t in T}
    y = {(c, t): model.NewBoolVar(f"y_{c}_{t}") for c in C for t in T if ok_slot[c, t]}
    x = {(c, r, t): model.NewBoolVar(f"x_{c}_{r}_{t}")
         for c in C for r in R for t in T if f[c, r] and ok_slot[c, t] and (r, t) not in (blocked or ())}
    w = {r: model.NewBoolVar(f"w_{r}") for r in R}
    skip = {c: model.NewBoolVar(f"skip_{c}") for c in C}
    p = {(gi, d): model.NewIntVar(0, len(C), f"p_{gi}_{d}")
         for gi in range(len(groups)) for d in days}

    def X(c, r, t):
        return x.get((c, r, t), 0)

    def Y(c, t):
        return y.get((c, t), 0)

    for c in C:
        # C1: scheduled exactly once (or skipped)
        model.Add(sum(Y(c, t) for t in T) + skip[c] == 1)
    for c in C:
        for t in T:
            if (c, t) in y:
                # C5: subject at slot t <=> at least one room used at t
                rooms_used = sum(X(c, r, t) for r in R)
                model.Add(rooms_used >= y[c, t])
                for r in R:
                    if (c, r, t) in x:
                        model.Add(x[c, r, t] <= y[c, t])
                # C3 (split): total seats cover all students
                model.Add(sum(K[r] * X(c, r, t) for r in R) >= n[c] * y[c, t])
    # Reserve the whole advertised slot for both the room and its candidates.
    for simultaneous in overlap_groups(slots):
        for r in R:
            model.Add(sum(X(c, r, t) for c in C for t in simultaneous) <= 1)
        for cs in groups:
            model.Add(sum(Y(c, t) for c in cs for t in simultaneous) <= 1)
    # C7: room opened
    for (c, r, t), var in x.items():
        model.Add(var <= w[r])
    # C8: pressure (k exams in one day -> k-1)
    for gi, cs in enumerate(groups):
        for d in days:
            model.Add(p[gi, d] >= sum(Y(c, t) for c in cs for t in T if slot_day[t] == d) - 1)

    # Objective. Z1 = |T|*sum(w) - sum(x) with splitting allowed, so sum(x) must be penalised
    # (gamma) or the solver would split subjects over more rooms just to look "less idle".
    open_cost = alpha * len(T) * sum(w.values())
    split_cost = (gamma - alpha) * sum(x.values()) if x else 0
    pressure = sum(group_count[cs] * p[gi, d] for gi, cs in enumerate(groups) for d in days)
    # A single missing registration must cost more than the entire range of secondary costs.
    secondary_range = (abs(alpha) * len(T) * len(R) + abs(gamma - alpha) * len(x)
                       + abs(beta) * sum(n.values()) * max(1, len(days)) * max(1, len(C)))
    skip_penalty = max(skip_penalty, secondary_range + 1)
    model.Minimize(open_cost + split_cost + beta * pressure
                   + skip_penalty * sum(skip[c] * n[c] for c in C))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.random_seed = seed
    solver.parameters.num_workers = workers
    status = solver.Solve(model)
    status_name = solver.StatusName(status)

    sessions, registrations, unscheduled = [], [], []
    shortages = {c: n[c] - sum(K[r] for r in eligible_rooms[c]) for c in same_slot if c in n
                 and n[c] > sum(K[r] for r in eligible_rooms[c])}
    stats = {"status": status_name, "solve_time": solver.WallTime(), "capacity_shortages": shortages}
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        for c in C:
            unscheduled.extend((sv, parent[c]) for sv in enrolled[c])
        return sessions, registrations, unscheduled, stats

    # decode: seat students room by room
    chosen = defaultdict(list)  # (c, t) -> [rooms]
    for (c, r, t), var in x.items():
        if solver.Value(var):
            chosen[c, t].append(r)

    ma_lich = 0
    for (c, t), room_list in sorted(chosen.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        pending = enrolled[c][:]
        random.shuffle(pending)
        for r in sorted(room_list, key=lambda rr: -K[rr]):
            group = pending[:K[r]]
            pending = pending[K[r]:]
            if not group:
                continue  # room opened but not needed (cannot happen with gamma > 0, safe anyway)
            ma_lich += 1
            sessions.append({"ma_lich": ma_lich, "ma_mon": parent[c], "ma_phong": r, "ma_khung": t})
            for seat, sv in enumerate(group, start=1):
                score = round(min(10, max(0, random.gauss(6.8, 1.6))), 2) if random_scores else None
                registrations.append({"ma_sv": sv, "ma_lich": ma_lich, "so_may": seat, "diem": score})
    for c in C:
        if solver.Value(skip[c]):
            unscheduled.extend((sv, parent[c]) for sv in enrolled[c])

    z1 = len(T) * sum(solver.Value(v) for v in w.values()) - len(sessions)
    z2 = sum(group_count[cs] * solver.Value(p[gi, d]) for gi, cs in enumerate(groups) for d in days)
    stats.update(Z1=z1, Z2=z2, objective=solver.ObjectiveValue(), best_bound=solver.BestObjectiveBound(),
                 rooms_opened=sum(solver.Value(v) for v in w.values()), sessions=len(sessions),
                 unscheduled_subjects=sum(solver.Value(v) for v in skip.values()),   # = skipped parts
                 parts=len(C))
    return sessions, registrations, unscheduled, stats