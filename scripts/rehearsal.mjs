import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

// Run only against an isolated database. Credentials for external tests use TEST_*.
const dir = await mkdtemp(join(tmpdir(), "quiztec-"));
const env = {
  ...process.env,
  PORT: "34392",
  DB_TYPE: process.env.TEST_DB_TYPE || "sqlite",
  DB_SQLITE_PATH: join(dir, "test.sqlite"),
  QUIZ_DIR: dir,
  SETUP_CODE: randomUUID(),
  RESULTS_API_KEY: randomUUID(),
  COOKIE_SECURE: "false",
};
for (const k of ["HOST", "PORT", "USER", "NAME", "PASSWORD"])
  env["DB_" + k] = process.env["TEST_DB_" + k] || "";
if (env.DB_TYPE !== "sqlite") assert(env.DB_NAME.startsWith("quiztec_test"));
const start = async () => {
  const p = spawn(process.execPath, ["server.js"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((ok, fail) => {
    p.stdout.on("data", (d) => {
      if (d.toString().includes("готов")) ok();
    });
    p.once("exit", () => fail(Error("Ошибка запуска")));
  });
  return p;
};
function client(bearer) {
  let cookie = "";
  return async (path, data, status = 200) => {
    const res = await fetch("http://127.0.0.1:34392/api/" + path, {
      headers: {
        cookie,
        "content-type": "application/json",
        "x-quiz": "1",
        authorization: bearer ? "Bearer " + bearer : "",
      },
      method: data ? "POST" : "GET",
      body: JSON.stringify(data),
    });
    if (res.headers.has("set-cookie"))
      cookie = res.headers.get("set-cookie").split(";")[0];
    assert.equal(res.status, status, path);
    return res.json();
  };
}
const admin = client(),
  service = client(env.RESULTS_API_KEY),
  guests = Array.from({ length: 30 }, () => client());
let server;
try {
  server = await start();
  const credentials = {
    login: "host",
    password: randomUUID(),
    setup: env.SETUP_CODE,
  };
  await admin("login", credentials);
  const teacher = client();
  const account = { login: "teacher", password: randomUUID() };
  const { invite } = await admin("invite", {});
  await teacher("accept", { ...account, invite });
  const quiz = await admin("quiz", {
    quiz: {
      title: "Тест",
      shuffleQuestions: true,
      shuffleAnswers: true,
      questions: ["а", "б"].map((id) => ({
        text: id,
        type: "single_choice",
        options: ["а", "б"].map((id) => ({ id, text: id })),
        correctAnswers: [id],
        timeLimit: 5,
      })),
    },
  });
  const room = await admin("create", { id: quiz.id, group: "Тест" });
  const path = "game/" + room.code;
  await Promise.all(
    guests.map((c, i) => c("join", { ...room, name: "Игрок " + i })),
  );
  await admin("start", room);
  await admin("pause", room);
  await guests[0]("answer", { ...room, round: 0, values: ["а"] }, 409);
  await admin("extend", room);
  await admin("resume", room);
  const startTime = Date.now();
  const questions = await Promise.all(guests.map((c) => c(path)));
  await Promise.all(
    guests.map((c, i) =>
      c("answer", { ...room, round: 0, values: [questions[i].question.text] }),
    ),
  );
  console.log(
    env.DB_TYPE,
    "30 участников, чтение и ответы (мс)",
    Date.now() - startTime,
  );
  await guests[0]("answer", { ...room, round: 0, values: ["а"] }, 409);
  if (env.DB_TYPE === "sqlite") {
    const shortRoom = await admin("create", { id: quiz.id, group: "Таймер" });
    const late = client();
    await late("join", { ...shortRoom, name: "Тест" });
    await admin("start", shortRoom);
    await new Promise((resolve) => setTimeout(resolve, 5250));
    await late("answer", { ...shortRoom, round: 0, values: ["а"] }, 409);
    const reveal = await late("game/" + shortRoom.code);
    assert.equal(reveal.phase, "reveal");
    assert(!reveal.solution && !reveal.breakdown);
    await admin("next", shortRoom);
    assert.equal((await late("game/" + shortRoom.code)).round, 1);
    await admin("finish", shortRoom);
  }
  await admin("finish", room);
  const resultPath = "v1/games/" + room.code + "/results";
  await client(randomUUID())(resultPath, undefined, 403);
  await service("create", { id: quiz.id, group: "Тест" }, 403);
  const result = await service(resultPath);
  assert.equal(result.results.length, 30);
  assert(result.results.every((x) => x.score === 100 && x.place === 1));
  await admin("adjust", {
    ...room,
    name: "Игрок 1",
    previous: 100,
    score: 105,
    reason: "Тест",
  });
  assert.equal((await service(resultPath)).results[0].name, "Игрок 1");
  assert.equal(
    (await service("v1/games?group=" + encodeURIComponent("Тест"))).length,
    1,
  );
  server.kill();
  await once(server, "exit");
  server = await start();
  assert.equal((await service(resultPath)).results[0].score, 105);
  const finalReview = (await guests[0](path)).review;
  assert.equal(finalReview.length, 2);
  assert.equal(
    finalReview.reduce((n, x) => n + x.breakdown.total, 0),
    guests.length,
  );
  for (const item of finalReview)
    if (item.breakdown.total)
      assert.equal(item.breakdown.options.find((o) => o.correct).percent, 100);
  await teacher("login", account);
  assert.equal((await teacher("state")).role, "admin");
  await admin("login", {
    login: credentials.login,
    password: credentials.password,
  });
  assert.equal((await admin("state")).second.login, account.login);
  console.log("Перезапуск, обе учётные записи и результаты OK");
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  await rm(dir, { recursive: true });
}
