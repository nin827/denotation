import { textOf } from "./structured.js";
import { jsonView } from "./typeLibrary.js";
import { choiceLabels } from "./choice.js";
import { relationTitles, relatedValues } from "./relationIndex.js";
import { formatNumber } from "./numberFormat.js";
import { rewriteFormulaRefs } from "./columnNames.js";
import { findDbByRef, primaryKeyColumns, splitKey } from "./dbNames.js";

const FormulaError = class extends Error {
  constructor(code, detail) {
    super(detail ? `${code} ${detail}` : code);
    this.code = code;
  }
};
const err = (code, detail) => new FormulaError(code, detail);
const ERROR_CODES = ["#DIV/0!", "#VALUE!", "#NAME?", "#NUM!", "#N/A", "#REF!", "#ERROR!"];
export const isErrorValue = (v) => typeof v === "string" && ERROR_CODES.includes(v);
// #column.<col> | #column.<db>.<col> and #row.<row> | #row.<db>.<row> | #row.<db>.<row>.<col>: dot-separated segments, each a
// bare name ([A-Za-z0-9_]+) or a bracketed text ([Sales 2025], [a|b]). { v, br } = text and whether it was bracketed.
const SEG_BARE = /[A-Za-z0-9_]+/y;
const PATH_HEAD = /#(column|row)(?![A-Za-z0-9_])/iy;
function lexSeg(s, i) {
  if (s[i] === "[") {
    const j = s.indexOf("]", i);
    if (j < 0) throw err("#ERROR!", "missing ]");
    return { seg: { v: s.slice(i + 1, j), br: true }, end: j + 1 };
  }
  SEG_BARE.lastIndex = i;
  const m = SEG_BARE.exec(s);
  return m ? { seg: { v: m[0], br: false }, end: i + m[0].length } : null;
}
/** The #column / #row path starting at s[i] (a "#"): { kind, segs, end, headLen }, null when it is not one. Throws on a malformed one. */
function lexPathAt(s, i) {
  PATH_HEAD.lastIndex = i;
  const h = PATH_HEAD.exec(s);
  if (!h) return null;
  const kind = h[1].toLowerCase();
  const max = kind === "column" ? 2 : 3;
  let j = i + h[0].length;
  const segs = [];
  while (segs.length < max && s[j] === ".") {
    const r = lexSeg(s, j + 1);
    if (!r) break;
    segs.push(r.seg);
    j = r.end;
  }
  if (!segs.length) throw err("#ERROR!", kind === "column" ? "#column needs a column, e.g. #column.price or #column.sales.price" : "#row needs a row, e.g. #row.sales.apple or #row.sales.apple.price");
  return { kind, segs, end: j, headLen: h[0].length };
}
function tokenize(src) {
  const out = [];
  let i = 0;
  const s = String(src);
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let v = "";
      for (; ; ) {
        if (j >= s.length) throw err("#ERROR!", "unterminated text");
        if (s[j] === '"') {
          if (s[j + 1] === '"') {
            v += '"';
            j += 2;
            continue;
          }
          break;
        }
        v += s[j++];
      }
      out.push({ t: "str", v });
      i = j + 1;
      continue;
    }
    if (ch === "[") {
      const j = s.indexOf("]", i);
      if (j < 0) throw err("#ERROR!", "missing ]");
      out.push({ t: "ref", v: s.slice(i + 1, j).trim() });
      i = j + 1;
      continue;
    }
    if (ch === "#") {
      // #self: the rollup's intermediate value in a rollup formula; in a formula column the row: #self (its title),
      // #self.Col / #self.[Col name] (a column of this row, or id / title). check() enforces where each is valid.
      const path = lexPathAt(s, i);
      if (path) {
        out.push({ t: path.kind, segs: path.segs });
        i = path.end;
        continue;
      }
      const m = /^#self(?![A-Za-z0-9_])/i.exec(s.slice(i, i + 12));
      if (!m) throw err("#ERROR!", 'unexpected "#" (only #self, #column and #row are valid)');
      i += m[0].length;
      if (s[i] !== ".") {
        out.push({ t: "self" });
        continue;
      }
      i++;
      if (s[i] === "[") {
        const j = s.indexOf("]", i);
        if (j < 0) throw err("#ERROR!", "missing ]");
        out.push({ t: "selfcol", v: s.slice(i + 1, j).trim() });
        i = j + 1;
        continue;
      }
      const nm = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
      if (!nm) throw err("#ERROR!", "#self. needs a column name, e.g. #self.unit_price");
      out.push({ t: "selfcol", v: nm[0] });
      i += nm[0].length;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
    if (num) {
      out.push({ t: "num", v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(s.slice(i));
    if (id) {
      out.push({ t: "id", v: id[0] });
      i += id[0].length;
      continue;
    }
    const two = s.slice(i, i + 2);
    if (["<>", "<=", ">=", "!="].includes(two)) {
      out.push({ t: "op", v: two === "!=" ? "<>" : two });
      i += 2;
      continue;
    }
    if ("+-*/^&=<>(),;%.".includes(ch)) {
      out.push({ t: "op", v: ch === ";" ? "," : ch });
      i++;
      continue;
    }
    throw err("#ERROR!", `unexpected "${ch}"`);
  }
  return out;
}
function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v) => peek()?.t === "op" && peek().v === v;
  const eat = (v) => {
    if (!isOp(v)) throw err("#ERROR!", `expected "${v}"`);
    p++;
  };
  const level = (ops, next, make = (op, a, b) => ({ k: "bin", op, a, b })) => () => {
    let a = next();
    while (peek()?.t === "op" && ops.includes(peek().v)) {
      const op = toks[p++].v;
      a = make(op, a, next());
    }
    return a;
  };
  const primary = () => {
    const t = toks[p++];
    if (!t) throw err("#ERROR!", "unexpected end");
    if (t.t === "num") return { k: "num", v: t.v };
    if (t.t === "str") return { k: "str", v: t.v };
    if (t.t === "self") return { k: "self" };
    if (t.t === "column") return { k: "column", segs: t.segs };
    if (t.t === "row") {
      let node = { k: "row", segs: t.segs };
      while (isOp(".") && toks[p + 1]?.t === "id") {
        p++;
        node = { k: "key", a: node, key: toks[p++].v };
      }
      return node;
    }
    if (t.t === "ref" || t.t === "selfcol") {
      let node = t.t === "ref" ? { k: "ref", name: t.v } : { k: "selfcol", name: t.v };
      while (isOp(".") && toks[p + 1]?.t === "id") {
        p++;
        node = { k: "key", a: node, key: toks[p++].v };
      }
      return node;
    }
    if (t.t === "op" && t.v === "(") {
      const e = expr();
      eat(")");
      return e;
    }
    if (t.t === "id") {
      const up = t.v.toUpperCase();
      if (isOp("(")) {
        p++;
        const args = [];
        if (!isOp(")")) {
          for (; ; ) {
            args.push(isOp(",") || isOp(")") ? { k: "blank" } : expr());
            if (isOp(",")) {
              p++;
              continue;
            }
            break;
          }
        }
        eat(")");
        return { k: "call", name: up, args };
      }
      if (up === "TRUE") return { k: "bool", v: true };
      if (up === "FALSE") return { k: "bool", v: false };
      return { k: "name", name: t.v }; // a bare repository constant (looked up by name, never evaluated)
    }
    throw err("#ERROR!", `unexpected "${t.v}"`);
  };
  const postfix = () => {
    let a = primary();
    while (isOp("%")) {
      p++;
      a = { k: "bin", op: "/", a, b: { k: "num", v: 100 } };
    }
    return a;
  };
  const unary = () => {
    if (isOp("-") || isOp("+")) {
      const op = toks[p++].v;
      const a = unary();
      return op === "-" ? { k: "neg", a } : a;
    }
    return pow();
  };
  // ^ binds tighter than unary minus (-2^2 = -4) and is right-associative (2^3^2 = 512); the exponent may carry a sign (2^-2)
  const pow = () => {
    const a = postfix();
    if (isOp("^")) {
      p++;
      return { k: "bin", op: "^", a, b: unary() };
    }
    return a;
  };
  const mul = level(["*", "/"], unary);
  const add = level(["+", "-"], mul);
  const cat = level(["&"], add);
  const expr = level(["=", "<>", "<", ">", "<=", ">="], cat);
  if (!toks.length) throw err("#ERROR!", "empty formula");
  const ast = expr();
  if (p < toks.length) throw err("#ERROR!", `unexpected "${toks[p].v}"`);
  return ast;
}
const uses = (n, k) => !!n && typeof n === "object" && (n.k === k || uses(n.a, k) || uses(n.b, k) || (n.args ?? []).some((x) => uses(x, k)));
/**
 * Parse a formula. `#self` means the rollup value with { allowSelf: true } (a rollup's formula, where #self.Col is an
 * error) and this row with { allowRow: true } (a formula column: #self = the row title, #self.Col = a column of the row,
 * #self.id / #self.title). With neither, both are errors. Returns { ok, ast } or { ok: false, error }.
 */
