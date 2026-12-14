/**
 * Điểm hiệu suất tổng hợp (0–100) cho một cặp CP-SAT / GA.
 *
 * Cùng công thức với `src/algo/performance_index.py`: mỗi tiêu chí chuẩn hoá theo
 * cặp trên cùng seed, bên tốt hơn được 100; trọng số phủ 35 · vi phạm 30 ·
 * chất lượng 25 · tốc độ 10.
 */

export const PERFORMANCE_WEIGHTS = {
  coverage: 0.35,
  violations: 0.30,
  quality: 0.25,
  speed: 0.10,
} as const;

export const PERFORMANCE_LABELS: Record<string, string> = {
  coverage: "Độ phủ chỗ thi",
  violations: "Vi phạm ràng buộc",
  quality: "Chất lượng lịch",
  speed: "Tốc độ",
};

export interface PerformanceSide {
  score: number | null;
  components: Record<string, number | null>;
}

export interface PerformanceResult {
  cp: PerformanceSide;
  ga: PerformanceSide;
  winner: "CP-SAT" | "GA" | "Hòa" | "—";
  weights: Record<string, number>;
  labels: Record<string, string>;
}

type Row = Record<string, unknown>;

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function relative(a: number | null, b: number | null): [number | null, number | null] {
  if (a === null || b === null) return [null, null];
  if (a === b) return [100, 100];
  const best = Math.min(a, b);
  const worst = Math.max(a, b);
  if (worst <= 0) return [100, 100];
  const lower = (100 * best) / worst;
  return a < b ? [100, lower] : [lower, 100];
}

export function performanceScores(cp: Row, ga: Row): PerformanceResult {
  const qualityCp = num(cp.quality_cost) ?? num(cp.cost);
  const qualityGa = num(ga.quality_cost) ?? num(ga.cost);

  const pairs = {
    coverage: relative(num(cp.unscheduled), num(ga.unscheduled)),
    violations: relative(num(cp.total_violations), num(ga.total_violations)),
    quality: relative(qualityCp, qualityGa),
    speed: relative(num(cp.wall_time), num(ga.wall_time)),
  };

  function total(index: 0 | 1): PerformanceSide {
    let score = 0;
    let used = 0;
    const components: Record<string, number | null> = {};
    for (const [name, weight] of Object.entries(PERFORMANCE_WEIGHTS)) {
      const value = pairs[name as keyof typeof pairs][index];
      components[name] = value === null ? null : Math.round(value * 10) / 10;
      if (value !== null) {
        score += weight * value;
        used += weight;
      }
    }
    return { score: used ? Math.round((score / used) * 10) / 10 : null, components };
  }

  const result: PerformanceResult = {
    cp: total(0),
    ga: total(1),
    winner: "—",
    weights: { ...PERFORMANCE_WEIGHTS },
    labels: { ...PERFORMANCE_LABELS },
  };
  if (result.cp.score !== null && result.ga.score !== null) {
    result.winner =
      result.cp.score > result.ga.score
        ? "CP-SAT"
        : result.ga.score > result.cp.score
          ? "GA"
          : "Hòa";
  }
  return result;
}

/** Điểm đã lưu trong dòng kết quả, hoặc tính lại nếu bản ghi cũ chưa có. */
export function sidePerformance(
  row: Row,
  other: Row,
  side: "cp" | "ga",
): PerformanceSide | null {
  const stored = row.performance as PerformanceSide | undefined;
  if (stored && typeof stored.score === "number") return stored;
  const computed = performanceScores(side === "cp" ? row : other, side === "cp" ? other : row);
  return side === "cp" ? computed.cp : computed.ga;
}
