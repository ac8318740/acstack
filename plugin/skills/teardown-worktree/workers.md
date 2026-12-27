# Leftover changes in an agent worker's checkout

A stopped worker's checkout often stays dirty after a lead copied its changes elsewhere and shipped them. The branch counts as merged, but that says nothing about uncommitted files. Before you ask the user to give those files up, show where each one went.

1. **Confirm whose it is.** Find the worker's task or session record: its scope, where its work was integrated, and that it stopped. A folder name is not enough
2. **Account for every path** that `teardown plan <name>` lists. Compare its content with the integration branch and note where it landed. Where the shipped version differs, explain the difference. Patches that match prove a copy; patches that differ prove nothing either way
3. **Keep the checkout** if any path is unique or unexplained. Passing tests and a merged pull request do not account for a file
4. **Save a recovery copy** outside every checkout due to go, in a folder only the user can read: the staged and unstaged binary patches, the base commit id, and the untracked and ignored files, with links copied as links. Restore it into a scratch clone and compare before relying on it. Submodules need their own copy
5. **Ask by name.** Give the user the worktree, the paths, where each landed, and where the recovery copy is. Then pass each approved path with `--lose`

`apply` refuses if any listed file changed after the plan. Then refresh the evidence, the copy, and the approval. Leave the recovery copy in place and report where it is.
