-- Written by acstack terminal-workspace. Rex worktree actions:
--   acstack_worktree_new     git worktree for a new branch, in a session of its own
--   acstack_worktree_remove  remove this worktree, its merged branch, and its session
--
-- Every git command runs through rex.exec.session, on the host that holds the
-- focused session, and sessions change through rex.call, which reaches that
-- same server. Rex for Windows runs a key's action from its own init.lua even
-- for a session on a remote host, so this one file works unchanged on the
-- server and on the client. The commands use sh, so the session's host must
-- be Unix-like.
local M = {}

-- One shell script per action. Values arrive in the environment, so nothing
-- is quoted into the script. Results come back as KEY=value lines, because
-- the output is a terminal's and holds whatever git printed too.
local NEW = [=[
set -e
common=$(git rev-parse --path-format=absolute --git-common-dir)
repo=$(basename "$(dirname "$common")")
case $AC_WT in "~") AC_WT=$HOME ;; "~/"*) AC_WT=$HOME/${AC_WT#"~/"} ;; esac
dir=$AC_WT/$repo/$AC_BRANCH
git worktree add -b "$AC_BRANCH" "$dir"
echo "AC_DIR=$dir"
]=]

local REMOVE = [=[
set -e
top=$(git rev-parse --show-toplevel)
main=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
if [ "$top" = "$main" ]; then echo "AC_ERR=this is the main checkout, not a worktree"; exit 1; fi
branch=$(git branch --show-current)
cd "$main"
git worktree remove "$top" || { echo "AC_ERR=git refused to remove $top; commit, stash, or clean it first"; exit 1; }
if [ -n "$branch" ] && git branch -d "$branch"; then echo "AC_BRANCH=deleted $branch"
elif [ -n "$branch" ]; then echo "AC_BRANCH=kept $branch, it is not merged"; fi
echo "AC_LABEL=$branch"
]=]

local function sh(ctx, script, env)
  local r, err
  if rex.exec.session then
    r, err = rex.exec.session({ "sh", "-c", script },
      { block = ctx.block_id, env = env, timeout = 60 })
  else
    -- Rex 0.1.0-preview.26 has no rex.exec.session. rex.exec runs where this
    -- Lua runs, which is the session's host only for a local session.
    if ctx.server then error("this Rex is too old to run git on a remote session; update it", 0) end
    local p = rex.block.call("com.superlogical.terminal", "process", { block_id = ctx.block_id }) or {}
    local cwd = (p.foreground or {}).cwd or (p.child or {}).cwd
    -- Without it git would act on whatever directory Rex runs in.
    if not cwd then error("no focused terminal to find the repository from", 0) end
    r, err = rex.exec({ "sh", "-c", script }, { cwd = cwd, env = env, timeout = 60 })
    if r then r.output = r.stdout .. r.stderr end
  end
  if not r then error(tostring(err), 0) end
  local out = {}
  for k, v in r.output:gmatch("AC_(%u+)=([^\r\n]*)") do out[k] = v end
  if not r.ok then error(out.ERR or r.output, 0) end
  return out
end

local function ask_branch(args)
  if args.branch and args.branch ~= "" then return args.branch end
  local branch, why = rex.ui.input{ title = "New worktree", placeholder = "branch name" }
  if not branch or branch == "" then error("no branch: " .. tostring(why or "empty"), 0) end
  return branch
end

function M.setup(opts)
  opts = opts or {}
  local worktrees = opts.worktrees or "~/.herdr/worktrees"

  rex.action{
    name = "acstack_worktree_new",
    title = "New Worktree",
    category = "Worktree",
    args = { branch = "string?" },
    run = function(ctx, args)
      local branch = ask_branch(args or {})
      local dir = sh(ctx, NEW, { AC_WT = worktrees, AC_BRANCH = branch }).DIR
      local created, err = rex.call("session.create", {
        label = branch,
        initial_windows = { { layout = rex.layout.block{
          flavor = "com.superlogical.terminal.shell", options = { cwd = dir } } } },
      })
      if not created then error(tostring(err), 0) end
      -- Only an app that pressed the key or used the palette accepts this.
      if ctx.origin == "key" or ctx.origin == "palette" then
        rex.client.queue("session.select", { session_id = created.session_id })
      end
      return { session_id = created.session_id, path = dir }
    end,
  }

  rex.action{
    name = "acstack_worktree_remove",
    title = "Remove This Worktree",
    category = "Worktree",
    args = { yes = "boolean?" },
    run = function(ctx, args)
      if not (args and args.yes) then
        -- Name the target: it is wherever the focused terminal cd'd to.
        local top = sh(ctx, 'echo "AC_TOP=$(git rev-parse --show-toplevel)"', {}).TOP
        local ok = rex.ui.pick{ title = "Remove " .. tostring(top) .. "?", items = { "Remove", "Cancel" } }
        if ok ~= "Remove" then return { removed = false } end
      end
      local out = sh(ctx, REMOVE, {})
      -- Close the session only when it is the one acstack_worktree_new made,
      -- so a key pressed in another session never closes that one.
      local view = rex.call("session.attach", { session_id = ctx.session_id })
      if out.LABEL and out.LABEL ~= "" and view and view.view and view.view.label == out.LABEL then
        rex.call("session.destroy", { session_id = ctx.session_id })
      end
      return { removed = true, branch = out.BRANCH }
    end,
  }

  rex.bind(opts.new_key or "alt+r", "acstack_worktree_new")
  rex.bind(opts.remove_key or "alt+shift+r", "acstack_worktree_remove")
end

return M