export function check(src, { allowSelf = false, allowRow = false } = {}) {
  try {
    const ast = parse(src);
    if (allowSelf && uses(ast, "selfcol")) throw err("#ERROR!", "#self.Column is not valid in a rollup formula: use [Column] for this row's columns (#self is the rollup value)");
    if (!allowSelf && !allowRow && (uses(ast, "self") || uses(ast, "selfcol"))) throw err("#ERROR!", "#self is only valid in a rollup or formula column");
    return { ok: true, ast };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/;
const EPOCH = Date.UTC(1899, 11, 30);
const DAY = 864e5;
const isDateStr = (v) => typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(`${v.slice(0, 10)}T00:00:00Z`));
const serial = (s) => {
  const m = ISO.exec(s);
  return (Date.UTC(+m[1], +m[2] - 1, +m[3]) - EPOCH) / DAY + (m[4] ? (+m[4] * 60 + +m[5]) / 1440 : 0);
};
const pad = (n) => String(n).padStart(2, "0");
const fromSerial = (n) => {
  const d = new Date(EPOCH + Math.floor(n) * DAY);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const ymd = (v) => {
  const n = toNum(v);
  const d = new Date(EPOCH + Math.floor(n) * DAY);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay() };
};
function toNum(v) {
  if (v === null || v === void 0 || v === "") return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (Array.isArray(v)) return toNum(v[0]);
  if (typeof v === "string") {
    if (isErrorValue(v)) throw err(v);
    if (isDateStr(v)) return serial(v);
    const n = Number(v.trim().replace(/,/g, ""));
    if (v.trim() !== "" && Number.isFinite(n)) return n;
  }
  throw err("#VALUE!");
}
function toStr(v) {
  if (v === null || v === void 0) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (Array.isArray(v)) return v.map(toStr).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}
function toBool(v) {
  if (typeof v === "boolean") return v;
  if (v === null || v === void 0 || v === "") return false;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") {
    if (/^true$/i.test(v)) return true;
    if (/^false$/i.test(v)) return false;
  }
  throw err("#VALUE!");
}
const flat = (args) => args.flatMap((a) => Array.isArray(a) ? flat(a) : [a]);
const nums = (args) => flat(args).filter((v) => typeof v === "number" && Number.isFinite(v));
// Spilled arrays (#column, FILTER, SORT, UNIQUE and element-wise results) broadcast through operators and propagate element errors.
// Arrays that are cell values or ALL() lists (multi-select, relation titles) are not spilled: they keep the scalar behaviour.
const SPILLED = new WeakSet();
const spill = (a) => {
  SPILLED.add(a);
  return a;
};
const isSpilled = (v) => Array.isArray(v) && SPILLED.has(v);
// element operations left in this recompute (null = unlimited): row-dependent whole-column work is O(rows x size)
let workLeft = null;
const WORK_LIMIT = 2e7;
const charge = (n) => {
  if (workLeft !== null && (workLeft -= n) < 0) throw err("#VALUE!", "too much work: a formula that reads whole columns for every row is too slow (use a grouped lookup, or reduce rows)");
};
function withWork(fn) {
  const prev = workLeft;
  workLeft = prev ?? WORK_LIMIT;
  try {
    return fn();
  } finally {
    workLeft = prev;
  }
}
const numsStrict = (args) => args.flatMap((a) => {
  if (!Array.isArray(a)) return [toNum(a)];
  if (!isSpilled(a)) return nums([a]);
  const out = [];
  for (const v of flat([a])) {
    if (typeof v === "number") {
      if (Number.isFinite(v)) out.push(v);
    } else if (isErrorValue(v)) throw err(v); // an element error (a #DIV/0! inside an array) is the result
  }
  return out;
});
const isBlank = (v) => v === null || v === void 0 || v === "";
function compare(a, b) {
  if (isBlank(a) && isBlank(b)) return 0;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (isDateStr(a) && isDateStr(b)) return serial(a) - serial(b);
  if (isBlank(a)) a = typeof b === "number" ? 0 : typeof b === "boolean" ? false : "";
  if (isBlank(b)) b = typeof a === "number" ? 0 : typeof a === "boolean" ? false : "";
  const rank = (v) => typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2;
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === "string") return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
  return Number(a) - Number(b);
}
// * and ? wildcards by two-pointer matching (a RegExp with many * backtracks exponentially)
function globMatch(p, s) {
  let i = 0, j = 0, star = -1, mark = 0;
  while (j < s.length) {
    if (i < p.length && (p[i] === "?" || p[i] === s[j])) {
      i++;
      j++;
    } else if (i < p.length && p[i] === "*") {
      star = i++;
      mark = j;
    } else if (star >= 0) {
      i = star + 1;
      j = ++mark;
    } else return false;
  }
  while (p[i] === "*") i++;
  return i === p.length;
}
function criteria(c) {
  if (typeof c !== "string") return (v) => compare(v, c) === 0 && typeof v === typeof c;
  const m = /^(<=|>=|<>|=|<|>)?(.*)$/s.exec(c);
  const op = m[1] || "=";
  const raw = m[2];
  const val = raw.trim() !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw;
  if (typeof val === "string" && /[*?]/.test(val) && op === "=") {
    const pat = val.toLowerCase();
    return (v) => globMatch(pat, toStr(v).toLowerCase());
  }
  return (v) => {
    if (typeof val === "number" && typeof v !== "number") return op === "<>";
    const d = compare(v, val);
    return { "=": d === 0, "<>": d !== 0, "<": d < 0, ">": d > 0, "<=": d <= 0, ">=": d >= 0 }[op];
  };
}
const round = (n, digits, mode) => {
  const f = 10 ** digits;
  const x = n * f;
  const r = mode === "up" ? Math.sign(x) * Math.ceil(Math.abs(x) - 1e-9) : mode === "down" ? Math.sign(x) * Math.floor(Math.abs(x) + 1e-9) : Math.sign(x) * Math.round(Math.abs(x) + 1e-9);
  return r / f;
};
const need = (args, min, max = min) => {
  if (args.length < min || args.length > max) throw err("#VALUE!", "wrong number of arguments");
};
function formatText(v, fmt) {
  const f = String(fmt);
  if (isDateStr(v) || /[ymd]{2,}/i.test(f) && typeof v === "number") {
    const { y, m, d } = ymd(v);
    return f.replace(/yyyy/gi, String(y)).replace(/yy/gi, String(y).slice(-2)).replace(/mm/gi, pad(m)).replace(/dd/gi, pad(d));
  }
  const n = toNum(v);
  const pct = f.includes("%");
  const dec = (/\.(0+)/.exec(f)?.[1] || "").length;
  let t = (pct ? n * 100 : n).toFixed(dec);
  if (f.includes(",")) {
    const [a, b] = t.split(".");
    t = a.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (b ? `.${b}` : "");
  }
  return t + (pct ? "%" : "");
}
const lazy = new Set(["IF", "IFS", "IFERROR", "IFNA", "SWITCH", "AND", "OR"]);
/** Validate FORMATNUMBER's format arguments (blank = default) and return the numberFormat `format` object; throws a formula error. */
function numberFormatArgs(d, prefix, suffix, thousands) {
  const text = (v, what) => {
    const t = isBlank(v) ? "" : typeof v === "string" ? v : (() => { throw err("#VALUE!", `${what} must be text`); })();
    if ([...t].length > 8) throw err("#VALUE!", `${what} is at most 8 characters`);
    return t;
  };
  let decimals = "auto";
  if (!(isBlank(d) || (typeof d === "string" && d.trim().toLowerCase() === "auto"))) {
    if (typeof d !== "number" || !Number.isInteger(d) || d < 0 || d > 10) throw err("#NUM!", "decimals must be a whole number from 0 to 10, or auto");
    decimals = d;
  }
  const sep = text(thousands, "thousands");
  if (sep !== "" && ![",", ".", " ", "'"].includes(sep)) throw err("#VALUE!", 'thousands must be "", ",", ".", " " or "\'"');
  return { decimals, prefix: text(prefix, "prefix"), suffix: text(suffix, "suffix"), thousands: sep === "" ? "none" : sep };
}
// ---------- arrays (#column, FILTER, ...) ----------
const asArray = (v) => (Array.isArray(v) ? v : [v]);
// the number a value stands for in RANK (numbers and dates), else null
const numericOf = (v) => (typeof v === "number" && Number.isFinite(v) ? v : isDateStr(v) ? serial(v) : null);
// per-array caches: a column array is shared by every row of a recompute, so sort / index it once, not once per row
const sortedCache = new WeakMap();
function sortedNumbers(a) {
  let s = sortedCache.get(a);
  if (!s) {
    s = [];
    for (const v of a) {
      const n = numericOf(v);
      if (n !== null) s.push(n);
    }
    s.sort((x, y) => x - y);
    sortedCache.set(a, s);
  }
  return s;
}
const lowerBound = (s, x) => {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
const upperBound = (s, x) => {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
// equality key of two values as compare() sees them (case-insensitive text, dates by day, blank = blank)
function matchKey(v) {
  if (isBlank(v)) return "b";
  if (typeof v === "number") return `n${v}`;
  if (typeof v === "boolean") return `t${v}`;
  if (typeof v === "string") return isDateStr(v) ? `d${serial(v)}` : `s${v.toLowerCase()}`;
  return `j${JSON.stringify(v)}`;
}
const matchCache = new WeakMap();
function matchIndex(a) {
  let m = matchCache.get(a);
  if (!m) {
    m = new Map();
    a.forEach((v, i) => {
      const k = matchKey(v);
      if (!m.has(k)) m.set(k, i);
    });
    matchCache.set(a, m);
  }
  return m;
}
// group index of a spilled array: matchKey -> positions. SUMIF / COUNTIF / AVERAGEIF / FILTER(= scalar) over a column array use it, so
// a row-dependent criterion costs O(group) once per distinct value instead of O(rows) per row.
const groupCache = new WeakMap();
function groups(a) {
  let g = groupCache.get(a);
  if (!g) {
    charge(a.length);
    g = new Map();
    a.forEach((v, i) => {
      const k = matchKey(v);
      const l = g.get(k);
      if (l) l.push(i);
      else g.set(k, [i]);
    });
    groupCache.set(a, g);
  }
  return g;
}
// the group key of a COUNTIF-style criterion that means plain equality (no operator, no wildcard), else null
function criteriaKey(c) {
  if (typeof c === "number") return Number.isFinite(c) ? `n${c}` : null;
  if (typeof c === "boolean") return `t${c}`;
  if (typeof c !== "string" || c === "" || /^(<=|>=|<>|=|<|>)/.test(c) || /[*?]/.test(c)) return null;
  return c.trim() !== "" && Number.isFinite(Number(c)) ? `n${Number(c)}` : matchKey(c);
}
// the group key of the scalar in `array = scalar` (compare()'s equality; blank-like scalars have no key)
function equalityKey(v) {
  if (typeof v === "number") return Number.isFinite(v) && v !== 0 ? `n${v}` : null;
  if (typeof v === "boolean") return v ? "ttrue" : null;
  if (typeof v === "string") return v === "" ? null : matchKey(v);
  return null;
}
const aggCache = new WeakMap(); // range array -> Map(sum array | range -> Map(key -> { sum, count }))
function groupAgg(range, sums, key) {
  let m = aggCache.get(range);
  if (!m) aggCache.set(range, (m = new Map()));
  let per = m.get(sums);
  if (!per) m.set(sums, (per = new Map()));
  let a = per.get(key);
  if (!a) {
    a = { sum: 0, count: 0 };
    for (const i of groups(range).get(key) ?? []) if (typeof sums[i] === "number") (a.sum += sums[i], a.count++);
    per.set(key, a);
  }
  return a;
}
export const FUNCTIONS = {
  // math
  SUM: (...a) => numsStrict(a).reduce((x, y) => x + y, 0),
  AVERAGE: (...a) => {
    const n = numsStrict(a);
    if (!n.length) throw err("#DIV/0!");
    return n.reduce((x, y) => x + y, 0) / n.length;
  },
  MIN: (...a) => {
    const n = numsStrict(a);
    return n.length ? n.reduce((x, y) => Math.min(x, y), Infinity) : 0;
  },
  MAX: (...a) => {
    const n = numsStrict(a);
    return n.length ? n.reduce((x, y) => Math.max(x, y), -Infinity) : 0;
  },
  COUNT: (...a) => nums(a).length,
  COUNTA: (...a) => flat(a).filter((v) => !isBlank(v)).length,
  COUNTBLANK: (...a) => flat(a).filter(isBlank).length,
  PRODUCT: (...a) => numsStrict(a).reduce((x, y) => x * y, 1),
  MEDIAN: (...a) => {
    const n = numsStrict(a).sort((x, y) => x - y);
    if (!n.length) throw err("#NUM!");
    const m = n.length >> 1;
    return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2;
  },
  LARGE: (r, k) => {
    const n = nums([r]).sort((x, y) => y - x);
    const i = toNum(k) - 1;
    if (!(i >= 0 && i < n.length)) throw err("#NUM!");
    return n[i];
  },
  SMALL: (r, k) => {
    const n = nums([r]).sort((x, y) => x - y);
    const i = toNum(k) - 1;
    if (!(i >= 0 && i < n.length)) throw err("#NUM!");
    return n[i];
  },
  ABS: (x) => Math.abs(toNum(x)),
  ROUND: (x, d = 0) => round(toNum(x), toNum(d)),
  ROUNDUP: (x, d = 0) => round(toNum(x), toNum(d), "up"),
  ROUNDDOWN: (x, d = 0) => round(toNum(x), toNum(d), "down"),
  INT: (x) => Math.floor(toNum(x)),
  TRUNC: (x, d = 0) => round(toNum(x), toNum(d), "down"),
  CEILING: (x, s = 1) => {
    const k = toNum(s);
    if (!k) return 0;
    return Math.ceil(toNum(x) / k - 1e-12) * k;
  },
  FLOOR: (x, s = 1) => {
    const k = toNum(s);
    if (!k) throw err("#DIV/0!");
    return Math.floor(toNum(x) / k + 1e-12) * k;
  },
  MOD: (x, y) => {
    const b = toNum(y);
    if (!b) throw err("#DIV/0!");
    const a = toNum(x);
    return a - b * Math.floor(a / b);
  },
  POWER: (x, y) => toNum(x) ** toNum(y),
  SQRT: (x) => {
    const n = toNum(x);
    if (n < 0) throw err("#NUM!");
    return Math.sqrt(n);
  },
  EXP: (x) => Math.exp(toNum(x)),
  LN: (x) => {
    const n = toNum(x);
    if (n <= 0) throw err("#NUM!");
    return Math.log(n);
  },
  LOG: (x, b = 10) => {
    const n = toNum(x);
    if (n <= 0) throw err("#NUM!");
    return Math.log(n) / Math.log(toNum(b));
  },
  LOG10: (x) => {
    const n = toNum(x);
    if (n <= 0) throw err("#NUM!");
    return Math.log10(n);
  },
  SIGN: (x) => Math.sign(toNum(x)),
  PI: () => Math.PI,
  FACT: (x) => {
    const n = Math.floor(toNum(x));
    if (n < 0 || n > 170) throw err("#NUM!");
    let r = 1;
    for (let i = 2; i <= n; i++) r *= i;
    return r;
  },
  // logic (IF, IFS, IFERROR, IFNA, SWITCH, AND, OR are lazy: see evalNode)
  NOT: (x) => !toBool(x),
  XOR: (...a) => flat(a).filter((v) => toBool(v)).length % 2 === 1,
  ISBLANK: (x) => isBlank(x),
  ISNUMBER: (x) => typeof x === "number",
  ISTEXT: (x) => typeof x === "string" && !isBlank(x),
  ISERROR: (x) => isErrorValue(x),
  // text
  CONCAT: (...a) => flat(a).map(toStr).join(""),
  CONCATENATE: (...a) => flat(a).map(toStr).join(""),
  TEXTJOIN: (d, skip, ...a) => flat(a).filter((v) => !(toBool(skip) && isBlank(v))).map(toStr).join(toStr(d)),
  LEFT: (s, n = 1) => toStr(s).slice(0, Math.max(0, toNum(n))),
  RIGHT: (s, n = 1) => {
    const t = toStr(s);
    const k = Math.max(0, toNum(n));
    return k ? t.slice(-k) : "";
  },
  MID: (s, st, n) => toStr(s).substr(Math.max(0, toNum(st) - 1), Math.max(0, toNum(n))),
  LEN: (s) => toStr(s).length,
  UPPER: (s) => toStr(s).toUpperCase(),
  LOWER: (s) => toStr(s).toLowerCase(),
  PROPER: (s) => toStr(s).toLowerCase().replace(/(^|[^a-z0-9])([a-z])/g, (_, a, b) => a + b.toUpperCase()),
  TRIM: (s) => toStr(s).trim().replace(/\s+/g, " "),
  SUBSTITUTE: (s, a, b, nth) => {
    const t = toStr(s);
    const from = toStr(a);
    if (!from) return t;
    if (nth === void 0) return t.split(from).join(toStr(b));
    let k = 0;
    return t.split(from).reduce((acc, part, i) => i === 0 ? part : acc + (++k === toNum(nth) ? toStr(b) : from) + part, "");
  },
  REPLACE: (s, st, n, r) => {
    const t = toStr(s);
    const i = toNum(st) - 1;
    return t.slice(0, i) + toStr(r) + t.slice(i + toNum(n));
  },
  FIND: (f, s, st = 1) => {
    const i = toStr(s).indexOf(toStr(f), toNum(st) - 1);
    if (i < 0) throw err("#VALUE!");
    return i + 1;
  },
  SEARCH: (f, s, st = 1) => {
    const i = toStr(s).toLowerCase().indexOf(toStr(f).toLowerCase(), toNum(st) - 1);
    if (i < 0) throw err("#VALUE!");
    return i + 1;
  },
  REPT: (s, n) => {
    const k = toNum(n);
    if (k < 0 || k > 1e3) throw err("#VALUE!");
    const str = toStr(s);
    if (str.length * k > 1e6) throw err("#VALUE!", "result too long"); // nested REPT multiplies
    return str.repeat(k);
  },
  EXACT: (a, b) => toStr(a) === toStr(b),
  VALUE: (s) => toNum(s),
  TEXT: (v, f) => formatText(v, f),
  // FORMATNUMBER(number, [decimals], [prefix], [suffix], [thousands]): the number itself (arguments are validated);
  // the display format applies only when it is the outermost call of a formula / rollup formula (displayFormatOf)
  FORMATNUMBER: (x, d, prefix, suffix, thousands) => {
    if (typeof x !== "number" || !Number.isFinite(x)) throw err("#VALUE!", "FORMATNUMBER needs a number");
    numberFormatArgs(d, prefix, suffix, thousands);
    return x;
  },
  // dates
  TODAY: () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  },
  NOW: () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  },
  DATE: (y, m, d) => {
    const t = new Date(Date.UTC(toNum(y), toNum(m) - 1, toNum(d)));
    return `${String(t.getUTCFullYear()).padStart(4, "0")}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
  },
  YEAR: (d) => ymd(d).y,
  MONTH: (d) => ymd(d).m,
  DAY: (d) => ymd(d).d,
  WEEKDAY: (d, type = 1) => {
    const w = ymd(d).wd;
    return toNum(type) === 2 ? (w + 6) % 7 + 1 : w + 1;
  },
  DAYS: (e, s) => Math.floor(toNum(e)) - Math.floor(toNum(s)),
  EDATE: (d, m) => {
    const { y, m: mo, d: dd } = ymd(d);
    const t = new Date(Date.UTC(y, mo - 1 + toNum(m), 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    return FUNCTIONS.DATE(t.getUTCFullYear(), t.getUTCMonth() + 1, Math.min(dd, last));
  },
  EOMONTH: (d, m = 0) => {
    const { y, m: mo } = ymd(d);
    return fromSerial((Date.UTC(y, mo - 1 + toNum(m) + 1, 0) - EPOCH) / DAY);
  },
  DATEDIF: (s, e, unit) => {
    const a = ymd(s);
    const b = ymd(e);
    const u = toStr(unit).toUpperCase();
    if (toNum(e) < toNum(s)) throw err("#NUM!");
    if (u === "D") return Math.floor(toNum(e)) - Math.floor(toNum(s));
    let months = (b.y - a.y) * 12 + (b.m - a.m) - (b.d < a.d ? 1 : 0);
    if (u === "M") return months;
    if (u === "Y") return Math.floor(months / 12);
    throw err("#NUM!");
  },
  // arrays and rows
  INDEX: (arr, i) => {
    if (!isSpilled(arr)) {
      const a = flat([arr]);
      const k = toNum(i);
      if (!(k >= 1 && k <= a.length)) throw err("#REF!");
      return a[k - 1];
    }
    const k = toNum(i);
    if (!(k >= 1 && k <= arr.length)) throw err("#REF!");
    return arr[Math.floor(k) - 1];
  },
  // FILTER(array, include, [if_empty]): the items whose include flag (an array of the same size, or one value) is TRUE
  FILTER: (arr, inc, empty) => {
    const a = asArray(arr);
    const f = Array.isArray(inc) ? inc : null;
    if (f && f.length !== a.length) throw err("#VALUE!", "FILTER: the include array must be as long as the array");
    const keep = f ? null : toBool(inc);
    charge(a.length);
    const out = spill(a.filter((_, i) => (f ? toBool(f[i]) : keep)));
    return out.length || empty === void 0 ? out : empty;
  },
  UNIQUE: (arr) => {
    const seen = new Set();
    const a = asArray(arr);
    charge(a.length);
    return spill(a.filter((v) => {
      const k = matchKey(v);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }));
  },
  // RANK(value, array, [order]): 1-based rank among the numbers (dates count), 0 / blank = largest first, 1 = smallest first; ties share a rank; #N/A when absent
  RANK: (v, arr, order = 0) => {
    const x = numericOf(v);
    if (x === null) throw err("#VALUE!", "RANK needs a number");
    const sorted = sortedNumbers(asArray(arr));
    const lo = lowerBound(sorted, x);
    const hi = upperBound(sorted, x);
    if (lo === hi) throw err("#N/A");
    return toNum(order) ? lo + 1 : sorted.length - hi + 1;
  },
  // MATCH(value, array, [type]): 1-based position. 0 / blank = the first exact match (ignoring case); 1 = the last value <= it in an ascending
  // array; -1 = the last value >= it in a descending one. #N/A when none.
  MATCH: (v, arr, type = 0) => {
    const a = asArray(arr);
    const t = Math.sign(toNum(type));
    if (t === 0) {
      const at = matchIndex(a).get(matchKey(v));
      if (at === void 0) throw err("#N/A");
      return at + 1;
    }
    let lo = 0;
    let hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (t > 0 ? compare(a[mid], v) <= 0 : compare(a[mid], v) >= 0) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0) throw err("#N/A");
    return lo;
  },
  // SORT(array, [order], [by]): a sorted copy; order 1 / "asc" = ascending (default), -1 / "desc" = descending; by = an array of sort keys of the same size
  SORT: (arr, order = 1, by) => {
    const a = asArray(arr);
    const keys = by === void 0 ? a : asArray(by);
    if (keys.length !== a.length) throw err("#VALUE!", "SORT: the sort keys must be as long as the array");
    const dir = typeof order === "string" ? (/^desc/i.test(order.trim()) ? -1 : 1) : toNum(order) < 0 ? -1 : 1;
    charge(a.length * 4);
    return spill(a.map((_, i) => i).sort((x, y) => dir * compare(keys[x], keys[y]) || x - y).map((i) => a[i]));
  },
  // JOIN(array, [separator]): the items as text, blanks skipped (default separator ", ")
  JOIN: (arr, sep = ", ") => {
    const parts = flat([arr]).filter((v) => !isBlank(v)).map(toStr);
    const d = toStr(sep);
    if (parts.reduce((n, x) => n + x.length + d.length, 0) > 1e6) throw err("#VALUE!", "result too long");
    return parts.join(d);
  },
  SUMIF: (range, c, sumRange) => {
    const key = isSpilled(range) && (sumRange === void 0 || isSpilled(sumRange)) ? criteriaKey(c) : null;
    if (key) return groupAgg(range, sumRange ?? range, key).sum;
    const t = criteria(c);
    const r = flat([range]);
    charge(r.length);
    const s = sumRange === void 0 ? r : flat([sumRange]);
    return r.reduce((acc, v, i) => t(v) && typeof s[i] === "number" ? acc + s[i] : acc, 0);
  },
  COUNTIF: (range, c) => {
    const key = isSpilled(range) ? criteriaKey(c) : null;
    if (key) return groups(range).get(key)?.length ?? 0;
    const t = criteria(c);
    charge(flat([range]).length);
    return flat([range]).filter(t).length;
  },
  AVERAGEIF: (range, c, avgRange) => {
    const key = isSpilled(range) && (avgRange === void 0 || isSpilled(avgRange)) ? criteriaKey(c) : null;
    if (key) {
      const a = groupAgg(range, avgRange ?? range, key);
      if (!a.count) throw err("#DIV/0!");
      return a.sum / a.count;
    }
    const t = criteria(c);
    const r = flat([range]);
    charge(r.length);
    const s = avgRange === void 0 ? r : flat([avgRange]);
    const v = r.map((x, i) => t(x) && typeof s[i] === "number" ? s[i] : null).filter((x) => x !== null);
    if (!v.length) throw err("#DIV/0!");
    return v.reduce((a, b) => a + b, 0) / v.length;
  },
  UNIQUE_COUNT: (...a) => new Set(flat(a).filter((v) => !isBlank(v)).map(toStr)).size
};
// A subexpression that reads no row-specific value (literals, #column / #row, calls of such) is the same for every row of
// a recompute: evaluate it once and share the result (the array of a column, a SUM over it, ...).
const ROW_DEPENDENT_CALLS = new Set(["ROW", "PROP", "LOOKUP"]);
const rowFreeCache = new WeakMap();
function rowFree(n) {
  if (!n || typeof n !== "object") return true;
  let r = rowFreeCache.get(n);
  if (r === void 0) {
    switch (n.k) {
      case "num": case "str": case "bool": case "blank": case "column": case "row": r = true; break;
      case "neg": case "key": r = rowFree(n.a); break;
      case "bin": r = rowFree(n.a) && rowFree(n.b); break;
      case "call": r = n.name === "ALL" || (!ROW_DEPENDENT_CALLS.has(n.name) && n.args.every(rowFree)); break;
      default: r = false;
    }
    rowFreeCache.set(n, r);
  }
  return r;
}
const MEMO_KINDS = new Set(["bin", "neg", "key", "call", "row"]);
function evalNode(n, ctx) {
  if (ctx.memo && MEMO_KINDS.has(n.k) && rowFree(n)) {
    let hit = ctx.memo.get(n);
    if (!hit) {
      try {
        hit = { v: evalNode1(n, ctx) };
      } catch (e) {
        hit = { e };
      }
      ctx.memo.set(n, hit);
    }
    if (hit.e) throw hit.e;
    return hit.v;
  }
  return evalNode1(n, ctx);
}
const noRefs = () => {
  throw err("#REF!", "#column and #row need a database");
};
function evalNode1(n, ctx) {
  switch (n.k) {
    case "num":
    case "str":
    case "bool":
      return n.v;
    case "blank":
      return null;
    case "self":
      if (ctx.hasSelf) return ctx.self;
      if (!ctx.selfRow) throw err("#ERROR!", "#self is only valid in a rollup or formula column");
      return ctx.selfRow(null);
    case "selfcol":
      if (ctx.hasSelf) throw err("#ERROR!", "#self.Column is not valid in a rollup formula: use [Column]");
      if (!ctx.selfRow) throw err("#ERROR!", "#self is only valid in a rollup or formula column");
      return ctx.selfRow(n.name);
    case "ref":
      return ctx.get(n.name);
    case "name": {
      const v = ctx.constant?.(n.name);
      if (v === void 0) throw err("#NAME?", n.name);
      return v;
    }
    case "column":
      return (ctx.column ?? noRefs)(n.segs);
    case "row":
      return (ctx.rowRef ?? noRefs)(n.segs);
    case "key": {
      const o = evalNode(n.a, ctx);
      if (o && typeof o === "object" && !Array.isArray(o) && Object.hasOwn(o, n.key)) return o[n.key];
      throw err("#REF!", n.key);
    }
    case "neg": {
      const v = evalNode(n.a, ctx);
      if (isSpilled(v)) {
        charge(v.length);
        return spill(v.map((x) => elementwise(() => -toNum(x))));
      }
      return -toNum(v);
    }
    case "bin":
      return binary(n.op, evalNode(n.a, ctx), evalNode(n.b, ctx));
    case "call":
      return call(n, ctx);
    default:
      throw err("#ERROR!");
  }
}
// an element's error becomes the error code as a value in the array (SUM and friends then report it)
function elementwise(fn) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof FormulaError) return e.code;
    throw e;
  }
}
function binary(op, a, b) {
  if (isSpilled(a) || isSpilled(b)) {
    const A = isSpilled(a);
    const B = isSpilled(b);
    if (A && B && a.length !== b.length) throw err("#VALUE!", `arrays differ in size (${a.length} and ${b.length})`);
    const n = A ? a.length : b.length;
    charge(n);
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = elementwise(() => binary(op, A ? a[i] : a, B ? b[i] : b));
    return spill(out);
  }
  switch (op) {
    case "&": {
      const t = toStr(a) + toStr(b);
      if (t.length > 1e6) throw err("#VALUE!", "result too long");
      return t;
    }
    case "=":
      return compare(a, b) === 0;
    case "<>":
      return compare(a, b) !== 0;
    case "<":
      return compare(a, b) < 0;
    case ">":
      return compare(a, b) > 0;
    case "<=":
      return compare(a, b) <= 0;
    case ">=":
      return compare(a, b) >= 0;
    default:
      break;
  }
  const dateA = isDateStr(a);
  const dateB = isDateStr(b);
  const x = toNum(a);
  const y = toNum(b);
  switch (op) {
    case "+":
      return dateA && !dateB ? fromSerial(x + y) : dateB && !dateA ? fromSerial(x + y) : x + y;
    case "-":
      return dateA && dateB ? Math.floor(x) - Math.floor(y) : dateA ? fromSerial(x - y) : x - y;
    case "*":
      return x * y;
    case "/":
      if (y === 0) throw err("#DIV/0!");
      return x / y;
    case "^":
      return x ** y;
    default:
      throw err("#ERROR!");
  }
}
function call(n, ctx) {
  const { name, args } = n;
  const ev = (a) => evalNode(a, ctx);
  if (lazy.has(name)) {
    switch (name) {
      case "IF": {
        need(args, 2, 3);
        const c = ev(args[0]);
        if (isSpilled(c)) {
          // a spilled array condition picks item by item (both branches are evaluated)
          const t = ev(args[1]);
          const f = args[2] ? ev(args[2]) : false;
          const pick = (v, i) => (isSpilled(v) && v.length === c.length ? v[i] : v);
          charge(c.length);
          return spill(c.map((x, i) => elementwise(() => (toBool(x) ? pick(t, i) : pick(f, i)))));
        }
        return toBool(c) ? ev(args[1]) : args[2] ? ev(args[2]) : false;
      }
      case "IFS": {
        for (let i = 0; i + 1 < args.length; i += 2) if (toBool(ev(args[i]))) return ev(args[i + 1]);
        throw err("#N/A");
      }
      case "IFERROR":
        need(args, 2);
        try {
          const v = ev(args[0]);
          return isErrorValue(v) ? ev(args[1]) : v;
        } catch {
          return ev(args[1]);
        }
      case "IFNA":
        need(args, 2);
        try {
          return ev(args[0]);
        } catch (e) {
          if (e.code === "#N/A") return ev(args[1]);
          throw e;
        }
      case "SWITCH": {
        const v = ev(args[0]);
        let i = 1;
        for (; i + 1 < args.length; i += 2) if (compare(v, ev(args[i])) === 0) return ev(args[i + 1]);
        if (i < args.length) return ev(args[i]);
        throw err("#N/A");
      }
      case "AND":
        return args.every((a) => flat([ev(a)]).every((v) => toBool(v)));
      case "OR":
        return args.some((a) => flat([ev(a)]).some((v) => toBool(v)));
      default:
        break;
    }
  }
  if (name === "CONST") {
    // const("name"): a repository constant (typed number / date / text)
    need(args, 1);
    const key = toStr(ev(args[0]));
    const v = ctx.constant?.(key);
    if (v === void 0) throw err("#NAME?", key);
    return v;
  }
  if (name === "VALUE" && args.length === 3) {
    // value("db", "key", "col"): another database's cell, found by row id or primary key (a computed key works: VALUE("sales", [fruit], "price")); VALUE(text) still converts text to a number
    if (!ctx.lookup) throw err("#NAME?", "value() needs the other databases' rows");
    return ctx.lookup(toStr(ev(args[0])), toStr(ev(args[1])), toStr(ev(args[2])));
  }
  if (name === "PRESET") {
    // preset("name", "key"): a chip preset's column for a row key (inline formulas)
    need(args, 1, 2);
    if (!ctx.preset) throw err("#NAME?", "preset() lookups need an inline formula");
    return ctx.preset(toStr(ev(args[0])), args[1] ? toStr(ev(args[1])) : null);
  }
  if (name === "ALL") {
    need(args, 1);
    if (args[0].k !== "ref") throw err("#VALUE!", "ALL needs a [column]");
    return ctx.all(args[0].name);
  }
  if (name === "LOOKUP") {
    // lookup([Relation], "Column"): that column's values in the related rows (a list)
    need(args, 2);
    if (args[0].k !== "ref") throw err("#VALUE!", "LOOKUP needs a [relation column]");
    if (!ctx.lookupRel) throw err("#NAME?", "LOOKUP needs a database column");
    return ctx.lookupRel(args[0].name, toStr(ev(args[1])));
  }
  if (name === "ROW") return ctx.row ?? 1;
  if (name === "ROWS") return ctx.rows ?? 1;
  if (name === "PROP") {
    need(args, 1);
    return ctx.get(toStr(ev(args[0])));
  }
  if (name === "FILTER" && args.length >= 2 && args[1].k === "bin" && args[1].op === "=") {
    // FILTER(column, column = value): the rows of one group, found through the group index (not a comparison per item)
    const arr = ev(args[0]);
    const l = ev(args[1].a);
    const r = ev(args[1].b);
    const sp = isSpilled(l) ? l : isSpilled(r) ? r : null;
    const sc = sp === l ? r : l;
    const key = sp && !Array.isArray(sc) ? equalityKey(sc) : null;
    const a = asArray(arr);
    if (key && sp.length === a.length) {
      const out = spill((groups(sp).get(key) ?? []).map((i) => a[i]));
      return out.length || args.length < 3 ? out : ev(args[2]);
    }
    return FUNCTIONS.FILTER(arr, binary("=", l, r), args.length > 2 ? ev(args[2]) : void 0);
  }
  const f = FUNCTIONS[name];
  if (!f) throw err("#NAME?", name);
  return f(...args.map(ev));
}
function evaluate(ast, ctx) {
  try {
    let v = evalNode(ast, ctx);
    if (Array.isArray(v)) v = v.length === 1 ? v[0] : toStr(v);
    if (v !== null && typeof v === "object") v = toStr(v);
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return "#NUM!";
      return Number(v.toPrecision(12));
    }
    return v === void 0 ? null : v;
  } catch (e) {
    return e instanceof FormulaError ? e.code : "#ERROR!";
  }
}
const norm = (s) => String(s).trim().toLowerCase();
function findColumn(columns, name) {
  return columns.find((c) => c.name === name) ?? columns.find((c) => norm(c.name) === norm(name));
}
let constantsProvider = null;
/** Install fn(dbId) -> (name -> value | undefined) | null. Database formulas use it to resolve constants through the database's repository. */
export const setConstantsProvider = (fn) => {
  constantsProvider = typeof fn === "function" ? fn : null;
};
const constantsFor = (rows) => {
  try {
    return constantsProvider?.(rows?.[0]?.dbId) ?? void 0;
  } catch {
    return void 0;
  }
};
// Row title when the caller gives none: the first text column (callers with the database pass relations.rowTitle).
const defaultTitle = (columns, row) => {
  const c = columns.find((x) => x.type === "text");
  const t = c ? String(row.values?.[c.id] ?? "").trim() : "";
  return t || "Untitled";
};
// A cell as formulas read it: a relation cell is the related rows' titles (a list, like an array column); other cells as stored.
function cellValue(titles, r, c) {
  if (c.type === "relation" || c.type === "backlink") return titles(c, r.values?.[c.id]);
  if (c.type === "multiSelect" && c.config?.refs) return choiceLabels(c.config, r.values?.[c.id]);
  if (c.type === "structured") return textOf(r.values?.[c.id], c.config, { bold: false });
  if (c.type === "json") return r.values?.[c.id] == null ? null : jsonView(c).toNames(r.values[c.id]); // names, never internal ids (ticket 025)
  const v = r.values?.[c.id];
  return v === void 0 ? null : v;
}
const segText = (s) => (s.br ? `[${s.v}]` : s.v);
const KEY_SEP = "\u0001";
/**
 * #column / #row references for one recompute. `columns` / `rows` / `db` = the database being computed (db may be null: then
 * only other databases can be named), `databases` = [{ db, rows }] of the other databases (an entry for this one is ignored),
 * `cache` = column arrays of this database by column id (shared with ALL), `titleOf(row)` = this database's row title.
 * Everything is built lazily and once: a column array, a row index per database. Arrays are frozen (shared by all rows).
 */
function makeRefs({ columns, rows, db = null, databases = null, titles = relationTitles, cache = new Map(), titleOf = null }) {
  const selfId = db?.id ?? rows[0]?.dbId ?? null;
  const own = { db: db ?? { id: selfId, title: "", columns }, columns, rows, own: true };
  const others = new Map();
  for (const e of Array.isArray(databases) ? databases : []) {
    if (!e?.db || !Array.isArray(e.rows) || (selfId && e.db.id === selfId) || others.has(e.db.id)) continue;
    others.set(e.db.id, { db: e.db, columns: Array.isArray(e.db.columns) ? e.db.columns : [], rows: e.rows, title: typeof e.title === "function" ? e.title : null });
  }
  const pages = [];
  if (db) pages.push({ ...db, type: "database", sourceId: void 0 });
  for (const e of others.values()) pages.push({ ...e.db, type: "database", sourceId: void 0 });
  const byId = new Map([[own.db.id, own], ...others]);
  const dbCache = new Map();
  const resolveDb = (seg) => {
    const key = (seg.br ? "[" : "") + seg.v;
    if (dbCache.has(key)) return dbCache.get(key);
    const r = findDbByRef(pages, seg.v, { bracket: seg.br });
    if (r.error === "ambiguous") throw err("#REF!", `${r.count} databases are titled "${seg.v.trim()}"; use the database name`);
    if (r.error) {
      const x = err("#REF!", `no database ${segText(seg)}`);
      x.notFound = true;
      throw x;
    }
    const e = byId.get(r.db.id);
    dbCache.set(key, e);
    return e;
  };
  const arrays = new Map(); // column arrays (spilled, frozen) by database and column id
  const columnArray = (e, c) => {
    const k = `${e.db.id}${KEY_SEP}${c.id}`;
    if (!arrays.has(k)) {
      const list = e.rows.map((r) => {
        const v = cellValue(titles, r, c);
        return v === "" ? null : v;
      });
      arrays.set(k, Object.freeze(spill(list)));
    }
    return arrays.get(k);
  };
  const findCol = (e, seg) => {
    const c = findColumn(e.columns, seg.v.trim());
    if (!c) throw err("#NAME?", `${segText(seg)} is not a column of ${e.db.name || e.db.title || "this database"}`);
    return c;
  };
  const keyOf = (e) => (e.keyCols ??= primaryKeyColumns({ ...e.db, columns: e.columns }));
  const keyText = (e, r) => keyOf(e).map((c) => toStr(cellValue(titles, r, c)));
  // the loose match is trimmed and ignores case like the key check (keyCheck.js), except for a part marked keyCase "sensitive"
  const looseKey = (e, parts) => parts.map((x, i) => (keyOf(e)[i]?.keyCase === "sensitive" ? x.trim() : x.trim().toLowerCase())).join(KEY_SEP);
  const index = (e) => {
    if (e.idx) return e.idx;
    const ids = new Map();
    const exact = new Map();
    const loose = new Map();
    const add = (m, k, r) => {
      const l = m.get(k);
      if (l) l.push(r);
      else m.set(k, [r]);
    };
    for (const r of e.rows) {
      if (typeof r?.id === "string") ids.set(r.id, r);
      if (!keyOf(e).length) continue;
      const parts = keyText(e, r);
      add(exact, parts.join(KEY_SEP), r);
      add(loose, looseKey(e, parts), r);
    }
    return (e.idx = { ids, exact, loose });
  };
  const findRow = (e, seg) => {
    const ix = index(e);
    const id = ix.ids.get(seg.v);
    if (id) return id;
    const kc = keyOf(e);
    if (!kc.length) throw err("#N/A", "Row not found");
    const parts = kc.length > 1 ? splitKey(seg.v) : [seg.v];
    if (parts.length !== kc.length) throw err("#REF!", `the primary key of ${e.db.name || e.db.title || "this database"} has ${kc.length} parts: [${kc.map(() => "value").join("|")}]`);
    let hits = ix.exact.get(parts.join(KEY_SEP));
    if (!hits) hits = ix.loose.get(looseKey(e, parts));
    if (!hits?.length) throw err("#N/A", "Row not found");
    if (hits.length > 1) throw err("#REF!", `Row key matches ${hits.length} rows (use the row id)`);
    return hits[0];
  };
  // the row title as relations show it: the caller's title function (relations.rowTitle), else the first key column
  const rowTitle = (e, r) => {
    const f = e.own ? titleOf : e.title;
    if (f) return f(r);
    if (e.own) return defaultTitle(e.columns, r);
    return keyOf(e).length ? keyText(e, r)[0].trim() || "Untitled" : "Untitled";
  };
  const dict = (e, r) => {
    const o = Object.create(null);
    o.id = r.id ?? null;
    o.title = rowTitle(e, r);
    for (const c of e.columns) if (typeof c?.name === "string") o[c.name] = cellValue(titles, r, c);
    return o;
  };
  const cell = (e, r, seg) => {
    const c = findColumn(e.columns, seg.v.trim());
    if (c) return cellValue(titles, r, c);
    const k = norm(seg.v);
    if (k === "id") return r.id ?? null;
    if (k === "title") return rowTitle(e, r);
    throw err("#NAME?", `${segText(seg)} is not a column of ${e.db.name || e.db.title || "this database"}`);
  };
  const needDb = () => {
    if (!own.db.id && !rows.length && !columns.length) throw err("#REF!", "name the database: #column.<database>.<column> or #row.<database>.<row>");
  };
  return {
    column(segs) {
      if (segs.length === 1) {
        needDb();
        return columnArray(own, findCol(own, segs[0]));
      }
      if (segs.length !== 2) throw err("#ERROR!", "#column takes a column, or a database and a column");
      const e = resolveDb(segs[0]);
      return columnArray(e, findCol(e, segs[1]));
    },
    // #row.<row> (this database), #row.<db>.<row>, #row.<db>.<row>.<col>
    row(segs) {
      let e = own;
      let rowSeg = segs[0];
      let colSeg = null;
      if (segs.length === 1) needDb();
      else {
        e = resolveDb(segs[0]);
        [rowSeg, colSeg] = [segs[1], segs[2] ?? null];
      }
      const r = findRow(e, rowSeg);
      return colSeg ? cell(e, r, colSeg) : dict(e, r);
    },
    // a key column of this database was recomputed: its row index is stale
    invalidate(colId) {
      arrays.delete(`${own.db.id}${KEY_SEP}${colId}`);
      if (own.idx && keyOf(own).some((c) => c.id === colId)) {
        own.idx = null;
        own.keyCols = null;
      }
    },
    // VALUE("db", key, "col"): one cell of a row found by id or primary key (the key as text; "a|b" for a composite key)
    lookup(dbText, keyText, colText) {
      const e = resolveDb({ v: dbText, br: true });
      return cell(e, findRow(e, { v: keyText, br: false }), { v: colText, br: false });
    }
  };
}

function contextFor(columns, rows, index, cache = new Map(), memo = null, constant = constantsFor(rows), titles = relationTitles, selfBox = null, titleOf = null, refs = null) {
  const row = rows[index];
  const col = (name) => {
    const c = findColumn(columns, name);
    if (!c) throw err("#NAME?", `[${name}]`);
    return c;
  };
  const val = (r, c) => cellValue(titles, r, c);
  return {
    get: (name) => val(row, col(name)),
    all: (name) => {
      const c = col(name);
      if (!cache.has(c.id)) cache.set(c.id, rows.map((r) => {
        const v = val(r, c);
        return v === "" ? null : v;
      }));
      return cache.get(c.id);
    },
    lookupRel: (name, target) => {
      const c = col(name);
      if (c.type !== "relation" && c.type !== "backlink") throw err("#VALUE!", `[${name}] is not a relation`);
      const v = relatedValues(c, row.values?.[c.id], target);
      if (v === null) throw err("#REF!", target);
      return v;
    },
    // #self in a formula column: name null = the row title, else a column of this row (a real column wins over id / title)
    selfRow: (name) => {
      if (name === null) return titleOf ? titleOf(row) : defaultTitle(columns, row);
      const c = findColumn(columns, name);
      if (c) return val(row, c);
      const k = norm(name);
      if (k === "id") return row.id ?? null;
      if (k === "title") return titleOf ? titleOf(row) : defaultTitle(columns, row);
      throw err("#NAME?", `#self.${name}`);
    },
    ...(refs ? { column: refs.column, rowRef: refs.row, lookup: refs.lookup } : {}),
    row: index + 1,
    rows: rows.length,
    memo,
    constant,
    ...(selfBox ? { hasSelf: true, self: selfBox.v } : {})
  };
}

