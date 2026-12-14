"""Cầu nối JSON cho UI web: đọc payload từ stdin, chạy bộ giải đã chọn, in JSON ra stdout.

Không chứa logic xếp lịch: mô hình nằm ở `exam_scheduler.py` (CP-SAT) và `ga_scheduler.py` (GA).

`payload["algorithm"]` (hoặc `payload["params"]["algorithm"]`):
    "cp-sat" (mặc định) | "ga"
"""
import json
import sys
from datetime import time as dtime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from src.algo.exam_scheduler import schedule_cp_sat  # noqa: E402


def _time(value):
    """'07:30' -> datetime.time, hoặc giữ nguyên nếu đã đúng kiểu."""
    if isinstance(value, dtime):
        return value
    return dtime.fromisoformat(str(value))


def main():
    # Web gửi JSON UTF-8; console Windows mặc định cp1252 sẽ làm hỏng dấu tiếng Việt.
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass

    payload = json.load(sys.stdin)

    subjects = [
        {"ma_mon": s["maMon"], "thoi_luong_phut": int(s["thoiLuongPhut"]),
         "hinh_thuc": s.get("hinhThuc", "On-screen")}
        for s in payload["subjects"]
    ]
    rooms = [
        {"ma_phong": r["maPhong"], "suc_chua": int(r["sucChua"]), "tinh_trang": r["tinhTrang"],
         "loai_phong": r.get("loaiPhong", "Lab")}
        for r in payload["rooms"]
    ]
    room_software = [
        {"ma_phong": r["maPhong"], "ma_pm": pm}
        for r in payload["rooms"]
        for pm in r.get("phanMem", [])
    ]
    subject_software = [
        {"ma_mon": s["maMon"], "ma_pm": pm}
        for s in payload["subjects"]
        for pm in s.get("phanMem", [])
    ]
    slots = [
        {
            "ma_khung": int(t["maKhung"]),
            "ngay_thi": t["ngayThi"],
            "ca_thi": int(t["caThi"]),
            "gio_bat_dau": _time(t["gioBd"]),
            "gio_ket_thuc": _time(t["gioKt"]),
        }
        for t in payload["slots"]
    ]

    enrolled = {subject["ma_mon"]: [] for subject in subjects}
    for row in payload["enrollment"]:
        if row["maMon"] not in enrolled:
            raise ValueError(f"Đăng ký học phần không tồn tại: {row['maMon']}")
        enrolled[row["maMon"]].append(row["maSv"])

    params = payload.get("params", {}) if isinstance(payload.get("params"), dict) else {}
    algorithm = str(
        payload.get("algorithm") or params.get("algorithm") or "cp-sat"
    ).strip().lower()

    common = dict(
        students=payload.get("students", []),
        subjects=subjects,
        rooms=rooms,
        room_software=room_software,
        subject_software=subject_software,
        slots=slots,
        enrolled=enrolled,
        same_slot=params.get("sameSlot", []),
        blocked={tuple(pair) for pair in payload.get("blocked", [])},
        alpha=float(params.get("dailyWeight", 10)),
        beta=float(params.get("restWeight", 1)),
        gamma=float(params.get("roomWeight", 3)),
        skip_penalty=float(params.get("skipPenalty", 1000)),
        random_scores=bool(payload.get("randomScores", True)),
    )

    if algorithm in ("ga", "genetic", "genetic-algorithm"):
        from ga_scheduler import schedule_ga

        sessions, registrations, unscheduled, stats = schedule_ga(
            **common,
            time_limit=float(params.get("timeLimit", 60)),
            seed=int(params.get("seed", 42)),
            population=int(params.get("gaPopulation", 40)),
        )
        stats["algorithm"] = "GA"
    else:
        sessions, registrations, unscheduled, stats = schedule_cp_sat(
            **common,
            time_limit=float(params.get("timeLimit", 60)),
            seed=int(params.get("seed", 42)),
            workers=int(params.get("workers", 4)),
        )
        stats["algorithm"] = "CP-SAT"

    json.dump(
        {
            "algorithm": stats["algorithm"],
            "sessions": sessions,
            "registrations": registrations,
            "unscheduled": [{"maSv": sv, "maMon": c} for sv, c in unscheduled],
            "stats": stats,
        },
        sys.stdout,
        default=str,
    )


if __name__ == "__main__":
    main()
