"use client";
import { PAGE_TITLES } from "@/lib/page-titles";
import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, Check, Play, Loader2 } from "lucide-react";
import { useDataset } from "@/lib/dataset";
import { useApp } from "@/lib/store";
import { checkExams } from "@/lib/check-exams";
import { SCHEDULING_PROFILES, profileName } from "@/lib/data";
import { formatDateTime, HINH_THUC_LABEL } from "@/lib/utils";
import { statusOf } from "@/lib/labels";
import { performanceScores } from "@/lib/performance";
import type { SolverParams } from "@/lib/types";
import {
  Button,
  Card,
  CardHeader,
  Field,
  PageHeader,
  Badge,
  Stat,
  inputClass,
  selectClass,
} from "@/components/ui";

const VIOLATION_LABELS: Record<string, string> = {
  vuot_suc_chua: "Vượt sức chứa phòng",
  thieu_phan_mem: "Thiếu phần mềm phòng thi",
  phong_bao_tri: "Dùng phòng đang bảo trì",
  sai_loai_phong: "Sai loại phòng thi (giấy/máy)",
  phong_trung_gio: "Phòng trùng khung giờ",
  sv_trung_khung: "Sinh viên trùng khung giờ",
  so_may_ngoai_phong: "Số máy ngoài sức chứa",
};

