from collections import Counter
from datetime import date, time

import pytest

from scripts.generate_data import generated_exam_schedule, generated_rooms, rebalance_sessions
from src.algo.exam_scheduler import schedule_cp_sat


def room(code, capacity, kind="Lab"):
    return dict(ma_phong=code, tinh_trang="Working", suc_chua=capacity, loai_phong=kind)


def subject(code, mode="On-screen"):
    return dict(ma_mon=code, hinh_thuc=mode, thoi_luong_phut=60)


def slot(code, start, end, day=1):
    return dict(ma_khung=code, ngay_thi=date(2026, 12, day),
                gio_bat_dau=time(start), gio_ket_thuc=time(end))


@pytest.fixture(params=["cpsat", "greedy"])
def schedule(request):
    def run(subjects, rooms, slots, enrollment, required=(), installed=()):
        args = ([], subjects, rooms, installed, required, slots)
        if request.param == "greedy":
            return generated_exam_schedule(*args, enrolled=enrollment)
        sessions, seats, missing, _ = schedule_cp_sat(
            *args, enrolled=enrollment, workers=1, random_scores=False
        )
        return sessions, seats, missing
    return run


def test_generated_labs_have_at_most_thirty_machines(monkeypatch):
    monkeypatch.setattr("scripts.generate_data.random.choice", max)
    rooms = generated_rooms(8, paper_rooms=2)
    assert [r["suc_chua"] for r in rooms if r["loai_phong"] == "Lab"] == [30] * 6
    assert [r["suc_chua"] for r in rooms if r["loai_phong"] == "Classroom"] == [60, 60]


@pytest.mark.parametrize("capacities, expected", [
    ([30], [30]), ([30, 30], [20, 30]), ([18], [18]),
    # Defensive check for imported data predating the lab limit.
    ([60], [30]), ([60, 60], [20, 30]),
])
def test_fifty_students_one_slot(schedule, capacities, expected):
    rooms = [room(str(i), cap) for i, cap in enumerate(capacities)]
    students = [str(i) for i in range(50)]
    sessions, seats, missing = schedule([subject("M")], rooms, [slot(1, 8, 10)], {"M": students})
    assert sorted(Counter(r["ma_lich"] for r in seats).values()) == expected
    assert len(missing) == 50 - sum(expected)
    assert {r["ma_sv"] for r in seats}.isdisjoint(s for s, _ in missing)
    _, balanced = rebalance_sessions(sessions, seats, rooms)
    assert max(Counter(r["ma_lich"] for r in balanced).values()) <= 30


@pytest.mark.parametrize("second_slot, shared, expected", [
    (slot(2, 9, 11), True, 1), (slot(2, 10, 12), True, 2),
    (slot(2, 8, 10, day=2), True, 2), (slot(2, 9, 11), False, 2)
])
def test_paper_and_computer(schedule, second_slot, shared, expected):
    rooms = [room("LAB", 60), room("HALL", 50, "Classroom")]
    subjects = [subject("P", "Paper"), subject("C", "Practical")]
    sessions, seats, missing = schedule(subjects, rooms, [slot(1, 8, 10), second_slot],
                                        {"P": ["A"], "C": ["A" if shared else "B"]},
                                        [{"ma_mon": "C", "ma_pm": "SQL"}],
                                        [{"ma_phong": "LAB", "ma_pm": "SQL"}])
    assert len(seats) == expected and len(missing) == 2 - expected
    assert all(s["ma_phong"] == {"P": "HALL", "C": "LAB"}[s["ma_mon"]] for s in sessions)


@pytest.mark.parametrize("mode, kind", [("Paper", "Lab"), ("On-screen", "Classroom")])
def test_no_compatible_room(schedule, mode, kind):
    sessions, seats, missing = schedule([subject("M", mode)], [room("R", 60, kind)],
                                         [slot(1, 8, 10)], {"M": ["A"]})
    assert (sessions, seats, missing) == ([], [], [("A", "M")])


def test_room_overlap_even_with_different_students(schedule):
    sessions, seats, missing = schedule([subject("A"), subject("B")], [room("LAB", 60)],
                                         [slot(1, 8, 10), slot(2, 9, 11)],
                                         {"A": ["X"], "B": ["Y"]})
    assert len(sessions) == len(seats) == len(missing) == 1

@pytest.mark.parametrize("rooms_count,same_slot,placed,shortage", [
    (2, True, 50, 0), (1, True, 0, 20), (1, False, 50, 0),
])
def test_common_paper_uses_one_time_or_reports_shortage(rooms_count, same_slot, placed, shortage):
    rooms = [room(str(i), 30, "Classroom") for i in range(rooms_count)]
    sessions, seats, missing, stats = schedule_cp_sat(
        [], [subject("P", "Paper")], rooms, [], [], [slot(1, 8, 10), slot(2, 10, 12)],
        enrolled={"P": list(map(str, range(50)))}, same_slot=["P"] if same_slot else [],
        workers=1, random_scores=False, alpha=50000, skip_penalty=0)
    assert len(seats) == placed and len(missing) == 50 - placed
    assert stats["capacity_shortages"].get("P", 0) == shortage
    if same_slot and seats:
        assert len({s["ma_khung"] for s in sessions}) == 1


