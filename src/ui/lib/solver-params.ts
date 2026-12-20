import type { Subject } from "./types";

export function sameSlotForSubjects(
  subjects: Pick<Subject, "maMon" | "hinhThuc">[],
  configured?: string[],
): string[] {
  const allowed = new Set(subjects.map((subject) => subject.maMon));
  const selected = configured ?? subjects.filter((subject) => subject.hinhThuc === "Paper").map((subject) => subject.maMon);
  return [...new Set(selected.filter((code) => allowed.has(code)))];
}
