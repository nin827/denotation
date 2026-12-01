// The starter workspace: a "Getting started" repository with a Welcome page, a "Try this" checklist, four guide pages that
// show each feature live, and three related example databases (people, projects, tasks) with 30 rows each.
// Built only through the workspace API (`ws`), from fixed data: nothing random and nothing fetched. Dates are relative to
// `today`, so the calendars and "days left" look alive. Used on first run (app.js seed) and by "Add example pages".
// A formula that reads another database names it by title, or by id when a second copy makes the title ambiguous.
import { newBlock, normalizeBlocks } from "./blocks/model.js";
import { buildToken } from "./blocks/inline.js";
import { applyPreset } from "./blocks/callout.js";
import { newView } from "./dbviews.js";
import { newBacklink, loadRelated, applyRollups } from "./relations.js";
import { applyFormulas } from "./formula.js";
import { cleanFlow } from "./flow/layout.js";
import { cleanPlot, plotToArg } from "./plot/plot.js";
import { cleanConstants } from "./constants.js";
import { cleanTerms, cleanCategories } from "./terms.js";
import { cleanStatuses } from "./constants.js";
import { newProp, cleanProps } from "./pageProps.js";
import { newId } from "./ids.js";

export const STARTER_TITLE = "Getting started";
export const STARTER_ROWS = 30;

const N = newBlock;
const tok = (kind, ...args) => {
  const t = buildToken(kind, args);
  if (!t) throw new Error(`Starter: invalid ${kind} token`);
  return t;
};
const p = (text, extra) => N("p", { text, ...extra });
const li = (text) => N("bullet", { text });
const todo = (text, checked = false) => N("todo", { text, checked });
function withPreset(text, preset) {
  const b = N("callout", { text });
  applyPreset(b, preset);
  return b;
}
const fold = (type, text, children, open = false) => N(type, { text, fold: true, open, children });
const toggle = (text, children) => N("toggle", { text, open: false, children });
const code = (text, lang = "plain") => N("code", { text, lang });

