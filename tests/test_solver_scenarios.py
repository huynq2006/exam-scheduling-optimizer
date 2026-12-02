from collections import Counter
from datetime import date, time

import pytest

from src.algo.exam_scheduler import schedule_cp_sat


def _slot(ma_khung, start, end, ca_thi=1, day=date(2026, 12, 1)):
    return {
        "ma_khung": ma_khung,
        "ngay_thi": day,
        "ca_thi": ca_thi,
        "gio_bat_dau": start,
        "gio_ket_thuc": end,
    }


def _two_slots():
    return [
        _slot(1, time(7, 0), time(9, 0), ca_thi=1),
        _slot(2, time(9, 30), time(11, 30), ca_thi=2),
    ]


def _run(students, subjects, rooms, slots, enrolled, **kwargs):
    return schedule_cp_sat(
        students=students,
        subjects=subjects,
        rooms=rooms,
        room_software=kwargs.pop("room_software", []),
        subject_software=kwargs.pop("subject_software", []),
        slots=slots,
        enrolled=enrolled,
        random_scores=False,
        workers=1,
        time_limit=10,
        seed=42,
        **kwargs,
    )


def _room_of(sessions):
    return {session["ma_lich"]: session["ma_phong"] for session in sessions}


def test_s1_exact_capacity_single_slot():
    """4 SV, 2 phòng x 2 chỗ, 1 khung: xếp đủ, không vượt sức chứa."""
    students = [{"ma_sv": f"SV{i}", "lop": "CNTT"} for i in range(1, 5)]
    subjects = [{"ma_mon": "M1", "thoi_luong_phut": 60}]
    rooms = [
        {"ma_phong": "P1", "suc_chua": 2, "tinh_trang": "Working"},
        {"ma_phong": "P2", "suc_chua": 2, "tinh_trang": "Working"},
    ]
    slots = [_slot(1, time(7, 0), time(9, 0))]

    sessions, registrations, unscheduled, _ = _run(
        students, subjects, rooms, slots, {"M1": [s["ma_sv"] for s in students]}
    )

    assert not unscheduled
    assert len(registrations) == 4
    assert {s["ma_khung"] for s in sessions} == {1}
    assert len(sessions) == 2

    capacity = {r["ma_phong"]: r["suc_chua"] for r in rooms}
    room_of = _room_of(sessions)
    seated_per_room = Counter(room_of[r["ma_lich"]] for r in registrations)
    for room, seated in seated_per_room.items():
        assert seated <= capacity[room]


def test_s2_over_capacity_uses_two_slots():
    """5 SV, 2 phòng x 2 chỗ, 2 khung: tách sang 2 khung, xếp đủ 5."""
    students = [{"ma_sv": f"SV{i}", "lop": "CNTT"} for i in range(1, 6)]
    subjects = [{"ma_mon": "M1", "thoi_luong_phut": 60}]
    rooms = [
        {"ma_phong": "P1", "suc_chua": 2, "tinh_trang": "Working"},
        {"ma_phong": "P2", "suc_chua": 2, "tinh_trang": "Working"},
    ]

    sessions, registrations, unscheduled, _ = _run(
        students, subjects, rooms, _two_slots(), {"M1": [s["ma_sv"] for s in students]}
    )

    assert not unscheduled
    assert len(registrations) == 5
    assert {s["ma_khung"] for s in sessions} == {1, 2}
    assert {r["ma_sv"] for r in registrations} == {s["ma_sv"] for s in students}


def test_s3_term_shortage_seats_six_and_leaves_two_seats_empty():
    """9 SV, tối đa 8 chỗ qua 2 khung: xếp 6, bỏ 3, còn trống 2 ghế."""
    students = [{"ma_sv": f"SV{i}", "lop": "CNTT"} for i in range(1, 10)]
    subjects = [{"ma_mon": "M1", "thoi_luong_phut": 60}]
    rooms = [
        {"ma_phong": "P1", "suc_chua": 2, "tinh_trang": "Working"},
        {"ma_phong": "P2", "suc_chua": 2, "tinh_trang": "Working"},
    ]

    sessions, registrations, unscheduled, _ = _run(
        students, subjects, rooms, _two_slots(), {"M1": [s["ma_sv"] for s in students]}
    )

    assert len(registrations) == 6
    assert len(unscheduled) == 3
    assert {ma_mon for _, ma_mon in unscheduled} == {"M1"}

    seated = {r["ma_sv"] for r in registrations}
    dropped = {ma_sv for ma_sv, _ in unscheduled}
    assert len(seated) == 6
    assert seated.isdisjoint(dropped)
    assert seated | dropped == {f"SV{i}" for i in range(1, 10)}

    capacity = {r["ma_phong"]: r["suc_chua"] for r in rooms}
    room_of = _room_of(sessions)
    total_seats = sum(capacity[room_of[s["ma_lich"]]] for s in sessions)
    assert total_seats - len(registrations) == 2


@pytest.mark.xfail(strict=True, reason="Chia phần đều 3/3/3 bỏ 1 phần dù còn 2 ghế: tối ưu sẽ là 8 xếp / 1 bỏ")
def test_s3_optimal_capacity_would_seat_eight():
    """9 SV, 8 chỗ: hành vi mong đợi là 8 xếp, 1 bỏ (hiện tại chỉ 6 xếp)."""
    students = [{"ma_sv": f"SV{i}", "lop": "CNTT"} for i in range(1, 10)]
    subjects = [{"ma_mon": "M1", "thoi_luong_phut": 60}]
    rooms = [
        {"ma_phong": "P1", "suc_chua": 2, "tinh_trang": "Working"},
        {"ma_phong": "P2", "suc_chua": 2, "tinh_trang": "Working"},
    ]

    _, registrations, unscheduled, _ = _run(
        students, subjects, rooms, _two_slots(), {"M1": [s["ma_sv"] for s in students]}
    )

    assert len(registrations) == 8
    assert len(unscheduled) == 1


