import React, { useState } from "react";
import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import { FileSpreadsheet } from "lucide-react";

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
function download(files, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([zipSync(files)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  link.download = name + ".xlsx";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}
const encode = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
function standalone(g) {
  const data = [
    ["Место", "Ник", "Очки", "Верных", "Группа", "Викторина"],
    ...g.results.map((p) => [
      p.place,
      p.name,
      p.score,
      p.correct,
      g.group,
      g.title,
    ]),
  ];
  const rows = data
    .map(
      (row, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        row
          .map((v, j) => {
            const ref = String.fromCharCode(65 + j) + (i + 1);
            return typeof v === "number"
              ? '<c r="' + ref + '"><v>' + v + "</v></c>"
              : '<c r="' +
                  ref +
                  '" t="inlineStr"><is><t>' +
                  encode(v) +
                  "</t></is></c>";
          })
          .join("") +
        "</row>",
    )
    .join("");
  const rels = (path, type) =>
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
    REL +
    "/" +
    type +
    '" Target="' +
    path +
    '"/></Relationships>';
  download(
    {
      "[Content_Types].xml": strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ),
      "_rels/.rels": strToU8(rels("xl/workbook.xml", "officeDocument")),
      "xl/workbook.xml": strToU8(
        '<workbook xmlns="' +
          NS +
          '" xmlns:r="' +
          REL +
          '"><sheets><sheet name="Итоги" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        rels("worksheets/sheet1.xml", "worksheet"),
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet xmlns="' +
          NS +
          '"><cols><col min="1" max="6" width="22" customWidth="1"/></cols><sheetData>' +
          rows +
          "</sheetData></worksheet>",
      ),
    },
    "QuizTEC-" + g.code,
  );
}
const elements = (doc, name) =>
  Array.from(doc.getElementsByTagNameNS("*", name));
function xml(bytes) {
  const doc = new DOMParser().parseFromString(
    strFromU8(bytes),
    "application/xml",
  );
  if (doc.doctype || elements(doc, "parsererror").length)
    throw Error("Повреждён документ Excel");
  return doc;
}
async function loadBook(file) {
  if (!file || file.size > 12 * 1024 * 1024)
    throw Error("Выберите XLSX до 12 МиБ");
  let size = 0;
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter(entry) {
      size += entry.originalSize;
      if (
        size > 50 * 1024 * 1024 ||
        entry.name.includes("..") ||
        entry.name.includes("vbaProject")
      )
        throw Error("Слишком большая книга или неподдерживаемый формат");
      return true;
    },
  });
  const workbook = xml(files["xl/workbook.xml"]);
  const links = elements(
    xml(files["xl/_rels/workbook.xml.rels"]),
    "Relationship",
  );
  const sheets = elements(workbook, "sheet").flatMap((s) => {
    const path = links
      .find((r) => r.getAttribute("Id") === s.getAttributeNS(REL, "id"))
      ?.getAttribute("Target");
    if (
      !path ||
      s.getAttribute("state")?.includes("hidden") ||
      s.getAttribute("state") === "veryHidden"
    )
      return [];
    const key = path.startsWith("/") ? path.slice(1) : "xl/" + path;
    if (!files[key] || !key.startsWith("xl/worksheets/")) return [];
    const doc = xml(files[key]);
    if (elements(doc, "sheetProtection").length) return [];
    return [{ name: s.getAttribute("name"), key, doc }];
  });
  if (!sheets.length) throw Error("В книге нет доступных листов");
  const strings = files["xl/sharedStrings.xml"]
    ? elements(xml(files["xl/sharedStrings.xml"]), "si").map(
        (x) => x.textContent,
      )
    : [];
  return { files, sheets, strings, workbook };
}
function number(col) {
  return [...col].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
}
function column(c) {
  return c.getAttribute("r")?.replace(/\d/g, "") ?? "";
}
const normalized = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");
function rowsOf(sheet, book, names) {
  return elements(sheet.doc, "row").flatMap((row) => {
    const index = Number(row.getAttribute("r"));
    if (!index || index === 1) return [];
    const cells = elements(row, "c");
    const source = cells.find((c) => column(c) === names);
    if (!source) return [];
    const type = source.getAttribute("t");
    const val = elements(source, "v")[0]?.textContent;
    const text =
      type === "s"
        ? book.strings[Number(val)]
        : type === "inlineStr"
          ? source.textContent
          : val;
    return text?.trim() ? [{ index, text, cells }] : [];
  });
}
function occupied(sheet, index, col) {
  const ref = col + index;
  const target = sheet.doc.querySelector('c[r="' + ref + '"]');
  if (target?.children.length) return true;
  return elements(sheet.doc, "mergeCell").some((m) => {
    const [a, b] = m.getAttribute("ref").split(":");
    if (!b) return a === ref;
    const inRange = (x, y, n) => x <= n && n <= y;
    return (
      inRange(
        parseInt(a.replace(/\D/g, "")),
        parseInt(b.replace(/\D/g, "")),
        index,
      ) &&
      inRange(
        number(a.replace(/\d/g, "")),
        number(b.replace(/\d/g, "")),
        number(col),
      )
    );
  });
}
function exportCopy(book, sheet, rows, col, g) {
  const doc = sheet.doc.cloneNode(true);
  for (const { index, place } of rows) {
    if (occupied(sheet, index, col)) throw Error("Ячейка занята");
    const row = doc.querySelector('row[r="' + index + '"]');
    const next = elements(row, "c").find(
      (c) => number(column(c)) > number(col),
    );
    const ref = col + index;
    const c =
      row.querySelector('c[r="' + ref + '"]') ??
      row.insertBefore(
        doc.createElementNS(NS, "c"),
        next ?? row.querySelector("extLst"),
      );
    c.setAttribute("r", ref);
    c.removeAttribute("t");
    const v = doc.createElementNS(NS, "v");
    v.textContent = String(place);
    c.append(v);
    row.removeAttribute("spans");
  }
  elements(doc, "dimension")[0]?.remove();
  const serializer = new XMLSerializer();
  const files = {
    ...book.files,
    [sheet.key]: strToU8(serializer.serializeToString(doc)),
  };
  const wb = book.workbook.cloneNode(true);
  const calc = elements(wb, "calcPr")[0];
  if (calc) {
    calc.setAttribute("fullCalcOnLoad", "1");
    files["xl/workbook.xml"] = strToU8(serializer.serializeToString(wb));
  }
  download(files, "Журнал-" + g.code);
}
export default function Excel({ g }) {
  const [book, setBook] = useState(null),
    [num, choose] = useState(0),
    [names, setNames] = useState("A"),
    [col, setCol] = useState("C"),
    [links, setLinks] = useState({}),
    [error, setError] = useState("");
  const sheet = book?.sheets[num];
  const rows = sheet ? rowsOf(sheet, book, names) : [];
  const valid = (c) => /^[A-Z]{1,3}$/.test(c) && number(c) <= 16384;
  const ok = valid(names) && valid(col) && names !== col;
  const mappings = g.results.map((p) => {
    const hits = rows.filter((r) => normalized(r.text) === normalized(p.name));
    const selected = Object.hasOwn(links, p.name)
      ? links[p.name]
      : hits.length === 1
        ? hits[0].index
        : 0;
    const index = Number(selected);
    return {
      ...p,
      index,
      blocked: index > 0 && ok && occupied(sheet, index, col),
    };
  });
  const targets = mappings.filter((m) => m.index > 0);
  const duplicate =
    new Set(targets.map((m) => m.index)).size !== targets.length;
  const blocked = targets.some((m) => m.blocked);
  return (
    <>
      <button type="button" className="primary" onClick={() => standalone(g)}>
        <FileSpreadsheet size={18} />
        Скачать Excel
      </button>
      <details>
        <summary>Перенести места в журнал XLSX</summary>
        <p>
          Книга остаётся в браузере. Выберите лист и проверьте строки перед
          сохранением копии. Первая строка считается заголовком.
        </p>
        <input
          type="file"
          accept=".xlsx"
          onChange={async (e) => {
            setError("");
            setBook(null);
            choose(0);
            setLinks({});
            try {
              setBook(await loadBook(e.target.files[0]));
            } catch {
              setError(
                "Не удалось открыть XLSX. Проверьте формат, защиту и размер файла.",
              );
            }
          }}
        />
        {sheet && (
          <>
            <label>
              Лист
              <select
                value={num}
                onChange={(e) => {
                  choose(Number(e.target.value));
                  setLinks({});
                }}
              >
                {book.sheets.map((s, i) => (
                  <option key={s.key} value={i}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="row">
              {[
                ["Столбец ФИО", names, setNames],
                ["Столбец мест", col, setCol],
              ].map(([label, v, change]) => (
                <label key={label}>
                  {label}
                  <input
                    maxLength={3}
                    value={v}
                    onChange={(e) => {
                      change(e.target.value.toUpperCase());
                      if (change === setNames) setLinks({});
                    }}
                  />
                </label>
              ))}
            </div>
            {!ok ? (
              <p role="alert">Укажите разные столбцы от A до XFD.</p>
            ) : !rows.length ? (
              <p>В этом столбце нет имён.</p>
            ) : (
              <>
                {mappings.map((m) => (
                  <label key={m.name}>
                    {m.name} · место {m.place}{" "}
                    {m.index > 0 ? " → " + col + m.index : ""}{" "}
                    {m.blocked ? "· занято" : ""}
                    <select
                      value={m.index}
                      onChange={(e) =>
                        setLinks({ ...links, [m.name]: e.target.value })
                      }
                    >
                      <option value="0">Пропустить</option>
                      {rows.map((r) => (
                        <option key={r.index} value={r.index}>
                          {r.index} · {r.text}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                {duplicate && <p role="alert">Одна строка выбрана дважды.</p>}
                {blocked && (
                  <p role="alert">
                    Занятые ячейки, формулы и объединения защищены. Смените
                    столбец или пропустите строку.
                  </p>
                )}
                <button
                  type="button"
                  disabled={!targets.length || duplicate || blocked}
                  onClick={() => {
                    try {
                      exportCopy(book, sheet, targets, col, g);
                    } catch {
                      setError("Проверьте выбранные строки и столбец");
                    }
                  }}
                >
                  Подтвердить и скачать копию ({targets.length} из{" "}
                  {g.results.length})
                </button>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </details>
    </>
  );
}
