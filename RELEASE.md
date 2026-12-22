# Releases

Work merges into `dev`, the default branch. Installs come from `main`, so it reaches users when a release merges `dev` into `main`.

## How it works

- **The marketplace entry pins the plugin to `main`.** In `.claude-plugin/marketplace.json`, the plugin's source is this repository's `plugin/` folder at `ref: "main"`. An install reads the marketplace file from the default branch, but the plugin's code always comes from `main`.
- **The version lives in `plugin/.claude-plugin/plugin.json`.** Claude Code updates an installed plugin when it changes, so every release raises it. The **Release guard** check fails a pull request into `main` whose version isn't newer than the latest `v*` tag.
- **A merge into `main` is the release.** `.github/workflows/release.yml` tags the merge commit `vX.Y.Z` and publishes a GitHub release.

## Before a release

List what has to be checked by hand before a release, one item per line. `create-release-pr` reads this list and asks about each item before it proposes a version. With no list, it asks nothing.

- `npm run typecheck` passes in a checkout that Claude Code has loaded with `claude --plugin-dir ./plugin`. CI can't load the plugin to write the types it needs, so it doesn't typecheck.
- A review works from the offer row to **Send to Claude** in the terminal and in the desktop app, there also with **Full window** and a comment on selected lines.

## Cutting a release

1. Run the **Release PR** workflow with the new version, either from the Actions tab or from a shell:

   ```bash
   gh workflow run release-pr.yml -f version=X.Y.Z
   ```

   It raises the version on `dev`, pushes that commit, and opens a `dev` → `main` pull request titled "Release vX.Y.Z".

2. Replace the placeholder in that pull request's body with the release notes. The body becomes the GitHub release's notes. If the placeholder is left in, the release uses GitHub's generated notes instead.
3. Once **Checks** and **Release guard** pass, a repository admin merges the pull request. `main` takes merge commits only: a squash or rebase merge would give `main` commits that `dev` doesn't have, and the next release pull request would conflict.
4. `release.yml` tags `vX.Y.Z` and publishes the release.

`dev` doesn't need `main` merged back into it afterwards. `main` only gains merge commits, whose content `dev` already has.

## Hotfixes

To ship a fix without releasing everything on `dev`:

1. Branch `hotfix/<name>` from `main`.
2. Make the fix and raise the version in `plugin/.claude-plugin/plugin.json` in the same branch.
3. Open a pull request into `main`. A repository admin reads it and merges it. No rule asks for an approval here, and a pull request can change the workflows its own checks run from, so this is the only review the fix gets. The release is tagged as usual.
4. Bring the fix and the new version back into `dev`: branch from `main`, open a pull request from that branch into `dev`, and merge it with a merge commit, so the next release pull request doesn't conflict. The ruleset on `dev` wants an approval from someone other than whoever pushed the branch. Where an agent works as a GitHub App bot, have the bot push the branch and open the pull request, and approve it yourself. Where nobody else can approve it, merge it past the rules yourself: `gh pr merge <number> --merge --admin`.

## One-time setup

These are in place. They're listed so they can be checked or rebuilt.

- **Default branch:** `dev`.
- **Ruleset on `dev`:**
  - Requires a pull request with one approval, and the **Checks** status check.
  - Blocks force pushes and deletion.
  - Repository admins can bypass it, which lets the Release PR workflow push its version commit.
- **Ruleset on `main`:**
  - Requires a pull request merged with a merge commit, and the **Checks** and **Release guard** status checks.
  - Blocks force pushes and deletion.
  - Nobody can bypass it.
- **Ruleset on who updates `main`:**
  - Only repository admins can merge into `main`. The ruleset above asks for no approval, because the release pull request is opened with the owner's token and nobody can approve their own pull request. Without this ruleset, anyone with write access could release by merging a pull request of their own, a GitHub App bot included.
  - Admins are exempt from this ruleset and from nothing else, so their merge still waits for the checks.
- No ruleset requires a branch to be up to date before merging.
- **`RELEASE_PR_TOKEN` secret:** a fine-grained personal access token limited to this repository, with read and write access to Contents and Pull requests, kept as a secret of the `release-pr` environment. Only `dev` may deploy to that environment, so a workflow pushed to any other branch can't read the token. The Release PR workflow pushes and opens its pull request with it, because pushes and pull requests made with the default `GITHUB_TOKEN` don't trigger CI.
- **`RELEASE_PR_TOKEN_EXPIRES` variable:** the date the token runs out, as `YYYY-MM-DD`. GitHub doesn't show a secret's expiry, so this is what warns before the release workflow stops working. Set it again whenever the token is renewed.

## Trying unreleased work

Run a checkout of `dev` with `claude --plugin-dir ./plugin` from the repository's folder. Installing from the marketplace always gives what is on `main`.