@pytest.mark.parametrize("common, expected", [(False, 50), (True, 0)])
def test_two_rooms_available_in_different_slots(common, expected):
    sessions, seats, missing, stats = schedule_cp_sat(
        [], [subject("M")], [room("A", 30), room("B", 30)], [], [],
        [slot(1, 8, 10), slot(2, 10, 12)], enrolled={"M": list(map(str, range(50)))},
        blocked={("A", 1), ("B", 2)}, same_slot=["M"] if common else [],
        workers=1, random_scores=False)
    assert len(seats) == expected and len(missing) == 50 - expected
    if common:
        assert stats["capacity_shortages"] == {"M": 20}
    else:
        assert {(s["ma_phong"], s["ma_khung"]) for s in sessions} == {("B", 1), ("A", 2)}
        # Both sessions can share the load in any proportion within capacity.
        counts = Counter(s["ma_lich"] for s in seats)
        assert len(sessions) == len(counts) == 2
        assert all(20 <= count <= 30 for count in counts.values())
        assert {s["ma_sv"] for s in seats} == set(map(str, range(50)))
        assert stats["objective"] == 6


def test_short_rest_counts_only_adjacent_exams_and_excludes_sixty_minutes():
    periods = [dict(ma_khung=i, ngay_thi=date(2026, 12, 1),
                    gio_bat_dau=start, gio_ket_thuc=end) for i, (start, end) in enumerate([
                        (time(8), time(8, 15)), (time(8, 20), time(8, 35)),
                        (time(8, 40), time(8, 55)), (time(9, 55), time(10, 10))])]
    subjects = [dict(subject(str(i)), thoi_luong_phut=15) for i in range(4)]
    _, seats, missing, stats = schedule_cp_sat(
        [], subjects, [room("A", 30)], [], [], periods,
        enrolled={s["ma_mon"]: ["SV"] for s in subjects}, workers=1, random_scores=False)
    assert not missing and len(seats) == 4
    assert (stats["daily_excess"], stats["short_rest"], stats["room_sessions"], stats["peak_rooms"]) == (2, 2, 4, 1)
    assert stats["status"] == "OPTIMAL" and stats["objective"] == 34


@pytest.mark.parametrize("capacities, size, common, expected", [
    ([30, 12, 8], 50, False, 50),
    ([12, 18, 30], 60, False, 60),
    ([30, 12, 8], 50, True, 0),
    ([30, 12, 8], 51, False, 50),
])
def test_only_one_room_available_per_period(capacities, size, common, expected):
    rooms = [room(i, capacity) for i, capacity in enumerate(capacities)]
    periods = [slot(0, 8, 10), slot(1, 10, 12), slot(2, 13, 15)]
    sessions, seats, missing, stats = schedule_cp_sat(
        [], [subject("M")], rooms, [], [], periods,
        enrolled={"M": list(map(str, range(size)))},
        blocked={(r, t) for r in range(3) for t in range(3) if r != t},
        same_slot=["M"] if common else [], max_part_size=2, workers=1, random_scores=False)
    assert len(seats) == len({s["ma_sv"] for s in seats}) == expected
    assert len(missing) == size - expected
    if common:
        assert stats["capacity_shortages"] == {"M": 20}
    else:
        counts = Counter(s["ma_lich"] for s in seats)
        assert all(s["ma_phong"] == s["ma_khung"] for s in sessions)
        assert {s["ma_phong"]: counts[s["ma_lich"]] for s in sessions} == dict(enumerate(capacities))


def test_students_in_same_class_can_have_opposite_time_conflicts():
    students = [f"S{i:02}" for i in range(40)]
    subjects = [subject(c) for c in "MXY"]
    rooms = [room(c, 30) for c in "MXY"]
    sessions, seats, missing, _ = schedule_cp_sat(
        [], subjects, rooms, [{"ma_phong": c, "ma_pm": c} for c in "MXY"],
        [{"ma_mon": c, "ma_pm": c} for c in "MXY"], [slot(1, 8, 10), slot(2, 10, 12)],
        enrolled={"M": students, "X": students[:10], "Y": students[10:20]},
        blocked={("X", 2), ("Y", 1)}, same_slot=["X", "Y"], workers=1, random_scores=False)
    assert not missing and len(seats) == 60
    period = {s["ma_lich"]: s["ma_khung"] for s in sessions}
    assert len({(r["ma_sv"], period[r["ma_lich"]]) for r in seats}) == 60
