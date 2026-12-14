"""Render báo cáo so sánh CP-SAT/GA thành HTML từ JSON trên stdin.

Dùng cho nút "Xuất báo cáo HTML" ở trang Đối chứng thuật toán: route Next.js gửi
các dòng kết quả đang hiển thị xuống, script dùng chung `comparison_report.render_html`
để bảo đảm báo cáo tải về giống hệt báo cáo sinh từ CLI.

    python scripts/render_report.py < report.json > report.html
"""

import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "src", "algo"))

from comparison_report import aggregate, render_html  # noqa: E402


def main():
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass

    try:
        report = json.load(sys.stdin)
    except json.JSONDecodeError as exc:
        print(f"JSON đầu vào không hợp lệ: {exc}", file=sys.stderr)
        return 2

    if not isinstance(report, dict):
        print("JSON đầu vào phải là một object.", file=sys.stderr)
        return 2

    # Client gửi các dòng kết quả thô; phần thống kê do module dựng lại.
    if "aggregate" not in report:
        # Kết quả cũ có thể thiếu cost/coverage_pct: tính lại để biểu đồ không trắng.
        params = report.get("params") or {}
        enrollments = (report.get("instance") or {}).get("enrollments") or 0
        for row in report.get("results") or []:
            if row.get("cost") is None:
                row["cost"] = (
                    float(params.get("alpha", 0)) * float(row.get("daily_excess") or 0)
                    + float(params.get("beta", 0)) * float(row.get("short_rest") or 0)
                    + float(params.get("gamma", 0)) * float(row.get("room_sessions") or 0)
                    + float(params.get("skipPenalty", 0)) * float(row.get("unscheduled") or 0)
                )
            if row.get("coverage_pct") is None and enrollments:
                row["coverage_pct"] = 100.0 * float(row.get("registrations") or 0) / enrollments
        report["aggregate"] = aggregate(report.get("results") or [])

    sys.stdout.write(render_html(report, title=report.get("title") or "So sánh CP-SAT và GA"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
