import * as v from "vscode";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readlink, realpath } from "node:fs/promises";
import { confirm } from "./actions";
import type { OpenedResource } from "./moveFiles";
import { fileFields, indexed, type Row } from "./p4";
import type { Session } from "./session";
import { physicalDirectory, queryFiles } from "./unshelve";

const busy = new WeakSet<Session>();
const stale =
  "The workspace or selected files changed. Review the revert again.";
const identity = (r: Row) =>
  [
    r.serverAddress,
    r.serverID,
    r.serverRoot,
    r.clientName,
    r.clientRoot,
    r.userName,
    r.clientStream,
  ].join("\n");
const localKey = (p: string) =>
  process.platform === "linux" ? p : p.toLowerCase();

async function diskDigest(file: string) {
  try {
    const st = await lstat(file);
    const hash = createHash("sha256");
    if (st.isSymbolicLink())
      return (
        "link:" +
        hash.update(await readlink(file, { encoding: "buffer" })).digest("hex")
      );
    if (!st.isFile())
      throw new Error("Expected an ordinary file or symlink: " + file);
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return "file:" + hash.digest("hex");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw e;
  }
}

async function checkDirty(files: Row[]) {
  const dirty = v.workspace.textDocuments.filter(
    (doc) => doc.isDirty && doc.uri.scheme === "file",
  );
  if (!dirty.length) return;
  const paths = new Set(files.map((f) => localKey(f.clientFile)));
  // Editors can reach the same working file through a symlinked directory or filename.
  for (const file of files)
    paths.add(localKey(await physicalDirectory(file.clientFile)));
  for (const doc of dirty) {
    if (
      paths.has(localKey(doc.uri.fsPath)) ||
      paths.has(localKey(await physicalDirectory(doc.uri.fsPath)))
    )
      throw new Error(
        "Save or discard the unsaved edits in " +
          doc.fileName +
          " before reverting.",
      );
  }
}

export function revertOpened(
  s: Session,
  id: string,
  state?: v.SourceControlResourceState,
  ask = confirm,
) {
  return revertReviewed(s, id, ask, false, state);
}

export async function shelveAndRevert(s: Session, id: string, ask = confirm) {
  if (!/^[1-9]\d*$/.test(id))
    throw new Error("Select a numbered pending changelist to shelve and revert.");
  return revertReviewed(s, id, ask, true);
}

