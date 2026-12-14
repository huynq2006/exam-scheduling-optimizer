"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown, CheckCircle2, XCircle, MonitorX } from "lucide-react";
import { useDataset } from "@/lib/dataset";
import type { Enrollment, Room, Slot, Subject } from "@/lib/types";
import { cn, formatDate, isCompatible, slotMinutes, weekdayOf } from "@/lib/utils";
import { hinhThucPlain, roomStatusLabel, softwarePlain } from "@/lib/labels";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  PageHeader,
  Table,
  Tabs,
  selectClass,
} from "@/components/ui";

const TABS = [
  { id: "subjects", label: "Học phần" },
  { id: "rooms", label: "Phòng thi" },
  { id: "slots", label: "Ngày & ca thi" },
  { id: "enrollment", label: "Sĩ số học phần" },
  { id: "compat", label: "Phòng phù hợp" },
] as const;

type TabId = (typeof TABS)[number]["id"];

function useNumericSort<Key extends string>() {
  const [sort, setSort] = useState<{ key: Key; direction: "ascending" | "descending" } | null>(null);

  return {
    header(key: Key, label: string) {
      const direction = sort?.key === key ? sort.direction : undefined;
      const Icon = direction === "ascending" ? ArrowUp : direction === "descending" ? ArrowDown : ArrowUpDown;
      return (
        <th className="text-center" aria-sort={direction}>
          <button
            type="button"
            className="focus-ring inline-flex items-center gap-1 rounded px-1"
            onClick={() => setSort({ key, direction: direction === "ascending" ? "descending" : "ascending" })}
          >
            {label}
            <Icon aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </th>
      );
    },
    rows<Row>(items: Row[], value: (row: Row, key: Key) => number) {
      if (!sort) return items;
      const factor = sort.direction === "ascending" ? 1 : -1;
      return [...items].sort((a, b) => factor * (value(a, sort.key) - value(b, sort.key)));
    },
  };
}

