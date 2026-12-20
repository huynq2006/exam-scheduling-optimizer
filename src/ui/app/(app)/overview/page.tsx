"use client";
import { PublishedWarning } from "@/components/published-warning";
import { PAGE_TITLES } from "@/lib/page-titles";
import Link from "next/link";
import { usePlans } from "@/lib/use-plans";
import { useDataset } from "@/lib/dataset";
import { useApp } from "@/lib/store";
import { checkExams } from "@/lib/check-exams";
import { sameSlotForSubjects } from "@/lib/solver-params";
import { formatDate, weekdayOf } from "@/lib/utils";
import { Badge, Button, Card, CardHeader, PageHeader, Stat } from "@/components/ui";
import { BookOpen, CalendarDays, DoorOpen, Users } from "lucide-react";

export default function Overview() {
  const data = useDataset();
  const { params } = useApp();
  const { published, drafts, error, loading, refresh } = usePlans();
  if (data.loading || loading) return <p>Đang tải tổng quan…</p>;
  if (data.error || error)
    return (
      <Button
        onClick={() => {
          data.reload();
          refresh();
        }}
      >
        Không đọc được dữ liệu. Thử lại
      </Button>
    );
  const { errors, issues, warnings, blocked } = checkExams(
    data,
    sameSlotForSubjects(data.subjects, params.sameSlot),
  );
  const next = drafts.some((d) => Number(d.base) === (published?.maPa ?? 0))
    ? ["/review", "Duyệt và công bố lịch thi"]
    : published
      ? ["/published-schedule", "Xem lịch thi đã công bố"]
      : blocked
        ? ["/exam-data", "Xử lý dữ liệu"]
        : ["/schedule-run", "Lập lịch thi"];
  const days = [...new Set(data.slots.map((s) => s.ngayThi))].sort();
  const counts = new Map<number, number>();
  for (const r of published?.registrations ?? []) counts.set(r.maLich, (counts.get(r.maLich) ?? 0) + 1);
  const byDay = days.map((day) => {
    const slots = new Set(data.slots.filter((s) => s.ngayThi === day).map((s) => s.maKhung));
    const sessions = published?.sessions.filter((s) => slots.has(s.maKhung)) ?? [];
    return {
      day,
      rooms: new Set(sessions.map((s) => s.maPhong)).size,
      total: sessions.reduce((n, s) => n + (counts.get(s.maLich) ?? 0), 0),
    };
  });
  const peak = Math.max(1, ...byDay.map((d) => d.total));
  return (
    <>
      <PageHeader
        title={PAGE_TITLES["overview"]}
        desc={
          days.length
            ? formatDate(days[0]) +
              " – " +
              formatDate(days[days.length - 1]) +
              " · " +
              data.slots.length +
              " khung giờ"
            : "Chưa có khung giờ thi"
        }
        action={
          <Link className="primary-link" href={next[0]}>
            {next[1]}
          </Link>
        }
      />
      <PublishedWarning schedule={published} />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Stat
          label="Sinh viên đăng ký"
          value={new Set(data.enrollment.map((r) => r.maSv)).size}
          icon={<Users size={17} />}
        />
        <Stat label="Học phần" value={data.subjects.length} icon={<BookOpen size={17} />} />
        <Stat
          label="Phòng thi khả dụng"
          value={data.rooms.filter((r) => r.tinhTrang === "Working").length + " / " + data.rooms.length}
          icon={<DoorOpen size={17} />}
        />
        <Stat label="Lượt đăng ký" value={data.enrollment.length} icon={<CalendarDays size={17} />} />
      </div>
      <div className="grid lg:grid-cols-[1.5fr_1fr] gap-4 mt-4 items-start">
        <Card>
          <CardHeader
            title={published ? "Lịch thi đã công bố · Phương án #" + published.maPa : "Chưa công bố lịch thi"}
            desc={
              published
                ? published.registrations.length + " lượt thi · " + published.sessions.length + " lượt phòng"
                : "Tạo bản nháp và duyệt để sinh viên xem lịch."
            }
            action={
              published && next[0] !== "/published-schedule" ? (
                <Link className="text-sm text-accent-700" href="/published-schedule">
                  Mở lịch →
                </Link>
              ) : undefined
            }
          />
          {published && (
            <div className="space-y-4 mt-6">
              {byDay.map((d) => (
                <Link
                  key={d.day}
                  href={"/published-schedule?day=" + d.day}
                  className="block text-sm hover:text-accent-700"
                >
                  <div className="flex flex-wrap justify-between mb-2">
                    <strong className="font-medium">
                      {weekdayOf(d.day)} · {formatDate(d.day)}
                    </strong>
                    <span>
                      {d.total} lượt · {d.rooms} phòng →
                    </span>
                  </div>
                  <div className="bg-ink-100 h-2 rounded">
                    <div
                      className="rounded h-2 bg-accent-500"
                      style={{ width: (d.total / peak) * 100 + "%" }}
                    />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader
              title={PAGE_TITLES["exam-data"]}
              action={
                <Badge tone={blocked ? "danger" : warnings.length ? "warning" : "success"}>
                  {blocked ? "Cần xử lý" : "Có thể xếp lịch"}
                </Badge>
              }
            />
            <p className="my-3 text-sm">
              {errors.length + issues.length} lỗi · {warnings.length} cảnh báo
            </p>
            <Link href="/exam-data" className="text-sm text-accent-700 font-medium">
              {blocked || warnings.length ? "Xem lỗi và lưu ý →" : "Xem dữ liệu kỳ thi →"}
            </Link>
          </Card>
          <Card>
            <CardHeader title={"Phương án chờ duyệt (" + drafts.length + ")"} />
            {!drafts.length && <p className="text-sm text-ink-500 my-3">Chưa có lịch mới cần duyệt.</p>}
            {drafts.slice(0, 3).map((d) => (
              <div key={d.id} className="my-3 text-sm">
                #{d.id} · {d.title}
                <p className="text-xs text-ink-500">
                  {d.created} · {d.total} lượt
                </p>
              </div>
            ))}
            <Link
              className="text-sm text-accent-700 font-medium"
              href={drafts.length ? "/review" : blocked ? "/exam-data" : "/schedule-run"}
            >
              {drafts.length ? "Duyệt và công bố lịch thi →" : blocked ? "Xử lý dữ liệu →" : "Lập lịch thi →"}
            </Link>
          </Card>
        </div>
      </div>
    </>
  );
}
