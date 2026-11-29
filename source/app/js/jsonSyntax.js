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
/** 1-based { line, column } of an error position in `text` (from a JSON.parse message "at position N"), or null. */
export function errorPosition(text, message) {
  const m = /position (\d+)/.exec(String(message ?? ""));
  if (!m) return null;
  const pos = Math.min(Number(m[1]), String(text).length);
  const before = String(text).slice(0, pos);
  return { line: before.split("\n").length, column: pos - before.lastIndexOf("\n") };
}