// ---------- dependencies between formula columns (#column cycles) ----------
const children = (n) => [n.a, n.b, ...(n.args ?? [])].filter((x) => x && typeof x === "object");
function walk(n, fn) {
  if (!n || typeof n !== "object") return;
  fn(n);
  for (const c of children(n)) walk(c, fn);
}
/** Does `seg` (a database part of a reference) name `db`? (its name, or [its title]) */
const isDbSeg = (db, seg) => !!db && ((typeof db.name === "string" && norm(db.name) === norm(seg.v)) || (seg.br && norm(db.title ?? "") === norm(seg.v)));
// the columns of this database an ast reads: `all` of them, and `whole` = those it reads from other rows too (#column, #row),
// which must be complete (and must not depend on this column) before it can compute
function columnDeps(ast, columns, db, selfId = null) {
  const all = new Set();
  const whole = new Set();
  const add = (set, name) => {
    const c = findColumn(columns, name);
    if (c) set.add(c.id);
    return c;
  };
  walk(ast, (n) => {
    if (n.k === "ref" || n.k === "selfcol") add(all, n.name);
    else if (n.k === "call" && n.name === "PROP" && n.args[0]?.k === "str") add(all, n.args[0].v);
    else if (n.k === "column") {
      const mine = n.segs.length === 1 ? n.segs[0] : isDbSeg(db, n.segs[0]) ? n.segs[1] : null;
      const c = mine && add(all, mine.v.trim());
      if (c) whole.add(c.id);
    } else if (n.k === "row" && (n.segs.length === 1 || isDbSeg(db, n.segs[0]))) {
      // a row of this database is found through its key columns, and read as one cell or as the whole row
      for (const k of primaryKeyColumns({ ...(db ?? {}), columns })) (all.add(k.id), whole.add(k.id));
      const col = n.segs.length === 3 ? n.segs[2] : null;
      if (col) {
        const c = add(all, col.v.trim());
        if (c) whole.add(c.id);
      } else for (const c of columns) if (c.id !== selfId) (all.add(c.id), whole.add(c.id));
    }
  });
  whole.delete(null);
  return { all, whole };
}
/**
 * The formula columns that read a column array (#column) of themselves or of a column that depends on them, as
 * Map(columnId -> message). `asts` = Map(columnId -> parsed ast) for the formula columns (those that parse).
 */
