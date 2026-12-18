import React, { memo, useMemo } from "react";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import "highlight.js/styles/github-dark.css";
import { markdown, imagePath } from "./markdown.js";

const md = markdown({
  highlight(code, language) {
    if (language && hljs.getLanguage(language))
      return hljs.highlight(code, { language, ignoreIllegals: true }).value;
    return "";
  },
});
const escape = md.utils.escapeHtml;
md.renderer.rules.image = (tokens, i, options, env) => {
  const t = tokens[i],
    path = imagePath(t.attrGet("src"));
  const alt = escape(t.content || "Иллюстрация");
  const value = path && env.images?.[path];
  if (!value)
    return (
      '<span class="missing">Нет изображения — ' +
      escape(path || t.attrGet("src")) +
      "</span>"
    );
  const src = value.startsWith("data:image/")
    ? value
    : "/api/image/" + value + (env.game ? "?game=" + env.game : "");
  return '<img src="' + escape(src) + '" alt="' + alt + '">';
};
export const Rich = memo(function Rich({ text, images, game }) {
  const html = useMemo(
    () =>
      DOMPurify.sanitize(md.render(text || "", { images, game }), {
        ALLOWED_TAGS: [
          "img",
          "p",
          "br",
          "strong",
          "em",
          "s",
          "code",
          "pre",
          "span",
          "ul",
          "ol",
          "li",
          "blockquote",
          "hr",
          "h1",
          "h2",
          "h3",
          "h4",
          "h5",
          "h6",
          "table",
          "thead",
          "tbody",
          "tr",
          "th",
          "td",
        ],
        ALLOWED_ATTR: ["class", "src", "alt", "start"],
      }),
    [text, images, game],
  );
  return <div className="rich" dangerouslySetInnerHTML={{ __html: html }} />;
});

export function readImage(file) {
  if (file.size > 3 * 1024 * 1024)
    throw Error("Максимальный размер изображения — 3 МиБ");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error("Ошибка чтения файла"));
    reader.readAsDataURL(file);
  });
}
export async function portable(q) {
  const images = {};
  for (const [path, hash] of Object.entries(q.images ?? {})) {
    const r = await fetch("/api/image/" + hash);
    if (!r.ok) throw Error("Не удалось скачать " + path);
    images[path] = await readImage(await r.blob());
  }
  return { ...q, images };
}
