import MarkdownIt from "markdown-it";

// Run the same parser for import and display. Code examples are never assets.
export function markdown(options = {}) {
  const md = new MarkdownIt({
    ...options,
    html: false,
    breaks: true,
    linkify: false,
  });
  md.renderer.rules.link_open = md.renderer.rules.link_close = () => "";
  return md;
}
export function imagePath(src) {
  let path;
  try {
    path = decodeURIComponent(src);
  } catch {
    return null;
  }
  return /^images\/[\p{L}\p{N}_ .()-]+\.(?:png|jpe?g|gif|webp|svg)$/iu.test(
    path,
  ) && path.startsWith("images/")
    ? path
    : null;
}
