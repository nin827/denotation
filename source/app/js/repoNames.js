// Repository names and labels, and the repository home page settings. Pure (Node imports it through the MCP server).
//
// A repository (a page with type "repo") keeps `title` as its LABEL: free text shown everywhere in the app (sidebar,
// repository picker, cards, graph). Its NAME is an identifier, like a column name (columnNames.js): lowercase ASCII
// letters, digits and "_", not starting with a digit, at most 64 characters, unique among repositories ignoring case. Lookups by
// text (the MCP server) try the name first, then the label. Renaming the label never changes the name.
//
// Older repositories have no name. migrateRepoNames() gives every repository without a valid, unique name one derived
// from its label (snake_case, deduped with _2, _3 ...), deterministically (oldest repository first), so every device and
// the MCP server produce the same names; valid names are kept. Names of the older rule with capital letters are
// lowercased (deduped), and an empty label becomes the old name.
//
// `repo.home = { contents: "cards" | "list" | "hidden", position: "below" | "above" }` says how the repository home page
// shows its Contents section (the pages and databases in it) relative to its blocks. Absent = cards, below.
import { NAME_MAX, NAME_RE, LEGACY_NAME_RE, uniqueName, planNames, isLegacyName } from "./columnNames.js";

export { NAME_MAX };
export const REPO_LABEL_MAX = 200;
export const REPO_NAME_RULE = "Lowercase letters (a–z), digits and _ only, not starting with a digit, at most 64 characters";

const lower = (s) => String(s ?? "").trim().toLowerCase();
const isRepo = (p) => !!p && typeof p === "object" && p.type === "repo";
/** Is `name` a well-formed repository name (shape only)? */
export const isRepoName = (name) => typeof name === "string" && name.length <= NAME_MAX && NAME_RE.test(name);
/** What a repository is shown as: its label (title). */
export const repoLabel = (repo) => String(repo?.title ?? "").trim() || "Untitled";

/**
 * Label to a repository name: accents stripped, other non-ASCII dropped, lower case, every run of other characters one
 * "_", no "_" at either end, "r_" before a leading digit, at most 64 characters. Empty -> "repository".
 */
export function toRepoName(label) {
  let s = String(label ?? "").normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase();
  s = s.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (/^[0-9]/.test(s)) s = `r_${s}`;
  s = s.slice(0, NAME_MAX).replace(/_+$/, "");
  return s || "repository";
}
/** Repositories in a deterministic order: oldest first, then by id. */
const ordered = (pages) => (Array.isArray(pages) ? pages.filter(isRepo) : []).slice().sort((a, b) => ((a.createdAt ?? 0) - (b.createdAt ?? 0)) || String(a.id).localeCompare(String(b.id)));
/** Lower-case names of every repository except `selfId`. */
const takenNames = (pages, selfId = null) => new Set(ordered(pages).filter((p) => p.id !== selfId && typeof p.name === "string").map((p) => p.name.toLowerCase()));
/** A fresh, unused name for a new repository with this label. */
export const newRepoName = (label, pages) => uniqueName(toRepoName(label), takenNames(pages));

/** Why `name` cannot name a repository among `pages` (excluding the repository `selfId`), or null when it can. */
export function repoNameProblem(name, pages = [], selfId = null) {
  if (typeof name !== "string" || !name.trim()) return "Name is required";
  if (name.length > NAME_MAX) return `Name is too long (${NAME_MAX} characters at most)`;
  if (/^[0-9]/.test(name)) return "Name cannot start with a digit";
  if (!LEGACY_NAME_RE.test(name)) return `Not a valid name: ${REPO_NAME_RULE} (no spaces). Put display text in the label`;
  const clash = ordered(pages).find((p) => p.id !== selfId && typeof p.name === "string" && p.name.toLowerCase() === name.toLowerCase());
  if (clash) return `Another repository is already named "${clash.name}" (names are unique, ignoring case)`;
  if (!NAME_RE.test(name)) return `Name "${name}" has capital letters: ${REPO_NAME_RULE}`;
  return null;
}
/** Why `label` is not a valid repository label, or null. Empty is fine (shown as Untitled). */
export function repoLabelProblem(label) {
  if (label == null) return null;
  if (typeof label !== "string") return "The label must be text";
  if (label.length > REPO_LABEL_MAX) return `The label is too long (${REPO_LABEL_MAX} characters at most)`;
  return null;
}

