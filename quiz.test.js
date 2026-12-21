import { hasProfanity } from "./profanity.js";
import {
  mkdir,
  readFile,
  mkdtemp,
  writeFile,
  rm,
  rename,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { quiz, grade, orderedPairs, player, answerPoints } from "./quiz.js";
import demo from "./demo.json" with { type: "json" };
const multi = {
  type: "multiple_choice",
  text: "Выберите гласные",
  options: ["а", "б", "в", "и"].map((id) => ({ id, text: id })),
  correctAnswers: ["а", "и"],
  points: 2,
};
test("Частичные баллы и штраф за ошибку в multiple_choice", () => {
  for (const [ids, expected] of [
    ["аи", 2],
    ["и", 1],
    ["иб", 0.5],
    ["аиб", 1.5],
    ["аби", 1.5],
    ["абв", 0],
    ["бв", 0],
    ["абви", 0],
    ["", 0],
    ["аа", 0],
    ["ах", 0],
  ])
    assert.equal(answerPoints(multi, [...ids]), expected, ids);
  assert.equal(answerPoints({ ...multi, points: 100 }, ["и", "б"]), 25);
  assert.equal(
    answerPoints({ ...multi, correctAnswers: ["а", "б", "и"] }, [
      "а",
      "б",
      "в",
      "и",
    ]),
    0,
  );
  assert.equal(
    answerPoints({ ...multi, correctAnswers: ["а", "б", "и", "в"] }, [
      "а",
      "б",
      "в",
      "и",
    ]),
    2,
  );
});
test("Порядок и проверка пар", () => {
  const q = quiz.parse(demo);
  assert.deepEqual(player("Иван", q).order, [0, 1, 2]);
  assert(grade(q.questions[2], ["8", "1", "11"]));
  assert(!grade(q.questions[2], ["8", "11", "1"]));
  assert(grade(q.questions[1], [" CONST "]));
  assert(!quiz.safeParse({ ...demo, questions: [] }).success);
});
test(
  "Снимок викторины, права модератора, пропуск, результат",
  { timeout: 15000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "quiztec-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const child = spawn(process.execPath, ["server.js"], {
      env: {
        ...process.env,
        PORT: "34391",
        QUIZ_DIR: dir,
        SETUP_CODE: "test",
        DB_TYPE: "sqlite",
        DB_SQLITE_PATH: ":memory:",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => child.kill());
    for await (const buf of child.stdout)
      if (buf.toString().includes("готов")) break;
    function client() {
      let cookie = "";
      return async (path, body, status = 200) => {
        const res = await fetch("http://127.0.0.1:34391/api/" + path, {
          method: body ? "POST" : "GET",
          headers: {
            cookie,
            "content-type": "application/json",
            "x-quiz": "1",
          },
          body: JSON.stringify(body),
        });
        if (res.headers.has("set-cookie"))
          cookie = res.headers.get("set-cookie").split(";")[0];
        const data = res.headers.get("content-type")?.startsWith("image/")
          ? await res.text()
          : await res.json();
        assert.equal(res.status, status, path + " " + JSON.stringify(data));
        return data;
      };
    }
    const admin = client(),
      mod = client(),
      guest = client(),
      password = "test12345";
    await admin("login", { login: "admin", password, setup: "test" });
    await admin("moderator", { login: "mod", password, group: "А" });
    await mod("login", { login: "mod", password });
    const second = client();
    const account = { login: "teacher", password: "teacher-test-123" };
    await guest("invite", {}, 403);
    await mod("invite", {}, 403);
    await second("login", { ...account, setup: "test" }, 403);
    const old = await admin("invite", {});
    const { invite } = await admin("invite", {});
    await second("accept", { ...account, invite: old.invite }, 403);
    for (const login of ["admin", "mod"])
      await second("accept", { ...account, login, invite }, 400);
    await second("accept", { ...account, invite });
    await guest("accept", { ...account, login: "third", invite }, 403);
    await admin("invite", {}, 409);
    await second("invite", {}, 403);
    await second("secondAccess", { disabled: true }, 403);
    await mod("secondAccess", { disabled: true }, 403);
    await admin("moderator", { ...account, group: "А" }, 400);
    assert.deepEqual((await admin("state")).second, {
      login: "teacher",
      disabled: false,
    });
    assert.equal((await mod("state")).second, undefined);
    assert.equal((await second("state")).role, "admin");
    const shared = await second("create", { id: "demo", group: "Б" });
    await admin("finish", shared);
    await admin("secondAccess", { disabled: true });
    assert.equal((await second("state")).role, undefined);
    await second("login", account, 403);
    await admin("secondAccess", { disabled: false });
    await second("login", account);
    assert.equal((await second("state")).login, account.login);
    await mod("create", { id: "demo", group: "А" }, 403);
    await mod("scan", {}, 403);
    const path = join(dir, "a.json");
    const original = { ...demo, title: "Файловый тест" };
    await writeFile(path, JSON.stringify(original));
    assert.equal((await admin("scan", {})).created, 1);
    await rename(path, join(dir, "b.json"));
    assert.equal((await admin("scan", {})).skipped, 1);
    const { id } = (await admin("state")).quizzes.find(
      (q) => q.title === original.title,
    );

    const { code } = await admin("create", { id, group: "А" });
    const changed = {
      title: original.title,
      questions: [
        { type: "text", text: "Новый вопрос", correctAnswers: ["да"] },
      ],
    };
    await writeFile(join(dir, "b.json"), JSON.stringify(changed));
    await writeFile(path, "{");
    const r = await admin("scan", {});
    assert.equal(r.updated, 1);
    assert.equal(r.errors.length, 1);
    const saved = (await admin("state")).quizzes.filter(
      (q) => q.title === original.title,
    );
    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, id);
    assert.equal(saved[0].questions[0].text, "Новый вопрос");
    await writeFile(path, JSON.stringify(original));
    assert.equal((await admin("scan", {})).errors.length, 1);

    const rejected = await guest("join", { code, name: "Х.y.Й_42" }, 422);
    assert.match(rejected.error, /другой ник/i);
    await guest("join", { code, name: "fuck" }, 422);
    await guest("game/" + code, undefined, 403);
    assert.equal((await admin("game/" + code + "?host=1")).results.length, 0);
    const pixels = Buffer.alloc(96 * 96 * 3, 128).toString("base64");
    await guest(
      "join",
      { code, name: "Иван", photo: "data:image/svg+xml;base64,xxx" },
      400,
    );
    await guest("join", { code, name: "Иван", photo: pixels, avatar: "🐸" });
    const lobby = await guest("game/" + code);
    const photo = lobby.results[0].photo;
    assert(photo && !JSON.stringify(lobby).includes(pixels));
    const photoPath = "avatar/" + code + "/" + photo;
    await client()(photoPath, undefined, 403);
    await mod(photoPath, undefined, 403);
    await admin(photoPath);
    await guest(photoPath);
    await guest("removeAvatar", { code, name: "Иван" }, 403);
    await mod("removeAvatar", { code, name: "Иван" }, 403);
    await admin("removeAvatar", { code, name: "Иван" });
    await guest(photoPath, undefined, 404);
    const restored = (await guest("game/" + code)).results[0];
    assert.equal(restored.avatar, "🐸");
    assert.equal(restored.photo, undefined);
    await admin("start", { code });
    const state = await guest("game/" + code);
    assert.equal(state.title, original.title);
    assert(!JSON.stringify(state).includes("correctAnswers"));
    await guest("skip", { code, round: 0 });
    await mod("game/" + code + "?host=screen", undefined, 403);
    await guest("game/" + code + "?host=1", undefined, 403);
    const display = await admin("game/" + code + "?host=screen");
    assert.equal(display.results.length, 0);
    assert(!display.events && !display.skipped);
    await admin("restore", { code, name: "Иван" });
    await guest("answer", { code, round: 0, values: ["b"] });
    await guest("answer", { code, round: 0, values: ["b"] }, 409);
    await admin("finish", { code });
    const other = await admin("create", { id, group: "Б" });
    await admin("finish", other);
    const result = await mod("state");
    assert.equal(result.games.length, 1);
    assert.equal(result.games[0].results[0].score, 100);
    assert(!result.quizzes);
    assert(!result.games[0].events);
    await mod(
      "adjust",
      { code, name: "Иван", score: 100, previous: 100, reason: "Тест" },
      403,
    );
    await admin(
      "adjust",
      { code, name: "Иван", score: 100, previous: 101, reason: "Тест" },
      409,
    );
    await admin("access", { login: "mod", disabled: true });
    assert(!(await mod("state")).games);
    await mod("login", { login: "mod", password }, 403);
    await admin("access", { login: "mod", disabled: false });
    await mod("login", { login: "mod", password });
    const after = await admin("game/" + code + "?host=1");
    assert.equal(after.events.length, 2);
    assert.equal(after.analysis[0].correct, 1);
    const test = await admin("quiz", {
      quiz: { title: "Выбор", questions: [multi] },
    });
    const room = await admin("create", { id: test.id, group: "Б" });
    await guest("join", { ...room, name: "Иван" });
    await admin("start", room);
    await guest("answer", { ...room, round: 0, values: ["б", "и"] });
    await guest("answer", { ...room, round: 0, values: ["а", "и"] }, 409);
    const waiting = await guest("game/" + room.code);
    assert(!waiting.breakdown && !waiting.solution);
    assert.deepEqual(waiting.picked, ["б", "и"]);
    assert.equal(
      (await admin("game/" + room.code + "?host=screen")).picked,
      undefined,
    );
    await admin("finish", room);
    const review = (await guest("game/" + room.code)).review[0];
    assert.equal(review.breakdown.total, 1);
    assert.deepEqual(
      Object.fromEntries(
        review.breakdown.options.map((o) => [o.id, o.percent]),
      ),
      { а: 0, б: 100, в: 0, и: 100 },
    );
    const summary = await admin("v1/games/" + room.code + "/results");
    assert.deepEqual(summary.results, [
      { name: "Иван", place: 1, score: 1, correct: 0 },
    ]);
    await t.test(
      "Команды, одно удвоение, реакции и скрытые результаты",
      async () => {
        const rival = client();
        const challenge = await admin("create", {
          id: "demo",
          group: "Б",
          fun: true,
          teamCount: 2,
          double: true,
          reactions: true,
          streak: true,
          finale: true,
        });
        const path = "game/" + challenge.code;
        const round = { ...challenge, round: 0 };
        await guest("join", { ...challenge, name: "Лис", avatar: "🦊" });
        await admin("start", challenge, 400);
        await rival("join", { ...challenge, name: "Кот" });
        await admin("start", challenge);
        await client()("join", { ...challenge, name: "Опоздал" }, 409);
        await guest("join", { ...challenge, name: "Лис" });
        await guest("react", { ...round, emoji: "🔥" }, 403);
        await guest("answer", { ...round, double: true, values: ["b"] });
        await rival("answer", { ...round, values: ["a"] });
        await guest("react", { ...round, emoji: "🔥" });
        await guest("react", { ...round, emoji: "😂" }, 403);
        const screen = await admin(path + "?host=screen");
        assert.deepEqual(screen.results, []);
        assert.deepEqual(screen.reactions, [{ emoji: "🔥", count: 1 }]);
        assert(!screen.fastest && !screen.feedback && !screen.events);
        assert.equal((await guest(path)).canDouble, false);
        await admin("finish", challenge);
        const final = await guest(path);
        assert.equal(final.fastest.length, 1);
        assert.equal(final.fastest[0].name, "Лис");
        assert.equal(final.results[0].score, 200);
        assert.notEqual(final.results[0].team, final.results[1].team);
        assert.equal(final.results[0].avatar, "🦊");
        assert.equal(final.feedback.boost, true);
        assert(!JSON.stringify(final).includes("guest"));
      },
    );
    await mod("game/" + other.code, undefined, 403);
    await mod("v1/games/" + code + "/results", undefined, 403);
    await t.test(
      "YAML, изображения в вопросах и вариантах, контрольные суммы и доступ",
      async () => {
        await rm(path);
        await rm(join(dir, "b.json"));
        await mkdir(join(dir, "images"));
        const image = join(dir, "images/array.svg");
        const originalSvg = await readFile("examples/images/array.svg", "utf8");
        await writeFile(image, originalSvg);
        await writeFile(
          join(dir, "example.yaml"),
          await readFile("examples/javascript.yaml"),
        );
        assert.equal((await admin("scan", {})).created, 1);
        assert.equal((await admin("scan", {})).skipped, 1);
        const getTest = async () =>
          (await admin("state")).quizzes.find((q) =>
            q.title.includes("массивы"),
          );
        const saved = await getTest();
        const target = await admin("create", { id: saved.id, group: "В" });
        const imageUrl =
          "image/" + saved.images["images/array.svg"] + "?game=" + target.code;
        await guest("join", { ...target, name: "Пётр" });
        await admin("start", target);
        assert.deepEqual(
          (await guest("game/" + target.code)).question.images,
          {},
        );
        await guest(imageUrl, undefined, 403);
        await mod(imageUrl, undefined, 403);
        await writeFile(image, originalSvg.replace("#6643ef", "#111111"));
        assert.equal((await admin("scan", {})).updated, 1);
        const edited = await getTest();
        assert.notDeepEqual(edited.images, saved.images);
        assert.equal(edited.id, saved.id);
        await rm(image);
        assert.equal((await admin("scan", {})).errors.length, 1);
        assert.deepEqual((await getTest()).images, edited.images);
        await admin("finish", target);
        assert.equal(await guest(imageUrl), originalSvg);
        await guest(
          "image/" + edited.images["images/array.svg"] + "?game=" + target.code,
          undefined,
          403,
        );
        const content = JSON.parse(
          await readFile("examples/arrays.json", "utf8"),
        );
        const uploads = {
          "images/array.svg":
            "data:image/svg+xml;base64," +
            Buffer.from(originalSvg).toString("base64"),
        };
        const web = await admin("quiz", { quiz: content, uploads });
        assert(web.id);
        content.questions[1].options[0].text = "![bad](images/../data.png)";
        await admin("quiz", { quiz: content, uploads }, 400);
        content.questions[1].options[0].text =
          "![bad](https://example.com/image.jpg)";
        await admin("quiz", { quiz: content, uploads }, 400);
        content.questions[1].options[0].text = "`![ignored](images/no.jpg)`";
        await admin("quiz", { quiz: content, uploads });
      },
    );
  },
);

