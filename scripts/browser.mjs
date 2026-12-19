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
  await a.getByText("object", { exact: true }).tap();
  await click(a, "Ответить");
  await a.getByText("Ответ принят").waitFor();
  await a.reload();
  await a.getByText("Ответ принят").waitFor();
  await click(b, "undefined");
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
  await a.locator("[name=double]").check();
  await click(a, "Ответить");
  await a.getByText("Ответ принят").waitFor();
  await a.getByRole("button", { name: "🔥" }).tap();
  await teacher.getByText("🔥 1").waitFor();
  await a.getByText(/Самые быстрые верные ответы/).waitFor({ timeout: 20000 });
  await a.getByText("Удвоение использовано").waitFor();
  assert(
    await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await a.screenshot({ path: "output/playwright/round.png", fullPage: true });
  await teacher.screenshot({
    path: "output/playwright/team.png",
    fullPage: true,
  });
  assert.deepEqual(errors, []);
  console.log("Проверка кабинета, игрового цикла, журнала и пересчёта OK");
} finally {
  server.kill();
  await browser.close();
  await rm(dir, { recursive: true });
}
