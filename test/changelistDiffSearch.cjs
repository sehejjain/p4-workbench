const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const v = require("vscode");
const { descriptions, newChangeSpec } = require("./changes.cjs");

exports.testChangelistDiffSearch = async function (api, cwd) {
  const { session, changeDiffSearch: finder } = api;
  const folder = fs.mkdtempSync(path.join(cwd, "changelist-find-"));
  const disk = (name) => path.join(folder, name);
  const depot = (name) => "//depot/" + path.basename(folder) + "/" + name;
  const raw = (args, input) => session.raw(cwd, args, { input });
  const create = async (description) =>
    (await raw(["change", "-i"], newChangeSpec(description))).match(
      /Change (\d+) created/,
    )[1];
  const removed = "removed.txt",
    added = "added.txt",
    excluded = "excluded.txt";
  fs.writeFileSync(disk(removed), "context\nold [NeEdLe] removed\n");
  fs.writeFileSync(disk(added), "baseline\nplain needle without brackets\n");
  fs.writeFileSync(disk(excluded), "unrelated baseline\n");
  await raw(["add", disk(removed), disk(added), disk(excluded)]);
  await raw(["submit", "-d", descriptions.first, depot("...")]);
  const change = await create(descriptions.shelf);
  const other = await create(descriptions.second);
  const tabs = new Set();
  const activeTab = () => v.window.tabGroups.activeTabGroup.activeTab;
  const selection = (range) => [
    range.start.line,
    range.start.character,
    range.end.line,
    range.end.character,
  ];
  let document;

  async function eventually(check, message) {
    for (let i = 0; i < 100; i++) {
      const result = check();
      if (result) return result;
      await delay(20);
    }
    assert.fail(message);
  }

  async function find() {
    await v.commands.executeCommand("p4Workbench.review", cwd, change, "pending");
    tabs.add(
      await eventually(
        () => {
          const tab = activeTab();
          if (
            tab?.label.includes("#" + change) &&
            tab.input?.textDiffs?.length === 2
          )
            return tab;
        },
        "Expected the active changelist's two-file diff",
      ),
    );
    const result = await finder.search("[needLe]");
    assert.equal(result.total, 2);
    assert.equal(result.matches.length, 2);
    assert.equal(result.skipped, 0);
    return result.matches;
  }

  async function checkReveal(match) {
    await finder.reveal(match);
    const tab = activeTab();
    assert.ok(tab.input instanceof v.TabInputTextDiff);
    tabs.add(tab);
    assert.equal(tab.input.original.toString(), match.pair.original.toString());
    assert.equal(tab.input.modified.toString(), match.pair.modified.toString());
    await eventually(
      () =>
        v.window.visibleTextEditors.some(
          (editor) =>
            editor.document.uri.toString() === match.pair[match.side].toString() &&
            editor.selection.start.isEqual(match.range.start) &&
            editor.selection.end.isEqual(match.range.end),
        ),
      "Expected the matching text selected on the " + match.side + " side",
    );
  }

  try {
    await raw(["edit", "-c", change, depot(removed), depot(added)]);
    await raw(["edit", "-c", other, depot(excluded)]);
    fs.writeFileSync(disk(removed), "context\nreplacement\n");
    fs.writeFileSync(disk(excluded), "unrelated [NEEDLE] working text\n");
    const uri = v.Uri.file(disk(added));
    document = await v.workspace.openTextDocument(uri);
    await v.window.showTextDocument(document, { preview: false });
    tabs.add(activeTab());
    const edit = new v.WorkspaceEdit();
    edit.insert(uri, new v.Position(1, 0), "added [NEEDLE] unsaved\n");
    assert.ok(await v.workspace.applyEdit(edit));
    assert.ok(document.isDirty);
    assert.doesNotMatch(fs.readFileSync(disk(added), "utf8"), /\[needle\]/i);

    const hits = await find();
    const original = hits.find((item) => item.side === "original");
    const modified = hits.find((item) => item.side === "modified");
    assert.equal(original?.pair.depot, depot(removed));
    assert.deepEqual(selection(original.range), [1, 4, 1, 12]);
    assert.equal(modified?.pair.depot, depot(added));
    assert.deepEqual(selection(modified.range), [1, 6, 1, 14]);
    const allFiles = activeTab();
    await checkReveal(original);
    assert.ok(allFiles.group.tabs.includes(allFiles));
    await checkReveal((await find()).find((item) => item.side === "modified"));
  } finally {
    if (document?.isDirty) {
      await v.window.showTextDocument(document, { preview: false });
      tabs.add(activeTab());
      await v.commands.executeCommand("workbench.action.files.revert");
    }
    const open = v.window.tabGroups.all.flatMap((group) => group.tabs);
    await v.window.tabGroups.close(
      [...tabs].filter((tab) => open.includes(tab)),
    );
    for (const id of [change, other]) {
      const work = await session.query(cwd, ["opened", "-c", id, depot("...")]);
      if (work.some((row) => row.depotFile))
        await raw(["revert", "-c", id, depot("...")]);
      await raw(["change", "-d", id]);
    }
  }
};
