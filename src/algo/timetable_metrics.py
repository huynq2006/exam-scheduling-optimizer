from collections import Counter, defaultdict
from src.algo.exam_rules import overlap_groups, seconds


def timetable_metrics(sessions, registrations, slots):
    """Measure an emitted schedule. Each close gap is counted only between consecutive exams."""
    slot_of = {s["ma_khung"]: s for s in slots}
    session_of = {s["ma_lich"]: s for s in sessions}
    visits = defaultdict(list)
    for registration in registrations:
        session = session_of[registration["ma_lich"]]
        slot = slot_of[session["ma_khung"]]
        visits[registration["ma_sv"], slot["ngay_thi"]].append(
            (seconds(slot["gio_bat_dau"]), seconds(slot["gio_ket_thuc"]))
        )
    short_rest = 0
    for times in visits.values():
        times.sort()
        short_rest += sum(0 <= right[0] - left[1] < 3600 for left, right in zip(times, times[1:]))
    counts = Counter(s["ma_khung"] for s in sessions)
    return dict(
        daily_excess=sum(max(0, len(times) - 2) for times in visits.values()),
        short_rest=short_rest,
        room_sessions=len(sessions),
        peak_rooms=max((sum(counts[t] for t in group) for group in overlap_groups(slots)), default=0),
    )
