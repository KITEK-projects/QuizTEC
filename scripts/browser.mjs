import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdtemp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
await mkdir("output/playwright", { recursive: true });
const dir = await mkdtemp(tmpdir() + "/quiz-final-");
const base = "http://localhost:3379";
const browser = await chromium.launch();
const setup = randomUUID();
const server = spawn(process.execPath, ["server.js"], {
  env: {
    ...process.env,
    PORT: "3379",
    SETUP_CODE: setup,
    DB_TYPE: "sqlite",
    DB_SQLITE_PATH: dir + "/data.sqlite",
    QUIZ_DIR: dir,
  },
  stdio: ["ignore", "pipe", "inherit"],
});
try {
  for await (const line of server.stdout)
    if (line.toString().includes("готов")) break;
  const errors = [];
  const page = async (width = 1280) => {
    const p = await (
      await browser.newContext({
        viewport: { width, height: 900 },
        hasTouch: width < 500,
      })
    ).newPage();
    p.setDefaultTimeout(5000);
    p.on("pageerror", (e) => errors.push(e.message));
    return p;
  };
  const click = (p, t) => p.getByText(t, { exact: true }).first().click();
  const h = await page();
  await h.goto(base + "/admin");
  await h.fill("[name=setup]", setup);
  await h.fill("[name=login]", "teacher");
  await h.fill("[name=password]", randomUUID());
  await h.locator("form button").click();
  await click(h, "Администраторы");
  await click(h, "Создать приглашение");
  const invitation = await h.getByLabel("Одноразовая ссылка").inputValue();
  const teacher = await page(375);
  await teacher.goto(invitation);
  await teacher.fill("[name=login]", "second");
  await teacher.fill("[name=password]", randomUUID());
  await teacher.getByText("Принять приглашение").tap();
  await teacher.getByText("Кабинет преподавателя").waitFor();
  assert.equal(teacher.url(), base + "/admin");
  assert.equal(await teacher.getByText("Администраторы").count(), 0);
  await click(h, "Проверить регистрацию");
  await click(h, "Администраторы");
  await h.getByText("second · Доступ открыт").waitFor();
  await click(h, "Викторины");
  await h.fill("[name=group]", "ИСП-21");
  await h.screenshot({ path: "output/playwright/admin-new.png" });
  await click(h, "Создать игру");
  await h.waitForURL("**/host/*");
  const code = h.url().split("/").pop();
  const [a, b] = await Promise.all(
    [375, 1200].map(async (w) => {
      const p = await page(w);
      await p.goto(base + "/join/" + code);
      if (w === 375) {
        const input = p.getByLabel("Файл аватара");
        await input.setInputFiles({
          name: "broken.png",
          mimeType: "image/png",
          buffer: Buffer.from("broken"),
        });
        await p.getByText(/Картинка не открывается/).waitFor();
        const sample = await p.locator(".mascot").screenshot();
        await input.setInputFiles({
          name: "test.png",
          mimeType: "image/png",
          buffer: sample,
        });
        await p.getByAltText("Предпросмотр аватара").waitFor();
        await p.screenshot({
          path: "output/playwright/photo.png",
          fullPage: true,
        });
      }
      await p.fill("[name=name]", w === 375 ? "Иван Иванов" : "Сергей");
      await p.locator("[name=name]").press("Enter");
      await p.waitForURL("**/play/*");
      return p;
    }),
  );
  const projection = await h.context().newPage();
  await projection.goto(base + "/screen/" + code);
  await projection.getByText("Код игры " + code).waitFor();
  assert.equal(
    await projection
      .getByRole("link", { name: "К управлению" })
      .getAttribute("href"),
    "/host/" + code,
  );
  assert.equal(await projection.getByText("Начать игру").count(), 0);
  for (const p of [h, projection, a, b]) {
    const face = p.locator(".rank img.face");
    await face.waitFor();
    assert.equal(
      await face.evaluate(async (img) => {
        await img.decode();
        return img.naturalWidth;
      }),
      96,
    );
  }
  assert.equal(await projection.locator(".hidePhoto").count(), 0);
  await click(h, "Начать игру");
  await projection.getByText("object", { exact: true }).waitFor();
  assert.equal(await projection.getByText("Пауза").count(), 0);
  await a.waitForSelector("input[type=radio]");
  await click(h, "Пауза");
  await b.getByText("Пауза").waitFor();
  await click(h, "+10 секунд");
  await click(h, "Продолжить");
  assert(await a.locator(".submitChoice").isDisabled());
  await a.getByText("object", { exact: true }).tap();
  await a.locator(".selectedChoice .choiceCheck").waitFor();
  await a.waitForTimeout(380);
  await a.screenshot({ path: "output/playwright/choice.png", fullPage: true });
  await click(a, "Ответить");
  await a.getByText("Ответ принят").waitFor();
  await a.reload();
  await a.getByText("Ответ принят").waitFor();
  await a
    .locator(".selectedChoice")
    .getByText("object", { exact: true })
    .waitFor();
  await click(b, "undefined");
  await b.waitForTimeout(330);
  await b.screenshot({
    path: "output/playwright/choice-wide.png",
    fullPage: true,
  });
  await click(b, "Ответить");
  await b.getByText("Ответ принят").waitFor();
  await h.screenshot({ path: "output/playwright/host-new.png" });
  h.on("dialog", (d) => d.accept());
  await click(h, "Завершить игру");
  await a.getByText("Итоги игры").waitFor();
  assert(
    await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await a.locator(".podium img.face").waitFor();
  await h.getByRole("button", { name: "Убрать фото Иван Иванов" }).click();
  await a.locator(".podium img.face").waitFor({ state: "detached" });
  await projection.locator(".rank img.face").waitFor({ state: "detached" });
  const get = async (text, file) => {
    const dl = h.waitForEvent("download");
    await click(h, text);
    await (await dl).saveAs(dir + "/" + file + ".xlsx");
  };
  await get("Скачать Excel", "out");
  const files = unzipSync(await readFile(dir + "/out.xlsx"));
  const xml = "xl/worksheets/sheet1.xml";
  assert(strFromU8(files[xml]).includes("Иван Иванов"));
  files[xml] = strToU8(
    strFromU8(files[xml])
      .replace(">Сергей<", ">Сергей Петров<")
      .replace('<c r="C2"><v>100</v>', '<c r="C2"><f>SUM(G2:H2)</f><v>100</v>'),
  );
  await writeFile(dir + "/book.xlsx", zipSync(files));
  await click(h, "Перенести места в журнал XLSX");
  await h.locator('[accept=".xlsx"]').setInputFiles(dir + "/book.xlsx");
  const pane = h
    .locator("details")
    .filter({ hasText: "Перенести места в журнал XLSX" })
    .first();
  await pane.locator("input").nth(1).fill("B");
  await h.getByText(/Занятые ячейки/).waitFor();
  await pane.locator("input").last().fill("A");
  await h.getByText(/Занятые ячейки/).waitFor();
  await pane.locator("input").last().fill("G");
  await pane.locator("select").last().selectOption("2");
  await h.getByText(/дважды/).waitFor();
  await pane.locator("select").last().selectOption("3");
  await h.screenshot({ path: "output/playwright/journal.png", fullPage: true });
  await get("Подтвердить и скачать копию (2 из 2)", "copy");
  const updated = strFromU8(unzipSync(await readFile(dir + "/copy.xlsx"))[xml]);
  assert(updated.includes("<f>SUM(G2:H2)</f>"));
  assert(
    updated.includes('r="G2"><v>1</v>') && updated.includes('r="G3"><v>2</v>'),
  );
  await click(h, "Исправить итоговые баллы");
  await h.selectOption("select[name=name]", "Сергей");
  await h.fill("input[name=score]", "120");
  await h.fill("input[name=reason]", "Тест");
  await click(h, "Изменить результат");
  await h.getByText("120 очк.").first().waitFor();
  await teacher.goto(base + "/admin");
  const mode = teacher
    .locator("form")
    .filter({ has: teacher.locator("[name=teamCount]") })
    .first();
  await mode.locator("summary").click();
  await mode.locator("select[name=fun]").selectOption("on");
  await mode.locator("select[name=teamCount]").selectOption("2");
  await mode.locator("[name=group]").fill("Команды");
  await mode.getByText("Создать игру").tap();
  await teacher.waitForURL("**/host/*");
  const teamCode = teacher.url().split("/").pop();
  for (const [p, n] of [
    [a, "Иван"],
    [b, "Сергей"],
  ]) {
    await p.goto(base + "/join/" + teamCode);
    await p.locator("summary").click();
    await p.locator("[name=avatar]").nth(2).check();
    await p.fill("[name=name]", n);
    await p.locator("[name=name]").press("Enter");
    await p.getByText(/Ваша команда/).waitFor();
  }
  await click(teacher, "Начать игру");
  await a.getByText("object", { exact: true }).tap();
  await click(a, "Ответить ×2");
  await a.getByText("Ответ принят").waitFor();
  await a.getByRole("button", { name: "🔥" }).tap();
  await teacher.getByText("🔥 1").waitFor();
  await click(b, "undefined");
  await click(b, "Ответить");
  await b.getByText("Ответ принят").waitFor();
  await a.getByText(/Самые быстрые верные ответы/).waitFor({ timeout: 20000 });
  await a.getByText("Удвоение использовано").waitFor();
  await a.locator(".ownPick.correctChoice").getByText("50%").waitFor();
  await b.locator(".ownPick.wrongChoice").getByText("50%").waitFor();
  await a.waitForTimeout(900);
  assert(
    await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await a.screenshot({ path: "output/playwright/round.png", fullPage: true });
  await teacher.screenshot({
    path: "output/playwright/team.png",
    fullPage: true,
  });
  const post = async (request, action, data) => {
    const res = await request.post(base + "/api/" + action, {
      headers: { "X-Quiz": "1" },
      data,
    });
    assert.equal(res.status(), 200, action);
    return res.json();
  };
  const room = await post(h.request, "create", {
    id: "demo",
    group: "Рейтинг",
  });
  for (let i = 1; i <= 11; i++) {
    const player = await browser.newContext();
    await post(player.request, "join", { ...room, name: "Игрок " + i });
    await player.close();
  }
  await post(a.request, "join", { ...room, name: "Лиса" });
  await a.goto(base + "/play/" + room.code);
  await a.locator(".standings .rank").nth(11).waitFor();
  await post(h.request, "start", room);
  await post(h.request, "finish", room);
  for (let i = 1; i <= 11; i++)
    await post(h.request, "adjust", {
      ...room,
      name: "Игрок " + i,
      previous: 0,
      score: i * 10,
      reason: "Тест",
    });
  await a.reload();
  await a.getByText("Итоги игры").waitFor();
  assert.equal(await a.locator(".standings .rank").count(), 10);
  await a.getByText("Ваше место · 12 из 12").waitFor();
  await a.getByRole("button", { name: "Найти себя" }).tap();
  await a.locator(".rank.self:focus").waitFor();
  assert.equal(await a.locator(".standings .rank").count(), 12);
  await a.waitForFunction(() => {
    const rect = document.querySelector(".rank.self")?.getBoundingClientRect();
    return rect && rect.top > 0 && rect.bottom < innerHeight;
  });
  await a.waitForTimeout(500);
  await a.screenshot({ path: "output/playwright/my-place.png" });
  await click(a, "Свернуть до топ-10");
  assert.equal(await a.locator(".standings .rank").count(), 10);
  await click(a, "Показать весь рейтинг");
  assert.equal(await a.locator(".standings .rank").count(), 12);
  await projection.goto(base + "/screen/" + room.code);
  await projection.getByText("Итоги игры").waitFor();
  assert.equal(await projection.locator(".standings .rank").count(), 10);
  assert.equal(await projection.getByText("Показать весь рейтинг").count(), 0);
  await projection.getByRole("link", { name: "К управлению" }).click();
  await projection.waitForURL("**/host/" + room.code);
  const demo = JSON.parse(await readFile("demo.json", "utf8"));
  const test = await post(h.request, "quiz", {
    quiz: {
      ...demo,
      title: "Проверка пар",
      questions: [{ ...demo.questions[2], timeLimit: 60, points: 100 }],
    },
  });
  const match = await post(h.request, "create", {
    id: test.id,
    group: "Пары",
    fun: true,
    double: true,
  });
  await b.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      send(data) {
        super.send(data);
        // Ждём перехода Engine.IO с HTTP polling на WebSocket.
        if (data === "5") window.testSocket = this;
      }
    };
  });
  for (const [p, name] of [
    [a, "Иван"],
    [b, "Сергей"],
  ]) {
    await post(p.request, "join", { ...match, name });
    await p.goto(base + "/play/" + match.code);
    await p.locator(".rank").first().waitFor();
  }
  await b.waitForFunction(
    () => window.testSocket?.readyState === WebSocket.OPEN,
  );
  await b.evaluate(() => window.testSocket.close());
  await b.getByText(/Связь потеряна/).waitFor();
  await b.getByText("Связь восстановлена").waitFor();
  await post(h.request, "start", match);
  const piece = (p, v) =>
    p.locator(".pairPiece").filter({ hasText: new RegExp("^" + v + "$") });
  const slot = (p, v) => p.locator(".pairTarget").filter({ hasText: v });
  await piece(b, "8").dragTo(slot(b, "2 ** 3"));
  await slot(b, "2 ** 3").getByText("8", { exact: true }).waitFor();
  const touch = await a.context().newCDPSession(a);
  for (const [type, locator] of [
    ["touchStart", piece(a, "8")],
    ["touchMove", slot(a, "2 ** 3")],
    ["touchEnd", null],
  ]) {
    const rect = await locator?.boundingBox();
    await touch.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: rect
        ? [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }]
        : [],
    });
  }
  await touch.detach();
  await slot(a, "2 ** 3").getByText("8", { exact: true }).waitFor();
  await a.context().setOffline(true);
  await a.getByText(/Связь потеряна/).waitFor();
  await a.context().setOffline(false);
  await a.getByText("Связь восстановлена").waitFor();
  await slot(a, "2 ** 3").getByText("8", { exact: true }).waitFor();
  await piece(a, "1").press("Enter");
  await slot(a, "9 % 2").press("Enter");
  await piece(a, "11").tap();
  await slot(a, "5 + 6").tap();
  await a.getByText("Связь восстановлена").waitFor({ state: "hidden" });
  await a.screenshot({ path: "output/playwright/pairs.png", fullPage: true });
  assert(
    await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await click(a, "Ответить ×2");
  await a.getByText("Ответ принят").waitFor();
  await post(h.request, "finish", match);
  const result = await (
    await a.request.get(base + "/api/game/" + match.code)
  ).json();
  assert.equal(result.feedback.earned, 200);
  assert.equal(result.feedback.boost, true);
  const link = base + "/join/" + match.code;
  const html = await (await h.request.get(link)).text();
  assert(html.includes('property="og:url" content="' + link + '"'));
  assert(
    html.includes('property="og:image" content="' + base + '/quiztec.png"'),
  );
  for (const asset of ["/favicon.svg", "/quiztec.png"])
    assert.match(
      (await h.request.get(base + asset)).headers()["content-type"],
      /^image\//,
    );
  assert.deepEqual(errors, []);
  console.log("Проверка кабинета, игрового цикла, журнала и пересчёта OK");
} finally {
  server.kill();
  await browser.close();
  await rm(dir, { recursive: true });
}
