# Teardown worktree: Herdr App terminals

The live-agent check for terminals that Herdr App runs through `hc`. It belongs to `SKILL.md` step 1, and step 3 repeats it immediately before each removal.

## Find the terminals in a checkout

A terminal blocks removal when its start directory or its foreground program's directory sits inside the checkout. This script prints each blocking terminal's address and foreground program, skipping this session's own terminal (`$HC_TERMINAL_ID`):

```bash
p=$(readlink -f <checkout>)
for t in $(hc ls --json | jq -r '.terminals[].address'); do
  [ "$t" = "${HC_TERMINAL_ID:-}" ] && continue
  hc get "$t" --json | jq -r '[.address, .foreground.name, .cwd, .foreground.cwd] | @tsv' |
    while IFS=$'\t' read -r addr name cwd fg; do
      for d in "$cwd" "$fg"; do
        case "$(readlink -f "$d")/" in "$p"/*) echo "$addr $name"; break ;; esac
      done
    done
done
```

- `hc ls` lists only live terminals. A finished terminal holds no program, so it never blocks.
- `readlink -f` compares real paths, so a checkout reached through a symlinked folder still matches.
- Any printed line makes the worktree a skip. An editor or file manager counts as much as an agent.
- Name each blocking terminal in the plan's blocking panes column, such as `t2w yazi`, so the user knows what to close.
