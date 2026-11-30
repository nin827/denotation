import test from "node:test";
import assert from "node:assert/strict";
import { cleanProp, remapPropOptions, convertProp } from "../../source/app/js/pageProps.js";
import { optionEdit } from "../../source/app/js/choice.js";
import {
  effectiveProps, repoDefs, setDefs, setValue, markRepoWide, unmarkRepoWide, editDef, removeDef, moveDef,
  adoptLocals, cleanOwn, duplicateProps, copyPropTo, linkedCount, remapOwnValue
} from "../../source/app/js/repoProps.js";

const repo = (defs) => ({ id: "r", type: "repo", ...(defs ? { pageProps: defs } : {}) });
const page = (id, props) => ({ id, type: "doc", parentId: "r", ...(props ? { props } : {}) });
const text = (id, name, value = "") => cleanProp({ id, name, type: "text", value });
const names = (list) => list.map((p) => p.name);

test("effectiveProps: repo-wide definitions first (repo order), then local props; values per page", () => {
  const r = repo([{ id: "a", name: "User", type: "text" }, { id: "b", name: "Date", type: "date" }]);
  const p1 = page("p1", [text("loc", "Note", "x"), { ...text("a", "User", "ann"), repo: true }]);
  const p2 = page("p2");
  assert.deepEqual(names(effectiveProps(p1, r)), ["User", "Date", "Note"]);
  assert.equal(effectiveProps(p1, r)[0].value, "ann");
  assert.equal(effectiveProps(p2, r)[0].value, "");
  assert.equal(effectiveProps(p2, r)[1].value, null);
  assert.ok(effectiveProps(p2, r)[0].repoWide);
  // not for rows, the repository itself or sync pages; without a repo it is just the local props
  assert.deepEqual(effectiveProps({ id: "x", type: "doc", dbId: "d" }, r), []);
  assert.deepEqual(effectiveProps(r, r), []);
  assert.deepEqual(names(effectiveProps(p1, null)), ["Note"]);
});

test("rename on the repo reflects on every page and keeps their values", () => {
  const r = repo();
  const p1 = page("p1", [text("a", "User", "ann")]);
  const p2 = page("p2");
  setDefs(r, markRepoWide(p1, repoDefs(r), p1.props[0]));
  setValue(p2, repoDefs(r)[0], "bob");
  setDefs(r, editDef(repoDefs(r), "a", { ...p1.props[0], name: "Owner" }));
  assert.equal(effectiveProps(p1, r)[0].name, "Owner");
  assert.equal(effectiveProps(p2, r)[0].name, "Owner");
  assert.equal(effectiveProps(p1, r)[0].value, "ann");
  assert.equal(effectiveProps(p2, r)[0].value, "bob");
});

test("retype converts each page's value when read; the stored entry is untouched", () => {
  const r = repo([{ id: "a", name: "N", type: "text" }]);
  const p = page("p", [{ ...text("a", "N", "42"), repo: true }]);
  setDefs(r, editDef(repoDefs(r), "a", { id: "a", name: "N", type: "number", value: null }));
  assert.equal(effectiveProps(p, r)[0].type, "number");
  assert.equal(effectiveProps(p, r)[0].value, 42);
  assert.equal(p.props[0].type, "text");
  assert.deepEqual(convertProp(p.props[0], "number").value, 42);
});

test("option edits: the page value follows a rename, other pages keep their value as a local option", () => {
  const r = repo([{ id: "s", name: "Status", type: "select", options: ["Draft", "Done"] }]);
  const p1 = page("p1", [{ ...cleanProp({ id: "s", name: "Status", type: "select", options: ["Draft", "Done"], value: "Draft" }), repo: true }]);
  const p2 = page("p2", [{ ...cleanProp({ id: "s", name: "Status", type: "select", options: ["Draft", "Done"], value: "Done" }), repo: true }]);
  const edit = optionEdit([["Draft", "Idea"]], []);
  const def = repoDefs(r)[0];
  setDefs(r, editDef(repoDefs(r), "s", remapPropOptions({ ...def, value: "Draft" }, edit)));
  remapOwnValue(p1, def, edit);
  assert.deepEqual(repoDefs(r)[0].options, ["Idea", "Done"]);
  assert.equal(effectiveProps(p1, r)[0].value, "Idea");
  assert.equal(effectiveProps(p2, r)[0].value, "Done");
});

