import { randomUUID } from "node:crypto";
import { readdir, open } from "node:fs/promises";
import { join } from "node:path";
import { constants } from "node:fs";
import {
  collect,
  storeImages,
  parseSource,
  validate,
  digest,
  directory,
} from "./media.js";
import { list, save } from "./db.js";

async function readFile(path) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024)
      throw Error("Нужен обычный файл до 16 МиБ");
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function scan(write) {
  const dir = directory();
  const known = new Map(
    list("quiz")
      .filter((q) => q.checksum)
      .map((q) => [q.sourceHash ?? q.checksum, q]),
  );
  const report = { created: 0, updated: 0, skipped: 0, errors: [] };
  const groups = new Map();
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => {
    throw Object.assign(Error("Не удалось открыть папку викторин"), {
      status: 400,
    });
  });
  for (const file of entries) {
    if (!file.isFile() || !/\.(json|ya?ml)$/i.test(file.name)) continue;
    try {
      const bytes = await readFile(join(dir, file.name));
      const sourceHash = digest(bytes);
      const candidate = known.get(sourceHash);
      const prior = candidate?.sourceHash ? candidate : null;
      const raw = prior ? null : parseSource(bytes.toString("utf8"), file.name);
      const { data, refs } = prior
        ? { refs: prior.sourceRefs ?? prior.questions.map(() => []) }
        : validate(raw);
      const title = prior?.title ?? data.title;
      const { images, pending } = await collect(
        refs,
        raw?.images,
        prior?.sourceEmbedded,
      );
      const sourceEmbedded =
        prior?.sourceEmbedded ??
        Object.fromEntries(
          Object.entries(images).filter(([path]) =>
            raw?.images?.[path]?.startsWith?.("data:image/"),
          ),
        );
      const checksum = Object.keys(images).length
        ? digest(JSON.stringify([sourceHash, images]))
        : sourceHash;
      if (!groups.has(title)) groups.set(title, []);
      groups
        .get(title)
        .push({
          file: file.name,
          checksum,
          data,
          sourceHash,
          refs,
          images,
          pending,
          sourceEmbedded,
          bytes,
        });
    } catch (e) {
      report.errors.push(
        file.name +
          " — " +
          (e instanceof SyntaxError ? "ошибка синтаксиса JSON" : e.message),
      );
    }
  }
  for (const [title, files] of groups) {
    const {
      checksum,
      data,
      sourceHash,
      refs,
      images,
      pending,
      sourceEmbedded,
      bytes,
      file,
    } = files[0];
    if (files.some((f) => f.checksum !== checksum)) {
      report.errors.push(
        "Разные файлы с названием «" +
          title +
          "» — " +
          files.map((f) => f.file).join(", "),
      );
      continue;
    }
    await write(async () => {
      const old = list("quiz").find((q) => q.title === title);
      if (old?.checksum === checksum) {
        report.skipped += files.length;
        return;
      }
      const imported =
        data ?? validate(parseSource(bytes.toString("utf8"), file)).data;
      await storeImages(pending);
      const id = old?.id ?? randomUUID();
      await save("quiz:" + id, {
        id,
        ...imported,
        checksum,
        sourceHash,
        sourceRefs: refs,
        sourceEmbedded,
        refs,
        images,
      });
      report[old ? "updated" : "created"]++;
      report.skipped += files.length - 1;
    });
  }
  return report;
}
