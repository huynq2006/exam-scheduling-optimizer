"""Room and time rules shared by both schedulers."""
from collections import defaultdict

ROOM_LIMIT = 30


def exam_capacity(room):
    return min(room["suc_chua"], ROOM_LIMIT)


def compatible(subject, room, required, installed):
    if subject.get("hinh_thuc") == "Paper":
        return room.get("loai_phong") == "Classroom"
    return room.get("loai_phong", "Lab") == "Lab" and required <= installed


def seconds(value):
    if hasattr(value, "total_seconds"):
        return value.total_seconds()
    return value.hour * 3600 + value.minute * 60 + value.second


def overlap_groups(slots):
    """Slots active at each start time. An end at that instant frees the resource."""
    by_day = defaultdict(list)
    for slot in slots:
        by_day[slot["ngay_thi"]].append(slot)
    for day in by_day.values():
        for start in sorted({seconds(s["gio_bat_dau"]) for s in day}):
            yield [s["ma_khung"] for s in day
                   if seconds(s["gio_bat_dau"]) <= start < seconds(s["gio_ket_thuc"])]