export default function CreatePlan() {
  const data = useDataset();
  const { params, saveParams, runSolver, result, clearResult } = useApp();
  const [draft, setDraft] = useState(params);
  /** Thuật toán dùng cho lần xếp này: "both" (mặc định, chạy song song), CP-SAT hoặc GA. */
  const algorithm = draft.algorithm ?? "both";
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("");
  const [created, setCreated] = useState(false);
  useEffect(() => setQuery(new URLSearchParams(location.search).get("subject") ?? ""), []);
  const [running, setRunning] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const SUBJECTS = data.subjects;
  const sameSlot = draft.sameSlot ?? SUBJECTS.filter((s) => s.hinhThuc === "Paper").map((s) => s.maMon);
  const { courses, blocked, errors, issues, warnings } = checkExams(data, sameSlot);
  const filtered = courses.filter(
    ({ subject: s }) =>
      (!mode || mode === s.hinhThuc) &&
      (s.maMon + " " + s.tenMon).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const examDays = new Set(data.slots.map((s) => s.ngayThi)).size;
  const scheduledSubjects = new Set(result?.sessions.map((s) => s.maMon)).size;
  const comparisonPerf = result?.comparison
    ? performanceScores(
        result.comparison.cp_sat as unknown as Record<string, unknown>,
        result.comparison.ga as unknown as Record<string, unknown>,
      )
    : null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(params);
  function update<K extends keyof SolverParams>(key: K, value: SolverParams[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setMessage("");
    setError("");
  }
  function mark(codes: string[], checked: boolean) {
    const selected = new Set(sameSlot);
    for (const code of codes)
      if (checked) selected.add(code);
      else selected.delete(code);
    update("sameSlot", [...selected]);
  }
  async function submit(run: boolean) {
    if (running || (run && blocked)) return;
    setCreated(false);
    saveParams(draft);
    setError("");
    if (!run) {
      setMessage("Đã lưu cấu hình trên trình duyệt này.");
      return;
    }
    setMessage("");
    setSeconds(0);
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
    try {
      const response = await runSolver({
        ...draft,
        sameSlot,
        algorithm,
        gaPopulation: draft.gaPopulation ?? 40,
      });
      if (response.ok) {
        setCreated(true);
        setMessage(response.message);
      } else setError(response.message);
    } finally {
      setRunning(false);
    }
  }
  if (data.loading) return <p>Đang tải dữ liệu…</p>;
  if (data.error) return <Button onClick={data.reload}>Không tải được dữ liệu. Thử lại</Button>;
  return (
    <>
      <PageHeader
        eyebrow="Lập và duyệt lịch"
        title={PAGE_TITLES["schedule-run"]}
        desc="Kết quả được lưu thành bản nháp. Sinh viên chỉ thấy lịch sau khi công bố."
        action={
          <Link className="text-sm font-medium text-accent-700" href="/review">
            Xem phương án chờ duyệt →
          </Link>
        }
      />
      <form
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          void submit((e.nativeEvent as SubmitEvent).submitter?.id === "run");
        }}
      >
        <fieldset disabled={running} className="min-w-0">
          <h2 className="mb-3 text-base font-semibold text-ink-900">Mục tiêu xếp lịch</h2>
          <div className="grid gap-3 sm:grid-cols-3 mb-4">
            {SCHEDULING_PROFILES.map((p) => {
              const active = profileName(draft) === p.title;
              return (
                <button
                  type="button"
                  key={p.title}
                  aria-pressed={active}
                  className={
                    "focus-ring rounded-xl p-4 border text-left " +
                    (active
                      ? "bg-accent-50 border-accent-500 ring-1 ring-accent-500"
                      : "border-ink-200 bg-white hover:border-accent-300")
                  }
                  onClick={() => {
                    setDraft({ ...draft, ...p.weights });
                    setMessage("");
                    setError("");
                  }}
                >
                  <strong className="flex justify-between text-sm">
                    {p.title}
                    {active && <Check size={17} />}
                  </strong>
                  <p className="text-[13px] mt-2 text-ink-600">{p.desc}</p>
                </button>
              );
            })}
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_310px] items-start">
            <Card>
              <CardHeader
                title="Học phần yêu cầu thi cùng giờ"
                desc="Với mỗi môn được chọn, tất cả sinh viên thi cùng giờ, có thể ở nhiều phòng. Các môn còn lại được phép tách ca."
              />
              <div className="flex flex-wrap gap-2 my-3">
                <input
                  aria-label="Tìm học phần"
                  placeholder="Tên hoặc mã học phần"
                  className={inputClass + " flex-1 min-w-40"}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {(query || mode) && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setQuery("");
                      setMode("");
                    }}
                  >
                    Bỏ lọc
                  </Button>
                )}
                <select
                  aria-label="Hình thức thi"
                  className={selectClass + " sm:max-w-48"}
                  value={mode}
                  onChange={(e) => setMode(e.target.value)}
                >
                  <option value="">Mọi hình thức</option>
                  {Object.entries(HINH_THUC_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 bg-ink-50 p-2 text-sm font-medium">
                <input
                  type="checkbox"
                  disabled={!filtered.length}
                  checked={filtered.length > 0 && filtered.every((c) => c.common)}
                  onChange={(e) =>
                    mark(
                      filtered.map((c) => c.subject.maMon),
                      e.target.checked,
                    )
                  }
                />
                Chọn cả {filtered.length} môn đang hiển thị
              </label>
              <div className="max-h-64 overflow-auto divide-y divide-ink-100">
                {filtered.map(({ subject: s, common, count, capacity, error, warning }) => (
                  <label
                    key={s.maMon}
                    className="flex items-center gap-3 py-2 px-2 cursor-pointer hover:bg-accent-50 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={common}
                      onChange={(e) => mark([s.maMon], e.target.checked)}
                    />
                    <span className="flex-1">
                      {s.tenMon}
                      <small className="block text-ink-500">
                        {s.maMon} · {HINH_THUC_LABEL[s.hinhThuc]}
                      </small>
                      {(error || warning) && (
                        <span className={error ? "text-rose-700" : "text-amber-700"}>{error || warning}</span>
                      )}
                    </span>
                    <span className="text-right text-xs">
                      {count} sinh viên<small className="block text-xs text-ink-600">{capacity} chỗ/ca</small>
                    </span>
                  </label>
                ))}
                {!filtered.length && <p className="py-3 text-sm">Không tìm thấy học phần.</p>}
              </div>
            </Card>
            <Card className="space-y-3 text-sm">
              <CardHeader title="Thông tin phương án" />
              {Object.entries({
                "Mục tiêu": profileName(draft),
                "Thi cùng giờ": courses.filter((c) => c.common).length + " / " + courses.length + " môn",
                "Đăng ký": data.enrollment.length + " lượt",
                "Thời gian thi": examDays + " ngày · " + data.slots.length + " ca",
                "Giới hạn chạy": draft.timeLimit + " giây",
              }).map(([label, v]) => (
                <div key={label} className="flex justify-between gap-2">
                  <span className="text-ink-500">{label}</span>
                  <strong className="text-right font-medium">{v}</strong>
                </div>
              ))}
              <div className="border-t pt-3">
                <Badge tone={blocked ? "danger" : warnings.length ? "warning" : "success"}>
                  {blocked
                    ? issues.length + errors.length + " lỗi cần xử lý"
                    : warnings.length
                      ? warnings.length + " cảnh báo"
                      : "Đã kiểm tra phòng và ca"}
                </Badge>
                <div aria-live="polite" className="max-h-40 overflow-auto">
                  {issues.map((line, i) => (
                    <p className="mt-2 text-rose-700" key={i}>
                      {line}
                    </p>
                  ))}
                  {errors.map((c) => (
                    <div key={c.subject.maMon} className="mt-2">
                      <strong>{c.subject.tenMon}</strong>
                      <p className={c.error ? "text-rose-700" : "text-amber-800"}>{c.error || c.warning}</p>
                      {c.canSplit ? (
                        <>
                          <p>Chỉ chia ca nếu quy định của môn cho phép.</p>
                          <Button
                            size="sm"
                            type="button"
                            className="mt-2"
                            onClick={() => mark([c.subject.maMon], false)}
                          >
                            Cho phép chia ca · {c.subject.maMon}
                          </Button>
                        </>
                      ) : (
                        <p>{c.advice}</p>
                      )}
                    </div>
                  ))}
                  {!!warnings.length && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-amber-800">Xem lưu ý trước khi chạy</summary>
                      {warnings.map((c) => (
                        <p key={c.subject.maMon} className="mt-2">
                          {c.subject.tenMon} · {c.warning}. {c.advice}
                        </p>
                      ))}
                    </details>
                  )}
                </div>
                {(blocked && !errors.every((c) => c.canSplit)) || issues.length > 0 ? (
                  <Link className="mt-2 block text-accent-700 underline" href="/exam-data">
                    Đối chiếu dữ liệu kỳ thi
                  </Link>
                ) : null}
                {dirty && <p className="mt-2 text-ink-600">Thiết lập mới chưa lưu.</p>}
              </div>
              <div className="border-t pt-3">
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
                      onClick={() => update("algorithm", option.key)}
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
              <Button
                id="run"
                type="submit"
                className="w-full"
                variant="primary"
                disabled={blocked || running}
              >
                {running ? <Loader2 className="animate-spin" size={16} /> : <Play size={16} />}
                {running
                  ? "Đang xử lý · " + seconds + " giây"
                  : algorithm === "both"
                    ? "Xếp lịch cả 2 thuật toán và lưu bản nháp"
                    : algorithm === "ga"
                      ? "Xếp lịch bằng GA và lưu bản nháp"
                      : "Xếp lịch và lưu bản nháp"}
              </Button>
              <Link href="/algorithm-compare?auto=1">
                <Button type="button" variant="secondary" size="sm" className="w-full">
                  So sánh hiệu năng
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
              {dirty && (
                <Button type="submit" className="w-full">
                  Lưu thiết lập trên máy này
                </Button>
              )}
              {dirty && (
                <Button type="button" variant="ghost" onClick={() => setDraft(params)}>
                  Khôi phục thiết lập đã lưu
                </Button>
              )}
              {error && (
                <p role="alert" className="text-rose-700">
                  {error}
                </p>
              )}
              {message && (
                <p role="status" className="text-emerald-800">
                  {message}{" "}
                  {created && (
                    <Link href="/review" className="underline">
                      Duyệt và công bố lịch thi
                    </Link>
                  )}
                </p>
              )}
            </Card>
          </div>
          <details
            className="mt-4"
            onInvalidCapture={(e) => {
              e.currentTarget.open = true;
            }}
          >
            <summary className="mb-3 cursor-pointer text-sm font-semibold text-ink-700">
              Cấu hình nâng cao
            </summary>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Trọng số tối ưu" desc="Đặt số cao hơn để tăng mức ưu tiên. Đặt 0 để bỏ qua." />
                <div className="mt-4 space-y-4">
                  <Field
                    label="Thi quá hai môn trong ngày"
                    hint="Mỗi môn kể từ môn thứ ba của một sinh viên trong ngày."
                  >
                    <input
                      type="number"
                      step={0.5}
                      min={0}
                      className={inputClass}
                      required
                      value={draft.dailyWeight}
                      onChange={(e) => update("dailyWeight", Number(e.target.value))}
                    />
                  </Field>
                  <Field label="Nghỉ dưới một giờ" hint="Hai bài kế tiếp trong ngày cách nhau dưới 60 phút.">
                    <input
                      type="number"
                      step={0.5}
                      min={0}
                      className={inputClass}
                      required
                      value={draft.restWeight}
                      onChange={(e) => update("restWeight", Number(e.target.value))}
                    />
                  </Field>
                  <Field
                    label="Số lượt sử dụng phòng"
                    hint="Mỗi lần dùng một phòng cho một ca thi được tính là một lượt."
                  >
                    <input
                      type="number"
                      step={0.5}
                      min={0}
                      className={inputClass}
                      required
                      value={draft.roomWeight}
                      onChange={(e) => update("roomWeight", Number(e.target.value))}
                    />
                  </Field>
                  <p>Hệ thống chỉ lưu bản nháp khi đã xếp đủ lượt đăng ký.</p>
                </div>
              </Card>

              <Card>
                <CardHeader title="Thiết lập bộ giải" desc="Đặt thời gian tối đa cho một lần chạy." />
                <div className="mt-4 space-y-4">
                  <Field label="Thời gian chạy tối đa (giây)" hint="Càng lâu càng có cơ hội tìm lịch gọn hơn.">
                    <input
                      type="number"
                      min={1}
                      max={600}
                      className={inputClass}
                      required
                      value={draft.timeLimit}
                      onChange={(e) => update("timeLimit", Number(e.target.value))}
                    />
                  </Field>
                  <Field label="Số luồng xử lý" hint="Có thể giữ giá trị mặc định.">
                    <input
                      type="number"
                      min={1}
                      max={32}
                      className={inputClass}
                      required
                      value={draft.workers}
                      onChange={(e) => update("workers", Number(e.target.value))}
                    />
                  </Field>
                  <Field
                    label="Giá trị khởi tạo (seed)"
                    hint="Đổi giá trị để thử cách xếp khác trên cùng dữ liệu."
                  >
                    <input
                      type="number"
                      className={inputClass}
                      required
                      value={draft.seed}
                      onChange={(e) => update("seed", Number(e.target.value))}
                    />
                  </Field>
                </div>
              </Card>
            </div>
          </details>
        </fieldset>
      </form>
      {result && created && !dirty ? (
        <div className="mt-4 animate-rise">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge tone={statusOf(result.stats.status).tone}>{statusOf(result.stats.status).text}</Badge>
            <Badge tone="neutral">Thuật toán: {result.stats.algorithm ?? "CP-SAT"}</Badge>
            <span className="text-[12.5px] text-ink-500">
              Xếp lúc {formatDateTime(result.ranAt)} · mất{" "}
              {result.stats.solveTime.toFixed(1)} giây
            </span>
            <Link href="/algorithm-compare?auto=1" className="ml-auto">
              <Button variant="secondary" size="sm">
                So sánh hiệu năng
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
            <Button variant="ghost" size="sm" onClick={clearResult}>
              Đóng phần kết quả
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Stat
              label="Lượt phòng đã xếp"
              value={`${result.sessions.length} lượt`}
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
              value={new Set(result.registrations.map((r) => r.maSv)).size}
              hint={`${result.registrations.length} lượt đăng ký được xếp`}
              tone="info"
            />
            <Stat
              label="Trạng thái bộ giải"
              value={statusOf(result.stats.status).text}
              hint={statusOf(result.stats.status).plain}
              tone={statusOf(result.stats.status).tone}
            />
          </div>

          <details className="mt-3 rounded-lg border border-ink-200 bg-white px-3.5 py-3">
            <summary className="cursor-pointer text-[12px] font-medium text-ink-600">
              Kết quả tối ưu
            </summary>
            <dl className="mt-2.5 grid gap-x-6 gap-y-1.5 text-[11.5px] sm:grid-cols-2">
              {([
                ["Trạng thái bộ giải", result.stats.status],
                [
                  result.comparison ? "Chi phí chung" : "Giá trị hàm mục tiêu",
                  result.stats.objective.toFixed(1),
                ],
                ...(result.comparison
                  ? []
                  : [["Cận dưới", result.stats.bestBound.toFixed(1)] as [string, string]]),
                ["Lượt vượt hai môn/ngày", String(result.stats.dailyExcess ?? "—")],
                ["Khoảng nghỉ dưới 60 phút", String(result.stats.shortRest ?? "—")],
                ["Số phòng lúc cao điểm", String(result.stats.peakRooms ?? "—")],
                ["Số lượt sử dụng phòng", String(result.stats.sessions)],
              ] as [string, string][]).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-ink-400">{k}</dt>
                  <dd className="tabular-nums font-medium text-ink-700">{v}</dd>
                </div>
              ))}
            </dl>
          </details>

          {result.comparison ? (
            <Card className="mt-3">
              <CardHeader
                title="Hiệu năng hai thuật toán"
                desc={`Cùng dữ liệu, cùng hàm mục tiêu · chương trình chọn: ${result.comparison.verdict}`}
              />
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-[12.5px]">
                  <thead>
                    <tr className="border-b border-ink-200 text-left text-[11.5px] uppercase tracking-wide text-ink-400">
                      <th className="py-2 pr-3 font-medium">Tiêu chí</th>
                      <th className="py-2 pr-3 font-medium">CP-SAT</th>
                      <th className="py-2 font-medium">GA</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ...(comparisonPerf
                        ? [[
                            "Điểm hiệu suất tổng hợp",
                            comparisonPerf.cp.score ?? "—",
                            comparisonPerf.ga.score ?? "—",
                          ]]
                        : []),
                      ["Trạng thái", result.comparison.cp_sat.status, result.comparison.ga.status],
                      ["Lượt đăng ký", result.comparison.instance.enrollments, result.comparison.instance.enrollments],
                      ["Lượt đã xếp", result.comparison.cp_sat.registrations, result.comparison.ga.registrations],
                      ["Lượt chưa xếp", result.comparison.cp_sat.unscheduled, result.comparison.ga.unscheduled],
                      ["Vi phạm ràng buộc", result.comparison.cp_sat.total_violations, result.comparison.ga.total_violations],
                      ["Vượt hai môn/ngày", result.comparison.cp_sat.daily_excess, result.comparison.ga.daily_excess],
                      ["Nghỉ dưới 60 phút", result.comparison.cp_sat.short_rest, result.comparison.ga.short_rest],
                      ["Ca phòng", result.comparison.cp_sat.room_sessions, result.comparison.ga.room_sessions],
                      ["Phòng cao điểm", result.comparison.cp_sat.peak_rooms, result.comparison.ga.peak_rooms],
                      ["Thời gian chạy (giây)", result.comparison.cp_sat.wall_time, result.comparison.ga.wall_time],
                      ["Hàm mục tiêu", result.comparison.cp_sat.cost ?? result.comparison.cp_sat.objective ?? "—", result.comparison.ga.cost ?? result.comparison.ga.objective ?? "—"],
                      ["Khả thi", result.comparison.cp_sat.feasible ? "Đạt" : "Không", result.comparison.ga.feasible ? "Đạt" : "Không"],
                    ].map(([label, cp, ga]) => (
                      <tr key={String(label)} className="border-b border-ink-100 last:border-0">
                        <td className="py-2 pr-3 text-ink-600">{label}</td>
                        <td className="py-2 pr-3 tabular-nums font-semibold text-ink-800">{cp}</td>
                        <td className="py-2 tabular-nums font-semibold text-ink-800">{ga}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(() => {
                const cp = result.comparison.cp_sat.violations ?? {};
                const ga = result.comparison.ga.violations ?? {};
                const keys = [...new Set([...Object.keys(cp), ...Object.keys(ga)])];
                if (!keys.length) return null;
                return (
                  <div className="mt-3 overflow-x-auto border-t border-ink-100 pt-3">
                    <p className="mb-2 text-[12px] font-medium text-ink-700">Vi phạm theo loại</p>
                    <table className="w-full min-w-[420px] border-collapse text-[12px]">
                      <thead>
                        <tr className="border-b border-ink-200 text-left text-[11px] uppercase tracking-wide text-ink-400">
                          <th className="py-2 pr-3 font-medium">Loại</th>
                          <th className="py-2 pr-3 font-medium">CP-SAT</th>
                          <th className="py-2 font-medium">GA</th>
                        </tr>
                      </thead>
                      <tbody>
                        {keys.map((key) => (
                          <tr key={key} className="border-b border-ink-100 last:border-0">
                            <td className="py-2 pr-3 text-ink-600">{VIOLATION_LABELS[key] ?? key}</td>
                            <td className="py-2 pr-3 tabular-nums font-semibold text-ink-800">{cp[key] ?? 0}</td>
                            <td className={`py-2 tabular-nums font-semibold ${(ga[key] ?? 0) > 0 ? "text-rose-700" : "text-ink-800"}`}>
                              {ga[key] ?? 0}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })()}

              {result.comparison.cp_sat.feasible === false || result.comparison.ga.feasible === false ? (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11.5px] leading-relaxed text-amber-800">
                  Phương án có vi phạm ràng buộc cứng <strong>không dùng được</strong>, kể cả khi hàm mục tiêu
                  thấp hơn. Kiểm tra cột &ldquo;Vi phạm ràng buộc&rdquo; và bảng vi phạm theo loại.
                </p>
              ) : null}
            </Card>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
