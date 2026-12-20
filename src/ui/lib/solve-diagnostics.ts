import type { Dataset } from "./repository";
import { slotMinutes } from "./utils";

interface UnscheduledRegistration {
  maSv: string;
  maMon: string;
}

interface ScheduledSession {
  ma_lich: number;
  ma_mon: string;
  ma_khung: number;
}

interface ScheduledRegistration {
  ma_sv: string;
  ma_lich: number;
}

interface ScheduledExam {
  maMon: string;
  maKhung: number;
  ngayThi: string;
  gioBd: string;
  gioKt: string;
}

function overlaps(
  first: Pick<ScheduledExam, "ngayThi" | "gioBd" | "gioKt">,
  second: Pick<ScheduledExam, "ngayThi" | "gioBd" | "gioKt">,
) {
  return first.ngayThi === second.ngayThi && first.gioBd < second.gioKt && second.gioBd < first.gioKt;
}

function displayDate(value: string) {
  const parts = value.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : value;
}

export function explainUnscheduledConflicts(
  data: Pick<Dataset, "students" | "subjects" | "slots">,
  unscheduled: UnscheduledRegistration[],
  sessions: ScheduledSession[],
  registrations: ScheduledRegistration[],
): string[] {
  const students = new Map(data.students.map((student) => [student.maSv, student.hoTen]));
  const subjects = new Map(data.subjects.map((subject) => [subject.maMon, subject]));
  const slots = new Map(data.slots.map((slot) => [slot.maKhung, slot]));
  const sessionById = new Map(sessions.map((session) => [session.ma_lich, session]));
  const examsByStudent = new Map<string, ScheduledExam[]>();

  for (const registration of registrations) {
    const session = sessionById.get(registration.ma_lich);
    const slot = session && slots.get(session.ma_khung);
    if (!session || !slot) continue;

    const exams = examsByStudent.get(registration.ma_sv) ?? [];
    exams.push({
      maMon: session.ma_mon,
      maKhung: slot.maKhung,
      ngayThi: slot.ngayThi,
      gioBd: slot.gioBd,
      gioKt: slot.gioKt,
    });
    examsByStudent.set(registration.ma_sv, exams);
  }

  const details = new Set<string>();
  for (const missing of unscheduled) {
    const subject = subjects.get(missing.maMon);
    if (!subject) continue;

    const possibleSlots = data.slots.filter(
      (slot) => slotMinutes(slot.gioBd, slot.gioKt) >= subject.thoiLuongPhut,
    );
    if (!possibleSlots.length) continue;

    const otherExams = (examsByStudent.get(missing.maSv) ?? []).filter(
      (exam) => exam.maMon !== missing.maMon,
    );
    const conflictsForEverySlot = possibleSlots.every((slot) =>
      otherExams.some((exam) => overlaps(slot, exam)),
    );
    if (!conflictsForEverySlot) continue;

    const conflictingExams = new Map<string, ScheduledExam>();
    for (const slot of possibleSlots) {
      for (const exam of otherExams) {
        if (overlaps(slot, exam)) {
          conflictingExams.set(`${exam.maMon}:${exam.maKhung}`, exam);
        }
      }
    }

    const studentLabel = students.get(missing.maSv)
      ? `${students.get(missing.maSv)} (${missing.maSv})`
      : missing.maSv;
    const subjectLabel = `${subject.tenMon} (${subject.maMon})`;
    const conflictsLabel = [...conflictingExams.values()]
      .map((exam) => {
        const conflictSubject = subjects.get(exam.maMon);
        const name = conflictSubject
          ? `${conflictSubject.tenMon} (${exam.maMon})`
          : exam.maMon;
        return `${name}, ${displayDate(exam.ngayThi)} ${exam.gioBd}–${exam.gioKt}`;
      })
      .join("; ");

    details.add(
      `${studentLabel} chưa xếp được ${subjectLabel}: tất cả ca đủ thời lượng đều trùng với ${conflictsLabel}`,
    );
  }

  return [...details];
}
