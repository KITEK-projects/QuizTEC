import { readFile } from "node:fs/promises";
import {
  collect,
  storeImages,
  parseSource,
  validate,
  publicQuiz,
  forQuestion,
} from "./media.js";
import {
  addPhoto,
  encodePhoto,
  expireRoom,
  photoFor,
  removePhoto,
} from "./avatar.js";
import { avatars, teams, reactions, perks, special } from "./gameRules.js";
import { cost } from "./scoring.js";
import { hasProfanity } from "./profanity.js";
import { scan } from "./scan.js";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { createServer } from "node:http";
import {
  randomBytes,
  randomInt,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { Server } from "socket.io";
import { records, save, list } from "./db.js";
import {
  quiz,
  player,
  current,
  grade,
  orderedPairs,
  report,
  answerPoints,
  ranking,
  advance,
  streak,
  roundStats,
  awards,
  finishRound,
} from "./quiz.js";
import demo from "./demo.json" with { type: "json" };
const app = express(),
  http = createServer(app),
  io = new Server(http);
const token = () => randomBytes(24).toString("hex");
const setup = process.env.SETUP_CODE || token().slice(0, 12);
if (!records.has("admin") && !process.env.SETUP_CODE)
  console.log("Код настройки:", setup);
if (!records.has("quiz:demo"))
  await save("quiz:demo", { id: "demo", ...quiz.parse(demo) });
const sessions = new Map();
let invitation;
setInterval(() => {
  for (const [id, s] of sessions)
    if (s.until <= Date.now()) sessions.delete(id);
}, 3600000).unref();
const fail = (msg = "Нет доступа", status = 403) => {
  throw Object.assign(Error(msg), { status });
};
const str = (v, n = 40) =>
  typeof v === "string" && v.trim() && v.trim().length <= n
    ? v.trim()
    : fail("Проверьте поля формы", 400);
const hash = async (p, s) =>
  Buffer.from(await promisify(scrypt)(str(p, 128), s, 64)).toString("hex");
const timer = new Map();
let queue = Promise.resolve();
function write(fn) {
  const result = queue.then(fn);
  queue = result.catch(() => {});
  return result;
}
function schedule(g) {
  clearTimeout(timer.get(g.code));
  timer.delete(g.code);
  if (!g.end || g.paused != null) return;
  timer.set(
    g.code,
    setTimeout(
      () =>
        write(async () => {
          if (records.get("game:" + g.code) !== g) return;
          const next = structuredClone(g);
          advance(next);
          await commit(next);
        }).catch((e) => {
          console.error(e);
          setTimeout(() => schedule(records.get("game:" + g.code)), 2000);
        }),
      Math.max(0, g.end - Date.now()),
    ),
  );
}
// Keep personal picks only until the round changes. Only totals go into the database.
const currentPicks = new Map();
async function commit(g, photo, pick) {
  await save("game:" + g.code, g);
  if (g.phase === "finished" || currentPicks.get(g.code)?.round !== g.round)
    currentPicks.delete(g.code);
  if (pick) {
    if (!currentPicks.has(g.code))
      currentPicks.set(g.code, { round: g.round, byPlayer: new Map() });
    currentPicks.get(g.code).byPlayer.set(pick.name, pick.values);
  }
  if (photo) addPhoto(g.code, photo.name, photo.png);
  if (g.phase === "finished") expireRoom(g.code);
  schedule(g);
  io.to(g.code).emit("sync");
}
for (const g of list("game")) schedule(g);
io.on("connection", (s) =>
  s.on("watch", (code) => {
    if (typeof code === "string" && /^\d{6}$/.test(code)) s.join(code);
  }),
);
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy":
      "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  });
  next();
});
app.get("/healthz", (req, res) => res.json({ ok: true }));
async function sendPage(req, res) {
  const host = req.get("host");
  if (!host || !/^[a-z0-9.:[\]-]+$/i.test(host)) return res.sendStatus(400);
  const scheme =
    req.secure || process.env.COOKIE_SECURE === "true" ? "https" : "http";
  const origin = scheme + "://" + host;
  const path = /^\/join\/\d{6}$/.test(req.path) ? req.path : "/";
  const html = await readFile("dist/index.html", "utf8");
  res
    .set("Cache-Control", "no-cache")
    .send(
      html
        .replace("__QUIZ_ORIGIN__", origin)
        .replace("__QUIZ_URL__", origin + path),
    );
}
app.get(["/", "/index.html"], sendPage);
app.use(express.static("dist", { index: false }));
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.method === "POST" && (req.get("x-quiz") !== "1" || !req.is("json")))
    return res.sendStatus(403);
  const cookies = Object.fromEntries(
    (req.headers.cookie || "").split(";").map((s) => s.trim().split("=")),
  );
  const auth = sessions.get(cookies.auth);
  if (auth && auth.until > Date.now()) req.user = records.get(auth.key);
  if (req.user?.disabled) delete req.user;
  req.sid = cookies.auth;
  req.guest = cookies.guest;
  next();
});
const admin = (req) => {
  if (req.user?.role !== "admin") fail();
};
app.use(
  "/api/quiz",
  (req, res, next) => {
    admin(req);
    next();
  },
  express.json({ limit: "17mb" }),
);
app.use("/api", express.json({ limit: "1mb" }));
const cookie = (res, key, val) =>
  res.cookie(key, val, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    maxAge: key === "guest" ? 86400000 * 30 : 43200000,
  });