// ---------- dates ----------
const iso = (y, m, d) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
/** The date `n` days from `base` (a Date, read as its local calendar day), as YYYY-MM-DD. */
export function addDays(base, n) {
  const d = new Date(Date.UTC(base.getFullYear(), base.getMonth(), base.getDate() + n));
  return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

// ---------- data ----------
const FIRST = ["Ada", "Ben", "Chloe", "Dev", "Elena", "Farid", "Grace", "Hugo", "Iris", "Jonas", "Kira", "Leo", "Maya", "Noah", "Olive", "Pablo", "Quinn", "Rosa", "Sven", "Tara", "Uma", "Victor", "Wren", "Xavier", "Yara", "Zane", "Amara", "Bruno", "Celia", "Dario"];
const LAST = ["Archer", "Bell", "Cole", "Dunn", "Ellis", "Frost", "Gray", "Hale", "Ives", "Jain", "Kerr", "Lowe", "Marsh", "Nash", "Owens", "Park", "Quill", "Reed", "Shaw", "Tran", "Usher", "Voss", "Webb", "Yates", "Zhou", "Abbott", "Brandt", "Carver", "Dale", "Eaves"];
const ROLES = ["Design", "Engineering", "Product", "Support", "Marketing"];
const SKILLS = ["Writing", "Research", "Testing", "Planning", "Data", "Speaking"];
const CODENAMES = ["Atlas", "Beacon", "Cedar", "Delta", "Ember", "Falcon", "Garnet", "Harbor", "Indigo", "Juniper", "Kestrel", "Lagoon", "Meadow", "Nimbus", "Orchid", "Pioneer", "Quartz", "Ridge", "Summit", "Tundra", "Umber", "Vista", "Willow", "Xenon", "Yonder", "Zephyr", "Anchor", "Bramble", "Compass", "Drift"];
const TAGS = ["Website", "Mobile", "Research", "Internal", "Launch", "Data"];
const TASKS = [
  "Draft the project brief", "Sketch the first screens", "Set up the test site", "Write the welcome email", "Review the budget",
  "Interview five customers", "Fix the sign-in bug", "Plan the launch week", "Translate the help pages", "Tidy the backlog",
  "Record a short demo", "Update the style guide", "Check the price list", "Test on a small phone", "Write the release notes",
  "Collect feedback", "Build the sign-up form", "Prepare the kickoff", "Audit the old pages", "Draw the site map",
  "Choose the icon set", "Run a usability test", "Summarise the survey", "Back up the data", "Schedule the review",
  "Fix the footer links", "Write the FAQ", "Plan next quarter", "Clean up the exports", "Thank the beta testers"
];
const LABELS = ["Bug", "Feature", "Docs", "Chore"];

const STATUS_STYLE = {
  Planned: { color: 210, icon: "icon:circle-dashed" },
  Active: { color: 150, icon: "icon:play" },
  "On hold": { color: 60, icon: "icon:pause" },
  Done: { color: "grey", icon: "icon:circle-check" }
};
const TASK_STATUS_STYLE = {
  Todo: { color: 210, icon: "icon:circle-dashed" },
  Doing: { color: 60, icon: "icon:circle-dot" },
  Review: { color: 270, icon: "icon:eye" },
  Done: { color: 150, icon: "icon:circle-check" }
};
const PRIORITY_STYLE = {
  Low: { color: "grey", icon: "icon:arrow-down" },
  Medium: { color: 60, icon: "icon:minus" },
  High: { color: 30, icon: "icon:arrow-up" }
};
const ROLE_STYLE = { Design: { color: 330 }, Engineering: { color: 240 }, Product: { color: 150 }, Support: { color: 60 }, Marketing: { color: 270 } };

const col = (name, label, type, config = {}, extra = {}) => ({ id: newId(), name, label, type, config, ...extra });
const select = (name, label, styles, extra) => col(name, label, "select", { options: Object.keys(styles), styles }, extra);
const choice = (name, label, options, extra) => col(name, label, "multiSelect", { options }, extra);
const rule = (c, op, value) => (value === undefined ? { col: c.id, op } : { col: c.id, op, value });
const withView = (db, type, name, patch = {}) => {
  const v = Object.assign(newView(type, db, name), patch);
  db.views.push(v);
  return v;
};

/** Column set-ups of the three databases. Relations point at each other by page id, so the pages exist first. */
function defineColumns({ people, projects, tasks }) {
  const pName = people.columns[0];
  Object.assign(pName, { label: "Name", key: true, description: "The key column: its value names the row, so value chips and record previews can find it." });
  const pc = {
    name: pName,
    role: select("role", "Role", ROLE_STYLE),
    skills: choice("skills", "Skills", SKILLS, { description: "A choice column: tick several options." }),
    email: col("email", "Email", "text"),
    joined: col("joined", "Joined", "date"),
    active: col("active", "Active", "checkbox"),
    rating: col("rating", "Rating", "number", { min: 1, max: 5, format: { decimals: 1, suffix: " / 5" }, visual: { bar: true, color: { steps: 2, low: 30, high: 150 }, vmin: { kind: "fixed", value: 1 }, vmax: { kind: "fixed", value: 5 } } }),
    profile: col("profile", "Profile link", "text", {}, { description: "Links are plain text here. Paste the full web address." })
  };
  const jName = projects.columns[0];
  Object.assign(jName, { label: "Name", key: true, description: "Project codename. It is the key column." });
  const jc = {
    name: jName,
    status: select("status", "Status", STATUS_STYLE),
    priority: select("priority", "Priority", PRIORITY_STYLE),
    lead: col("lead", "Lead", "relation", { target: people.id, limit: 1 }, { description: "One person from the people database. Two-way: each person lists the projects they lead." }),
    start: col("start", "Start", "date"),
    due: col("due", "Due", "date"),
    budget: col("budget", "Budget", "number", { min: 0, format: { prefix: "$", thousands: ",", decimals: 0 }, visual: { bar: true, color: { steps: 2, low: 210, high: 270 }, vmin: { kind: "fixed", value: 0 }, vmax: { kind: "colMax" } } }),
    tags: choice("tags", "Tags", TAGS),
    link: col("link", "Link", "text", {}, { description: "A web address, kept as text." })
  };
  const tName = tasks.columns[0];
  Object.assign(tName, { label: "Task", key: true, description: "What to do. It is the key column." });
  const tc = {
    name: tName,
    project: col("project", "Project", "relation", { target: projects.id, limit: 1 }, { description: "Two-way: each project lists its tasks." }),
    assignee: col("assignee", "Assignee", "relation", { target: people.id, limit: 1 }),
    status: select("status", "Status", TASK_STATUS_STYLE),
    priority: select("priority", "Priority", PRIORITY_STYLE),
    due: col("due", "Due", "date"),
    done: col("done", "Done", "checkbox"),
    hours: col("hours", "Estimate", "number", { min: 0, format: { decimals: 0, suffix: " h" } }),
    labels: choice("labels", "Labels", LABELS),
    days_left: col("days_left", "Days left", "formula", { expr: 'IF([done], "", DAYS([due], TODAY()))' }, { description: "A formula: days from today to the due date, empty once the task is done." })
  };
  // computed columns that read the other databases
  const tasksBack = newBacklink({ srcId: tasks.id, srcTitle: tasks.title, relId: tc.project.id, relName: "project", relLabel: "Project" }, []);
  tasksBack.name = "tasks";
  tasksBack.label = "Tasks";
  jc.tasks = tasksBack;
  jc.task_count = col("task_count", "Task count", "rollup", { relation: tasksBack.id, target: tName.id, fn: "count" });
  jc.percent_done = col("percent_done", "Percent done", "rollup", { relation: tasksBack.id, target: tc.done.id, fn: "percentChecked" }, { description: "A rollup: the share of this project's tasks that are ticked." });
  jc.hours = col("hours", "Hours planned", "rollup", { relation: tasksBack.id, target: tc.hours.id, fn: "sum" });
  jc.days_left = col("days_left", "Days left", "formula", { expr: 'IF([status] = "Done", "", DAYS([due], TODAY()))' });
  const ledBack = newBacklink({ srcId: projects.id, srcTitle: projects.title, relId: jc.lead.id, relName: "lead", relLabel: "Lead" }, []);
  ledBack.name = "projects";
  ledBack.label = "Leads";
  pc.projects = ledBack;
  const assignedBack = newBacklink({ srcId: tasks.id, srcTitle: tasks.title, relId: tc.assignee.id, relName: "assignee", relLabel: "Assignee" }, []);
  assignedBack.name = "tasks";
  assignedBack.label = "Tasks";
  pc.tasks = assignedBack;
  pc.open_tasks = col("open_tasks", "Open tasks", "rollup", { relation: assignedBack.id, target: tc.done.id, fn: "unchecked" }, { description: "A rollup of the back-reference: tasks assigned to this person that are not done." });
  return { pc, jc, tc };
}

/** Rows of the three databases, as { column id: value } patches, in order. `ids` = row ids of earlier databases. */
function peopleRows(c, base) {
  return FIRST.map((first, i) => {
    const second = SKILLS[(i * 2 + 1) % SKILLS.length];
    const skills = SKILLS[i % SKILLS.length] === second || i % 3 === 0 ? [SKILLS[i % SKILLS.length]] : [SKILLS[i % SKILLS.length], second];
    const full = `${first} ${LAST[i]}`;
    return {
      [c.name.id]: full,
      [c.role.id]: ROLES[i % ROLES.length],
      [c.skills.id]: skills,
      [c.email.id]: `${first}.${LAST[i]}@example.com`.toLowerCase(),
      [c.joined.id]: addDays(base, -(200 + i * 37)),
      [c.active.id]: i % 7 !== 0,
      [c.rating.id]: Math.round((3 + ((i * 7) % 21) / 10) * 10) / 10,
      [c.profile.id]: `https://example.com/people/${first.toLowerCase()}-${LAST[i].toLowerCase()}`
    };
  });
}
function projectRows(c, base, peopleIds) {
  return CODENAMES.map((name, i) => {
    const offset = (i * 5) % 61 - 20; // due date: 20 days ago to 40 days ahead
    const status = offset < -10 ? "Done" : i % 7 === 3 ? "On hold" : offset > 14 ? "Planned" : "Active";
    const tags = [TAGS[i % TAGS.length]];
    if (i % 3 !== 0) tags.push(TAGS[(i + 2) % TAGS.length]);
    return {
      [c.name.id]: name,
      [c.status.id]: status,
      [c.priority.id]: ["Low", "Medium", "High"][(i * 2) % 3],
      [c.lead.id]: [peopleIds[(i * 7) % STARTER_ROWS]],
      [c.start.id]: addDays(base, offset - (20 + (i * 3) % 30)),
      [c.due.id]: addDays(base, offset),
      [c.budget.id]: (8 + (i * 13) % 35) * 1000,
      [c.tags.id]: tags,
      [c.link.id]: `https://example.com/projects/${name.toLowerCase()}`
    };
  });
}
function taskRows(c, base, projectIds, peopleIds, projectStatus) {
  return TASKS.map((name, i) => {
    const project = (i * 5) % 14;
    const status = projectStatus[project] === "Done" ? "Done" : ["Todo", "Doing", "Review", "Done"][(i * 3) % 4];
    const labels = [LABELS[i % LABELS.length]];
    if (i % 4 === 1) labels.push(LABELS[(i + 1) % LABELS.length]);
    return {
      [c.name.id]: name,
      [c.project.id]: [projectIds[project]],
      [c.assignee.id]: [peopleIds[(i * 11 + 3) % STARTER_ROWS]],
      [c.status.id]: status,
      [c.priority.id]: ["Low", "Medium", "High"][(i * 5) % 3],
      [c.due.id]: addDays(base, (i * 4) % 35 - 12),
      [c.done.id]: status === "Done",
      [c.hours.id]: 1 + (i * 3) % 12,
      [c.labels.id]: labels
    };
  });
}

/** Saved views of the three databases. */
function defineViews(db, kind, c) {
  db.views = [];
  if (kind === "people") {
    withView(db, "table", "Table");
    withView(db, "board", "By role", { groupBy: c.role.id });
    withView(db, "gallery", "Gallery");
    withView(db, "table", "Active only", { filter: { op: "and", rules: [rule(c.active, "checked")] }, sorts: [{ col: c.name.id, dir: "asc" }] });
    withView(db, "table", "Top rated", { sorts: [{ col: c.rating.id, dir: "desc" }, { col: c.name.id, dir: "asc" }] });
    withView(db, "calendar", "Joined", { dateCol: c.joined.id });
  } else if (kind === "projects") {
    withView(db, "table", "Table");
    withView(db, "board", "Board", { groupBy: c.status.id });
    withView(db, "calendar", "Calendar", { dateCol: c.due.id });
    withView(db, "gallery", "Gallery");
    withView(db, "list", "List");
    withView(db, "table", "Active", { filter: { op: "and", rules: [rule(c.status, "is", "Active")] }, sorts: [{ col: c.due.id, dir: "asc" }] });
    withView(db, "table", "Biggest budgets", { sorts: [{ col: c.budget.id, dir: "desc" }] });
    withView(db, "graph", "Graph");
    withView(db, "chart", "Budget by status", { chart: { type: "bar", x: c.status.id, agg: "sum", y: c.budget.id } });
  } else {
    withView(db, "table", "Table");
    withView(db, "board", "Board", { groupBy: c.status.id });
    withView(db, "calendar", "Calendar", { dateCol: c.due.id });
    withView(db, "list", "List");
    withView(db, "table", "Open tasks", { filter: { op: "and", rules: [rule(c.done, "unchecked")] }, sorts: [{ col: c.due.id, dir: "asc" }] });
    withView(db, "table", "High priority", { filter: { op: "and", rules: [rule(c.priority, "is", "High")] }, sorts: [{ col: c.due.id, dir: "asc" }] });
    withView(db, "chart", "Hours by status", { chart: { type: "pie", x: c.status.id, agg: "sum", y: c.hours.id } });
  }
}

/** Recompute rollups and formulas once, so the first look already shows them (opening a database recomputes them anyway). */
async function settle(ws, db) {
  const rows = await ws.listRows(db.id);
  const related = await loadRelated(ws, db.columns, { self: { db, rows } });
  applyRollups(db.columns, rows, related, { db });
  applyFormulas(db.columns, rows, { db });
  await ws.saveRows(rows);
}

/** The small "Column type demo" database: Array and Dictionary columns, with one example row that is also a page. */
async function buildTypeDemo(ws, demo) {
  const [nameCol] = demo.columns;
  const tags = col("tags", "Tags", "array", { itemType: "text", size: null });
  const scores = col("scores", "Scores (3)", "array", { itemType: "number", size: 3 });
  const contact = col("contact", "Contact", "dictionary", { mode: "strict", fields: [{ key: "email", type: "text" }, { key: "age", type: "number" }] });
  const extra = col("extra", "Extra", "dictionary", { mode: "loose" });
  demo.rowPages = true;
  demo.columns = [nameCol, tags, scores, contact, extra];
  await ws.updateColumns(demo, demo.columns);
  const row = await ws.createRow(demo);
  Object.assign(row.values, {
    [nameCol.id]: "Nora Finch",
    [tags.id]: ["maths", "poetry"],
    [scores.id]: [9, 8, 10],
    [contact.id]: { email: "nora@example.com", age: 36 },
    [extra.id]: { born: 1815, famous: true }
  });
  row.blocks = [p("Every database row is also a page. Write notes here.")];
  await ws.saveRow(row);
}

// ---------- terms and statuses ----------
const TERM_KEYS = ["sprint", "milestone", "backlog", "epic", "story", "subtask", "bug", "regression", "review", "dod", "lead", "owner", "core"];
/** Terms in three categories: subcategories, levels, abbreviations, colours, icons, branches (Story under Epic) and a group. */
const termDefs = (T) => [
  { id: T.sprint, text: "Sprint", abbr: "SPR", definition: "A fixed period of work. Here it lasts 14 days.", category: "Planning", subcategory: "Time", level: 1, icon: "icon:timer" },
  { id: T.milestone, text: "Milestone", definition: "A date that marks a goal reached, such as a launch.", category: "Planning", subcategory: "Time", icon: "icon:flag" },
  { id: T.backlog, text: "Backlog", definition: `The list of work not yet planned into a {{term:${T.sprint}}}.`, category: "Planning", subcategory: "Time" },
  { id: T.epic, text: "Epic", definition: "A large piece of work, split into smaller ones.", category: "Planning", subcategory: "Scope", level: 2, hue: 270, icon: "icon:layers" },
  { id: T.story, text: "Story", definition: `One user-facing change, a branch of an {{term:${T.epic}}}.`, category: "Planning", subcategory: "Scope", parentId: T.epic },
  { id: T.subtask, text: "Subtask", definition: `A step inside a {{term:${T.story}}}.`, category: "Planning", subcategory: "Scope", parentId: T.epic },
  { id: T.bug, text: "Bug", definition: "Something that does not work as intended.", category: "Quality", hue: 30, icon: "icon:bug" },
  { id: T.regression, text: "Regression", abbr: "REG", definition: `A {{term:${T.bug}}} in something that used to work.`, category: "Quality", parentId: T.bug },
  { id: T.review, text: "Review", abbr: "REV", definition: "A second pair of eyes before work counts as done.", category: "Quality", level: 1, icon: "icon:eye" },
  { id: T.dod, text: "Definition of done", abbr: "DoD", definition: `What must be true before a task is ticked: reviewed (${"{{term:" + T.review + "}}"}), tested and documented.`, category: "Quality", icon: "icon:check" },
  { id: T.lead, text: "Lead", definition: "The person who answers for a project.", category: "People", icon: "icon:user" },
  { id: T.owner, text: "Owner", definition: "The person who decides what a piece of work should do.", category: "People", icon: "icon:user" },
  { id: T.core, text: "Core team", definition: "A group: its members are a Lead and an Owner.", category: "People", members: [T.lead, T.owner] }
];
const STATUSES = [
  { id: "draft", label: "Draft", hue: 210 },
  { id: "review", label: "In review", hue: 60 },
  { id: "blocked", label: "Blocked", hue: 30 },
  { id: "done", label: "Done", hue: 150 }
];

// ---------- templates and groups ----------
/** Page templates (New → From template) and a row template for Tasks (New row from template). They sit in the Templates group of the sidebar. */
async function buildTemplates(ws, repo, tasks, tc, stamp) {
  let n = 100;
  const mk = async (title, icon, blocks, extra = {}) => {
    const page = await ws.createPage({ title, parentId: repo.id });
    page.icon = icon;
    page.order = stamp + n++;
    page.template = true;
    page.blocks = normalizeBlocks(blocks);
    Object.assign(page, extra);
    return ws.savePage(page);
  };
  await mk("Meeting notes", "icon:users", [
    p("Date, people and purpose of the meeting."),
    N("h2", { text: "Agenda" }), N("numbered", { text: "First topic" }), N("numbered", { text: "Second topic" }),
    N("h2", { text: "Notes" }), p(""),
    N("h2", { text: "Decisions" }), li("What we agreed"),
    N("h2", { text: "Action items" }), todo("Who does what, by when")
  ]);
  await mk("Weekly review", "icon:calendar-check", [
    withPreset("Take ten minutes at the end of the week. Delete what you don't need.", "tip"),
    N("h2", { text: "What went well" }), li(""),
    N("h2", { text: "What got stuck" }), li(""),
    N("h2", { text: "Next week" }), todo("One thing that matters most"), todo("Two smaller things")
  ]);
  await mk("Project brief", "icon:file-text", [
    N("h2", { text: "Goal" }), p("One sentence on what this project is for."),
    N("h2", { text: "Scope" }), li("In"), li("Out"),
    N("h2", { text: "Timeline" }), p("Start, milestones and due date."),
    N("quote", { text: "Keep it to one page." })
  ]);
  const prop = (name, type, value, options = []) => ({ ...newProp(name, type, options), value });
  const opt = (name) => tc[name].config.options;
  await mk("Tasks row", "icon:list-todo", [
    p("Notes for the task."), todo("First step"), todo("Second step")
  ], {
    templateFor: tasks.id,
    props: cleanProps([
      prop("status", "select", "Todo", opt("status")),
      prop("priority", "select", "Medium", opt("priority")),
      prop("hours", "number", 4),
      prop("labels", "multi", ["Feature"], opt("labels"))
    ])
  });
}
/** Two page groups, shown under Groups in the sidebar. A page can be in several. */
async function buildGroups(ws, repo, pg) {
  const start = await ws.addGroup(repo.id, "Start here", "green");
  const ref = await ws.addGroup(repo.id, "Reference", "blue");
  for (const x of [pg.welcome, pg.tryPage]) await ws.setPageGroup(x.id, start.id, true);
  for (const x of [pg.welcome, pg.basics, pg.links, pg.maths, pg.databasesPage, pg.projects]) await ws.setPageGroup(x.id, ref.id, true);
}

// ---------- pages ----------
function keysTable() {
  const t = N("table", { rows: KEYS.length, cols: 2 });
  t.cells = KEYS.map((r) => r.map((x) => x.replace(/`/g, "")));
  return t;
}
function welcomeBlocks(ids) {
  const intro = p("Denotation is a workspace for notes, plans and data. It runs in your browser, saves on this device and works offline. This repository shows what it can do. Change anything here, or delete the repository when you are done.", { alias: "intro" });
  return {
    intro,
    blocks: [
      intro,
      withPreset(`New here? Open ${tok("link", ids.try)} for a short walk through the main features.`, "tip"),
      N("toc"),
      N("h2", { text: "Find your way around" }),
      li("**Sidebar:** your repositories, pages and databases. Click the small arrow to fold a branch. Right-click an item (or long-press on a phone) for its menu."),
      li("**New:** adds a page, a database or a sheet to the repository you are in."),
      li("**⋯ menu** at the top of the sidebar: **Repository:**, **Graph**, **Archive**, **Trash**, **Storage…**, **Settings** and **Feedback**."),
      li("**Storage…** shows where your data is kept and lets you add a folder or a cloud location. **Settings** sets the look: accent colour, light or dark mode and fonts."),
      li("Click a repository's name to open its home page, which lists everything inside it."),
      li("**Groups:** this repository has two, **Start here** and **Reference**, listed under **Groups** in the sidebar. Right-click a page → **Groups:** to add it to one."),
      li("**Templates:** the **Templates** group in the sidebar holds Meeting notes, Weekly review and Project brief. **New → From template:** copies one into a new page. Tasks has a row template too."),
      N("h2", { text: "Keys worth knowing" }),
      keysTable(),
      N("h2", { text: "Select, move and undo" }),
      li("**Select several blocks:** Shift+click a block's handle for a range, or Ctrl/Cmd+click to toggle one. A bar at the bottom offers **Delete**, **Duplicate**, **Copy**, **Cut** and **Clear**."),
      li("**Select several pages:** use the sidebar's selection to move, archive or trash them together."),
      li("**Undo:** deleting or cutting blocks and trashing pages shows a toast with **Undo**. Ctrl/Cmd+Z brings blocks back until you type again."),
      N("h2", { text: "Guides" }),
      p(`${tok("link", ids.basics)}: text, lists, callouts, tables and columns.`),
      p(`${tok("link", ids.links)}: page links, mentions, block references and chips.`),
      p(`${tok("link", ids.maths)}: formulas, graphs, charts and flowcharts.`),
      p(`${tok("link", ids.databases)}: views, relations, rollups and formulas, with the example databases.`),
      N("divider"),
      p("These are example pages. Edit them freely, or remove them from **⋯ → Repository: →** the repository's menu, whenever you like.")
    ]
  };
}

const KEYS = [
  ["Keys", "What they do"],
  ["`/`", "Insert menu: every block type"],
  ["Ctrl/Cmd+K", "Quick find: search pages and rows"],
  ["`@`", "Mention a page, a term or a constant"],
  ["Ctrl/Cmd+B, I, E", "Bold, italic and inline code for the selection"],
  ["Tab, Shift+Tab", "Nest a block under the one above, or bring it back out"]
];

function basicsBlocks() {
  const cols = N("columns", { count: 2 });
  cols.children[0].children = [N("h4", { text: "Left column" }), p("Drag blocks between columns by their handle.")];
  cols.children[1].children = [N("h4", { text: "Right column" }), todo("Try a to-do here")];
  const table = N("table", { rows: 4, cols: 3 });
  table.cells = [["Block", "Type this", "Good for"], ["Heading", "`# `", "Sections"], ["To-do", "`[] `", "Tasks"], ["Callout", "`/callout`", "Notes that stand out"]];
  return [
    N("toc"),
    N("h2", { text: "Text styles" }),
    p("Write **bold**, *italic*, ~~struck through~~ and `inline code`, or add a [link](https://example.com). Select text and press Ctrl/Cmd+B, I, E or K."),
    p("A block can have its own colour from its handle menu.", { color: 210 }),
    p("And its own background.", { bg: 60 }),
    N("h2", { text: "Headings" }),
    N("h3", { text: "A level 3 heading" }),
    N("h4", { text: "A level 4 heading" }),
    fold("h3", "A foldable heading", [p("Click the arrow beside a foldable heading to hide what is under it. Make any heading foldable from its handle menu, or type `/toggle heading`.")], true),
    N("h2", { text: "Lists, to-dos and toggles" }),
    li("A bulleted list: type `- ` and a space."),
    li("Press Tab to nest an item under the one above."),
    N("numbered", { text: "A numbered list: type `1. `." }),
    N("numbered", { text: "It renumbers itself." }),
    todo("A to-do: type `[] `. Ctrl/Cmd+Enter ticks it."),
    todo("A to-do that is ticked", true),
    toggle("A toggle list folds away what is inside", [p("Nested blocks live under the toggle. Press Shift+Tab to move one back out.")]),
    N("h2", { text: "Quotes and callouts" }),
    N("quote", { text: "A quote: type `\" ` and a space." }),
    withPreset("A tip: callouts have presets (Info, Tip, Note, Success, Warning, Danger, Question, Quote). Click the icon to switch.", "tip"),
    withPreset("A warning looks like this.", "warning"),
    withPreset("A success looks like this.", "success"),
    N("h2", { text: "Code and dividers" }),
    code("function greet(name) {\n  return `Hello, ${name}`;\n}", "js"),
    N("divider"),
    N("h2", { text: "Tables and columns" }),
    table,
    cols,
    N("h2", { text: "Table of contents" }),
    p("The block at the top of this page lists its headings. Click an entry to jump to it.")
  ];
}

function linksBlocks(ids, bits) {
  return [
    N("h2", { text: "Link pages" }),
    p(`Type \`[[\` and pick a page, or type \`@\` and a few letters of its title: ${tok("link", ids.welcome)}. The link always shows the page's current title.`),
    p(`The same page as a chip with its icon: ${tok("page", ids.welcome)}. A hidden link (\`x[[\`) works the same but draws no line in the graph: ${tok("xlink", ids.try)}.`),
    p("Every page lists **Linked from** at the bottom, and **⋯ → Graph** shows how your pages connect."),
    N("h2", { text: "Reference a block" }),
    p(`Give a block an alias from its handle menu (**Other:** → **ID**). Then type \`@@Welcome.intro\` to point at it. This chip points at the first paragraph of Welcome: ${tok("bref", ids.welcome, bits.introId)}.`),
    p(`An embed shows the block itself. Type \`!@@Welcome.intro\`:`),
    p(tok("embed", ids.welcome, "b", bits.introId)),
    N("h2", { text: "Chips in text" }),
    p(`Type \`/\` for inline chips. A date: ${tok("date", bits.today)}. A checkbox: ${tok("check", "1")} done, ${tok("check", "0")} to do. A status: ${tok("status", "draft")} ${tok("status", "review")} ${tok("status", "blocked")} ${tok("status", "done")}. Click one to switch it. The list is under **⋯ → Repository: → Other: → Statuses…**.`),
    p(`Inline icons sit in a line of text, ${tok("icon", "rocket", "150")} ${tok("icon", "heart", "0")} ${tok("icon", "star", "60")}, and take a colour.`),
    N("h2", { text: "Constants and terms" }),
    p(`A constant is a named value you change in one place (**⋯ → Repository: → Other: → Constants…**). The sprint length is ${tok("const", bits.sprintConst)} days, and this repository's team is called ${tok("const", bits.teamConst)}.`),
    p(`A term is a word you define once. Hover or tap it to read the definition: ${tok("term", bits.T.sprint)}, ${tok("term", bits.T.epic)}, ${tok("term", bits.T.story)} and ${tok("term", bits.T.dod)}. Type \`@\` and its name to add it, or find it under **Terms…**. Terms have categories, levels, an abbreviation and branches (Story is a branch of Epic), and can be grouped.`),
    p(`A technical reference shows a term's field and follows renames. The definition of Sprint: ${tok("tref", bits.T.sprint, "description")}`),
    N("h2", { text: "Formulas in text" }),
    p(`An inline formula starts with \`=\`. Two sprints last ${tok("formula", "sprint_days * 2")} days. It can read a database cell too: the Atlas budget is ${tok("formula", `value("${bits.projectsRef}", "Atlas", "budget")`)}.`),
    p(`The chip for one cell is a database value. The status of project Atlas: ${tok("value", bits.projectsId, "Atlas", bits.statusColId)}. Click it to open the row.`)
  ];
}

function mathsBlocks(bits) {
  const plot = N("plot", cleanPlot({ fns: [{ expr: "sin(x)", hue: 210 }, { expr: "x/4", hue: 30 }, { expr: "x^2 / 10 - 2", hue: 150 }], xmin: -6.28, xmax: 6.28, points: [{ x: 0, y: 0, label: "origin" }], grid: true }));
  const flow = N("flow", cleanFlow({
    layout: "flow", dir: "down", spacing: "normal",
    nodes: [
      { id: "idea", text: "Idea", shape: "pill", hue: 150, bg: 150 },
      { id: "ready", text: "Ready to write?", shape: "diamond" },
      { id: "draft", text: "Draft a page", shape: "rounded" },
      { id: "plan", text: "Make a list first", shape: "rect" },
      { id: "share", text: "Share or export", shape: "pill", hue: 240, bg: 240 }
    ],
    edges: [
      { from: "idea", to: "ready" },
      { from: "ready", to: "draft", label: "yes" },
      { from: "ready", to: "plan", label: "no", style: "dashed" },
      { from: "plan", to: "ready" },
      { from: "draft", to: "share" }
    ]
  }));
  return [
    N("h2", { text: "Maths" }),
    p(`Type \`/Inline math\` for a formula inside a line, like ${tok("math", "E = mc^2")} or ${tok("math", "\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}")}. Click it to edit with a live preview and a symbol palette.`),
    N("math", { text: "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}" }),
    p("`/Math block` adds a display equation like the one above."),
    N("h2", { text: "Function graphs" }),
    p("`/Function graph` plots functions of `x`. Click the graph to edit the formulas, the range and labelled points."),
    plot,
    p(`An inline graph fits in a line: ${tok("plot", plotToArg({ fns: [{ expr: "sin(x)", hue: 210 }], xmin: -6.28, xmax: 6.28 }))}`),
    N("h2", { text: "Charts" }),
    p(`A small chart sits in a line of text: ${tok("chart", '{"k":"spark","n":[3,5,4,8,6,9,12],"h":210}')} a sparkline, ${tok("chart", '{"k":"bar","n":[4,7,3,9,5],"h":150}')} a mini bar, ${tok("chart", '{"k":"progress","n":[68],"h":150}')} a progress meter.`),
    N("chart", { k: "bar", n: [12, 19, 8, 15, 22], l: ["Mon", "Tue", "Wed", "Thu", "Fri"], h: 240, z: "m" }),
    p("A chart can read numbers from a database. This one counts the example tasks by status:"),
    N("chart", { k: "pie", s: "d", d: bits.tasksId, c: bits.taskStatusColId, a: "count", h: 210, z: "m" }),
    N("h2", { text: "Flowcharts" }),
    p("`/Flowchart` draws boxes and arrows from a short text such as `A -> B: yes`. Placement is automatic; the block menu changes the layout."),
    flow,
    N("h2", { text: "Icons" }),
    p("`/Block icon` adds one large icon on its own line. Click it to change it."),
    N("icon", { icon: "icon:rocket", size: 64, iconColor: 240 })
  ];
}

function databasesBlocks(bits) {
  return [
    N("toc"),
    p(`This repository has three related databases: **People**, **Projects** and **Tasks**, with ${STARTER_ROWS} rows each. Each opens with several saved views, shown as tabs above the data.`),
    N("h2", { text: "Views" }),
    li("**Table:** the classic grid. Click a cell to edit it."),
    li("**Board:** cards in columns by a select. Drag a card to another column to change its value."),
    li("**Calendar:** rows on a month grid by a date column."),
    li("**Gallery** and **List:** the same rows as cards or compact lines."),
    li("**Graph:** rows as nodes and relations as lines."),
    li("A **filtered** view (Active, Open tasks) and a **sorted** view (Biggest budgets, Top rated) keep their rules. Filters and sorts are saved per view."),
    N("h2", { text: "Column types" }),
    li("**Key column:** names a row. Name is the key column in all three databases."),
    li("**Select** with coloured options and icons, and **Choice** for several options at once."),
    li("**Number** with a display format (a $ prefix, an hours suffix, a rating bar), **Date** and **Checkbox**."),
    li("**Relation** to another database. Two-way relations add a **Back-reference** column on the other side."),
    li("**Rollup:** a calculation over related rows, such as Task count or Percent done in Projects."),
    li("**Formula:** a calculated value, such as Days left."),
    N("h2", { text: "A view inside a page" }),
    p("`/Database view` shows a database or one of its views inside a page. This is the Tasks board:"),
    N("dbview", { sourceId: bits.tasksId, viewId: bits.tasksBoardViewId }),
    N("h2", { text: "Array and Dictionary columns" }),
    p(`${tok("link", bits.demoId)} shows a list column and a named-values column. Click a cell to edit it in a form.`),
    N("h2", { text: "Pivot table" }),
    p("`/Pivot table` summarises a database. Tasks by status and priority:"),
    N("pivot", { source: bits.tasksId, rowBy: bits.taskStatusColId, colBy: bits.taskPriorityColId, agg: "count", value: null }),
    N("h2", { text: "Record preview" }),
    p("`/Record preview` shows rows by their key. Here is project Atlas:"),
    N("preview", { dbId: bits.projectsId, keys: ["Atlas"] }),
    N("h2", { text: "Row pages" }),
    p("Every row in Projects can open as a full page with its own notes. Click the open icon beside **Atlas** to see one."),
    N("h2", { text: "Values in text" }),
    p(`Chips read a cell live: Atlas is ${tok("value", bits.projectsId, "Atlas", bits.statusColId)} and its budget is ${tok("formula", `value("${bits.projectsRef}", "Atlas", "budget")`)}.`)
  ];
}

function tryBlocks() {
  return [
    p("Tick each step as you go. Nothing here can break anything: you can always delete the repository and add it again from **⋯ → Repository: → Add example pages**."),
    todo("Open **Welcome** from the sidebar and read the map of the screen."),
    todo("Press Ctrl/Cmd+K, type \"tasks\" and open the result with Enter."),
    todo("In **Writing basics**, click a paragraph, type `/` and look at every block type. Press Esc to close the menu."),
    todo("Add a new line below this list and type `# ` followed by a title. It becomes a heading."),
    todo("Hover a block and drag its handle to move it. Click the handle for its menu."),
    todo("Open **Projects**, choose the **Board** tab and drag a card to another column."),
    todo("In the **Calendar** tab, click the arrow to go to next month."),
    todo("Open **Tasks**, choose **Table**, press **Filter** and show only tasks that are not done."),
    todo("Click **Name** in a column header of People and read how a key column is set."),
    todo("Delete this to-do, then press **Undo** in the toast."),
    todo("Open **New → From template:** and make a page from **Meeting notes**."),
    todo("Open **Tasks**, then **Page options (⋯) → Database: → New row from template:** and pick **Tasks row**."),
    todo("Open **⋯ → Settings** and change the accent colour or the mode."),
    todo("Open **⋯ → Storage…** and see where your data is kept.")
  ];
}

// ---------- the builder ----------
function repoTitle(pages, title) {
  const taken = new Set(pages.filter((x) => x.type === "repo").map((x) => String(x.title ?? "").trim().toLowerCase()));
  if (!taken.has(title.toLowerCase())) return title;
  for (let n = 2; ; n++) if (!taken.has(`${title} ${n}`.toLowerCase())) return `${title} ${n}`;
}

/**
 * Build the starter repository. `ws` is a workspace (js/workspace.js); `today` (a Date) is the base of every relative date.
 * Always makes a new repository (the next free name when one exists) and never touches existing pages.
 * Returns { repo, pages: { ... }, databases: { people, projects, tasks, demo } }.
 */
export async function buildStarter(ws, { today = new Date() } = {}) {
  const existing = await ws.listPages();
  const repo = await ws.createPage({ type: "repo", title: repoTitle(existing, STARTER_TITLE) });
  const stamp = Date.now();
  let order = 0;
  const sorted = async (page, icon, color) => {
    page.icon = icon;
    if (color !== undefined) page.iconColor = color;
    page.order = stamp + order++;
    return page;
  };
  const mk = async (title, icon, color) => sorted(await ws.createPage({ title, parentId: repo.id }), icon, color);
  const welcome = await mk("Welcome", "icon:hand", 60);
  const tryPage = await mk("Try this", "icon:list-checks", 150);
  const basics = await mk("Writing basics", "icon:pencil-line", 210);
  const links = await mk("Links and references", "icon:link", 270);
  const maths = await mk("Maths, graphs and charts", "icon:sigma", 330);
  const databasesPage = await mk("Using databases", "icon:database", 240);
  const mkDb = async (title, icon, color) => sorted(await ws.createPage({ type: "database", title, parentId: repo.id }), icon, color);
  const people = await mkDb("People", "icon:users", 330);
  const projects = await mkDb("Projects", "icon:folder-kanban", 240);
  const tasks = await mkDb("Tasks", "icon:list-todo", 150);
  const demo = await mkDb("Column type demo", "icon:braces", 270);

  // columns, rows, views
  const { pc, jc, tc } = defineColumns({ people, projects, tasks });
  people.columns = Object.values(pc);
  projects.columns = Object.values(jc);
  tasks.columns = Object.values(tc);
  projects.rowPages = true;
  defineViews(people, "people", pc);
  defineViews(projects, "projects", jc);
  defineViews(tasks, "tasks", tc);
  for (const db of [people, projects, tasks]) {
    await ws.updateColumns(db, db.columns);
    await ws.savePage(db);
  }
  await buildTypeDemo(ws, demo);
  const peopleRowsMade = await ws.createRows(people, peopleRows(pc, today));
  const peopleIds = peopleRowsMade.map((r) => r.id);
  const projectPatches = projectRows(jc, today, peopleIds);
  const projectsMade = await ws.createRows(projects, projectPatches);
  const projectIds = projectsMade.map((r) => r.id);
  await ws.createRows(tasks, taskRows(tc, today, projectIds, peopleIds, projectPatches.map((x) => x[jc.status.id])));
  // the first project is an example row page
  const atlas = projectsMade[0];
  atlas.blocks = [
    p("Every row can be a page. Write notes, add checklists or embed anything a normal page can hold."),
    todo("Agree the scope"),
    todo("Review the budget with the team"),
    withPreset("Row pages are on for Projects only. Turn them on or off from **Page options (⋯) → Database: → Row pages**.", "info")
  ];
  await ws.saveRow(atlas);
  for (const db of [people, projects, tasks]) await settle(ws, await ws.getPage(db.id));

  // constants, terms
  const sprintConst = newId();
  const teamConst = newId();
  const T = Object.fromEntries(TERM_KEYS.map((k) => [k, newId()]));
  const fresh = await ws.getPage(repo.id);
  fresh.constants = cleanConstants([
    { id: sprintConst, name: "sprint_days", type: "number", value: 14 },
    { id: teamConst, name: "team_name", type: "text", value: "Team Example" }
  ]);
  fresh.terms = cleanTerms(termDefs(T));
  fresh.termCategories = cleanCategories([
    { name: "Planning", hue: 210, icon: "icon:calendar" },
    { name: "Quality", hue: 150, icon: "icon:shield-check" },
    { name: "People", hue: 330, icon: "icon:users" }
  ]);
  fresh.statuses = cleanStatuses(STATUSES);
  await ws.savePage(fresh);

  // pages
  const ids = { welcome: welcome.id, try: tryPage.id, basics: basics.id, links: links.id, maths: maths.id, databases: databasesPage.id };
  const w = welcomeBlocks(ids);
  // value("<database>", ...) finds a database by title or id: the plain title while it is the only one, else the id
  const all = await ws.listPages();
  const projectsRef = all.filter((x) => x.type === "database" && !x.sourceId && String(x.title).trim().toLowerCase() === "projects").length === 1 ? "Projects" : projects.id;
  const bits = {
    introId: w.intro.id,
    today: addDays(today, 0),
    sprintConst, teamConst, T,
    projectsRef, projectsId: projects.id, statusColId: jc.status.id,
    demoId: demo.id,
    tasksId: tasks.id, taskStatusColId: tc.status.id, taskPriorityColId: tc.priority.id,
    tasksBoardViewId: (await ws.getPage(tasks.id)).views.find((v) => v.type === "board").id
  };
  const content = [
    [welcome, w.blocks],
    [tryPage, tryBlocks()],
    [basics, basicsBlocks()],
    [links, linksBlocks(ids, bits)],
    [maths, mathsBlocks(bits)],
    [databasesPage, databasesBlocks(bits)]
  ];
  for (const [page, blocks] of content) {
    const saved = await ws.getPage(page.id);
    saved.blocks = normalizeBlocks(blocks);
    saved.icon = page.icon;
    saved.iconColor = page.iconColor;
    saved.order = page.order;
    await ws.savePage(saved);
  }
  await buildTemplates(ws, repo, tasks, tc, stamp);
  await buildGroups(ws, repo, { welcome, tryPage, basics, links, maths, databasesPage, people, projects, tasks });
  return { repo: await ws.getPage(repo.id), pages: { welcome, try: tryPage, basics, links, maths, databases: databasesPage }, databases: { people, projects, tasks, demo } };
}
