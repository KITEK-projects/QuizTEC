import React, { useEffect, useRef, useState } from "react";
import { Camera, Clock3, Volume2, VolumeX } from "lucide-react";
import { avatars, perks, reactions, teams } from "./gameRules.js";

export function GameOptions() {
  const [fun, toggle] = useState(false);
  const [team, setTeam] = useState(0);
  return (
    <details className="gameOptions">
      <summary>
        {fun ? "🎉 Развлекательный" : "Учебный"} режим ·{" "}
        {team ? team + " команды" : "Личный зачёт"}
      </summary>
      <div className="settings">
        <label>
          Режим
          <select
            name="fun"
            value={fun ? "on" : "off"}
            onChange={(e) => toggle(e.target.value === "on")}
          >
            <option value="off">Учебный</option>
            <option value="on">Развлекательный</option>
          </select>
        </label>
        <label>
          Зачёт
          <select
            name="teamCount"
            value={team}
            onChange={(e) => setTeam(+e.target.value)}
          >
            <option value="0">Личный</option>
            {[2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n} команды
              </option>
            ))}
          </select>
        </label>
      </div>
      {team > 0 && (
        <p>
          Распределяем по очереди входа. Побеждает команда с наибольшим средним
          счётом. После старта можно только вернуться.
        </p>
      )}
      {fun && (
        <div className="perks">
          {Object.entries(perks).map(([k, v]) => (
            <label key={k}>
              <input type="checkbox" name={k} defaultChecked />
              {v}
            </label>
          ))}
          <small>Два удвоения дают ×4. Турбо доступно от двух вопросов.</small>
        </div>
      )}
    </details>
  );
}
async function thumbnail(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw Error("Выберите JPG, PNG или WebP.");
  if (file.size > 10 * 1024 * 1024) throw Error("Выберите файл до 10 МБ.");
  const image = await createImageBitmap(file).catch(() => {
    throw Error("Картинка не открывается. Выберите другой файл.");
  });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.fillStyle = "#e5f4ff";
    ctx.fillRect(0, 0, 96, 96);
    const side = Math.min(image.width, image.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      96,
      96,
    );
    const bytes = ctx.getImageData(0, 0, 96, 96).data;
    let rgb = "";
    for (let i = 0; i < bytes.length; i += 4)
      rgb += String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2]);
    return { preview: canvas.toDataURL(), pixels: btoa(rgb) };
  } finally {
    image.close();
  }
}
export function Avatar({ photo, setPhoto }) {
  const [problem, setProblem] = useState("");
  const [emoji, pick] = useState(avatars[0]);
  const field = useRef(),
    generation = useRef(0);
  function clear() {
    generation.current++;
    setPhoto(null);
    setProblem("");
  }
  async function upload(e) {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = "";
    const request = ++generation.current;
    setProblem("");
    setPhoto({ busy: true });
    try {
      const next = await thumbnail(file);
      if (request === generation.current) setPhoto(next);
    } catch (err) {
      if (request === generation.current) {
        setPhoto(null);
        setProblem(err.message);
      }
    }
  }
  return (
    <div className="photoPick">
      <div className="photoLine">
        {photo?.preview ? (
          <img
            className="face"
            alt="Предпросмотр аватара"
            src={photo.preview}
          />
        ) : (
          <b aria-hidden>{emoji}</b>
        )}
        <input
          ref={field}
          hidden
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label="Файл аватара"
          onChange={upload}
        />
        <button
          type="button"
          disabled={photo?.busy}
          onClick={() => field.current.click()}
        >
          <Camera size={18} />
          {photo?.busy ? "Загрузка…" : photo ? "Заменить" : "Загрузить фото"}
        </button>
        {photo?.preview && (
          <button type="button" aria-label="Убрать фото" onClick={clear}>
            ×
          </button>
        )}
      </div>
      <small>
        JPG, PNG или WebP до 10 МБ. Аватар увидят игроки и аудитория на
        проекторе.
      </small>
      {problem && <small role="alert">{problem}</small>}
      <details className="avatarPick">
        <summary>Выбрать эмодзи</summary>
        <div>
          {avatars.map((icon) => (
            <label key={icon}>
              <input
                type="radio"
                name="avatar"
                value={icon}
                aria-label={icon}
                checked={!photo && emoji === icon}
                onChange={() => {
                  clear();
                  pick(icon);
                }}
              />
              <span>{icon}</span>
            </label>
          ))}
        </div>
      </details>
    </div>
  );
}

