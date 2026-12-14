"use client";
import { PublishedWarning } from "@/components/published-warning";
import { PAGE_TITLES } from "@/lib/page-titles";
import { useState } from "react";
import Link from "next/link";
import { usePlans, type Draft } from "@/lib/use-plans";
import { useDataset } from "@/lib/dataset";
import { Badge, Button, Card, PageHeader, Table, CardHeader, inputClass } from "@/components/ui";
import { formatDate } from "@/lib/utils";

type Session = {
  id: number;
  subject: string;
  day: string;
  start: string;
  finish: string;
  room: string;
  total: number;
};
type Change = { student: string; subject: string; previous: string | null; next: string; seatOnly: number };
const metrics = [
  ["Lượt thi đã xếp", "total"],
  ["Lượt thi từ môn thứ ba trong ngày", "dailyExcess"],
  ["Khoảng nghỉ dưới 60 phút", "shortRest"],
  ["Số lượt sử dụng phòng", "roomSessions"],
  ["Số phòng lúc cao điểm", "peakRooms"],
  ["Số phòng sử dụng trong kỳ", "rooms"],
  ["Lượt đổi ngày", "days"],
  ["Đổi giờ cùng ngày", "times"],
  ["Chỉ đổi phòng", "roomsOnly"],
  ["Chỉ đổi máy hoặc ghế", "seatsOnly"],
] as const;

