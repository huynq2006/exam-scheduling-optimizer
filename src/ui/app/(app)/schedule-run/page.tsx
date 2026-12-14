"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  DoorOpen,
  GraduationCap,
  Loader2,
  Play,
  Users,
} from "lucide-react";
import type { PublishedSchedule } from "@/lib/types";
import { useApp } from "@/lib/store";
import { useDataset } from "@/lib/dataset";
import { formatDateTime } from "@/lib/utils";
import { statusOf, summarizeResult } from "@/lib/labels";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  PageHeader,
  Stat,
} from "@/components/ui";

export default function SolvePage() {
  const { params, saveParams, runSolver, result, clearResult } = useApp();
  const { subjects: SUBJECTS, rooms: ROOMS, slots: SLOTS, enrollment: ENROLLMENT, loading, error: dataError, reload } = useDataset();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  /** Thuật toán dùng cho lần xếp này: "both" (mặc định, chạy song song), CP-SAT hoặc GA. */
  const [algorithm, setAlgorithm] = useState<"cp-sat" | "ga" | "both">(params.algorithm ?? "both");

  const sameSlot = useMemo(
    () => params.sameSlot ?? SUBJECTS.filter((s) => s.hinhThuc === "Paper").map((s) => s.maMon),
    [params.sameSlot, SUBJECTS],
  );
  const [published,setPublished] = useState<PublishedSchedule | null>(null);
  const [incident,setIncident] = useState(0);
  const [local,setLocal] = useState(true);
  const [drafts,setDrafts] = useState<{id:number;title:string;dailyExcess:number;shortRest:number;roomSessions:number;peakRooms:number;base:number; total:number;rooms:number;days:number;times:number;roomsOnly:number}[]>([]);
  const [preview,setPreview] = useState<{id:number;subject:string;room:string;day:string;start:string;finish:string;total:number}[]>([]);
  const [previewId,setPreviewId] = useState(0);
  async function viewDraft(id:number) {
    try {
      const r = await fetch("/api/schedule/drafts?id="+id,{cache:"no-store"});
      if (!r.ok) throw new Error("Không tải được lịch nháp.");
      setPreview(await r.json()); setPreviewId(id);
    } catch(e) {setError((e as Error).message)}
  }
  async function refresh() {
    const [a,b] = await Promise.all(["drafts","published"].map(path => fetch("/api/schedule/"+path,{cache:"no-store"})));
    if (!a.ok || !b.ok) throw new Error("Không tải được danh sách phương án.");
    setDrafts(await a.json()); setPublished(await b.json());
  }
  useEffect(() => { refresh().catch(e => setError(e.message)); },[]);
  async function publish(id:number) {
    if (!window.confirm(`Công bố phương án #${id} cho sinh viên?`)) return;
    setRunning(true); setError(null); setSuccess(null);
    try {
      const r = await fetch("/api/schedule/drafts",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id})});
      if (!r.ok) throw new Error((await r.json()).error);
      setSuccess(`Đã công bố phương án #${id}.`); setIncident(0); setPreviewId(0); await refresh();
    } catch(e) {setError((e as Error).message)} finally {setRunning(false)}
  }

  const working = useMemo(() => ROOMS.filter((r) => r.tinhTrang === "Working"), [ROOMS]);
  const examDays = useMemo(() => new Set(SLOTS.map((s) => s.ngayThi)).size, [SLOTS]);

  // Danh sách ca của phương án đang công bố có thể vài trăm dòng: chỉ dựng lại
  // khi dữ liệu đổi, không dựng lại mỗi lần bấm đổi tab thuật toán.
  const incidentOptions = useMemo(
    () =>
      (published?.sessions ?? []).map((s) => {
        const t = SLOTS.find((slot) => slot.maKhung === s.maKhung);
        return (
          <option key={s.maLich} value={s.maLich}>
            {s.maPhong} · {t?.ngayThi} {t?.gioBd} · {s.maMon}
          </option>
        );
      }),
    [published, SLOTS],
  );

  const missing = [
    !SUBJECTS.length && "học phần",
    !working.length && "phòng đang hoạt động",
    !SLOTS.length && "khung giờ thi",
    !ENROLLMENT.length && "lượt đăng ký môn",
  ].filter(Boolean);

  async function solve() {
    if (running || missing.length) return;
    const algoName =
      algorithm === "both"
        ? "CẢ HAI thuật toán (CP-SAT và GA chạy song song)"
        : algorithm === "ga"
          ? "GA (thuật toán di truyền)"
          : "CP-SAT";
    if (
      !window.confirm(
        `Xếp lịch bằng ${algoName}. Phương án tốt hơn sẽ được công bố` +
          (algorithm === "both" ? ", phương án còn lại được lưu làm bản nháp để so sánh" : "") +
          ". Tiếp tục?",
      )
    )
      return;
    setRunning(true);
    setError(null);
    setSuccess(null);
    const outcome = await runSolver({
      ...params,
      sameSlot,
      incident,
      localRepair: !!incident && local,
      algorithm,
      gaPopulation: params.gaPopulation ?? 40,
    });
    if (!outcome.ok) setError(outcome.message);
    else {setSuccess(outcome.message); await refresh().catch(e => setError(e.message));}
    setRunning(false);
  }

  const scheduledSubjects = useMemo(
    () => (result ? new Set(result.sessions.map((s) => s.maMon)).size : 0),
    [result],
  );

  if (loading) {
    return (
      <>
        <PageHeader eyebrow="Xếp lịch" title="Xếp lịch thi" desc="Đang tải dữ liệu…" />
        <Card>
          <p className="py-10 text-center text-[13px] text-ink-500">Đang tải dữ liệu…</p>
        </Card>
      </>
    );
  }

  if (dataError) {
    return (
      <>
        <PageHeader eyebrow="Xếp lịch" title="Xếp lịch thi" desc="Không đọc được dữ liệu." />
        <Card>
          <div className="py-8 text-center">
            <p className="text-[13px] font-medium text-rose-700">Không kết nối được cơ sở dữ liệu</p>
            <p className="mx-auto mt-2 max-w-lg text-[12.5px] leading-relaxed text-ink-500">{dataError}</p>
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
        eyebrow="Xếp lịch"
        title="Xếp lịch thi"
        desc="Kiểm tra dữ liệu bên dưới trước khi chạy."
      />

      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardHeader
            title="Chạy xếp lịch"
            desc="Xếp thử để xem và so sánh phương án trước khi công bố."
          />

          <p className="mt-4 text-[13px] text-ink-600">
            Thời gian chạy tối đa: {params.timeLimit} giây.{" "}
            <Link href="/schedule-settings" className="font-medium text-accent-700 underline">
              Đổi cấu hình xếp lịch
            </Link>
          </p>

          <details className="mt-4"><summary>Quy định chia ca theo học phần</summary>
            <p className="my-2 text-sm">Chọn môn bắt buộc thi cùng giờ. Các môn còn lại được phép tách ca.</p>
            {SUBJECTS.map(s => <label key={s.maMon} className="block text-sm"><input type="checkbox" checked={sameSlot.includes(s.maMon)}
              onChange={e => {
                const selection = e.target.checked ? [...sameSlot,s.maMon] : sameSlot.filter(c => c!==s.maMon);
                saveParams({...params,sameSlot:selection});
              }}/> {s.tenMon}</label>)}
          </details>
          <label className="mt-4 block text-sm">Phòng gặp sự cố trong lịch đang công bố
            <select className="block w-full border p-2" value={incident} onChange={e=>setIncident(Number(e.target.value))}>
              <option value={0}>Không có sự cố</option>{incidentOptions}</select></label>
          {!!incident && <label><input type="checkbox" checked={local} onChange={e=>setLocal(e.target.checked)}/> Chỉ chuyển nhóm bị ảnh hưởng (bỏ chọn để xếp lại toàn kỳ)</label>}
          <div className="mt-4">
            <p className="text-[11.5px] font-medium uppercase tracking-wide text-ink-400">
              Thuật toán xếp lịch
            </p>
            <div className="mt-2 inline-flex flex-wrap rounded-lg border border-ink-200 bg-ink-50 p-1">
              {[
                { key: "both" as const, label: "Cả hai", hint: "chạy song song · khuyên dùng" },
                { key: "cp-sat" as const, label: "CP-SAT", hint: "tối ưu, có chứng nhận" },
                { key: "ga" as const, label: "GA", hint: "đối chứng, không chứng nhận" },
              ].map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setAlgorithm(option.key)}
                  aria-pressed={algorithm === option.key}
                  className={`rounded-md px-3 py-1.5 text-[12.5px] font-medium transition ${
                    algorithm === option.key
                      ? "bg-white text-ink-900 shadow-sm ring-1 ring-ink-200"
                      : "text-ink-500 hover:text-ink-700"
                  }`}
                >
                  {option.label}
                  <span className="ml-1.5 text-[10.5px] font-normal text-ink-400">{option.hint}</span>
                </button>
              ))}
            </div>
            {algorithm === "ga" ? (
              <p className="mt-2 max-w-xl text-[11.5px] leading-relaxed text-amber-700">
                GA là thuật toán đối chứng: phương án vẫn được kiểm tra bằng <code>v_vi_pham</code> và công
                bố như bình thường, nhưng <strong>không có cận dưới</strong> nên không chứng minh được tối ưu.
                Muốn biết GA hơn/kém CP-SAT ở đâu, bấm &ldquo;So sánh hiệu năng&rdquo; bên dưới.
              </p>
            ) : null}
          </div>

          {missing.length ? (
            <p id="missing-schedule-inputs" role="status" className="mt-4 text-[13px] text-amber-700">
              Chưa thể xếp lịch vì thiếu {missing.join(", ")}.{" "}
              <Link href="/exam-data" className="underline">Mở Dữ liệu kỳ thi</Link>
            </p>
          ) : null}
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-ink-100 pt-4">
            <Button variant="primary" onClick={solve} disabled={running || missing.length > 0} aria-describedby={missing.length ? "missing-schedule-inputs" : undefined}>
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {running
                ? algorithm === "both"
                  ? "Đang chạy 2 thuật toán…"
                  : "Đang xếp lịch…"
                : algorithm === "both"
                  ? "Tạo bản nháp (chạy cả 2 thuật toán)"
                  : algorithm === "ga"
                    ? "Tạo bản nháp bằng GA"
                    : "Tạo bản nháp"}
            </Button>
            <Link href="/algorithm-compare?auto=1">
              <Button variant="secondary" size="sm">
                So sánh hiệu năng
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
            <Link href="/published-schedule" className="ml-auto">
                <Button variant="secondary" size="sm">
                  Xem lịch công bố
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
          </div>

          {error ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-lg bg-rose-50 px-3.5 py-2.5 text-[12.5px] text-rose-800 ring-1 ring-inset ring-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="flex-1 leading-relaxed">{error}</span>
            </div>
          ) : null}
          {success ? (
            <p className="mt-4 rounded-lg bg-emerald-50 px-3.5 py-2.5 text-[12.5px] text-emerald-800 ring-1 ring-inset ring-emerald-200">
              {success}
            </p>
          ) : null}
        </Card>

        <Card>
          <CardHeader
            title="Dữ liệu sẽ đưa vào xếp lịch"
          />
          <ul className="mt-4 space-y-2.5">
            {[
              {
                label: "Học phần cần xếp",
                value: `${SUBJECTS.length} học phần`,
                icon: <GraduationCap className="h-3.5 w-3.5" />,
              },
              {
                label: "Phòng thi dùng được",
                value: `${working.length} phòng`,
                icon: <DoorOpen className="h-3.5 w-3.5" />,
              },
              {
                label: "Ngày thi",
                value: `${examDays} ngày · 4 ca/ngày`,
                icon: <CalendarDays className="h-3.5 w-3.5" />,
              },
              {
                label: "Lượt đăng ký môn",
                value: `${ENROLLMENT.length} lượt`,
                icon: <Users className="h-3.5 w-3.5" />,
              },
            ].map((r) => (
              <li
                key={r.label}
                className="flex items-center justify-between rounded-lg border border-ink-200 px-3 py-2"
              >
                <span className="flex items-center gap-2 text-[12.5px] text-ink-600">
                  <span className="text-ink-400">{r.icon}</span>
                  {r.label}
                </span>
                <span className="tabular-nums text-[13px] font-semibold text-ink-900">{r.value}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11.5px] leading-relaxed text-ink-400">
            Nếu dữ liệu chưa đúng, vào mục &ldquo;Dữ liệu xếp lịch&rdquo; để xem chi tiết.
          </p>
        </Card>
      </div>

      <Card className="mt-4"><CardHeader title="Phương án chờ duyệt" desc={`So với lịch đang công bố ${published ? "#"+published.maPa : "(chưa có)"}.`}/>
        {!drafts.length && <p>Chưa có bản nháp.</p>}
        {drafts.map(d=><div className="flex flex-wrap items-center gap-3 border-b py-3 text-sm" key={d.id}>
          <strong>#{d.id} · {d.title}</strong><span>{d.total} lượt · {d.roomSessions} ca phòng · cao điểm {d.peakRooms} phòng</span>
          <span>{d.dailyExcess} lượt vượt hai môn/ngày · {d.shortRest} lượt nghỉ dưới 60 phút</span>
          {published && <span>{d.days} đổi ngày · {d.times} đổi ca cùng ngày · {d.roomsOnly} chỉ đổi phòng</span>}
          <Button variant="secondary" size="sm" onClick={()=>viewDraft(d.id)}>Xem ca thi</Button>
          <Button size="sm" disabled={running || d.base !== (published?.maPa ?? 0)} onClick={()=>publish(d.id)}>{d.base === (published?.maPa ?? 0) ? "Duyệt và công bố" : "Lịch gốc đã thay đổi"}</Button></div>)}
        {!!previewId && <div className="mt-3"><h3>Ca thi trong phương án #{previewId}</h3>
          <table className="table-base"><thead><tr><th>Ngày</th><th>Giờ</th><th>Môn</th><th>Phòng</th><th>Sĩ số</th></tr></thead>
          <tbody>{preview.map(s=><tr key={s.id}><td>{s.day}</td><td>{s.start} - {s.finish}</td><td>{s.subject}</td><td>{s.room}</td><td>{s.total}</td></tr>)}</tbody></table>
        </div>}</Card>
      {result ? (
        <div className="mt-4 animate-rise">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge tone={statusOf(result.stats.status).tone}>
              {statusOf(result.stats.status).text}
            </Badge>
            <Badge tone="neutral">Thuật toán: {result.stats.algorithm ?? "CP-SAT"}</Badge>
            <span className="text-[12.5px] text-ink-500">
              Xếp lúc {formatDateTime(result.ranAt)} · mất {result.stats.solveTime.toFixed(1)} giây
            </span>
            <Link href="/algorithm-compare?auto=1" className="ml-auto">
              <Button variant="secondary" size="sm">
                So sánh hiệu năng
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
            <Button variant="ghost" size="sm" onClick={clearResult}>
              Xoá kết quả này
            </Button>
          </div>

          <p className="mb-3 rounded-lg bg-ink-50 px-3.5 py-3 text-[13px] leading-relaxed text-ink-700 ring-1 ring-inset ring-ink-200">
            {summarizeResult({
              totalSubjects: SUBJECTS.length,
              scheduledSubjects,
              unscheduledSubjects: result.stats.unscheduledSubjects,
              sessions: result.sessions.length,
              roomsOpened: result.stats.roomsOpened,
              days: examDays,
              studentsPlaced: result.registrations.length,
              totalStudents: 0,
            })}
          </p>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat
              label="Ca thi đã xếp"
              value={`${result.sessions.length} ca`}
              hint={`Dùng ${result.stats.roomsOpened} phòng`}
              tone="success"
            />
            <Stat
              label="Học phần đã xếp"
              value={`${scheduledSubjects}/${SUBJECTS.length}`}
              hint={
                result.stats.unscheduledSubjects
                  ? `Còn ${result.stats.unscheduledSubjects} học phần chưa xếp được`
                  : "Đủ toàn bộ học phần"
              }
              tone={result.stats.unscheduledSubjects ? "warning" : "success"}
            />
            <Stat
              label="Sinh viên đã có chỗ"
              value={`${result.registrations.length}`}
              hint={`${result.registrations.length} lượt đăng ký được xếp`}
              tone="info"
            />
            <Stat
              label="Chất lượng phương án"
              value={statusOf(result.stats.status).text}
              hint={statusOf(result.stats.status).plain}
              tone={statusOf(result.stats.status).tone}
            />
          </div>

          <details className="mt-3 rounded-lg border border-ink-200 bg-white px-3.5 py-3">
            <summary className="cursor-pointer text-[12px] font-medium text-ink-600">
              Thông số kỹ thuật của lần chạy
            </summary>
            <dl className="mt-2.5 grid gap-x-6 gap-y-1.5 text-[11.5px] sm:grid-cols-2">
              {[
                ["Trạng thái bộ giải", result.stats.status],
                ["Giá trị hàm mục tiêu", result.stats.objective.toFixed(1)],
                ["Cận dưới", result.stats.bestBound.toFixed(1)],
                ["Lượt vượt hai môn/ngày", String(result.stats.dailyExcess ?? "—")],
                ["Khoảng nghỉ dưới 60 phút", String(result.stats.shortRest ?? "—")],
                ["Số phòng lúc cao điểm", String(result.stats.peakRooms ?? "—")],
                ["Số ca phòng", String(result.stats.sessions)],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-ink-400">{k}</dt>
                  <dd className="tabular-nums font-medium text-ink-700">{v}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      ) : null}
    </>
  );
}