function cyclesOf(columns, asts, db) {
  const deps = new Map();
  let any = false;
  for (const c of columns) {
    const ast = asts.get(c.id);
    if (!ast) continue;
    const d = columnDeps(ast, columns, db, c.id);
    deps.set(c.id, d);
    if (d.whole.size) any = true;
  }
  const out = new Map();
  if (!any) return out;
  const reaches = (from, target) => {
    const seen = new Set();
    const stack = [from];
    while (stack.length) {
      const x = stack.pop();
      if (x === target) return true;
      if (seen.has(x)) continue;
      seen.add(x);
      for (const y of deps.get(x)?.all ?? []) stack.push(y);
    }
    return false;
  };
  const name = (id) => columns.find((c) => c.id === id)?.name ?? id;
  for (const [id, d] of deps) {
    for (const x of d.whole) {
      if (x === id) out.set(id, `Circular reference: ${name(x)} is read by its own formula (#column / #row)`);
      else if ((deps.get(x)?.all.size ?? 0) && reaches(x, id)) out.set(id, `Circular reference: ${name(x)} (read through #column / #row) depends on this column`);
      if (out.has(id)) break;
    }
  }
  return out;
}
/** Formula columns in an order that computes what they read first (cycles broken arbitrarily). */
function dependencyOrder(columns, asts, db) {
  const fc = columns.filter((c) => asts.has(c.id));
  const deps = new Map(fc.map((c) => [c.id, columnDeps(asts.get(c.id), columns, db, c.id).all]));
  const done = new Set();
  const visiting = new Set();
  const out = [];
  const visit = (c) => {
    if (done.has(c.id) || visiting.has(c.id)) return;
    visiting.add(c.id);
    for (const id of deps.get(c.id)) {
      const d = fc.find((x) => x.id === id);
      if (d) visit(d);
    }
    visiting.delete(c.id);
    done.add(c.id);
    out.push(c);
  };
  fc.forEach(visit);
  return out;
}
/**
 * Circular #column references among the formula columns of a database: Map(columnId -> message). `db` = its page (to
 * recognise #column.<its name>.<col>). Pass `override` = { id, expr } to test an expression being edited.
 */
