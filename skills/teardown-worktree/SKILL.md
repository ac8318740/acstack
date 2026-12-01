---
name: teardown-worktree
description: "Retire finished git worktrees – move the orchestrator's pane back to the main repo workspace, remove the checkouts, delete the merged local and remote branches, and offer to clean rebuildable build outputs in worktrees that stay. Scans the whole repo, not just the current worktree. Use whenever the user says \"tear down the worktree\", \"clean up worktrees\", \"remove this worktree\", \"delete the worktree and branch\", \"clean up stale worktrees\", \"free disk space from old sessions\", or otherwise wants finished worktrees and their branches gone."
argument-hint: "[worktree name, or nothing to scan the whole repo]"
---

# Teardown worktree

Retire finished worktrees in this repository. After the user approves the plan, move this session's herdr pane to the main repo workspace, remove the approved worktrees, and delete their merged branches.

Keep this session running throughout. A verified herdr pane move permits removing its old checkout even when the agent's working directory (cwd) stays there. Warn before approval: later tools or exiting the agent may report a deleted-directory error. Preserve any checkout that still holds another session or terminal.

## When to use

Trigger on "tear down the worktree", "clean up worktrees", "remove this worktree", "delete the worktree and branch", "clean up stale worktrees". Also fair game straight after a merge, when the user says the work has shipped.

## Scope

One repo per run: the repo that owns the cwd. Resolve its main checkout from anywhere inside it:

```bash
dirname "$(git rev-parse --git-common-dir)"
```

Submodules are separate repos with their own worktrees and their own remote. If the repo has submodules carrying worktrees, say so. Offer a second run against each. Never scan them silently.

## 1. Build the plan

Remove nothing before the full plan is on screen and the user has approved it. That approval covers moving this session to the main checkout and carrying out the plan; no separate move approval is needed.

List every worktree of the repo:

```bash
git worktree list --porcelain
```

Skip the main checkout. First settle who hosts this session and who owns each checkout, then classify each remaining worktree on the five checks that follow.

### Which orchestrator hosts this session, and which one owns each checkout

Settle both before the five checks. A worktree orchestrator is a tool that opens panes and holds worktrees for you – herdr and Orca are the two this skill knows.

Two different facts drive this skill:

- The **host** is the orchestrator running this session's terminal. It decides how this session moves itself out in step 2.
- The **owner** is the orchestrator holding a checkout on disk. It decides which command step 3 runs against that checkout.

The rule in one line: the session's host creates a worktree, and the checkout's owner removes it.

Host and owner are often the same, and they do not have to be. A herdr pane can open a checkout Orca created. A checkout herdr created can outlive the pane that made it.

So read the owner per worktree, and never assume the host owns anything.

Neither tool sees the other's sessions. `herdr worktree list` never reports an Orca agent, and Orca's listing never reports a herdr pane. That is why the live-agent check below asks both tools about every candidate, whoever owns it.

A script shipped with the sibling `new-worktree` skill answers both questions. Run it rather than working it out by hand. `<plugin root>` is the `ACStack plugin root` line in your instructions; outside a Git repository, where that line is absent, use `$(dirname "$(dirname "$(dirname "$(readlink -f ~/.claude/acstack/bin/acstack)")")")`.

```bash
"<plugin root>/skills/new-worktree/detect-orchestrator.sh"          # the host
"<plugin root>/skills/new-worktree/detect-orchestrator.sh" <path>   # one checkout's owner
```

The script's header comment documents its six output lines. Both skills run the same detector, so they agree on the same host.

Run the script once with no argument to read `active`. Then run it once per worktree in the plan, passing that worktree's path, and read `owner` from each run.

Repeat a non-empty `warning` to the user verbatim, before anything else happens. Then let `active` decide how this session moves itself out in step 2. Let each checkout's `owner` decide how step 3 removes it.

If the script does not run (no output and a non-zero exit, usually a plugin older than the script), do not guess `active` or `owner`. Say so to the user, and treat every worktree as plain git.

### Owner

Read `owner` for each worktree, passing that worktree's path to the detector. The owner decides how step 3 removes the checkout:

- `herdr` – herdr holds this checkout. Step 3 removes it through herdr.
- `orca` – Orca holds this checkout. Step 3 removes it through Orca.
- `none` – plain git holds this checkout. Step 3 removes it with git.

Plain git is not a fallback for an Orca-owned checkout. It deletes the directory while Orca still holds a row for it in its sidebar, leaving that row pointing at nothing. That is the same failure the `Never` rule at the end of this file names for herdr.

Orca's own listing does not settle ownership either. `orca worktree list` also reports herdr and plain git checkouts when the user turns external visibility on. Trust the detector's `owner`.

### Uncommitted work

```bash
git -C <path> status --porcelain --ignore-submodules=all
```

