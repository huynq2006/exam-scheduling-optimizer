import { StudentExamStatus } from "@/components/status-ui";
import { softwarePlain, caWithTime, hinhThucPlain, seatLabel } from "@/lib/labels";
import type { StudentExam } from "@/lib/types";
import { formatDate, weekdayOf } from "@/lib/utils";

export function StudentExamList({ exams, showRoom = true }: { exams: StudentExam[]; showRoom?: boolean }) {
  return (
    <ul className="divide-y divide-ink-100">
      {exams.map((exam) => (
        <li
          key={exam.maLich}
          className="grid gap-3 px-4 py-4 sm:px-5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,.85fr)] md:gap-5"
        >
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-ink-900">{exam.tenMon}</h3>
            <p className="mt-0.5 text-xs text-ink-500">
              {exam.maMon}
              {showRoom && !exam.needsReview && (
                <>
                  {" "}
                  · {exam.soTinChi} TC · {hinhThucPlain(exam.hinhThuc)} · {exam.thoiLuongPhut} phút
                </>
              )}
            </p>
            <StudentExamStatus trangThai={exam.trangThai} lyDo={exam.lyDo} />
          </div>
          {exam.needsReview ? (
            <p className="text-sm font-medium text-amber-800 md:col-span-2">
              Chờ xác nhận lại thời gian và phòng thi
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-4 rounded-lg bg-ink-50 p-3 md:col-span-2 md:grid-cols-[minmax(0,1fr)_minmax(0,.85fr)] md:gap-5 md:bg-transparent md:p-0">
              <div>
                <p className="text-xs text-ink-500">
                  {weekdayOf(exam.ngayThi)}, {formatDate(exam.ngayThi)}
                </p>
                <p className="mt-0.5 text-[13px] font-medium tabular-nums text-ink-900">
                  {caWithTime(exam.caThi, exam.gioBd, exam.gioKt)}
                </p>
              </div>
              <div>
                <p className="text-[13px] font-medium text-ink-900">
                  {showRoom && `${exam.maPhong}, `}
                  {seatLabel(exam.hinhThuc, exam.soMay)}
                </p>
                {showRoom && (
                  <p className="mt-0.5 text-xs text-ink-500">
                    Nhà {exam.toaNha}, tầng {exam.tang}
                  </p>
                )}
              </div>
            </div>
          )}
          {showRoom && !exam.needsReview && exam.hinhThuc !== "Paper" && (
            <details className="md:col-span-3 text-[13px] text-ink-600">
              <summary className="cursor-pointer text-accent-700">
                Máy tính và phần mềm tại {exam.maPhong}
              </summary>
              <p className="mt-2">
                {exam.heDieuHanh} · {softwarePlain(exam.phanMemPhong)}
              </p>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
