# Herdr is the only orchestrator ACStack supports

ACStack drops Orca. Herdr is the one orchestrator, declared at `host.orchestrators.herdr`; without it, the worktree skills use plain git. Nobody used Orca, and its second set of paths, commands, and checks confused agents.

A checkout's path still names its owner: herdr's worktree root, `~/.herdr/worktrees/<repo>/` by default, belongs to herdr, and any other path belongs to plain git.

## Consequences

- The Orca skill files, installer, detection, config key, and tests are deleted
- A leftover `host.orchestrators.orca` in the global config is ignored; `config set` and `config get` reject it as an unknown key
- The detector prints five lines; `declared_orca` is gone
