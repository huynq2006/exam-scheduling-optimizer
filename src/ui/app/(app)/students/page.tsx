"use client";
import { PAGE_TITLES } from "@/lib/page-titles";
import { StatusForm } from "@/components/status-form";
import Link from "next/link";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Download, Search, Users, X } from "lucide-react";
import { useDataset } from "@/lib/dataset";
import { useAllStatuses, useStatusMutations } from "@/lib/exam-status";
import { cn, formatDateTime } from "@/lib/utils";
import { rowToneClass } from "@/lib/labels";
import type { ExamStatus } from "@/lib/types";
import { StatusPill } from "@/components/status-ui";
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  PageHeader,
  Table,
  Tabs,
  inputClass,
  selectClass,
} from "@/components/ui";

type TabId = "all" | "no-fee" | "banned";

const TABS: Array<{ id: TabId; label: string; desc: string; status?: ExamStatus }> = [
  {
    id: "all",
    label: "Tất cả sinh viên",
    desc: "Tra theo mã sinh viên, họ tên, lớp hoặc học phần.",
  },
  {
    id: "no-fee",
    label: "Chưa nộp học phí",
    desc: "Sinh viên chưa nộp học phí.",
    status: "CHUA_NOP_HOC_PHI",
  },
  {
    id: "banned",
    label: "Cấm thi",
    desc: "Sinh viên bị cấm thi.",
    status: "CAM_THI",
  },
];

interface StudentRow {
  maSv: string;
  hoTen: string;
  lop: string;
  khoa: string;
  email: string;
  soMonDangKy: number;
  trangThai: ExamStatus | null;
  lyDo: string | null;
  monBiAnhHuong: string[];
}