export default function InputsPage() {
  const [tab, setTab] = useState<TabId>("subjects");

  useEffect(() => {
    function readTab() {
      const requested = new URLSearchParams(window.location.search).get("tab");
      setTab(TABS.find(({ id }) => id === requested)?.id ?? "subjects");
    }
    readTab();
    window.addEventListener("popstate", readTab);
    return () => window.removeEventListener("popstate", readTab);
  }, []);

  function changeTab(next: TabId) {
    if (next === tab) return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.pushState(null, "", url);
    setTab(next);
  }
  const { subjects: SUBJECTS, rooms: ROOMS, slots: SLOTS, studentCount: STUDENT_COUNT, enrollment: ENROLLMENT, loading, error, reload } = useDataset();

  const workingRooms = ROOMS.filter((r) => r.tinhTrang === "Working");
  const examDays = new Set(SLOTS.map((s) => s.ngayThi)).size;

  if (loading) {
    return (
      <>
        <PageHeader eyebrow="Chuẩn bị kỳ thi" title="Dữ liệu kỳ thi" desc="Đang tải dữ liệu…" />
        <Card>
          <p className="py-10 text-center text-[13px] text-ink-500">Đang tải dữ liệu…</p>
        </Card>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHeader eyebrow="Chuẩn bị kỳ thi" title="Dữ liệu kỳ thi" desc="Không đọc được dữ liệu." />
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

  return (
    <>
      <PageHeader
        eyebrow="Chuẩn bị kỳ thi"
        title="Dữ liệu kỳ thi"
        desc="Kiểm tra học phần, phòng thi, ca thi và sĩ số trước khi xếp lịch."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {[
          { label: "Học phần cần thi", value: `${SUBJECTS.length}`, hint: "Theo danh mục học phần" },
          { label: "Phòng dùng được", value: `${workingRooms.length}`, hint: `trên ${ROOMS.length} phòng` },
          { label: "Ngày thi", value: `${examDays}`, hint: `${SLOTS.length} khung giờ` },
          { label: "Lượt đăng ký môn", value: `${ENROLLMENT.length}`, hint: `${STUDENT_COUNT} sinh viên` },
        ].map((s) => (
          <div key={s.label} className="surface p-3.5">
            <p className="text-[11.5px] text-ink-500">{s.label}</p>
            <p className="mt-1 text-[19px] font-semibold tabular-nums text-ink-900">{s.value}</p>
            <p className="mt-0.5 text-[11px] text-ink-400">{s.hint}</p>
          </div>
        ))}
      </div>

      <Tabs
        className="mb-4"
        value={tab}
        onChange={changeTab}
        panelId="inputs-panel"
        items={TABS.map((t) => ({ id: t.id, label: t.label }))}
      />

      <div id="inputs-panel" role="tabpanel" aria-labelledby={`inputs-panel-tab-${tab}`}>
        {tab === "subjects" ? <SubjectsTab subjects={SUBJECTS} /> : null}
        {tab === "rooms" ? <RoomsTab rooms={ROOMS} /> : null}
        {tab === "slots" ? <SlotsTab slots={SLOTS} subjects={SUBJECTS} /> : null}
        {tab === "enrollment" ? (
          <EnrollmentTab
            subjects={SUBJECTS}
            rooms={ROOMS}
            enrollment={ENROLLMENT}
          />
        ) : null}
        {tab === "compat" ? <CompatTab subjects={SUBJECTS} rooms={ROOMS} /> : null}
      </div>
    </>
  );
}

function SubjectsTab({ subjects: SUBJECTS }: { subjects: Subject[] }) {
  const sort = useNumericSort<"duration">();
  return (
    <Card padded={false}>
      <div className="p-5 pb-4">
        <CardHeader
          title={`${SUBJECTS.length} học phần phải thi`}
          desc="Cột thời lượng là số phút thi của mỗi học phần."
        />
      </div>
      <Table>
        <thead>
          <tr>
            <th>Mã</th>
            <th>Học phần</th>
            <th className="text-center">Tín chỉ</th>
            {sort.header("duration", "Thời lượng thi")}
            <th>Hình thức thi</th>
            <th>Phần mềm bắt buộc</th>
          </tr>
        </thead>
        <tbody>
          {sort.rows(SUBJECTS, (s) => s.thoiLuongPhut).map((s) => (
            <tr key={s.maMon}>
              <td className="font-mono text-[12.5px] text-ink-500">{s.maMon}</td>
              <td className="font-medium text-ink-800">{s.tenMon}</td>
              <td className="text-center tabular-nums">{s.soTinChi}</td>
              <td className="text-center tabular-nums">{s.thoiLuongPhut} phút</td>
              <td className="whitespace-nowrap text-[12.5px]">{hinhThucPlain(s.hinhThuc)}</td>
              <td>
                {s.phanMem.length ? (
                  <div className="flex flex-wrap gap-1">
                    {s.phanMem.map((pm) => (
                      <span
                        key={pm}
                        className="rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-600"
                      >
                        {pm}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-[12.5px] text-ink-400">Không cần phần mềm riêng</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

function RoomsTab({ rooms: ROOMS }: { rooms: Room[] }) {
  const [onlyWorking, setOnlyWorking] = useState(true);
  const sort = useNumericSort<"capacity">();
  const rows = onlyWorking ? ROOMS.filter((r) => r.tinhTrang === "Working") : ROOMS;

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end justify-between gap-3 p-5 pb-4">
        <CardHeader
          title={`${rows.length} phòng thi`}
          desc="Mỗi phòng nhận tối đa 30 sinh viên một ca. Phòng nhỏ hơn nhận theo số chỗ thực có."
        />
        <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink-600">
          <input
            type="checkbox"
            checked={onlyWorking}
            onChange={(e) => setOnlyWorking(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-ink-300 text-accent-600 focus:ring-accent-400"
          />
          Chỉ hiện phòng dùng được
        </label>
      </div>
      <Table>
        <thead>
          <tr>
            <th>Phòng</th>
            <th>Loại phòng</th>
            <th>Vị trí</th>
            {sort.header("capacity", "Chỗ thi / chỗ thực có")}
            <th>Hệ điều hành</th>
            <th>Tình trạng</th>
            <th>Phần mềm đã cài</th>
          </tr>
        </thead>
        <tbody>
          {sort.rows(rows, (r) => r.sucChua).map((r) => (
            <tr key={r.maPhong}>
              <td>
                <span className="font-medium text-ink-800">{r.maPhong}</span>
                <span className="ml-1.5 text-[12px] text-ink-400">{r.tenPhong}</span>
              </td>
              <td>{r.loaiPhong === "Classroom" ? "Phòng thường" : "Phòng máy"}</td>
              <td className="whitespace-nowrap text-[12.5px]">
                {r.toaNha}, tầng {r.tang}
              </td>
              <td className="text-center tabular-nums">{r.sucChua} / {r.sucChuaVatLy}</td>
              <td className="text-[12.5px]">{r.heDieuHanh || "—"}</td>
              <td>
                <Badge tone={r.tinhTrang === "Working" ? "success" : "warning"}>
                  {roomStatusLabel(r.tinhTrang)}
                </Badge>
              </td>
              <td>
                <div className="flex flex-wrap gap-1">
                  {r.phanMem.length ? (
                    r.phanMem.map((pm) => (
                      <span
                        key={pm}
                        className="rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-600"
                      >
                        {pm}
                      </span>
                    ))
                  ) : (
                    <span className="text-[12.5px] text-ink-400">{r.loaiPhong === "Classroom" ? "—" : "Chưa cài phần mềm thi"}</span>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

function SlotsTab({ slots: SLOTS, subjects: SUBJECTS }: { slots: Slot[]; subjects: Subject[] }) {
  return (
    <Card padded={false}>
      <div className="p-5 pb-4">
        <CardHeader
          title={`${SLOTS.length} khung giờ thi`}
          desc="Cột cuối cho biết có bao nhiêu học phần vừa với thời lượng của ca."
        />
      </div>
      <Table>
        <thead>
          <tr>
            <th>Ngày thi</th>
            <th className="text-center">Ca</th>
            <th>Bắt đầu</th>
            <th>Kết thúc</th>
            <th className="text-center">Độ dài ca</th>
            <th>Học phần xếp được</th>
          </tr>
        </thead>
        <tbody>
          {SLOTS.map((s) => {
            const len = slotMinutes(s.gioBd, s.gioKt);
            const fit = SUBJECTS.filter((sub) => sub.thoiLuongPhut <= len).length;
            return (
              <tr key={s.maKhung}>
                <td className="whitespace-nowrap text-[12.5px]">
                  <span className="font-medium text-ink-800">
                    {weekdayOf(s.ngayThi)}, {formatDate(s.ngayThi)}
                  </span>
                </td>
                <td className="text-center tabular-nums">{s.caThi}</td>
                <td className="tabular-nums text-[12.5px]">{s.gioBd}</td>
                <td className="tabular-nums text-[12.5px]">{s.gioKt}</td>
                <td className="text-center tabular-nums text-[12.5px]">{len} phút</td>
                <td className="text-[12.5px] text-ink-500">
                  {fit}/{SUBJECTS.length} học phần
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </Card>
  );
}

function EnrollmentTab({
  subjects: SUBJECTS,
  rooms: ROOMS,
  enrollment: ENROLLMENT,
}: {
  subjects: Subject[];
  rooms: Room[];
  enrollment: Enrollment[];
}) {
  const sort = useNumericSort<"enrollment" | "duration">();

  const perSubject = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of ENROLLMENT) map.set(row.maMon, (map.get(row.maMon) ?? 0) + 1);
    return map;
  }, [ENROLLMENT]);

  return (
    <div className="space-y-4">
      <Card padded={false}>
        <div className="p-5 pb-4">
          <CardHeader
            title="Sĩ số từng học phần"
            desc="Số chỗ thấp hơn sĩ số được đánh dấu đỏ để bạn kiểm tra."
          />
        </div>
        <Table>
          <thead>
            <tr>
              <th>Mã</th>
              <th>Học phần</th>
              {sort.header("enrollment", "Sĩ số")}
              {sort.header("duration", "Thời lượng")}
              <th>Phòng đủ điều kiện</th>
            </tr>
          </thead>
          <tbody>
            {sort.rows(SUBJECTS, (s, key) =>
              key === "enrollment" ? perSubject.get(s.maMon) ?? 0 : s.thoiLuongPhut,
            ).map((s) => {
              const n = perSubject.get(s.maMon) ?? 0;
              const eligible = ROOMS.filter(
                (r) => r.tinhTrang === "Working" && isCompatible(s, r),
              );
              const seats = eligible.reduce((a, r) => a + r.sucChua, 0);
              const short = seats < n;
              return (
                <tr key={s.maMon}>
                  <td className="font-mono text-[12.5px] text-ink-500">{s.maMon}</td>
                  <td className="font-medium text-ink-800">{s.tenMon}</td>
                  <td className="text-center tabular-nums">{n}</td>
                  <td className="text-center tabular-nums">{s.thoiLuongPhut} phút</td>
                  <td>
                    <span
                      className={cn(
                        "tabular-nums text-[12.5px]",
                        short ? "font-medium text-rose-600" : "text-ink-700",
                      )}
                    >
                      {eligible.length} phòng · {seats} chỗ
                    </span>
                    {short ? (
                      <span className="ml-1.5 text-[11.5px] text-rose-600">
                        thiếu {n - seats} chỗ
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Card>

      <p className="text-[13px] text-ink-600">
        Muốn xem một sinh viên đã đăng ký môn nào?{" "}
        <Link href="/students" className="font-medium text-accent-700 underline">Tra cứu sinh viên</Link>
      </p>
    </div>
  );
}

function CompatTab({ subjects: SUBJECTS, rooms: ROOMS }: { subjects: Subject[]; rooms: Room[] }) {
  const working = ROOMS.filter((r) => r.tinhTrang === "Working");
  return (
    <Card padded={false}>
      <div className="p-5 pb-4">
        <CardHeader
          title="Phòng phù hợp theo học phần"
          desc="Dấu tích cho biết phòng phù hợp với hình thức thi và yêu cầu phần mềm."
        />
      </div>
      <div className="overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr>
              <th className="sticky left-0 bg-white">Học phần \\ Phòng</th>
              {working.map((r) => (
                <th key={r.maPhong} className="whitespace-nowrap text-center">
                  {r.maPhong}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SUBJECTS.map((s) => (
              <tr key={s.maMon}>
                <td className="sticky left-0 whitespace-nowrap bg-white">
                  <span className="font-medium text-ink-800">{s.tenMon}</span>
                  <span className="ml-1.5 font-mono text-[11.5px] text-ink-400">{s.maMon}</span>
                </td>
                {working.map((r) => {
                  const ok = isCompatible(s, r);
                  return (
                    <td key={r.maPhong} className="text-center">
                      {ok ? (
                        <CheckCircle2 className="mx-auto h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <XCircle className="mx-auto h-3.5 w-3.5 text-ink-200" />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-start gap-2 border-t border-ink-100 px-5 py-3 text-[11.5px] leading-relaxed text-ink-400">
        <MonitorX className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Môn thi giấy dùng phòng thường. Môn thi máy dùng phòng máy đã cài đủ phần mềm. Bảng chỉ hiện các phòng đang hoạt động.
        </span>
      </div>
    </Card>
  );
}
