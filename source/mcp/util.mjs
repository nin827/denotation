// Shared helpers for the Denotation MCP tools: tool errors and argument checks. Node built-ins only.
import { ID_RE } from "./folder-store.mjs";

export class ToolError extends Error {}
export const fail = (msg) => {
  throw new ToolError(msg);
};
export const TITLE_MAX = 500;
export const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
export const json = (v) => JSON.stringify(v, null, 2);

export const str = (args, key, { required = false, max = TITLE_MAX } = {}) => {
  const v = args?.[key];
  if (v == null) {
    if (required) fail(`Missing "${key}".`);
    return undefined;
  }
  if (typeof v !== "string") fail(`"${key}" must be a string.`);
  if (v.length > max) fail(`"${key}" is too long (max ${max} characters).`);
  return v;
};
export const id = (args, key, opts = {}) => {
  const v = str(args, key, { ...opts, max: 100 });
  if (v !== undefined && !ID_RE.test(v)) fail(`"${key}" is not a valid Denotation id.`);
  return v;
};
export const int = (args, key, def, lo, hi) => {
  const v = args?.[key];
  if (v == null) return def;
  if (!Number.isInteger(v) || v < lo || v > hi) fail(`"${key}" must be a whole number from ${lo} to ${hi}.`);
  return v;
};
export const bool = (args, key) => {
  const v = args?.[key];
  if (v == null) return false;
  if (typeof v !== "boolean") fail(`"${key}" must be true or false.`);
  return v;
};
export const oneOf = (args, key, list, def) => {
  const v = args?.[key];
  if (v == null) return def;
  if (typeof v !== "string" || !list.includes(v)) fail(`"${key}" must be one of ${list.join(", ")}.`);
  return v;
};
/** A list of ids (1..max). */
export const idList = (args, key, max = 1000) => {
  const v = args?.[key];
  if (v == null) return undefined;
  if (!Array.isArray(v) || !v.length || v.length > max) fail(`"${key}" must be a list of 1 to ${max} ids.`);
  for (const x of v) if (typeof x !== "string" || !ID_RE.test(x)) fail(`"${key}" holds an invalid Denotation id.`);
  return [...new Set(v)];
};
