---
name: teardown-worktree
description: Clean up finished or stale Git worktrees, merged local and remote branches, or rebuildable outputs from old sessions. Ask before deletion.
argument-hint: "[worktree name, or 'all' to sweep the whole repo]"
---

# Teardown worktree

Remove finished worktrees and their merged branches. `acstack teardown` does the checking and the removing. You choose the scope, explain the exceptions, and get the approval.

## 1. Plan

Run the narrowest plan that answers the request. It removes nothing:

```bash
~/.claude/acstack/bin/acstack teardown plan            # the worktree this session is in
~/.claude/acstack/bin/acstack teardown plan <name>...  # named worktrees, by folder, branch, or path
~/.claude/acstack/bin/acstack teardown plan --all      # every worktree, plus merged branches without one
```

Use `--all` only when the user asks to sweep or clean up the repo, or when they ask for stale branches or build output. A plan covers one repository. Submodules have their own worktrees, so offer a separate run for those.

The plan proves each branch merged, finds every terminal and process using a checkout, and lists what exists nowhere else. It covers Herdr Core, herdr, plain terminals, and Docker containers the same way. If a check could not run, the checkout stays and the plan says why. Never work around that with `git worktree remove`, `rm`, or `git branch -D`.

## 2. Ask once

Show the user a short version of the plan, in this order:

1. What can go, with its branches. Group routine cases and give a count
2. What needs their decision, and what they would lose
3. What stays, and the reason in a few words

Also pass on any line about this session or background processes it started. Then ask for one approval that covers everything offered. If the user already approved exactly what the plan shows, go to step 3.

- **A checkout marked `or just created from`** may be new, and another session may work in it by path, which no check can see. In a sweep, name each one instead of counting it
- **Files that exist nowhere else** need approval by name. A general yes does not cover them. Plan that worktree by name to list the files, and look inside them before you describe them. For an agent worker's leftover changes, follow `workers.md`
- **A checkout in use** stays until the user closes the terminal the plan names. Never close it or stop a process for them
- **A program the plan cannot place** (such as an editor run with `sudo`) keeps every checkout. Ask the user where it works. If they confirm it is outside these checkouts, plan again with the `--elsewhere` value shown. Never work that out yourself
- **Branch copies on origin** in a sweep are a separate command. Others may still use them, so name each one and delete only those the user approves. In any plan, point out a branch on origin whose name looks long-lived, such as `staging` or `release/1.0`
- **Build output** in a checkout that stays is a separate offer. Show its size

## 3. Apply

Run the command the plan printed, reduced to what the user approved:

```bash
~/.claude/acstack/bin/acstack teardown apply <item>@<token>... [--lose <path>]... [--clean <path>]...
```

Pass `--lose` only for paths the user approved by name. Every check runs again first. An item that changed since the plan stays, and the others still go. For a changed item, plan it again and show the user what changed.

### When this session's own checkout goes

- In Claude Code, if this session entered with `EnterWorktree`, first call `ExitWorktree` with `action: "keep"`
- Do any other work that needs the checkout first. Put the removal in one `apply` command, which takes this checkout last
- The session keeps running, but later tool calls may fail because their folder is gone. `apply` moves its tab to the main checkout's space in Herdr App, or its pane to that workspace in herdr, so nothing is left under the old worktree. Tell the user before they approve, and that they can close the session afterwards. To keep working on something else, offer `/acstack:handoff` to a session in the main checkout, before the removal

## 4. Report

Say what was removed, what stayed and why, and what the user still has to decide. Read the result from `apply`: exit code 1 means something was kept or left unfinished.
