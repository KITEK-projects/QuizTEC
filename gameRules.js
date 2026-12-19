export const avatars = [
  "🦊",
  "🐼",
  "🦉",
  "🐸",
  "🐙",
  "🐯",
  "🐧",
  "🐱",
  "🐲",
  "🦝",
  "🐳",
  "🤖",
];
export const reactions = ["😂", "🔥", "😮", "👏", "💀"];
export const teams = ["Кометы", "Акулы", "Драконы", "Тигры"];
export const perks = {
  streak: "Бонус за серию · +10% с третьего верного ответа",
  double: "Один ответ ×2 на выбор игрока",
  turbo: "Один случайный раунд ×2 до финала",
  finale: "Последний вопрос ×2",
  reactions: "Реакции после ответа",
};
export function special(g) {
  if (g.rules?.finale && g.round === g.quiz.questions.length - 1)
    return "Финал";
  if (g.turboRound === g.round) return "Турбо";
  return "";
}