test("Фильтр никнеймов учитывает регистр, разделители, подмены и повторы", () => {
  for (const nick of [
    "Х.y.Й_42",
    "БЛЯТЬ",
    "п и 3 д а",
    "ёбаный",
    "cyкa",
    "су\u200bка",
    "МУУУДАК",
    "f.u.c.k",
    "shit",
    "cunt",
    "ＢＩＴＣＨ",
    "sh1t",
    "a$$hole",
    "ПИДОР",
    "blyat",
    "хуйня",
  ])
    assert.equal(hasProfanity(nick), true, nick);
  for (const nick of [
    "Илья",
    "Артём",
    "Глеб",
    "Лебедев",
    "Себастьян",
    "Сухой",
    "Олег 42",
    "Маша_Иванова",
    "Александр",
    "Воробьёв",
    "Рубля",
    "Classic",
    "Assistant",
    "Scunthorpe",
    "Настя",
    "Михаил",
    "Хлеб",
    "Лиза",
    "Марк",
    "Семён",
    "Захар",
    "Николай",
    "Лебедь",
    "QuizMaster",
    "Денис",
    "Василий",
    "Серёжа",
    "Пётр",
    "Никита",
    "Гребень",
    "Евгений",
    "Лёха",
    "Григорий",
    "Ярослав",
  ])
    assert.equal(hasProfanity(nick), false, nick);
});

