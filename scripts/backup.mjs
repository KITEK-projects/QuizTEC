import { DatabaseSync, backup } from "node:sqlite";
import { open, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
if (process.env.DB_TYPE && process.env.DB_TYPE !== "sqlite")
  throw Error("Для внешней СУБД используйте pg_dump или mariadb-dump");
const [action = "backup", file, target] = process.argv.slice(2);
const stamp = new Date().toISOString().replaceAll(":", "-");
const source =
  action === "backup"
    ? process.env.DB_SQLITE_PATH || "data/quiztec.sqlite"
    : file;
const output =
  action === "backup"
    ? file || join(dirname(source), "backups", stamp + ".sqlite")
    : target;
if (!["backup", "restore"].includes(action) || !source || !output)
  throw Error("Укажите backup [копия] или restore копия новый_файл");
const input = new DatabaseSync(source, { readOnly: true });
input.prepare("SELECT id,payload FROM quiztec_v1 LIMIT 1").get();
await mkdir(dirname(output), { recursive: true, mode: 0o700 });
await (await open(output, "wx", 0o600)).close();
try {
  await backup(input, output);
  const check = new DatabaseSync(output);
  try {
    check.exec("PRAGMA journal_mode=DELETE");
    if (check.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
      throw Error("Ошибка проверки SQLite");
    for (const record of check
      .prepare("SELECT payload FROM quiztec_v1")
      .iterate())
      JSON.parse(record.payload);
  } finally {
    check.close();
  }
  console.log(output);
} catch (err) {
  await rm(output, { force: true });
  throw err;
} finally {
  input.close();
}
