"""Kiểm tra độc lập một phương án lịch thi (dùng để so sánh các bộ giải).

Mục đích: tái hiện bằng Python các kiểm tra của view `v_vi_pham` trong MySQL để có thể đánh giá
BẤT KỲ lời giải nào (CP-SAT, GA, greedy) mà không cần ghi vào DB.

Không import ortools, không kết nối DB — chỉ tính toán thuần trên dữ liệu đã cho.
"""

from collections import defaultdict

try:
    from timetable_metrics import timetable_metrics
except ImportError:
    from .timetable_metrics import timetable_metrics


def evaluate(sessions, registrations, subjects, rooms, room_software, subject_software, slots):
    """Tính chỉ số chất lượng + vi phạm của một phương án.

    Args:
        sessions: [{ma_lich, ma_mon, ma_phong, ma_khung}]
        registrations: [{ma_sv, ma_lich, so_may}]
        subjects: [{ma_mon, thoi_luong_phut}]
        rooms: [{ma_phong, suc_chua, tinh_trang}]
        room_software / subject_software: [{ma_phong, ma_pm}] / [{ma_mon, ma_pm}]
        slots: [{ma_khung, ngay_thi, ca_thi, gio_bat_dau, gio_ket_thuc}]

    Returns:
        dict chỉ số + danh sách vi phạm (mỗi danh sách rỗng = đạt).
    """
    room_cap = {r["ma_phong"]: int(r["suc_chua"]) for r in rooms}
    room_state = {r["ma_phong"]: r.get("tinh_trang", "Working") for r in rooms}
    room_type = {r["ma_phong"]: r.get("loai_phong", "Lab") for r in rooms}
    subject_type = {s["ma_mon"]: s.get("hinh_thuc", "On-screen") for s in subjects}
    slot_info = {s["ma_khung"]: s for s in slots}

    def slot_overlaps(a, b):
        sa, sb = slot_info.get(a), slot_info.get(b)
        if not sa or not sb or sa["ngay_thi"] != sb["ngay_thi"]:
            return False

        def mins(value):
            return value.hour * 60 + value.minute if hasattr(value, "hour") \
                else int(str(value).split(":")[0]) * 60 + int(str(value).split(":")[1])

        return (mins(sa["gio_bat_dau"]) < mins(sb["gio_ket_thuc"])
                and mins(sb["gio_bat_dau"]) < mins(sa["gio_ket_thuc"]))

    sw_of_room = defaultdict(set)
    for link in room_software:
        sw_of_room[link["ma_phong"]].add(link["ma_pm"])
    sw_of_subject = defaultdict(set)
    for link in subject_software:
        sw_of_subject[link["ma_mon"]].add(link["ma_pm"])

    slot_of_session = {s["ma_lich"]: s["ma_khung"] for s in sessions}
    subject_of_session = {s["ma_lich"]: s["ma_mon"] for s in sessions}
    room_of_session = {s["ma_lich"]: s["ma_phong"] for s in sessions}

    count_by_session = defaultdict(int)
    for reg in registrations:
        count_by_session[reg["ma_lich"]] += 1

    # --- 7 nhóm vi phạm, tương ứng v_vi_pham ---
    vuot_suc_chua = []
    for ma_lich, n_people in count_by_session.items():
        ma_phong = room_of_session.get(ma_lich)
        if ma_phong is None:
            continue
        # v_vi_pham dùng LEAST(30, suc_chua): mỗi ca tối đa 30 chỗ.
        limit = min(room_cap.get(ma_phong, 0), 30)
        if n_people > limit:
            vuot_suc_chua.append(
                {"ma_lich": ma_lich, "ma_phong": ma_phong, "so_sv": n_people,
                 "suc_chua": limit}
            )

    thieu_phan_mem = []
    for s in sessions:
        need = sw_of_subject.get(s["ma_mon"], set())
        have = sw_of_room.get(s["ma_phong"], set())
        for pm in sorted(need - have):
            thieu_phan_mem.append({"ma_lich": s["ma_lich"], "ma_phong": s["ma_phong"], "ma_pm": pm})

    phong_bao_tri = [
        {"ma_lich": s["ma_lich"], "ma_phong": s["ma_phong"], "tinh_trang": room_state.get(s["ma_phong"])}
        for s in sessions
        if room_state.get(s["ma_phong"], "Working") != "Working"
    ]

    # Cùng quy tắc với v_vi_pham: môn thi giấy phải ở Classroom, môn thi trên máy phải ở Lab.
    sai_loai_phong = [
        {"ma_lich": s["ma_lich"], "ma_phong": s["ma_phong"],
         "hinh_thuc": subject_type.get(s["ma_mon"]), "loai_phong": room_type.get(s["ma_phong"])}
        for s in sessions
        if (subject_type.get(s["ma_mon"]) == "Paper") != (room_type.get(s["ma_phong"]) == "Classroom")
    ]

    # Chồng giờ là quan hệ theo khoảng thời gian, không chỉ trùng mã khung.
    phong_trung_gio = []
    for i, a in enumerate(sessions):
        for b in sessions[i + 1:]:
            if a["ma_phong"] == b["ma_phong"] and slot_overlaps(a["ma_khung"], b["ma_khung"]):
                phong_trung_gio.append({"ma_lich": a["ma_lich"], "ma_lich_khac": b["ma_lich"],
                                        "ma_phong": a["ma_phong"]})

    by_student_slots = defaultdict(set)
    for reg in registrations:
        slot = slot_of_session.get(reg["ma_lich"])
        if slot is not None:
            by_student_slots[reg["ma_sv"]].add(slot)

    sv_trung_khung = []
    for ma_sv, codes in by_student_slots.items():
        ordered = sorted(codes)
        for i, a in enumerate(ordered):
            for b in ordered[i + 1:]:
                if slot_overlaps(a, b):
                    sv_trung_khung.append({"ma_sv": ma_sv, "ma_khung": a, "ma_khung_khac": b})

    so_may_ngoai_phong = []
    for reg in registrations:
        ma_phong = room_of_session.get(reg["ma_lich"])
        if ma_phong is None:
            so_may_ngoai_phong.append({"ma_sv": reg["ma_sv"], "ma_lich": reg["ma_lich"],
                                       "ly_do": "ca thi không tồn tại"})
            continue
        so_may = int(reg["so_may"])
        if so_may < 1 or so_may > room_cap.get(ma_phong, 0):
            so_may_ngoai_phong.append({"ma_sv": reg["ma_sv"], "ma_lich": reg["ma_lich"],
                                       "so_may": so_may, "suc_chua": room_cap.get(ma_phong, 0)})

    # --- Chỉ số chất lượng (cùng công thức với timetable_metrics) ---
    rooms_used = {s["ma_phong"] for s in sessions}
    metrics = timetable_metrics(sessions, registrations, slots)

    violations = {
        "vuot_suc_chua": vuot_suc_chua,
        "thieu_phan_mem": thieu_phan_mem,
        "phong_bao_tri": phong_bao_tri,
        "sai_loai_phong": sai_loai_phong,
        "phong_trung_gio": phong_trung_gio,
        "sv_trung_khung": sv_trung_khung,
        "so_may_ngoai_phong": so_may_ngoai_phong,
    }
    total_violations = sum(len(v) for v in violations.values())

    return {
        "sessions": len(sessions),
        "registrations": len(registrations),
        "rooms_opened": len(rooms_used),
        "subjects_scheduled": len({subject_of_session[s["ma_lich"]] for s in sessions}),
        "slots_used": len({s["ma_khung"] for s in sessions}),
        "daily_excess": metrics["daily_excess"],
        "short_rest": metrics["short_rest"],
        "room_sessions": metrics["room_sessions"],
        "peak_rooms": metrics["peak_rooms"],
        "violations": {k: len(v) for k, v in violations.items()},
        "total_violations": total_violations,
        "feasible": total_violations == 0,
        "violation_detail": violations,
    }
