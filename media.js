import { createHash } from "node:crypto";
import { open, lstat } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { markdown, imagePath } from "./markdown.js";
import { quiz } from "./quiz.js";
import { records, save } from "./db.js";

export const digest = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");
export const directory = () => process.env.QUIZ_DIR || "quizzes";
const mb = 1024 * 1024;
const md = markdown();
function paths(question) {
  const result = new Set();
  const visit = (tokens) => {
    for (const t of tokens) {
      if (t.type === "image") {
        const path = imagePath(t.attrGet("src"));
        if (!path)
          throw Error(
            "Для изображения нужен путь images/имя.png без внешних ссылок и вложенных папок",
          );
        result.add(path);
      } else if (t.children) visit(t.children);
    }
  };
  for (const field of [question.text, ...question.options.map((o) => o.text)])
    visit(md.parse(field, {}));
  return [...result];
}
export function parseSource(source, filename) {
  const text = source.replace(/^\uFEFF/, "");
  return /\.ya?ml$/i.test(filename)
    ? parse(text, { maxAliasCount: 0 })
    : JSON.parse(text);
}
export function validate(data) {
  const { images, ...body } = data ?? {};
  if (images != null && (typeof images !== "object" || Array.isArray(images)))
    throw Error("Неверное поле images");
  const parsed = quiz.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw Error(issue.path.join(".") + " " + issue.message);
  }
  const refs = parsed.data.questions.map(paths);
  return { data: parsed.data, refs };
}
export function mime(path) {
  const ext = path.split(".").pop().toLowerCase();
  return "image/" + ({ jpg: "jpeg", svg: "svg+xml" }[ext] || ext);
}
function checkImage(bytes, path) {
  const start = bytes.subarray(0, 12).toString("hex");
  const ok = {
    "image/jpeg": start.startsWith("ffd8ff"),
    "image/png": start.startsWith("89504e470d0a1a0a"),
    "image/gif": /^47494638(37|39)61/.test(start),
    "image/webp": /^52494646.{8}57454250/.test(start),
    "image/svg+xml": /^\s*(?:<\?xml[^>]+>\s*)?<svg[\s>]/i.test(
      bytes.subarray(0, 1024).toString(),
    ),
  };
  if (!ok[mime(path)]) throw Error("Неверный формат изображения " + path);
}
async function fromDisk(path) {
  const folder = join(directory(), "images");
  if (!(await lstat(folder)).isDirectory())
    throw Error("Нужна папка images без символических ссылок");
  const f = await open(
    join(directory(), path),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await f.stat();
    if (!stat.isFile() || stat.size > 3 * mb)
      throw Error("Нужен обычный файл до 3 МиБ — " + path);
    return await f.readFile();
  } finally {
    await f.close();
  }
}
// File scans always read the source. Editing an imported quiz reuses its snapshot.
export async function collect(refs, uploads = {}, existing = {}) {
  const images = {},
    pending = new Map();
  let total = 0;
  for (const path of new Set(refs.flat())) {
    const supplied = uploads[path];
    let bytes;
    if (typeof supplied === "string" && supplied.startsWith("data:image/")) {
      const match = /^data:image\/[a-z+]+;base64,([a-z0-9+/=]+)$/i.exec(
        supplied,
      );
      if (!match) throw Error("Повреждено изображение " + path);
      bytes = Buffer.from(match[1], "base64");
    } else if (existing[path] && records.has("image:" + existing[path])) {
      bytes = Buffer.from(
        records.get("image:" + existing[path]).base64,
        "base64",
      );
    } else {
      try {
        bytes = await fromDisk(path);
      } catch (e) {
        if (e.code) throw Error("Не удалось прочитать " + path);
        throw e;
      }
    }
    if (bytes.length > 3 * mb || (total += bytes.length) > 10 * mb)
      throw Error("Лимит — 3 МиБ на изображение и 10 МиБ на викторину");
    checkImage(bytes, path);
    const hash = digest(bytes);
    images[path] = hash;
    if (!records.has("image:" + hash))
      pending.set(hash, { type: mime(path), base64: bytes.toString("base64") });
  }
  return { images, pending };
}
export async function storeImages(pending) {
  for (const [hash, value] of pending)
    if (!records.has("image:" + hash)) await save("image:" + hash, value);
}
export function publicQuiz({
  checksum,
  sourceHash,
  sourceRefs,
  sourceEmbedded,
  refs,
  ...q
}) {
  return q;
}
export function forQuestion(q, i) {
  return Object.fromEntries(
    (q.refs?.[i] || []).map((path) => [path, q.images[path]]),
  );
}
