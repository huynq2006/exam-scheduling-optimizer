"use client";

import { useMemo } from "react";
import { Building2, CalendarX2, MonitorCog, Package } from "lucide-react";
import { useApp } from "@/lib/store";
import { useStudentSchedule } from "@/lib/student";
import { softwarePlain } from "@/lib/labels";
import type { StudentExam } from "@/lib/types";
import { StudentExamList } from "@/components/student-exam-list";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
} from "@/components/ui";

interface RoomGroup {
  maPhong: string;
  tenPhong: string;
  toaNha: string;
  tang: number;
  sucChua: number;
  heDieuHanh: string;
  phanMem: string[];
  exams: StudentExam[];
}

export default function MyRoomsPage() {
  const { user } = useApp();
  const { data, loading, error, reload } = useStudentSchedule(user?.maSv);

  const groups = useMemo<RoomGroup[]>(() => {
    const exams = data?.exams ?? [];
    const map = new Map<string, RoomGroup>();

    for (const e of exams) {
      let g = map.get(e.maPhong);
      if (!g) {
        g = {
          maPhong: e.maPhong,
          tenPhong: e.tenPhong,
          toaNha: e.toaNha,
          tang: e.tang,
          sucChua: e.sucChua,
          heDieuHanh: e.heDieuHanh,
          phanMem: e.phanMemPhong,
          exams: [],
        };
        map.set(e.maPhong, g);
      }
      g.exams.push(e);
    }

    return Array.from(map.values())
      .map((g) => ({
        ...g,
        exams: g.exams.sort(
          (a, b) => a.ngayThi.localeCompare(b.ngayThi) || a.gioBd.localeCompare(b.gioBd),
        ),
      }))
      .sort((a, b) => a.maPhong.localeCompare(b.maPhong));
  }, [data]);

  if (loading) {
    return (
      <>
        <PageHeader eyebrow="Tra cứu" title="Phòng thi của tôi" desc="Đang tải danh sách phòng…" />
        <Card>
          <p className="py-10 text-center text-[13px] text-ink-500">Đang tải…</p>
        </Card>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHeader eyebrow="Tra cứu" title="Phòng thi của tôi" desc="Không đọc được dữ liệu." />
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

  if (!groups.length) {
    return (
      <>
        <PageHeader
          eyebrow="Tra cứu"
          title="Phòng thi của tôi"
          desc={data ? `${data.student.hoTen} · Lớp ${data.student.lop}` : undefined}
        />
        <Card>
          <EmptyState
            title="Chưa có phòng thi nào"
            desc="Phòng thi sẽ hiện ở đây khi lịch thi của bạn được công bố."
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
        title="Phòng thi của tôi"
        desc="Xem địa điểm và chỗ ngồi của từng môn thi."
      />

      <div className="space-y-4">
        {groups.map((g) => (
          <Card key={g.maPhong} padded={false}>
            <div className="flex flex-wrap items-start justify-between gap-3 p-5 pb-3">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-50 text-accent-600">
                  <MonitorCog className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-[15px] font-semibold tracking-tight text-ink-900">
                    {g.maPhong}
                    <span className="ml-2 text-[12.5px] font-normal text-ink-400">{g.tenPhong}</span>
                  </h2>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-500">
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="h-3.5 w-3.5 text-ink-300" />
                      Nhà {g.toaNha}, tầng {g.tang}
                    </span>
                    <span>{g.sucChua} chỗ thi</span>
                    <span>{g.heDieuHanh}</span>
                  </p>
                </div>
              </div>
              <Badge tone="neutral">{g.exams.length} ca thi</Badge>
            </div>

            <div className="border-y border-ink-100">
              <StudentExamList exams={g.exams} showRoom={false} />
            </div>
            {g.exams[0].hinhThuc !== "Paper" && <p className="flex items-start gap-1.5 px-4 py-3 text-xs leading-relaxed text-ink-500 sm:px-5">
              <Package className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" />
              <span>Phần mềm: {softwarePlain(g.phanMem)}</span>
            </p>}
          </Card>
        ))}
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Trước khi vào thi"
          desc="Kiểm tra mã phòng và ngồi đúng số ghế hoặc số máy ghi trên lịch."
        />
      </Card>
    </>
  );
}