/**
 * Map(repoId -> new name) for every repository whose name is missing, invalid, has capital letters or repeats an older
 * one (ignoring case). Capital letters are lowercased (columnNames.planNames: valid names reserved first, then lowercased
 * ones, then names derived from the label).
 */
export function planRepoNames(pages) {
  const list = ordered(pages);
  const plan = planNames(list, (p) => p.name, (p) => toRepoName(p.title));
  return new Map([...plan].map(([i, name]) => [list[i].id, name]));
}
/** Does any repository of the list need a name? (Cheap check for every read.) */
export const repoNamesPending = (pages) => {
  if (!Array.isArray(pages)) return false;
  const seen = new Set();
  for (const p of pages) {
    if (!isRepo(p)) continue;
    if (!isRepoName(p.name)) return true;
    const k = p.name.toLowerCase();
    if (seen.has(k)) return true;
    seen.add(k);
  }
  return false;
};
/** Copies of the repositories that get a (new) name; the input is not changed. */
export function migrateRepoNames(pages) {
  const plan = planRepoNames(pages);
  if (!plan.size) return [];
  return (pages ?? []).filter((p) => isRepo(p) && plan.has(p.id)).map((p) => {
    const out = { ...p, name: plan.get(p.id) };
    if (isLegacyName(p.name) && !String(p.title ?? "").trim()) out.title = p.name; // the label shown stays the same
    return out;
  });
}
/** The page list with migrateRepoNames applied (unchanged pages kept as they are), for readers that do not save. */
export function withRepoNames(pages) {
  const changed = migrateRepoNames(pages);
  if (!changed.length) return pages;
  const next = new Map(changed.map((p) => [p.id, p]));
  return pages.map((p) => next.get(p?.id) ?? p);
}
/**
 * The repository a piece of text refers to: an id, then a name (exact, then ignoring case), then a label (ignoring
 * case). `pages` is the list to search (callers pass only what may be seen). Null when none.
 */
export function findRepoByRef(pages, ref) {
  const list = ordered(pages);
  if (typeof ref !== "string" || !ref.trim()) return null;
  const r = ref.trim();
  return list.find((p) => p.id === r) ??
    list.find((p) => p.name === r) ??
    list.find((p) => typeof p.name === "string" && p.name.toLowerCase() === r.toLowerCase()) ??
    list.find((p) => lower(p.title) === r.toLowerCase()) ?? null;
}

// ---------- home page settings ----------

const HOME_CONTENTS = ["cards", "list", "hidden"];
const HOME_POSITIONS = ["below", "above"];
export const HOME_DEFAULT = Object.freeze({ contents: "cards", position: "below" });
/** The home settings of a repository, cleaned (unknown or missing values -> defaults). */
export function repoHomeOf(repo) {
  const h = repo?.home && typeof repo.home === "object" && !Array.isArray(repo.home) ? repo.home : {};
  return {
    contents: HOME_CONTENTS.includes(h.contents) ? h.contents : HOME_DEFAULT.contents,
    position: HOME_POSITIONS.includes(h.position) ? h.position : HOME_DEFAULT.position
  };
}
/** What to store as `repo.home` for these settings: only the non-default keys, or null (remove the field) when none. */
export function cleanRepoHome(home) {
  const c = repoHomeOf({ home });
  const out = {};
  if (c.contents !== HOME_DEFAULT.contents) out.contents = c.contents;
  if (c.position !== HOME_DEFAULT.position) out.position = c.position;
  return Object.keys(out).length ? out : null;
}
/** Apply a change to a repository's home settings in place (removes `home` when back to the defaults). */
export function setRepoHome(repo, patch) {
  const next = cleanRepoHome({ ...repoHomeOf(repo), ...patch });
  if (next) repo.home = next;
  else delete repo.home;
  return repoHomeOf(repo);
}
