// Page property names and labels (ticket 035): js/propNames.js, and the label fallbacks in autoCallouts / links / graph.
import test from "node:test";
import assert from "node:assert/strict";
import {
  toPropName, isPropName, propNameProblem, PROP_NAME_RULE, propMatches, findProp, planPropNames,
  propNamesPending, migratePropNames, withPropNames, followPropRenames
} from "../../source/app/js/propNames.js";
import { effectiveProps, appliesTo, setValue } from "../../source/app/js/repoProps.js";
import { newProp, duplicatePropIds } from "../../source/app/js/pageProps.js";
import { propMap, matchingCallouts, ruleMatches } from "../../source/app/js/autoCallouts.js";
import { groupRuleHolders } from "../../source/app/js/groups.js";
import { findRepo } from "../../source/app/js/constants.js";
import { isColumnName, toColumnName } from "../../source/app/js/columnNames.js";
import { propValues } from "../../source/app/js/graph/workspaceLinks.js";
import { parseWikiSyntax, makeTitleResolver } from "../../source/app/js/links.js";

test("toPropName: lower-case identifiers, idempotent, fallbacks", () => {
  assert.equal(toPropName("Due date"), "due_date");
  assert.equal(toPropName("  Owner  "), "owner");
  assert.equal(toPropName("Status"), "status");
  assert.equal(toPropName("Ünïcode name"), "unicode_name");
  assert.equal(toPropName("2nd reviewer"), "p_2nd_reviewer");
  assert.equal(toPropName("Done?"), "done");
  // no letter or digit left: a stable code of the text (the same old name converts the same way on every page)
  assert.match(toPropName("日付", 2), /^prop_[0-9a-z]+$/);
  assert.equal(toPropName("日付", 2), toPropName(" 日付 ", 7));
  assert.notEqual(toPropName("日付"), toPropName("名前"));
  assert.equal(toPropName("", 4), "prop_5");
  assert.equal(toPropName(null), "prop_1");
  assert.equal(toPropName("a".repeat(100)).length, 64);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const chars = "aB Z_9-é日?.  x";
  for (let i = 0; i < 500; i++) {
    const s = Array.from({ length: Math.floor(rnd() * 20) }, () => chars[Math.floor(rnd() * chars.length)]).join("");
    const n = toPropName(s, i);
    assert.ok(isPropName(n), `${JSON.stringify(s)} -> ${n}`);
    assert.equal(toPropName(n, i), n, "idempotent");
  }
});

test("propNameProblem: rule, case, uniqueness (ignoring case, self excluded)", () => {
  const list = [{ id: "a", name: "status" }, { id: "b", name: "due_date" }];
  assert.equal(propNameProblem("owner", list), null);
  assert.equal(propNameProblem("status", list, "a"), null, "itself");
  assert.match(propNameProblem("status", list), /already named "status"/);
  assert.match(propNameProblem("", list), /required/);
  assert.match(propNameProblem("2x", list), /digit/);
  assert.match(propNameProblem("Owner", list), /lowercase/);
  assert.match(propNameProblem("due date", list), /not valid/);
  assert.match(propNameProblem("x".repeat(65), list), /too long/);
  assert.match(PROP_NAME_RULE, /Lowercase letters/);
});

test("propMatches / findProp: name, then label, then converted text", () => {
  const ps = [{ id: "1", name: "due_date", label: "Due date" }, { id: "2", name: "status" }, { id: "3", name: "x", label: "Status" }];
  assert.ok(propMatches(ps[0], "due_date"));
  assert.ok(propMatches(ps[0], "DUE DATE"));
  assert.ok(propMatches(ps[0], "Due-date"), "converted text");
  assert.ok(!propMatches(ps[0], "date"));
  assert.equal(findProp(ps, "Status").id, "2", "a name wins over a label");
  assert.equal(findProp(ps, "due date").id, "1");
  assert.equal(findProp(ps, "nothing"), null);
});

test("newProp: a free-text name becomes a valid name with the text as label", () => {
  const p = newProp("Due date", "date");
  assert.equal(p.name, "due_date");
  assert.equal(p.label, "Due date");
  assert.equal(newProp("status").label, undefined);
});

test("planPropNames reserves valid names first", () => {
  const plan = planPropNames([{ name: "Status" }, { name: "status" }, { name: "status" }, { name: "x", repo: true }], (p) => p.repo);
  assert.deepEqual([...plan], [[0, "status_2"], [2, "status_3"]]);
});

