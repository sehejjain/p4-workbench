const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { descriptions, newChangeSpec } = require("./changes.cjs");

exports.testShelveAndRevert = async function (api, cwd) {
  const { session } = api;
  const raw = (args, input) => session.raw(cwd, args, { input });
  const create = async (description) =>
    (await raw(["change", "-i"], newChangeSpec(description))).match(
      /Change (\d+) created/,
    )[1];
  const folder = fs.mkdtempSync(path.join(cwd, "shelve-and-revert-"));
  const disk = (name) => path.join(folder, name);
  const depot = (name) => "//depot/" + path.basename(folder) + "/" + name;
  const write = (name, text) => fs.writeFileSync(disk(name), text);
  const read = (name) => fs.readFileSync(disk(name), "utf8");
  const editName = "edit @#%.txt";
  const edit = depot("edit %40%23%25.txt");
  const before = depot("before.txt");
  const after = depot("after.txt");
  const added = depot("added.txt");
  const unrelated = depot("unrelated.txt");
  const shelfOnly = depot("shelf-only.txt");
  const deleted = depot("deleted.txt");

  write(editName, "submitted content\n");
  write("before.txt", "original path\n");
  write("unrelated.txt", "unrelated submitted content\n");
  write("deleted.txt", "submitted content before deletion\n");
  await raw([
    "add",
    "-f",
    disk(editName),
    disk("before.txt"),
    disk("unrelated.txt"),
    disk("deleted.txt"),
  ]);
  await raw(["submit", "-d", descriptions.first, depot("...")]);
  const id = await create(descriptions.shelf);
  const other = await create(descriptions.second);
  const opened = async (change) =>
    (await session.query(cwd, ["opened", "-c", change]))
      .map((row) => row.depotFile)
      .sort();
  const shelvedText = (file) => raw(["print", "-q", file + "@=" + id]);
  const originalQuery = session.query;
  const approve = async (title, detail) => {
    assert.ok(title.includes("#" + id));
    for (const file of [edit, before, after, added])
      assert.ok(detail.includes(file), file);
    return true;
  };
  const run = () => api.shelveAndRevert(id, approve);
  const isWrite = (args, command) =>
    args.includes(command) && !args.includes("-n");
  try {
    await raw(["delete", "-c", id, deleted]);
    const recreated = "local content recreated after opening for delete\n";
    write("deleted.txt", recreated);
    await assert.rejects(
      api.shelveAndRevert(id, () => assert.fail("The shelf would omit local edits")),
      /move the local file aside/i,
    );
    assert.equal(read("deleted.txt"), recreated);
    assert.deepEqual(await opened(id), [deleted]);
    await raw(["revert", "-c", id, deleted]);

    await raw(["edit", "-c", id, edit]);
    write(editName, "earlier shelf content\n");
    write("shelf-only.txt", "preserve the old shelf entry\n");
    await raw(["add", "-c", id, shelfOnly]);
    await raw(["shelve", "-c", id]);
    await raw(["revert", "-c", id, shelfOnly]);

    write(editName, "reviewed local content\n");
    await raw(["edit", "-c", id, before]);
    await raw(["move", "-c", id, before, after]);
    write("after.txt", "renamed local content\n");
    write("added.txt", "added local content\n");
    await raw(["add", "-c", id, added]);
    await raw(["edit", "-c", other, unrelated]);
    write("unrelated.txt", "unrelated local content\n");
    const original = [edit, before, after, added].sort();
    assert.deepEqual(await opened(id), original);

    let attemptedShelf = false;
    session.query = async function (dir, args, options) {
      if (isWrite(args, "shelve")) {
        attemptedShelf = true;
        return [];
      }
      assert.ok(!isWrite(args, "revert"), "No revert after an incomplete shelf");
      return originalQuery.call(this, dir, args, options);
    };
    await assert.rejects(run(), /shelv/i);
    assert.ok(attemptedShelf);
    assert.deepEqual(await opened(id), original);
    assert.equal(read(editName), "reviewed local content\n");
    assert.equal(await shelvedText(edit), "earlier shelf content\n");

    session.query = async function (dir, args, options) {
      assert.ok(!isWrite(args, "revert"), "No revert after a new local edit");
      const result = await originalQuery.call(this, dir, args, options);
      if (isWrite(args, "shelve"))
        write(editName, "new edits made after shelving\n");
      return result;
    };
    await assert.rejects(run(), /shelv|changed/i);
    assert.deepEqual(await opened(id), original);
    assert.equal(read(editName), "new edits made after shelving\n");
    assert.equal(await shelvedText(edit), "reviewed local content\n");

    let justShelved = false;
    session.query = async function (dir, args, options) {
      assert.ok(!isWrite(args, "revert"), "No revert after the shelf changed");
      if (justShelved && args.includes("revert") && args.includes("-n")) {
        justShelved = false;
        const saved = read(editName);
        write(editName, "concurrent shelf content\n");
        try {
          await raw(["shelve", "-f", "-c", id, edit]);
        } finally {
          write(editName, saved);
        }
      }
      const result = await originalQuery.call(this, dir, args, options);
      if (isWrite(args, "shelve")) justShelved = true;
      return result;
    };
    await assert.rejects(run(), /the shelf changed/i);
    assert.deepEqual(await opened(id), original);
    assert.equal(read(editName), "new edits made after shelving\n");
    assert.equal(await shelvedText(edit), "concurrent shelf content\n");

    session.query = originalQuery;
    assert.equal(await run(), true);
    assert.deepEqual(await opened(id), []);
    assert.deepEqual(await opened(other), [unrelated]);
    assert.equal(read(editName), "submitted content\n");
    assert.equal(read("before.txt"), "original path\n");
    assert.ok(!fs.existsSync(disk("after.txt")));
    assert.equal(read("added.txt"), "added local content\n");
    assert.equal(read("unrelated.txt"), "unrelated local content\n");
    assert.equal(await shelvedText(edit), "new edits made after shelving\n");
    assert.equal(await shelvedText(after), "renamed local content\n");
    assert.equal(await shelvedText(added), "added local content\n");
    assert.equal(await shelvedText(shelfOnly), "preserve the old shelf entry\n");
  } finally {
    session.query = originalQuery;
    for (const change of [id, other]) {
      if ((await opened(change)).length)
        await raw(["revert", "-c", change, depot("...")]);
      const [shelf] = await session.query(cwd, [
        "describe",
        "-S",
        "-s",
        change,
      ]);
      if (shelf?.depotFile0) await raw(["shelve", "-d", "-c", change]);
      await raw(["change", "-d", change]);
    }
    fs.rmSync(disk("added.txt"), { force: true });
    fs.rmSync(disk("shelf-only.txt"), { force: true });
  }
};
