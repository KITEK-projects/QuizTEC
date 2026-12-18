export const weights = {
  single_choice: 1,
  multiple_choice: 1.3,
  matching: 1.5,
  text: 1.7,
};
export const levels = { easy: 0.8, medium: 1, hard: 1.5, expert: 2 };
export function cost(q, rules = {}) {
  if (typeof q.points === "number") return q.points;
  const base = rules.basePoints ?? 100,
    step = rules.roundTo ?? 5;
  const value =
    base *
    (rules.typeMultiplier?.[q.type] ?? weights[q.type]) *
    (rules.difficultyMultiplier?.[q.difficulty] ?? levels[q.difficulty] ?? 1);
  return Math.max(1, Math.round(value / step) * step);
}
