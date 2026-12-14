"""Điểm hiệu suất tổng hợp cho một cặp lời giải CP-SAT / GA.

Mỗi thành phần được chuẩn hoá *theo cặp* trên cùng một seed: bên tốt hơn được
100 điểm, bên còn lại nhận tỉ lệ so với bên tốt hơn. Nhờ vậy điểm có cùng thang
0–100 dù dữ liệu lớn nhỏ, và luôn phản ánh đúng điều kiện kiểm chứng như nhau.

Trọng số ưu tiên đúng thứ tự nghiệp vụ: phủ chỗ thi → vi phạm ràng buộc →
chất lượng lịch → tốc độ.
"""

WEIGHTS = {
    "coverage": 0.35,    # ít chỗ chưa xếp
    "violations": 0.30,  # ít vi phạm ràng buộc cứng
    "quality": 0.25,     # chi phí chất lượng (không gồm phạt bỏ chỗ)
    "speed": 0.10,       # thời gian chạy
}

LABELS = {
    "coverage": "Độ phủ chỗ thi",
    "violations": "Vi phạm ràng buộc",
    "quality": "Chất lượng lịch",
    "speed": "Tốc độ",
}


def _relative(a, b):
    """Điểm 0..100 cho hai giá trị (thấp hơn tốt hơn); bên tốt hơn = 100."""
    if a is None or b is None:
        return None, None
    if a == b:
        return 100.0, 100.0
    best, worst = min(a, b), max(a, b)
    if worst <= 0:
        return 100.0, 100.0
    lower_score = 100.0 * best / worst
    return (100.0, lower_score) if a < b else (lower_score, 100.0)


def performance_scores(cp, ga):
    """Trả {"cp": {...}, "ga": {...}, "winner": ...} cho một cặp kết quả."""
    quality_cp = cp.get("quality_cost")
    quality_ga = ga.get("quality_cost")
    if quality_cp is None:
        quality_cp = cp.get("cost")
    if quality_ga is None:
        quality_ga = ga.get("cost")

    pairs = {
        "coverage": _relative(cp.get("unscheduled"), ga.get("unscheduled")),
        "violations": _relative(cp.get("total_violations"), ga.get("total_violations")),
        "quality": _relative(quality_cp, quality_ga),
        "speed": _relative(cp.get("wall_time"), ga.get("wall_time")),
    }

    def total(index):
        score = 0.0
        used = 0.0
        components = {}
        for name, weight in WEIGHTS.items():
            value = pairs[name][index]
            components[name] = None if value is None else round(value, 1)
            if value is not None:
                score += weight * value
                used += weight
        return {
            "score": round(score / used, 1) if used else None,
            "components": components,
        }

    result = {"cp": total(0), "ga": total(1), "weights": dict(WEIGHTS)}
    cs, gs = result["cp"]["score"], result["ga"]["score"]
    if cs is None or gs is None:
        result["winner"] = "—"
    else:
        result["winner"] = "CP-SAT" if cs > gs else ("GA" if gs > cs else "Hòa")
    return result