test("migration: locals per page, definitions per repo, entries copy the definition, label keeps the old text", () => {
  const repo = { id: "r", type: "repo", title: "R", createdAt: 1, updatedAt: 5, pageProps: [{ id: "d1", name: "Due date", type: "date", scope: "repo" }, { id: "d2", name: "Owner", label: "Responsible", type: "text", scope: "linked" }] };
  const a = { id: "a", type: "doc", parentId: "r", title: "A", createdAt: 2, updatedAt: 9, props: [
    { id: "l1", name: "Due date", type: "date", value: "2030-01-01" }, { id: "d2", name: "Owner", type: "text", value: "Zed", repo: true }, { id: "l2", name: "due_date", type: "text", value: "x" }
  ], autoCallouts: [{ id: "c1", when: { prop: "Owner", op: "is", value: "Zed" }, preset: "info", text: "" }] };
  const before = JSON.stringify([repo, a]);
  const out = migratePropNames([repo, a]);
  assert.equal(JSON.stringify([repo, a]), before, "input not changed");
  assert.deepEqual(out.map((p) => p.id), ["a", "r"], "repositories last");
  const [a2, r2] = out;
  assert.deepEqual(r2.pageProps.map((d) => [d.name, d.label]), [["due_date", "Due date"], ["owner", "Responsible"]]);
  // l1 is the page's value of the Global "Due date" (same name and type): it takes the definition's new name first
  assert.deepEqual(a2.props.map((p) => [p.id, p.name, p.label ?? null, p.value]), [["l1", "due_date", "Due date", "2030-01-01"], ["d2", "owner", "Responsible", "Zed"], ["l2", "due_date_2", "due_date", "x"]]);
  assert.deepEqual(effectiveProps(a2, r2).map((p) => [p.id, p.name, p.value]), [["d1", "due_date", "2030-01-01"], ["d2", "owner", "Zed"], ["l2", "due_date_2", "x"]]);
  assert.equal(a2.updatedAt, 9);
  assert.equal(r2.updatedAt, 5);
  assert.equal(a2.autoCallouts[0].when.prop, "owner", "rule follows (one answer in the repository)");
  assert.deepEqual(migratePropNames(withPropNames([repo, a])), []);
  assert.equal(propNamesPending(withPropNames([repo, a])), false);
});

test("migration: a local and a Global property with the same old name get the same name (adoptLocals still pairs them)", () => {
  const repo = { id: "r", type: "repo", title: "R", pageProps: [{ id: "d1", name: "Due date", type: "date", scope: "repo" }] };
  const a = { id: "a", type: "doc", parentId: "r", title: "A", props: [{ id: "l1", name: "Due date", type: "date", value: "2030-01-01" }] };
  const after = withPropNames([repo, a]);
  const eff = effectiveProps(after[1], after[0]);
  assert.deepEqual(eff.map((p) => [p.id, p.name, p.value]), [["d1", "due_date", "2030-01-01"]], "the local is the page's value of the Global property");
  assert.equal(after[0].pageProps[0].name, "due_date");
  assert.equal(after[1].props[0].name, "due_date");
});

test("followPropRenames: page and repo scope, rules follow only when nothing else answers to the old name", () => {
  const repo = { id: "r", type: "repo", title: "R", pageProps: [{ id: "d1", name: "owner", type: "text", scope: "repo" }],
    groups: [{ id: "g1", name: "G", autoCallouts: [{ id: "c3", when: { prop: "owner", op: "empty", value: "" }, preset: "info", text: "" }] }],
    graphRules: [{ when: [{ prop: "state", op: "is", value: "x" }], color: "red" }] };
  const a = { id: "a", type: "doc", parentId: "r", title: "A", props: [{ id: "l1", name: "state", type: "text", value: "x" }, { id: "d1", name: "owner", type: "text", value: "Zed", repo: true }],
    autoCallouts: [{ id: "c1", when: { prop: "State", op: "is", value: "x" }, preset: "info", text: "" }] };
  const b = { id: "b", type: "doc", parentId: "r", title: "B", props: [{ id: "l2", name: "state", type: "text", value: "y" }] };
  // a's "state" renamed: b still has one, so rules stay
  let out = followPropRenames([repo, a, b], [{ scope: "page", pageId: "a", from: "state", to: "phase" }]);
  assert.deepEqual(out.map((p) => p.id), ["a"]);
  assert.equal(out[0].props[0].name, "phase");
  assert.equal(out[0].autoCallouts[0].when.prop, "State");
  // both renamed (a mass rename): rules and graph rules follow
  out = followPropRenames([repo, a, b], [{ scope: "page", pageId: "a", from: "state", to: "phase" }, { scope: "page", pageId: "b", from: "state", to: "phase" }]);
  const byId = new Map(out.map((p) => [p.id, p]));
  assert.equal(byId.get("a").autoCallouts[0].when.prop, "phase");
  assert.equal(byId.get("r").graphRules[0].when[0].prop, "phase");
  assert.equal(out.at(-1).id, "r", "repository last");
  // a Global definition: entries' name copies and group rules follow
  out = followPropRenames([repo, a, b], [{ scope: "repo", repoId: "r", from: "owner", to: "lead" }]);
  const m = new Map(out.map((p) => [p.id, p]));
  assert.equal(m.get("r").pageProps[0].name, "lead");
  assert.equal(m.get("a").props[1].name, "lead");
  assert.equal(m.get("r").groups[0].autoCallouts[0].when.prop, "lead");
  assert.equal(repo.pageProps[0].name, "owner", "input not changed");
});

