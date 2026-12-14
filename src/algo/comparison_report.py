"""Chạy nhiều seed CP-SAT vs GA trên CÙNG dữ liệu và dựng báo cáo HTML đầy đủ.

Mục tiêu:
  * Đo ĐẦY ĐỦ chỉ số (không chỉ 12 dòng như bảng markdown cũ): hàm mục tiêu, cận tối ưu,
    gap, thời gian bộ giải/tường, độ phủ chỗ thi, 5 nhóm vi phạm, số thế hệ GA, ...
  * Chạy SONG SONG CP-SAT và GA (mỗi bộ giải một tiến trình) và song song nhiều seed,
    nhờ đó tổng thời gian gần với `max(cp_time, ga_time) * n_seed / jobs` thay vì cộng dồn.
  * Tổng hợp thống kê qua các seed (mean / std / median / min / max, tỉ lệ thắng theo
    từng chỉ số, đối chiếu lexicographic) rồi xuất một file HTML tự chứa, in được.

KHÔNG thay đổi logic của hai bộ giải: module chỉ gọi `schedule_cp_sat` / `schedule_ga`
qua các worker sẵn có trong `compare_cli.py`.

Kết quả mỗi lần chạy là một dict "row" với các khoá:
    seed, algorithm, status, wall_time, solver_time, objective, best_bound, gap_pct,
    sessions, rooms_opened, registrations, unscheduled, subjects_scheduled, subjects_total,
    slots_used, enrollments_total, coverage_pct, daily_excess, short_rest, room_sessions,
    peak_rooms, violations, total_violations, feasible, generations, population,
    unscheduled_subjects, capacity_shortages, trace
"""

from __future__ import annotations

import html
import os
import statistics
import sys
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

from compare_cli import run_cp_sat_worker, run_ga_worker, summarise  # noqa: E402
from performance_index import LABELS as PERFORMANCE_LABELS  # noqa: E402
from performance_index import WEIGHTS as PERFORMANCE_WEIGHTS  # noqa: E402
from performance_index import performance_scores  # noqa: E402


# --------------------------------------------------------------------------- #
# Định nghĩa chỉ số hiển thị
# --------------------------------------------------------------------------- #

# direction: "lower"/"higher" -> dùng để chọn bên tốt hơn; None -> chỉ để tham khảo.
METRICS = [
    {"key": "cost", "label": "Chi phí chung (cùng thang)", "direction": "lower", "decimals": 2,
     "hint": "alpha·vượt 2 môn/ngày + beta·nghỉ ngắn + gamma·ca phòng + skipPenalty·chỗ bỏ — dùng để so thắng thua"},
    {"key": "objective", "label": "Objective nội bộ bộ giải", "direction": "lower", "decimals": 2,
     "hint": "CP-SAT cộng big-M cho chỗ bỏ nên khác thang với GA; xem 'Chi phí chung' khi so sánh"},
    {"key": "wall_time", "label": "Thời gian tường (s)", "direction": "lower", "decimals": 2,
     "hint": "Bao gồm cả thời gian giải mã lời giải"},
    {"key": "solver_time", "label": "Thời gian bộ giải (s)", "direction": "lower", "decimals": 2,
     "hint": "Thời gian thuần trong lõi CP-SAT / vòng tiến hoá GA"},
    {"key": "gap_pct", "label": "Gap so với cận (%)", "direction": "lower", "decimals": 2,
     "hint": "Chỉ CP-SAT có cận tin cậy; GA không chứng minh được tối ưu"},
    {"key": "unscheduled", "label": "Chỗ chưa xếp", "direction": "lower", "decimals": 0,
     "hint": "Số lượt (sinh viên, học phần) không có ca"},
    {"key": "coverage_pct", "label": "Độ phủ chỗ thi (%)", "direction": "higher", "decimals": 2,
     "hint": "registrations / tổng lượt đăng ký"},
    {"key": "registrations", "label": "Chỗ đã xếp", "direction": "higher", "decimals": 0},
    {"key": "sessions", "label": "Ca thi", "direction": None, "decimals": 0},
    {"key": "rooms_opened", "label": "Phòng được dùng", "direction": None, "decimals": 0},
    {"key": "daily_excess", "label": "Lượt vượt 2 môn/ngày", "direction": "lower", "decimals": 0},
    {"key": "short_rest", "label": "Cặp ca nghỉ < 60 phút", "direction": "lower", "decimals": 0},
    {"key": "room_sessions", "label": "Ca phòng", "direction": "lower", "decimals": 0},
    {"key": "peak_rooms", "label": "Phòng cao điểm", "direction": "lower", "decimals": 0},
    {"key": "total_violations", "label": "Vi phạm ràng buộc", "direction": "lower", "decimals": 0},
    {"key": "subjects_scheduled", "label": "Học phần đã xếp", "direction": "higher", "decimals": 0},
    {"key": "slots_used", "label": "Khung giờ sử dụng", "direction": None, "decimals": 0},
    {"key": "generations", "label": "Thế hệ GA", "direction": None, "decimals": 0},
]

VIOLATION_LABELS = {
    "vuot_suc_chua": "Vượt sức chứa phòng",
    "thieu_phan_mem": "Thiếu phần mềm phòng thi",
    "phong_bao_tri": "Dùng phòng đang bảo trì",
    "sai_loai_phong": "Sai loại phòng thi (giấy/máy)",
    "phong_trung_gio": "Phòng trùng khung giờ",
    "sv_trung_khung": "Sinh viên trùng khung giờ",
    "so_may_ngoai_phong": "Số máy ngoài sức chứa",
}

CHART_KEYS = [
    "cost", "unscheduled", "coverage_pct", "wall_time",
]