export default function Review() {
  const { published, baseline, drafts, loading, error, refresh } = usePlans();
  const { subjects, students, enrollment, loading: loadingData, error: dataError } = useDataset();
  const [ids, setIds] = useState<number[]>();
  const [detail, setDetail] = useState<{ plan: Draft; sessions: Session[]; changes: Change[] }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [success, setSuccess] = useState("");
  const [seatsOnly, setSeatsOnly] = useState(false);
  const [keyword, setKeyword] = useState("");
  const selected = ids ? drafts.filter((d) => ids.includes(d.id)) : drafts.slice(0, 3);
  const comparable = selected.filter(
    (d) => Number(d.base) === (published?.maPa ?? 0) && Number(d.total) === enrollment.length,
  );
  const names = new Map(subjects.map((s) => [s.maMon, s.tenMon]));
  const people = new Map(students.map((s) => [s.maSv, s.hoTen]));
  async function view(plan: Draft) {
    setBusy(true);
    setProblem("");
    setDetail(undefined);
    setKeyword("");
    setSeatsOnly(false);
    try {
      const url = "/api/schedule/drafts?id=" + plan.id;
      const [a, b] = await Promise.all([
        fetch(url, { cache: "no-store" }),
        fetch(url + "&changes=1", { cache: "no-store" }),
      ]);
      if (!a.ok || !b.ok) throw new Error("Không đọc được bản nháp.");
      const sessions: Session[] = await a.json();
      if (!sessions.length) throw new Error("Bản nháp đã thay đổi. Hãy tải lại danh sách.");
      setDetail({ plan, sessions, changes: await b.json() });
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function publish(plan: Draft) {
    if (
      !window.confirm(
        "Công bố phương án #" +
          plan.id +
          " cho sinh viên?" +
          (published
            ? " Lịch này sẽ thay thế lịch #" +
              published.maPa +
              ". Có " +
              new Set(detail?.changes.map((c) => c.student)).size +
              " sinh viên có lịch mới hoặc thay đổi ngày, giờ, phòng hoặc chỗ ngồi."
            : ""),
      )
    )
      return;
    setBusy(true);
    setProblem("");
    try {
      const res = await fetch("/api/schedule/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: plan.id }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      setSuccess("Đã công bố phương án #" + plan.id + ".");
      setDetail(undefined);
      setIds(undefined);
      refresh();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (loading) return <p>Đang tải phương án…</p>;
  if (error) return <Button onClick={refresh}>{error} Thử lại</Button>;
  const changes = detail?.changes.filter((c) =>
    (!seatsOnly || Number(c.seatOnly) === 1) &&
    [c.student, people.get(c.student), c.subject, names.get(c.subject), c.previous, c.next]
      .join(" ")
      .toLowerCase()
      .includes(keyword.trim().toLowerCase()),
  );
  return (
    <>
      <PageHeader
        eyebrow="Lập và duyệt lịch"
        title={PAGE_TITLES["review"]}
        desc={
          published
            ? "So sánh ngày, giờ, phòng và chỗ ngồi với lịch #" + published.maPa + " đang công bố."
            : "Chưa có lịch công bố."
        }
        action={
          <Link className="primary-link" href="/schedule-run">
            Lập lịch thi
          </Link>
        }
      />
      <PublishedWarning schedule={published} />
      {success && (
        <p role="status" className="mb-4 text-emerald-700">
          {success}{" "}
          <Link href="/published-schedule" className="underline">
            Mở lịch
          </Link>
        </p>
      )}
      {!drafts.length ? (
        <Card>
          <CardHeader
            title="Chưa có phương án chờ duyệt"
            desc={
              published
                ? "Lịch #" + published.maPa + " đang được công bố."
                : "Hãy tạo bản nháp đầu tiên để kiểm tra lịch trước khi công bố."
            }
          />
          {published && (
            <Link className="inline-block mt-3 text-sm text-accent-700 underline" href="/published-schedule">
              Xem lịch thi đã công bố
            </Link>
          )}
        </Card>
      ) : (
        <>
          <Card className="mb-4">
            <CardHeader
              title="Phương án chờ duyệt"
              desc="Chọn tối đa ba bản nháp. Mở chi tiết để xem lịch từng phòng trước khi công bố."
            />
            <div className="flex gap-2 flex-wrap mt-3">
              {drafts.map((d) => {
                const active = selected.includes(d);
                return (
                  <label
                    key={d.id}
                    className={
                      "border rounded-lg flex items-center gap-2 p-3 text-sm " +
                      (active ? "bg-accent-50 border-accent-300" : "")
                    }
                  >
                    <input
                      type="checkbox"
                      checked={active}
                      disabled={busy || (!active && selected.length === 3)}
                      onChange={() => {
                        setIds(
                          active
                            ? selected.filter((x) => x.id !== d.id).map((x) => x.id)
                            : [...selected.map((x) => x.id), d.id],
                        );
                        setDetail(undefined);
                      }}
                    />
                    <span>
                      #{d.id} · {d.title}
                      <small className="block text-ink-500">{d.created}</small>
                      {Number(d.base) !== (published?.maPa ?? 0) && (
                        <small className="block text-amber-800">Lịch gốc đã thay đổi · Cần xếp lại</small>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          </Card>
          {!selected.length && <p className="text-sm">Chọn ít nhất một bản nháp để xem kết quả.</p>}
          {!!selected.length && (
            <Card padded={false}>
              <Table>
                <thead>
                  <tr>
                    <th>Tiêu chí so sánh</th>
                    {baseline && <th className="bg-accent-50">Lịch đã công bố #{baseline.id}</th>}
                    {selected.map((d) => (
                      <th key={d.id}>
                        #{d.id} · {d.title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {metrics.slice(0, published ? metrics.length : 6).map(([label, key]) => (
                    <tr key={key}>
                      <td>{label}</td>
                      {baseline && <td className="bg-accent-50 font-medium">{baseline[key]}</td>}
                      {selected.map((d) => (
                        <td key={d.id}>
                          {(() => {
                            const values = (baseline ? [baseline, ...comparable] : comparable).map((x) =>
                              Number(x[key]),
                            );
                            const best = key === "total" ? Math.max(...values) : Math.min(...values);
                            return comparable.includes(d) &&
                              values.some((v) => v !== best) &&
                              Number(d[key]) === best ? (
                              <Badge tone="success">
                                {d[key]} · {key === "total" ? "Nhiều nhất" : "Ít nhất"}
                              </Badge>
                            ) : (
                              d[key]
                            );
                          })()}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <td>Lịch từng phòng</td>
                    {baseline && (
                      <td>
                        <Link className="text-accent-700 underline" href="/published-schedule">
                          Mở lịch
                        </Link>
                      </td>
                    )}
                    {selected.map((d) => (
                      <td key={d.id}>
                        <Button disabled={busy} onClick={() => view(d)}>
                          Xem chi tiết #{d.id}
                        </Button>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </Table>
            </Card>
          )}
          {busy && (
            <p role="status" className="mt-3">
              Đang xử lý…
            </p>
          )}
          {detail && (
            <Card className="mt-4">
              <CardHeader
                title={"Phương án #" + detail.plan.id + " · " + detail.plan.title}
                action={
                  loadingData || dataError ? (
                    <Badge tone="warning">Chưa đối chiếu được đăng ký</Badge>
                  ) : Number(detail.plan.total) !== enrollment.length ? (
                    <Badge tone="danger">
                      {detail.plan.total}/{enrollment.length} lượt · Cần xếp lại
                    </Badge>
                  ) : Number(detail.plan.base) === (published?.maPa ?? 0) ? (
                    <Button variant="primary" disabled={busy} onClick={() => publish(detail.plan)}>
                      Duyệt và công bố #{detail.plan.id}
                    </Button>
                  ) : (
                    <Badge tone="warning">Lịch gốc đã thay đổi · Cần xếp lại</Badge>
                  )
                }
              />
              {published && (
                <details className="my-4" key={detail.plan.id} open={detail.changes.length > 0}>
                  <summary className="text-sm font-medium cursor-pointer">
                    {new Set(detail.changes.map((c) => c.student)).size} sinh viên có lịch mới hoặc thay đổi ·{" "}
                    {detail.changes.length} lượt
                  </summary>
                  {detail.changes.some((c) => Number(c.seatOnly) === 1) && (
                    <label className="mt-2 flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={seatsOnly} onChange={(e) => setSeatsOnly(e.target.checked)} />
                      Chỉ xem lượt đổi máy hoặc ghế ({detail.changes.filter((c) => Number(c.seatOnly) === 1).length})
                    </label>
                  )}
                  <input
                    aria-label="Lọc thay đổi"
                    className={inputClass + " my-2"}
                    value={keyword}
                    placeholder="Tìm sinh viên hoặc môn thi"
                    onChange={(e) => setKeyword(e.target.value)}
                  />
                  <div className="max-h-72 overflow-auto">
                    <Table>
                      <thead>
                        <tr>
                          <th>Sinh viên</th>
                          <th>Học phần</th>
                          <th>Lịch đã công bố</th>
                          <th>Lịch đề xuất</th>
                        </tr>
                      </thead>
                      <tbody>
                        {!changes?.length && (
                          <tr><td colSpan={4}>Không có lượt thay đổi phù hợp.</td></tr>
                        )}
                        {changes?.map((c) => (
                          <tr key={c.student + "-" + c.subject}>
                            <td>
                              {people.get(c.student)} · {c.student}
                            </td>
                            <td>{names.get(c.subject) ?? c.subject}</td>
                            <td>{c.previous ?? "Chưa có"}</td>
                            <td>{c.next}</td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                </details>
              )}
              <Table>
                <thead>
                  <tr>
                    <th>Ngày thi</th>
                    <th>Giờ thi</th>
                    <th>Học phần</th>
                    <th>Phòng thi</th>
                    <th>Sĩ số</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.sessions.map((s) => (
                    <tr key={s.id}>
                      <td>{formatDate(s.day)}</td>
                      <td>
                        {s.start} – {s.finish}
                      </td>
                      <td>{names.get(s.subject) ?? s.subject}</td>
                      <td>{s.room}</td>
                      <td>{s.total}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
          {problem && (
            <p role="alert" className="my-3 text-rose-700">
              {problem}
            </p>
          )}
        </>
      )}
    </>
  );
}
