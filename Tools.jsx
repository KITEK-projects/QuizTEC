import React from "react";
import { cost, levels } from "./scoring.js";
import { Rich } from "./Rich.jsx";
export function Scoring({ rules = {}, change }) {
  const edit = (key, value) => change({ ...rules, [key]: value });
  return (
    <details>
      <summary>Правила начисления баллов</summary>
      <p>
        Автоматическая стоимость зависит от типа и сложности. Бонус за скорость
        получают только полностью верные ответы.
      </p>
      <div className="settings">
        {[
          ["basePoints", "База", 100, 1, 1000, 1],
          ["roundTo", "Шаг округления", 5, 1, 100, 1],
          ["speedBonus", "Бонус за скорость, %", 0, 0, 100, 1],
          ["wrongChoicePenalty", "Штраф за ошибочный выбор", 0.5, 0, 2, 0.05],
        ].map(([key, title, base, min, max, step]) => {
          const factor = key === "speedBonus" ? 100 : 1;
          return (
            <label key={key}>
              {title}
              <input
                type="number"
                min={min}
                max={max}
                step={step}
                required
                value={
                  rules[key] == null
                    ? base
                    : Number((rules[key] * factor).toFixed(4))
                }
                onChange={(e) => edit(key, +e.target.value / factor)}
              />
            </label>
          );
        })}
      </div>
      <label>
        Частичные баллы
        <select
          value={String(rules.partialCredit ?? "default")}
          onChange={(e) =>
            edit(
              "partialCredit",
              e.target.value === "default"
                ? undefined
                : e.target.value === "true",
            )
          }
        >
          <option value="default">Только множественный выбор</option>
          <option value="true">Множественный выбор и пары</option>
          <option value="false">Только за полный ответ</option>
        </select>
      </label>
    </details>
  );
}
export function Price({ q, rules, edit }) {
  const auto = typeof q.points !== "number";
  return (
    <div className="settings">
      <label>
        Сложность
        <select
          value={q.difficulty ?? "medium"}
          onChange={(e) => edit({ difficulty: e.target.value })}
        >
          {Object.keys(levels).map((v, i) => (
            <option key={v} value={v}>
              {["Лёгкая", "Средняя", "Сложная", "Экспертная"][i]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Секунды
        <input
          type="number"
          min="5"
          max="300"
          required
          value={q.timeLimit ?? 30}
          onChange={(e) => edit({ timeLimit: +e.target.value })}
        />
      </label>
      <label>
        Стоимость
        <select
          value={auto ? "auto" : "manual"}
          onChange={(e) =>
            edit({
              points: e.target.value === "auto" ? "auto" : cost(q, rules),
            })
          }
        >
          <option value="auto">
            Авто · {cost({ ...q, points: "auto" }, rules)} очк.
          </option>
          <option value="manual">Вручную</option>
        </select>
      </label>
      {!auto && (
        <label>
          Баллы
          <input
            type="number"
            required
            min="1"
            max="10000"
            value={q.points}
            onChange={(e) => edit({ points: +e.target.value })}
          />
        </label>
      )}
    </div>
  );
}
export function Analysis({ game, send }) {
  return (
    <section>
      <h2>Разбор для преподавателя</h2>
      {game.analysis?.map((q, i) => (
        <details key={i}>
          <summary>
            Вопрос {i + 1} · верно {q.correct} из {q.answered} ответов
          </summary>
          <Rich text={q.text} images={q.images} />
          {!!q.fastest?.length && (
            <p>
              ⚡ Быстрее всех ответили верно —{" "}
              {q.fastest
                .map(
                  (x) =>
                    x.name +
                    " (" +
                    (x.elapsed / 1000).toFixed(3).replace(".", ",") +
                    " с)",
                )
                .join(", ")}
            </p>
          )}
          <p>
            Пропусков при уходе со страницы — {q.skipped}. Среднее время ответа
            — {q.seconds == null ? "нет данных" : q.seconds + " с"}.
          </p>
        </details>
      ))}
      {game.results.length > 0 && (
        <details>
          <summary>Исправить итоговые баллы</summary>
          <p>
            Места пересчитаются автоматически. Причина останется в журнале игры.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.target);
              const p = game.results.find((v) => v.name === f.get("name"));
              if (
                confirm(
                  "Изменить счёт участника " +
                    p.name +
                    " с " +
                    p.score +
                    " на " +
                    f.get("score") +
                    "?",
                )
              ) {
                send("adjust", {
                  name: p.name,
                  score: Number(f.get("score")),
                  reason: f.get("reason"),
                  previous: p.score,
                });
                e.target.reset();
              }
            }}
          >
            <select required name="name">
              <option value="">Выберите участника</option>
              {game.results.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} · {p.score}
                </option>
              ))}
            </select>
            <input
              required
              name="score"
              placeholder="Новый итог"
              type="number"
              min="0"
              max="10000000"
              step={game.integers ? "1" : "0.01"}
            />
            <input
              required
              name="reason"
              placeholder="Причина изменения"
              maxLength="200"
            />
            <button>Изменить результат</button>
          </form>
        </details>
      )}
      <details>
        <summary>Журнал событий · {game.events.length}</summary>
        {!game.events.length && <p>Пропусков и ручных изменений нет</p>}
        {game.events.map((e, i) => (
          <p key={i}>
            {new Date(e.time).toLocaleTimeString("ru")} · {e.name} · {e.action}{" "}
            {e.round
              ? "· раунд " + e.round
              : e.from + " → " + e.to + " · " + e.reason}
          </p>
        ))}
      </details>
    </section>
  );
}
