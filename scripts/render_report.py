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
    for stream in (sys.stdout, sys.stderr):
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
        report["aggregate"] = aggregate(report.get("results") or [])

    sys.stdout.write(render_html(report, title=report.get("title") or "So sánh CP-SAT và GA"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
