import * as v from "vscode";
import * as path from "node:path";
import { revisionData, type Session } from "./session";

type Pair = { depot: string; original: v.Uri; modified: v.Uri };
type Side = "original" | "modified";
type Match = {
  pair: Pair;
  side: Side;
  range: v.Range;
  text: string;
  preview: string;
  tab: v.Tab;
  generation: number;
};

const resultLimit = 1000;
const batchSize = 4;
const stale = "The changelist diff changed. Search it again.";
const activeTab = () => v.window.tabGroups.activeTabGroup.activeTab;
// The native editor appends a localized file count to the changelist title.
const changeLabel = (tab: v.Tab) =>
  /^(#[1-9]\d*|Default changelist)(?:\s*\([^\r\n]*\))?$/.exec(tab.label)?.[1];

function pairsFor(tab: v.Tab): Pair[] | undefined {
  if (!changeLabel(tab)) return;
  // VS Code exposes the multi-diff inputs at runtime, ahead of the public types.
  const pairs = (tab.input as { textDiffs?: unknown } | null)?.textDiffs;
  if (!Array.isArray(pairs) || !pairs.length) return;
  const files: Pair[] = [];
  try {
    for (const { original, modified } of pairs) {
      if (
        !(original instanceof v.Uri) ||
        original.scheme !== "p4-revision" ||
        !(modified instanceof v.Uri) ||
        !["file", "p4-revision"].includes(modified.scheme)
      )
        return;
      const { depot, cwd } = revisionData(original);
      if (modified.scheme === "p4-revision") {
        const right = revisionData(modified);
        if (right.depot !== depot || right.cwd !== cwd) return;
      }
      files.push({ depot, original, modified });
    }
  } catch {
    return;
  }
  return files;
}

export class ChangeDiffSearch implements v.Disposable {
  private readonly listeners: v.Disposable[];
  private readonly queries = new WeakMap<v.Tab, string>();

  constructor(private readonly session: Session) {
    const update = () => {
      const tab = activeTab();
      return v.commands.executeCommand(
        "setContext",
        "p4Workbench.changelistDiffActive",
        Boolean(tab && pairsFor(tab)),
      );
    };
    this.listeners = [
      v.window.tabGroups.onDidChangeTabs(update),
      v.window.tabGroups.onDidChangeTabGroups(update),
    ];
    void update();
  }

  dispose() {
    for (const listener of this.listeners) listener.dispose();
  }

  async find() {
    const tab = activeTab();
    if (!tab || !pairsFor(tab))
      throw new Error("Open a changelist's multi-file diff first.");
    const query = await v.window.showInputBox({
      title: "Find in Changelist Diff · " + tab.label,
      prompt: "Search the text on both sides of every file",
      placeHolder: "Enter text to find",
      value: this.queries.get(tab),
    });
    if (!query) return;
    if (tab !== activeTab()) throw new Error(stale);
    this.queries.set(tab, query);
    const result = await v.window.withProgress(
      {
        location: v.ProgressLocation.Notification,
        title: "Searching changelist diff " + tab.label,
        cancellable: true,
      },
      (_progress, token) => this.search(query, token),
    );
    if (!result) return;
    const { matches, total, skipped } = result;
    const skippedNote = skipped
      ? " · Unreadable text in " + skipped + (skipped === 1 ? " file" : " files")
      : "";
    if (!total) {
      void v.window.showInformationMessage(
        "No matches in the changelist diff" + skippedNote + ".",
      );
      return;
    }
    const chosen = await v.window.showQuickPick(
      matches.map((match) => ({
        label:
          path.posix.basename(match.pair.depot) + ":" +
          (match.range.start.line + 1),
        description: match.side === "original" ? "Before" : "After",
        detail: match.pair.depot + " · " + match.preview,
        match,
      })),
      {
        title:
          (matches.length < total ? "First " + matches.length + " of " : "") +
          total + (total === 1 ? " match" : " matches") + skippedNote,
        placeHolder: "Select a match to open its file diff",
        matchOnDescription: true,
        matchOnDetail: true,
      },
    );
    if (chosen) await this.reveal(chosen.match);
  }

  async search(query: string, token?: v.CancellationToken) {
    const tab = activeTab();
    const pairs = tab && pairsFor(tab);
    if (!tab || !pairs) throw new Error("Open a changelist's multi-file diff first.");
    if (!query) throw new Error("Enter text to find.");
    const generation = this.session.generation;
    const pattern = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matches: Match[] = [];
    let total = 0;
    let skipped = 0;

    const scan = async (pair: Pair, side: Side) => {
      let doc: v.TextDocument;
      try {
        doc = await v.workspace.openTextDocument(pair[side]);
      } catch {
        return;
      }
      const results: Match[] = [];
      let count = 0;
      for (const hit of doc.getText().matchAll(new RegExp(pattern, "giu"))) {
        count++;
        if (token?.isCancellationRequested) break;
        if (results.length >= resultLimit - matches.length) continue;
        const range = new v.Range(
          doc.positionAt(hit.index),
          doc.positionAt(hit.index + hit[0].length),
        );
        const preview = doc.lineAt(range.start.line).text
          .slice(Math.max(0, range.start.character - 45), range.start.character + 110)
          .trim();
        results.push({
          pair, side, range, preview, tab, generation, text: hit[0],
        });
      }
      return { count, results };
    };

    for (let i = 0; i < pairs.length; i += batchSize) {
      if (token?.isCancellationRequested) return;
      if (generation !== this.session.generation) throw new Error(stale);
      const batch = await Promise.all(
        pairs.slice(i, i + batchSize).map((pair) =>
          Promise.all([scan(pair, "original"), scan(pair, "modified")]),
        ),
      );
      for (const sides of batch) {
        if (sides.some((side) => !side)) skipped++;
        for (const side of sides) {
          if (!side) continue;
          total += side.count;
          matches.push(...side.results.slice(0, resultLimit - matches.length));
        }
      }
    }
    if (token?.isCancellationRequested) return;
    if (generation !== this.session.generation || tab !== activeTab())
      throw new Error(stale);
    return { matches, total, skipped };
  }

  async reveal(match: Match) {
    const { tab, pair, side, range } = match;
    if (!v.window.tabGroups.all.some((group) => group.tabs.includes(tab)))
      throw new Error(stale);
    const document = await v.workspace.openTextDocument(pair[side]);
    if (
      this.session.generation !== match.generation ||
      document.getText(range) !== match.text
    )
      throw new Error(stale);
    const title = path.posix.basename(pair.depot) + " · " + changeLabel(tab);
    const viewColumn = tab.group.viewColumn;
    await v.commands.executeCommand(
      "vscode.diff",
      pair.original,
      pair.modified,
      title,
      {
        viewColumn,
        preview: false,
        selection: side === "modified" ? range : undefined,
      },
    );
    if (side === "original") {
      await v.commands.executeCommand("workbench.action.focusFirstSideEditor");
      const before = pair.original.toString();
      const editor = [v.window.activeTextEditor, ...v.window.visibleTextEditors]
        .find((editor) => editor?.document.uri.toString() === before);
      if (editor) {
        editor.selection = new v.Selection(range.start, range.end);
        editor.revealRange(range, v.TextEditorRevealType.InCenterIfOutsideViewport);
      } else {
        await v.window.showTextDocument(document, {
          viewColumn,
          preview: false,
          selection: range,
        });
      }
    }
  }
}