`--ignore-submodules=all` is not optional. Without it, a submodule checked out ahead of its committed pointer reads as uncommitted work. Then every worktree in a repo with submodules looks dirty, and you never remove any of them.

Report pointer drift from `git -C <path> submodule status --recursive`. Inspect each initialized submodule recursively for uncommitted work and ignored preserve data under the same rules below, including before removal. A clean parent status cannot establish that its submodules are disposable; keep the checkout if a child check is incomplete.

Any output means keep by default. For a known stopped worker whose contributions shipped elsewhere, follow `workers.md` to account for every change, verify recovery, and obtain explicit discard approval. Otherwise skip and report; a merged branch tip does not prove dirty content was integrated.

### Ignored data

Removal deletes every file git ignores, forced or not, and the status check cannot see them. Follow `artifacts.md` step 1. Any preserve path, such as `.env` or Terraform state, means skip unless the user approves losing that named path.

Before any removal or build-output clean, check whether kept worktrees depend on the target (for example, through dependency symlinks). Keep it until any repair is approved and verified; deleting the target breaks those links. Recheck immediately before deletion.

### Merged

A branch counts as merged if it reached any integration branch the repo actually has. Check `origin/dev` first, then `origin/main`, using whichever exist:

```bash
git fetch origin --prune --quiet
git merge-base --is-ancestor <branch> origin/dev
git merge-base --is-ancestor <branch> origin/main
```

A squash merge leaves the branch tip unreachable from either, so the ancestor check alone will call shipped work unmerged. Fall back to the pull request:

```bash
gh pr list --head <branch> --state merged --json number,mergedAt
```

Merged by either test counts as merged. Merged by neither means skip. Report it.

### Live agent

Include this session's worktree in the plan if it passes the other checks. Mark its removal as conditional on step 2's host checks. For herdr, a verified pane move is enough; disclose any stale-cwd risk before approval. This session's presence alone does not disqualify it; every other session or terminal still blocks removal.

Beyond that, ask both orchestrators about every candidate, whoever owns it. Neither tool sees the other's sessions, and either one can hold a live agent in a checkout the other owns. One tool's silence is not an answer, so a check you skip is a session you may destroy.

Skip a tool only when this host does not have it. Read that from the detector's `declared_herdr` and `declared_orca`. A tool the host lacks holds no sessions.

Say in the plan which checks ran and which did not, once per worktree, so nobody reads a missing check as a passed check.

Ask herdr the way `herdr.md` step 1 says, and Orca the way `orca.md` step 1 says, whoever owns the checkout.

#### When the host has neither tool

Nothing holds agent state, so nothing can confirm liveness. Classification then rests on the uncommitted-work and merged checks alone.

### Show it

Print one table with seven columns: worktree, branch, whether the local branch goes, whether the remote branch goes, blocking panes, ignored data (each preserve path with its size, then the rebuildable total), and the reason.

Below the table, list the build outputs step 5 could clean in worktrees that stay. Then ask once: the user approves the removals and picks which cleans to run.

The blocking panes column names each pane that blocks the removal, pane id first and process name after – `w26:p2 claude` for example. Leave the cell empty when nothing blocks. The user then knows which pane to close.

## 2. Move this session out

After approval, follow the host's move procedure before removing anything:

- `active: herdr`: follow `herdr.md` step 2. Verify the same running session or terminal in the main repo workspace. Persistent cwd relocation is optional and does not block removal after a verified pane move.
- `active: orca`: follow `orca.md` step 2. Keep this session's checkout because Orca cannot move its terminal.
- `active: none`: there is no pane to move. Keep this session's checkout unless a supported persistent cwd change succeeds. Verify it with plain `pwd` and a relative file read in separate fresh tool calls.

If this session entered through `EnterWorktree`, use `ExitWorktree` with `action: "keep"` when available; step 3 owns removal. `EnterWorktree` cannot return to the main checkout. A shell `cd` affects only that shell unless the harness documents persistence. `git -C` changes one command's target.

Continue teardown in this session. Do not launch a replacement session, fork, or hand off. A failed or ambiguous pane move keeps this session's checkout and its branches; continue with other approved candidates where safe.

A herdr pane move does not change the agent's or parent shell's cwd. Deleting the old checkout may leave both in a deleted directory; do not promise an automatic reset or recreate the directory to hide the error.

When removing this session's checkout, finish all other approved removals and build-output cleans first. Then run its removal, applicable branch deletions, and final verification in one shell invocation beginning with `cd <main-root>`, using absolute checkout paths. Capture the results there: later tool calls may fail because their default cwd no longer exists.

## 3. Remove the worktrees

Every removal through herdr or plain git passes `--force`. Orca is the exception, and `orca.md` step 3 says why. `--force` is necessary here, not a shortcut.

Plain `git worktree remove` refuses on any worktree containing submodules with "working trees containing submodules cannot be moved or removed". That refusal hits every worktree in a repo that has them.

