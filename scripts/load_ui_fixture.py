"""Load one isolated UI test scenario into the configured MySQL database.

Usage:
    python scripts/load_ui_fixture.py --list
    python scripts/load_ui_fixture.py exact-capacity --confirm-reset

This replaces the current input data, exam statuses, and all saved plans.
"""
import argparse
import json
import os
import sys
from datetime import date, time
from pathlib import Path

sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from scripts.generate_data import (  # noqa: E402
    insert_enrollments,
    insert_room_software,
    insert_rooms,
    insert_software,
    insert_students,
    insert_subject_software,
    insert_subjects,
    insert_time_slots,
)
from src.backend.db_helper import get_master_connection  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
FIXTURE_DIR = ROOT / "data" / "ui_scenarios"
DATABASE_FIXTURES = sorted(
    path.stem
    for path in FIXTURE_DIR.glob("*.json")
    if path.stem != "invalid-course-cli"
)
CLEAR_ORDER = [
    "dang_ky_mon",
    "dang_ky_thi",
    "lich_thi",
    "phuong_an",
    "trang_thai_thi",
    "dot_import_cam_thi",
    "mon_thi_phan_mem",
    "phong_may_phan_mem",
    "khung_gio",
    "mon_thi",
    "phong_may",
    "phan_mem",
    "sinh_vien",
]


def _read_fixture(name):
    with (FIXTURE_DIR / f"{name}.json").open(encoding="utf-8") as fixture_file:
        return json.load(fixture_file)


def _students(codes):
    return [
        {
            "ma_sv": code,
            "ho_ten": f"Sinh viên kiểm thử {index:02d}",
            "ngay_sinh": date(2004, 1, 1),
            "gioi_tinh": "Nam" if index % 2 else "Nu",
            "email": f"{code.lower()}@fixture.example.edu.vn",
            "so_dien_thoai": None,
            "lop": "CNTT1",
            "khoa": "Công nghệ thông tin",
            "khoa_hoc": 2026,
        }
        for index, code in enumerate(codes, start=1)
    ]


def _database_records(fixture):
    software_names = sorted(
        {
            software
            for record in fixture["rooms"] + fixture["subjects"]
            for software in record["phanMem"]
        }
    )
    software_ids = {name: index for index, name in enumerate(software_names, start=1)}
    software = [
        {"ma_pm": software_ids[name], "ten_pm": name, "phien_ban": "fixture"}
        for name in software_names
    ]
    rooms = [
        {
            "ma_phong": room["maPhong"],
            "ten_phong": room["tenPhong"],
            "toa_nha": room["toaNha"],
            "tang": room["tang"],
            "suc_chua": room["sucChua"],
            "loai_phong": room["loaiPhong"],
            "he_dieu_hanh": room["heDieuHanh"],
            "tinh_trang": room["tinhTrang"],
        }
        for room in fixture["rooms"]
    ]
    subjects = [
        {
            "ma_mon": subject["maMon"],
            "ten_mon": subject["tenMon"],
            "so_tin_chi": subject["soTinChi"],
            "thoi_luong_phut": subject["thoiLuongPhut"],
            "hinh_thuc": subject["hinhThuc"],
        }
        for subject in fixture["subjects"]
    ]
    room_software = [
        {"ma_phong": room["maPhong"], "ma_pm": software_ids[name]}
        for room in fixture["rooms"]
        for name in room["phanMem"]
    ]
    subject_software = [
        {"ma_mon": subject["maMon"], "ma_pm": software_ids[name]}
        for subject in fixture["subjects"]
        for name in subject["phanMem"]
    ]
    slots = [
        {
            "ma_khung": slot["maKhung"],
            "ngay_thi": date.fromisoformat(slot["ngayThi"]),
            "ca_thi": slot["caThi"],
            "gio_bat_dau": time.fromisoformat(slot["gioBd"]),
            "gio_ket_thuc": time.fromisoformat(slot["gioKt"]),
        }
        for slot in fixture["slots"]
    ]
    enrolled = {subject["ma_mon"]: [] for subject in subjects}
    for row in fixture["enrollment"]:
        enrolled[row["maMon"]].append(row["maSv"])
    return software, rooms, subjects, room_software, subject_software, slots, enrolled


def load_fixture(name):
    fixture = _read_fixture(name)
    students = _students(fixture["students"])
    records = _database_records(fixture)
    connection = get_master_connection()
    try:
        connection.begin()
        with connection.cursor() as cursor:
            cursor.execute("SELECT @@read_only AS ro")
            if cursor.fetchone()["ro"]:
                raise RuntimeError("Database hiện tại ở chế độ chỉ đọc; hãy kết nối vào MASTER.")
            cursor.execute("UPDATE phuong_an SET trang_thai = 'NHAP'")
            for table in CLEAR_ORDER:
                cursor.execute(f"DELETE FROM {table}")

        software, rooms, subjects, room_software, subject_software, slots, enrolled = records
        insert_software(connection, software)
        insert_students(connection, students)
        insert_rooms(connection, rooms)
        insert_subjects(connection, subjects)
        insert_time_slots(connection, slots)
        insert_room_software(connection, room_software)
        insert_subject_software(connection, subject_software)
        if any(enrolled.values()):
            insert_enrollments(connection, enrolled)
        connection.commit()
        print(
            f"Loaded {name}: {len(students)} students, {len(subjects)} subjects, "
            f"{len(rooms)} rooms, {len(slots)} slots, "
            f"{sum(map(len, enrolled.values()))} registrations."
        )
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scenario", nargs="?", choices=DATABASE_FIXTURES)
    parser.add_argument("--list", action="store_true", help="List database fixtures.")
    parser.add_argument(
        "--confirm-reset",
        action="store_true",
        help="Confirm replacing input data, exam statuses, and all saved plans.",
    )
    args = parser.parse_args()

    if args.list:
        for name in DATABASE_FIXTURES:
            print(f"{name}: {_read_fixture(name)['description']}")
        print("invalid-course-cli: solve_cli-only; a database foreign key prevents loading it.")
        return
    if not args.scenario:
        parser.error("Choose a scenario or use --list.")
    if not args.confirm_reset:
        parser.error(
            "Loading a fixture replaces current input data and saved plans; "
            "pass --confirm-reset only for a test database."
        )
    load_fixture(args.scenario)


if __name__ == "__main__":
    main()