export function Face({ player, code }) {
  const [failed, mark] = useState();
  if (!player.photo || failed === player.photo) return player.avatar;
  return (
    <img
      className="face"
      alt=""
      src={"/api/avatar/" + code + "/" + player.photo}
      onError={() => mark(player.photo)}
    />
  );
}

let audio;
function tone(freq, duration = 0.11, delay = 0) {
  if (!audio || audio.state !== "running") return;
  const osc = audio.createOscillator(),
    gain = audio.createGain(),
    t = audio.currentTime + delay;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.001, t);
  gain.gain.exponentialRampToValueAtTime(0.06, t + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + duration);
}
export function Sound({ g, enabled, setSound }) {
  useEffect(() => {
    if (!enabled) return;
    if (g.phase === "lobby") {
      const notes = [330, 494, 659, 494, 392, 587, 784, 587];
      let i = 0;
      const t = setInterval(() => tone(notes[i++ % notes.length], 0.32), 480);
      return () => clearInterval(t);
    }
    if (g.phase === "finished")
      [392, 494, 587, 784].forEach((n, i) => tone(n, 0.3, 0.16 * i));
    if (g.phase === "reveal" && g.me) {
      if (g.feedback?.correct) {
        tone(523);
        tone(784, 0.24, 0.1);
      } else tone(196, 0.32);
    }
  }, [enabled, g.phase, g.round, g.me, g.feedback?.correct]);
  return (
    <button
      aria-pressed={enabled}
      onClick={async () => {
        if (!enabled) {
          audio ??= new AudioContext();
          await audio.resume();
          tone(660);
        }
        setSound(!enabled);
      }}
    >
      {enabled ? <Volume2 size={16} /> : <VolumeX size={16} />} Звук{" "}
      {enabled ? "вкл." : "выкл."}
    </button>
  );
}