test("Автоцена, ручная цена, бонус и доли за пары", () => {
  const q = quiz.parse({
    title: "Тест",
    questions: [
      {
        type: "text",
        difficulty: "hard",
        text: "Введите ответ",
        correctAnswers: ["да"],
      },
    ],
  }).questions[0];
  assert.equal(answerPoints(q, ["да"]), 255);
  assert.equal(
    answerPoints(q, ["да"], { basePoints: 200, speedBonus: 0.2 }, 0.5),
    561,
  );
  assert.equal(answerPoints({ ...q, points: 37 }, ["да"]), 37);
  assert.equal(answerPoints(multi, ["а", "б"], { partialCredit: false }), 0);
  assert.equal(answerPoints(multi, ["а", "б"], { wrongChoicePenalty: 1 }), 0);
  const pairs = quiz.parse(demo).questions[2];
  assert.equal(
    answerPoints(pairs, ["8", "11", "1"], { partialCredit: true }),
    50,
  );
  assert.equal(answerPoints(pairs, ["8", "11", "1"]), 0);
});

test("Пары учитывают порядок игрока при полном и частичном зачёте", () => {
  const q = { ...demo.questions[2], points: 90 };
  const restore = (...v) => orderedPairs(q, [2, 0, 1], v);
  assert(grade(q, restore("11", "8", "1")));
  assert.equal(
    answerPoints(q, restore("11", "1", "8"), { partialCredit: true }),
    30,
  );
  assert.equal(restore("11", "8", "8"), null);
  assert.equal(restore("11", "8"), null);
  assert.equal(restore("11", "8", "нет"), null);
});
