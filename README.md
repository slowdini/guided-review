# guided-review

A Claude Code plugin that walks you through Claude's changes before you open a pull request. A guide groups the changes into sections in reading order. Each section has a short summary, its diffs, and a field under every file for comments that go back to Claude.

It works in the Claude desktop app's Code tab and in the terminal.

## Use

When Claude finishes a turn that changed files, a row above the prompt offers **Start guided review**, as long as there are at least 20 changed lines to read. Nothing is sent to a model until you press it. **Not now** hides the row until the code changes again.

To start a review at any other time, run `/guided-review`. It reviews what is there, whoever wrote it.

In the pane:

1. Read a section, then press **Reviewed, go to next**. **Previous** and **Next** move without marking anything, and **Section 1 of 6** opens the list of sections.
2. Comment on a file in the field under its diff. To comment on certain lines, select them in the diff and press **Use selected lines** first.
3. Press **Send to Claude** when you're done. Your comments go as one message, each with its file, lines and the code it's about. Claude is asked to answer questions without changing code, and to make the changes you ask for.

In the desktop app, **Full window** gives the review the whole window, with the list of sections beside the diffs. In the terminal, Tab and Shift+Tab move between the controls, and Up and Down scroll the diff. The buttons at the bottom are the closest with Shift+Tab.

### When the code changes

The pane keeps showing the version the guide was written for, and says which files have changed since. **Update guide** writes a new guide. Sections whose changes are the same keep their reviewed mark, and your comments follow their lines.

The review and its comments are saved with the conversation, so they come back when you resume it.

## What it reviews

Everything that isn't on the remote's default branch yet: commits, staged and unstaged edits, and untracked files. In a repository with no remote, the changes are compared with the local default branch, or with the last commit when you're on that branch.

Lockfiles, generated files and binary files are listed without a diff, and aren't sent to the model.

When the session's folder holds several repositories, a picker in the pane chooses between the ones with changes. Only the largest change gets a guide right away. The others have a **Write the guide** button.

## What the model gets

One call to Haiku 5.5 writes the guide. It has no tools and doesn't see what Claude said, so it describes the changes from the code itself. It gets:

- The diff, up to 300,000 characters. Past that, the largest files are cut short, and the pane names them.
- The subjects of the commits under review.
- The messages you sent in the session, for the reason behind the changes.
- The text of the tickets those messages name. Claude has often read a ticket through a connector such as Linear, and the plugin keeps that text. It reads a GitHub issue itself, with `gh`. The pane names any linked ticket that nothing has read.

A guide takes 5 to 35 seconds and uses your Claude usage: about 2 cents' worth for a change of 1,600 lines, and less for smaller ones. If the call fails, the pane says why, offers **Try again**, and still shows every file's diff.

No change is ever hidden: whatever the guide leaves out is in a section named **Not covered by the guide**.

## Requirements

- **git 2.25 or later**, required.
- **GitHub CLI (`gh`)**, optional, signed in with `gh auth login`. It's only used to read GitHub issues you link to.

## Install

At the prompt of a Claude Code session in a terminal:

```
/plugin install guided-review --marketplace slowdini/guided-review
```

From a shell:

```bash
claude plugin install guided-review --marketplace slowdini/guided-review
```

In the desktop app, click **+** next to the prompt box, then **Plugins** > **Add marketplace**, enter `slowdini/guided-review`, then **Add plugin**.

To try a clone of this repository in one session without installing it, run this from its folder:

```bash
claude --plugin-dir ./plugin
```

## Options

| Option          | Default            | What it does                                                                          |
| --------------- | ------------------ | ------------------------------------------------------------------------------------- |
| `guideModel`    | `claude-haiku-5-5` | The model that writes the guide: a full model id, or an alias such as `sonnet`.       |
| `guideEffort`   | `medium`           | How hard the model thinks: `low`, `medium`, `high`, `xhigh` or `max`.                 |
| `offer`         | `true`             | Shows the row above the prompt after a turn that changed files.                       |
| `offerMinLines` | `20`               | The fewest changed lines a review is offered for. `/guided-review` works at any size. |

## Limits

- Lines in a diff can't be pressed, so a comment finds its lines through the text you selected.
- It doesn't show diffs side by side, review other people's pull requests, or post comments to GitHub or Linear.
- Your answer to **Not now** and the text in a field you haven't added yet last for the session only.

## Development

```bash
npm ci
```

```bash
npm test
```

The design and the facts about panes the code depends on are in [design/README.md](design/README.md).

Open pull requests against `dev`, the default branch. Installs come from `main`, which a release merges `dev` into. [RELEASE.md](RELEASE.md) covers how to make one.

## License

MIT. See [LICENSE](LICENSE).