export function formulaCycles(columns, { db = null, override = null } = {}) {
  const asts = new Map();
  for (const c of columns ?? []) {
    if (c.type !== "formula") continue;
    const p = check(override?.id === c.id ? override.expr : c.config?.expr ?? "", { allowRow: true });
    if (p.ok) asts.set(c.id, p.ast);
  }
  return cyclesOf(columns ?? [], asts, db);
}
export function applyFormulas(columns, rows, opts = {}) {
  return withWork(() => applyFormulasNow(columns, rows, opts));
}
function applyFormulasNow(columns, rows, opts) {
  const fcols = columns.filter((c) => c.type === "formula");
  if (!fcols.length || !rows.length) return [];
  const parsed = new Map(fcols.map((c) => [c.id, check(c.config?.expr ?? "", { allowRow: true })]));
  const asts = new Map([...parsed].filter(([, p]) => p.ok).map(([id, p]) => [id, p.ast]));
  const changed = new Set();
  const memo = new Map();
  const cache = new Map();
  const constant = opts.constants ?? constantsFor(rows);
  const titles = opts.relationTitles ?? relationTitles;
  const refs = makeRefs({ columns, rows, db: opts.db ?? null, databases: opts.databases ?? null, titles, cache, titleOf: opts.title });
  const cycles = cyclesOf(columns, asts, opts.db ?? null);
  const order = dependencyOrder(columns, asts, opts.db ?? null);
  for (const c of fcols) if (!asts.has(c.id)) order.push(c);
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const c of order) {
      const p = parsed.get(c.id);
      const bad = !p.ok || cycles.has(c.id);
      rows.forEach((row, i) => {
        const v = bad ? "#ERROR!" : evaluate(p.ast, contextFor(columns, rows, i, cache, memo, constant, titles, null, opts.title, refs));
        const old = row.values[c.id];
        if (old !== v && !(old === void 0 && v === null)) {
          row.values[c.id] = v;
          changed.add(row);
          moved = true;
        }
      });
      cache.delete(c.id);
      refs.invalidate(c.id);
      memo.clear();
    }
    if (!moved) break;
  }
  return [...changed];
}
/**
 * A rollup's formula for one row. `p` = check(expr, { allowSelf: true }); `self` = the rollup's intermediate value;
 * `shared` = { cache, memo, refs } reused across rows of one column. opts: constants, relationTitles, db, databases.
 * Returns the cell value (an error code string on error).
 */
