import { useState } from "react";
import type { ExamStatus, StudentExamStatus } from "@/lib/types";
import { Button, Field, inputClass, selectClass } from "./ui";
import { examStatusOf } from "@/lib/labels";
import { effectiveStatus } from "@/lib/status-shared";

type Props = {
  student: { maSv: string; hoTen: string };
  courses: { code: string; name: string }[];
  records: StudentExamStatus[];
  fixed?: boolean;
  initial?: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (course: string | null, status: ExamStatus | null, note: string | null) => Promise<void>;
};

export function StatusForm(props: Props) {
  const { student, courses, records, fixed, busy } = props;
  const [code, setCode] = useState(props.initial ?? "");
  const current = records.find((s) => s.maSv === student.maSv && s.maMon === (code || null));
  const general = records.find((s) => s.maSv === student.maSv && s.maMon === null);
  return (
    <div className="space-y-3 text-sm text-left whitespace-normal">
      <strong>
        {student.hoTen} · {student.maSv}
      </strong>
      {fixed ? (
        <p>
          Chỉ cập nhật môn {courses[0].name} ({code}).
        </p>
      ) : (
        <Field label="Áp dụng cho">
          <select
            className={selectClass}
            disabled={busy}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          >
            <option value="">Tất cả học phần</option>
            {courses.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name} · {c.code}
              </option>
            ))}
          </select>
        </Field>
      )}
      {code && general && (
        <p className="text-amber-800">
          Trạng thái chung là “{examStatusOf(general.trangThai)?.text}”. Muốn gỡ trạng thái chung, vào Sinh
          viên dự thi và chọn Tất cả học phần.
        </p>
      )}
      <Fields key={code} {...props} code={code} current={current} />
    </div>
  );
}
function Fields({
  current,
  code,
  busy,
  records,
  student,
  error,
  onSave,
  onCancel,
}: Props & { code: string; current?: StudentExamStatus }) {
  const [status, setStatus] = useState<ExamStatus | "">(current?.trangThai ?? "");
  const [reason, setReason] = useState(current?.lyDo ?? "");
  const note = status ? reason.trim() || null : null;
  const changed = status !== (current?.trangThai ?? "") || note !== (current?.lyDo ?? null);
  const remaining = records.filter((r) => r !== current);
  const inherited = code && effectiveStatus(remaining, student.maSv, code);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Trạng thái dự thi">
          <select
            className={selectClass}
            disabled={busy}
            value={status}
            onChange={(e) => setStatus(e.currentTarget.value as ExamStatus | "")}
          >
            <option value="">{current ? "Gỡ đánh dấu" : "Chưa đánh dấu"}</option>
            <option value="CHUA_NOP_HOC_PHI">Chưa nộp học phí</option>
            <option value="CAM_THI">Cấm thi</option>
          </select>
        </Field>
        <Field label="Ghi chú">
          <input
            disabled={busy || !status}
            value={status ? reason : ""}
            onChange={(e) => setReason(e.target.value)}
            className={inputClass}
            maxLength={255}
            placeholder="Lý do (nếu có)"
          />
        </Field>
      </div>
      {inherited && inherited.trangThai === "CAM_THI" && status === "CHUA_NOP_HOC_PHI" && (
        <p>Trạng thái cấm thi vẫn có hiệu lực.</p>
      )}
      {!code && <p className="text-ink-600">Các ghi chú và trạng thái riêng từng môn được giữ lại.</p>}
      {error && (
        <p role="alert" className="text-rose-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 justify-end">
        <Button size="sm" disabled={busy} onClick={onCancel}>
          Hủy
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={busy || !changed}
          onClick={() => onSave(code || null, status || null, note)}
        >
          {busy ? "Đang lưu…" : (status || !current ? "Lưu" : "Gỡ đánh dấu") + " cho " + (code || "tất cả học phần")}
        </Button>
      </div>
    </>
  );
}
