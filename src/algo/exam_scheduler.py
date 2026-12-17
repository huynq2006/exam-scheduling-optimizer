"""CP-SAT exam scheduling with coverage first, then daily excess, short rests and room sessions."""
import random
from collections import defaultdict
from math import isfinite
from itertools import combinations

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

    Each flexible registration can choose its own slot. A common-time subject
    uses one shared decision. max_part_size bounds decision units, not slot capacity.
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

    # A flexible unit represents one (student, subject) assignment. A shared
    # unit forces all registrations of a common exam into the same slot.
    parent = {}
    unit_enrolled = {}
    for code in C:
        if split_subjects and code not in same_slot and n[code] > 1:
            for index, student in enumerate(enrolled[code]):
                unit = (code, index)
                parent[unit] = code
                unit_enrolled[unit] = [student]
                duration[unit] = duration[code]
        else:
            parent[code] = code
            unit_enrolled[code] = enrolled[code]
    C = list(parent)
    enrolled = unit_enrolled
    n = {unit: len(ids) for unit, ids in enrolled.items()}

    units_by_subject = defaultdict(list)
    for c in C:
        units_by_subject[parent[c]].append(c)

    # student groups = distinct sets of enrolled subjects (weighted by how many students share them)
    subj_of = defaultdict(set)
    for c in C:
        for sv in enrolled[c]:
            subj_of[sv].add(c)
    group_count = defaultdict(int)
    for cs in subj_of.values():
        group_count[tuple(sorted(cs, key=str))] += 1
    groups = list(group_count)

    model = cp_model.CpModel()

    # variables (only for valid pairs / slots long enough for the subject)
    ok_slot = {(c, t): slot_len[t] >= duration[c] for c in C for t in T}
    y = {(c, t): model.NewBoolVar(f"y_{c}_{t}") for c in C for t in T if ok_slot[c, t]}
    x = {(code, r, t): model.NewBoolVar(f"x_{code}_{r}_{t}")
         for code in units_by_subject for r in sorted(eligible_rooms[code]) for t in T
         if ok_slot[units_by_subject[code][0], t] and (r, t) not in (blocked or ())}
    skip = {c: model.NewBoolVar(f"skip_{c}") for c in C}

    def Y(c, t):
        return y.get((c, t), 0)

    for c in C:
        # C1: scheduled exactly once (or skipped)
        model.Add(sum(Y(c, t) for t in T) + skip[c] == 1)
    for code, units in units_by_subject.items():
        # Even when a course spans many slots, each room session can seat
        # at most the capacity of its largest eligible room.
        largest = max((K[r] for r in eligible_rooms[code]), default=0)
        if largest:
            size = sum(n[c] for c in units)
            minimum = (size + largest - 1) // largest
            openings = sum(x[code, r, t] for r in eligible_rooms[code] for t in T if (code, r, t) in x)
            model.Add(openings + sum(n[c] * skip[c] for c in units) >= minimum)
        for t in T:
            demand = sum(n[c] * Y(c, t) for c in units)
            options = [(r, x[code, r, t]) for r in eligible_rooms[code] if (code, r, t) in x]
            model.Add(sum(K[r] * var for r, var in options) >= demand)
            model.Add(sum(var for _, var in options) <= demand)

        # Interchangeable students taking only this exam can be ordered by
        # slot without losing any solution. Unassigned students go last.
        previous = None
        for unit in units:
            if n[unit] != 1 or len(subj_of[enrolled[unit][0]]) != 1:
                continue
            position = sum(i * Y(unit, t) for i, t in enumerate(T)) + len(T) * skip[unit]
            if previous is not None:
                model.Add(previous <= position)
            previous = position

    overlaps = list(overlap_groups(slots))
    for simultaneous in overlaps:
        for r in R:
            model.Add(sum(x.get((code, r, t), 0) for code in units_by_subject for t in simultaneous) <= 1)
        for cs in groups:
            model.Add(sum(Y(c, t) for c in cs for t in simultaneous) <= 1)

    excess_terms, rest_terms = [], []
    for day in days:
        periods = sorted(
            (s for s in slots if s["ngay_thi"] == day),
            key=lambda s: (seconds(s["gio_bat_dau"]), s["ma_khung"]),
        )
        close_pairs = [
            (i, j)
            for j, b in enumerate(periods)
            for i, a in enumerate(periods[:j])
            if 0 <= seconds(b["gio_bat_dau"]) - seconds(a["gio_ket_thuc"]) < 3600
        ]
        for cs in groups:
            occupied = [sum(Y(c, s["ma_khung"]) for c in cs) for s in periods]
            excess = model.NewIntVar(0, len(cs), "excess")
            model.AddMaxEquality(excess, [0, sum(occupied) - 2])
            excess_terms.append(group_count[cs] * excess)
            for i, j in close_pairs:
                gap = model.NewBoolVar("short_rest")
                model.Add(gap >= occupied[i] + occupied[j] - 1 - sum(occupied[i + 1 : j]))
                rest_terms.append(group_count[cs] * gap)

    # Both student metrics are bounded by the total number of registrations.
    bound = (alpha + beta) * sum(n.values()) + gamma * len(x)
    missing = sum(skip[c] * n[c] for c in C)
    model.Minimize(
        max(skip_penalty, bound + 1) * missing
        + alpha * sum(excess_terms)
        + beta * sum(rest_terms)
        + gamma * sum(x.values())
    )

    # Give the solver a feasible starting point even on a short interactive run.
    busy_students = defaultdict(set)
    room_use = {}
    hint = {}
    conflicts = defaultdict(set)
    for group in overlaps:
        for t in group:
            conflicts[t].update(group)
    day_counts = defaultdict(int)
    starts = {s["ma_khung"]: seconds(s["gio_bat_dau"]) for s in slots}
    ends = {s["ma_khung"]: seconds(s["gio_ket_thuc"]) for s in slots}
    short_neighbors = {
        t: {k for k in T if slot_day[k] == slot_day[t]
            and (0 <= starts[k] - ends[t] < 3600 or 0 <= starts[t] - ends[k] < 3600)}
        for t in T
    }

    def place_unit(c):
        code = parent[c]
        choices = []
        for t in T:
            if not ok_slot[c, t] or any(conflicts[t] & busy_students[sv] for sv in enrolled[c]):
                continue
            options = []
            for r in sorted(eligible_rooms[code]):
                if (code, r, t) not in x or any((r, k) in room_use for k in conflicts[t] if k != t):
                    continue
                owner, used = room_use.get((r, t), (code, 0))
                if owner == code and used < K[r]:
                    options.append((used == 0, -(K[r] - used), r))
            selected, left = [], n[c]
            for _, negative_free, r in sorted(options):
                if left <= 0:
                    break
                count = min(left, -negative_free)
                selected.append((r, count))
                left -= count
            if left == 0:
                daily = sum(day_counts[sv, slot_day[t]] >= 2 for sv in enrolled[c])
                rests = sum(len(short_neighbors[t] & busy_students[sv]) for sv in enrolled[c])
                opened = sum((r, t) not in room_use for r, _ in selected)
                cost = alpha * daily + beta * rests + gamma * opened
                choices.append((cost, t, selected))
        if choices:
            _, t, selected = min(choices)
            hint[c] = t
            for r, count in selected:
                room_use[r, t] = (code, room_use.get((r, t), (code, 0))[1] + count)
            for sv in enrolled[c]:
                busy_students[sv].add(t)
                day_counts[sv, slot_day[t]] += 1
    # Seed typical two-room courses with a pair of sessions that covers
    # everyone without a short rest. These choices remain free during search.
    def seed_pair(code, units):
        if len(units) < 2 or not eligible_rooms[code]:
            return False
        largest = max(K[r] for r in eligible_rooms[code])
        if not largest < len(units) <= 2 * largest:
            return False
        candidates = []
        for t in T:
            available = [r for r in sorted(eligible_rooms[code])
                         if (code, r, t) in x and all((r, k) not in room_use for k in conflicts[t])]
            if not available:
                continue
            ready = set()
            for unit in units:
                sv = enrolled[unit][0]
                if day_counts[sv, slot_day[t]] < 2 and not (
                    busy_students[sv] & (conflicts[t] | short_neighbors[t])
                ):
                    ready.add(unit)
            for r in sorted(available, key=K.get, reverse=True)[:2]:
                candidates.append((t, r, ready))
        # Try quieter periods first when several zero-penalty pairs exist.
        load = {t: sum(k in conflicts[t] for _, k in room_use) for t in T}
        candidates.sort(key=lambda option: load[option[0]])
        for (t, r, first), (k, q, second) in combinations(candidates, 2):
            if r == q and k in conflicts[t]:
                continue
            if len(first | second) != len(units) or K[r] + K[q] < len(units):
                continue
            left = first - second
            if len(left) > K[r] or len(second - first) > K[q]:
                continue
            for unit in units:
                if len(left) < K[r] and unit in first:
                    left.add(unit)
            room_use[r, t] = (code, len(left))
            room_use[q, k] = (code, len(units) - len(left))
            for unit in units:
                chosen_slot = t if unit in left else k
                hint[unit] = chosen_slot
                student = enrolled[unit][0]
                busy_students[student].add(chosen_slot)
                day_counts[student, slot_day[chosen_slot]] += 1
            return True
        return False

    for code in sorted(units_by_subject, key=lambda c: (c not in same_slot, len(eligible_rooms[c]), c)):
        units = units_by_subject[code]
        if not seed_pair(code, units):
            for unit in units:
                place_unit(unit)
    if len(hint) == len(C) and not any(n[c] == 0 for c in C):
        # A full assignment dominates every partial one by construction.
        model.Add(missing == 0)
    for (c, t), var in y.items():
        model.AddHint(var, int(hint.get(c) == t))
    for c, var in skip.items():
        model.AddHint(var, int(c not in hint))
    for (code, r, t), var in x.items():
        model.AddHint(var, int((r, t) in room_use and room_use[r, t][0] == code))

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
            unscheduled.extend((sv, parent[c]) for sv in enrolled[c])
        return sessions, registrations, unscheduled, stats

    # decode: seat students room by room
    chosen = defaultdict(list)  # (c, t) -> [rooms]
    for (c, r, t), var in x.items():
        if solver.Value(var):
            chosen[c, t].append(r)

    ma_lich = 0
    for (c, t), room_list in sorted(chosen.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        pending = [sv for unit in units_by_subject[c] if solver.Value(Y(unit,t)) for sv in enrolled[unit]]
        random.Random(seed + ma_lich).shuffle(pending)
        ordered_rooms = sorted(room_list, key=lambda rr: (-K[rr], rr))
        for index, r in enumerate(ordered_rooms):
            remaining_rooms = len(ordered_rooms) - index - 1
            count = min(K[r], len(pending) - remaining_rooms)
            group, pending = pending[:count], pending[count:]
            ma_lich += 1
            sessions.append({"ma_lich": ma_lich, "ma_mon": c, "ma_phong": r, "ma_khung": t})
            for seat, sv in enumerate(group, start=1):
                score = round(min(10, max(0, random.gauss(6.8, 1.6))), 2) if random_scores else None
                registrations.append({"ma_sv": sv, "ma_lich": ma_lich, "so_may": seat, "diem": score})
    for c in C:
        if solver.Value(skip[c]):
            unscheduled.extend((sv, parent[c]) for sv in enrolled[c])

    stats.update(timetable_metrics(sessions, registrations, slots))
    stats.update(objective=solver.ObjectiveValue(), best_bound=solver.BestObjectiveBound(),
                 rooms_opened=len({s["ma_phong"] for s in sessions}), sessions=len(sessions),
                 unscheduled_subjects=len({code for _, code in unscheduled}),
                 parts=len(C))
    return sessions, registrations, unscheduled, stats
