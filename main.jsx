import {
  GameOptions,
  Avatar,
  Face,
  Sound,
  Timer,
  ReactionBar,
  RoundResult,
  TeamBoard,
  Awards,
  seconds,
} from "./Fun.jsx";
import { perks } from "./gameRules.js";
import { Scoring, Price, Analysis } from "./Tools.jsx";
import { cost } from "./scoring.js";
import Excel from "./Excel.jsx";
import { Rich, readImage, portable } from "./Rich.jsx";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  UserRound,
  GraduationCap,
  Zap,
  Copy,
  LogOut,
  Download,
  Play,
  Plus,
  CircleHelp,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import "@fontsource-variable/manrope";
import "./style.css";
import demo from "./demo.json";
const [, page, id] = location.pathname.split("/");
const host = page === "host",
  screenMode = page === "screen",
  presenter = host || screenMode;
let error;
async function api(path, body) {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Quiz": "1" },
          body: JSON.stringify(body),
          keepalive: path === "skip",
        }
      : {},
  );
  const data = await res.json();
  if (!res.ok) throw Object.assign(Error(data.error), { status: res.status });
  return data;
}
function run(fn) {
  Promise.resolve()
    .then(fn)
    .catch((e) => error(e.message));
}
function submit(fn) {
  return (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    run(() => fn(data));
  };
}
function App() {
  const [msg, set] = useState(""),
    [state, update] = useState();
  error = set;
  useEffect(() => {
    if (page === "admin" || page === "login" || page === "setup")
      run(async () => update(await api("state")));
  }, []);
  useEffect(() => {
    if (msg) {
      const t = setTimeout(() => set(""), 4500);
      return () => clearTimeout(t);
    }
  }, [msg]);
  return (
    <>
      <header>
        <a className="logo" href="/">
          <i>
            <Zap fill="white" size={23} />
          </i>
          QuizTEC
        </a>
        {screenMode ? (
          <button
            onClick={() =>
              run(() =>
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : document.documentElement.requestFullscreen(),
              )
            }
          >
            Во весь экран
          </button>
        ) : page ? (
          <a href={host ? "/admin" : "/"}>
            {host ? "В кабинет" : "На главную"}
          </a>
        ) : (
          <a className="staff" href="/admin">
            <GraduationCap size={20} />
            Кабинет преподавателя
          </a>
        )}
      </header>
      {msg && (
        <button className="toast" role="alert" onClick={() => set("")}>
          {msg}
          <X size={18} />
        </button>
      )}
      {!page ? (
        <Join />
      ) : presenter || page === "play" ? (
        <Game />
      ) : !["admin", "login", "setup"].includes(page) ? (
        <Join />
      ) : (
        state &&
        (state.role ? <Dashboard s={state} /> : <Login setup={state.setup} />)
      )}
    </>
  );
}
function Join() {
  const [photo, setPhoto] = useState(null);
  const [nickError, setNickError] = useState("");
  const nickInput = React.useRef(null);
  const [code, set] = useState(id || ""),
    [help, toggle] = useState(false);
  return (
    <main className="center">
      <section className="join">
        <img src="/mascot.svg" alt="" className="mascot" />
        <h1>Войти в игру</h1>
        <p>Введите код от преподавателя и свой ник</p>
        <form
          onSubmit={submit(async (b) => {
            try {
              if (photo?.busy) return;
              await api("join", { ...b, code, photo: photo?.pixels });
            } catch (e) {
              if (e.status !== 422) throw e;
              setNickError(e.message);
              nickInput.current?.focus();
              nickInput.current?.select();
              return;
            }
            localStorage.nick = b.name;
            location.href = "/play/" + code;
          })}
        >
          <label>
            Код игры
            <div className="digits">
              <input
                aria-label="Код игры"
                autoComplete="off"
                inputMode="numeric"
                pattern="[0-9]{6}"
                required
                value={code}
                onChange={(e) =>
                  set(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
              />
              {Array.from({ length: 6 }, (_, i) => (
                <span className={i === code.length ? "active" : ""} key={i}>
                  {code[i] || "–"}
                </span>
              ))}
            </div>
          </label>
          <label>
            Никнейм
            <div className="nick">
              <UserRound size={20} />
              <input
                autoComplete="off"
                name="name"
                ref={nickInput}
                aria-invalid={Boolean(nickError)}
                aria-describedby={nickError ? "nick-error" : undefined}
                onChange={() => setNickError("")}
                required
                maxLength={32}
                placeholder="Ваше имя или ник"
                defaultValue={localStorage.nick || ""}
              />
            </div>
          </label>
          <Avatar photo={photo} setPhoto={setPhoto} />
          {localStorage.nick && (
            <button
              className="forget"
              type="button"
              onClick={() =>
                run(async () => {
                  await api("forget", {});
                  localStorage.removeItem("nick");
                  location.reload();
                })
              }
            >
              Это не я · сменить участника
            </button>
          )}
          {nickError && (
            <p id="nick-error" role="alert">
              {nickError}
            </p>
          )}
          <button
            className="primary"
            disabled={Boolean(nickError) || photo?.busy}
          >
            Присоединиться <ArrowRight size={21} />
          </button>
        </form>
      </section>
      <button className="help" onClick={() => toggle(!help)}>
        <CircleHelp size={17} />
        Где найти код игры?
      </button>
      {help && (
        <aside>
          Преподаватель покажет шесть цифр на экране после создания комнаты. По
          QR-коду они заполнятся автоматически.
        </aside>
      )}
    </main>
  );
}
function Credentials() {
  return (
    <>
      <input required name="login" placeholder="Логин" />
      <input
        required
        name="password"
        type="password"
        minLength="8"
        placeholder="Пароль от 8 символов"
      />
    </>
  );
}
function Login({ setup }) {
  const invite = new URLSearchParams(location.hash.slice(1)).get("invite");
  if (invite)
    return (
      <main className="narrow">
        <section>
          <h2>Приглашение администратора</h2>
          <p>
            Придумайте свой логин и пароль. Вы получите доступ ко всем
            викторинам, играм и результатам.
          </p>
          <form
            onSubmit={submit(async (b) => {
              await api("accept", { ...b, invite });
              location.replace("/admin");
            })}
          >
            <Credentials />
            <button className="primary">Принять приглашение</button>
          </form>
          <a href="/admin">Войти в существующий аккаунт</a>
        </section>
      </main>
    );

  return (
    <main className="narrow">
      <section>
        <h2>{setup ? "Добро пожаловать в QuizTEC" : "Вход в кабинет"}</h2>
        <form
          onSubmit={submit(async (b) => {
            await api("login", b);
            location.reload();
          })}
        >
          {setup && (
            <>
              <p>
                Создайте администратора. Код настройки указан в журнале запуска
                сервера.
              </p>
              <input required placeholder="Код настройки" name="setup" />
            </>
          )}
          <Credentials />
          <button className="primary">
            {setup ? "Создать администратора" : "Войти"}
          </button>
        </form>
      </section>
    </main>
  );
}
function saveFile(name, data) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  a.download = name + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function SecondAdmin({ second }) {
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  return (
    <section>
      <h2>Второй администратор</h2>
      <p>
        Оба администратора управляют всеми викторинами, играми и модераторами.
        История и результаты общие.
      </p>
      {second ? (
        <div className="row">
          <strong>
            {second.login} ·{" "}
            {second.disabled ? "Доступ закрыт" : "Доступ открыт"}
          </strong>
          <button
            onClick={() =>
              run(async () => {
                if (
                  !second.disabled &&
                  !confirm(
                    "Закрыть доступ второму администратору и завершить его сеансы?",
                  )
                )
                  return;
                await api("secondAccess", { disabled: !second.disabled });
                location.reload();
              })
            }
          >
            {second.disabled ? "Вернуть доступ" : "Закрыть доступ"}
          </button>
        </div>
      ) : (
        <>
          <p>
            Отправьте ссылку лично преподавателю. Она действует 30 минут до
            первой регистрации. Новая ссылка отменяет предыдущую.
          </p>
          {link && (
            <label>
              Одноразовая ссылка
              <input readOnly value={link} onFocus={(e) => e.target.select()} />
            </label>
          )}
          <div className="row">
            <button
              className="primary"
              onClick={() =>
                run(async () => {
                  if (link) {
                    await navigator.clipboard.writeText(link);
                    setCopied(true);
                  } else {
                    const { invite } = await api("invite", {});
                    setLink(location.origin + "/admin#invite=" + invite);
                    setCopied(false);
                  }
                })
              }
            >
              {link
                ? copied
                  ? "Скопировано"
                  : "Скопировать ссылку"
                : "Создать приглашение"}
            </button>
            <button
              onClick={() =>
                run(async () => {
                  await api("invite", { cancel: true });
                  setLink("");
                  error("Приглашение отменено");
                })
              }
            >
              Отменить приглашение
            </button>
            <button onClick={() => location.reload()}>
              Проверить регистрацию
            </button>
          </div>
        </>
      )}
    </section>
  );
}
function Dashboard({ s }) {
  const [quizzes, refresh] = useState(s.quizzes),
    [report, setReport] = useState(),
    [busy, setBusy] = useState(false);
  const [query, filter] = useState("");
  const match = (value) =>
    value.toLowerCase().includes(query.trim().toLowerCase());
  const admin = s.role === "admin";
  const [tab, set] = useState(admin ? "Викторины" : "История"),
    [edit, open] = useState();
  return (
    <main>
      <div className="row">
        <h1>{admin ? "Кабинет преподавателя" : "Группа " + s.group}</h1>
        <button
          onClick={() =>
            run(async () => {
              await api("logout", {});
              location.href = "/";
            })
          }
        >
          <LogOut size={18} />
          Выйти
        </button>
      </div>
      {admin && (
        <nav>
          {[
            "Викторины",
            "История",
            "Модераторы",
            ...(s.second !== undefined ? ["Администраторы"] : []),
          ].map((t) => (
            <button
              key={t}
              className={tab === t ? "primary" : ""}
              onClick={() => {
                filter("");
                set(t);
                open(null);
              }}
            >
              {t}
            </button>
          ))}
        </nav>
      )}
      <datalist id="groupNames">
        {[
          ...new Set([
            ...s.games.map((g) => g.group),
            ...(s.mods ?? []).map((m) => m.group),
          ]),
        ].map((group) => (
          <option key={group} value={group} />
        ))}
      </datalist>
      {!edit && s.games.some((g) => g.phase !== "finished") && (
        <div className="liveList">
          {s.games
            .filter((g) => g.phase !== "finished")
            .map((g) => (
              <a key={g.code} href={"/host/" + g.code}>
                Открыть комнату {g.code} · {g.group} · {g.title}
              </a>
            ))}
        </div>
      )}
      {edit ? (
        <Editor item={edit} close={() => open(null)} />
      ) : tab === "Викторины" ? (
        <>
          <div className="actions">
            <button
              className="primary"
              onClick={() =>
                open({
                  ...demo,
                  title: "",
                  questions: [
                    {
                      type: "single_choice",
                      text: "",
                      options: [
                        { id: "a", text: "" },
                        { id: "b", text: "" },
                      ],
                      correctAnswers: [],
                    },
                  ],
                })
              }
            >
              <Plus />
              Создать или загрузить JSON / YAML
            </button>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setBusy(true);
                  try {
                    setReport(await api("scan", {}));
                    refresh((await api("state")).quizzes);
                  } finally {
                    setBusy(false);
                  }
                })
              }
            >
              {busy ? "Сканирование…" : "Сканировать папку"}
            </button>
          </div>
          <input
            type="search"
            aria-label="Поиск викторины"
            placeholder="Найти викторину"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
          {!quizzes.some((q) => match(q.title)) && (
            <p>По этому запросу викторин нет</p>
          )}
          {report && (
            <section role="status">
              <b>
                Добавлено {report.created} · Обновлено {report.updated} · Без
                изменений {report.skipped}
              </b>
              {report.errors.map((e, i) => (
                <p key={i}>{e}</p>
              ))}
            </section>
          )}
          {quizzes
            .filter((q) => match(q.title))
            .map(({ id, ...q }) => (
              <section key={id}>
                <div className="row">
                  <div>
                    <h2>{q.title}</h2>
                    <p>
                      {q.questions.length} вопр. · до{" "}
                      {Math.ceil(
                        q.questions.reduce(
                          (a, x) =>
                            a +
                            5 +
                            (q.shuffleQuestions
                              ? Math.max(...q.questions.map((y) => y.timeLimit))
                              : x.timeLimit),
                          0,
                        ) / 60,
                      )}{" "}
                      мин ·{" "}
                      {q.questions.reduce((a, x) => a + cost(x, q.scoring), 0)}{" "}
                      очк. без бонусов
                    </p>
                  </div>
                  <div className="row">
                    <button onClick={() => open({ id, ...q })}>Изменить</button>
                    <button
                      onClick={() =>
                        run(async () => saveFile(q.title, await portable(q)))
                      }
                    >
                      <Download size={18} />
                      JSON
                    </button>
                  </div>
                </div>
                <form
                  className="row"
                  onSubmit={submit(
                    async (b) =>
                      (location.href =
                        "/host/" +
                        (
                          await api("create", {
                            id,
                            group: b.group,
                            teamCount: b.teamCount,
                            fun: b.fun === "on",
                            ...Object.fromEntries(
                              Object.keys(perks).map((k) => [k, b[k] === "on"]),
                            ),
                          })
                        ).code),
                  )}
                >
                  <GameOptions />
                  <input
                    list="groupNames"
                    name="group"
                    placeholder="Группа"
                    maxLength={40}
                    required
                  />
                  <button className="primary">
                    <Play size={16} />
                    Создать игру
                  </button>
                </form>
              </section>
            ))}
        </>
      ) : tab === "История" ? (
        <>
          <input
            type="search"
            aria-label="Поиск игр"
            value={query}
            onChange={(e) => filter(e.target.value)}
            placeholder="Название, группа или код"
          />
          {!s.games.some((g) =>
            match([g.title, g.group, g.code].join(" ")),
          ) && <p>Игр не найдено</p>}
          {admin && (
            <small>
              Доступ к API результатов по ключу{" "}
              {s.apiEnabled ? "включён" : "выключен"}
            </small>
          )}
          {s.games
            .filter((g) => match([g.title, g.group, g.code].join(" ")))
            .sort((a, b) => b.date - a.date)
            .map((g) => (
              <section key={g.code}>
                <div className="row">
                  <h2>
                    {g.title} · {g.group}
                  </h2>
                  {admin && (
                    <a href={"/host/" + g.code}>
                      {g.phase === "finished"
                        ? "Результаты"
                        : "Открыть комнату"}
                    </a>
                  )}
                </div>
                {new Date(g.date).toLocaleString("ru")} · {g.code}
                <Board g={g} />
              </section>
            ))}
        </>
      ) : tab === "Администраторы" ? (
        <SecondAdmin second={s.second} />
      ) : (
        <section>
          <h2>Новый модератор</h2>
          <form
            onSubmit={submit(async (b) => {
              await api("moderator", b);
              location.reload();
            })}
          >
            <Credentials />
            <input
              required
              list="groupNames"
              name="group"
              placeholder="Точное название группы"
            />
            <button className="primary">Создать</button>
          </form>
          {s.mods.map((m) => (
            <div className="row" key={m.login}>
              {m.login} · {m.group}
              <button
                onClick={() =>
                  run(async () => {
                    await api("access", {
                      login: m.login,
                      disabled: !m.disabled,
                    });
                    location.reload();
                  })
                }
              >
                {m.disabled ? "Вернуть доступ" : "Закрыть доступ"}
              </button>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
function Editor({ item, close }) {
  const { id, ...init } = item;
  const [q, set] = useState(init);
  const [source, setSource] = useState(null),
    [attachments, setAttachments] = useState([]);
  function attach(e, i, j) {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = "";
    run(async () => {
      const src = await readImage(file);
      const path = "images/" + file.name;
      const snippet = "![Иллюстрация](<" + path + ">)";
      set((old) => {
        const questions = structuredClone(old.questions);
        const target = j === undefined ? questions[i] : questions[i].options[j];
        target.text = [target.text, snippet].filter(Boolean).join("\n\n");
        return { ...old, questions, images: { ...old.images, [path]: src } };
      });
    });
  }
  const picker = (i, j) => (
    <label className="pickImage">
      + Картинка
      <input
        type="file"
        aria-label={
          j === undefined
            ? "Картинка к вопросу"
            : "Картинка к варианту " + (j + 1)
        }
        accept=".jpg,.jpeg,.png,.gif,.webp,.svg"
        onChange={(e) => attach(e, i, j)}
      />
    </label>
  );

  function change(i, data) {
    set({
      ...q,
      questions: q.questions.map((v, j) => (i === j ? { ...v, ...data } : v)),
    });
  }
  return (
    <form
      onSubmit={submit(async () => {
        await api("quiz", { id, quiz: q });
        location.reload();
      })}
    >
      <section>
        <h2>{id ? "Редактор" : "Новая викторина"}</h2>
        <details>
          <summary>Импорт JSON или YAML с картинками</summary>
          <p>
            Выберите тест и все файлы из его папки images. Тест с таким же
            названием будет заменён.
          </p>
          <label>
            Файл викторины
            <input
              type="file"
              accept=".json,.yaml,.yml"
              onChange={(e) => setSource(e.target.files[0])}
            />
          </label>
          <label>
            Картинки
            <input
              type="file"
              multiple
              accept=".jpg,.jpeg,.png,.gif,.webp,.svg"
              onChange={(e) => setAttachments([...e.target.files])}
            />
          </label>
          <button
            type="button"
            disabled={!source}
            onClick={() =>
              run(async () => {
                const uploads = {};
                for (const image of attachments)
                  uploads["images/" + image.name] = await readImage(image);
                await api("quiz", {
                  source: await source.text(),
                  filename: source.name,
                  uploads,
                });
                location.reload();
              })
            }
          >
            Импортировать
          </button>
        </details>
        <p>
          Используйте Markdown для заголовков, кода и картинок. Предпросмотр
          доступен под каждым вопросом.
        </p>
        <label>
          Название
          <input
            required
            value={q.title}
            onChange={(e) => set({ ...q, title: e.target.value })}
          />
        </label>
        <Scoring
          rules={q.scoring}
          change={(scoring) => set({ ...q, scoring })}
        />
        {["shuffleQuestions", "shuffleAnswers"].map((key, i) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={q[key]}
              onChange={(e) => set({ ...q, [key]: e.target.checked })}
            />{" "}
            Перемешивать {i ? "ответы" : "вопросы"}
          </label>
        ))}
      </section>
      {q.questions.map((v, i) => (
        <section key={i}>
          <div className="row">
            <h2>Вопрос {i + 1}</h2>
            <button
              type="button"
              disabled={q.questions.length === 1}
              onClick={() =>
                set({ ...q, questions: q.questions.filter((_, j) => j !== i) })
              }
            >
              Удалить
            </button>
          </div>
          <select
            value={v.type}
            onChange={(e) =>
              change(i, {
                type: e.target.value,
                options: e.target.value === "text" ? [] : v.options || [],
                correctAnswers: [],
              })
            }
          >
            {Object.entries({
              single_choice: "Один вариант",
              multiple_choice: "Несколько вариантов",
              text: "Ввод текста",
              matching: "Сопоставление",
            }).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
          <textarea
            required
            placeholder="Текст вопроса"
            value={v.text}
            onChange={(e) => change(i, { text: e.target.value })}
          />
          {picker(i)}
          {v.type !== "text" && (
            <>
              {v.options.map((o, j) => (
                <div className="row" key={j}>
                  {v.type !== "matching" && (
                    <input
                      aria-label={"Верный ответ " + (j + 1)}
                      type={v.type === "single_choice" ? "radio" : "checkbox"}
                      checked={v.correctAnswers.includes(o.id)}
                      onChange={(e) =>
                        change(i, {
                          correctAnswers:
                            v.type === "single_choice"
                              ? [o.id]
                              : e.target.checked
                                ? [...v.correctAnswers, o.id]
                                : v.correctAnswers.filter((x) => x !== o.id),
                        })
                      }
                    />
                  )}
                  <textarea
                    rows={2}
                    className="optionText"
                    placeholder={"Вариант " + (j + 1)}
                    required
                    value={o.text}
                    onChange={(e) =>
                      change(i, {
                        options: v.options.map((x, k) =>
                          k === j ? { ...x, text: e.target.value } : x,
                        ),
                      })
                    }
                  />
                  {picker(i, j)}
                  {v.type === "matching" && (
                    <input
                      placeholder="Пара"
                      required
                      value={v.correctAnswers[j] || ""}
                      onChange={(e) =>
                        change(i, {
                          correctAnswers: v.options.map((_, k) =>
                            j === k
                              ? e.target.value
                              : v.correctAnswers[k] || "",
                          ),
                        })
                      }
                    />
                  )}
                  <button
                    type="button"
                    aria-label="Удалить вариант"
                    onClick={() =>
                      change(i, {
                        options: v.options.filter((_, k) => k !== j),
                        correctAnswers: v.correctAnswers.filter((x, k) =>
                          v.type === "matching" ? k !== j : x !== o.id,
                        ),
                      })
                    }
                  >
                    <X size={16} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                disabled={v.options.length >= 12}
                onClick={() =>
                  change(i, {
                    options: [
                      ...v.options,
                      { id: Math.random().toString(36).slice(2), text: "" },
                    ],
                  })
                }
              >
                Добавить вариант
              </button>
            </>
          )}
          {v.type === "text" && (
            <label>
              Допустимые ответы (по одному на строке)
              <textarea
                required
                value={v.correctAnswers.join("\n")}
                onChange={(e) =>
                  change(i, { correctAnswers: e.target.value.split("\n") })
                }
              />
            </label>
          )}
          <div className="row">
            <details className="preview">
              <summary>Предпросмотр</summary>
              <Rich text={v.text} images={q.images} />
              {v.options?.map((o) => (
                <div key={o.id} className="option">
                  <Rich text={o.text} images={q.images} />
                </div>
              ))}
            </details>
            <Price q={v} rules={q.scoring} edit={(patch) => change(i, patch)} />
          </div>
        </section>
      ))}
      <div className="row">
        <button
          type="button"
          onClick={() =>
            set({
              ...q,
              questions: [
                ...q.questions,
                { type: "text", text: "", correctAnswers: [] },
              ],
            })
          }
        >
          + Вопрос
        </button>
        <button type="button" onClick={close}>
          Отмена
        </button>
        <button className="primary">Сохранить</button>
      </div>
    </form>
  );
}
function Board({ g, send }) {
  const board = React.useRef(null);
  const old = React.useRef(new Map());
  React.useLayoutEffect(() => {
    if (
      !board.current ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const next = new Map();
    for (const row of board.current.children) {
      const prev = old.current.get(row.dataset.name);
      const top = row.offsetTop;
      next.set(row.dataset.name, top);
      if (prev != null && prev !== top)
        row.animate(
          [
            { transform: "translateY(" + (prev - top) + "px)" },
            { transform: "translateY(0)" },
          ],
          { duration: 380, easing: "ease-out" },
        );
    }
    old.current = next;
  }, [g.results]);

  return (
    <div ref={board} className="standings">
      {g.results.map((p) => (
        <div
          data-name={p.name}
          key={p.name}
          className={"rank" + (g.me === p.name ? " self" : "")}
        >
          <strong>{g.phase === "lobby" ? "•" : p.place}</strong>
          <span>
            <Face player={p} code={g.code} /> {p.name} {p.team && "· " + p.team}
            {p.streak >= 2 && <small> 🔥 {p.streak}</small>}
            {!!p.move && (
              <small className={p.move > 0 ? "gain" : "loss"}>
                {" "}
                {p.move > 0 ? "↑" : "↓"}
                {Math.abs(p.move)}
              </small>
            )}
            {g.me === p.name ? " · вы" : ""}
          </span>
          {host && p.photo && send && (
            <button
              className="hidePhoto"
              title="Убрать фото"
              aria-label={"Убрать фото " + p.name}
              onClick={() => {
                if (
                  confirm("Убрать фото игрока " + p.name + " для всей комнаты?")
                )
                  send("removeAvatar", { name: p.name });
              }}
            >
              <X size={15} />
            </button>
          )}
          {g.phase !== "lobby" && <b>{p.score} очк.</b>}
        </div>
      ))}
    </div>
  );
}
function Game() {
  const [problem, setProblem] = useState("");
  const [g, set] = useState(),
    [sound, setSound] = useState(false),
    [online, status] = useState(false);
  useEffect(() => {
    let last = 0,
      pending;
    const socket = window.io();
    const sync = () =>
      run(async () => {
        const seq = ++last,
          started = performance.now();
        let data;
        try {
          data = await api(
            "game/" +
              id +
              (host ? "?host=1" : screenMode ? "?host=screen" : ""),
          );
          setProblem("");
        } catch (e) {
          if (seq === last) setProblem(e.message);
          return;
        }
        if (seq === last) {
          const deadline =
            (started + performance.now()) / 2 + (data.end - data.now);
          set((prev) => ({
            ...data,
            deadline:
              prev &&
              prev.end === data.end &&
              prev?.paused === data.paused &&
              Math.abs(prev.deadline - deadline) < 120
                ? prev.deadline
                : deadline,
          }));
        }
      });
    sync();
    socket.on("connect", () => {
      socket.emit("watch", id);
      status(true);
      sync();
    });
    socket.on("disconnect", () => status(false));
    socket.on("sync", () => {
      pending ??= setTimeout(() => {
        pending = undefined;
        sync();
      }, 65);
    });
    const refresh = setInterval(sync, 10000);

    return () => {
      socket.disconnect();
      clearInterval(refresh);
      clearTimeout(pending);
    };
  }, []);
  const send = (a, b = {}) =>
    run(() => api(a, { code: id, round: g.round, ...b }));
  useEffect(() => {
    const hidden = () => {
      if (
        document.hidden &&
        !presenter &&
        g?.phase === "question" &&
        !g.answer &&
        g.paused == null
      )
        send("skip");
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, [g]);
  if (problem)
    return (
      <main className="narrow">
        <section>
          <h2>{problem}</h2>
          <a href={host ? "/admin" : "/"}>
            {host ? "Войти в кабинет" : "Вернуться ко входу"}
          </a>
        </section>
      </main>
    );
  if (!g) return <main>Подключение…</main>;
  const url = location.origin + "/join/" + id,
    paused = g.paused != null,
    lobby = g.phase === "lobby",
    done = g.phase === "finished";
  return (
    <main className={screenMode ? "projection" : ""}>
      {host && (
        <a target="_blank" rel="noopener" href={"/screen/" + id}>
          Открыть экран проектора ↗
        </a>
      )}
      <div className="row">
        <h2>{g.title}</h2>
        <Sound g={g} enabled={sound} setSound={setSound} />
        <b>
          {g.group} · {id}
        </b>
      </div>
      {!online && <p>Восстанавливаем соединение…</p>}
      {g.team && <b>Ваша команда · {g.team}</b>}
      {lobby && Object.values(g.rules).some(Boolean) && (
        <details className="gameOptions">
          <summary>🎉 Правила игры</summary>
          {Object.entries(g.rules)
            .filter(([, v]) => v)
            .map(([k]) => (
              <p key={k}>{perks[k]}</p>
            ))}
        </details>
      )}
      {lobby ? (
        <section className="middle">
          <h1>{presenter ? "Код игры " + id : "Ждём начала игры"}</h1>
          {presenter ? (
            <>
              <QRCodeSVG value={url} size={screenMode ? 240 : 190} />
              <span>{url}</span>
              {host && (
                <>
                  <button
                    onClick={() =>
                      run(async () => {
                        await navigator.clipboard.writeText(url);
                        error("Ссылка скопирована");
                      })
                    }
                  >
                    <Copy size={17} />
                    Копировать ссылку
                  </button>
                  <button
                    className="primary"
                    disabled={
                      !g.results.length || g.results.length < g.teamCount
                    }
                    onClick={() => send("start")}
                  >
                    Начать игру
                  </button>
                </>
              )}
            </>
          ) : (
            <p>
              {g.me}, при уходе со страницы во время вопроса он будет пропущен.
            </p>
          )}
        </section>
      ) : done ? (
        <section>
          <h1>Итоги игры</h1>
          <TeamBoard g={g} />
          {!!g.results.length && (
            <div className="podium">
              {g.results
                .filter((p) => p.place <= 3)

                .map((p) => (
                  <div
                    key={p.name}
                    style={{ animationDelay: (3 - p.place) * 0.26 + "s" }}
                    data-place={p.place}
                  >
                    <strong>{p.place} место</strong>
                    <h2>
                      <Face player={p} code={g.code} /> {p.name}
                    </h2>
                    {p.score} очк.
                  </div>
                ))}
            </div>
          )}
          <Awards g={g} />
          {g.fastest?.length > 0 && (
            <details>
              <summary>Последний раунд</summary>
              <RoundResult g={g} />
            </details>
          )}
          {host && g.results.length > 0 && <Excel g={g} />}
          {host && (
            <a
              href={"/api/v1/games/" + id + "/results"}
              download={id + ".json"}
            >
              Скачать результаты JSON
            </a>
          )}
        </section>
      ) : (
        <section>
          <div className="row">
            <b>
              Раунд {g.round + 1} из {g.total}
            </b>
            <b>
              Ответили {g.answered} из {g.participants}
            </b>
            {g.special && <b className="special">⚡ {g.special} ×2</b>}
          </div>
          <Timer key={g.phase + g.round} g={g} sound={sound} />
          {g.phase === "reveal" && <RoundResult g={g} />}
          <ReactionBar g={g} send={send} />
          {g.question && (
            <b className="questionKind">
              {
                {
                  single_choice: "Один вариант",
                  multiple_choice: "Несколько вариантов",
                  text: "Введите ответ",
                  matching: "Составьте пары",
                }[g.question.type]
              }{" "}
              · {g.question.points} очк.
            </b>
          )}
          <div className="prompt">
            {g.question ? (
              <Rich
                text={g.question.text}
                images={g.question.images}
                game={id}
              />
            ) : (
              <h2>Индивидуальные вопросы</h2>
            )}
          </div>
          {g.phase === "reveal" ? (
            g.solution ? (
              <div>
                <strong>Правильный ответ</strong>
                <Rich text={g.solution} images={g.question.images} game={id} />
              </div>
            ) : (
              <p>Разбор после игры</p>
            )
          ) : presenter ? (
            <>
              {g.question?.options.map((o) => (
                <Rich
                  key={o.id}
                  text={o.text}
                  images={g.question.images}
                  game={id}
                />
              ))}
              {g.question?.right.length > 0 && (
                <b>{g.question.right.join(" · ")}</b>
              )}
              {g.skipped?.map((name) => (
                <button key={name} onClick={() => send("restore", { name })}>
                  Вернуть вопрос · {name}
                </button>
              ))}
            </>
          ) : g.answer ? (
            <p>{g.answer === "skip" ? "Вопрос пропущен" : "Ответ принят"}</p>
          ) : (
            <Answer
              double={g.canDouble}
              key={g.round}
              q={g.question}
              paused={paused}
              send={send}
            />
          )}
          {host && (
            <div className="actions">
              <button
                className="primary"
                onClick={() => send(paused ? "resume" : "pause")}
              >
                {paused ? "Продолжить" : "Пауза"}
              </button>
              {g.phase === "question" ? (
                <button onClick={() => send("extend")}>+10 секунд</button>
              ) : (
                <button disabled={paused} onClick={() => send("next")}>
                  {g.round + 1 === g.total ? "К итогам" : "Следующий вопрос"}
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {host && !done && (
        <button onClick={() => confirm("Завершить игру?") && send("finish")}>
          Завершить игру
        </button>
      )}
      {(g.phase !== "question" || host) && (
        <section>
          <h2>{lobby ? "Участники · " + g.results.length : "Рейтинг"}</h2>
          {!done && <TeamBoard g={g} />}
          <Board g={g} send={send} />
        </section>
      )}
      {host && done && <Analysis game={g} send={send} />}
      {g.review && (
        <section>
          <h2>Разбор</h2>
          {g.review.map((r, i) => (
            <div key={i} className="review">
              <b>
                {r.correct
                  ? "Верно"
                  : r.correct === false
                    ? "Неполный или неверный ответ"
                    : "Нет ответа"}
                {r.elapsed != null && " · " + seconds(r.elapsed)}
                {r.earned != null ? " · " + r.earned + " очк." : ""}
              </b>
              <Rich text={r.text} images={r.images} game={id} />
              <strong>Правильный ответ</strong>
              <Rich text={r.solution} images={r.images} game={id} />
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
function Answer({ q, send, paused, double }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const d = new FormData(e.target);
        send("answer", {
          double: d.has("double"),
          values:
            q.type === "matching"
              ? q.options.map((x, i) => d.get("pair" + i))
              : d.getAll("value"),
        });
      }}
    >
      {q.type === "text" ? (
        <input name="value" placeholder="Ваш ответ" maxLength={500} required />
      ) : (
        q.options.map((o, i) => (
          <label className="option" key={o.id}>
            {q.type === "matching" ? (
              <>
                <Rich text={o.text} images={q.images} game={id} />
                <select required name={"pair" + i}>
                  <option value="">Выберите пару</option>
                  {q.right.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </>
            ) : (
              <>
                <input
                  name="value"
                  type={q.type === "single_choice" ? "radio" : "checkbox"}
                  value={o.id}
                  required={q.type === "single_choice"}
                />
                <Rich text={o.text} images={q.images} game={id} />
              </>
            )}
          </label>
        ))
      )}
      {double && (
        <label className="boost">
          <input type="checkbox" name="double" />
          Удвоить очки за этот ответ · один раз за игру
        </label>
      )}
      <button disabled={paused} className="primary">
        Ответить
      </button>
    </form>
  );
}
createRoot(document.querySelector("#root")).render(<App />);
