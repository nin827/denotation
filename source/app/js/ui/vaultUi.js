// Export / import menus (JSON file, ZIP, folder) and the Storage dialog (main location + backups,
// sync mode and auto push interval, Pull / Push with warnings, restore from a backup).
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openMenu } from "./popover.js";
import { openModal } from "./modal.js";
import { toast, confirmDialog } from "./dialogs.js";
import { saveTextFile, saveBinaryFile } from "./files.js";
import { createZip, readZip } from "../zip.js";
import { toJsonFiles, toMarkdownFiles, createAttachments, importFiles } from "../vault.js";
import { folderSupported } from "../adapters/folder.js";
import { LOCATION_TYPES, PUSH_MINUTES, locationTypeConfigured, cloudProvider, sweepOrphanTokens } from "../adapters/locations.js";
import { connectGdrive, gdriveName, cleanFolderName, signInGdrivePick, takePendingGdrivePick, gdriveFolderBrowser, gdrivePickedHandle, pathSegment } from "../adapters/gdrive.js";
import { connectOnedrive, onedriveName } from "../adapters/onedrive.js";
import { tokenStore, onCloudWarning, takeRedirectNotice } from "../adapters/oauth.js";
import { openUnlockKeyDialog } from "./security.js";

const READ_EXT = /\.(md|markdown|csv|tsv|json|png|jpe?g|gif|webp)$/i;
const READ_MAX = 256 * 1024 * 1024;
const NO_FOLDERS = "Folders need Chrome or Edge on a computer. Use ZIP instead.";
const NOT_CONFIGURED = (label) => `${label} isn't available on this site yet.`;
const CLOUD = { gdrive: "Google Drive", onedrive: "OneDrive" };
const locIcon = (type) => (CLOUD[type] ? "cloud" : "folder");
const today = () => new Date().toISOString().slice(0, 10);
const aborted = (e) => e?.name === "AbortError";
/** An error message without its final full stop, to put inside a sentence. */
const noStop = (t) => String(t ?? "").trim().replace(/\.+$/, "");

async function writeTree(dir, files) {
  for (const f of files) {
    const parts = f.path.split("/");
    let d = dir;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable();
    try {
      await w.write(f.data);
    } finally {
      await w.close();
    }
  }
}
async function readTree(dir, prefix = "", out = [], budget = { left: READ_MAX }) {
  for await (const [name, handle] of dir.entries()) {
    if (name.startsWith(".") || name === "node_modules") continue;
    const path = prefix + name;
    if (handle.kind === "directory") await readTree(handle, `${path}/`, out, budget);
    else if (READ_EXT.test(name)) {
      const file = await handle.getFile();
      budget.left -= file.size;
      if (budget.left < 0) throw new Error("That folder is too large to import.");
      out.push({ path, data: new Uint8Array(await file.arrayBuffer()) });
    }
  }
  return out;
}
/** "a.json (reason); b.md (reason) and 3 more": the first `max` files of a [{ path, reason }] list. */
export function fileList(list, max = 5) {
  const items = (Array.isArray(list) ? list : []).filter((x) => x && x.path);
  const shown = items.slice(0, max).map((x) => (x.reason ? `${x.path} (${x.reason})` : x.path)).join("; ");
  return items.length > max ? `${shown} and ${items.length - max} more` : shown;
}
export function summary(r) {
  const extra = [r.skipped ? `${r.skipped} skipped` : "", r.ignored ? `${r.ignored} other files ignored` : ""].filter(Boolean).join(", ");
  const main = r.format === "json"
    ? `Restored ${r.pages} pages and ${r.rows} rows.`
    : `Imported ${r.pages} page${r.pages === 1 ? "" : "s"} and ${r.databases} database${r.databases === 1 ? "" : "s"} (${r.rows} rows)${r.images ? `, ${r.images} images` : ""}.`;
  const files = fileList(r.skippedFiles);
  return `${extra ? `${main} (${extra})` : main}${files ? ` Skipped: ${files}.` : ""}`;
}
/** The note under a storage location that has files it couldn't read (left as they are), or "". */
export function readProblemsText(list) {
  const n = Array.isArray(list) ? list.filter((x) => x && x.path).length : 0;
  if (!n) return "";
  return `${n === 1 ? "1 file couldn't be read and was left as it is" : `${n} files couldn't be read and were left as they are`}: ${fileList(list, 3)}. Fix or remove ${n === 1 ? "it; it syncs" : "them; they sync"} again after that.`;
}

/** Ask for a ZIP password. Resolves the text, or null when cancelled. `check(pw)` throws to keep the dialog open. */
function askZipPassword({ title = "Password-protected ZIP", intro, check } = {}) {
  const input = h("input", { type: "password", class: "zip-pw", autocomplete: "off", maxlength: 200 });
  const body = h("div", { class: "pin-dialog" }, h("p", {}, intro ?? "This ZIP is protected with a password."), h("label", {}, "Password", input));
  return new Promise((resolve) => {
    let pw = null;
    openModal({
      title,
      content: body,
      actions: [
        { label: "Cancel" },
        { label: "Open", class: "primary zip-pw-go", run: async () => {
          if (!input.value) throw new Error("Enter the password.");
          await check?.(input.value);
          pw = input.value;
        } }
      ],
      onClose: () => resolve(pw)
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") body.closest(".modal")?.querySelector(".zip-pw-go")?.click();
    });
    input.focus();
  });
}

/**
 * ctx: { store, ws(), flush(), afterImport(result), activeRepoId(), redraw(), onRemote(), keyring }
 */