test("label fallbacks: callout property map, graph node props, typed @#page references", () => {
  const props = [{ id: "1", name: "due_date", label: "Due date", type: "date", value: "2030-01-01" }, { id: "2", name: "status", type: "text", value: "Open" }, { id: "3", name: "x", label: "status", type: "text", value: "no" }];
  const m = propMap(props);
  assert.equal(m.get("due date").value, "2030-01-01");
  assert.equal(m.get("status").value, "Open", "a label never overrides a name");
  assert.ok(ruleMatches({ when: { prop: "Due date", op: "not empty", value: "" } }, m));
  const g = propValues(props).props;
  assert.equal(g["Due date"], "2030-01-01");
  assert.equal(g.status, "Open");
  const doc = { id: "pg-1", type: "doc", title: "Notes", blocks: [], props: [{ id: "p-1", name: "due_date", label: "Due date", type: "date", value: "2030-01-02" }] };
  const pages = [doc];
  const p = (t) => parseWikiSyntax(t, makeTitleResolver(pages), { self: doc, pages }).text;
  assert.equal(p("@#page.#self.Due date."), "{{pref:pg-1|p-1}}.");
  assert.equal(p("@#page.#self.due_date."), "{{pref:pg-1|p-1}}.");
  // setValue copies the definition's label onto the page's entry
  const page = { id: "q", type: "doc" };
  setValue(page, { id: "d", name: "due_date", label: "Due date", type: "date" }, "2030-01-01");
  assert.equal(page.props[0].label, "Due date");
});