export function evalRollupExpr(p, columns, rows, index, self, shared = {}, opts = {}) {
  if (!p.ok) return "#ERROR!";
  const cache = shared.cache ?? new Map();
  const titles = opts.relationTitles ?? relationTitles;
  const refs = shared.refs ??= makeRefs({ columns, rows, db: opts.db ?? null, databases: opts.databases ?? null, titles, cache });
  return evaluate(p.ast, contextFor(columns, rows, index, cache, shared.memo ?? null, opts.constants ?? constantsFor(rows), titles, { v: self }, null, refs));
}
export function previewFormula(expr, columns, rows, index = 0, { self, title, db = null, databases = null, colId = null } = {}) {
  const p = check(expr, self !== void 0 ? { allowSelf: true } : { allowRow: true });
  if (!p.ok) return { ok: false, error: p.error };
  if (self === void 0 && colId) {
    const cyc = formulaCycles(columns, { db, override: { id: colId, expr } }).get(colId);
    if (cyc) return { ok: false, error: cyc };
  }
  if (!rows.length) return { ok: true, value: null, note: "No rows to preview with yet." };
  const cache = new Map();
  const refs = makeRefs({ columns, rows, db, databases, titles: relationTitles, cache, titleOf: title });
  const ctx = contextFor(columns, rows, index, cache, null, constantsFor(rows), relationTitles, self !== void 0 ? { v: self } : null, title, refs);
  const v = withWork(() => evaluate(p.ast, ctx));
  if (isErrorValue(v)) {
    // the code alone says little: run again to learn the message
    try {
      evalNode(p.ast, ctx);
    } catch (e) {
      if (e instanceof FormulaError) return { ok: true, value: v, detail: e.message };
    }
  }
  return { ok: true, value: v };
}
// ---------- display format of FORMATNUMBER ----------
const constArg = (a) => !a || a.k === "blank" ? null : a.k === "num" || a.k === "str" || a.k === "bool" ? a.v : a.k === "neg" && a.a.k === "num" ? -a.a.v : void 0;
const displayCache = new Map();
/**
 * The name of the outermost call of a formula ("FORMATNUMBER", "SUM", ...), or null (not a call, or does not parse).
 */
