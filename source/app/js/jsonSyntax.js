// JSON syntax tokens for the highlighted editor (pure, no DOM). Forgiving: text that is not valid JSON still tokenizes, with
// stray characters marked "err", so highlighting works while typing. Token types: key, str, num, lit, punct, ws, err.
const NUM = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;
const LIT = /^(?:true|false|null)(?![A-Za-z0-9_])/;
export const HIGHLIGHT_MAX = 200000;
/** Split `text` into [{ t, v }] covering every character, in order (joined, the values equal the text). */
export function tokenizeJson(text) {
  const s = String(text ?? "");
  const out = [];
  const push = (t, v) => {
    const last = out[out.length - 1];
    if (last && last.t === t && (t === "ws" || t === "err")) last.v += v;
    else out.push({ t, v });
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      let j = i + 1;
      while (j < s.length && " \t\n\r".includes(s[j])) j++;
      push("ws", s.slice(i, j));
      i = j;
    } else if (c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"' && s[j] !== "\n") j += s[j] === "\\" ? 2 : 1;
      const closed = s[j] === '"';
      const end = Math.min(closed ? j + 1 : j, s.length);
      let k = end;
      while (k < s.length && (s[k] === " " || s[k] === "\t")) k++;
      push(closed && s[k] === ":" ? "key" : closed ? "str" : "err", s.slice(i, end));
      i = end;
    } else if ("{}[],:".includes(c)) {
      push("punct", c);
      i++;
    } else if (c === "-" || (c >= "0" && c <= "9")) {
      const m = NUM.exec(s.slice(i, i + 40));
      if (m) {
        push("num", m[0]);
        i += m[0].length;
      } else {
        push("err", c);
        i++;
      }
    } else {
      const m = LIT.exec(s.slice(i, i + 6));
      if (m) {
        push("lit", m[0]);
        i += m[0].length;
      } else {
        push("err", c);
        i++;
      }
    }
  }
  return out;
}
/** Pretty-print JSON text with two-space indents; null when it is not valid JSON. */
export function formatJson(text) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return null;
  }
}

const TYPE_WORDS = new Set(["string", "str", "text", "bool", "boolean", "int", "integer", "float", "number", "array", "list", "dictionary", "dict", "object", "any", "json"]);
/**
 * Tokens of type text (`Dictionary{name: String, tags: Array[("a", "b")]}`, `@Item`) for the type editor, in the same classes as
 * tokenizeJson: key (field names), str (quoted words), num (numbers, range ends), lit (type words), ref (`@Name`), punct, ws, err
 * (a word that is not a type). Forgiving like tokenizeJson: every character is covered, in order.
 */
export function tokenizeType(text) {
  const s = String(text ?? "");
  const out = [];
  const push = (t, v) => {
    const last = out[out.length - 1];
    if (last && last.t === t && (t === "ws" || t === "err")) last.v += v;
    else out.push({ t, v });
  };
  const after = (k) => {
    while (k < s.length && (s[k] === " " || s[k] === "\t")) k++;
    return s[k];
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j++;
      push("ws", s.slice(i, j));
      i = j;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < s.length && s[j] !== c && s[j] !== "\n") j += s[j] === "\\" ? 2 : 1;
      const closed = s[j] === c;
      const end = Math.min(closed ? j + 1 : j, s.length);
      push(!closed ? "err" : after(end) === ":" ? "key" : "str", s.slice(i, end));
      i = end;
    } else if (c === "@") {
      let j = i + 1;
      if (s[j] === '"' || s[j] === "'") {
        const q = s[j++];
        while (j < s.length && s[j] !== q && s[j] !== "\n") j += s[j] === "\\" ? 2 : 1;
        if (s[j] === q) j++;
      } else while (j < s.length && /[\w-]/.test(s[j])) j++;
      push(j > i + 1 ? "ref" : "err", s.slice(i, j));
      i = j;
    } else if ("{}[](),:|".includes(c)) {
      push("punct", c);
      i++;
    } else if (c === "." && s[i + 1] === ".") {
      push("punct", "..");
      i += 2;
    } else if (c === "-" || (c >= "0" && c <= "9")) {
      const m = /^-?\d+(?:\.(?!\.)\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(i, i + 40));
      if (m) {
        // a bare word such as 12ab or a key like 0 / 2-x reads as a key when a colon follows
        const end = i + m[0].length;
        push(after(end) === ":" ? "key" : "num", m[0]);
        i = end;
      } else {
        push("err", c);
        i++;
      }
    } else if (/[\w]/.test(c)) {
      let j = i + 1;
      while (j < s.length && /[\w-]/.test(s[j])) j++;
      const w = s.slice(i, j);
      push(after(j) === ":" ? "key" : TYPE_WORDS.has(w.toLowerCase()) ? "lit" : "err", w);
      i = j;
    } else {
      push("err", c);
      i++;
    }
  }
  return out;
}
