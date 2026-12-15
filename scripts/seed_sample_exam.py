"""Seed the small sample exam used in the report/demo.

Dataset: 5 students, 3 subjects, 4 rooms, 4 slots, 10 course registrations.
It only writes INPUT data; run the scheduler from the web UI afterwards.

Usage:
    py -3.12 scripts/seed_sample_exam.py
"""
import os
import sys
from datetime import date, time

sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from src.backend.db_helper import get_master_connection
from scripts.generate_data import (
    insert_enrollments,
    insert_room_software,
    insert_rooms,
    insert_software,
    insert_students,
    insert_subject_software,
    insert_subjects,
    insert_time_slots,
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

SOFTWARE = [
    {"ma_pm": 1, "ten_pm": "Python", "phien_ban": "3.12"},
    {"ma_pm": 2, "ten_pm": "MySQL Workbench", "phien_ban": "8.0"},
    {"ma_pm": 3, "ten_pm": "MATLAB", "phien_ban": "R2024a"},
]

SUBJECTS = [
    {
        "ma_mon": "INT1313",
        "ten_mon": "Lập trình Python",
        "so_tin_chi": 3,
        "thoi_luong_phut": 90,
        "hinh_thuc": "Practical",
    },
    {
        "ma_mon": "INT1332",
        "ten_mon": "Hệ quản trị cơ sở dữ liệu",
        "so_tin_chi": 3,
        "thoi_luong_phut": 90,
        "hinh_thuc": "Practical",
    },
    {
        "ma_mon": "MAT1101",
        "ten_mon": "Giải tích số",
        "so_tin_chi": 2,
        "thoi_luong_phut": 60,
        "hinh_thuc": "Practical",
    },
]

SUBJECT_SOFTWARE = [
    {"ma_mon": "INT1313", "ma_pm": 1},
    {"ma_mon": "INT1332", "ma_pm": 2},
    {"ma_mon": "MAT1101", "ma_pm": 3},
]

ROOMS = [
    {
        "ma_phong": "PA3001",
        "ten_phong": "Phòng máy PA3001",
        "toa_nha": "A",
        "tang": 3,
        "suc_chua": 30,
        "he_dieu_hanh": "Windows 11",
        "tinh_trang": "Working",
    },
    {
        "ma_phong": "PA2002",
        "ten_phong": "Phòng máy PA2002",
        "toa_nha": "A",
        "tang": 2,
        "suc_chua": 25,
        "he_dieu_hanh": "Windows 11",
        "tinh_trang": "Working",
    },
    {
        "ma_phong": "PB3003",
        "ten_phong": "Phòng máy PB3003",
        "toa_nha": "B",
        "tang": 3,
        "suc_chua": 20,
        "he_dieu_hanh": "Windows 11",
        "tinh_trang": "Working",
    },
    {
        "ma_phong": "PB4004",
        "ten_phong": "Phòng máy PB4004",
        "toa_nha": "B",
        "tang": 4,
        "suc_chua": 40,
        "he_dieu_hanh": "Windows 11",
        "tinh_trang": "Working",
    },
]

ROOM_SOFTWARE = [
    {"ma_phong": "PA3001", "ma_pm": 1},
    {"ma_phong": "PA3001", "ma_pm": 2},
    {"ma_phong": "PA3001", "ma_pm": 3},
    {"ma_phong": "PA2002", "ma_pm": 1},
    {"ma_phong": "PA2002", "ma_pm": 2},
    {"ma_phong": "PB3003", "ma_pm": 1},
    {"ma_phong": "PB3003", "ma_pm": 3},
    {"ma_phong": "PB4004", "ma_pm": 2},
    {"ma_phong": "PB4004", "ma_pm": 3},
]

STUDENTS = [
    {
        "ma_sv": "SV20210001",
        "ho_ten": "Nguyễn Văn An",
        "ngay_sinh": date(2003, 5, 12),
        "gioi_tinh": "Nam",
        "email": "an.nguyen@example.edu.vn",
        "so_dien_thoai": "0900000001",
        "lop": "CNTT1",
        "khoa": "Công nghệ thông tin",
        "khoa_hoc": 2021,
    },
    {
        "ma_sv": "SV20210002",
        "ho_ten": "Trần Thị Bình",
        "ngay_sinh": date(2003, 8, 20),
        "gioi_tinh": "Nu",
        "email": "binh.tran@example.edu.vn",
        "so_dien_thoai": "0900000002",
        "lop": "CNTT1",
        "khoa": "Công nghệ thông tin",
        "khoa_hoc": 2021,
    },
    {
        "ma_sv": "SV20210003",
        "ho_ten": "Lê Văn Cường",
        "ngay_sinh": date(2004, 2, 15),
        "gioi_tinh": "Nam",
        "email": "cuong.le@example.edu.vn",
        "so_dien_thoai": "0900000003",
        "lop": "CNTT2",
        "khoa": "Công nghệ thông tin",
        "khoa_hoc": 2021,
    },
    {
        "ma_sv": "SV20210004",
        "ho_ten": "Phạm Thị Dung",
        "ngay_sinh": date(2004, 11, 30),
        "gioi_tinh": "Nu",
        "email": "dung.pham@example.edu.vn",
        "so_dien_thoai": "0900000004",
        "lop": "KHMT1",
        "khoa": "Khoa học máy tính",
        "khoa_hoc": 2021,
    },
    {
        "ma_sv": "SV20210005",
        "ho_ten": "Hoàng Văn Em",
        "ngay_sinh": date(2005, 7, 7),
        "gioi_tinh": "Nam",
        "email": "em.hoang@example.edu.vn",
        "so_dien_thoai": "0900000005",
        "lop": "HTTT1",
        "khoa": "Hệ thống thông tin",
        "khoa_hoc": 2021,
    },
]

ENROLLED = {
    "INT1313": ["SV20210001", "SV20210002", "SV20210003", "SV20210004", "SV20210005"],
    "INT1332": ["SV20210001", "SV20210002"],
    "MAT1101": ["SV20210003", "SV20210004", "SV20210005"],
}

SLOTS = [
    {
        "ma_khung": 1,
        "ngay_thi": date(2026, 12, 14),
        "ca_thi": 1,
        "gio_bat_dau": time(7, 0),
        "gio_ket_thuc": time(9, 0),
    },
    {
        "ma_khung": 2,
        "ngay_thi": date(2026, 12, 14),
        "ca_thi": 2,
        "gio_bat_dau": time(9, 30),
        "gio_ket_thuc": time(11, 30),
    },
    {
        "ma_khung": 3,
        "ngay_thi": date(2026, 12, 14),
        "ca_thi": 3,
        "gio_bat_dau": time(13, 0),
        "gio_ket_thuc": time(15, 0),
    },
    {
        "ma_khung": 4,
        "ngay_thi": date(2026, 12, 14),
        "ca_thi": 4,
        "gio_bat_dau": time(15, 30),
        "gio_ket_thuc": time(17, 30),
    },
]


def main():
    connection = get_master_connection()
    try:
        cursor = connection.cursor()
        cursor.execute("SELECT @@read_only AS ro")
        row = cursor.fetchone()
        if row["ro"]:
            raise RuntimeError("Node hiện tại ở chế độ chỉ đọc (replica). Hãy kết nối vào MASTER.")

        cursor.execute("UPDATE phuong_an SET trang_thai = 'NHAP'")
        for table in CLEAR_ORDER:
            cursor.execute(f"DELETE FROM {table}")

        insert_software(connection, SOFTWARE)
        insert_students(connection, STUDENTS)
        insert_rooms(connection, ROOMS)
        insert_subjects(connection, SUBJECTS)
        insert_time_slots(connection, SLOTS)
        insert_room_software(connection, ROOM_SOFTWARE)
        insert_subject_software(connection, SUBJECT_SOFTWARE)
        insert_enrollments(connection, ENROLLED)

        connection.commit()

        cursor.execute("SELECT COUNT(*) AS n FROM sinh_vien")
        students = cursor.fetchone()["n"]
        cursor.execute("SELECT COUNT(*) AS n FROM mon_thi")
        subjects = cursor.fetchone()["n"]
        cursor.execute("SELECT COUNT(*) AS n FROM phong_may")
        rooms = cursor.fetchone()["n"]
        cursor.execute("SELECT COUNT(*) AS n FROM khung_gio")
        slots = cursor.fetchone()["n"]
        cursor.execute("SELECT COUNT(*) AS n FROM dang_ky_mon")
        enrollments = cursor.fetchone()["n"]

        print(
            f"Ky thi mau: {students} sinh vien, {subjects} hoc phan, {rooms} phong, "
            f"{slots} khung, {enrollments} luot dang ky."
        )
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


if __name__ == "__main__":
    main()