export function outerCall(expr) {
  try {
    const ast = parse(expr ?? "");
    return ast.k === "call" ? ast.name : null;
  } catch {
    return null;
  }
}
/**
 * The numberFormat `format` ({ decimals, prefix, suffix, thousands }) a formula cell is shown with: only when FORMATNUMBER is
 * the outermost call and every argument after the number is a constant (literal or blank); else null (plain number).
 */
export function displayFormatOf(expr) {
  const src = String(expr ?? "");
  if (displayCache.has(src)) return displayCache.get(src);
  let out = null;
  try {
    const ast = parse(src);
    if (ast.k === "call" && ast.name === "FORMATNUMBER" && ast.args.length >= 1 && ast.args.length <= 5) {
      const a = ast.args.slice(1).map(constArg);
      if (!a.includes(void 0)) out = numberFormatArgs(a[0], a[1], a[2], a[3]);
    }
  } catch {
    out = null;
  }
  if (displayCache.size > 500) displayCache.clear();
  displayCache.set(src, out);
  return out;
}
/** A formula / rollup-formula result as a cell shows it: a number under a constant FORMATNUMBER is formatted, else formatResult. */
export function formulaShown(expr, v) {
  const f = typeof v === "number" ? displayFormatOf(expr) : null;
  return f ? formatNumber(v, f) : formatResult(v);
}
export const formatResult = (v) => v === null || v === void 0 ? "" : typeof v === "boolean" ? v ? "TRUE" : "FALSE" : String(v);
// ---------- references to other databases ----------
function formulaDbRefsOfAst(ast) {
  const out = [];
  const seen = new Set();
  walk(ast, (n) => {
    // #column.<db>.<col>, #row.<db>.<row>[.<col>]; a 2-part #row may also be <row>.<col> of this database (the resolver decides)
    const seg = n.k === "column" && n.segs.length === 2 ? n.segs[0] : n.k === "row" && n.segs.length >= 2 ? n.segs[0] : null;
    if (!seg) return;
    const k = (seg.br ? "[" : "") + seg.v.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ v: seg.v.trim(), br: seg.br });
    }
  });
  return out;
}
/** The databases a formula (or rollup formula) names: [{ v, br }] (name when bare, title when bracketed), whether or not they exist. [] when it does not parse. */
export function formulaDbRefs(expr) {
  try {
    return formulaDbRefsOfAst(parse(expr ?? ""));
  } catch {
    return [];
  }
}
/** Does a formula read other rows of any database (#column / #row)? */
export function formulaReadsRows(expr) {
  try {
    let any = false;
    walk(parse(expr ?? ""), (n) => {
      if (n.k === "column" || n.k === "row") any = true;
    });
    return any;
  } catch {
    return false;
  }
}
// ---------- following renames inside #column / #row ----------
const SEG_PLAIN = /^[A-Za-z0-9_]+$/;
const showSeg = (seg, name) => (seg.br || !SEG_PLAIN.test(name) ? `[${name}]` : name);
const unq = (t) => t.replace(/""/g, '"');
const quoteText = (t) => `"${String(t).replace(/"/g, '""')}"`;
/**
 * Rewrites the #column / #row references and the string arguments of VALUE("db", key, "col") of a formula.
 * `onPath(kind, segs)` returns a new segs array (same length) or null to keep the reference; `onValue(dbText, colText)` returns
 * [newDb|null, newCol|null] (null = keep) for a VALUE call; `onText(text)` rewrites the rest (default: kept). Strings are never touched otherwise.
 */
function rewritePaths(src, onPath, onText = (t) => t, onValue = null) {
  const s = String(src ?? "");
  let out = "";
  let last = 0;
  let i = 0;
  const stringEnd = (j) => {
    let k = j + 1;
    while (k < s.length && !(s[k] === '"' && s[k + 1] !== '"')) k += s[k] === '"' ? 2 : 1;
    return k < s.length ? k + 1 : -1;
  };
  while (i < s.length) {
    if (s[i] === '"') {
      const e = stringEnd(i);
      i = e < 0 ? s.length : e;
      continue;
    }
    if (s[i] === "#") {
      let path = null;
      try {
        path = lexPathAt(s, i);
      } catch {
        path = null;
      }
      if (path) {
        const next = onPath(path.kind, path.segs);
        out += onText(s.slice(last, i));
        out += next ? s.slice(i, i + path.headLen) + next.map((seg, k) => `.${showSeg(path.segs[k], seg.v)}`).join("") : s.slice(i, path.end);
        last = path.end;
        i = path.end;
        continue;
      }
    }
    if (onValue && (s[i] === "V" || s[i] === "v") && !(i > 0 && /[A-Za-z0-9_.]/.test(s[i - 1]))) {
      const m = /^value\s*\(\s*/i.exec(s.slice(i, i + 40));
      if (m) {
        const a1 = i + m[0].length;
        const e1 = s[a1] === '"' ? stringEnd(a1) : -1;
        const c1 = e1 > 0 ? /^\s*,/.exec(s.slice(e1, e1 + 40)) : null;
        if (c1) {
          // the middle argument runs to the next comma outside strings, brackets and parentheses
          const mid = e1 + c1[0].length;
          let k = mid;
          let depth = 0;
          while (k < s.length && !(depth === 0 && s[k] === ",")) {
            if (s[k] === '"') k = (stringEnd(k) < 0 ? s.length : stringEnd(k)) - 1;
            else if (s[k] === "(" || s[k] === "[") depth++;
            else if (s[k] === ")" || s[k] === "]") {
              if (depth === 0) break;
              depth--;
            }
            k++;
          }
          const a3 = /^,\s*/.exec(s.slice(k, k + 40));
          const s3 = a3 && s[k + a3[0].length] === '"' ? k + a3[0].length : -1;
          const e3 = s3 > 0 ? stringEnd(s3) : -1;
          const close = e3 > 0 ? /^\s*\)/.exec(s.slice(e3, e3 + 40)) : null;
          if (close) {
            const [nd, nc] = onValue(unq(s.slice(a1 + 1, e1 - 1)), unq(s.slice(s3 + 1, e3 - 1)));
            if (nd != null || nc != null) {
              out += onText(s.slice(last, a1));
              out += nd != null ? quoteText(nd) : s.slice(a1, e1);
              out += s.slice(e1, mid) + onText(s.slice(mid, k)) + s.slice(k, s3);
              out += nc != null ? quoteText(nc) : s.slice(s3, e3);
              last = e3;
              i = e3;
              continue;
            }
          }
        }
      }
    }
    i++;
  }
  return out + onText(s.slice(last));
}
/** Index of the column part of a reference of kind `kind` with `segs` that names a column of the database `own` says is this one; -1 when none. `isOwn(seg)` = does this database part name it. */
function columnSegIndex(kind, segs, isOwn) {
  if (kind === "column") return segs.length === 1 ? 0 : isOwn(segs[0]) ? 1 : -1;
  return segs.length === 3 && isOwn(segs[0]) ? 2 : -1;
}
const mapSeg = (segs, k, name) => segs.map((x, j) => (j === k ? { ...x, v: name } : x));
/**
 * A formula with every reference to column `oldName` of ITS OWN database changed to `newName` (matched ignoring case): [Old],
 * #self.Old, #self.[Old], PROP("Old"), #column.Old, and, when `db` (the database page) is given, #column.<db>.Old /
 * #row.<db>.<row>.Old. Strings and everything else are kept as written.
 */
