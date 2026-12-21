# P4 Workbench

[![Install from Visual Studio Marketplace](https://img.shields.io/badge/Visual%20Studio%20Marketplace-Install-0078d4)](https://marketplace.visualstudio.com/items?itemName=sehejjain.p4-workbench)
[![Install from Open VSX](https://img.shields.io/badge/Open%20VSX-Install-6f42c1)](https://open-vsx.org/extension/sehejjain/p4-workbench)

Review Perforce shelves, trace lines to their originating changelists, and manage your workspace from VS Code.

## Get started

Use VS Code 1.146 or later, or an Open VSX editor compatible with that VS Code version.

- **VS Code.** Search **Extensions** for **P4 Workbench** (`sehejjain.p4-workbench`) and select **Install**. From a terminal with the VS Code CLI, run `code --install-extension sehejjain.p4-workbench`. [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=sehejjain.p4-workbench)
- **Open VSX.** In an editor that uses Open VSX, search **Extensions** for **P4 Workbench** and install `sehejjain.p4-workbench`. [Open VSX listing](https://open-vsx.org/extension/sehejjain/p4-workbench)
- **Manual VSIX.** Download the `.vsix` asset, run **Extensions: Install from VSIX…** from the Command Palette, and select the file. [GitHub Releases](https://github.com/sehejjain/p4-workbench/releases/latest)

Install the P4 command-line client on the machine running the extension host. In your workspace terminal, run `p4 info` to check the user, client and client root. Use `p4 login` if your authentication provider requires an interactive sign-in. [Download the P4 client](https://www.perforce.com/downloads/helix-command-line-client-p4)

Open and trust the workspace folder. P4 Workbench discovers the client and populates **Source Control**. Use **Connect or Switch Workspace** to choose a different client. If VS Code cannot find `p4`, set **P4 Workbench › Executable** in User Settings to its full path. Select the Perforce status item for connection details, sign-in, refresh, or workspace switching.

## Review a shelf and submit your changes

Compare a shelved revision with your working file before deciding which changes to keep. These screenshots use a disposable Perforce depot with sample data.

![Source Control shows a pending Perforce changelist and a side-by-side diff comparing its shelved retry policy with the working copy.](https://github.com/user-attachments/assets/badab0e0-2f1c-4d21-853c-6fbd0519a88f)

1. In **Source Control → Perforce Changelists**, expand **Shelved**. Open a shelf file to compare it with its depot base, or choose **Compare Shelf with Working File** to see how your edits differ.
2. Choose **Unshelve Selected Files…** to preview and take only the files you need. Choose **Unshelve Entire Changelist…** to include the shelf’s stream specification.
3. Review your pending changelist in **Source Control**. Select an opened file to compare it, or use **Open Changelist Diff** to review the group. Use **Move Selected Files to Changelist…** to regroup files. Choose **Submit Changelist** when ready. For the default changelist, enter a description in the Source Control input and press **Ctrl+Enter** (**Cmd+Enter** on macOS).

Use **Find Changelists** to search submitted changes, pending changes or shelves. **Open Changelist Details** shows the full description, linked jobs and a filterable file list. Set **Code Review URL** to copy links to your team’s review server.

In **Open Changelist Diff**, press **Ctrl+F** (**Cmd+F** on macOS) or select **Find in Changelist Diff…**. It searches both sides of every file, including unsaved working edits. Select a result to open its file diff at the matching line.

To set work aside, right-click a numbered pending changelist in **Source Control** and choose **Shelve and Revert…**. Confirm the files to shelve and which existing shelf entries will be replaced. The workspace changes are reverted after Perforce confirms the shelf. Files opened for add stay on disk as untracked files.

## Edit or reload a changelist description

Select the pencil on a pending changelist to open its full specification, or use **Rename Changelist…** to edit its first line. Saving the specification keeps a local draft. Select **Apply Changes** above the description to update Perforce.

![A pending changelist specification with Apply Changes and Refresh from Perforce above the description.](https://github.com/user-attachments/assets/ad0c9f26-e4a4-4eab-98f4-a6b40598db10)

Select the **Reload Changelist from Server** refresh button in the editor toolbar, choose the same action from the editor’s **…** menu, or select **Refresh from Perforce** above the description. You can also run **P4 Workbench: Reload Changelist from Server** from the Command Palette. This fetches the current server specification and asks before replacing a changed draft.

Pending descriptions in **Source Control** refresh every 30 seconds by default while connected. Window focus and `p4 change` in an integrated terminal with shell integration can also request a check. Set `p4Workbench.changelistDescriptionRefreshInterval` to **0** for event-only checks. Use the Source Control **Refresh** button or its **…** menu action to update files and shelves too.

## Trace a line through file history

Open a tracked file and run **P4 Workbench: Open Perforce Time-Lapse**. Drag the revision slider in **Source Control → Perforce Time-Lapse** to see the file at each submitted revision. Select the changelist subject to review the submitted change.

![Perforce Time-Lapse shows the revision slider beside a TypeScript file annotated with its originating changelists.](https://github.com/user-attachments/assets/e617c40d-6866-47bb-9ec7-94721cd70f99)

- Use **Annotate Line** or **Annotate File** to see originating changelists in the editor. Hover a line for its author and depot revision, or choose **Reveal Line Changelist** to open the corresponding change in **Perforce Changelists**.
- Open **Perforce History** to compare a revision with its predecessor or with your working copy, including unsaved edits. Use **Show File Integration History** for submitted integration records.
- Use **Compare Folders** to review two local or depot folders in a native multi-file diff. It supports up to 2,000 files per side and reports skipped binary files and text files over 8 MiB.

## Manage workspaces and integrations

- **Open another client.** Run **P4 Workbench: Open Workspace Hub**. Expand a client to find saved `.code-workspace` files under its accessible roots, or open its root folder directly. In a multi-root window, **Connect or Switch Workspace** changes the sidebar connection. File commands use the selected file’s directory.
- **Sync and reconcile.** Preview sync, reconcile and resolve operations before choosing which files to apply. Use **Reconcile Entire Perforce Workspace…** to include the connected client’s mappings beyond the open folder. Checkout on save and automatic add or delete are opt-in under **Open P4 Workbench Settings**.
- **Browse specs and streams.** In **Perforce Workspace**, browse client mappings, depots, jobs, labels and branch mappings. Edit a spec in the text editor and run **Apply Edited Specification**. Use **Open Stream Map** to inspect stream relationships or switch streams.
- **Review a branch integration.** Expand a mapping under **Branch mappings** and choose **Forward** or **Reverse**. **Outstanding changelists** shows source changes with revisions left to integrate. **Preview integration** shows target files and lets you compare them with incoming revisions. Use **Open for Integration in Changelist** to open a file at the reviewed revision, then preview any required resolves.
- **Open graphical Perforce tools.** **Open in P4V** uses the optional `p4vc` executable for graphical conflict resolution, image time-lapse, revision graphs and code reviews.

### Share review context with an agent

Select lines in a tracked file or submitted revision and run **Pin Perforce Review Context for Chat**. Reference `#p4ReviewContext` in compatible VS Code chat, or run **Copy Pinned Review Context** for a terminal agent. A branch integration preview also lets you pin a file and its incoming revision.

Select **P4 review context** in the status bar to inspect the exact JSON. The pin contains depot paths and revision metadata. It excludes file contents and connection credentials. A chat provider can receive the pinned metadata when the chat uses the tool.

P4 Workbench has no telemetry or hosted service. It reads revisions and changelist metadata through your configured P4 client. Submitting or shelving sends the selected work to your Perforce server.

## Upgrade an existing installation

- **P4 Workbench (`sehejjain.p4-workbench`).** Select **Update** in **Extensions**, or install a newer VSIX over the existing copy. VS Code disables automatic updates by default for VSIX installs. Enable **Auto Update** from the extension’s menu to get future marketplace updates automatically. Review custom `perforce.*` settings and keybindings from older builds if you used them. [VS Code extension updates](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace#_extension-auto-update)
- **Depot Studio (`sehejjain.depot-studio`).** Apply pending changelist drafts or copy their text before switching. VS Code stores drafts and workspace preferences separately for each extension ID. Disable Depot Studio, install P4 Workbench and reconnect. Update custom settings and keybindings from `depotStudio.*` to their `p4Workbench.*` equivalents.

## Development

Use Node.js 24 or later.

```sh
npm ci
npm test
npm run package
```

Press F5 to launch an Extension Development Host. Run `npm run test:integration` with `p4` and `p4d` on PATH, or set `P4_BIN` and `P4D_BIN` to their paths. The suite uses a disposable Perforce server and an isolated VS Code profile. Set `VSCODE_BIN` to use an existing VS Code executable or `P4_WORKBENCH_VSIX` to test an installed package.

## Credits

Workspace Hub follows VS Code’s recent-workspace list. Changelist searches and draft specifications stay open in editor tabs, following VS Code’s Search Editor. [Recent workspaces](https://github.com/microsoft/vscode/blob/b02eaa0ea4f0b0150b16488a3e6c291249cb646e/src/vs/workbench/contrib/welcomeGettingStarted/browser/gettingStarted.ts#L1116-L1157) · [Search Editor](https://code.visualstudio.com/docs/editing/codebasics#_search-editor)

The named changelist forms, description selection and explicit Apply action drew inspiration from Matt Crouch’s continuation of Stef Levesque’s Perforce for VS Code extension. Perforce’s P4V release notes and command reference inform the workflows. [Perforce for VS Code](https://github.com/mjcrouch/vscode-perforce) · [P4V release notes](https://help.perforce.com/helix-core/release-notes/current/p4vnotes.txt) · [P4 command reference](https://help.perforce.com/helix-core/server-apps/cmdref/current/Content/CmdRef/commands.html)