Use force only after step 1 proved the tree clean, or completed the explicit integrated-worker exception in `workers.md`, with ignored data rebuildable or approved for loss. Recheck status and ignored data immediately before removal; changes invalidate the plan.

The hard rule: never run `worktree remove --force` on a workspace that still holds a pane other than this session's own. Forcing waives herdr's own check, so the pane enumeration is the only guard left. Enumerate the panes again immediately before the call. Refuse the removal while any other pane remains.

Take the branch each checkout's `owner` names, not the branch `active` names. Decide per worktree: one checkout in the plan can belong to herdr while the next is plain git.

Before each removal, confirm the live-agent checks from step 1 still hold. Both tools, every time, because neither sees the other's sessions. A pane can open between the plan and the removal, so re-read the panes rather than trusting the plan.

For a checkout whose `owner` is `herdr`, follow `herdr.md` step 3.

For a checkout whose `owner` is `orca`, follow `orca.md` step 3. It never passes `--force`, and never removes an unmerged branch.

### Owner: none

Plain git, always – there is no workspace to weigh up:

```bash
git -C <main-root> worktree remove --force <path>
git -C <main-root> worktree prune
```

## 4. Delete the branches

Only for worktrees removed in step 3, and only for branches step 1 proved merged.

```bash
git -C <main-root> branch -d <branch>
git -C <main-root> push origin --delete <branch>
```

Skip the local delete for an Orca-owned checkout. `orca worktree rm` already deleted that branch in step 3, so run the remote delete alone.

Use `branch -d`, never `-D`. If `-d` refuses, the merge test was wrong. Stop and report rather than forcing.

Skip the remote delete when nobody ever pushed the branch, or when merging the pull request already deleted it. The `git fetch origin --prune` from step 1 keeps a branch GitHub already removed from looking like work to do.

## 5. Clean build outputs in kept worktrees

Only for worktrees that stay, whether step 1 skipped them or step 3 kept them, and only for the paths the user picked. Follow `artifacts.md` step 5. This step never retires a worktree, stops an agent, or closes a workspace.

## 6. Report

State what went and what stayed:

- Worktrees removed, with their branches
- Build outputs cleaned, with the space each freed, and the ones left because something was running
- Worktrees skipped, each with its reason: uncommitted work, preserve data it holds, an unmerged branch, a live agent or terminal, or the checkout this Orca terminal stands in
- Which live-agent checks ran against each worktree, and which did not, so nobody reads a missing check as a passed check
- Anything left for the user to decide

## Never

- Remove this session's checkout before step 2's host checks pass. A verified herdr pane move permits a stale cwd only with the disclosed risk covered by plan approval.
- Remove a worktree with another herdr pane's `working`, `blocked`, `idle`, or `done` agent. Exclude only this session's verified pane, which step 2 moves out.
- Decide on the workspace `agent_status` alone. List the panes and read `herdr pane process-info` for each one before removing.
- Read the workspace `agent_status` as this session's own verdict. Exclude only your verified current pane id (`herdr.md`), refreshed after any move.
- Remove a workspace that still holds a pane other than your own.
- Reach for `EnterWorktree` to get back to the main checkout. It rejects the main working tree.
- Force past unaccounted uncommitted changes or bypass the recovery and explicit approval required by `workers.md`.
- Read a clean status as proof the checkout holds nothing. It hides ignored files, and removal deletes them.
- Clean build outputs in a worktree with a live agent or process. Report the size instead.
- Remove a worktree, stop an agent, or delete a Docker volume only to reclaim disk space.
- Reach for `git branch -D` when `-d` refuses.
- Call a branch unmerged on the ancestor check alone. Check the pull request before deciding.
- Delete a remote branch with no merged pull request and no ancestor in an integration branch.
- Remove a worktree with plain git while herdr still holds a workspace for it. That leaves a sidebar row pointing at nothing.
- Scan a submodule's worktrees without saying so.
- Hard-code an orchestrator, or branch on an environment variable directly. Run the detector, then use `active` and `owner`.
- Remove a checkout with the branch `active` names. The owner removes, whoever hosts this session.
- Read one orchestrator's listing as the whole answer. Ask both before every removal.
- Swallow the detector's `warning`. Say it to the user before doing anything else.
- Run a tool the host does not have installed. A missing tool holds no sessions.
- Remove an Orca-owned checkout with plain git. Use `orca worktree rm` and leave Orca's sidebar in step.
- Pass `--force` to `orca worktree rm`. It waives the only safety checks left at that point.
- Call `orca worktree rm` on an unmerged branch. It deletes the branch with the checkout, and nothing asks first.
- Remove the checkout an Orca terminal is standing in. Orca cannot move that terminal out.
- Stop an Orca terminal during a teardown. Name it and let the user decide.
