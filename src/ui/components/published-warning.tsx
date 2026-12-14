import Link from "next/link";
import type { PublishedSchedule } from "@/lib/types";

export function PublishedWarning({ schedule }: { schedule?: PublishedSchedule | null }) {
  if (!schedule || (!schedule.inputsChanged && !schedule.issues.length)) return null;
  const affected = new Set(schedule.issues.map((issue) => issue.maLich)).size;
  return (
    <section role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 className="font-semibold">
        {affected
          ? `Lịch #${schedule.maPa} có ${affected} ca cần kiểm tra`
          : `Dữ liệu kỳ thi đã thay đổi sau khi công bố lịch #${schedule.maPa}`}
      </h2>
      {affected > 0 && (
        <ul className="my-2 max-h-40 list-disc overflow-auto pl-5">
          {schedule.issues.map((issue) => (
            <li key={issue.maLich + issue.reason}>
              {issue.maMon} · {issue.maPhong} · Mã ca {issue.maLich} · {issue.reason}
            </li>
          ))}
        </ul>
      )}
      <p>
        Lịch đã công bố vẫn được giữ nguyên. Hãy{" "}
        <Link href="/exam-data" className="underline">kiểm tra dữ liệu kỳ thi</Link>
        {" "}trước khi in danh sách. Nếu cần đổi lịch, hãy{" "}
        <Link href="/schedule-run" className="underline">lập phương án mới</Link> và duyệt lại.
      </p>
    </section>
  );
}
