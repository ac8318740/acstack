# Working on ACStack

This is the ACStack plugin's own repository. If you are here, you are
**developing the plugin**, not using it.

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. It covers the plugin layout, the
CLI build discipline, the release process, and the writing standards.

## What is where

The plugin layout table in [CONTRIBUTING.md](CONTRIBUTING.md#plugin-layout)
lists every top-level path. `orchestrator/AGENTS.md` is what ACStack tells an
agent **using** the plugin. It ships to users and is not guidance for you.

`orchestrator/AGENTS.md` deliberately does not live at the repo root. It tells
an agent it is a coordinator that delegates all search and implementation. That is
the opposite of what you need while working on this repo.

Claude Code and Codex both auto-load a root-level `AGENTS.md`. Keeping that
file out of the root stops both of them from applying it to the wrong job.
