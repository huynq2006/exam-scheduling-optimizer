"use client";
import { PAGE_TITLES } from "@/lib/page-titles";

import Link from "next/link";
import { useEffect, useState } from "react";
import { checkExams } from "@/lib/check-exams";
import { useApp } from "@/lib/store";
import { Drawer } from "@/components/status-ui";
import { inputClass } from "@/components/ui";
import { ArrowDown, ArrowUp, ArrowUpDown, CheckCircle2, XCircle, MonitorX } from "lucide-react";
import { useDataset } from "@/lib/dataset";
import type { Room, Slot, Subject } from "@/lib/types";
import { cn, formatDate, isCompatible, slotMinutes, weekdayOf } from "@/lib/utils";
import { hinhThucPlain, roomStatusLabel } from "@/lib/labels";
import { Badge, Button, Card, CardHeader, PageHeader, Table, Tabs, selectClass } from "@/components/ui";

const TABS = [
  { id: "subjects", label: "Học phần" },
  { id: "rooms", label: "Phòng thi" },
  { id: "slots", label: "Ca thi" },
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
            onClick={() =>
              setSort({ key, direction: direction === "ascending" ? "descending" : "ascending" })
            }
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
      setTab(requested === "compat" ? "rooms" : (TABS.find(({ id }) => id === requested)?.id ?? "subjects"));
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
  const data = useDataset();
  const { params } = useApp();
  const {
    subjects: SUBJECTS,
    rooms: ROOMS,
    slots: SLOTS,
    enrollment: ENROLLMENT,
    loading,
    error,
    reload,
  } = data;
  const report = checkExams(data, params.sameSlot);
  const { blocked, issues, errors, warnings } = report;
  const first = errors[0] ?? warnings[0];
  const [attention, setAttention] = useState(false);
  const [query, setQuery] = useState("");
  function showProblems() {
    setQuery("");
    setAttention(true);
    changeTab("subjects");
  }
  const workingRooms = ROOMS.filter((r) => r.tinhTrang === "Working" && r.sucChua > 0);
  const examDays = new Set(SLOTS.map((t) => t.ngayThi)).size;

  if (loading) {
    return (
      <>
        <PageHeader eyebrow="Chuẩn bị kỳ thi" title={PAGE_TITLES["exam-data"]} desc="Đang tải dữ liệu…" />
        <Card>
          <p className="py-10 text-center text-[13px] text-ink-500">Đang tải dữ liệu…</p>
        </Card>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHeader eyebrow="Chuẩn bị kỳ thi" title={PAGE_TITLES["exam-data"]} desc="Không đọc được dữ liệu." />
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
        title={PAGE_TITLES["exam-data"]}
        desc={
          SUBJECTS.length +
          " học phần · " +
          ENROLLMENT.length +
          " lượt đăng ký · " +
          workingRooms.length +
          "/" +
          ROOMS.length +
          " phòng dùng được · " +
          SLOTS.length +
          " ca trong " +
          examDays +
          " ngày"
        }
        action={
          <div className="flex flex-wrap gap-2">
            <Button onClick={reload}>Tải lại dữ liệu</Button>
            {(!blocked || errors.some((c) => c.canSplit)) && (
              <Link className="primary-link" href="/schedule-run">
                {blocked ? "Điều chỉnh chia ca" : "Lập lịch thi"}
              </Link>
            )}
          </div>
        }
      />
      {(blocked || warnings.length > 0) && (
        <div
          role="status"
          className={cn(
            "mb-4 rounded-xl border p-4 text-sm",
            blocked
              ? "border-rose-200 bg-rose-50"
              : warnings.length
                ? "border-amber-200 bg-amber-50"
                : "border-emerald-200 bg-emerald-50",
          )}
        >
          <div className="flex items-center gap-2 flex-wrap justify-between">
            <strong>
              {blocked
                ? issues.length + errors.length + " lỗi cần xử lý trước khi xếp lịch"
                : "Có thể tạo phương án"}
              {warnings.length > 0 && " · " + warnings.length + " môn cần lưu ý"}
            </strong>
            {first && (
              <button className="font-medium underline" onClick={showProblems}>
                Xem {errors.length + warnings.length} môn cần chú ý
              </button>
            )}
          </div>
          {issues.length > 0 && (
            <div className="max-h-32 mt-2 overflow-auto text-rose-800">
              {issues.map((issue, i) => (
                <p key={i}>{issue}</p>
              ))}
              <p>Đối chiếu dữ liệu gốc rồi chọn “Tải lại dữ liệu”.</p>
            </div>
          )}
          {first && (
            <p className="mt-1">
              {first.subject.tenMon} · {first.error || first.warning}. {first.advice}
            </p>
          )}
        </div>
      )}
      <Tabs
        className="mb-4"
        value={tab}
        onChange={changeTab}
        panelId="inputs-panel"
        items={TABS.map((t) => ({ id: t.id, label: t.label }))}
      />

      <div id="inputs-panel" role="tabpanel" aria-labelledby={`inputs-panel-tab-${tab}`}>
        {tab === "subjects" ? (
          <SubjectsTab
            report={report}
            query={query}
            setQuery={setQuery}
            attention={attention}
            setAttention={setAttention}
          />
        ) : null}
        {tab === "rooms" ? <RoomsTab rooms={ROOMS} /> : null}
        {tab === "slots" ? <SlotsTab slots={SLOTS} subjects={SUBJECTS} /> : null}
      </div>
    </>
  );
}

function SubjectsTab({
  report,
  query,
  setQuery,
  attention,
  setAttention,
}: {
  report: ReturnType<typeof checkExams>;
  query: string;
  setQuery: (q: string) => void;
  attention: boolean;
  setAttention: (v: boolean) => void;
}) {
  const data = useDataset();
  const { courses, errors, warnings } = report;
  const flagged = errors.length + warnings.length;
  const [code, setCode] = useState("");
  useEffect(() => setCode(new URLSearchParams(location.search).get("subject") ?? ""), []);
  const active = courses.find((c) => c.subject.maMon === code);
  const sort = useNumericSort<"duration" | "count" | "capacity">();
  const rows = sort.rows(
    [...errors, ...warnings, ...courses.filter((c) => !c.error && !c.warning)].filter(
      ({ subject: s, error, warning }) =>
        (!attention || !flagged || error || warning) &&
        (s.maMon + " " + s.tenMon).toLowerCase().includes(query.toLowerCase().trim()),
    ),
    (c, k) => (k === "duration" ? c.subject.thoiLuongPhut : c[k]),
  );
  const ids = new Set(data.enrollment.filter((e) => e.maMon === code).map((e) => e.maSv));
  const [roster, setRoster] = useState<{ maSv: string; hoTen: string; lop: string }[]>([]);
  useEffect(() => {
    if (!code) {
      setRoster([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/students?maMon=${encodeURIComponent(code)}&limit=200`)
      .then((r) => (r.ok ? r.json() : { students: [] }))
      .then((body) => {
        if (!cancelled) setRoster(body.students ?? []);
      })
      .catch(() => {
        if (!cancelled) setRoster([]);
      });
    return () => {
      cancelled = true;
    };
  }, [code]);
  return (
    <Card padded={false}>
      <div className="flex flex-wrap gap-3 items-center justify-between p-4">
        <CardHeader
          title={`Danh sách học phần (${rows.length})`}
          desc="Chọn môn để xem danh sách sinh viên và phòng có thể dùng."
        />
        {!!flagged && (
          <label className="flex gap-2 items-center text-sm">
            <input type="checkbox" checked={attention} onChange={(e) => setAttention(e.target.checked)} />
            Chỉ môn cần chú ý ({flagged})
          </label>
        )}
        <input
          className={inputClass + " sm:max-w-xs"}
          aria-label="Tìm học phần"
          placeholder="Tên hoặc mã học phần"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="sm:hidden divide-y divide-ink-100">
        {rows.map((c) => (
          <div className="px-4 py-3 text-sm" key={c.subject.maMon}>
            <button
              onClick={() => setCode(c.subject.maMon)}
              className="text-left text-accent-700 font-medium"
            >
              {c.subject.tenMon} · {c.subject.maMon}
            </button>
            <p className="mt-1 text-xs">
              {c.count} sinh viên · {c.capacity} chỗ/ca · {c.common ? "Thi cùng giờ" : "Được chia ca"}
            </p>
            <p className="mt-1 text-xs text-ink-600">
              {hinhThucPlain(c.subject.hinhThuc)} · {c.subject.thoiLuongPhut} phút · {c.rooms.length} phòng
              phù hợp
            </p>
            {(c.error || c.warning) && (
              <p className={cn("text-xs mt-1", c.error ? "text-rose-700" : "text-amber-800")}>
                {c.error || c.warning}. {c.advice}
              </p>
            )}
            {c.canSplit && (
              <Link
                className="inline-block mt-1 underline text-accent-700"
                href={"/schedule-run?subject=" + encodeURIComponent(c.subject.maMon)}
              >
                Điều chỉnh quy định chia ca
              </Link>
            )}
          </div>
        ))}
      </div>
      <Table className="hidden sm:block">
        <thead>
          <tr>
            <th>Học phần</th>
            {sort.header("count", "Sĩ số")}
            <th>Hình thức thi</th>
            {sort.header("duration", "Thời lượng (phút)")}
            <th>Chia ca</th>
            {sort.header("capacity", "Chỗ thi mỗi ca")}
            <th>Phòng và ca phù hợp</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(
            ({ subject: s, common, count, rooms, capacity, periods, advice, canSplit, error, warning }) => (
              <tr key={s.maMon}>
                <td>
                  <button
                    className="font-medium text-accent-700 text-left hover:underline"
                    onClick={() => setCode(s.maMon)}
                  >
                    {s.tenMon}
                    <small className="block">
                      {s.maMon} · {s.soTinChi} tín chỉ
                    </small>
                  </button>
                  {(error || warning) && (
                    <div
                      className={cn(
                        "mt-1 max-w-xs whitespace-normal text-xs",
                        error ? "text-rose-700" : "text-amber-800",
                      )}
                    >
                      <strong>{error || warning}</strong> · {advice}
                      {canSplit && (
                        <Link
                          href={"/schedule-run?subject=" + encodeURIComponent(s.maMon)}
                          className="block underline font-medium mt-1"
                        >
                          Điều chỉnh quy định chia ca
                        </Link>
                      )}
                    </div>
                  )}
                </td>
                <td className="text-center">{count}</td>
                <td>{hinhThucPlain(s.hinhThuc)}</td>
                <td className="text-center">{s.thoiLuongPhut}</td>
                <td>{common ? "Thi cùng giờ" : "Được chia ca"}</td>
                <td className="text-center">{capacity}</td>
                <td>
                  {rooms.length} phòng · {periods.length} ca đủ dài
                </td>
              </tr>
            ),
          )}
        </tbody>
      </Table>
      {!rows.length && (
        <p className="p-5 text-sm">
          Không tìm thấy học phần.{" "}
          <button
            onClick={() => {
              setQuery("");
              setAttention(false);
            }}
            className="underline"
          >
            Xóa bộ lọc
          </button>
        </p>
      )}
      {active && (
        <Drawer
          open
          onClose={() => {
            setCode("");
            const url = new URL(location.href);
            url.searchParams.delete("subject");
            history.replaceState(null, "", url);
          }}
          title={active.subject.tenMon}
          subtitle={
            active.subject.maMon +
            " · " +
            active.subject.thoiLuongPhut +
            " phút · " +
            (active.common ? "Thi cùng giờ" : "Được chia ca")
          }
        >
          <div className="p-5 text-sm space-y-3">
            {(active.error || active.warning) && (
              <p className="rounded-lg bg-amber-50 p-3">
                {active.error || active.warning}. {active.advice}
              </p>
            )}
            <p>
              {active.free} ca đủ dài, không chồng giờ · {active.capacity} chỗ mỗi ca
            </p>
            <Link
              className="inline-block text-accent-700 underline"
              href={"/schedule-run?subject=" + encodeURIComponent(active.subject.maMon)}
            >
              Điều chỉnh quy định chia ca
            </Link>
            <p>
              {hinhThucPlain(active.subject.hinhThuc)} ·{" "}
              {active.subject.phanMem.join(", ") || "Không yêu cầu phần mềm"}
            </p>
            <h3 className="font-semibold">
              {active.rooms.length} phòng phù hợp · {active.capacity} chỗ mỗi ca
            </h3>
            <div className="flex flex-wrap gap-2">
              {active.rooms.map((r) => (
                <Badge key={r.maPhong} tone="info">
                  {r.maPhong} · {r.sucChua} chỗ
                </Badge>
              ))}
            </div>
            <h3 className="font-semibold">{ids.size} sinh viên đăng ký</h3>
            <Table>
              <thead>
                <tr>
                  <th>Mã SV</th>
                  <th>Họ tên</th>
                  <th>Lớp</th>
                </tr>
              </thead>
              <tbody>
                {roster.map((s) => (
                  <tr key={s.maSv}>
                    <td>{s.maSv}</td>
                    <td>{s.hoTen}</td>
                    <td>{s.lop}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </Drawer>
      )}
    </Card>
  );
}

function RoomsTab({ rooms: ROOMS }: { rooms: Room[] }) {
  const [onlyWorking, setOnlyWorking] = useState(true);
  const sort = useNumericSort<"capacity">();
  const { subjects } = useDataset();
  const [course, setCourse] = useState("");
  const chosen = subjects.find((s) => s.maMon === course);
  const rows = ROOMS.filter(
    (r) =>
      (!onlyWorking || (r.tinhTrang === "Working" && r.sucChua > 0)) && (!chosen || isCompatible(chosen, r)),
  );

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end justify-between gap-3 p-5 pb-4">
        <CardHeader
          title={`Danh sách phòng thi (${rows.length})`}
          desc={
            chosen
              ? "Đã lọc theo hình thức thi và phần mềm của " + chosen.tenMon + "."
              : "Phòng máy có tối đa 30 máy. Mỗi ca, một phòng thi nhận tối đa 30 sinh viên."
          }
        />
        <select
          aria-label="Lọc phòng theo học phần"
          className={selectClass + " sm:max-w-xs"}
          value={course}
          onChange={(e) => setCourse(e.target.value)}
        >
          <option value="">Tất cả học phần</option>
          {subjects.map((s) => (
            <option key={s.maMon} value={s.maMon}>
              {s.tenMon}
            </option>
          ))}
        </select>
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
            <th>Địa điểm</th>
            {sort.header("capacity", "Chỗ thi / chỗ thực có")}
            <th>Hệ điều hành</th>
            <th>Tình trạng</th>
            <th>Phần mềm đã cài</th>
          </tr>
        </thead>
        <tbody>
          {sort
            .rows(rows, (r) => r.sucChua)
            .map((r) => (
              <tr key={r.maPhong}>
                <td>
                  <span className="font-medium text-ink-800">{r.maPhong}</span>
                  <span className="ml-1.5 text-[12px] text-ink-400">{r.tenPhong}</span>
                </td>
                <td>{r.loaiPhong === "Classroom" ? "Phòng thường" : "Phòng máy"}</td>
                <td className="whitespace-nowrap text-[12.5px]">
                  {r.toaNha}, tầng {r.tang}
                </td>
                <td className="text-center tabular-nums">
                  {r.sucChua} / {r.sucChuaVatLy}
                </td>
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
                        <span key={pm} className="rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-600">
                          {pm}
                        </span>
                      ))
                    ) : (
                      <span className="text-[12.5px] text-ink-400">
                        {r.loaiPhong === "Classroom" ? "—" : "Chưa cài phần mềm thi"}
                      </span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
        </tbody>
      </Table>
      {!rows.length && <p className="p-4 text-sm text-amber-800">Không có phòng đáp ứng bộ lọc này.</p>}
      <details className="border-t p-4">
        <summary className="cursor-pointer text-sm font-medium text-accent-700">
          Bảng đối chiếu học phần và phòng thi
        </summary>
        <CompatTab subjects={subjects} rooms={ROOMS} />
      </details>
    </Card>
  );
}

function SlotsTab({ slots: SLOTS, subjects: SUBJECTS }: { slots: Slot[]; subjects: Subject[] }) {
  return (
    <Card padded={false}>
      <div className="p-5 pb-4">
        <CardHeader
          title={`Danh sách ca thi (${SLOTS.length})`}
          desc="Số môn được tính theo thời lượng bài thi, chưa xét phòng trống."
        />
      </div>
      <Table>
        <thead>
          <tr>
            <th>Ngày thi</th>
            <th className="text-center">Ca</th>
            <th>Bắt đầu</th>
            <th>Kết thúc</th>
            <th className="text-center">Thời lượng ca</th>
            <th>Học phần phù hợp về thời lượng</th>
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

function CompatTab({ subjects: SUBJECTS, rooms: ROOMS }: { subjects: Subject[]; rooms: Room[] }) {
  const working = ROOMS.filter((r) => r.tinhTrang === "Working" && r.sucChua > 0);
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
          Môn thi giấy dùng phòng thường. Môn thi máy dùng phòng máy đã cài đủ phần mềm. Bảng chỉ hiện các
          phòng đang hoạt động.
        </span>
      </div>
    </Card>
  );
}