export function Timer({ g, sound }) {
  const bar = useRef(),
    counter = useRef(),
    lastTone = useRef();
  const total = g.phase === "question" ? (g.duration ?? 30000) : 5000;
  React.useLayoutEffect(() => {
    let frame, previous;
    const paint = () => {
      if (!bar.current || !counter.current) return;
      const remaining = g.paused ?? Math.max(0, g.deadline - performance.now());
      const ratio = Math.min(1, remaining / total);
      bar.current.style.transform = "scaleX(" + ratio + ")";
      bar.current.style.backgroundColor =
        "hsl(" + Math.round(150 * ratio) + " 77% 40%)";
      const seconds = Math.ceil(remaining / 1000);
      if (seconds !== previous) {
        previous = seconds;
        bar.current.parentNode.setAttribute("aria-valuenow", seconds);
        counter.current.textContent =
          g.paused != null ? "Пауза" : seconds + " с";
        if (
          seconds > 0 &&
          seconds <= 5 &&
          sound &&
          g.paused == null &&
          g.phase === "question" &&
          lastTone.current !== seconds
        ) {
          lastTone.current = seconds;
          tone(seconds === 1 ? 988 : 659, 0.075);
        }
      }
      if (g.paused == null && remaining > 0)
        frame = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [g.deadline, g.paused, g.phase, total, sound]);
  return (
    <div className="clockLine">
      <div
        role="progressbar"
        aria-label="Время раунда"
        aria-valuemin={0}
        aria-valuemax={Math.ceil(total / 1000)}
      >
        <i ref={bar} />
      </div>
      <b>
        {g.phase === "reveal" ? (
          g.round + 1 === g.total ? (
            "Итоги через"
          ) : (
            "Далее через"
          )
        ) : (
          <Clock3 size={16} />
        )}
        <span ref={counter} />
      </b>
    </div>
  );
}

export function ReactionBar({ g, send }) {
  if (!g.rules.reactions) return null;
  const play = g.answer === "accepted" && !g.reacted;
  return (
    <div className="emotes">
      {play &&
        reactions.map((emoji) => (
          <button
            type="button"
            key={emoji}
            onClick={() => send("react", { emoji })}
          >
            {emoji}
          </button>
        ))}
      {!play &&
        g.reactions?.map((x) => (
          <b key={x.emoji + x.count}>
            {x.emoji} {x.count}
          </b>
        ))}
    </div>
  );
}
export const seconds = (ms) => (ms / 1000).toFixed(3).replace(".", ",") + " с";
export function RoundResult({ g }) {
  const me = g.results.find((p) => p.name === g.me);
  const rival = me && g.results.filter((p) => p.score > me.score).at(-1);
  const a = g.feedback;
  const leader = Math.max(0, ...g.results.map((p) => p.move || 0));
  return (
    <div className="roundResult">
      {me && (
        <div className="personal">
          <strong>
            {a?.correct
              ? "Верно!"
              : a?.earned
                ? "Частично"
                : a?.elapsed != null
                  ? "Неверно"
                  : "Без ответа"}{" "}
            +{a?.earned ?? 0} очк.
          </strong>
          <span>
            {a?.elapsed != null && seconds(a.elapsed) + " · "}
            {me.place} место{" "}
            {me.move > 0 ? "↑" + me.move : me.move < 0 ? "↓" + -me.move : ""}
          </span>
          {a?.correct && (
            <span>
              За ответ +{a.base ?? a.earned - (a.bonus || 0)}
              {a.speed > 0 && " · Скорость +" + a.speed}
            </span>
          )}
          {!!a?.bonus && <span>За серию +{a.bonus}</span>}
          {a?.boost && <span>Удвоение использовано</span>}
          {rival && (
            <span>
              До {rival.place} места · {Math.ceil(rival.score - me.score)} очк.
            </span>
          )}
        </div>
      )}
      <b>
        Верно ответили {g.roundCorrect} из {g.participants}
      </b>
      {g.fastest?.length > 0 && (
        <div className="fastest">
          <strong>
            ⚡{" "}
            {g.mixed
              ? "Быстрее всех в раунде · вопросы разные"
              : "Самые быстрые верные ответы"}
          </strong>
          {g.fastest.map((p) => (
            <div key={p.name}>
              <span>
                {1 + g.fastest.findIndex((x) => x.elapsed === p.elapsed)}.{" "}
                {p.name}
              </span>
              <b>{seconds(p.elapsed)}</b>
            </div>
          ))}
        </div>
      )}
      {leader > 0 && (
        <span>
          🚀 Рывок на {leader} мест ·{" "}
          {g.results
            .filter((p) => p.move === leader)
            .map((p) => p.name)
            .join(", ")}
        </span>
      )}
    </div>
  );
}

export function TeamBoard({ g }) {
  if (!g.teamCount || !g.results.length) return null;
  const rows = teams
    .slice(0, g.teamCount)
    .map((team) => {
      const players = g.results.filter((p) => p.team === team);
      return {
        team,
        count: players.length,
        score: Math.round(
          players.reduce((n, p) => n + p.score, 0) / (players.length || 1),
        ),
      };
    })
    .sort((a, b) => b.score - a.score);
  return (
    <div className="teamGrid">
      {rows.map((t) => (
        <div key={t.team}>
          <strong>
            {g.phase === "finished" && t.score === rows[0].score ? "🏆 " : ""}
            {t.team}
          </strong>
          <span>
            {g.phase === "lobby" ? t.count + " уч." : t.score + " в среднем"}
          </span>
        </div>
      ))}
    </div>
  );
}
export function Awards({ g }) {
  return (
    <>
      {!!g.results.length && (
        <div className="sparks" aria-hidden>
          {Array.from({ length: 36 }, (_, i) => (
            <i
              key={i}
              style={{
                left: ((i * 37) % 100) + "%",
                backgroundColor: "hsl(" + i * 67 + " 85% 58%)",
                animationDelay: (i % 7) * 0.13 + "s",
              }}
            />
          ))}
        </div>
      )}
      {!!g.awards?.length && (
        <div className="awards">
          {g.awards.map((a) => (
            <div key={a.title}>
              <strong>
                {a.title} · {a.value}
              </strong>
              <span>{a.names.join(", ")}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
