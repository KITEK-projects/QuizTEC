import { z } from "zod";
import { randomInt } from "node:crypto";
import { cost, levels, weights } from "./scoring.js";
const multipliers = (defaults) =>
  z
    .object(
      Object.fromEntries(
        Object.keys(defaults).map((key) => [
          key,
          z.number().min(0.1).max(5).optional(),
        ]),
      ),
    )
    .strict();
const scoring = z
  .object({
    basePoints: z.int().min(1).max(1000).optional(),
    typeMultiplier: multipliers(weights).optional(),
    difficultyMultiplier: multipliers(levels).optional(),
    roundTo: z.int().min(1).max(100).optional(),
    speedBonus: z.number().min(0).max(1).optional(),
    wrongChoicePenalty: z.number().min(0).max(2).optional(),
    partialCredit: z.boolean().optional(),
  })
  .strict();
const content = z.string().trim().min(1).max(12000);
const line = z.string().trim().min(1).max(500);
export const quiz = z
  .object({
    title: line.max(100),
    scoring: scoring.optional(),
    shuffleQuestions: z.boolean().default(false),
    shuffleAnswers: z.boolean().default(true),
    questions: z
      .array(
        z
          .object({
            type: z.enum([
              "single_choice",
              "multiple_choice",
              "text",
              "matching",
            ]),
            text: content,
            options: z
              .array(z.object({ id: line, text: content }))
              .max(12)
              .default([]),
            correctAnswers: z.array(line).min(1).max(20),
            timeLimit: z.int().min(5).max(300).default(30),
            difficulty: z
              .enum(["easy", "medium", "hard", "expert"])
              .default("medium"),
            points: z
              .union([z.int().min(1).max(10000), z.literal("auto")])
              .default("auto"),
          })
          .strict()
          .refine((q) => {
            if (q.type === "text") return !q.options.length;
            const ids = new Set(q.options.map((o) => o.id));
            if (ids.size !== q.options.length || ids.size < 2) return false;
            if (q.type === "matching")
              return (
                q.correctAnswers.length === ids.size &&
                new Set(q.correctAnswers).size === ids.size
              );
            return (
              (q.type !== "single_choice" || q.correctAnswers.length === 1) &&
              new Set(q.correctAnswers).size === q.correctAnswers.length &&
              q.correctAnswers.every((id) => ids.has(id))
            );
          }, "Проверьте варианты и ключи ответов"),
      )
      .min(1)
      .max(100),
  })
  .strict();
function order(items, mix) {
  const out = items.map((_, i) => i);
  if (mix)
    for (let i = out.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
  return out;
}
export function player(name, quiz) {
  return {
    name,
    score: 0,
    correct: 0,
    answers: [],
    order: order(quiz.questions, quiz.shuffleQuestions),
    options: quiz.questions.map((q) => order(q.options, quiz.shuffleAnswers)),
    right: quiz.questions.map((q) =>
      q.type === "matching" ? order(q.options, true) : [],
    ),
  };
}
export function current(g, p) {
  return g.quiz.questions[p.order[g.round]];
}
const normalize = (s) => s.trim().toLowerCase();
export function grade(q, values) {
  if (!Array.isArray(values) || !values.every((v) => typeof v === "string"))
    return false;
  const a = q.correctAnswers;
  if (q.type === "text")
    return (
      values.length === 1 &&
      a.some((v) => normalize(v) === normalize(values[0]))
    );
  if (q.type === "matching")
    return values.length === a.length && a.every((v, i) => values[i] === v);
  return values.length === a.length && a.every((v) => values.includes(v));
}
const cents = (n) => Math.round(n * 100) / 100;
export function answerPoints(q, values, rules = {}, remaining = 0) {
  const max = cost(q, rules);
  if (grade(q, values))
    return cents(
      max * (1 + (rules.speedBonus ?? 0) * Math.min(1, Math.max(0, remaining))),
    );
  if (!Array.isArray(values) || rules.partialCredit === false) return 0;
  if (q.type === "matching" && rules.partialCredit) {
    return cents(
      (max * q.correctAnswers.filter((v, i) => values[i] === v).length) /
        q.correctAnswers.length,
    );
  }
  if (
    q.type !== "multiple_choice" ||
    values.length >= q.options.length ||
    new Set(values).size !== values.length
  )
    return 0;
  const ids = new Set(q.options.map((o) => o.id));
  if (values.some((v) => !ids.has(v))) return 0;
  const hits = values.filter((v) => q.correctAnswers.includes(v)).length;
  const units = Math.max(
    0,
    hits - (values.length - hits) * (rules.wrongChoicePenalty ?? 0.5),
  );
  return cents((max * units) / q.correctAnswers.length);
}
export function report(g) {
  return g.quiz.questions.map((q, i) => {
    const answers = g.players
      .map((p) => p.answers[p.order.indexOf(i)])
      .filter(Boolean);
    const timed = answers.filter((a) => !a.skip && Number.isFinite(a.elapsed));
    return {
      text: q.text,
      points: cost(q, g.quiz.scoring),
      correct: answers.filter((a) => a.correct).length,
      skipped: answers.filter((a) => a.skip).length,
      answered: answers.filter((a) => !a.skip).length,
      seconds: timed.length
        ? Math.round(
            timed.reduce((sum, a) => sum + a.elapsed, 0) / timed.length / 100,
          ) / 10
        : null,
    };
  });
}
export function ranking(g) {
  return g.players
    .map(({ name, score, correct }) => ({ name, score, correct }))
    .sort((a, b) => b.score - a.score)
    .map((p, i, all) => ({
      ...p,
      place: all.findIndex((x) => x.score === p.score) + 1,
    }));
}
export function advance(g) {
  const q = g.quiz;
  if (g.phase === "question") {
    g.phase = "reveal";
    g.end = Date.now() + 5000;
    return;
  }
  if (++g.round >= q.questions.length) {
    g.phase = "finished";
    g.end = null;
    return;
  }
  g.phase = "question";
  g.duration =
    1000 *
    (q.shuffleQuestions
      ? Math.max(...q.questions.map((x) => x.timeLimit))
      : q.questions[g.round].timeLimit);
  g.end = Date.now() + g.duration;
}
