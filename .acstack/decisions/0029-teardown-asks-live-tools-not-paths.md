# Teardown asks the running tools who uses a checkout, not its path

`acstack teardown` decides from live evidence. The process table shows who uses a checkout, because every local terminal's programs appear there whichever tool hosts them. Herdr Core and herdr add the tabs and panes the table cannot show. If any of them runs but cannot answer, the checkout stays. A checkout with an open herdr workspace is removed through herdr, and any other with Git.

This amends [0027](0027-herdr-is-the-only-orchestrator.md), which read a checkout's owner from its path. Under Herdr Core that was wrong: checkouts sat in `~/.herdr/worktrees/` while the herdr server that made them no longer ran.

## Considered options

- Add a Herdr Core branch to the skill's instructions. Rejected: the agent would still rebuild the same safety checks by hand on every run.
- Restart the session in the main checkout through Herdr Core. Rejected: Core cannot change a running program's folder, and a restart loses the running session. The session's own checkout goes last instead, after a warning.
- Save the plan to a file for the apply step. Rejected: each approved item carries a token made from what its removal would destroy, so a change refuses that item alone.

## Consequences

- The detector no longer prints `owner`. It serves `new-worktree` only.
- Branches are deleted with `git branch -D`, because `-d` refuses squash merges. The command first proves the merge, then checks that the branch has not moved.
- A program whose folder the system hides, such as an editor run with `sudo`, keeps every checkout until the user confirms it works elsewhere. So does a Docker server that does not answer, or a container with an open terminal that mounts a folder above a checkout.
- Three users stay out of sight:
    - A root login shell, which looks like a system service
    - A container program without a terminal that moved into a checkout from a mounted parent folder
    - A session that works in a checkout only by path, from another folder. The plan marks a branch that may be new, so the user can recognize such a checkout
- After a session's own checkout goes, its Herdr App tab moves to the main checkout's space. The App keeps that layout in a Herdr Core document whose format it does not document, and changing a terminal's `herdr.space` label does not move a placed tab. The write names the version it read, so Core refuses it if the App saved meanwhile. A failed move is reported and undoes nothing.
- A sweep offers a branch's copy on origin as a separate item, because others may still use it.
