import { crc32, deflateSync } from "node:zlib";
import { randomUUID } from "node:crypto";

// Only fixed-size RGB pixels cross the network. The original file stays in the browser.
const side = 96;
const stride = side * 3;
function chunk(type, bytes) {
  const part = Buffer.alloc(12 + bytes.length);
  part.writeUInt32BE(bytes.length);
  part.write(type, 4);
  bytes.copy(part, 8);
  part.writeUInt32BE(crc32(part.subarray(4, -4)), part.length - 4);
  return part;
}
export function encodePhoto(value) {
  if (
    typeof value !== "string" ||
    value.length !== (side * stride * 4) / 3 ||
    /[^A-Za-z0-9+/]/.test(value)
  )
    throw Object.assign(
      Error("Не удалось загрузить аватар. Выберите другое фото."),
      { status: 400 },
    );
  const rgb = Buffer.from(value, "base64");
  const rows = Buffer.alloc(side * (stride + 1));
  for (let i = 0; i < side; i++)
    rgb.copy(rows, i * (stride + 1) + 1, i * stride, (i + 1) * stride);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side);
  header.writeUInt32BE(side, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Ephemeral room data. Never copy photos into game snapshots or backup files.
const photos = new Map();
const key = (code, name) => code + "/" + name;
export function addPhoto(code, name, png) {
  if (photos.size >= 1000) photos.delete(photos.keys().next().value);
  photos.set(key(code, name), {
    id: randomUUID(),
    png,
    expires: Date.now() + 12 * 3600000,
  });
}
export function photoFor(code, name) {
  const item = photos.get(key(code, name));
  if (item?.expires > Date.now()) return item;
}
export function removePhoto(code, name) {
  photos.delete(key(code, name));
}
export function expireRoom(code) {
  for (const [k, item] of photos)
    if (k.startsWith(code + "/"))
      item.expires = Math.min(item.expires, Date.now() + 1800000);
}
setInterval(() => {
  for (const [k, item] of photos)
    if (item.expires <= Date.now()) photos.delete(k);
}, 60000).unref();
