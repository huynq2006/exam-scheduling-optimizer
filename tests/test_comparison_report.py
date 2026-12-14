"""Test phần tổng hợp và render báo cáo (không chạy bộ giải, không cần DB)."""

import pytest

from src.algo.comparison_report import (
    aggregate,
    build_report,
    parse_seeds,
    render_html,
)


def _row(seed, algorithm, **overrides):
    row = {
        "seed": seed,
        "algorithm": algorithm,
        "status": "OPTIMAL" if algorithm == "CP-SAT" else "GA",
        "wall_time": 10.0,
        "solver_time": 9.0,
        "objective": 100.0,
        "best_bound": 100.0 if algorithm == "CP-SAT" else None,
        "gap_pct": 0.0 if algorithm == "CP-SAT" else None,
        "sessions": 5,
        "rooms_opened": 3,
        "registrations": 90,
        "unscheduled": 10,
        "subjects_scheduled": 6,
        "subjects_total": 6,
        "slots_used": 4,
        "enrollments_total": 100,
        "coverage_pct": 90.0,
        "daily_excess": 2,
        "short_rest": 3,
        "room_sessions": 5,
        "peak_rooms": 2,
        "violations": {
            "vuot_suc_chua": 0,
            "thieu_phan_mem": 0,
            "phong_bao_tri": 0,
            "sv_trung_khung": 0,
            "so_may_ngoai_phong": 0,
        },
        "total_violations": 0,
        "feasible": True,
        "generations": 20 if algorithm == "GA" else None,
        "population": 40 if algorithm == "GA" else None,
        "unscheduled_subjects": 1,
        "capacity_shortages": {},
        "trace": [110.0, 105.0, 100.0] if algorithm == "GA" else [],
    }
    row.update(overrides)
    return row


def _report(rows):
    instance = {
        "students": 10, "subjects": 6, "rooms": 3, "slots": 4,
        "enrollments": 100, "seats": 120,
    }
    params = {
        "alpha": 10, "beta": 1, "gamma": 3, "skipPenalty": 1000,
        "timeLimit": 10, "gaTimeLimit": 10, "gaPopulation": 40, "workers": 4,
    }
    timing = {"wall_total": 12.0, "solver_wall_sum": 20.0, "jobs": 2, "speedup": 1.67}
    return build_report(rows, timing, instance, params, "test", "2026-01-01 00:00:00")


def test_parse_seeds_supports_ranges_lists_and_dedup():
    assert parse_seeds("1-3") == [1, 2, 3]
    assert parse_seeds("1,3-4,2") == [1, 3, 4, 2]
    assert parse_seeds("2,2,3") == [2, 3]
    with pytest.raises(ValueError):
        parse_seeds("")


def test_aggregate_computes_mean_std_wins_and_verdicts():
    rows = [
        _row(1, "CP-SAT", objective=100.0, wall_time=10.0, unscheduled=0),
        _row(1, "GA", objective=120.0, wall_time=5.0, unscheduled=0),
        _row(2, "CP-SAT", objective=110.0, wall_time=12.0, unscheduled=0),
        _row(2, "GA", objective=130.0, wall_time=6.0, unscheduled=0),
    ]
    agg = aggregate(rows)

    assert agg["n"] == 2
    assert agg["seeds"] == [1, 2]

    objective = next(m for m in agg["metrics"] if m["key"] == "objective")
    assert objective["cp"]["mean"] == pytest.approx(105.0)
    assert objective["ga"]["mean"] == pytest.approx(125.0)
    assert objective["winner"] == "CP-SAT"
    assert objective["wins"]["CP-SAT"] == 2
    assert objective["delta_pct"] == pytest.approx((125.0 - 105.0) / 105.0 * 100.0)

    wall = next(m for m in agg["metrics"] if m["key"] == "wall_time")
    assert wall["winner"] == "GA"
    assert wall["wins"]["GA"] == 2

    # unscheduled bằng nhau ở cả 2 seed -> hòa
    assert agg["verdicts"] == {"CP-SAT": 2, "GA": 0, "hòa": 0}
    assert agg["violations"]["CP-SAT"]["sv_trung_khung"] == 0
    assert agg["feasible"] == {"CP-SAT": 2, "GA": 2}


def test_aggregate_counts_hard_violations_across_seeds():
    rows = [
        _row(1, "CP-SAT"),
        _row(1, "GA", violations={**_row(1, "GA")["violations"], "sv_trung_khung": 2},
             total_violations=2, feasible=False),
    ]
    agg = aggregate(rows)
    assert agg["violations"]["GA"]["sv_trung_khung"] == 2
    assert agg["feasible"]["GA"] == 0
    assert agg["verdicts"]["CP-SAT"] == 1


def test_render_html_is_self_contained_and_escapes_content():
    rows = [_row(1, "CP-SAT"), _row(1, "GA")]
    report = _report(rows)
    report["source"] = '<script>alert("x")</script>'

    html_text = render_html(report, title="Báo cáo <thử>")

    assert html_text.startswith("<!doctype html>")
    assert "<style>" in html_text and "<svg" in html_text
    assert "Báo cáo &lt;thử&gt;" in html_text
    assert '<script>alert("x")</script>' not in html_text
    for section in ("Thống kê qua 1 seed", "Vi phạm ràng buộc cứng",
                    "Chi tiết từng lần chạy", "Phương pháp"):
        assert section in html_text


def test_render_html_handles_missing_objective_and_trace():
    rows = [
        _row(1, "CP-SAT", objective=None, best_bound=None, gap_pct=None,
             status="UNKNOWN", feasible=False),
        _row(1, "GA", objective=None, trace=[]),
    ]
    html_text = render_html(_report(rows))
    assert "Không có dữ liệu hội tụ" in html_text
    assert "None" not in html_text
