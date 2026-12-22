# Design

The approved design for the guided review. The boards live in a private Claude artifact, "Guided review design"; `node design/build.mjs` draws the same boards into `design/boards/` from the sample change in `design/sample/` (git-pane PR 43, which is public).

## What was decided

| Question | Decision |
| --- | --- |
| Layout | Step through: one section at a time, with **Previous**, **Next** and **Reviewed, go to next**. |
| Diffs | The app's own diff view (`<Code format="diff">`), one per file. |
| Comments | One field at the end of each file. **Use selected lines** attaches the lines selected in the diff. Comments are drafts until they are sent together. |
| Guide model | Haiku 5.5 (`claude-haiku-5-5`). It took 13 to 25 seconds and 2 cents or less on real changes; Sonnet 5.6 took 5 to 12 seconds and 13 to 37 cents. |
| Offer | A row above the prompt. Nothing is sent to a model until its button is pressed. |

## The parts, top to bottom

1. **Header.** The change's title and **Full window**; then the file count, the base branch and the line counts.
2. **Progress.** A bar with one segment per section, as wide as its share of the changed lines: reviewed, current, or still to read. Under it, **Section 2 of 6, 1 reviewed** opens the list of sections, and the comment count sits at the right with **Send to Claude**.
3. **Section.** Title, Previous and Next, summary, then its files. A file's name folds its diff. Test files start folded.
4. **End of a section.** **Reviewed, go to next**, and the next section's title.
5. **Finish.** How many sections were reviewed, every comment with its file and lines, and **Send 2 comments to Claude**.

Full window puts the header, progress and section list in a column on the left. In the terminal, the header stays at the top and the buttons at the bottom while the section scrolls between them.

## What a pane can and can't do

Measured in the desktop app with a throwaway plugin on 2026-12-21. The code depends on these.

- **Lines in a native diff can't be pressed.** `$.ui.selection()` does return the text selected in one, which is how a comment finds its lines. The right-click menu doesn't offer a plugin's item over a pane, so it isn't used.
- **A repeated `placement: 'full'` is ignored.** After the person leaves full window, asking again does nothing until the pane has been opened once without a placement. The plugin always sends both.
- **A pane behind another tab reports `isShown: true`**, and opening it again doesn't bring it forward. Closing it and opening it does.
- **A desktop pane scrolls as a whole**, so nothing can stay pinned. In the terminal, one `overflowY="scroll"` box can.
- **One drawing holds 100,000 characters.** The pane draws one section at a time and splits long files into parts.
- **A field keeps its typed text and the pane its scroll position** across redraws. A field empties when it's drawn under a new key.