// ---------- seeded fuzz ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// stored names are trimmed (cleanProp); rules may carry spaces (cleanRules trims them)
const POOL = ["Status", "status", "Due date", "due_date", "Priority", "Tags", "Ünïcode name", "日付", "  Owner  ", "2nd reviewer", "x", "a b c", "Done?", "Score"];
const TYPES = ["text", "number", "date", "select", "multi", "checkbox"];
const OPS = ["is", "is not", "empty", "not empty", "contains"];
function world(seed) {
  const r = rng(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const valueFor = (type) => ({ text: pick(["a", "b", "Open", ""]), number: pick([1, 2, null]), date: pick(["2030-01-01", null]), select: pick(["a", "b", null]), multi: pick([["a"], ["a", "b"], []]), checkbox: r() < 0.5 })[type];
  const rule = (i) => ({ id: `c${seed}-${i}`, when: { prop: pick(POOL), op: pick(OPS), value: pick(["a", "Open", "1", "yes"]) }, preset: "info", text: "" });
  const rules = (n) => Array.from({ length: n }, (_, i) => rule(`${n}${i}${Math.floor(r() * 1e6)}`));
  const pages = [];
  const nRepos = 1 + Math.floor(r() * 2);
  for (let k = 0; k < nRepos; k++) {
    const defs = Array.from({ length: Math.floor(r() * 4) }, (_, i) => ({ id: `d${k}-${i}`, name: pick(POOL).trim(), type: pick(TYPES), options: ["a", "b"], scope: r() < 0.7 ? "repo" : "linked", ...(r() < 0.2 ? { label: "Shown" } : {}) }));
    const repo = { id: `r${k}`, type: "repo", title: `Repo ${k}`, createdAt: k, updatedAt: 100 + k, pageProps: defs,
      groups: [{ id: `g${k}`, name: "G", autoCallouts: rules(Math.floor(r() * 3)) }],
      graphRules: [{ when: [{ prop: pick(POOL), op: "is", value: "a" }], color: "red" }],
      ...(k === 1 && r() < 0.3 ? { trashedAt: 5 } : {}) };
    pages.push(repo);
  }
  const nPages = 3 + Math.floor(r() * 8);
  for (let i = 0; i < nPages; i++) {
    const parent = r() < 0.15 ? null : pick(pages.filter((p) => p.type !== "database"));
    const repo = pages.find((p) => p.type === "repo" && p.id === (parent ? findRepo(pages, parent.id)?.id ?? parent.id : ""));
    const kind = r() < 0.15 ? "database" : "doc";
    const props = [];
    for (let j = Math.floor(r() * 5); j > 0; j--) {
      const type = pick(TYPES);
      props.push({ id: `p${seed}-${i}-${j}`, name: pick(POOL).trim(), type, options: ["a", "b"], value: valueFor(type), ...(r() < 0.1 ? { label: "Shown" } : {}) });
    }
    for (const d of repo?.pageProps ?? []) if (r() < 0.4) props.push({ id: d.id, name: d.name, type: d.type, options: d.options, value: valueFor(d.type), repo: true });
    if (r() < 0.1) props.push({ id: `orphan${i}`, name: pick(POOL).trim(), type: "text", value: "o", repo: true });
    const page = { id: `pg${i}`, type: kind, title: `Page ${i}`, parentId: parent?.id ?? null, createdAt: 10 + i, updatedAt: 1000 + i, props,
      ...(r() < 0.5 ? { autoCallouts: rules(1 + Math.floor(r() * 3)) } : {}), ...(repo && r() < 0.4 ? { groups: [repo.groups[0].id] } : {}) };
    if (kind === "database") page.columns = [{ id: "t", name: "name", type: "text" }, { id: "s", name: pick(POOL).trim(), type: "text" }];
    pages.push(page);
  }
  return pages;
}
const chainOf = (pages, page) => {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const out = [];
  for (let p = page, n = 0; p && n < 100; p = byId.get(p.parentId), n++) out.push(p);
  return out;
};
/** The entry a rule's property text finds in a property map (as ruleMatches looks it up), or undefined. */
const lookup = (m, prop) => {
  const raw = String(prop).trim();
  return m.get(raw.toLowerCase()) ?? (isColumnName(raw) ? undefined : m.get(toColumnName(raw))) ?? (isPropName(raw) ? undefined : m.get(toPropName(raw)));
};
const rulesOf = (pages, page) => {
  const chain = chainOf(pages, page);
  return [...chain, ...groupRuleHolders(chain)].flatMap((h) => (Array.isArray(h.autoCallouts) ? h.autoCallouts : []));
};
const mapOf = (pages, page) => propMap(effectiveProps(page, findRepo(pages, page.id)), { title: page.title });
const calloutIds = (pages, page) => {
  const repo = findRepo(pages, page.id);
  const props = propMap(effectiveProps(page, repo), { title: page.title });
  const chain = chainOf(pages, page);
  return matchingCallouts(chain, props, { today: Date.UTC(2031, 0, 1) }, groupRuleHolders(chain)).map((x) => x.rule.id);
};
/** Two properties whose names are the same ignoring case, or (`converted`) convert to the same name ("Due date" / "due_date"). */
const nameClash = (list, converted = false) => {
  const seen = new Set();
  for (const p of list) {
    const t = String(p.name).trim();
    const k = converted ? (isPropName(t.toLowerCase()) ? t.toLowerCase() : toPropName(t)) : t.toLowerCase();
    if (seen.has(k)) return true;
    seen.add(k);
  }
  return false;
};

test("seeded fuzz: migratePropNames keeps values, labels, shared links and callouts; idempotent; updatedAt untouched", () => {
  let compared = 0;
  let matched = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const pages = world(seed);
    const frozen = JSON.stringify(pages);
    const changed = migratePropNames(pages);
    assert.equal(JSON.stringify(pages), frozen, `seed ${seed}: input not changed`);
    const after = withPropNames(pages);
    const byId = new Map(changed.map((p) => [p.id, p]));
    assert.deepEqual(after, pages.map((p) => byId.get(p.id) ?? p), `seed ${seed}: withPropNames = migrate result`);
    for (const p of pages) if (!byId.has(p.id)) assert.equal(after.find((x) => x.id === p.id), p, "unchanged pages kept as they are");
    for (const c of changed) assert.equal(c.updatedAt, pages.find((p) => p.id === c.id).updatedAt, `seed ${seed}: updatedAt kept`);
    // all names valid; locals unique per page, definitions unique per repository
    for (const p of after) {
      const locals = (p.props ?? []).filter((e) => !e.repo);
      for (const e of p.props ?? []) assert.ok(isPropName(e.name), `seed ${seed}: ${e.name}`);
      assert.equal(new Set(locals.map((e) => e.name)).size, locals.length, `seed ${seed}: locals unique`);
      if (p.type === "repo") {
        for (const d of p.pageProps ?? []) assert.ok(isPropName(d.name));
        assert.equal(new Set((p.pageProps ?? []).map((d) => d.name)).size, (p.pageProps ?? []).length, `seed ${seed}: definitions unique`);
      }
    }
    // values and types by id; labels hold the old text (or the label set before)
    for (const p of pages) {
      const q = after.find((x) => x.id === p.id);
      const pairs = [...(p.props ?? []).map((e, i) => [e, q.props[i]]), ...(p.type === "repo" ? (p.pageProps ?? []).map((d, i) => [d, q.pageProps[i]]) : [])];
      for (const [was, now] of pairs) {
        assert.equal(now.id, was.id);
        assert.deepEqual(now.value, was.value);
        assert.equal(now.type, was.type);
        if (now.name !== was.name && !(was.repo && p.type !== "repo")) {
          assert.equal(now.label ?? now.name, was.label ?? was.name.trim(), `seed ${seed}: label keeps "${was.name}"`);
        }
      }
    }
    // shared entries still match their definitions by id and name
    for (const p of after) {
      const repo = findRepo(after, p.id);
      if (!appliesTo(p) || !repo) continue;
      const defs = new Map((repo.pageProps ?? []).map((d) => [d.id, d]));
      for (const e of p.props ?? []) if (e.repo && defs.has(e.id)) assert.equal(e.name, defs.get(e.id).name, `seed ${seed}: entry name`);
      const was = effectiveProps(pages.find((x) => x.id === p.id), findRepo(pages, p.id));
      const now = effectiveProps(p, repo);
      // same properties and values by id; except that a local whose converted name now equals a Global definition's
      // (same type) becomes that page's value of it (adoptLocals), so its value shows on the definition instead
      const wasById = new Map(was.map((x) => [x.id, x]));
      const nowIds = new Set(now.map((x) => x.id));
      const adopted = was.filter((w) => !nowIds.has(w.id));
      for (const x of now) {
        const w = wasById.get(x.id);
        assert.ok(w, `seed ${seed}: ${x.id} was there before`);
        const takenOver = x.repoWide && adopted.some((a) => a.type === x.type && a.name.toLowerCase() !== w.name.toLowerCase() && toPropName(a.name) === x.name.toLowerCase());
        if (!takenOver) assert.deepEqual(x.value, w.value, `seed ${seed}: value of ${x.id}`);
      }
      for (const a of adopted) {
        assert.ok(!a.repoWide, `seed ${seed}: only locals are adopted`);
        assert.ok(now.some((x) => x.repoWide && x.type === a.type && x.name === (isPropName(a.name) ? a.name : toPropName(a.name)) && JSON.stringify(x.value) === JSON.stringify(a.value)), `seed ${seed}: ${a.id} adopted with its value`);
      }
    }
    // callouts fire for the same pages. Pages whose properties already shared a name (ignoring case) before or after
    // are left out: two "Status" / "status" props collided on one key before (last wins), and are told apart after;
    // so are pages whose names convert to the same name ("Due date" and "due_date"): a rule naming the old text may
    // then find the other one through the converted-name fallback (inherent to the conversion).
    for (const p of pages) {
      if (p.type !== "doc") continue;
      const repoB = findRepo(pages, p.id);
      const q = after.find((x) => x.id === p.id);
      // a rule that found no property before and finds one now (it names the converted name, e.g. "due_date" for a
      // "Due date" property) is also left out: the conversion makes it match, which is what it asked for
      const mb = mapOf(pages, p);
      const ma = mapOf(after, q);
      const ra = rulesOf(after, q);
      if (rulesOf(pages, p).some((r, i) => r?.when && !lookup(mb, r.when.prop) && ra[i]?.when && lookup(ma, ra[i].when.prop))) continue;
      if (nameClash(effectiveProps(p, repoB), true) || nameClash(effectiveProps(q, findRepo(after, p.id))) || duplicatePropIds(effectiveProps(p, repoB)).size) continue;
      const ids = calloutIds(pages, p);
      assert.deepEqual(calloutIds(after, q), ids, `seed ${seed}: callouts of ${p.id}`);
      compared++;
      if (ids.length) matched++;
    }
    // idempotent
    assert.equal(propNamesPending(after), false, `seed ${seed}: nothing pending after`);
    assert.deepEqual(migratePropNames(after), [], `seed ${seed}: second run changes nothing`);
  }
  assert.ok(compared > 500 && matched > 150, `enough pages checked (${compared}, ${matched} with callouts)`);
});