const info = (g) => ({
  code: g.code,
  title: g.quiz.title,
  group: g.group,
  date: g.date,
  phase: g.phase,
  results: ranking(g),
});
app.get("/api/state", (req, res) => {
  const u = req.user;
  const result = {
    setup: !records.has("admin"),
    role: u?.role,
    login: u?.login,
    group: u?.group,
  };
  if (u) {
    result.games = list("game")
      .filter(
        (g) =>
          u.role === "admin" || (g.group === u.group && g.phase === "finished"),
      )
      .map(info);
    if (u.role === "admin") {
      result.quizzes = list("quiz").map(publicQuiz);
      if (u === records.get("admin")) {
        const second = records.get("secondAdmin");
        result.second = second
          ? { login: second.login, disabled: !!second.disabled }
          : null;
      }
      result.mods = list("mod").map(({ login, group, disabled }) => ({
        login,
        group,
        disabled,
      }));
      result.apiEnabled = Boolean(process.env.RESULTS_API_KEY?.length >= 32);
    }
  }
  res.json(result);
});
app.get("/api/avatar/:code/:photo", (req, res) => {
  const { code, photo } = req.params;
  const g = records.get("game:" + code);
  if (
    !g ||
    (req.user?.role !== "admin" &&
      !g.players.some((p) => p.guest === req.guest))
  )
    fail();
  const item = g.players
    .map((p) => photoFor(code, p.name))
    .find((x) => x?.id === photo);
  if (!item) fail("Аватар недоступен", 404);
  res
    .set("Cross-Origin-Resource-Policy", "same-origin")
    .type("png")
    .send(item.png);
});
app.get("/api/image/:hash", (req, res) => {
  const { hash } = req.params;
  if (req.user?.role !== "admin") {
    const g = records.get("game:" + req.query.game);
    const p = g?.players.find((x) => x.guest === req.guest);
    if (!p) fail();
    const visible =
      g.phase === "finished"
        ? g.quiz.images
        : forQuestion(g.quiz, p.order[g.round]);
    if (!Object.values(visible ?? {}).includes(hash)) fail();
  }
  const image = records.get("image:" + hash);
  if (!image) fail("Изображение не найдено", 404);
  res
    .set({
      "Content-Type": image.type,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "private, no-cache",
    })
    .send(Buffer.from(image.base64, "base64"));
});
function readResults(req, res, next) {
  if (req.user?.role === "admin") return next();
  const key = process.env.RESULTS_API_KEY;
  const auth = Buffer.from(req.get("authorization") || "");
  const expected = Buffer.from("Bearer " + key);
  if (
    !key ||
    key.length < 32 ||
    auth.length !== expected.length ||
    !timingSafeEqual(auth, expected)
  )
    fail();
  next();
}
app.get("/api/v1/games", readResults, (req, res) => {
  res.json(
    list("game")
      .filter(
        (g) =>
          g.phase === "finished" &&
          (!req.query.group || req.query.group === g.group),
      )
      .sort((a, b) => b.date - a.date)
      .map((g) => ({
        code: g.code,
        title: g.quiz.title,
        date: g.date,
        group: g.group,
      })),
  );
});
app.get("/api/v1/games/:code/results", readResults, (req, res) => {
  const g = records.get("game:" + req.params.code);
  if (!g) fail("Игра не найдена", 404);
  if (g.phase !== "finished" && req.user?.role !== "admin")
    fail("Игра ещё идёт", 409);
  res.json(info(g));
});
function breakdown(g, i, p) {
  const tally = g.tallies?.[i];
  if (!tally) return;
  const q = g.quiz.questions[i];
  const order = p ? p.options[i] : q.options.map((_, j) => j);
  return {
    total: tally.total,
    options: order.map((j) => {
      const option = q.options[j];
      return {
        ...option,
        correct: q.correctAnswers.includes(option.id),
        percent: tally.total
          ? Math.round((tally.counts[j] * 1000) / tally.total) / 10
          : 0,
      };
    }),
  };
}
app.get("/api/game/:code", (req, res) => {
  const g = records.get("game:" + req.params.code);
  if (!g) fail("Комната не найдена", 404);
  const p = g.players.find((x) => x.guest === req.guest);
  const screen = req.query.host === "screen";
  const host = req.user?.role === "admin" && (req.query.host === "1" || screen);
  if (req.query.host && !host) fail();
  if (!p && !host) fail();
  const data = {
    ...info(g),
    host,
    round: g.round,
    total: g.quiz.questions.length,
    end: g.end,
    paused: g.paused,
    now: Date.now(),
    mixed: g.quiz.shuffleQuestions,
    participants: g.players.length,
    duration: g.duration,
    answered: g.players.filter((x) => x.answers[g.round]).length,
  };
  if ((!host || screen) && g.phase === "question") data.results = [];
  data.rules = g.rules ?? {};
  data.special = special(g);
  data.teamCount = g.teamCount || 0;
  const byName = new Map(g.players.map((x) => [x.name, x]));
  for (const row of data.results) {
    const player = byName.get(row.name);
    row.avatar = player.avatar;
    row.photo = photoFor(g.code, row.name)?.id;
    row.team = player.team;
  }
  if (!host) {
    data.team = p.team;
    data.canDouble = !!g.rules?.double && !p.usedDouble;
    data.reacted = p.answers[g.round]?.reaction;
  }
  if (g.rules?.reactions && ["question", "reveal"].includes(g.phase)) {
    data.reactions = reactions
      .map((emoji) => ({
        emoji,
        count: g.players.filter((x) => x.answers[g.round]?.reaction === emoji)
          .length,
      }))
      .filter((x) => x.count);
  }
  if (g.phase === "reveal" || g.phase === "finished") {
    const round = Math.min(g.round, g.quiz.questions.length - 1);
    data.fastest = roundStats(g, data.results, round);
    data.roundCorrect = g.players.filter(
      (x) => x.answers[round]?.correct,
    ).length;
    if (g.phase === "finished") data.awards = awards(g);
    if (!host) {
      const a = p.answers[round];
      if (a)
        data.feedback = {
          correct: a.correct,
          earned: a.earned,
          elapsed: a.skip ? undefined : a.elapsed,
          bonus: a.bonus,
          boost: a.boost,
          base: a.base,
          speed: a.speed,
        };
    }
  }
  if (g.phase === "question" || g.phase === "reveal") {
    const i = host ? g.round : p.order[g.round];
    const q = g.quiz.questions[i];
    if (!host || !data.mixed) {
      const { text, type, options, correctAnswers } = q;
      data.question = {
        points: cost(q, g.quiz.scoring) * (data.special ? 2 : 1),
        images: forQuestion(g.quiz, i),
        text,
        type,
        options: host ? options : p.options[i].map((j) => options[j]),
        right:
          type === "matching"
            ? host
              ? [...correctAnswers].sort()
              : p.right[i].map((j) => correctAnswers[j])
            : [],
      };
      if (g.phase === "reveal" && !data.mixed) {
        data.solution = solution(q);
        data.breakdown = breakdown(g, i, host ? null : p);
      }
    }
  }
  if (host) {
    if (screen) return res.json(data);
    data.integers = g.integers;
    data.events = g.events ?? [];
    if (g.phase === "finished")
      data.analysis = report(g).map((q, i) => ({
        ...q,
        images: forQuestion(g.quiz, i),
      }));
    data.skipped = g.players
      .filter((x) => x.answers[g.round]?.skip)
      .map((x) => x.name);
  } else {
    data.me = p.name;
    data.picked = currentPicks.get(g.code)?.byPlayer.get(p.name);
    data.myScore =
      g.phase === "question"
        ? p.score - (p.answers[g.round]?.earned ?? 0)
        : p.score;
    data.answer = p.answers[g.round]?.skip
      ? "skip"
      : p.answers[g.round]
        ? "accepted"
        : null;
    if (g.phase === "finished")
      data.review = p.order.map((i, round) => ({
        breakdown: breakdown(g, i, p),
        elapsed: p.answers[round]?.skip ? undefined : p.answers[round]?.elapsed,
        earned: p.answers[round]?.earned,
        correct: p.answers[round]?.correct,
        images: forQuestion(g.quiz, i),
        text: g.quiz.questions[i].text,
        solution: solution(g.quiz.questions[i]),
      }));
  }
  res.json(data);
});
function solution(q) {
  if (q.type === "text") return q.correctAnswers.join(" / ");
  if (q.type === "matching")
    return q.options
      .map((o, i) => o.text + " → " + q.correctAnswers[i])
      .join("\n\n");
  return q.options
    .filter((o) => q.correctAnswers.includes(o.id))
    .map((o) => o.text)
    .join("\n\n");
}
app.use(
  "/api/login",
  rateLimit({
    windowMs: 60000,
    limit: 12,
    skipSuccessfulRequests: true,
    message: { error: "Повторите через минуту" },
  }),
);
let scanning = false;
app.post("/api/scan", async (req, res) => {
  admin(req);
  if (scanning) fail("Сканирование уже запущено", 409);
  scanning = true;
  try {
    res.json(await scan(write));
  } finally {
    scanning = false;
  }
});
app.post("/api/:action", async (req, res) => {
  if (!req.body || typeof req.body !== "object") fail("Ожидается JSON", 400);
  const received = Date.now();
  const action = req.params.action,
    b = req.body;
  const result = await write(async () => {
    if (action === "forget") {
      res.clearCookie("guest");
      return {};
    }
    if (req.user && req.user !== records.get(sessions.get(req.sid)?.key))
      fail();
    if (action === "invite" || action === "secondAccess") {
      admin(req);
      if (req.user !== records.get("admin")) fail();
      const second = records.get("secondAdmin");
      if (action === "invite") {
        if (second) fail("Второй администратор уже зарегистрирован", 409);
        invitation =
          b.cancel === true
            ? undefined
            : { invite: token(), until: Date.now() + 30 * 60000 };
        return invitation ?? {};
      }
      if (!second || typeof b.disabled !== "boolean") fail();
      await save("secondAdmin", { ...second, disabled: b.disabled });
      for (const [sid, v] of sessions)
        if (v.key === "secondAdmin") sessions.delete(sid);
      return {};
    }
    if (action === "access") {
      admin(req);
      const key = "mod:" + str(b.login);
      const user = records.get(key);
      if (!user || typeof b.disabled !== "boolean") fail();
      await save(key, { ...user, disabled: b.disabled });
      for (const [sid, v] of sessions) if (v.key === key) sessions.delete(sid);
      return {};
    }
    if (action === "logout") {
      sessions.delete(req.sid);
      res.clearCookie("auth");
      return {};
    }
    if (["login", "moderator", "accept"].includes(action)) {
      const first = records.get("admin"),
        second = records.get("secondAdmin");
      if (action === "moderator") admin(req);
      if (
        action === "accept" &&
        (!first ||
          second ||
          !invitation ||
          invitation.until <= Date.now() ||
          b.invite !== invitation.invite)
      )
        fail("Ссылка недействительна. Попросите новое приглашение.");
      const login = str(b.login);
      const existing =
        first?.login === login
          ? "admin"
          : second?.login === login
            ? "secondAdmin"
            : "mod:" + login;
      const key =
        action === "accept"
          ? "secondAdmin"
          : action === "moderator"
            ? "mod:" + login
            : !first
              ? "admin"
              : existing;
      if (action !== "login" || !first) {
        if (key === "admin" && b.setup !== setup)
          fail("Неверный код настройки");
        if (records.has(existing)) fail("Логин занят", 400);
        if (str(b.password, 128).length < 8) fail("Минимум 8 символов", 400);
        const salt = token();
        await save(key, {
          login,
          salt,
          password: await hash(b.password, salt),
          role: action === "moderator" ? "moderator" : "admin",
          group: action === "moderator" ? str(b.group) : null,
        });
        if (action === "moderator") return {};
        if (action === "accept") invitation = undefined;
      } else {
        const u = records.get(key);
        if (
          !u ||
          u.disabled ||
          !timingSafeEqual(
            Buffer.from(u.password),
            Buffer.from(await hash(b.password, u.salt)),
          )
        )
          fail("Неверный логин или пароль");
      }
      const id = token();
      sessions.set(id, { key, until: Date.now() + 43200000 });
      cookie(res, "auth", id);
      return {};
    }
    if (action === "quiz") {
      admin(req);
      let parsed, images, pending;
      try {
        const raw =
          b.source !== undefined ? parseSource(b.source, b.filename) : b.quiz;
        parsed = validate(raw);
        const existing = b.id ? records.get("quiz:" + b.id)?.images : undefined;
        ({ images, pending } = await collect(
          parsed.refs,
          { ...raw.images, ...b.uploads },
          existing,
        ));
      } catch (e) {
        fail("Ошибка импорта — " + e.message, 400);
      }
      const same = list("quiz").find((q) => q.title === parsed.data.title);
      if (b.id && same && same.id !== b.id)
        fail("Такое название уже занято", 409);
      const id = b.id || same?.id || randomUUID();
      if (b.id && !records.has("quiz:" + id)) fail();
      await storeImages(pending);
      await save("quiz:" + id, {
        id,
        ...parsed.data,
        checksum: same?.checksum,
        sourceHash: same?.sourceHash,
        sourceRefs: same?.sourceRefs,
        sourceEmbedded: same?.sourceEmbedded,
        images,
        refs: parsed.refs,
      });
      return { id };
    }
    if (action === "create") {
      admin(req);
      const test = records.get("quiz:" + b.id);
      if (!test) fail();
      let code;
      do {
        code = String(randomInt(100000, 1000000));
      } while (records.has("game:" + code));
      const teamCount = Number(b.teamCount ?? 0);
      if (![0, 2, 3, 4].includes(teamCount))
        fail("Выберите от двух до четырёх команд", 400);
      const rules = Object.fromEntries(
        Object.keys(perks).map((k) => [k, b.fun === true && b[k] === true]),
      );
      await commit({
        code,
        rules,
        teamCount,
        integers: true,
        turboRound:
          rules.turbo && test.questions.length > 1
            ? randomInt(test.questions.length - 1)
            : null,
        quiz: structuredClone(test),
        tallies: test.questions.map((q) =>
          q.type.endsWith("_choice")
            ? { total: 0, counts: q.options.map(() => 0) }
            : null,
        ),
        group: str(b.group),
        date: Date.now(),
        phase: "lobby",
        round: -1,
        players: [],
      });
      return { code };
    }
    const g = structuredClone(records.get("game:" + b.code));
    if (g && action === "removeAvatar") {
      admin(req);
      removePhoto(g.code, str(b.name, 32));
      io.to(g.code).emit("sync");
      return {};
    }
    let photo, pick;
    if (g && action === "adjust") {
      admin(req);
      const p = g.players.find((x) => x.name === b.name);
      if (
        !p ||
        g.phase !== "finished" ||
        !Number.isFinite(b.score) ||
        b.score < 0 ||
        b.score > 10000000
      )
        fail("Проверьте участника и баллы", 400);
      if (p.score !== b.previous)
        fail("Счёт изменился, обновите страницу", 409);
      const score = g.integers
        ? Math.round(b.score)
        : Math.round(b.score * 100) / 100;
      (g.events ??= []).push({
        time: Date.now(),
        name: p.name,
        action: "Коррекция",
        from: p.score,
        to: score,
        reason: str(b.reason, 200),
      });
      p.score = score;
      await commit(g);
      return {};
    }
    if (!g || g.phase === "finished")
      fail("Комната не найдена или игра завершена", 404);
    if (action === "join") {
      const name = str(b.name, 32)
        .replace(/[\p{Cf}\p{Cc}]/gu, "")
        .trim();
      if (!name) fail("Введите ник", 422);
      if (hasProfanity(name))
        fail("В нике есть недопустимое выражение. Введите другой ник.", 422);
      const old = g.players.find((p) => p.guest === req.guest);
      if (!old) {
        if (g.players.some((p) => p.name.toLowerCase() === name.toLowerCase()))
          fail("Ник уже занят", 400);
        if (g.players.length >= 100) fail("Комната заполнена", 400);
        const guest = /^[a-f0-9]{48}$/.test(req.guest) ? req.guest : token();
        if (g.teamCount && g.phase !== "lobby")
          fail("Команды уже сформированы", 409);
        const team = g.teamCount
          ? teams[g.players.length % g.teamCount]
          : undefined;
        const avatar = avatars.includes(b.avatar)
          ? b.avatar
          : avatars[g.players.length % avatars.length];
        if (b.photo != null) photo = { name, png: encodePhoto(b.photo) };
        g.players.push({ ...player(name, g.quiz), guest, team, avatar });
        cookie(res, "guest", guest);
      }
    } else if (action === "react") {
      const a = g.players.find((x) => x.guest === req.guest)?.answers[g.round];
      if (
        !g.rules?.reactions ||
        !a ||
        a.skip ||
        a.reaction ||
        g.round !== b.round ||
        !["question", "reveal"].includes(g.phase) ||
        !reactions.includes(b.emoji)
      )
        fail();
      a.reaction = b.emoji;
    } else if (action === "answer" || action === "skip" || action === "pass") {
      const p = g.players.find((x) => x.guest === req.guest);
      if (
        !p ||
        g.phase !== "question" ||
        g.paused != null ||
        received >= g.end ||
        g.round !== b.round ||
        p.answers[g.round]
      )
        fail("Приём ответов закрыт", 409);
      const q = current(g, p),
        skip = action !== "answer";
      if (
        !skip &&
        (!Array.isArray(b.values) ||
          !b.values.length ||
          b.values.length > 12 ||
          !b.values.every(
            (v) => typeof v === "string" && v.trim() && v.length <= 500,
          ))
      )
        fail("Введите или выберите ответ", 400);
      const tally = g.tallies?.[p.order[g.round]];
      if (!skip && tally) {
        const picks = new Set(b.values);
        const selected = q.options.map((o) => picks.has(o.id));
        if (
          picks.size !== b.values.length ||
          selected.filter(Boolean).length !== picks.size ||
          (q.type === "single_choice" && picks.size !== 1)
        )
          fail("Проверьте выбранные варианты", 400);
        pick = { name: p.name, values: b.values };
        tally.total++;
        selected.forEach((v, j) => {
          if (v) tally.counts[j]++;
        });
      }
      const remaining = Math.max(0, g.end - received);
      const duration = g.duration ?? q.timeLimit * 1000;
      const values =
        !skip && q.type === "matching"
          ? orderedPairs(q, p.options[p.order[g.round]], b.values)
          : b.values;
      if (!skip && !values)
        fail("Для каждого задания выберите отдельную пару", 400);
      const correct = !skip && grade(q, values);
      const boost = !skip && b.double === true;
      if (boost && (!g.rules?.double || p.usedDouble))
        fail("Удвоение недоступно", 409);
      if (boost) p.usedDouble = true;
      const factor = (special(g) ? 2 : 1) * (boost ? 2 : 1);
      const raw = skip
        ? 0
        : answerPoints(q, values, g.quiz.scoring, remaining / duration) *
          factor;
      const bonus =
        correct && g.rules?.streak && streak(p, g.round - 1) >= 2
          ? Math.round(cost(q, g.quiz.scoring) * factor * 0.1)
          : 0;
      const earned = (g.integers ? Math.round(raw) : raw) + bonus;
      const base = correct ? cost(q, g.quiz.scoring) * factor : undefined;
      const speed = correct
        ? Math.round((earned - base - bonus) * 100) / 100
        : undefined;
      if (skip)
        (g.events ??= []).push({
          time: Date.now(),
          round: g.round + 1,
          name: p.name,
          action: action === "pass" ? "Вопрос пропущен" : "Страница скрыта",
        });
      p.score = Math.round((p.score + earned) * 100) / 100;
      if (correct) p.correct++;
      p.answers[g.round] = {
        skip,
        correct,
        earned,
        bonus,
        boost,
        remaining,
        base,
        speed,
        elapsed: Math.max(0, duration - remaining),
      };
    } else {
      admin(req);
      if (b.round !== undefined && b.round !== g.round)
        fail("Раунд уже сменился", 409);
      if (
        action === "extend" &&
        g.phase === "question" &&
        (g.paused != null || Date.now() < g.end)
      ) {
        g.duration =
          (g.duration ?? g.quiz.questions[g.round].timeLimit * 1000) + 10000;
        if (g.paused != null) g.paused += 10000;
        else g.end += 10000;
      } else if (action === "next" && g.phase === "reveal" && g.paused == null)
        advance(g);
      else if (action === "start" && g.phase === "lobby" && g.players.length) {
        if (g.players.length < g.teamCount)
          fail("Дождитесь хотя бы одного игрока на команду", 400);
        advance(g);
      } else if (action === "pause" && g.end > Date.now() && g.paused == null)
        g.paused = Math.max(0, g.end - Date.now());
      else if (action === "resume" && g.paused != null) {
        g.end = Date.now() + g.paused;
        delete g.paused;
      } else if (action === "restore" && g.phase === "question") {
        const p = g.players.find((x) => x.name === b.name);
        if (!p?.answers[g.round]?.skip) fail();
        p.answers[g.round] = null;
        (g.events ??= []).push({
          time: Date.now(),
          round: g.round + 1,
          name: p.name,
          action: "Пропуск отменён",
        });
      } else if (action === "finish") {
        if (g.phase === "question") finishRound(g);
        g.phase = "finished";
        g.end = null;
        delete g.paused;
      } else fail("Действие недоступно", 400);
    }
    await commit(g, photo, pick);
    return { code: g.code };
  });
  res.json(result);
});
app.use("/api", (req, res) => res.sendStatus(404));
app.get("/{*path}", sendPage);
app.use((err, req, res, next) => {
  if (!err.status) console.error(err);
  res
    .status(err.status || 500)
    .json({ error: err.status ? err.message : "Ошибка сервера" });
});
http.listen(process.env.PORT || 3000, () => console.log("QuizTEC готов"));