export function createVaultUi(ctx) {
  const { store } = ctx;
  const live = store.name === "folder";
  let resuming = null;
  let armed = null;

  const data = async () => {
    await ctx.flush();
    return ctx.ws().exportAll();
  };
  const filesFor = async (format) => {
    const d = await data();
    if (format !== "markdown") return toJsonFiles(d);
    const attachments = createAttachments();
    await attachments.load(...d.pages.map((p) => p.blocks), ...d.rows.map((r) => r.blocks));
    return toMarkdownFiles(d, { attachments });
  };
  const run = async (label, job) => {
    try {
      await job();
    } catch (e) {
      if (!aborted(e) && e?.code !== "declined") toast(`Could not ${label.toLowerCase()}. ${e?.message ?? e}`, "error");
    }
  };

  // ---------- export ----------
  const exportJsonFile = () => run("Export", async () => {
    const status = await saveTextFile(`denotation-${today()}.json`, JSON.stringify(await data(), null, 2));
    if (status === "copied") toast("Downloads are unavailable here, so the export was copied to your clipboard.");
  });
  const exportZip = (format, password = null) => run("Export", async () => {
    const files = await filesFor(format);
    if (password) toast("Encrypting the ZIP\u2026");
    const bytes = await createZip(files, { compress: true, password });
    await saveBinaryFile(`denotation-${today()}${format === "markdown" ? "-markdown" : ""}.zip`, bytes);
  });
  /** Export dialog for ZIPs with options: format and "Protect with a password" (off by default). */
  const openZipExport = () => {
    let format = "json";
    let protect = false;
    const seg = h("div", { class: "seg zip-format", role: "group", "aria-label": "Format" });
    const drawSeg = () => seg.replaceChildren(...[["json", "Denotation JSON"], ["markdown", "Markdown"]].map(([v, label]) => h("button", {
      type: "button",
      "aria-pressed": String(format === v),
      onClick: () => {
        format = v;
        drawSeg();
      }
    }, format === v ? ico("check") : null, label)));
    drawSeg();
    const pw = h("input", { type: "password", class: "zip-pw-new", autocomplete: "new-password", maxlength: 200 });
    const pw2 = h("input", { type: "password", class: "zip-pw-again", autocomplete: "new-password", maxlength: 200 });
    const fields = h("div", { class: "zip-pw-fields", hidden: true },
      h("label", {}, "Password", pw),
      h("label", {}, "Password again", pw2),
      h("p", { class: "hint" }, "Standard ZIP AES-256 (WinZip AE-2): opens in 7-Zip, WinRAR, Keka and macOS Archive Utility; Windows Explorer may not open it. File names inside stay visible. There's no way to recover a forgotten password."));
    const box = h("input", { type: "checkbox", class: "zip-protect", onChange: (e) => {
      protect = e.target.checked;
      fields.hidden = !protect;
      if (protect) pw.focus();
    } });
    openModal({
      title: "Export as ZIP",
      content: h("div", { class: "zip-export" },
        h("p", { class: "set-label" }, "Format"), seg,
        h("label", { class: "check-row" }, box, h("span", {}, "Protect with a password")),
        fields,
        h("p", { class: "hint" }, "Passwords are for ZIP exports only; JSON file exports are always plain.")),
      actions: [
        { label: "Cancel" },
        { label: "Export", class: "primary zip-export-go", run: () => {
          if (protect) {
            if (pw.value.length < 8) throw new Error("Use a password of at least 8 characters.");
            if (pw.value !== pw2.value) throw new Error("The two passwords don't match.");
          }
          exportZip(format, protect ? pw.value : null);
        } }
      ]
    });
  };
  /** Read a ZIP, asking for its password when it has AES entries. Resolves null when the password is cancelled. */
  const readZipAsk = async (bytes) => {
    try {
      return await readZip(bytes);
    } catch (e) {
      if (e?.code !== "password-required") throw e;
    }
    let entries = null;
    const pw = await askZipPassword({
      check: async (p) => {
        try {
          entries = await readZip(bytes, { password: p });
        } catch (e) {
          if (e?.code === "bad-password") throw new Error("Wrong password.");
          throw e;
        }
      }
    });
    return pw ? entries : null;
  };
  const exportFolder = (format) => run("Export", async () => {
    const dir = await globalThis.showDirectoryPicker({ id: "denotation-export", mode: "readwrite" });
    const files = await filesFor(format);
    await writeTree(dir, files);
    toast(`Wrote ${files.length} files to "${dir.name}".`);
  });

  // ---------- import ----------
  const doImport = async (files, opts) => {
    await ctx.flush();
    const r = await importFiles(ctx.ws(), files, opts);
    toast(summary(r));
    await ctx.afterImport(r);
  };
  const fileInput = h("input", {
    type: "file",
    accept: ".zip,.json,.md,.markdown,.csv,.tsv,application/zip,application/json,text/markdown,text/csv",
    multiple: true,
    hidden: true,
    onChange: async (e) => {
      const picked = [...e.target.files];
      e.target.value = "";
      if (!picked.length) return;
      await run("Import", async () => {
        const zip = picked.find((f) => /\.zip$/i.test(f.name));
        if (zip) {
          if (picked.length > 1) throw new Error("Import one ZIP at a time.");
          const entries = await readZipAsk(new Uint8Array(await zip.arrayBuffer()));
          if (!entries) return;
          return doImport(entries, { name: zip.name.replace(/\.zip$/i, "") || "Imported" });
        }
        const files = await Promise.all(picked.map(async (f) => ({ path: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
        return doImport(files, { parentId: ctx.activeRepoId() });
      });
    }
  });
  const importFolder = () => run("Import", async () => {
    const dir = await globalThis.showDirectoryPicker({ id: "denotation-import", mode: "read" });
    const files = await readTree(dir);
    await doImport(files, { name: dir.name || "Imported" });
  });

  // ---------- storage locations (main + backups) ----------
  const st = () => store.status();
  const mainLoc = () => st().locations.find((l) => l.role === "main") ?? null;
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  /** After a main location's first sync: "Connected "vault". 5 items saved." */
  const connectedToast = (name, c) => {
    const got = c?.pulled ?? 0;
    const sent = c?.pushed ?? 0;
    const said = got && sent ? `${plural(got, "item")} loaded and ${sent} saved.` : got ? `${plural(got, "item")} loaded.` : sent ? `${plural(sent, "item")} saved.` : "";
    toast(`Connected "${name}".${said ? ` ${said}` : ""}`);
  };
  // Cloud requests being retried (oauth.js progress hook): label -> time of the last retry.
  const retryingAt = new Map();
  const retrying = (loc) => loc.state === "syncing" && Date.now() - (retryingAt.get(CLOUD[loc.type]) ?? 0) < 20_000;
  const busyIds = new Set(); // locations with a Restore Backup read in flight
  const when = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "never");
  /** Auto mode: "3 changes · next push in 4 min" (minute granularity), or "" when nothing waits. */
  const autoPending = (s) => {
    if (s.mode !== "auto" || !s.unpushed) return "";
    const min = s.nextPushAt ? Math.max(1, Math.ceil((s.nextPushAt - Date.now()) / 60000)) : 0;
    return `${plural(s.unpushed, "change")} waiting${min ? ` · next push in ${min} min` : ""}`;
  };
  /** Minute-granularity "just now" / "2 min ago" / "3 h ago", then the date. */
  const ago = (t) => {
    if (!t) return "";
    const min = Math.floor(Math.max(0, Date.now() - t) / 60000);
    if (min < 1) return "just now";
    if (min < 60) return `${min} min ago`;
    if (min < 1440) return `${Math.floor(min / 60)} h ago`;
    return when(t);
  };
  let transferring = ""; // "Pushing…" / "Pulling…" while a manual Pull or Push runs
  /** The one status line for the main location: { icon, text }, or null with no main. */
  const mainStatus = (s, m) => {
    if (!m) return null;
    if (m.state === "needs-permission") return { icon: "octagon-pause", text: `Paused: reconnect to sync with ${m.name}` };
    if (m.state === "locked") return { icon: "lock-keyhole", text: `Locked: unlock to sync with ${m.name}` };
    if (m.state === "error") return { icon: "octagon-exclamation-point", text: `Sync with ${m.name} stopped` };
    if (transferring) return { icon: "refresh-cw", text: transferring };
    if (m.state === "syncing") return { icon: "refresh-cw", text: "Syncing…" };
    if (s.unpushed) return { icon: "upload", text: s.mode === "auto" ? autoPending(s) : `${plural(s.unpushed, "change")} not pushed` };
    if (s.incoming) return { icon: "download", text: "Folder has newer changes" };
    return { icon: "circle-check", text: `All changes saved to ${m.name}${m.lastSyncAt ? ` · ${ago(m.lastSyncAt)}` : ""}` };
  };
  /** The backups line: { icon, text }, or null with no backups. */
  const backupsStatus = (s) => {
    const b = s.locations.filter((l) => l.role === "backup");
    if (!b.length) return null;
    const bad = b.find((l) => l.state === "error");
    if (bad) return { icon: "octagon-exclamation-point", text: `Backup to "${bad.name}" failed` };
    const busy = b.find((l) => l.state === "syncing");
    if (busy) return { icon: "refresh-cw", text: `${retrying(busy) ? "Retrying" : "Copying"} to "${busy.name}"…` };
    const stuck = b.find((l) => l.state === "needs-permission" || l.state === "locked");
    if (stuck) return { icon: "octagon-pause", text: `Backup to "${stuck.name}" ${stuck.state === "locked" ? "locked" : "paused"}` };
    const fresh = b.filter((l) => l.lastSyncAt).length;
    if (fresh < b.length) return { icon: "cloud-upload", text: `Not copied to "${b.find((l) => !l.lastSyncAt).name}" yet` };
    return { icon: "circle-check", text: `Backups: ${fresh} up to date` };
  };
  const statusSig = () => {
    if (!live) return "";
    const s = st();
    const m = s.locations.find((l) => l.role === "main");
    return m ? `${mainStatus(s, m)?.text}|${backupsStatus(s)?.text ?? ""}` : "";
  };
  const STATE_LABEL = { synced: "Connected", syncing: "Syncing…", "needs-permission": "Needs permission", locked: "Locked", error: "Error" };
  /** An encrypted location this browser has no key for: ask for its PIN or recovery key, then sync it. */
  const unlockLoc = (loc) => run("Unlock", async () => {
    if (!ctx.keyring) throw new Error("Encryption isn't available here.");
    const keyFile = await store.locationKeyFile(loc.id);
    if (!keyFile) throw new Error(`"${loc.name}" has no readable key file (keys.json).`);
    const ok = await openUnlockKeyDialog({ keyFile, keyring: ctx.keyring, intro: `"${loc.name}" is encrypted. Enter the PIN that was used for it, or its recovery key.` });
    if (!ok) return;
    await store.retryLocked();
    const l = st().locations.find((x) => x.id === loc.id);
    toast(l?.state === "locked" ? `"${loc.name}" is still locked: ${l.error}` : `Unlocked "${loc.name}".`, l?.state === "locked" ? "error" : "info");
  });

  const reconnectAll = () => run("Reconnect", async () => {
    disarm();
    const failed = await store.requestPermissions();
    if (failed.length) toast(`No access to ${failed.map((n) => `"${n}"`).join(", ")}. Changes stay in this browser until you reconnect.`, "error");
  });
  const disarm = () => {
    if (!armed) return;
    window.removeEventListener("pointerdown", armed, true);
    window.removeEventListener("keydown", armed, true);
    armed = null;
  };
  /** One user gesture anywhere asks for access to every location that needs it. */
  const arm = () => {
    disarm();
    armed = () => {
      disarm();
      resuming ??= reconnectAll().finally(() => {
        resuming = null;
      });
    };
    window.addEventListener("pointerdown", armed, true);
    window.addEventListener("keydown", armed, true);
  };

  // Titles for the warning lists: page title, or a row's first column value.
  const titleOf = async (c) => {
    const r = c.local ?? c.remote;
    if (c.collection === "pages") return r?.title || "Untitled";
    const db = r?.dbId ? await store.get("pages", r.dbId).catch(() => null) : null;
    const col = db?.columns?.[0];
    const v = col ? r?.values?.[col.id] : "";
    const name = v === undefined || v === null || v === "" ? "Untitled row" : String(v).slice(0, 80);
    return db ? `${name} (row in ${db.title || "Untitled"})` : name;
  };
  const conflictLine = (dir, c) => {
    const L = when(c.localAt);
    const R = when(c.remoteAt);
    if (dir === "push") {
      return {
        newer: `Folder: ${R} · here: ${L}`,
        "only-remote": `Only in the folder (${R}): push deletes it`,
        "deleted-locally": `Deleted here ${L} · changed in the folder ${R}`,
        "deleted-remotely": `Deleted in the folder ${R} · here: ${L}`
      }[c.reason];
    }
    return {
      newer: `Here: ${L} · folder: ${R}`,
      "only-local": `Only in this browser (${L}): pull removes it`,
      "deleted-locally": `Deleted here ${L} · folder copy ${R}`,
      "deleted-remotely": `Edited here ${L} · deleted in the folder ${R}`
    }[c.reason];
  };
  /** Ask before a one-way overwrite that would lose newer state. Resolves "cancel" | "force" | "merge". */
  const warnDialog = async (dir, list) => {
    const SHOW = 5;
    const titles = await Promise.all(list.slice(0, SHOW).map(titleOf));
    const folder = mainLoc()?.name ?? "the folder";
    const push = dir === "push";
    return new Promise((resolve) => {
      let answer = "cancel";
      openModal({
        title: push ? "The folder has newer changes" : "This browser has newer changes",
        content: h(
          "div",
          { class: "sync-warn" },
          h("p", {}, push
            ? `${plural(list.length, "item")} in "${folder}" changed after this browser's copy. Pushing replaces ${list.length === 1 ? "it" : "them"} with this browser's version.`
            : `${plural(list.length, "item")} in this browser ${list.length === 1 ? "is" : "are"} newer than in "${folder}". Pulling replaces ${list.length === 1 ? "it" : "them"} with the folder's version.`),
          h("ul", { class: "sync-warn-list" }, ...list.slice(0, SHOW).map((c, i) => h("li", {}, h("strong", {}, titles[i]), h("span", { class: "hint" }, conflictLine(dir, c))))),
          list.length > SHOW ? h("p", { class: "hint" }, `and ${list.length - SHOW} more.`) : null,
          h("p", { class: "hint" }, "Merge keeps the newest version of each item on both sides.")
        ),
        actions: [
          { label: "Cancel" },
          { label: "Merge Newest", run: () => void (answer = "merge") },
          { label: push ? "Push Anyway" : "Pull Anyway", class: "danger", run: () => void (answer = "force") }
        ],
        onClose: () => resolve(answer)
      });
    });
  };
  const summaryToast = (kind, c) => {
    const del = c.deleted ? `, ${c.deleted} deleted` : "";
    if (kind === "push") toast(c.pushed || c.deleted ? `Pushed ${c.pushed}${del} to "${mainLoc()?.name}".` : "Nothing to push: the folder already matches.");
    else if (kind === "pull") toast(c.pulled || c.deleted ? `Pulled ${c.pulled}${del} from "${mainLoc()?.name}".` : "Nothing to pull: this browser already matches.");
    else toast(c.pulled || c.pushed || c.deleted ? `Merged: ${c.pulled} loaded, ${c.pushed} saved${del}.` : "Everything is in sync.");
  };
  // One cooldown is shared by auto pulls, Pull and Push: while it runs the buttons show the seconds left.
  const coolLeft = () => {
    const until = live ? st().cooldownUntil : 0;
    return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
  };
  const coolLabel = (label) => (coolLeft() ? `${label} (${coolLeft()}s)` : label);
  /** Menu Pull / Push during the cooldown: say how long is left instead of doing nothing. */
  const coolWait = (label) => {
    const left = coolLeft();
    if (left) toast(`${label} is available in ${left}s: syncs are spaced out to stay within the storage service's limits.${st().unpushed ? ` ${plural(st().unpushed, "change")} waiting.` : ""}`);
    return !!left;
  };
  let coolTick = null;
  const watchCooldown = () => {
    if (coolTick || !coolLeft()) return;
    coolTick = setInterval(() => {
      if (!coolLeft()) {
        clearInterval(coolTick);
        coolTick = null;
      }
      ctx.redraw();
      renderDialog?.();
    }, 1000);
  };
  // Footer status: redraw when its text changes (the "N min ago" wording moves on the minute), never per second.
  let minuteTick = null;
  let minuteLabel = "";
  const watchMinutes = () => {
    minuteLabel = statusSig();
    if (minuteTick) return;
    minuteTick = setInterval(() => {
      const label = statusSig();
      if (!label) {
        clearInterval(minuteTick);
        minuteTick = null;
      }
      if (label !== minuteLabel) {
        minuteLabel = label;
        ctx.redraw();
        renderDialog?.();
      }
    }, 15000);
  };
  const transfer = (dir) => run(dir === "push" ? "Push" : "Pull", async () => {
    if (coolLeft()) return toast(`Wait ${coolLeft()} s, then Pull or Push again.`);
    await ctx.flush();
    transferring = dir === "push" ? "Pushing…" : "Pulling…";
    ctx.redraw();
    let r;
    try {
      r = await store[dir]();
    } finally {
      transferring = "";
      ctx.redraw();
    }
    if (r.applied) return summaryToast(dir, r.counts);
    const list = dir === "push" ? r.conflicts.newerRemote : r.conflicts.olderRemote;
    const answer = await warnDialog(dir, list);
    if (answer === "force") summaryToast(dir, (await store[dir]({ force: true })).counts);
    else if (answer === "merge") summaryToast("merge", (await store.syncNow()).counts);
  });
  const setMode = (mode) => run("Sync mode", async () => {
    await ctx.flush();
    await store.setMode(mode);
    toast(mode === "manual" ? "Manual sync: use Pull and Push to sync with the main location." : `Auto sync: changes are pushed every ${store.pushMinutes} min.`);
  });
  const setPushMinutes = (n) => run("Auto push", async () => {
    store.setPushMinutes(n);
  });
  const addFolder = (role) => run("Add location", async () => {
    let handle;
    try {
      handle = await globalThis.showDirectoryPicker({ id: "denotation-data", mode: "readwrite" });
    } catch (e) {
      if (aborted(e)) return;
      throw e;
    }
    await ctx.flush();
    let r;
    try {
      r = await store.addLocation(handle, { role });
    } catch (e) {
      if (e?.code !== "locked") throw e;
      const loc = st().locations.find((l) => l.state === "locked" && l.name === handle.name);
      if (loc && /unlock to sync/.test(loc.error)) return unlockLoc(loc);
      throw e;
    }
    const name = handle.name;
    if (role === "backup") toast(`Backing up to "${name}".`);
    else if (r.counts?.manual) toast(`"${name}" is the main location. Manual sync: use Pull or Push.`);
    else if (r.counts) connectedToast(name, r.counts);
    else toast(`Added "${name}". Click anywhere to allow access.`);
  });
  /**
   * Google Drive / OneDrive: ask for the workspace folder name (and, for Drive, where it lives), then sign in.
   * The sign-in popup must open inside the click, so the dialog's button starts it before anything is awaited.
   */
  const addCloud = (type, role) => {
    const label = CLOUD[type];
    const folder = h("input", { type: "text", class: "cloud-folder", value: "Denotation", maxlength: 60, autocomplete: "off", spellcheck: "false" });
    let space = "drive";
    const seg = h("div", { class: "seg cloud-space", role: "group", "aria-label": "Where in Google Drive" });
    const SPACE_HINT = {
      drive: "Denotation can only see the files it creates. The folder is visible in My Drive.",
      full: "Denotation can also see files that were already in this folder (added by hand, Drive for desktop or other apps), and only ever touches this folder. Google asks for access to your whole Drive; the site's Google project must list the \u201cdrive\u201d scope and your account as a test user.",
      appdata: "Denotation can only see the files it creates. The hidden app folder isn't visible in Drive (Drive settings \u203a Manage apps can delete it)."
    };
    const spaceHint = h("p", { class: "hint cloud-space-hint", "aria-live": "polite" });
    // Full access: the folder is picked in a browser after sign-in instead of typed here.
    const folderLabel = h("label", {}, "Workspace folder", folder);
    const pickHint = h("p", { class: "hint cloud-pick-hint" }, "After you sign in, choose a folder anywhere in My Drive (or create one there).");
    const roleHint = h("p", { class: "hint" });
    const drawSeg = () => {
      spaceHint.textContent = SPACE_HINT[space];
      const pick = type === "gdrive" && space === "full";
      folderLabel.hidden = pick;
      pickHint.hidden = !pick;
      roleHint.textContent = `${role === "main" ? "The main location syncs both ways." : "A backup only receives copies."} ${pick ? "Pick the same folder on every device." : "Use the same folder name on every device."}`;
      drawSegButtons();
    };
    const drawSegButtons = () => seg.replaceChildren(...[["drive", "Folder in My Drive"], ["full", "Full Access (Existing Files)"], ["appdata", "Hidden App Folder"]].map(([v, text]) => h("button", {
      type: "button",
      "aria-pressed": String(space === v),
      onClick: () => {
        space = v;
        drawSeg();
      }
    }, space === v ? ico("check") : null, text)));
    drawSeg();
    const nameFor = () => (type === "gdrive" ? gdriveName({ folder: cleanFolderName(folder.value), space }) : onedriveName({ folder: cleanFolderName(folder.value) }));
    const body = h("div", { class: "cloud-add" },
      folderLabel,
      type === "gdrive" ? pickHint : null,
      type === "gdrive" ? h("p", { class: "set-label" }, "Where") : null,
      type === "gdrive" ? seg : null,
      type === "gdrive" ? spaceHint : h("p", { class: "hint" }, "Files go to Apps \u203a Denotation in your OneDrive. Denotation can't see your other files."),
      roleHint);
    openModal({
      title: `${label} as ${role === "main" ? (mainLoc() ? "new main" : "main") : "backup"}`,
      content: body,
      actions: [
        { label: "Cancel" },
        { label: "Sign In", class: "primary cloud-signin", run: () => {
          if (type === "gdrive" && space === "full") return void finishPick(role, signInGdrivePick({ role })); // opens the popup now
          const name = cleanFolderName(folder.value);
          if (!name) throw new Error("Use a folder name of 1\u201360 characters without / \\ : * ? \" < > | # %.");
          if (st().locations.some((l) => l.type === type && l.name === nameFor())) throw new Error(`"${nameFor()}" is already connected.`);
          const opts = { folder: name, space, role };
          const started = type === "gdrive" ? connectGdrive(opts) : connectOnedrive(opts); // opens the popup now
          finishCloud(type, role, opts, started);
        } }
      ]
    });
    folder.focus();
  };
  const finishCloud = (type, role, opts, started) => run("Add location", async () => {
    let r;
    try {
      r = await started;
    } catch (e) {
      if (e?.code === "access_denied") return toast("Sign-in was cancelled.");
      if (e?.code !== "popup-blocked") throw e;
      const ok = await confirmDialog(`The sign-in window was blocked. Sign in to ${CLOUD[type]} in this tab instead? Denotation reloads when you come back, and adds the location then.`, { title: "Sign in in this tab", confirmLabel: "Continue", danger: false });
      if (!ok) return;
      await ctx.flush();
      await store.flush().catch(() => {});
      return void (type === "gdrive" ? connectGdrive({ ...opts, mode: "redirect" }) : connectOnedrive({ ...opts, mode: "redirect" }));
    }
    await addCloudHandle(type, role, r.handle);
  });
  /** Add a signed-in cloud location; its token is deleted again when adding fails. */
  const addCloudHandle = async (type, role, handle) => {
    await ctx.flush();
    let added;
    try {
      added = await store.addLocation(cloudProvider(handle), { role });
    } catch (e) {
      await tokenStore().delete(handle.tokenKey).catch(() => {});
      if (e?.code === "locked") {
        const loc = st().locations.find((l) => l.state === "locked" && l.type === type);
        if (loc && /unlock to sync/.test(loc.error)) return unlockLoc(loc);
      }
      throw e;
    }
    const loc = st().locations.find((l) => l.id === added.id);
    const name = loc?.name ?? CLOUD[type];
    if (loc?.state === "error") toast(`Added "${name}", but it failed: ${loc.error}`, "error");
    else if (role === "backup") toast(`Backing up to "${name}".`);
    else if (added.counts?.manual) toast(`"${name}" is the main location. Manual sync: use Pull or Push.`);
    else connectedToast(name, added.counts);
  };
  /** Google Drive full access: after the sign-in (popup, or a redirect when pop-ups are blocked) choose the folder. */
  const finishPick = (role, started) => run("Add location", async () => {
    let r;
    try {
      r = await started;
    } catch (e) {
      if (e?.code === "access_denied") return toast("Sign-in was cancelled.");
      if (e?.code !== "popup-blocked") throw e;
      const ok = await confirmDialog("The sign-in window was blocked. Sign in to Google Drive in this tab instead? Denotation reloads when you come back, and then asks for the folder.", { title: "Sign in in this tab", confirmLabel: "Continue", danger: false });
      if (!ok) return;
      await ctx.flush();
      await store.flush().catch(() => {});
      return void signInGdrivePick({ role, mode: "redirect" });
    }
    openFolderBrowser({ tokenKey: r.tokenKey, account: r.account, role });
  });
  /**
   * Browse My Drive's folders (full access) and pick the workspace folder, or create one in the folder shown.
   * Closing it without a pick deletes the sign-in, so nothing is left behind.
   */
  const openFolderBrowser = ({ tokenKey, account, role, change = null }) => {
    // change: { id, name, ownToken } for "Change folder". ownToken: the sign-in was made for this change (deleted on
    // cancel); otherwise it is the location's own sign-in and is kept.
    const ownToken = !change || change.ownToken;
    const forget = () => (ownToken ? tokenStore().delete(tokenKey).catch(() => {}) : null);
    const label = change ? "Change folder" : "Add location";
    let browser;
    try {
      browser = gdriveFolderBrowser(tokenKey);
    } catch (e) {
      forget();
      return toast(`Could not ${label.toLowerCase()}. ${e.message}`, "error");
    }
    const trail = [{ id: "root", name: "My Drive" }];
    const here = () => trail[trail.length - 1];
    let folders = [];
    let next = "";
    let seq = 0;
    let chosen = false;
    const status = h("p", { class: "hint gd-status", role: "status", "aria-live": "polite" });
    const crumbs = h("nav", { class: "gd-crumbs", "aria-label": "Folder path" });
    const list = h("ul", { class: "gd-list", "aria-label": "Folders" });
    const more = h("button", { type: "button", class: "chip-btn gd-more", hidden: true, onClick: () => load(true) }, "More Folders");
    const body = h("div", { class: "gd-browser" }, crumbs, status, list, more);
    const draw = () => {
      crumbs.replaceChildren(...trail.flatMap((c, i) => [
        i ? h("span", { class: "gd-sep", "aria-hidden": "true" }, "/") : null,
        i === trail.length - 1
          ? h("span", { class: "gd-here", "aria-current": "location" }, i ? null : ico("hard-drive"), c.name)
          : h("button", { type: "button", class: "chip-btn", onClick: () => go(i) }, i ? null : ico("hard-drive"), c.name)
      ]).filter(Boolean));
      list.replaceChildren(...folders.map((f) => h("li", {}, h("button", { type: "button", class: "gd-folder", "aria-label": `Open ${f.name}`, onClick: () => openSub(f) }, ico("folder"), h("span", { class: "gd-name" }, f.name), ico("chevron-right")))));
      more.hidden = !next;
    };
    // After the folder shown changes, the clicked button is gone: keep the keyboard focus inside the dialog.
    const refocus = () => {
      if (!body.isConnected || body.contains(document.activeElement)) return;
      (list.querySelector("button") ?? crumbs.querySelector("button"))?.focus();
    };
    const load = async (append = false) => {
      const my = ++seq;
      const at = here().id;
      if (!append) {
        folders = [];
        next = "";
        draw();
      }
      status.textContent = "Loading folders…";
      try {
        const r = await browser.list(at, append ? next : "");
        if (my !== seq) return; // a newer folder was opened meanwhile
        folders = append ? [...folders, ...r.folders] : r.folders;
        next = r.next;
        status.textContent = folders.length ? `${here().name}: ${plural(folders.length, "folder")}${next ? " (more below)" : ""}` : `${here().name}: no folders here.`;
        draw();
        refocus();
      } catch (e) {
        if (my === seq) status.textContent = `Couldn't list the folders: ${e?.message ?? e}`;
      }
    };
    const openSub = (f) => {
      trail.push(f);
      load();
    };
    const go = (i) => {
      trail.length = i + 1;
      load();
    };
    const newFolder = () => {
      const at = here();
      const input = h("input", { type: "text", class: "gd-new-name", value: "Denotation", maxlength: 60, autocomplete: "off", spellcheck: "false" });
      input.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        input.closest(".modal")?.querySelector(".modal-actions .primary")?.click();
      });
      openModal({
        title: "New folder",
        content: h("div", {}, h("label", {}, `Folder name (inside ${at.name})`, input)),
        actions: [
          { label: "Cancel" },
          { label: "Create", class: "primary", run: async () => {
            const name = cleanFolderName(input.value);
            if (!name) throw new Error("Use a folder name of 1–60 characters without / \\ : * ? \" < > | # %.");
            const made = await browser.create(name, at.id);
            if (here() === at && body.isConnected) openSub(made);
          } }
        ]
      });
      input.focus();
      input.select();
    };
    openModal({
      title: change ? `New folder for "${change.name}"` : "Choose the workspace folder",
      content: body,
      actions: [
        { label: "Cancel" },
        { label: "New Folder", class: "gd-new", run: () => {
          newFolder();
          return false;
        } },
        { label: "Use Folder", class: "primary gd-use", run: async () => {
          if (trail.length < 2) throw new Error("Open a folder first: My Drive itself can't be the workspace folder.");
          const cur = here();
          const handle = gdrivePickedHandle({ tokenKey, account, folderId: cur.id, name: cur.name, path: trail.slice(1).map((c) => pathSegment(c.name)).join("/") });
          if (!handle) throw new Error("That folder can't be used.");
          if (change) {
            // Another location's folder is refused here (the dialog stays open); the same folder is a no-op.
            const r = await store.checkLocationChange(change.id, cloudProvider(handle));
            if (r.unchanged) return void toast(`Already syncing with "${gdriveName(handle)}".`);
            chosen = true;
            run(label, () => applyFolderChange(change, handle, ownToken));
            return;
          }
          if (st().locations.some((l) => l.type === "gdrive" && l.name === gdriveName(handle))) throw new Error(`"${gdriveName(handle)}" is already connected.`);
          chosen = true;
          run("Add location", () => addCloudHandle("gdrive", role, handle));
        } }
      ],
      onClose: () => {
        seq++;
        if (!chosen) forget();
      }
    });
    load();
  };
  // ---------- "Change folder…" (a folder on this computer) ----------
  /** Pick another folder for a local folder location; same role, mode and interval, nothing in the old folder is touched. */
  const changeLocalFolder = (loc) => run("Change folder", async () => {
    let handle;
    try {
      handle = await globalThis.showDirectoryPicker({ id: "denotation-data", mode: "readwrite" });
    } catch (e) {
      if (aborted(e)) return;
      throw e;
    }
    await ctx.flush();
    const r = await store.changeLocation(loc.id, handle);
    const now = st().locations.find((l) => l.id === loc.id);
    if (r.unchanged) toast(`Already syncing with "${handle.name}".`);
    else if (r.needsPermission) toast(`Changed to "${handle.name}". Press Reconnect to allow access and start syncing.`);
    else if (now?.state === "error") toast(`Changed to "${handle.name}", but syncing failed: ${now.error}`, "error");
    else toast(`Now syncing with "${handle.name}".`);
  });
  // ---------- "Change folder…" (Google Drive) ----------
  /** Switch the location to the picked folder; a sign-in made for this change is deleted again if switching fails. */
  const applyFolderChange = async (change, handle, ownToken) => {
    await ctx.flush();
    let r;
    try {
      r = await store.changeLocation(change.id, cloudProvider(handle));
    } catch (e) {
      if (ownToken) await tokenStore().delete(handle.tokenKey).catch(() => {});
      throw e;
    }
    const name = gdriveName(handle);
    const loc = st().locations.find((l) => l.id === change.id);
    if (r.unchanged) {
      if (ownToken) await tokenStore().delete(handle.tokenKey).catch(() => {});
      toast(`Already syncing with "${name}".`);
    } else if (r.needsPermission) toast(`Changed to "${name}". Sign in to Google Drive to start syncing.`);
    else if (loc?.state === "error") toast(`Changed to "${name}", but syncing failed: ${loc.error}`, "error");
    else toast(`Now syncing with "${name}".`);
  };
  /** A sign-in with full access for a drive.file / app folder location (popup, or this tab when pop-ups are blocked). */
  const finishChangePick = (loc, hint, started) => run("Change folder", async () => {
    let r;
    try {
      r = await started;
    } catch (e) {
      if (e?.code === "access_denied") return toast("Sign-in was cancelled. The folder wasn't changed.");
      if (e?.code !== "popup-blocked") throw e;
      const ok = await confirmDialog("The sign-in window was blocked. Sign in to Google Drive in this tab instead? Denotation reloads when you come back, and then asks for the new folder.", { title: "Sign in in this tab", confirmLabel: "Continue", danger: false });
      if (!ok) return;
      await ctx.flush();
      await store.flush().catch(() => {});
      return void signInGdrivePick({ role: loc.role, locId: loc.id, loginHint: hint, mode: "redirect" });
    }
    resumeChangePick({ ...r, locId: loc.id });
  });
  /** After the full-access sign-in (popup or redirect): open the browser for that location, if it still exists. */
  const resumeChangePick = ({ tokenKey, account, locId }) => {
    const loc = st().locations.find((l) => l.id === locId && l.type === "gdrive");
    if (!loc) {
      tokenStore().delete(tokenKey).catch(() => {});
      return toast("Could not change the folder: that Google Drive location was removed. Nothing was changed.", "error");
    }
    openFolderBrowser({ tokenKey, account, role: loc.role, change: { id: loc.id, name: loc.name, ownToken: true } });
  };
  /**
   * "Change folder…" on a Google Drive location card. Full access: browse with the location's own sign-in (renewed
   * quietly, or after a click when it expired). Folder in My Drive / hidden app folder: offer full access first.
   */
  const changeFolder = (loc) => {
    const handle = store.locationHandle?.(loc.id);
    if (!handle || handle.cloud !== "gdrive") return toast("Could not change the folder: this location's settings couldn't be read. Remove the location and add it again.", "error");
    const hint = handle.account?.hint || undefined;
    if (handle.space === "full") {
      return void run("Change folder", async () => {
        const p = cloudProvider(handle);
        try {
          await p.ensureSignedIn(10 * 60_000); // the browser itself never renews
        } catch (e) {
          if (e?.name !== "NotAllowedError") throw e;
          const ok = await confirmDialog(`The Google Drive sign-in for "${loc.name}" has expired. Sign in again to choose another folder?`, { title: "Sign in again", confirmLabel: "Sign In", danger: false });
          if (!ok) return;
          if ((await p.permission(true)) !== "granted") return toast("Not signed in, so the folder wasn't changed.");
        }
        openFolderBrowser({ tokenKey: handle.tokenKey, account: handle.account, role: loc.role, change: { id: loc.id, name: loc.name, ownToken: false } });
      });
    }
    openModal({
      title: "Change folder",
      content: h("div", { class: "cloud-change" },
        h("p", {}, `"${loc.name}" uses ${handle.space === "appdata" ? "the hidden app folder" : "a folder in My Drive"}, where Denotation can only see the files it created. To choose any folder in My Drive, this location switches to full access.`),
        h("p", { class: "hint" }, "Google will ask for access to your whole Drive. Denotation still only reads and writes inside the folder you choose."),
        h("p", { class: "hint" }, `It stays the ${loc.role === "main" ? "main location" : "backup"} with the same sync settings. Nothing in the current folder is moved or deleted.`)),
      actions: [
        { label: "Cancel" },
        // Opens the sign-in popup inside this click.
        { label: "Sign In with Full Access", class: "primary cloud-change-go", run: () => void finishChangePick(loc, hint, signInGdrivePick({ role: loc.role, locId: loc.id, loginHint: hint })) }
      ]
    });
  };
  const makeMain = (loc) => run("Make main", async () => {
    const ok = await confirmDialog(`Make "${loc.name}" the main location? It syncs both ways from now on${mainLoc() ? ` and "${mainLoc().name}" becomes a backup` : ""}. ${store.mode === "manual" ? "Manual mode: nothing changes until you Pull or Push." : "The first sync keeps the newest version of each item."}`, { title: "Make main", confirmLabel: "Make Main", danger: false });
    if (!ok) return;
    await ctx.flush();
    toast(`Switching the main location to "${loc.name}"…`);
    let r;
    try {
      r = await store.makeMain(loc.id);
    } catch (e) {
      // Not reachable: checked before the switch, so nothing changed.
      if (e?.code === "unreachable") return toast(e.message, "error");
      // The roles switched but the first sync failed: say so (the error also shows on the location).
      const now = st().locations.find((l) => l.role === "main");
      if (aborted(e) || now?.id !== loc.id) throw e;
      return toast(`"${loc.name}" is now the main location, but the first sync failed: ${noStop(e?.message ?? e)}. Use Try Again in Storage.`, "error");
    }
    if (r.needsPermission) {
      arm();
      toast(`"${loc.name}" is now the main location. ${CLOUD[loc.type] ? "Sign in" : "Reconnect"} to start syncing.`);
    } else if (r.counts && !r.counts.manual) summaryToast("merge", r.counts);
    else toast(`"${loc.name}" is now the main location.`);
  });
  /** The main location stopped with an error: sync with it again. */
  const retryMain = (loc) => run("Sync", async () => {
    await ctx.flush();
    const c = await store.connect();
    const now = st().locations.find((l) => l.id === loc.id);
    if (now?.state === "error") return toast(`Still can't sync with "${loc.name}": ${noStop(now.error)}. Check your connection and try again.`, "error");
    if (c?.manual) toast(`Connected "${loc.name}". Manual sync: use Pull or Push.`);
    else connectedToast(loc.name, c);
  });
  const removeLoc = (loc) => run("Remove", async () => {
    const ok = await confirmDialog(`Stop using "${loc.name}"? Its files stay where they are, and your pages stay in this browser.`, { title: loc.role === "main" ? "Remove main location" : "Remove backup", confirmLabel: "Remove", danger: false });
    if (!ok) return;
    await store.flush().catch(() => {});
    await store.removeLocation(loc.id);
    toast(`Removed "${loc.name}".`);
  });
  const backupNowTo = (loc) => run("Back up", async () => {
    const note = toast(`Copying to "${loc.name}"…`, "info", { sticky: true });
    let r;
    try {
      await ctx.flush();
      r = await store.backupNow(loc.id);
    } finally {
      note?.remove();
    }
    if (r?.paused) toast(`Nothing was copied to "${loc.name}": encrypted storage is locked. Unlock the app, then try again.`, "error");
    else toast(`Copied to "${loc.name}".`);
  });
  const restoreFrom = (loc) => run("Restore", async () => {
    if (busyIds.has(loc.id)) return;
    busyIds.add(loc.id);
    renderDialog?.();
    const note = toast(`Reading the backup in "${loc.name}"…`, "info", { sticky: true });
    let b;
    let localNewest;
    try {
      await ctx.flush();
      [b, localNewest] = await Promise.all([store.readBackup(loc.id), store.localNewest()]);
    } finally {
      note?.remove();
      busyIds.delete(loc.id);
      renderDialog?.();
    }
    if (!b.count) throw new Error(`"${loc.name}" holds no pages to restore.`);
    const older = b.newest < localNewest;
    const ok = await confirmDialog(
      `"${loc.name}" was last changed ${when(b.newest)}; this browser was last changed ${when(localNewest)}. Restoring replaces ${plural(b.count, "page or row", "pages and rows")} here with the backup's version${older ? ", including newer edits made since" : ""}. Pages created after the backup are kept.`,
      { title: older ? "Restore an older backup?" : "Restore backup", confirmLabel: "Restore", danger: older }
    );
    if (!ok) return;
    await doImport(b.files, {});
  });

  // ---------- storage dialog ----------
  let renderDialog = null;
  const addMenu = (anchor) => openMenu(anchor, [
    { header: true, label: "Folder" },
    ...(folderSupported()
      ? [
        { label: mainLoc() ? "Folder as new main…" : "Folder as main…", icon: ico("folder-sync"), hint: mainLoc() ? "current main → backup" : "", onSelect: () => addFolder("main") },
        { label: "Folder as backup…", icon: ico("folder-output"), onSelect: () => addFolder("backup") }
      ]
      : [{ label: NO_FOLDERS, disabled: true }]),
    { header: true, label: "Cloud" },
    ...LOCATION_TYPES.filter((t) => CLOUD[t.type]).flatMap((t) => (locationTypeConfigured(t.type)
      ? [
        { label: mainLoc() ? `${t.label} as new main\u2026` : `${t.label} as main\u2026`, icon: ico("cloud-sync"), hint: mainLoc() ? "current main \u2192 backup" : "", onSelect: () => addCloud(t.type, "main") },
        { label: `${t.label} as backup\u2026`, icon: ico("cloud-upload"), onSelect: () => addCloud(t.type, "backup") }
      ]
      : [{ label: t.label, hint: "not available yet", title: NOT_CONFIGURED(t.label), icon: ico("cloud-off"), disabled: true }]))
  ], { width: 270 });
  const locRow = (loc) => {
    const isMain = loc.role === "main";
    const s = st();
    const type = LOCATION_TYPES.find((t) => t.type === loc.type)?.label ?? loc.type;
    const btn = (label, icon, onClick, cls = "", disabled = false, title = undefined) => h("button", { class: `chip-btn ${cls}`.trim(), onClick, disabled, title }, ico(icon), ` ${label}`);
    const copying = !isMain && loc.state === "syncing";
    const WAIT_COPY = "Wait for the copy to finish";
    const locked = loc.state === "locked";
    const needs = loc.state === "needs-permission" || locked;
    return h(
      "li",
      { class: `loc-row${isMain ? " main" : ""}` },
      h("div", { class: "loc-head" }, ico(locIcon(loc.type)), h("strong", { class: "loc-name" }, loc.name || type), h("span", { class: "chip" }, isMain ? "Main" : "Backup"), loc.encrypted ? h("span", { class: "chip enc-chip" }, ico("lock-keyhole"), " Encrypted") : null),
      h("div", { class: "hint loc-meta" }, `${type} · ${(CLOUD[loc.type] && loc.state === "needs-permission" ? "Signed out" : retrying(loc) ? "Retrying…" : copying ? "Copying…" : STATE_LABEL[loc.state]) ?? loc.state}${loc.error ? `: ${noStop(loc.error)}` : ""} · last ${isMain ? "synced" : "copied"} ${when(loc.lastSyncAt)}`),
      readProblemsText(loc.readProblems) ? h("div", { class: "hint loc-problems", role: "note" }, ico("info"), ` ${readProblemsText(loc.readProblems)}`) : null,
      loc.fileProblems?.length ? h("div", { class: "hint loc-problems", role: "note" }, ico("info"), ` ${plural(loc.fileProblems.length, "file")} couldn't be copied: ${loc.fileProblems.slice(0, 3).join("; ")}${loc.fileProblems.length > 3 ? ` and ${loc.fileProblems.length - 3} more` : ""}. They are tried again at the next sync.`) : null,
      isMain && !needs
        ? h(
          "div",
          { class: "seg loc-mode", role: "group", "aria-label": "Sync mode" },
          h("button", { "aria-pressed": String(s.mode === "auto"), onClick: () => setMode("auto") }, s.mode === "auto" ? ico("check") : null, "Auto"),
          h("button", { "aria-pressed": String(s.mode === "manual"), onClick: () => setMode("manual") }, s.mode === "manual" ? ico("check") : null, "Manual")
        )
        : null,
      isMain && !needs && s.mode === "auto"
        ? h(
          "div",
          { class: "loc-push" },
          h(
            "div",
            { class: "set-row" },
            h("label", { for: "loc-push-min" }, "Auto push every"),
            h(
              "select",
              { id: "loc-push-min", value: String(s.pushMinutes), onChange: (e) => setPushMinutes(Number(e.target.value)), onBlur: () => renderDialog?.() },
              ...PUSH_MINUTES.map((m) => h("option", { value: String(m) }, `${m} minutes`))
            )
          ),
          h("p", { class: "hint" }, "Pulls happen automatically when the folder has a newer version.")
        )
        : null,
      isMain && !needs && s.mode === "auto" && s.unpushed ? h("div", { class: "hint" }, autoPending(s)) : null,
      isMain && !needs && s.mode === "manual" && (s.unpushed || s.incoming)
        ? h("div", { class: "hint" }, [s.unpushed ? `${plural(s.unpushed, "change")} waiting, not pushed` : "", s.incoming ? "Folder has newer changes" : ""].filter(Boolean).join(" · "))
        : null,
      h(
        "div",
        { class: "loc-actions" },
        loc.state === "needs-permission" ? btn(CLOUD[loc.type] ? "Sign In" : "Reconnect", CLOUD[loc.type] ? "log-in" : "refresh-cw", reconnectAll) : null,
        locked && /unlock to sync/.test(loc.error) ? btn("Unlock", "lock-keyhole-open", () => unlockLoc(loc), "loc-unlock") : null,
        // During the cooldown these stay clickable and say how long is left, like the menu items.
        isMain && loc.state === "error" ? btn("Try Again", "refresh-cw", () => retryMain(loc), "loc-retry") : null,
        isMain && !needs ? btn(coolLabel("Pull"), "download", () => coolWait("Pull") || transfer("pull")) : null,
        isMain && !needs ? btn(coolLabel("Push"), "upload", () => coolWait("Push") || transfer("push")) : null,
        !isMain ? btn("Make Main", "folder-sync", () => makeMain(loc), "loc-make-main", copying, copying ? WAIT_COPY : undefined) : null,
        // A backup in error: the same copy, labelled as a retry.
        !isMain && !needs ? btn(loc.state === "error" ? "Try Again" : "Back Up Now", loc.state === "error" ? "refresh-cw" : "upload", () => backupNowTo(loc), "loc-backup", copying || !!s.job) : null,
        !isMain && !needs ? btn(busyIds.has(loc.id) ? "Reading…" : "Restore Backup", "rotate-ccw", () => restoreFrom(loc), "loc-restore", copying || busyIds.has(loc.id), copying ? WAIT_COPY : undefined) : null,
        loc.type === "gdrive" ? btn("Change Folder", "folder-pen", () => changeFolder(loc), "loc-change", loc.state === "syncing" || !!s.job) : null,
        !CLOUD[loc.type] && folderSupported() ? btn("Change Folder", "folder-pen", () => changeLocalFolder(loc), "loc-change", loc.state === "syncing" || !!s.job) : null,
        btn("Remove", "unplug", () => removeLoc(loc))
      )
    );
  };
  const openStorage = () => {
    const body = h("div", { class: "storage-dialog" });
    renderDialog = () => {
      // Don't rebuild under an open select (status ticks would close it); its blur re-renders.
      const active = document.activeElement;
      if (active?.tagName === "SELECT" && body.contains(active)) return;
      const locs = st().locations;
      const ordered = [...locs.filter((l) => l.role === "main"), ...locs.filter((l) => l.role === "backup")];
      body.replaceChildren(
        h("p", { class: "hint" }, "Pages are always kept in this browser. The main location syncs both ways (a folder inside Google Drive or OneDrive syncs across devices); backups only receive copies."),
        ordered.length ? h("ul", { class: "loc-list" }, ...ordered.map(locRow)) : h("p", {}, "No storage locations yet: pages are saved in this browser only.")
      );
    };
    renderDialog();
    openModal({
      title: "Storage",
      content: body,
      actions: [
        { label: "Add Location", class: "primary loc-add", run: () => {
          addMenu(document.querySelector(".modal-actions .loc-add"));
          return false;
        } },
        { label: "Close" }
      ],
      onClose: () => {
        renderDialog = null;
      }
    });
  };

  /** Boot: load the storage locations (migrating an old single folder). Never opens the picker. */
  async function init() {
    if (!live) return;
    store.onStatus(() => {
      watchCooldown();
      ctx.redraw();
      renderDialog?.();
    });
    store.onRemoteChange(() => ctx.onRemote());
    const warned = new Set();
    onCloudWarning((w) => {
      if (w?.type === "retrying") {
        const first = !retryingAt.has(w.label) || Date.now() - retryingAt.get(w.label) >= 20_000;
        retryingAt.set(w.label, Date.now());
        if (first) {
          ctx.redraw();
          renderDialog?.();
        }
        return;
      }
      if (w?.type !== "too-large" || warned.has(`${w.location}/${w.path}`)) return;
      warned.add(`${w.location}/${w.path}`);
      toast(`${w.path} is too large (${Math.ceil(w.size / 1048576)} MB) for "${w.location}" and wasn't copied there. It stays in this browser. Make the file smaller to sync it.`, "error");
    });
    const notice = takeRedirectNotice();
    if (notice) toast(notice.text, notice.kind === "error" ? "error" : "info");
    const pick = takePendingGdrivePick(); // a full-access redirect sign-in: choose its folder once storage is up
    try {
      const r = await store.init();
      if (r.needsPermission.length) arm();
    } finally {
      if (pick?.locId) resumeChangePick(pick); // "Change folder" signed in in this tab
      else if (pick) openFolderBrowser(pick);
      // Sign-in tokens left by a tab closed mid-pick or mid-sign-in (never one a location, this pick or an open tab uses).
      sweepOrphanTokens({ keep: pick ? [pick.tokenKey] : [] }).catch(() => {});
    }
  }

  // ---------- menus ----------
  // Grouped by what you get: a Denotation backup (restores exactly) or plain Markdown; then the same three places
  // (one file, a ZIP, a folder). Import reads any of them.
  const folderItem = (label, run) => folderSupported() ? { label, icon: ico("folder-output"), onSelect: run } : { label, icon: ico("folder-output"), hint: "Chrome or Edge", title: NO_FOLDERS, disabled: true };
  const exportItems = () => [
    { header: true, label: "Export \u00b7 Denotation backup" },
    { label: "JSON file", icon: ico("file-braces"), onSelect: exportJsonFile },
    { label: "ZIP file (Denotation)", icon: ico("file-archive"), onSelect: () => exportZip("json") },
    { label: "ZIP file with password\u2026", icon: ico("file-lock"), onSelect: openZipExport },
    folderItem("Folder (Denotation)\u2026", () => exportFolder("json")),
    { header: true, label: "Export \u00b7 Markdown" },
    { label: "ZIP file (Markdown)", icon: ico("file-archive"), onSelect: () => exportZip("markdown") },
    folderItem("Folder (Markdown)\u2026", () => exportFolder("markdown"))
  ];
  const importItems = () => [
    { header: true, label: "Import" },
    { label: "File\u2026 (.zip, .json, .md, .csv)", icon: ico("file-input"), onSelect: () => fileInput.click() },
    folderSupported()
      ? { label: "Folder\u2026", icon: ico("folder-input"), onSelect: importFolder }
      : { label: NO_FOLDERS, disabled: true }
  ];
  /** Entries for the sidebar's workspace (⋯) menu. */
  const menuItems = () => {
    const m = live ? mainLoc() : null;
    const ok = m && m.state !== "needs-permission" && m.state !== "locked";
    const s = live ? st() : {};
    return [
      { label: "Manage:", icon: ico("arrow-left-right"), items: [ctx.openExport ? { label: "Export\u2026", icon: ico("file-down"), hint: "PDF, Markdown, CSV", onSelect: () => ctx.openExport() } : null, ctx.openExport ? { separator: true } : null, ...exportItems(), { separator: true }, ...importItems()].filter(Boolean) },
      // During the cooldown the items stay clickable and say how long is left (a disabled item said nothing).
      ok ? { label: "Pull", icon: ico("download"), hint: coolLeft() ? `wait ${coolLeft()}s` : s.incoming ? "new" : "", onSelect: () => coolWait("Pull") || transfer("pull") } : null,
      ok ? { label: "Push", icon: ico("upload"), hint: coolLeft() ? `wait ${coolLeft()}s` : s.unpushed ? `${s.unpushed} pending` : "", onSelect: () => coolWait("Push") || transfer("push") } : null,
      m && m.state === "needs-permission" ? { label: "Reconnect storage", icon: ico("refresh-cw"), onSelect: reconnectAll } : null,
      m && m.state === "locked" ? { label: "Unlock storage…", icon: ico("lock-keyhole-open"), onSelect: () => unlockLoc(m) } : null
    ].filter(Boolean);
  };

  /** Footer pieces: storage line, notes, and the hidden import file input. */
  function footer({ where, user }) {
    const lines = [];
    const s = live ? st() : { state: "off", locations: [] };
    const m = s.locations.find((l) => l.role === "main");
    if (!m) {
      lines.push(h("div", { class: "side-store-line" }, h("span", { class: "side-store-name" }, where)));
      if (live) lines.push(h("button", { class: "sync-status", title: "Click to open Storage and add a folder or backup.", onClick: openStorage }, ico("hard-drive"), h("span", { class: "sync-status-text" }, "Pages are saved in this browser only")));
      const bs = backupsStatus(s);
      if (bs) lines.push(h("button", { class: "sync-status sync-backups", "aria-live": "polite", onClick: openStorage }, ico(bs.icon), h("span", { class: "sync-status-text" }, bs.text)));
    } else {
      const tip = "Pages sync with the main location and are cached in this browser. Click to open Storage.";
      lines.push(h("div", { class: "side-store-line", title: "Pages sync with the main location and are cached in this browser." }, ico(locIcon(m.type)), h("span", { class: "side-store-name" }, ` Main: ${m.name}`), user ? h("span", { class: "side-store-user" }, ` · ${user}`) : null));
      const ms = mainStatus(s, m);
      lines.push(h("button", { class: "sync-status sync-state", "aria-live": "polite", title: tip, onClick: openStorage }, ico(ms.icon), h("span", { class: "sync-status-text" }, ms.text)));
      if (s.mode === "manual" && m.state === "synced" && (s.unpushed || s.incoming)) {
        lines.push(h(
          "div",
          { class: "note sync-pending", role: "status" },
          s.incoming ? "Folder has newer changes " : "",
          s.incoming ? h("button", { onClick: () => coolWait("Pull") || transfer("pull") }, ico("download"), ` ${coolLabel("Pull")}`) : null,
          s.unpushed ? h("button", { onClick: () => coolWait("Push") || transfer("push") }, ico("upload"), ` ${coolLabel("Push")}`) : null
        ));
      }
      const bs = backupsStatus(s);
      if (bs) lines.push(h("button", { class: "sync-status sync-backups", "aria-live": "polite", title: "Backups are copies kept in other places. Click to open Storage.", onClick: openStorage }, ico(bs.icon), h("span", { class: "sync-status-text" }, bs.text)));
      watchMinutes();
    }
    const waiting = s.locations.filter((l) => l.state === "needs-permission");
    if (waiting.length) {
      lines.push(h(
        "div",
        { class: "note", role: "status" },
        waiting.every((l) => CLOUD[l.type]) ? `Sign in again to resume ${waiting.map((l) => `"${l.name}"`).join(", ")}. ` : `Click anywhere to resume ${waiting.map((l) => `"${l.name}"`).join(", ")}. `,
        h("button", { class: "folder-reconnect", onClick: reconnectAll }, ico("refresh-cw"), waiting.every((l) => CLOUD[l.type]) ? " Sign In" : " Reconnect")
      ));
    }
    for (const l of s.locations.filter((x) => x.state === "locked")) {
      lines.push(h(
        "div",
        { class: "note enc-locked", role: "status" },
        ico("lock-keyhole"), ` "${l.name}": ${/unlock to sync/.test(l.error) ? "Encrypted \u2014 unlock to sync." : l.error} `,
        /unlock to sync/.test(l.error) ? h("button", { class: "loc-unlock", onClick: () => unlockLoc(l) }, ico("lock-keyhole-open"), " Unlock") : null
      ));
    }
    if (s.job) lines.push(h("div", { class: "note", role: "status" }, `${s.job.target === "encrypted" ? "Encrypting" : "Decrypting"} "${s.job.name}": ${s.job.done} of ${s.job.total}\u2026`));
    for (const l of s.locations.filter((x) => x.state === "error")) {
      lines.push(h("div", { class: "note", role: "status" }, l.role === "main" ? `Sync with "${l.name}" stopped: ${noStop(l.error)}. Your changes are kept in this browser. Open Storage to try again.` : `Backup to "${l.name}" failed: ${noStop(l.error)}. Open Storage to try again.`));
    }
    return { lines, buttons: [], input: fileInput };
  }
  return { init, footer, menuItems, exportJsonFile, openStorage, storageHint: () => (live && mainLoc() ? (st().mode === "manual" ? "manual sync" : "auto sync") : "this browser") };
}
