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

    # --- 5 nhóm vi phạm, tương ứng v_vi_pham ---
    vuot_suc_chua = []
    for ma_lich, n_people in count_by_session.items():
        ma_phong = room_of_session.get(ma_lich)
        if ma_phong is None:
            continue
        if n_people > room_cap.get(ma_phong, 0):
            vuot_suc_chua.append(
                {"ma_lich": ma_lich, "ma_phong": ma_phong, "so_sv": n_people,
                 "suc_chua": room_cap.get(ma_phong, 0)}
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

    per_slot = defaultdict(list)
    for reg in registrations:
        slot = slot_of_session.get(reg["ma_lich"])
        if slot is None:
            continue
        per_slot[(reg["ma_sv"], slot)].append(reg["ma_lich"])

    sv_trung_khung = [
        {"ma_sv": ma_sv, "ma_khung": slot, "so_ca": len(ma_lichs), "ma_lich": ma_lichs}
        for (ma_sv, slot), ma_lichs in per_slot.items()
        if len(ma_lichs) > 1
    ]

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