def parse_seeds(spec):
    """Chuỗi '1-5,8' -> [1, 2, 3, 4, 5, 8] (giữ thứ tự, bỏ trùng)."""
    seeds = []
    for part in str(spec).replace(" ", "").split(","):
        if not part:
            continue
        if "-" in part:
            start, end = part.split("-", 1)
            seeds.extend(range(int(start), int(end) + 1))
        else:
            seeds.append(int(part))
    seen, out = set(), []
    for seed in seeds:
        if seed not in seen:
            seen.add(seed)
            out.append(seed)
    if not out:
        raise ValueError("Danh sách seed rỗng.")
    return out


# --------------------------------------------------------------------------- #
# Chạy benchmark song song
# --------------------------------------------------------------------------- #

_PROBLEM = None
_PARAMS = None
_META = None


def _init_worker(problem, params, meta):
    global _PROBLEM, _PARAMS, _META
    _PROBLEM, _PARAMS, _META = problem, params, meta


def _run_task(task):
    algorithm, seed = task
    params = dict(_PARAMS)
    params["seed"] = seed

    weights = {
        "alpha": float(params.get("dailyWeight", params.get("alpha", 10))),
        "beta": float(params.get("restWeight", params.get("beta", 1))),
        "gamma": float(params.get("roomWeight", params.get("gamma", 3))),
        "skipPenalty": float(params.get("skipPenalty", 1000)),
    }

    if algorithm == "CP-SAT":
        raw = run_cp_sat_worker((_PROBLEM, params))
    else:
        raw = run_ga_worker((_PROBLEM, params))

    row = summarise(
        algorithm, raw["sessions"], raw["registrations"], raw["unscheduled"],
        raw["stats"], _PROBLEM, raw["wall"], weights,
    )
    return _decorate(row, raw, seed, _META)


def _decorate(row, raw, seed, meta):
    stats = raw["stats"]
    objective, bound = row.get("objective"), row.get("best_bound")
    gap = None
    if objective not in (None, 0) and bound is not None:
        gap = (objective - bound) / abs(objective) * 100.0

    total_enrollments = meta["enrollments_total"]
    row.update({
        "seed": seed,
        "gap_pct": gap,
        "slots_used": len({s["ma_khung"] for s in raw["sessions"]}),
        "subjects_total": meta["subjects_total"],
        "enrollments_total": total_enrollments,
        "coverage_pct": (100.0 * row["registrations"] / total_enrollments
                         if total_enrollments else 0.0),
        "generations": stats.get("generations"),
        "population": stats.get("population"),
        "unscheduled_subjects": stats.get("unscheduled_subjects"),
        "capacity_shortages": stats.get("capacity_shortages") or {},
        "trace": list(stats.get("trace") or []),
    })
    return row


def run_seeds(problem, params, seeds, jobs=2, on_progress=None):
    """Chạy (seed × 2 thuật toán) trên pool tiến trình; trả về (results, timing)."""
    total_enrollments = sum(len(v) for v in problem["enrolled"].values())
    meta = {
        "enrollments_total": total_enrollments,
        "subjects_total": len(problem["subjects"]),
    }

    tasks = [(algorithm, seed) for seed in seeds for algorithm in ("CP-SAT", "GA")]
    results = []
    started = time.perf_counter()

    with ProcessPoolExecutor(
        max_workers=max(1, int(jobs)),
        initializer=_init_worker,
        initargs=(problem, params, meta),
    ) as pool:
        futures = {pool.submit(_run_task, task): task for task in tasks}
        for done, future in enumerate(as_completed(futures), start=1):
            algorithm, seed = futures[future]
            try:
                row = future.result()
            except Exception as exc:  # noqa: BLE001 - báo lỗi kèm ngữ cảnh
                raise RuntimeError(f"{algorithm} seed={seed} lỗi: {exc}") from exc
            results.append(row)
            if on_progress:
                on_progress(done, len(tasks), row)

    wall_total = time.perf_counter() - started
    results.sort(key=lambda r: (r["seed"], 0 if r["algorithm"] == "CP-SAT" else 1))
    timing = {
        "wall_total": wall_total,
        "solver_wall_sum": sum(r["wall_time"] for r in results),
        "jobs": int(jobs),
    }
    timing["speedup"] = (timing["solver_wall_sum"] / wall_total) if wall_total else 1.0
    return results, timing


# --------------------------------------------------------------------------- #
# Tổng hợp thống kê
# --------------------------------------------------------------------------- #