async function revertReviewed(
  s: Session,
  id: string,
  ask: typeof confirm,
  shelve: boolean,
  state?: v.SourceControlResourceState,
) {
  const { cwd, connectionId, generation, info } = s;
  if (!cwd || !/^(default|[1-9]\d*)$/.test(id))
    throw new Error("Select a pending changelist in this workspace.");
  const selected = (state as Partial<OpenedResource> | undefined)?.p4Source;
  if (
    state &&
    (state.resourceUri.scheme !== "file" ||
      !selected ||
      selected.change !== id ||
      selected.connectionId !== connectionId)
  )
    throw new Error(stale);
  const label = id === "default" ? "the default changelist" : "#" + id;
  async function checkConnection() {
    const [now] = await s.query(cwd, ["info"]);
    if (
      !now ||
      identity(now) !== identity(info) ||
      s.connectionId !== connectionId ||
      s.generation !== generation
    )
      throw new Error(stale);
  }
  await checkConnection();
  if (id !== "default") {
    const [form] = await s.query(cwd, ["describe", "-s", "-m", "1", id]);
    if (
      form?.status !== "pending" ||
      form.client !== info.clientName ||
      form.user !== info.userName
    )
      throw new Error(
        "Select a pending changelist owned by you in this workspace.",
      );
  }
  const opened = await s.query(cwd, ["opened", "-c", id]);
  const members = new Map(opened.map((row) => [row.depotFile, row]));
  if (selected && members.get(selected.depotFile)?.action !== selected.action)
    throw new Error(stale);
  const targets = selected ? [members.get(selected.depotFile)!] : opened;
  const seen = new Set<string>();
  const choices = [];
  for (const row of targets) {
    if (seen.has(row.depotFile)) continue;
    const pair = [row];
    if (row.action === "move/add" || row.action === "move/delete") {
      const mate = members.get(row.movedFile);
      if (
        mate?.movedFile !== row.depotFile ||
        mate.action !== (row.action === "move/add" ? "move/delete" : "move/add")
      )
        throw new Error("The full rename is no longer open in " + label + ".");
      pair.push(mate);
      if (row.action === "move/add") pair.reverse();
    }
    for (const file of pair) {
      if (
        !file.depotFile?.startsWith("//") ||
        /[@#*\r\n\0]|\.\.\.|%(?![\da-f]{2})/i.test(file.depotFile) ||
        file.change !== id ||
        file.client !== info.clientName ||
        file.user !== info.userName
      )
        throw new Error(stale);
      seen.add(file.depotFile);
    }
    choices.push({
      label: pair.map((f) => f.depotFile).join(" → "),
      description: pair.length === 2 ? "Undo rename" : row.action,
      files: pair,
      picked: true,
    });
  }
  if (!choices.length) {
    void v.window.showInformationMessage(
      "No opened files to " +
        (shelve ? "shelve and revert" : "revert") +
        " in " + label + ".",
    );
    return false;
  }
  const selection = state || shelve
    ? choices
    : await s.pages.pick(choices, {
        title: "Revert opened files in " + label,
        canPickMany: true,
        actionLabel: "Review revert",
        prompt:
          "Choose files to revert. Both sides of a rename are reviewed together.",
      });
  if (!selection?.length) return false;
  const files = selection.flatMap((choice) => choice.files);
  const names = files.map((row) => row.depotFile);
  const readShelf = async () => {
    const [form] = await s.query(cwd, ["describe", "-S", "-s", id]);
    if (
      form?.change !== id ||
      form.status !== "pending" ||
      form.user !== info.userName ||
      form.client !== info.clientName
    )
      throw new Error(stale);
    const rows = new Map(
      indexed(form, "depotFile", [...fileFields, "digest"]).map((r) => [
        r.depotFile,
        r,
      ]),
    );
    return names.map((name) => rows.get(name));
  };
  const read = async () => {
    await checkConnection();
    if (shelve) {
      const current = await s.query(cwd, ["opened", "-c", id]);
      if (
        current.length !== names.length ||
        current.some((row) => !members.has(row.depotFile))
      )
        throw new Error(stale);
    }
    const [rows, plan] = await Promise.all([
      queryFiles(
        s,
        cwd,
        [
          "fstat",
          "-Ro",
          "-T",
          "depotFile,clientFile,isMapped,action,actionOwner,change,movedFile,haveRev,workRev,type,unresolved,resolved",
        ],
        names,
      ),
      queryFiles(s, cwd, ["revert", "-n", "-c", id], names),
    ]);
    const byDepot = new Map(rows.map((r) => [r.depotFile, r]));
    const planned = new Map(
      plan.filter((r) => r.depotFile).map((r) => [r.depotFile, r]),
    );
    if (planned.size !== names.length || byDepot.size !== names.length)
      throw new Error(stale);
    const root = await realpath(info.clientRoot);
    const stamps = [];
    for (const original of files) {
      const current = byDepot.get(original.depotFile),
        step = planned.get(original.depotFile);
      if (
        !current ||
        !step ||
        current.action !== original.action ||
        step.oldAction !== original.action ||
        current.change !== id ||
        current.actionOwner !== info.userName ||
        current.isMapped === undefined ||
        !path.isAbsolute(current.clientFile) ||
        (original.action.startsWith("move/") &&
          current.movedFile !== original.movedFile)
      )
        throw new Error(stale);
      if (
        selected?.depotFile === current.depotFile &&
        state &&
        v.Uri.file(current.clientFile).toString() !==
          state.resourceUri.toString()
      )
        throw new Error(stale);
      const dir = await physicalDirectory(path.dirname(current.clientFile));
      const relative = path.relative(root, dir);
      if (
        relative === ".." ||
        relative.startsWith(".." + path.sep) ||
        path.isAbsolute(relative)
      )
        throw new Error(
          "The local path resolves outside the connected client: " +
            current.clientFile,
        );
      const digest = await diskDigest(current.clientFile);
      // Shelving a deletion records the action without storing bytes at that path.
      if (
        shelve &&
        (current.action === "delete" || current.action === "move/delete") &&
        digest !== "absent"
      )
        throw new Error(
          "Move the local file aside before shelving and reverting its deletion: " +
            current.clientFile,
        );
      stamps.push([current, step.action, dir, digest]);
    }
    await checkDirty(rows);
    return { rows, key: JSON.stringify(stamps) };
  };
  const preview = await read();
  const previousShelf = shelve ? await readShelf() : [];
  const overwrites = previousShelf.flatMap((row) => (row ? [row.depotFile] : []));
  const effects: Record<string, string> = {
    add: "Stop tracking the add and keep the local file",
    edit: "Discard edits and restore synced content",
    delete: "Restore the deleted file",
    "move/delete": "Restore the original path",
    "move/add": "Remove the renamed path",
  };
  const effectsDetail = preview.rows
    .map(
      (r) =>
        (effects[r.action] ?? "Undo " + r.action) +
        " · " +
        r.depotFile +
        "\n" +
        r.clientFile,
    )
    .join("\n\n");
  const detail = shelve
    ? [
        "Save the opened files on the Perforce shelf before reverting their workspace changes.",
        ...(overwrites.length
          ? ["Replace these existing shelved versions:\n" + overwrites.join("\n")]
          : []),
        effectsDetail,
      ].join("\n\n")
    : effectsDetail;
  const count = names.length + (names.length === 1 ? " file" : " files");
  const action = shelve ? "Shelve and revert" : "Revert";
  if (
    !(await ask(
      action + " " + count + " in " + label + "?",
      detail,
      shelve ? "Shelve and revert" : "Revert files",
    ))
  )
    return false;
  if (busy.has(s))
    throw new Error("A revert is already applying in this workspace.");
  busy.add(s);
  const mutation = { timeout: 15 * 60 * 1000, includeWarnings: true };
  let stage: "review" | "shelve" | "revert" = "review";
  let shelfVerified = false;
  try {
    const latest = await read();
    if (latest.key !== preview.key || s.generation !== generation)
      throw new Error(stale);

    if (shelve) {
      if (JSON.stringify(await readShelf()) !== JSON.stringify(previousShelf))
        throw new Error("The existing shelf changed. Review the operation again.");
      if (s.generation !== generation) throw new Error(stale);
      stage = "shelve";
      const args = ["shelve", "-Af", "-c", id];
      if (overwrites.length) args.push("-f");
      const result = await v.window.withProgress(
        {
          location: v.ProgressLocation.Notification,
          title: "Shelving " + count + " in " + label,
        },
        () => queryFiles(s, cwd, args, names, mutation),
      );
      const written = new Map(result.map((row) => [row.depotFile, row]));
      const pending = new Map(latest.rows.map((row) => [row.depotFile, row]));
      const saved = await readShelf();
      if (
        result.some((row) => row.severity !== undefined) ||
        saved.some((row, index) => {
          const file = pending.get(names[index])!;
          const result = written.get(file.depotFile);
          return (
            result?.action !== file.action ||
            !row ||
            row.action !== file.action ||
            row.type !== file.type
          );
        })
      )
        throw new Error("Perforce did not confirm shelving every opened file.");
      shelfVerified = true;
      if ((await read()).key !== preview.key) throw new Error(stale);
      if (JSON.stringify(await readShelf()) !== JSON.stringify(saved))
        throw new Error("The shelf changed before the files could be reverted.");
      if (s.generation !== generation) throw new Error(stale);
    }

    stage = "revert";
    try {
      await queryFiles(s, cwd, ["revert", "-c", id], names, mutation);
      const remaining = await queryFiles(s, cwd, ["opened"], names);
      if (remaining.some((r) => r.depotFile))
        throw new Error("One or more selected files are still open.");
      void v.window.setStatusBarMessage(
        "$(check) " +
          (shelve ? "Shelved and reverted " : "Reverted ") +
          count +
          " in " +
          label,
        5000,
      );
      return true;
    } catch (e) {
      throw new Error(
        (shelve ? "The files were shelved in " + label + ". " : "") +
          "Check the pending files before retrying. Perforce may have reverted part of the selection. " +
          (e instanceof Error ? e.message : String(e)),
      );
    }
  } catch (e) {
    if (stage !== "shelve") throw e;
    throw new Error(
      (shelfVerified
        ? "Shelved the files in " + label + ". "
        : "Check the shelf in " + label + " before retrying. ") +
        "No files were reverted. " +
        (e instanceof Error ? e.message : String(e)),
    );
  } finally {
    if (stage !== "review") s.changed.fire();
    busy.delete(s);
  }
}
