import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
const {
  DB_TYPE: type = "sqlite",
  DB_SQLITE_PATH: path = "data/quiztec.sqlite",
  DB_HOST: host,
  DB_NAME: database,
  DB_USER: user,
  DB_PASSWORD: password,
  DB_PORT,
} = process.env;
let query;
if (type === "sqlite") {
  mkdirSync(dirname(path), { recursive: true });
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL");
  query = (sql, args = []) => db.prepare(sql).all(...args);
} else {
  const options = {
    host,
    database,
    user,
    password,
    port: Number(DB_PORT) || (type === "postgres" ? 5432 : 3306),
  };
  if (!host || !database || !user)
    throw Error("Заполните DB_HOST, DB_NAME, DB_USER");
  if (type === "postgres") {
    const { Pool } = await import("pg");
    const pool = new Pool(options);
    query = async (sql, args) => {
      let i = 0;
      return (
        await pool.query(
          sql.replaceAll("?", () => "$" + ++i),
          args,
        )
      ).rows;
    };
  } else if (type === "mariadb") {
    const { createPool } = await import("mysql2/promise");
    const pool = createPool({ ...options, charset: "utf8mb4" });
    query = async (sql, args) => (await pool.execute(sql, args))[0];
  } else throw Error("Неизвестный DB_TYPE");
}
// One versioned JSON document per quiz, account or game. Single application writer.
await query(
  "CREATE TABLE IF NOT EXISTS quiztec_v1 (id VARCHAR(100) PRIMARY KEY, payload " +
    (type === "mariadb" ? "LONGTEXT" : "TEXT") +
    " NOT NULL)",
);
export const records = new Map(
  (await query("SELECT * FROM quiztec_v1")).map((r) => [
    r.id,
    JSON.parse(r.payload),
  ]),
);
export async function save(id, value) {
  const data = JSON.stringify(value);
  if (records.has(id))
    await query("UPDATE quiztec_v1 SET payload=? WHERE id=?", [data, id]);
  else
    await query("INSERT INTO quiztec_v1 (payload,id) VALUES (?,?)", [data, id]);
  records.set(id, value);
}
export function list(prefix) {
  return [...records]
    .filter(([key]) => key.startsWith(prefix + ":"))
    .map(([, value]) => value)
    .reverse();
}