def _numeric(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _stats(values):
    values = [v for v in values if v is not None]
    if not values:
        return None
    return {
        "n": len(values),
        "mean": statistics.fmean(values),
        "std": statistics.pstdev(values) if len(values) > 1 else 0.0,
        "median": statistics.median(values),
        "min": min(values),
        "max": max(values),
    }


def _better(a, b, direction):
    if a is None or b is None or direction is None:
        return "—"
    if abs(a - b) < 1e-9:
        return "hòa"
    if direction == "lower":
        return "CP-SAT" if a < b else "GA"
    return "CP-SAT" if a > b else "GA"


def _rank(row):
    """Thứ tự ưu tiên để phân định thắng thua: ít chỗ bỏ → ít vi phạm → chi phí chung thấp."""
    cost = row.get("cost")
    return (
        row.get("unscheduled") or 0,
        row.get("total_violations") or 0,
        cost if cost is not None else row.get("objective") or 0,
    )


def aggregate(results):
    """Gộp kết quả nhiều seed thành thống kê + tỉ lệ thắng cho từng chỉ số."""
    by_seed = defaultdict(dict)
    for row in results:
        by_seed[row["seed"]][row["algorithm"]] = row
    seeds = sorted(by_seed)

    metrics = []
    for spec in METRICS:
        key = spec["key"]
        cp_values = [_numeric(by_seed[s].get("CP-SAT", {}).get(key)) for s in seeds]
        ga_values = [_numeric(by_seed[s].get("GA", {}).get(key)) for s in seeds]
        cp_stats, ga_stats = _stats(cp_values), _stats(ga_values)

        wins = Counter()
        for seed in seeds:
            cp = _numeric(by_seed[seed].get("CP-SAT", {}).get(key))
            ga = _numeric(by_seed[seed].get("GA", {}).get(key))
            wins[_better(cp, ga, spec["direction"])] += 1

        winner = "—"
        delta_pct = None
        if cp_stats and ga_stats and spec["direction"]:
            winner = _better(cp_stats["mean"], ga_stats["mean"], spec["direction"])
            if abs(cp_stats["mean"]) > 1e-12:
                delta_pct = (ga_stats["mean"] - cp_stats["mean"]) / abs(cp_stats["mean"]) * 100.0

        metrics.append({
            **spec,
            "cp": cp_stats,
            "ga": ga_stats,
            "winner": winner,
            "delta_pct": delta_pct,
            "wins": {
                "CP-SAT": wins.get("CP-SAT", 0),
                "GA": wins.get("GA", 0),
                "hòa": wins.get("hòa", 0),
            },
        })

    verdicts = {"CP-SAT": 0, "GA": 0, "hòa": 0}
    for seed in seeds:
        cp, ga = by_seed[seed].get("CP-SAT"), by_seed[seed].get("GA")
        if not cp or not ga:
            continue
        a, b = _rank(cp), _rank(ga)
        verdicts["CP-SAT" if a < b else "GA" if b < a else "hòa"] += 1

    # Điểm hiệu suất tổng hợp theo từng seed; gắn vào dòng để bảng chi tiết dùng lại.
    perf_wins = {"CP-SAT": 0, "GA": 0, "Hòa": 0}
    perf_cp, perf_ga = [], []
    components = {name: {"cp": [], "ga": []} for name in PERFORMANCE_WEIGHTS}
    for seed in seeds:
        cp, ga = by_seed[seed].get("CP-SAT"), by_seed[seed].get("GA")
        if not cp or not ga:
            continue
        perf = performance_scores(cp, ga)
        cp["performance"], ga["performance"] = perf["cp"], perf["ga"]
        perf_wins[perf["winner"]] = perf_wins.get(perf["winner"], 0) + 1
        if perf["cp"]["score"] is not None:
            perf_cp.append(perf["cp"]["score"])
        if perf["ga"]["score"] is not None:
            perf_ga.append(perf["ga"]["score"])
        for name in PERFORMANCE_WEIGHTS:
            a = perf["cp"]["components"].get(name)
            b = perf["ga"]["components"].get(name)
            if a is not None:
                components[name]["cp"].append(a)
            if b is not None:
                components[name]["ga"].append(b)

    def mean(values):
        return sum(values) / len(values) if values else None

    performance = {
        "cp": {"score": mean(perf_cp),
               "components": {name: mean(v["cp"]) for name, v in components.items()}},
        "ga": {"score": mean(perf_ga),
               "components": {name: mean(v["ga"]) for name, v in components.items()}},
        "wins": perf_wins,
        "weights": dict(PERFORMANCE_WEIGHTS),
        "labels": dict(PERFORMANCE_LABELS),
    }

    violations = {
        algorithm: {
            name: sum((by_seed[s].get(algorithm, {}).get("violations") or {}).get(name, 0)
                      for s in seeds)
            for name in VIOLATION_LABELS
        }
        for algorithm in ("CP-SAT", "GA")
    }

    statuses = {
        algorithm: dict(Counter(by_seed[s].get(algorithm, {}).get("status") or "—"
                                for s in seeds))
        for algorithm in ("CP-SAT", "GA")
    }

    feasible = {
        algorithm: sum(1 for s in seeds if by_seed[s].get(algorithm, {}).get("feasible"))
        for algorithm in ("CP-SAT", "GA")
    }

    return {
        "seeds": seeds,
        "n": len(seeds),
        "by_seed": {seed: dict(pair) for seed, pair in by_seed.items()},
        "metrics": metrics,
        "verdicts": verdicts,
        "performance": performance,
        "violations": violations,
        "statuses": statuses,
        "feasible": feasible,
    }


def build_report(results, timing, instance, params, source, generated_at, provenance=None):
    return {
        "generated_at": generated_at,
        "source": source,
        "instance": instance,
        "params": params,
        "results": results,
        "aggregate": aggregate(results),
        "timing": timing,
        "provenance": provenance or {},
    }


# --------------------------------------------------------------------------- #
# Định dạng & HTML
# --------------------------------------------------------------------------- #

def _esc(value):
    return html.escape("—" if value is None else str(value))


def _fmt(value, decimals=0):
    if value is None:
        return "—"
    if isinstance(value, bool):
        return "có" if value else "không"
    if isinstance(value, int):
        return f"{value:,}"
    return f"{value:,.{decimals}f}"


def _stat_cell(stats, decimals):
    if not stats:
        return "—"
    if stats["n"] == 1 or stats["std"] < 1e-12:
        return _fmt(stats["mean"], decimals)
    return f"{_fmt(stats['mean'], decimals)} ± {_fmt(stats['std'], decimals)}"


def _winner_class(winner):
    return {"CP-SAT": "win-cp", "GA": "win-ga"}.get(winner, "win-tie")


def _delta_cell(metric):
    if metric["delta_pct"] is None:
        return "—"
    value = metric["delta_pct"]
    tone = _winner_class(metric["winner"])
    sign = "+" if value >= 0 else ""
    return f'<span class="{tone}">{sign}{value:.1f}%</span>'


def _bar_chart(metric, report):
    """Hai thanh ngang cho mỗi seed (CP-SAT xanh lục, GA xanh dương)."""
    key = metric["key"]
    rows = []
    pairs = [report["aggregate"]["by_seed"][s] for s in report["aggregate"]["seeds"]]
    values = []
    for pair in pairs:
        for algorithm in ("CP-SAT", "GA"):
            value = _numeric(pair.get(algorithm, {}).get(key))
            if value is not None:
                values.append(value)
    peak = max(values) if values else 0
    for seed in report["aggregate"]["seeds"]:
        pair = report["aggregate"]["by_seed"][seed]
        cells = [f'<th scope="row">{seed}</th>']
        for algorithm, tone in (("CP-SAT", "cp"), ("GA", "ga")):
            value = _numeric(pair.get(algorithm, {}).get(key))
            width = 0 if not peak or value is None else max(1.5, min(100.0, value / peak * 100.0))
            label = _fmt(value, metric["decimals"])
            cells.append(
                f'<td class="barcell"><div class="barlabel"><span>{algorithm}</span>'
                f'<span class="barnum">{label}</span></div>'
                f'<div class="track"><div class="fill {tone}" style="width:{width:.1f}%"></div></div></td>'
            )
        rows.append("<tr>" + "".join(cells) + "</tr>")

    hint = f'<p class="hint">{_esc(metric["hint"])}</p>' if metric.get("hint") else ""
    return f"""
    <div class="chart">
      <h3>{_esc(metric["label"])}</h3>
      {hint}
      <table class="bars">
        <thead><tr><th scope="col">Seed</th><th scope="col">CP-SAT</th><th scope="col">GA</th></tr></thead>
        <tbody>{''.join(rows)}</tbody>
      </table>
    </div>"""


def _spark(pair, width=300, height=118):
    """Biểu đồ nhỏ: diễn biến 50 thế hệ cuối của GA + mốc mục tiêu CP-SAT."""
    ga = pair.get("GA") or {}
    cp = pair.get("CP-SAT") or {}
    trace = [float(v) for v in (ga.get("trace") or []) if isinstance(v, (int, float))]
    cp_obj = _numeric(cp.get("objective"))

    pad_l, pad_r, pad_t, pad_b = 10, 12, 12, 20
    plot_w, plot_h = width - pad_l - pad_r, height - pad_t - pad_b

    if not trace:
        return ('<svg class="spark" viewBox="0 0 %d %d" role="img">'
                '<text x="10" y="%d" class="spark-empty">Không có dữ liệu hội tụ</text></svg>'
                % (width, height, height // 2))

    values = list(trace) + ([cp_obj] if cp_obj is not None else [])
    lo, hi = min(values), max(values)
    if hi - lo < 1e-9:
        lo, hi = lo - 1, hi + 1

    def x(index):
        return pad_l + (plot_w * index / max(1, len(trace) - 1))

    def y(value):
        return pad_t + plot_h * (1 - (value - lo) / (hi - lo))

    points = " ".join(f"{x(i):.1f},{y(v):.1f}" for i, v in enumerate(trace))
    last_x, last_y = x(len(trace) - 1), y(trace[-1])

    cp_line = ""
    if cp_obj is not None:
        cp_y = y(cp_obj)
        cp_line = (f'<line x1="{pad_l}" y1="{cp_y:.1f}" x2="{width - pad_r}" y2="{cp_y:.1f}" '
                   f'class="spark-cp" />'
                   f'<text x="{width - pad_r - 2}" y="{cp_y - 4:.1f}" text-anchor="end" '
                   f'class="spark-label">CP-SAT {_fmt(cp_obj, 0)}</text>')

    return f"""
    <svg class="spark" viewBox="0 0 {width} {height}" role="img"
         aria-label="Diễn biến GA seed {pair.get('GA', {}).get('seed', '')}">
      <line x1="{pad_l}" y1="{pad_t + plot_h}" x2="{width - pad_r}" y2="{pad_t + plot_h}" class="spark-axis" />
      {cp_line}
      <polyline points="{points}" class="spark-ga" />
      <circle cx="{last_x:.1f}" cy="{last_y:.1f}" r="3.2" class="spark-dot" />
      <text x="{pad_l}" y="{height - 5}" class="spark-label">đầu</text>
      <text x="{width - pad_r}" y="{height - 5}" text-anchor="end" class="spark-label">
        {len(trace)} thế hệ cuối
      </text>
    </svg>"""


def _conclusion(report):
    agg = report["aggregate"]
    n = agg["n"]
    verdicts = agg["verdicts"]
    objective = next((m for m in agg["metrics"] if m["key"] == "cost"), None)
    wall = next((m for m in agg["metrics"] if m["key"] == "wall_time"), None)

    parts = [
        f"CP-SAT thắng {verdicts['CP-SAT']}/{n} seed, GA thắng {verdicts['GA']}/{n}, "
        f"hòa {verdicts['hòa']}/{n} (xét ít chỗ chưa xếp → ít vi phạm → chi phí chung thấp)."
    ]
    if objective and objective["cp"] and objective["ga"]:
        diff = objective["delta_pct"]
        if diff is None:
            parts.append("Chi phí chung trung bình: "
                         f"CP-SAT {_fmt(objective['cp']['mean'], 2)}, "
                         f"GA {_fmt(objective['ga']['mean'], 2)}.")
        else:
            better = "thấp hơn" if diff < 0 else "cao hơn"
            parts.append(
                f"Chi phí chung trung bình của GA {better} {abs(diff):.1f}% so với CP-SAT "
                f"({_fmt(objective['ga']['mean'], 2)} so với {_fmt(objective['cp']['mean'], 2)})."
            )
    if wall and wall["cp"] and wall["ga"]:
        parts.append(
            f"Thời gian tường trung bình: CP-SAT {_fmt(wall['cp']['mean'], 2)}s, "
            f"GA {_fmt(wall['ga']['mean'], 2)}s."
        )
    parts.append(
        f"CP-SAT chứng minh tối ưu ở {agg['statuses']['CP-SAT'].get('OPTIMAL', 0)}/{n} lần; "
        "GA không có cận tin cậy nên không bao giờ chứng minh được tối ưu."
    )
    perf = agg.get("performance") or {}
    cp_score = (perf.get("cp") or {}).get("score")
    ga_score = (perf.get("ga") or {}).get("score")
    if cp_score is not None and ga_score is not None:
        parts.append(
            f"Điểm hiệu suất tổng hợp (0–100, cùng điều kiện và trọng số): "
            f"CP-SAT {cp_score:.1f}, GA {ga_score:.1f}."
        )
    parts.append(
        f"Tính khả thi: CP-SAT {agg['feasible']['CP-SAT']}/{n}, GA {agg['feasible']['GA']}/{n} lần "
        "không vi phạm ràng buộc cứng."
    )
    speedup = report["timing"]["speedup"]
    note = ("; bài toán nhỏ có thể < 1× vì khởi động tiến trình chiếm phần lớn"
            if speedup < 1.05 else "")
    parts.append(
        f"Chạy song song {report['timing']['jobs']} tiến trình: tổng thời gian bộ giải "
        f"{report['timing']['solver_wall_sum']:.1f}s, thời gian thực tế "
        f"{report['timing']['wall_total']:.1f}s (hệ số {speedup:.2f}×{note})."
    )
    return " ".join(parts)


CSS = """
:root{
  --ink-900:#0f172a;--ink-700:#334155;--ink-500:#64748b;--ink-300:#cbd5e1;
  --ink-100:#f1f5f9;--ink-50:#f8fafc;--emerald:#059669;--emerald-soft:#ecfdf5;
  --sky:#0284c7;--sky-soft:#f0f9ff;--amber:#b45309;--card:#ffffff;
}
*{box-sizing:border-box}
body{margin:0;background:var(--ink-50);color:var(--ink-900);
  font:14px/1.6 "Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif}
.wrap{max-width:1120px;margin:0 auto;padding:26px 20px 64px}
.hero{background:linear-gradient(135deg,#0f172a,#1e293b 52%,#0b3b2e);color:#fff;
  border-radius:18px;padding:26px 28px 22px;box-shadow:0 22px 46px -28px rgba(15,23,42,.75)}
.hero h1{margin:0 0 6px;font-size:23px;letter-spacing:-.01em}
.hero p{margin:0;color:#cbd5e1;font-size:13px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(172px,1fr));gap:10px;margin-top:18px}
.kpi{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.16);
  border-radius:12px;padding:11px 13px}
.kpi b{display:block;font-size:19px;font-variant-numeric:tabular-nums;margin-top:3px}
.kpi span{font-size:11px;color:#cbd5e1;text-transform:uppercase;letter-spacing:.05em}
.kpi .cp{color:#6ee7b7}.kpi .ga{color:#7dd3fc}
.card{background:var(--card);border:1px solid #e2e8f0;border-radius:14px;
  padding:18px 20px;margin:16px 0;box-shadow:0 14px 30px -26px rgba(15,23,42,.4)}
.card>h2{margin:0 0 4px;font-size:15.5px}
.card>h2+ .sub{margin:0 0 12px;color:var(--ink-500);font-size:12.5px}
h3{font-size:13px;margin:0 0 6px}
.hint{color:var(--ink-500);font-size:11.5px;margin:0 0 8px}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th,td{padding:7px 9px;border-bottom:1px solid #e8eef5;text-align:right;vertical-align:middle}
th:first-child,td:first-child{text-align:left}
thead th{background:var(--ink-100);font-size:10.5px;text-transform:uppercase;
  letter-spacing:.05em;color:var(--ink-500);font-weight:600}
tbody tr:last-child td{border-bottom:0}
tbody tr:hover{background:#fbfdff}
.num{font-variant-numeric:tabular-nums}
.win-cp{color:#047857;font-weight:700}
.win-ga{color:#0369a1;font-weight:700}
.win-tie{color:var(--ink-500)}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(330px,1fr));gap:14px}
.chart{border:1px solid #e8eef5;border-radius:12px;padding:12px 14px;background:#fff}
.bars td:first-child{width:52px;color:var(--ink-500)}
.bars td.barcell{width:calc(50% - 26px);padding:6px 8px}
.barcell .barlabel{display:flex;justify-content:space-between;font-size:11px;
  color:var(--ink-500);margin-bottom:3px}
.barnum{font-variant-numeric:tabular-nums;color:var(--ink-700);font-weight:600}
.track{height:9px;background:#eef2f7;border-radius:999px;overflow:hidden}
.fill{height:100%;border-radius:999px}
.fill.cp{background:linear-gradient(90deg,#34d399,#059669)}
.fill.ga{background:linear-gradient(90deg,#7dd3fc,#0284c7)}
.sparks{display:grid;grid-template-columns:repeat(auto-fill,minmax(268px,1fr));gap:12px}
.sparkbox{border:1px solid #e8eef5;border-radius:12px;padding:9px 10px;background:#fff}
.sparkbox h4{margin:0 0 4px;font-size:11.5px;color:var(--ink-500);font-weight:600}
.spark{width:100%;height:auto;display:block}
.spark-axis{stroke:#e2e8f0;stroke-width:1}
.spark-cp{stroke:#059669;stroke-width:1.4;stroke-dasharray:5 4}
.spark-ga{fill:none;stroke:#0284c7;stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.spark-dot{fill:#0284c7}
.spark-label{fill:#94a3b8;font-size:9px}
.spark-empty{fill:#94a3b8;font-size:10px}
details{border:1px solid #e8eef5;border-radius:12px;padding:0 12px 8px;margin:10px 0;background:#fff}
details summary{cursor:pointer;padding:10px 0 8px;font-weight:600;font-size:12.5px;
  list-style:none;display:flex;justify-content:space-between;gap:10px}
details summary::-webkit-details-marker{display:none}
details summary .tag{font-weight:500;color:var(--ink-500);font-size:11.5px}
.notes{color:var(--ink-700);font-size:12.5px}
.notes li{margin:5px 0}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px 18px;
  font-size:12px;color:var(--ink-700)}
.meta div{display:flex;justify-content:space-between;gap:12px;border-bottom:1px dashed #e8eef5;padding:4px 0}
.meta b{font-weight:600;color:var(--ink-900)}
.verdict{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.pill{padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:600;border:1px solid transparent}
.pill.cp{background:var(--emerald-soft);color:#047857;border-color:#a7f3d0}
.pill.ga{background:var(--sky-soft);color:#0369a1;border-color:#bae6fd}
.pill.tie{background:var(--ink-100);color:var(--ink-500);border-color:#e2e8f0}
footer{margin-top:26px;color:var(--ink-500);font-size:11.5px;text-align:center}
@media print{
  body{background:#fff}
  .wrap{max-width:none;padding:0}
  .hero{box-shadow:none;border-radius:0}
  .card{box-shadow:none;break-inside:avoid}
  .charts,.sparks{grid-template-columns:1fr 1fr}
  details{break-inside:avoid}
}
"""


def render_html(report, title="So sánh CP-SAT và GA"):
    agg = report["aggregate"]
    inst = report["instance"]
    params = report["params"]
    seeds = agg["seeds"]
    n = agg["n"]

    objective = next((m for m in agg["metrics"] if m["key"] == "cost"), None)
    wall = next((m for m in agg["metrics"] if m["key"] == "wall_time"), None)

    def metric_pair(metric, decimals=2):
        if not metric or not metric["cp"] or not metric["ga"]:
            return "—", "—"
        return (_fmt(metric["cp"]["mean"], decimals), _fmt(metric["ga"]["mean"], decimals))

    cp_obj, ga_obj = metric_pair(objective)
    cp_wall, ga_wall = metric_pair(wall)
    perf = agg.get("performance") or {"cp": {}, "ga": {}, "wins": {}}

    kpis = [
        ("Số seed", str(n), ""),
        ("CP-SAT thắng", f"{agg['verdicts']['CP-SAT']}/{n}", "cp"),
        ("GA thắng", f"{agg['verdicts']['GA']}/{n}", "ga"),
        ("Điểm tổng hợp · CP-SAT", _fmt(perf["cp"].get("score"), 1), "cp"),
        ("Điểm tổng hợp · GA", _fmt(perf["ga"].get("score"), 1), "ga"),
        ("Chi phí TB · CP-SAT", cp_obj, "cp"),
        ("Chi phí TB · GA", ga_obj, "ga"),
        ("Thời gian TB · CP-SAT", f"{cp_wall}s", "cp"),
        ("Thời gian TB · GA", f"{ga_wall}s", "ga"),
        ("Hệ số chạy song song", f"{report['timing']['speedup']:.2f}×", ""),
    ]
    kpi_html = "".join(
        f'<div class="kpi"><span>{_esc(label)}</span><b class="{tone}">{_esc(value)}</b></div>'
        for label, value, tone in kpis
    )

    # Bảng thống kê tổng hợp
    agg_rows = []
    for metric in agg["metrics"]:
        wins = metric["wins"]
        if metric["direction"] is None:
            wins_text = "—"
        else:
            wins_text = f"{wins['CP-SAT']} / {wins['GA']} / {wins['hòa']}"
        agg_rows.append(
            "<tr>"
            f'<td><b>{_esc(metric["label"])}</b>'
            + (f'<div class="hint">{_esc(metric["hint"])}</div>' if metric.get("hint") else "")
            + "</td>"
            f'<td class="num">{_stat_cell(metric["cp"], metric["decimals"])}</td>'
            f'<td class="num">{_stat_cell(metric["ga"], metric["decimals"])}</td>'
            f'<td class="{_winner_class(metric["winner"])}">{_esc(metric["winner"])}</td>'
            f'<td class="num">{_delta_cell(metric)}</td>'
            f'<td class="num">{wins_text}</td>'
            "</tr>"
        )

    # Bảng điểm hiệu suất tổng hợp
    perf_rows = []
    for name, weight in PERFORMANCE_WEIGHTS.items():
        cp_value = perf["cp"].get("components", {}).get(name)
        ga_value = perf["ga"].get("components", {}).get(name)
        winner = _better(cp_value, ga_value, "higher")
        perf_rows.append(
            f'<tr><td>{_esc(PERFORMANCE_LABELS.get(name, name))} '
            f'<span class="sub">({weight:.0%})</span></td>'
            f'<td class="num">{_fmt(cp_value, 1)}</td>'
            f'<td class="num">{_fmt(ga_value, 1)}</td>'
            f'<td class="{_winner_class(winner)}">{_esc(winner)}</td></tr>'
        )
    cp_score = perf["cp"].get("score")
    ga_score = perf["ga"].get("score")
    score_winner = _better(cp_score, ga_score, "higher")
    perf_rows.append(
        f'<tr><td><strong>Điểm tổng hợp</strong></td>'
        f'<td class="num"><strong>{_fmt(cp_score, 1)}</strong></td>'
        f'<td class="num"><strong>{_fmt(ga_score, 1)}</strong></td>'
        f'<td class="{_winner_class(score_winner)}"><strong>{_esc(score_winner)}</strong></td></tr>'
    )
    perf_wins = perf.get("wins") or {}

    # Bảng vi phạm
    violation_rows = []
    for name, label in VIOLATION_LABELS.items():
        cp_count = agg["violations"]["CP-SAT"].get(name, 0)
        ga_count = agg["violations"]["GA"].get(name, 0)
        winner = _better(cp_count, ga_count, "lower")
        violation_rows.append(
            f'<tr><td>{_esc(label)}</td><td class="num">{cp_count:,}</td>'
            f'<td class="num">{ga_count:,}</td>'
            f'<td class="{_winner_class(winner)}">{_esc(winner)}</td></tr>'
        )
    total_cp = sum(agg["violations"]["CP-SAT"].values())
    total_ga = sum(agg["violations"]["GA"].values())
    violation_rows.append(
        f'<tr><td><b>Tổng</b></td><td class="num"><b>{total_cp:,}</b></td>'
        f'<td class="num"><b>{total_ga:,}</b></td>'
        f'<td class="{_winner_class(_better(total_cp, total_ga, "lower"))}">'
        f'{_esc(_better(total_cp, total_ga, "lower"))}</td></tr>'
    )

    # Bảng chi tiết từng seed
    seed_blocks = []
    for seed in seeds:
        pair = agg["by_seed"][seed]
        cp, ga = pair.get("CP-SAT") or {}, pair.get("GA") or {}
        verdict = "—"
        if cp and ga:
            a, b = _rank(cp), _rank(ga)
            verdict = "CP-SAT" if a < b else "GA" if b < a else "hòa"

        rows = []
        for metric in agg["metrics"]:
            key = metric["key"]
            values = []
            for row in (cp, ga):
                values.append(row.get(key))
            winner = _better(_numeric(values[0]), _numeric(values[1]), metric["direction"])
            rows.append(
                f'<tr><td>{_esc(metric["label"])}</td>'
                f'<td class="num">{_fmt(_numeric(values[0]), metric["decimals"])}</td>'
                f'<td class="num">{_fmt(_numeric(values[1]), metric["decimals"])}</td>'
                f'<td class="{_winner_class(winner)}">{_esc(winner)}</td></tr>'
            )

        extra = [
            ("Trạng thái", cp.get("status"), ga.get("status"), None),
            ("Cận tốt nhất", cp.get("best_bound"), ga.get("best_bound"), None),
            ("Học phần / tổng", f"{cp.get('subjects_scheduled')}/{cp.get('subjects_total')}",
             f"{ga.get('subjects_scheduled')}/{ga.get('subjects_total')}", None),
            ("Học phần bị bỏ (part)", cp.get("unscheduled_subjects"),
             ga.get("unscheduled_subjects"), None),
            ("Phần được chia (CP-SAT)", cp.get("parts"), ga.get("parts"), None),
            ("Quần thể / thế hệ (GA)", cp.get("population"), ga.get("population"), None),
            ("Khả thi (không vi phạm)", cp.get("feasible"), ga.get("feasible"), None),
        ]
        for label, cp_value, ga_value, _ in extra:
            rows.append(
                f'<tr><td>{_esc(label)}</td>'
                f'<td class="num">{_esc(_fmt(cp_value, 2) if isinstance(cp_value, (int, float))
                                     else _esc(cp_value))}</td>'
                f'<td class="num">{_esc(_fmt(ga_value, 2) if isinstance(ga_value, (int, float))
                                     else _esc(ga_value))}</td>'
                f'<td class="win-tie">—</td></tr>'
            )

        seed_blocks.append(f"""
        <details>
          <summary><span>Seed {seed}</span>
            <span class="tag">Kết luận: {_esc(verdict)}</span></summary>
          <table>
            <thead><tr><th>Chỉ số</th><th>CP-SAT</th><th>GA</th><th>Tốt hơn</th></tr></thead>
            <tbody>{''.join(rows)}</tbody>
          </table>
        </details>""")

    charts = "".join(
        _bar_chart(metric, report)
        for metric in agg["metrics"] if metric["key"] in CHART_KEYS
    )

    sparks = []
    for seed in seeds:
        pair = agg["by_seed"][seed]
        ga = pair.get("GA") or {}
        sparks.append(
            f'<div class="sparkbox"><h4>Seed {seed} · {ga.get("generations") or 0} thế hệ · '
            f'mục tiêu GA {_fmt(ga.get("objective"), 2)}</h4>{_spark(pair)}</div>'
        )

    statuses = "; ".join(
        f"{algorithm}: "
        + ", ".join(f"{name} ×{count}" for name, count in sorted(counts.items()))
        for algorithm, counts in agg["statuses"].items()
        if counts
    )

    provenance = report.get("provenance") or {}
    meta_rows = [
        ("Nguồn dữ liệu", _esc(report["source"])),
        ("Sinh lúc", _esc(report["generated_at"])),
        ("Sinh viên", f"{inst.get('students', 0):,}"),
        ("Học phần", f"{inst.get('subjects', 0):,}"),
        ("Phòng hoạt động", f"{inst.get('rooms', 0):,}"),
        ("Khung giờ", f"{inst.get('slots', 0):,}"),
        ("Lượt đăng ký", f"{inst.get('enrollments', 0):,}"),
        ("Ghế-khung khả dụng", f"{inst.get('seats', 0):,}"),
        ("Seed", ", ".join(str(s) for s in seeds)),
        ("Hàm mục tiêu", f"alpha={_fmt(params.get('alpha'), 2)} · beta={_fmt(params.get('beta'), 2)} · "
                         f"gamma={_fmt(params.get('gamma'), 2)} · phạt bỏ={_fmt(params.get('skipPenalty'), 0)}"),
        ("Giới hạn thời gian", f"CP-SAT {_fmt(params.get('timeLimit'), 1)}s · "
                               f"GA {_fmt(params.get('gaTimeLimit'), 1)}s"),
        ("GA", f"population={_fmt(params.get('gaPopulation'), 0)}"),
        ("CP-SAT workers", f"{params.get('workers')} · jobs={report['timing']['jobs']}"),
        ("Trạng thái bộ giải", _esc(statuses)),
    ]
    if provenance.get("python"):
        meta_rows.append(("Python", _esc(provenance["python"])))
    if provenance.get("git"):
        meta_rows.append(("Git", _esc(provenance["git"])))

    meta_html = "".join(
        f"<div><span>{_esc(label)}</span><b>{value}</b></div>" for label, value in meta_rows
    )

    title_full = f'{title} — {inst.get("students", 0):,} sinh viên · {n} seed'

    return f"""<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{_esc(title_full)}</title>
<style>{CSS}</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <h1>{_esc(title)}</h1>
    <p>Đối chứng trên cùng một dữ liệu, cùng hàm mục tiêu và cùng ràng buộc · báo cáo tự sinh</p>
    <div class="kpis">{kpi_html}</div>
  </header>

  <section class="card">
    <h2>Kết luận tự động</h2>
    <p class="notes">{_esc(_conclusion(report))}</p>
    <div class="verdict">
      <span class="pill cp">CP-SAT thắng {agg['verdicts']['CP-SAT']}/{n}</span>
      <span class="pill ga">GA thắng {agg['verdicts']['GA']}/{n}</span>
      <span class="pill tie">Hòa {agg['verdicts']['hòa']}/{n}</span>
      <span class="pill cp">CP-SAT khả thi {agg['feasible']['CP-SAT']}/{n}</span>
      <span class="pill ga">GA khả thi {agg['feasible']['GA']}/{n}</span>
    </div>
  </section>

  <section class="card">
    <h2>Điểm hiệu suất tổng hợp (0–100)</h2>
    <p class="sub">Cùng dữ liệu, cùng seed và cùng giới hạn thời gian. Mỗi tiêu chí chuẩn hoá
      theo cặp: bên tốt hơn được 100, bên còn lại theo tỉ lệ. Trọng số: độ phủ 35% ·
      vi phạm 30% · chất lượng lịch 25% · tốc độ 10%.</p>
    <table>
      <thead><tr><th>Tiêu chí</th><th>CP-SAT</th><th>GA</th><th>Tốt hơn</th></tr></thead>
      <tbody>{''.join(perf_rows)}</tbody>
    </table>
    <p class="sub">Thắng theo điểm tổng hợp: CP-SAT {perf_wins.get('CP-SAT', 0)} · GA
      {perf_wins.get('GA', 0)} · Hòa {perf_wins.get('Hòa', 0)} trên {n} seed.</p>
  </section>

  <section class="card">
    <h2>Thông số phép đo</h2>
    <p class="sub">Mọi con số dưới đây tính trên đúng tập dữ liệu và tham số này.</p>
    <div class="meta">{meta_html}</div>
  </section>

  <section class="card">
    <h2>Thống kê qua {n} seed</h2>
    <p class="sub">Trung bình ± độ lệch chuẩn. “Thắng seed” = số seed bên đó tốt hơn
      (CP-SAT / GA / hòa). Δ là chênh lệch trung bình của GA so với CP-SAT.</p>
    <table>
      <thead><tr>
        <th>Chỉ số</th><th>CP-SAT</th><th>GA</th><th>Tốt hơn</th><th>Δ GA vs CP-SAT</th>
        <th>Thắng seed</th>
      </tr></thead>
      <tbody>{''.join(agg_rows)}</tbody>
    </table>
  </section>

  <section class="card">
    <h2>So sánh theo từng seed</h2>
    <div class="charts">{charts}</div>
  </section>

  <section class="card">
    <h2>Vi phạm ràng buộc cứng (tổng qua {n} seed)</h2>
    <p class="sub">Kiểm tra độc lập bằng <code>validator.py</code> trên lời giải thực tế,
      không tin vào báo cáo của bộ giải.</p>
    <table>
      <thead><tr><th>Nhóm vi phạm</th><th>CP-SAT</th><th>GA</th><th>Tốt hơn</th></tr></thead>
      <tbody>{''.join(violation_rows)}</tbody>
    </table>
  </section>

  <details>
    <summary>Diễn biến hội tụ của GA</summary>
    <p class="sub">Đường xanh: chi phí tốt nhất trong 50 thế hệ cuối (GA chỉ lưu 50 điểm gần nhất).
      Đường đứt nét: mục tiêu CP-SAT cùng seed để đối chiếu.</p>
    <div class="sparks">{''.join(sparks)}</div>
  </details>

  <section class="card">
    <h2>Chi tiết từng lần chạy</h2>
    <p class="sub">Bảng đầy đủ mọi chỉ số đo được, kể cả chỉ số chỉ để tham khảo (không xếp thắng thua).</p>
    {''.join(seed_blocks)}
  </section>

  <details>
    <summary>Phương pháp</summary>
    <ul class="notes">
      <li>Hai bộ giải nhận <b>cùng một instance</b> đã dựng từ một lần đọc DB / một lần sinh dữ liệu;
        không bộ giải nào được chỉnh sửa logic.</li>
      <li>Thắng thua xét theo thứ tự ưu tiên <b>lexicographic</b>: ít chỗ chưa xếp → ít vi phạm
        ràng buộc cứng → hàm mục tiêu thấp hơn. Vì khi còn chỗ bị bỏ, phạt bỏ chỗ (mặc định 1000)
        chi phối hàm mục tiêu nên so mục tiêu đơn thuần dễ gây hiểu nhầm.</li>
      <li>Mọi chỉ số chất lượng (vượt 2 môn/ngày, nghỉ ngắn, ca phòng, ...) được tính lại bởi
        <code>validator.py</code> / <code>timetable_metrics.py</code> từ lời giải đầu ra.</li>
      <li>CP-SAT chạy với giới hạn thời gian tường; GA dừng theo hạn thời gian của vòng tiến hoá.
        Chạy <code>jobs &gt; 2</code> sẽ chia sẻ CPU giữa các tiến trình, nên chất lượng tại cùng
        giới hạn thời gian có thể thấp hơn chạy đơn lẻ — hệ số tăng tốc ở trên là thời gian thuần.</li>
      <li>Gap chỉ có nghĩa với CP-SAT (khi <code>status=OPTIMAL</code> thì gap = 0 và lời giải
        được chứng minh tối ưu). GA không có cận nên không bao giờ chứng minh được tối ưu.</li>
    </ul>
  </details>

  <footer>Báo cáo sinh tự động từ <code>src/algo/comparison_report.py</code> —
    không ghi gì vào cơ sở dữ liệu.</footer>
</div>
</body>
</html>
"""
