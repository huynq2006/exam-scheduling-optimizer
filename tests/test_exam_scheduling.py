from datetime import date, time
import json
from io import StringIO

import pytest

from src.algo import solve_cli
from scripts.generate_data import (
    generated_students,
    generate_all,
    insert_students,
)
from src.algo.exam_scheduler import schedule_cp_sat


def test_generated_students_insert_matches_schema_without_exam_status():
    students = generated_students(1)
    student = students[0]
    required_fields = {
        "ma_sv", "ho_ten", "ngay_sinh", "gioi_tinh", "email",
        "so_dien_thoai", "lop", "khoa", "khoa_hoc",
    }

    assert required_fields <= student.keys()
    assert "trang_thai" not in student

    class Cursor:
        def executemany(self, sql, values):
            self.sql = sql
            self.values = values

    class Connection:
        def cursor(self):
            self.recording_cursor = Cursor()
            return self.recording_cursor

    connection = Connection()
    insert_students(connection, students)

    assert "trang_thai" not in connection.recording_cursor.sql
    assert len(connection.recording_cursor.values[0]) == len(required_fields)


def test_generate_all_creates_input_data_without_running_or_saving_a_schedule(monkeypatch):
    class Cursor:
        def __init__(self):
            self.statements = []

        def execute(self, sql, params=None):
            self.statements.append(sql)

        def executemany(self, sql, values):
            self.statements.append(sql)

        def fetchone(self):
            return {"ro": 0}

        def close(self):
            pass

    class Connection:
        def __init__(self):
            self.recording_cursor = Cursor()

        def cursor(self):
            return self.recording_cursor

        def commit(self):
            pass

        def rollback(self):
            pass

    def fail_if_scheduled(*args, **kwargs):
        pytest.fail("Data generation must not run the scheduler")

    monkeypatch.setattr("scripts.generate_data.schedule_exams", fail_if_scheduled)
    connection = Connection()

    summary = generate_all(connection, 4, 3, 2, 1, seed=42, log=lambda _: None)

    statements = connection.recording_cursor.statements
    assert any("INSERT INTO khung_gio" in sql for sql in statements)
    assert any("INSERT INTO dang_ky_mon" in sql for sql in statements)
    assert not any(
        f"INSERT INTO {table}" in sql
        for sql in statements
        for table in ("phuong_an", "lich_thi", "dang_ky_thi")
    )
    assert summary["slots"] == 4
    assert summary["course_registrations"] > 0


def test_solve_cli_accepts_ui_payload_and_maps_enrollment(monkeypatch, capsys):
    payload = {
        "subjects": [{"maMon": "M1", "thoiLuongPhut": 60, "hinhThuc": "Paper"}],
        "rooms": [{"maPhong": "P1", "sucChua": 30, "tinhTrang": "Working", "loaiPhong": "Classroom"}],
        "slots": [{
            "maKhung": 1,
            "ngayThi": "2026-12-01",
            "caThi": 1,
            "gioBd": "07:00",
            "gioKt": "09:00",
        }],
        "students": [{"ma_sv": "SV1", "lop": "CNTT"}],
        "enrollment": [{"maSv": "SV1", "maMon": "M1"}],
    }

    def fake_schedule(**kwargs):
        assert kwargs["subjects"] == [{"ma_mon": "M1", "thoi_luong_phut": 60, "hinh_thuc": "Paper"}]
        assert kwargs["rooms"][0]["loai_phong"] == "Classroom"
        assert kwargs["enrolled"] == {"M1": ["SV1"]}
        return [], [], [], {"status": "FEASIBLE", "solve_time": 0}

    monkeypatch.setattr(solve_cli, "schedule_cp_sat", fake_schedule)
    monkeypatch.setattr("sys.stdin", StringIO(json.dumps(payload)))

    solve_cli.main()

    result = json.loads(capsys.readouterr().out)
    assert result["unscheduled"] == []
    assert result["stats"]["status"] == "FEASIBLE"


def _slots():
    return [
        {
            "ma_khung": 1,
            "ngay_thi": date(2026, 12, 1),
            "ca_thi": 1,
            "gio_bat_dau": time(7, 0),
            "gio_ket_thuc": time(9, 0),
        },
        {
            "ma_khung": 2,
            "ngay_thi": date(2026, 12, 1),
            "ca_thi": 2,
            "gio_bat_dau": time(9, 30),
            "gio_ket_thuc": time(11, 30),
        },
    ]


def test_subject_over_room_capacity_uses_combined_eligible_capacity():
    students = [{"ma_sv": f"SV{i}", "lop": "CNTT"} for i in range(5)]
    subjects = [{"ma_mon": "M1", "thoi_luong_phut": 60}]
    rooms = [
        {"ma_phong": "P1", "suc_chua": 2, "tinh_trang": "Working"},
        {"ma_phong": "P2", "suc_chua": 2, "tinh_trang": "Working"},
    ]
    sessions, registrations, unscheduled, _ = schedule_cp_sat(
        students=students,
        subjects=subjects,
        rooms=rooms,
        room_software=[],
        subject_software=[],
        slots=_slots(),
        enrolled={"M1": [student["ma_sv"] for student in students]},
        random_scores=False,
        time_limit=5,
        workers=1,
    )

    assert not unscheduled
    assert {session["ma_khung"] for session in sessions} == {1, 2}
    assert {registration["ma_sv"] for registration in registrations} == {
        student["ma_sv"] for student in students
    }


def test_scheduler_allows_a_day_with_a_single_exam_shift():
    students = [{"ma_sv": "SV1", "lop": "CNTT"}]
    sessions, _, unscheduled, _ = schedule_cp_sat(
        students=students,
        subjects=[{"ma_mon": "M1", "thoi_luong_phut": 60}],
        rooms=[{"ma_phong": "P1", "suc_chua": 1, "tinh_trang": "Working"}],
        room_software=[],
        subject_software=[],
        slots=_slots()[:1],
        enrolled={"M1": ["SV1"]},
        random_scores=False,
        time_limit=5,
        workers=1,
    )

    assert not unscheduled
    assert len(sessions) == 1