export function renameColumnRefs(expr, oldName, newName, db = null) {
  const want = norm(oldName);
  const isOwn = (seg) => isDbSeg(db, seg);
  return rewritePaths(expr, (kind, segs) => {
    const k = columnSegIndex(kind, segs, isOwn);
    return k >= 0 && norm(segs[k].v) === want ? mapSeg(segs, k, newName) : null;
  }, (t) => rewriteFormulaRefs(t, { col: (ref) => (norm(ref) === want ? newName : null) }));
}
/**
 * A formula of ANOTHER database with the references to column `oldName` of database `target` (its page) changed to `newName`:
 * #column.<target>.Old, #row.<target>.<row>.Old and VALUE("<target>", key, "Old").
 */
export function renameDbColumnRefs(expr, target, oldName, newName) {
  const want = norm(oldName);
  const isTarget = (seg) => isDbSeg(target, seg);
  const isTargetText = (t) => isDbSeg(target, { v: t, br: true });
  return rewritePaths(expr, (kind, segs) => {
    const k = kind === "column" ? (segs.length === 2 && isTarget(segs[0]) ? 1 : -1) : segs.length === 3 && isTarget(segs[0]) ? 2 : -1;
    return k >= 0 && norm(segs[k].v) === want ? mapSeg(segs, k, newName) : null;
  }, (t) => t, (db, col) => [null, isTargetText(db) && norm(col) === want ? newName : null]);
}
/**
 * A formula with every reference to the database named `oldName` (#column.old.x, #row.old.r, VALUE("old", ...), ignoring case)
 * changed to `newName`. A bracketed [old] is a title first, so it follows only when `title` (the database's title) differs from it.
 */
export function renameDatabaseRefs(expr, oldName, newName, title = null) {
  const want = norm(oldName);
  const hasDb = (kind, segs) => (kind === "column" ? segs.length === 2 : segs.length >= 2) && norm(segs[0].v) === want && (!segs[0].br || norm(title ?? "") !== want);
  return rewritePaths(expr, (kind, segs) => (hasDb(kind, segs) ? mapSeg(segs, 0, newName) : null), (t) => t, (db) => [norm(db) === want && norm(title ?? "") !== want ? newName : null, null]);
}
/**
 * A formula with the database and column parts of #column / #row references and the strings of VALUE("db", key, "col")
 * changed by a name migration, each part resolved against the OLD names (so an exact match wins over one ignoring case).
 * `own` = the formula's database page; `resolveDb(seg)` -> the database page a database part names ({ v, br }), or null;
 * `dbTo(page, seg)` -> the new text for that part, or null to keep it; `colTo(page, text)` -> the new name of the column
 * of `page` that `text` names, or null. [x], #self.x, PROP and LOOKUP are columnNames.rewriteFormulaRefs' job.
 */
export function followNamePaths(expr, { own = null, resolveDb = () => null, dbTo = () => null, colTo = () => null } = {}) {
  const changedTo = (v, old) => (v != null && v !== old ? v : null);
  return rewritePaths(expr, (kind, segs) => {
    let next = null;
    const set = (k, v) => {
      if (changedTo(v, segs[k].v) != null) next = mapSeg(next ?? segs, k, v);
    };
    if (kind === "column" && segs.length === 1) {
      if (own) set(0, colTo(own, segs[0].v));
      return next;
    }
    if (segs.length < 2) return null;
    const db = resolveDb(segs[0]);
    if (!db) return null;
    set(0, dbTo(db, segs[0]));
    const k = kind === "column" ? 1 : segs.length === 3 ? 2 : -1;
    if (k > 0) set(k, colTo(db, segs[k].v));
    return next;
  }, (t) => t, (dbText, colText) => {
    const seg = { v: dbText, br: true };
    const db = resolveDb(seg);
    return db ? [changedTo(dbTo(db, seg), dbText), changedTo(colTo(db, colText), colText)] : [null, null];
  });
}

// ---------- inline formulas ({{= expr}}): evaluated without a row ----------
/**
 * The lookups an expression makes with literal arguments, so a caller can load the data first:
 * { ok, error?, values: [[db, key, col]], presets: [[name, key|null]], nonLiteral: boolean, dbRefs: [{ v, br }] }
 * (dbRefs = the databases named by #column.<db>.<col> / #row.<db>.<row> references: a bare name or a bracketed title).
 */
export function formulaRefs(src) {
  const p = check(src);
  if (!p.ok) return { ok: false, error: p.error, values: [], presets: [], nonLiteral: false, dbRefs: [] };
  const out = { ok: true, values: [], presets: [], nonLiteral: false, dbRefs: formulaDbRefsOfAst(p.ast) };
  const walkAst = (n) => {
    if (!n || typeof n !== "object") return;
    if (n.k === "call" && ((n.name === "VALUE" && n.args.length === 3) || n.name === "PRESET")) {
      if (n.args.every((a) => a.k === "str")) {
        const v = n.args.map((a) => a.v);
        if (n.name === "VALUE") out.values.push(v);
        else out.presets.push([v[0], v[1] ?? null]);
      } else out.nonLiteral = true;
    }
    for (const x of [n.a, n.b]) walkAst(x);
    for (const a of n.args ?? []) walkAst(a);
  };
  walkAst(p.ast);
  return out;
}
/**
 * Evaluate an expression with no row. env: { constant(name), value(db, key, col), preset(name, key) }, each synchronous
 * (throw `lookupError("#N/A", "detail")` for a missing item). Returns { ok, value, error, detail }: an error is a code
 * such as "#NAME?" with `detail` giving the message ("#NAME? foundedyear").
 */
export function evalExpression(src, env = {}) {
  const p = check(src);
  if (!p.ok) return { ok: false, value: "#ERROR!", error: "#ERROR!", detail: p.error };
  const ctx = {
    get: (name) => { throw err("#REF!", `[${name}] needs a database row`); },
    all: (name) => { throw err("#REF!", `[${name}] needs a database row`); },
    row: 1,
    rows: 1,
    memo: null,
    constant: env.constant,
    lookup: env.value,
    preset: env.preset
  };
  if (env.databases) {
    const refs = makeRefs({ columns: [], rows: [], databases: env.databases });
    ctx.column = refs.column;
    ctx.rowRef = refs.row;
    ctx.lookup ??= refs.lookup;
  }
  try {
    let v = withWork(() => evalNode(p.ast, ctx));
    if (Array.isArray(v)) v = v.length === 1 ? v[0] : toStr(v);
    if (v !== null && typeof v === "object") v = toStr(v);
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return { ok: false, value: "#NUM!", error: "#NUM!", detail: "#NUM!" };
      v = Number(v.toPrecision(12));
    }
    if (typeof v === "string" && isErrorValue(v)) return { ok: false, value: v, error: v, detail: v };
    return { ok: true, value: v === void 0 ? null : v };
  } catch (e) {
    if (e instanceof FormulaError) return { ok: false, value: e.code, error: e.code, detail: e.message };
    return { ok: false, value: "#ERROR!", error: "#ERROR!", detail: "#ERROR!" };
  }
}
/** An error for env lookup callbacks to throw: code is one of the "#..." codes. */
export const lookupError = (code, detail) => err(code, detail);

// Trigonometry and friends (numbers in radians; RADIANS / DEGREES convert). NaN results are #NUM!.
const trigArg = (v) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "boolean" ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw lookupError("#VALUE!");
  return n;
};
const trigUnit = (fn) => (v) => {
  const r = fn(trigArg(v));
  if (Number.isNaN(r)) throw lookupError("#NUM!");
  return r;
};
const TRIG = {
  SIN: trigUnit(Math.sin), COS: trigUnit(Math.cos), TAN: trigUnit(Math.tan), ASIN: trigUnit(Math.asin), ACOS: trigUnit(Math.acos), ATAN: trigUnit(Math.atan),
  SINH: trigUnit(Math.sinh), COSH: trigUnit(Math.cosh), TANH: trigUnit(Math.tanh), CBRT: trigUnit(Math.cbrt),
  RADIANS: trigUnit((d) => d * Math.PI / 180), DEGREES: trigUnit((r) => r * 180 / Math.PI),
  ATAN2: (y, x) => Math.atan2(trigArg(y), trigArg(x))
};
for (const [name, fn] of Object.entries(TRIG)) if (!Object.hasOwn(FUNCTIONS, name)) FUNCTIONS[name] = fn;

// ---------- row-local formulas (incremental recompute) ----------
const OTHER_ROWS = new Set(["ALL", "ROW", "ROWS", "VALUE", "PRESET"]); // calls that read other rows, the row number or other databases' rows
/**
 * True when the formula's value for a row depends only on that row's own cells (and on constants / other databases through
 * LOOKUP, which an edit here never changes): no ALL(), ROW(), ROWS(), VALUE(...), #column or #row references. An unparsable
 * formula counts as local (it is "#ERROR!" for every row). With `allowSelf` the formula is a rollup's.
 */
export function isRowLocalFormula(src, { allowSelf = false } = {}) {
  const p = check(src ?? "", allowSelf ? { allowSelf: true } : { allowRow: true });
  if (!p.ok) return true;
  let local = true;
  walk(p.ast, (n) => {
    if (n.k === "column" || n.k === "row" || (n.k === "call" && OTHER_ROWS.has(String(n.name).toUpperCase()))) local = false;
  });
  return local;
}
