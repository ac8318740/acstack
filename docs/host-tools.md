# Host tools

Claude Code and Codex use a SessionStart hook, while pi loads `pi/extension.ts`. In Git repositories, all three load `orchestrator/AGENTS.md` even without project setup. Your `CLAUDE.md` stays available for project instructions.

## Codex agent roles

If the Codex home exists, startup refreshes ACStack's generated roles in `$CODEX_HOME/agents/` (default `~/.codex/agents/`). It leaves your own roles with the same names alone. Codex discovers roles before the hook runs, so start another session after the first install.

## pi sessions

- The extension links the CLI at `~/.claude/acstack/bin/acstack`. It lists skills in the system prompt so the agent can choose one by task. ACStack registers its own commands to avoid collisions with other packages' `/skill:<name>` commands.
- `@tintinweb/pi-subagents` and `pi-subagents` find agents through `pi.subagents` in `package.json` and use the subagent package's default model. With `ac-teams`, include the role in the brief.
- ACStack warns at startup if none of `team_agent`, `Agent`, or `subagent` is available. For `pi-subagents`, set `"toolActivation": "eager"` in `~/.pi/agent/extensions/subagent/config.json` and restart pi.
- With `@juicesharp/rpiv-ask-user-question` and Herdr's pi integration installed, Herdr shows a blocked session while pi waits for your answer.
- As context fills, the extension suggests compacting or handing off. After compaction, it reloads any saved handoff. The default warnings use the lower threshold in each pair:
    - First warning: 200,000 tokens or half the context window
    - Urgent warning: 500,000 tokens or 80% of the context window

## Tools by capability

Skills name each capability once, in host-neutral words. Use the matching tool on your host.

- **Launch a subagent**: start a child agent with its own context, by its ACStack name (`investigator`, `reviewer`, `scope-worker`, `frontend-verifier`)
    - Claude Code: the Agent tool, with `subagent_type` set to that name
    - Codex: `spawn_agent` with that name. Codex delegates only when told to, so every ACStack instruction to launch an agent is that explicit request
    - pi: `Agent` from `@tintinweb/pi-subagents` (`subagent_type`), `subagent` from `pi-subagents` (`agent`), or `team_agent` from ac-teams
        - `team_agent` does not load ACStack agents by name, so put the role's instructions in the brief
        - ac-teams describes its member access controls in its own `docs/access.md`
    - **Read-only codebase-search subagent**: `Explore` on Claude Code and pi's `Agent`, or `scout` on pi's `subagent`
    - On a host without a matching built-in agent, launch a general subagent with that brief
- **Team mode**: parallel writers, each in its own checkout; Solo and Team modes in `orchestrator/AGENTS.md` gives each host's mechanism
- **Start and completion prerequisites**: only ac-teams `team_task` separates them
    - `dependencies` gate start; `completionDependencies` gate only acceptance, and `completionBlockedBy` lists the unfinished ones
- **Ask the user a structured question**: the host's question tool (AskUserQuestion on Claude Code)
    - On a host with no question tool, print the questions and options as a numbered list in chat, then stop and wait for the reply
    - Keep every rule a skill attaches to the question: batching, option order, the recommended answer, exact wording
- **Message a running agent**: the host's agent-messaging tool (`SendMessage` on Claude Code)
    - On a host with none, give the message to the user to relay
- **Invoke a skill**: `/acstack:<name>` names an ACStack skill throughout these files
    - Claude Code and pi run `/acstack:<name>` as written
    - ACStack's pi extension also takes `/acstack <name>`
    - On pi, never write `/skill:<name>`. ACStack's skills are not pi skills, so that command does not exist
    - Other hosts load the skill named `<name>` their own way
    - When you tell the user to run a skill, write the form their host takes
- **Project instructions**: `CLAUDE.md` on Claude Code, `AGENTS.md` on Codex, either on pi
    - Read whichever the project has wherever a skill says to check the project's instructions
- **The ACStack CLI**: always call it by its absolute path, `~/.claude/acstack/bin/acstack <subcommand>`; `docs/troubleshooting.md` in the plugin root explains the link and repairs a missing one