export default function QueryPage() {
  const { subjects, enrollment, loading: datasetLoading, error: datasetError } = useDataset();
  const coursesByStudent = useMemo(() => {
    const courses = new Map<string, string[]>();
    for (const { maSv, maMon } of enrollment) {
      const list = courses.get(maSv);
      if (list) list.push(maMon);
      else courses.set(maSv, [maMon]);
    }
    return courses;
  }, [enrollment]);
  const subjectNames = useMemo(
    () => new Map(subjects.map(({ maMon, tenMon }) => [maMon, tenMon])),
    [subjects],
  );
  const { statuses, loading: statusLoading, error: statusError, reload: reloadStatuses } = useAllStatuses();
  const { busy, error: mutateError, setError: resetMutationError, setStatus, clearStatus } = useStatusMutations(reloadStatuses);

  const [tab, setTab] = useState<TabId>("all");
  const [keyword, setKeyword] = useState("");
  const [maMon, setMaMon] = useState("");
  const [lop, setLop] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const selectedStatuses = expanded ? statuses.filter(({ maSv }) => maSv === expanded) : [];

  const [page, setPage] = useState(0);
  const size = 25;
  const [rows, setRows] = useState<StudentRow[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const activeTab = TABS.find((t) => t.id === tab)!;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        if (keyword.trim()) qs.set("q", keyword.trim());
        if (maMon) qs.set("maMon", maMon);
        if (lop) qs.set("lop", lop);
        if (activeTab.status) qs.set("trangThai", activeTab.status);

        const found: StudentRow[] = [];
        const batch = 200;
        qs.set("limit", String(batch));
        let options: string[] = [];
        while (!signal?.aborted) {
          qs.set("offset", String(found.length));
          const res = await fetch(`/api/students?${qs.toString()}`, { cache: "no-store", signal });
          const body = await res.json();
          if (!res.ok) throw new Error(body?.detail ?? body?.error ?? `Lỗi ${res.status}`);
          const part: StudentRow[] = body.students ?? [];
          if (found.length && part[0]?.maSv === found[0]?.maSv)
            throw new Error("Không tải được trang tiếp theo.");
          found.push(...part);
          options = body.classes ?? [];
          if (part.length < batch) break;
        }
        if (signal?.aborted) return;
        setRows(found);
        setPage((n) => Math.max(0, Math.min(n, Math.ceil(found.length / size) - 1)));
        setClasses(options);
      } catch (err) {
        if (!signal?.aborted) setError((err as Error).message);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [keyword, maMon, lop, activeTab.status],
  );

  // Đổi tab thì tra ngay; gõ từ khoá thì chờ một nhịp cho khỏi bắn request mỗi phím.
  useEffect(() => {
    const controller = new AbortController();
    setEditing(null);
    setExpanded(null);
    setLoading(true);
    setPage(0);
    const t = setTimeout(() => load(controller.signal), keyword ? 300 : 0);
    return () => {
      controller.abort();
      clearTimeout(t);
    };
  }, [load, keyword]);

  const counts = useMemo(
    () => ({
      camThi: new Set(statuses.filter((s) => s.trangThai === "CAM_THI").map((s) => s.maSv)).size,
      chuaNop: new Set(statuses.filter((s) => s.trangThai === "CHUA_NOP_HOC_PHI").map((s) => s.maSv)).size,
    }),
    [statuses],
  );

  function exportCsv() {
    const header = "ma_sv,ho_ten,lop,khoa,so_mon,trang_thai,ly_do";
    const lines = rows.map((r) =>
      [
        r.maSv,
        `"${r.hoTen.replace(/"/g, '""')}"`,
        r.lop,
        `"${r.khoa.replace(/"/g, '""')}"`,
        r.soMonDangKy,
        r.trangThai ?? "BINH_THUONG",
        `"${(r.lyDo ?? "").replace(/"/g, '""')}"`,
      ].join(","),
    );
    const blob = new Blob([`\uFEFF${[header, ...lines].join("\n")}`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `truy-van-${tab}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const hasFilter = keyword.trim() || maMon || lop || tab !== "all";

  return (
    <>
      <PageHeader
        eyebrow="Chuẩn bị kỳ thi"
        title={PAGE_TITLES["students"]}
        desc="Sinh viên bị cấm thi hoặc chưa nộp học phí vẫn có tên trong danh sách phòng."
        action={
          <div className="flex flex-wrap gap-2">
            <Link className="primary-link" href="/exam-status-import">
              Nhập trạng thái dự thi từ CSV
            </Link>
            <Button variant="secondary" onClick={exportCsv} disabled={loading || !!error || !rows.length}>
              <Download className="h-4 w-4" />
              Xuất kết quả (.csv)
            </Button>
          </div>
        }
      />

      {statusError && <Button onClick={reloadStatuses}>Không tải được trạng thái dự thi. Thử lại</Button>}
      {notice && (
        <p role="status" className="p-3 bg-emerald-50 text-emerald-800 text-sm">
          {notice}
        </p>
      )}
      <Tabs
        className="mt-4"
        value={tab}
        onChange={setTab}
        items={TABS.map((t) => ({
          id: t.id,
          label: t.label,
          count:
            statusLoading || statusError || keyword || maMon || lop
              ? undefined
              : t.id === "no-fee"
                ? counts.chuaNop
                : t.id === "banned"
                  ? counts.camThi
                  : undefined,
        }))}
      />

      <Card className="mt-3">
        <div className="grid gap-3 sm:grid-cols-[1.5fr_1fr_1fr]">
          <Field label="Tìm sinh viên">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-300" />
              <input
                className={cn(inputClass, "pl-8")}
                placeholder="Mã sinh viên, họ tên, lớp hoặc môn"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </div>
          </Field>
          <Field label="Học phần">
            <select className={selectClass} value={maMon} onChange={(e) => setMaMon(e.target.value)}>
              <option value="">Tất cả học phần</option>
              {subjects.map((s) => (
                <option key={s.maMon} value={s.maMon}>
                  {s.maMon} · {s.tenMon}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Lớp">
            <select className={selectClass} value={lop} onChange={(e) => setLop(e.target.value)}>
              <option value="">Tất cả lớp</option>
              {classes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {hasFilter ? (
          <div className="mt-2 flex justify-end">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setKeyword("");
                setMaMon("");
                setLop("");
                setTab("all");
              }}
            >
              <X className="h-3.5 w-3.5" />
              Xoá bộ lọc
            </Button>
          </div>
        ) : null}
      </Card>

      <Card className="mt-4" padded={false}>
        <div className="p-5 pb-3">
          <CardHeader
            title={loading ? "Đang tìm…" : error ? "Không tải được danh sách" : `${rows.length} sinh viên`}
            action={
              !loading && !error && rows.length > size ? (
                <div className="flex items-center gap-2 text-xs">
                  <Button
                    size="sm"
                    disabled={page === 0 || busy}
                    onClick={() => {
                      setPage(page - 1);
                      setEditing(null);
                      setExpanded(null);
                    }}
                  >
                    Trang trước
                  </Button>
                  <span>
                    {page + 1} / {Math.ceil(rows.length / size)}
                  </span>
                  <Button
                    size="sm"
                    disabled={(page + 1) * size >= rows.length || busy}
                    onClick={() => {
                      setPage(page + 1);
                      setEditing(null);
                      setExpanded(null);
                    }}
                  >
                    Trang sau
                  </Button>
                </div>
              ) : undefined
            }
          />
        </div>

        {loading ? (
          <p className="py-12 text-center text-[13px] text-ink-500">Đang truy vấn…</p>
        ) : error ? (
          <div className="py-10 text-center">
            <p className="text-[13px] font-medium text-rose-700">Không truy vấn được</p>
            <p className="mx-auto mt-1.5 max-w-md text-[12px] text-ink-500">{error}</p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={() => void load()}>
              Thử lại
            </Button>
          </div>
        ) : rows.length ? (
          <Table className="student-results">
            <thead>
              <tr>
                <th>Mã SV</th>
                <th>Họ và tên</th>
                <th>Lớp</th>
                <th>Khoa</th>
                <th className="text-center">Số học phần</th>
                <th>Trạng thái dự thi</th>
                <th>Ghi chú</th>
                <th className="text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(page * size, (page + 1) * size).map((r) => (
                <Fragment key={r.maSv}>
                  <tr className={cn("student-line", rowToneClass(r.trangThai))}>
                    <td className="whitespace-nowrap font-mono text-[12px] text-ink-600">{r.maSv}</td>
                    <td className="whitespace-nowrap font-medium text-ink-800">{r.hoTen}</td>
                    <td className="whitespace-nowrap text-[12.5px] text-ink-600">{r.lop}</td>
                    <td className="whitespace-nowrap text-[12.5px] text-ink-500">{r.khoa}</td>
                    <td className="text-center tabular-nums text-[12.5px]">
                      <button
                        type="button"
                        className="focus-ring rounded px-2 py-1 text-accent-700 underline"
                        aria-label={`Xem chi tiết ${r.maSv}, ${r.soMonDangKy} môn đã đăng ký`}
                        aria-expanded={expanded === r.maSv}
                        onClick={() => setExpanded(expanded === r.maSv ? null : r.maSv)}
                      >
                        {expanded === r.maSv ? "Thu gọn" : r.soMonDangKy + " môn"}
                      </button>
                    </td>
                    <td className="whitespace-nowrap">
                      <StatusPill trangThai={r.trangThai} />
                    </td>
                    <td className="max-w-[220px]">
                      <span className="block truncate text-[12px] text-ink-500" title={r.lyDo ?? ""}>
                        {r.lyDo ?? "—"}
                      </span>
                      {r.monBiAnhHuong.length ? (
                        <span className="mt-0.5 block truncate text-[11px] text-ink-400">
                          Môn bị đánh dấu: {r.monBiAnhHuong.join(", ")}
                        </span>
                      ) : null}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || statusLoading || !!statusError}
                        onClick={() => {
                          resetMutationError(null);setNotice("");
                          setEditing(editing === r.maSv ? null : r.maSv);
                          setExpanded(null);
                        }}
                      >
                        {editing === r.maSv ? "Đóng" : "Sửa trạng thái"}
                      </Button>
                    </td>
                  </tr>
                  {expanded === r.maSv ? (
                    <tr>
                      <td colSpan={8} className="bg-ink-50/70">
                        <p className="mb-1 font-medium text-ink-800">Học phần đã đăng ký</p>
                        {datasetLoading ? (
                          <p>Đang tải danh sách môn…</p>
                        ) : datasetError ? (
                          <p>Không tải được danh sách môn. Hãy tải lại trang.</p>
                        ) : coursesByStudent.get(r.maSv)?.length ? (
                          <ul className="space-y-1">
                            {coursesByStudent.get(r.maSv)?.map((maMon) => (
                              <li key={maMon}>
                                {maMon} · {subjectNames.get(maMon) ?? maMon}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p>Sinh viên chưa đăng ký môn nào.</p>
                        )}
                        {selectedStatuses.length ? (
                          <>
                            <p className="mb-1 mt-3 font-medium text-ink-800">Trạng thái dự thi</p>
                            <ul className="space-y-1">
                              {selectedStatuses.map((status) => (
                                <li
                                  key={status.maMon ?? "all"}
                                  className="flex flex-wrap items-center gap-x-2"
                                >
                                  <StatusPill trangThai={status.trangThai} />
                                  <span>{status.maMon ?? "Tất cả học phần"}</span>
                                  {status.lyDo ? <span>{status.lyDo}</span> : null}
                                  <span className="text-ink-500">
                                    {status.nguon === "IMPORT_CSV" ? "Nhập từ CSV" : "Nhập tay"} ·{" "}
                                    {formatDateTime(status.capNhatLuc)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  ) : null}
                  {editing === r.maSv ? (
                    <tr>
                      <td colSpan={8} className="bg-ink-50/70">
                        <StatusForm
                          student={r}
                          records={statuses}
                          courses={(coursesByStudent.get(r.maSv) ?? []).map((code) => ({
                            code,
                            name: subjectNames.get(code) ?? code,
                          }))}
                          initial={maMon}
                          busy={busy}
                          error={mutateError}
                          onCancel={() => setEditing(null)}
                          onSave={async (course, status, note) => {
                            const ok = status
                              ? await setStatus({
                                  maSv: r.maSv,
                                  maMon: course,
                                  trangThai: status,
                                  lyDo: note,
                                })
                              : await clearStatus(r.maSv, course);
                            if (ok) {
                              setNotice("Đã cập nhật " + r.hoTen + " · " + (course ?? "Tất cả học phần"));
                              setEditing(null);
                              void load();
                            }
                          }}
                        />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState
            title={hasFilter ? "Không tìm thấy sinh viên nào" : "Chưa có dữ liệu"}
            desc={
              hasFilter
                ? "Thử bỏ bớt bộ lọc, hoặc kiểm tra lại mã sinh viên."
                : "Chưa có sinh viên nào trong nhóm này."
            }
            icon={<Users className="h-6 w-6" />}
          />
        )}
      </Card>
    </>
  );
}
