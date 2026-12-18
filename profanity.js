// Проверяем копию ника. Исходное написание остаётся для отображения.
const cyrillic = {
  a: "а",
  b: "б",
  c: "с",
  e: "е",
  k: "к",
  m: "м",
  o: "о",
  p: "р",
  t: "т",
  x: "х",
  y: "у",
  u: "у",
  h: "х",
  z: "з",
  i: "и",
  j: "й",
  n: "н",
  d: "д",
  l: "л",
  s: "с",
  0: "о",
  3: "з",
  4: "ч",
  6: "б",
  "@": "а",
  ё: "е",
};
const latin = {
  а: "a",
  с: "c",
  е: "e",
  к: "k",
  о: "o",
  х: "x",
  у: "y",
  і: "i",
  т: "t",
  в: "b",
  н: "h",
  0: "o",
  1: "i",
  3: "e",
  4: "a",
  5: "s",
  7: "t",
  "@": "a",
  $: "s",
};
function simplify(word, table) {
  return word.replace(/./gu, (c) => table[c] ?? c).replace(/(.)\1+/gu, "$1");
}

// Короткие сочетания проверяем с границами, чтобы пропускать «Рубля» и Scunthorpe.
const russian =
  /хуй|ху[яю]|хуе[вмст]|пизд|бля[дт]|^бля$|(?:^|за|вы|про|на|по|от|разъ|подъ|долбо)еб(?:$|[ауи]|ло|ну)|ебан|ебат|муд[ао]к|мудач|пид[ао]р|гандон|гондон|залуп|сука|сучк|сволоч|шлюх|говно|дерьмо|дебил|долбоеб|^уеб|^лох$/u;
const english =
  /fuck|bitch|shit|^cunts?$|dickhead|ashole|bastard|^dick$|^slut$|^whore$|pizd|blya|bliat|suka|^(?:kh|h|x)u[yij]/u;

export function hasProfanity(name) {
  const clean = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}]/gu, "");
  const parts = clean.split(/[^\p{L}0-9@$]+/u);
  return [...parts, parts.join("")].some((part) => {
    const word = part.replace(/^\d+|\d+$/g, "");
    return (
      russian.test(simplify(word, cyrillic)) ||
      english.test(simplify(word, latin))
    );
  });
}