test("remove: values of a removed definition are ignored and cleaned on the next save", () => {
  const r = repo([{ id: "a", name: "User", type: "text" }]);
  const p = page("p", [text("loc", "Note", "x"), { ...text("a", "User", "ann"), repo: true }]);
  setDefs(r, removeDef(repoDefs(r), "a"));
  assert.equal(r.pageProps, undefined);
  assert.deepEqual(names(effectiveProps(p, r)), ["Note"]);
  assert.ok(cleanOwn(p, r));
  assert.deepEqual(p.props.map((x) => x.id), ["loc"]);
});

test("mark / unmark: the page keeps its value, others show it empty or lose it", () => {
  const r = repo();
  const p1 = page("p1", [text("a", "User", "ann")]);
  const p2 = page("p2");
  setDefs(r, markRepoWide(p1, repoDefs(r), p1.props[0]));
  assert.equal(effectiveProps(p1, r)[0].value, "ann");
  assert.equal(effectiveProps(p2, r)[0].value, "");
  setValue(p2, repoDefs(r)[0], "bob");
  setDefs(r, unmarkRepoWide(p1, repoDefs(r), "a"));
  assert.equal(r.pageProps, undefined);
  assert.deepEqual(effectiveProps(p1, r).map((x) => [x.name, x.value]), [["User", "ann"]]);
  assert.equal(effectiveProps(p1, r)[0].repoWide, undefined);
  assert.deepEqual(effectiveProps(p2, r), []);
});

test("adopt: a local prop with the same name and type takes the shared id and keeps its value; a different type stays local", () => {
  const r = repo([{ id: "a", name: "User", type: "text" }]);
  const same = page("s", [text("zz", "user", "cy")]);
  const other = page("o", [cleanProp({ id: "yy", name: "User", type: "number", value: 3 })]);
  assert.deepEqual(effectiveProps(same, r).map((x) => [x.id, x.value]), [["a", "cy"]]);
  assert.ok(adoptLocals(same, r));
  assert.deepEqual(same.props.map((x) => [x.id, x.repo]), [["a", true]]);
  assert.deepEqual(effectiveProps(other, r).map((x) => [x.name, x.type, !!x.repoWide]), [["User", "text", true], ["User", "number", false]]);
});

test("moveDef reorders; bad data in repo.pageProps never throws", () => {
  const r = repo([{ id: "a", name: "A", type: "text" }, { id: "b", name: "B", type: "text" }]);
  assert.deepEqual(moveDef(repoDefs(r), "b", -1).map((d) => d.id), ["b", "a"]);
  assert.deepEqual(repoDefs({ pageProps: [null, 7, { id: "a" }, { id: "a", name: "dup" }, "x"] }).map((d) => d.id), ["a"]);
});

test("linked: only pages holding the entry show it; rename on one page reflects on all members", () => {
  const r = repo();
  const p1 = page("p1", [text("a", "Verify", "yes")]);
  const p2 = page("p2");
  const p3 = page("p3");
  setDefs(r, markRepoWide(p1, repoDefs(r), p1.props[0], "linked"));
  setValue(p2, repoDefs(r)[0], "no");
  assert.deepEqual(names(effectiveProps(p3, r)), []);
  assert.equal(linkedCount([p1, p2, p3], "a"), 2);
  setDefs(r, editDef(repoDefs(r), "a", { ...p1.props[0], name: "Checked" }));
  assert.equal(effectiveProps(p1, r)[0].name, "Checked");
  assert.equal(effectiveProps(p2, r)[0].name, "Checked");
  assert.equal(effectiveProps(p2, r)[0].value, "no");
  assert.deepEqual(effectiveProps(p3, r), []);
});