def test_s4_maintenance_software_room_unused():
    """Chỉ phòng bảo trì có phần mềm cần: không dùng phòng bảo trì, báo 3 lượt chưa xếp."""
    students = [{"ma_sv": f"SV{i}", "lop": "CNTT"} for i in range(1, 4)]
    subjects = [{"ma_mon": "M1", "thoi_luong_phut": 60}]
    rooms = [
        {"ma_phong": "P1", "suc_chua": 5, "tinh_trang": "Working"},
        {"ma_phong": "P2", "suc_chua": 5, "tinh_trang": "Maintenance"},
    ]
    room_software = [{"ma_phong": "P2", "ma_pm": "SW"}]
    subject_software = [{"ma_mon": "M1", "ma_pm": "SW"}]

    sessions, registrations, unscheduled, _ = _run(
        students,
        subjects,
        rooms,
        [_slot(1, time(7, 0), time(9, 0))],
        {"M1": [s["ma_sv"] for s in students]},
        room_software=room_software,
        subject_software=subject_software,
    )

    assert sessions == []
    assert registrations == []
    assert len(unscheduled) == 3
    assert {ma_mon for _, ma_mon in unscheduled} == {"M1"}


@pytest.mark.xfail(strict=True, reason="Solver bỏ qua mã môn lạ trong enrollment thay vì dừng và báo mã lỗi")
def test_s5a_unknown_enrolled_subject_raises():
    """Đăng ký trỏ tới mã môn không tồn tại: mong đợi ValueError báo đúng mã."""
    students = [{"ma_sv": "SV1", "lop": "CNTT"}]
    subjects = [{"ma_mon": "M1", "thoi_luong_phut": 60}]
    rooms = [{"ma_phong": "P1", "suc_chua": 5, "tinh_trang": "Working"}]

    with pytest.raises(ValueError, match="MX"):
        _run(
            students,
            subjects,
            rooms,
            [_slot(1, time(7, 0), time(9, 0))],
            {"M1": [], "MX": ["SV1"]},
        )


def test_s5b_catalog_subject_without_enrollment_absent():
    """Môn có trong danh mục nhưng 0 đăng ký: không xuất hiện trong lịch trả về."""
    students = [{"ma_sv": "SV1", "lop": "CNTT"}]
    subjects = [
        {"ma_mon": "M1", "thoi_luong_phut": 60},
        {"ma_mon": "M_EMPTY", "thoi_luong_phut": 60},
    ]
    rooms = [{"ma_phong": "P1", "suc_chua": 5, "tinh_trang": "Working"}]

    sessions, registrations, unscheduled, _ = _run(
        students,
        subjects,
        rooms,
        [_slot(1, time(7, 0), time(9, 0))],
        {"M1": ["SV1"], "M_EMPTY": []},
    )

    assert {s["ma_mon"] for s in sessions} == {"M1"}
    assert len(registrations) == 1
    assert not unscheduled


def test_s6_two_subjects_one_slot_schedules_one():
    """Một SV đăng ký 2 môn, chỉ 1 khung: xếp 1 môn, báo môn còn lại chưa xếp."""
    students = [{"ma_sv": "SV1", "lop": "CNTT"}]
    subjects = [
        {"ma_mon": "M1", "thoi_luong_phut": 60},
        {"ma_mon": "M2", "thoi_luong_phut": 60},
    ]
    rooms = [{"ma_phong": "P1", "suc_chua": 5, "tinh_trang": "Working"}]

    sessions, registrations, unscheduled, _ = _run(
        students,
        subjects,
        rooms,
        [_slot(1, time(7, 0), time(9, 0))],
        {"M1": ["SV1"], "M2": ["SV1"]},
    )

    assert len(sessions) == 1
    assert len(registrations) == 1
    assert len(unscheduled) == 1
    scheduled = sessions[0]["ma_mon"]
    assert scheduled in {"M1", "M2"}
    assert unscheduled[0] == ("SV1", ({"M1", "M2"} - {scheduled}).pop())


@pytest.mark.xfail(strict=True, reason="C2/C4 chỉ so ma_khung, không phát hiện 2 khung chồng giờ")
def test_s7_overlapping_slots_are_not_double_booked():
    """2 khung khác mã nhưng chồng giờ: không được xếp cùng SV/phòng vào cả hai."""
    students = [{"ma_sv": "SV1", "lop": "CNTT"}]
    subjects = [
        {"ma_mon": "M1", "thoi_luong_phut": 60},
        {"ma_mon": "M2", "thoi_luong_phut": 60},
    ]
    rooms = [{"ma_phong": "P1", "suc_chua": 5, "tinh_trang": "Working"}]
    slots = [
        _slot(1, time(7, 0), time(9, 0), ca_thi=1),
        _slot(2, time(8, 0), time(10, 0), ca_thi=2),
    ]

    sessions, registrations, unscheduled, stats = _run(
        students, subjects, rooms, slots, {"M1": ["SV1"], "M2": ["SV1"]}
    )

    assert stats["status"] in {"OPTIMAL", "FEASIBLE"}
    assert len(unscheduled) >= 1
    assert len(registrations) <= 1
    assert len({s["ma_phong"] for s in sessions}) <= 1


@pytest.mark.skip(reason="Chức năng giám thị chưa triển khai: repo không có biến/ràng buộc giám thị")
def test_s8_proctor_assignment_not_implemented():
    """Thiếu giám thị: chưa kiểm tra số lượng và lịch rảnh của giám thị cho mỗi ca."""
    assert False
