"use client";
import { PAGE_TITLES } from "@/lib/page-titles";

import { useMemo } from "react";
import { CalendarClock, CalendarX2, Clock, MapPin } from "lucide-react";
import { useApp } from "@/lib/store";
import { useStudentSchedule } from "@/lib/student";
import { formatDate } from "@/lib/utils";
import { caWithTime, seatLabel } from "@/lib/labels";
import { StudentExamStatus } from "@/components/status-ui";
import { downloadCalendar } from "@/lib/calendar";
import { StudentExamList } from "@/components/student-exam-list";
import { Badge, Button, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";

/** "2026-11-16" so với hôm nay, theo giờ máy người dùng. */
function daysUntil(iso: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${iso}T00:00:00`);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

export default function MyExamsPage() {
  const { user } = useApp();
  const { data, loading, error, reload } = useStudentSchedule(user?.maSv);

  const exams = useMemo(
    () =>
      [...(data?.exams ?? [])].sort(
        (a, b) => a.ngayThi.localeCompare(b.ngayThi) || a.gioBd.localeCompare(b.gioBd),
      ),
    [data?.exams],
  );
  const pending = exams.filter((exam) => exam.needsReview);
  const next = exams.find((exam) => !exam.needsReview && Date.parse(exam.ngayThi + "T" + exam.gioKt + "+07:00") > Date.now());

  if (loading) {
    return (
      <>
        <PageHeader eyebrow="Tra cứu" title={PAGE_TITLES["my-exams"]} desc="Đang tải lịch thi…" />
        <Card>
          <p className="py-10 text-center text-[13px] text-ink-500">Đang tải…</p>
        </Card>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHeader eyebrow="Tra cứu" title={PAGE_TITLES["my-exams"]} desc="Không đọc được lịch thi." />
        <Card>
          <div className="py-8 text-center">
            <p className="text-[13px] font-medium text-rose-700">Không kết nối được cơ sở dữ liệu</p>
            <p className="mx-auto mt-2 max-w-lg text-[12.5px] leading-relaxed text-ink-500">{error}</p>
            <Button variant="secondary" size="sm" className="mt-4" onClick={reload}>
              Thử lại
            </Button>
          </div>
        </Card>
      </>
    );
  }

  if (!exams.length) {
    return (
      <>
        <PageHeader
          eyebrow="Tra cứu"
          title={PAGE_TITLES["my-exams"]}
          desc={data ? `${data.student.hoTen} · Lớp ${data.student.lop}` : undefined}
        />
        <Card>
          <EmptyState
            title="Chưa có lịch thi nào được công bố"
            desc="Nếu đã đăng ký môn, bạn có thể kiểm tra lại sau khi Phòng Đào tạo công bố lịch."
            icon={<CalendarX2 className="h-6 w-6" />}
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Tra cứu"
        title={PAGE_TITLES["my-exams"]}
        action={!pending.length && (
          <button className="primary-link" onClick={() => downloadCalendar(exams)}>
            Tải lịch về máy (.ics)
          </button>
        )}
        desc={
          data
            ? `${data.student.hoTen} · ${data.student.maSv} · Lớp ${data.student.lop} · ${data.student.khoa}`
            : undefined
        }
      />

      {pending.length > 0 && (
        <div role="alert" className="mb-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold">Cần xác nhận lại lịch thi của {pending.map((e) => e.maMon).join(", ")}.</p>
          <p>Hãy liên hệ Phòng Đào tạo trước khi đi thi. Bạn có thể tải lại tệp lịch khi các ca này đã được xác nhận.</p>
          <button className="mt-2 underline" onClick={reload}>Kiểm tra lại lịch</button>
        </div>
      )}

      {next && (
        <Card className="mb-4 border-accent-200 bg-accent-50/40">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xs font-medium text-accent-700">Ca thi kế tiếp</h2>
              <p className="mt-1 text-lg font-semibold text-ink-900">{next.tenMon}</p>
            </div>
            <Badge tone="info">
              {daysUntil(next.ngayThi) === 0 ? "Hôm nay" : `Còn ${daysUntil(next.ngayThi)} ngày`}
            </Badge>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-ink-700">
            <span className="inline-flex items-center gap-2">
              <Clock className="h-4 w-4 shrink-0 text-ink-500" />
              {formatDate(next.ngayThi)} · {caWithTime(next.caThi, next.gioBd, next.gioKt)}
            </span>
            <span className="inline-flex items-center gap-2">
              <MapPin className="h-4 w-4 shrink-0 text-ink-500" />
              {next.maPhong}, {seatLabel(next.hinhThuc, next.soMay)} · Nhà {next.toaNha}, tầng {next.tang}
            </span>
          </div>
          <StudentExamStatus trangThai={next.trangThai} lyDo={next.lyDo} />
          <p className="mt-2 text-xs text-ink-500">
            {next.trangThai
              ? "Liên hệ Phòng Đào tạo để kiểm tra điều kiện dự thi."
              : "Mang theo thẻ sinh viên khi đến phòng thi."}
          </p>
        </Card>
      )}

      <Card padded={false}>
        <div className="border-b border-ink-100 px-4 py-3 sm:px-5">
          <CardHeader
            title={next || pending.length ? "Lịch thi theo ngày" : "Các ca thi đã kết thúc"}
            action={<Badge tone="neutral">{exams.length} ca thi</Badge>}
          />
        </div>
        <StudentExamList exams={exams} />
      </Card>

      <Card className="mt-4">
        <div className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-ink-500">
          <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-ink-300" />
          <span>Nếu thấy trùng giờ hoặc sai phòng, báo ngay cho Phòng Đào tạo trước ngày thi.</span>
        </div>
      </Card>
    </>
  );
}