test("duplicate: Unique shares ids (local -> linked), Break gives new ids; repo-wide stays repo-wide; values copied", () => {
  const mk = () => {
    const r = repo([{ id: "w", name: "User", type: "text", scope: "repo" }]);
    const src = page("src", [text("loc", "Note", "n"), { ...text("w", "User", "ann"), repo: true }]);
    return { r, src, cp: page("cp") };
  };
  let { r, src, cp } = mk();
  let defs = duplicateProps(src, cp, r, repoDefs(r), "unique");
  setDefs(r, defs);
  assert.equal(repoDefs(r).find((d) => d.id === "loc").scope, "linked");
  assert.deepEqual(effectiveProps(cp, r).map((x) => [x.id, x.value]), [["w", "ann"], ["loc", "n"]]);
  assert.deepEqual(effectiveProps(src, r).map((x) => x.id), ["w", "loc"]);
  assert.equal(linkedCount([src, cp], "loc"), 2);
  setDefs(r, editDef(repoDefs(r), "loc", { ...src.props[0], name: "Memo" }));
  assert.equal(effectiveProps(cp, r).find((x) => x.id === "loc").name, "Memo");

  ({ r, src, cp } = mk());
  defs = duplicateProps(src, cp, r, repoDefs(r), "break");
  setDefs(r, defs);
  assert.equal(repoDefs(r).length, 1);
  const eff = effectiveProps(cp, r);
  assert.deepEqual(eff.map((x) => [x.name, x.value]), [["User", "ann"], ["Note", "n"]]);
  assert.notEqual(eff[1].id, "loc");
  assert.equal(eff[0].id, "w");
  assert.equal(src.props.find((x) => x.name === "Note").id, "loc"); // the original is untouched
});

test("copyPropTo: Unique links, Break copies, an existing one is skipped, value copied; repo-wide and clashes are reported", () => {
  const r = repo([{ id: "w", name: "User", type: "text", scope: "repo" }]);
  const src = page("src", [text("a", "Verify", "ok"), { ...text("w", "User", "ann"), repo: true }]);
  const t1 = page("t1");
  const t2 = page("t2", [text("zz", "Verify", "mine")]);
  const t3 = page("t3");
  let defs = repoDefs(r);
  const prop = effectiveProps(src, r).find((p) => p.id === "a");
  let res = copyPropTo(src, prop, t1, r, defs, "unique");
  assert.equal(res.status, "ok");
  defs = res.defs;
  setDefs(r, defs);
  assert.equal(effectiveProps(t1, r).find((p) => p.id === "a").value, "ok");
  assert.equal(defs.find((d) => d.id === "a").scope, "linked");
  // a target that already has the same linked id is left alone
  assert.equal(copyPropTo(src, effectiveProps(src, r).find((p) => p.id === "a"), t1, r, defs, "unique").status, "exists");
  assert.equal(t1.props.length, 1);
  // a different property with the same name: skipped
  assert.equal(copyPropTo(src, effectiveProps(src, r).find((p) => p.id === "a"), t2, r, defs, "break").status, "clash");
  assert.equal(t2.props[0].value, "mine");
  // break: independent copy with a new id and the value
  res = copyPropTo(src, effectiveProps(src, r).find((p) => p.id === "a"), t3, r, defs, "break");
  assert.equal(res.status, "ok");
  assert.notEqual(t3.props[0].id, "a");
  assert.equal(t3.props[0].value, "ok");
  assert.equal(t3.props[0].repo, undefined);
  // repo-wide: every page has it already
  assert.equal(copyPropTo(src, effectiveProps(src, r).find((p) => p.id === "w"), t3, r, defs, "unique").status, "repo");
});
