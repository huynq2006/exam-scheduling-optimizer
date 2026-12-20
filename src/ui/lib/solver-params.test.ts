import { describe, expect, it } from "vitest";
import { sameSlotForSubjects } from "./solver-params";

const subjects = [
  { maMon: "PAPER1", hinhThuc: "Paper" as const },
  { maMon: "LAB1", hinhThuc: "Practical" as const },
];

describe("sameSlotForSubjects", () => {
  it("drops saved subject codes that are not in the current dataset", () => {
    expect(sameSlotForSubjects(subjects, ["OLD1", "LAB1", "LAB1"])).toEqual(["LAB1"]);
  });

  it("defaults to paper exams only when no setting was saved", () => {
    expect(sameSlotForSubjects(subjects)).toEqual(["PAPER1"]);
    expect(sameSlotForSubjects(subjects, [])).toEqual([]);
  });
});
