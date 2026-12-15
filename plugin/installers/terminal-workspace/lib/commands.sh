apply_ghdash() {
  if [ "${1:-}" = remove ]; then
    [ -f "$GHDASH_CFG" ] || return 0
  else
    have gh || { say "gh not installed, skipping dashboard"; return 0; }
    gh extension list 2>/dev/null | grep -q gh-dash || gh extension install dlvhdr/gh-dash >/dev/null 2>&1
    mkdir -p "$(dirname "$GHDASH_CFG")"
  fi
  ACSTACK_GHDASH_MODE="${1:-apply}" ACSTACK_CFG="$CFG" py "$GHDASH_CFG" <<'PY' || exit 1
import hashlib, json, os, pathlib, sys, yaml
src, dst = pathlib.Path(os.environ['ACSTACK_CFG']), pathlib.Path(sys.argv[1])
original = dst.read_text() if dst.exists() else ''
yaml.safe_load(original)

# Keep the user's YAML verbatim. A changed line or a legacy binding without
# a marker belongs to the user, even if its key, command or name matches.
marker = '  # >>> acstack terminal-workspace >>> '
def marked(line):
    return line + marker + hashlib.sha256(line.encode()).hexdigest()[:16] + '\n'

lines = []
child_indent = -1
for line in reversed(original.splitlines(keepends=True)):
    body = line.partition(marker)[0]
    indent = len(body) - len(body.lstrip())
    if marker in line and line == marked(body):
        if not body.endswith(':') or child_indent <= indent:
            continue
        line = body + '\n'  # The user added children to a generated mapping.
    if line.strip() and not line.lstrip().startswith('#'):
        child_indent = indent
    lines.append(line)
text = ''.join(reversed(lines))
config = yaml.safe_load(text) or {}

# Insert before the first child of each existing mapping or sequence. JSON
# is valid flow YAML, so even multiline commands fit one owned line.
edits = []
def reject_anchor(node):
    if node and text[node.start_mark.index:node.start_mark.index+1] == '&':
        sys.exit(f'{dst}: cannot safely edit shared gh-dash bindings; expand YAML anchors first')

def insert(node, entries):
    if not entries:
        return
    reject_anchor(node)
    if node and node.flow_style:
        pos = node.start_mark.index + 1
        fragment = ''.join(marked('  ' + entry + ',') for entry in entries)
        if text[pos:pos+1] == '\n':
            pos += 1
        else:
            fragment = '\n' + fragment
        edits.append((pos, fragment))
    else:
        indent = node.start_mark.column if node else 0
        pos = node.start_mark.index - indent if node else len(text)
        fragment = ''.join(marked(' ' * indent + entry) for entry in entries)
        edits.append((pos, ('\n' if pos and text[pos-1] != '\n' else '') + fragment))

def children(node):
    reject_anchor(node)
    if node and any(k.tag == 'tag:yaml.org,2002:merge' for k, _ in node.value):
        sys.exit(f'{dst}: cannot safely edit inherited gh-dash bindings; expand YAML merges first')
    return {k.value: v for k, v in node.value} if node else {}

if os.environ.get('ACSTACK_GHDASH_MODE') != 'remove':
    tw = ((yaml.safe_load(src.read_text()) or {}).get('gh_dash') or {}) if src.exists() else {}
    kb = tw.get('keybindings') or {}
    open_key = (tw.get('remote') or {}).get('open_key', 'o')
    host = 'https://${GH_HOST:-github.com}/{{.RepoName}}'
    desired = {'prs': [
        {'key': kb.get('review', 'D'), 'name': 'review (tuicr)', 'command': 'cd {{.RepoPath}} && tuicr pr {{.PrNumber}}\n'},
        {'key': kb.get('agent_review', 'S'), 'name': 'agent review', 'command': 'cd {{.RepoPath}} && claude "/code-review {{.PrNumber}}"\n'},
        {'key': open_key, 'name': 'open in browser', 'command': 'acstack-open "' + host + '/pull/{{.PrNumber}}"\n'}],
        'issues': [{'key': open_key, 'name': 'open in browser', 'command': 'acstack-open "' + host + '/issues/{{.IssueNumber}}"\n'}]}
    if tw.get('page_keys', True):
        desired['universal'] = [{'key': 'pgup', 'builtin': 'pageUp'}, {'key': 'pgdown', 'builtin': 'pageDown'}]
    root = yaml.compose(text)
    top = children(root)
    bindings = top.get('keybindings')
    scopes = children(bindings)
    missing = {}
    for scope, items in desired.items():
        taken = {b['key'] for b in config.get('keybindings', {}).get(scope, [])}
        add = []
        for item in items:
            if item['key'] and item['key'] not in taken:
                add.append(item)
                taken.add(item['key'])
        if scope in scopes:
            node = scopes[scope]
            insert(node, [('' if node.flow_style else '- ') + json.dumps(b) for b in add])
        elif add:
            missing[scope] = add
    extra = []
    if missing:
        if bindings and bindings.flow_style:
            insert(bindings, [k + ': ' + json.dumps(v) for k, v in missing.items()])
        elif not bindings and root and root.flow_style:
            extra.append('keybindings: ' + json.dumps(missing))
        else:
            prefix = '' if bindings else '  '
            entries = [] if bindings else ['keybindings:']
            for scope, items in missing.items():
                entries.append(prefix + scope + ':')
                entries.extend(prefix + '  - ' + json.dumps(item) for item in items)
            if bindings:
                insert(bindings, entries)
            else:
                extra.extend(entries)
    for key, option in [('prSections', 'sections'), ('repoPaths', 'repo_paths')]:
        if key not in config and tw.get(option):
            extra.append(key + ': ' + json.dumps(tw[option]))
    insert(root, extra)
for pos, fragment in sorted(edits, reverse=True):
    text = text[:pos] + fragment + text[pos:]
if text != original:
    yaml.safe_load(text)
    dst.write_text(text)
    print('  gh-dash config updated')
PY
}

turn_off() {  # turn_off <component> - undo what apply wrote for it; silent when nothing is there
  case "$1" in
    herdr)
      patch_herdr_pi_status --remove
      strip_block "$BEGIN" "$END" "$HERDR_CFG" && say "herdr: managed block removed"
      if have herdr && herdr plugin list 2>/dev/null | grep -q "acstack.herdr-numbers"; then
        herdr plugin unlink acstack.herdr-numbers >/dev/null 2>&1 && say "herdr: numbers plugin unlinked"
      fi
      rm -rf "$ACSTACK_ROOT/herdr-numbers" ;;
    delta) apply_delta remove ;;
    gh_dash) apply_ghdash remove ;;
    tuicr) strip_block "$BEGIN" "$END" "$HOME/.config/tuicr/config.toml" && say "tuicr: managed block removed" ;;
    # Left behind, the yazi regions keep routing markdown at acstack-md.
    yazi) strip_block "$BEGIN" "$END" "$HOME/.config/yazi/yazi.toml" "$HOME/.config/yazi/keymap.toml" \
            && say "yazi: managed blocks removed" ;;
    markdown)
      [ -f "$ACSTACK_ROOT/cache/mermaid.min.js" ] && rm -f "$ACSTACK_ROOT/cache/mermaid.min.js" \
        && say "markdown: vendored mermaid.js removed" ;;
    remote)
      grep -q "Installed by acstack" "$BIN/xclip" 2>/dev/null && rm -f "$BIN/xclip" \
        && say "clipboard: xclip stand-in removed" ;;
    neovim)
      # A whole file of ours. One the user wrote under that name stays.
      [ -e "$NVIM_PLUGIN" ] && nvim_ours && rm -f "$NVIM_PLUGIN" && say "neovim plugin file removed" ;;
    rex)
      local mod; mod="$(dirname "$REX_INIT")/acstack-worktree.lua"
      local was=""; [ -e "$mod" ] && was=1
      rm -f "$mod"
      { strip_block "$REX_BEGIN" "$REX_END" "$REX_INIT" || [ -n "$was" ]; } \
        && say "rex worktree keys removed; run: rex config reload" ;;
    # Their only footprint is a herdr popup, which apply_herdr leaves out.
    diffnav|lazygit|harlequin) ;;
  esac
  return 0
}

# pi moved to its own skill. A config that still carries a pi block is the
# only trace of the old component, so point at the new home rather than act.
pi_moved_notice() {
  grep -q '^pi:' "$CFG" 2>/dev/null || return 0
  say "pi is now set up by /acstack:pi-setup; the pi block in $CFG is ignored"
  [ "$(cfg_get pi.enabled false)" = "true" ] || return 0
  say "run: bash $(dirname "$SCRIPT_DIR")/pi-setup/setup.sh apply (it moves your pi settings over)"
}

acstack_tw_main() {
  ACTION="${1:-status}"
  case "$ACTION" in
  status)
    echo "config: $CFG $([ -f "$CFG" ] && echo '(found)' || echo '(missing, using defaults)')"
    for t in herdr delta diffnav fzf lazygit tuicr yazi glow mermaid-ascii harlequin gh nvim rex; do
      case "$t" in
        gh) k=gh_dash ;; glow|mermaid-ascii) k=markdown ;; fzf) k=diffnav ;;
        nvim) k=neovim ;;
        *) k="$t" ;;
      esac
      # neovim and rex default to off, so reading them with the default every
      # other one takes would report them enabled when the config says nothing.
      printf '  %-13s %-14s enabled=%s\n' "$t" "$(have "$t" && echo installed || echo 'not installed')" \
        "$(cfg_get "$k.enabled" "$(enabled_default "$k")")"
    done
    grep -q "$BEGIN" "$HERDR_CFG" 2>/dev/null && say "herdr managed block: present" || say "herdr managed block: absent"
    echo
    # Where a copy and an open actually land, which is the first thing to
    # check when o or y misbehaves on a machine reached over SSH.
    if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
      say "clipboard: this machine has a display, using its own"
    elif [ -x "$BIN/xclip" ]; then
      say "clipboard: xclip stand-in, copying to your terminal over OSC 52"
    else
      say "clipboard: none - run apply, or copy will fail in gh-dash and friends"
    fi
    if grep -q 'vim\.g\.clipboard' "$NVIM_PLUGIN" 2>/dev/null; then
      say "neovim clipboard: OSC 52, written by this setup"
    elif mine="$(nvim_user_sets 'g\.clipboard')"; then
      say "neovim clipboard: set by $mine"
    elif [ "$(cfg_get neovim.enabled false)" = "true" ]; then
      say "neovim clipboard: none - run apply, or :%y+ fails over SSH"
    fi
    # Ask the opener itself rather than repeating its rules here. Two copies
    # of this decision drifting apart is exactly how o came to claim it had
    # opened a page it had not.
    case "$(acstack-open --why 2>/dev/null)" in
      command)      say "browser: \$ACSTACK_OPEN_CMD = $ACSTACK_OPEN_CMD" ;;
      xdg-open)     say "browser: xdg-open on this machine" ;;
      wslview|wsl-open|explorer.exe)
                    say "browser: the Windows side of this machine" ;;
      opener)       say "browser: your default browser on your laptop, through the opener" ;;
      bridge)       say "browser: Chrome on your laptop, through the Playwriter bridge" ;;
      link)         say "browser: none - o hands you a ctrl+clickable link and copies it" ;;
      clipboard)    say "browser: none, and no terminal either - o copies and reports failure" ;;
      *)            say "browser: unknown - run apply" ;;
    esac
    [ -f "$HOME/.cache/acstack/open.log" ] \
      && say "last open: $(tail -1 "$HOME/.cache/acstack/open.log")"
    if [ "$(cfg_get tuicr.build_from_fork false)" = "true" ]; then
      echo
      say "tuicr: local fork build - this is meant to be temporary"
      if have gh; then
        for pr in 607 633; do
          state=$(gh pr view "$pr" --repo agavra/tuicr --json state -q .state 2>/dev/null || echo "unknown")
          printf '    agavra/tuicr#%s  %s\n' "$pr" "$state"
        done
        say "both MERGED? set tuicr.build_from_fork: false and re-run apply"
        say "check the merged key names first - review can rename them"
      else
        say "install gh to have this check agavra/tuicr#607 and #633 for you"
      fi
    fi
    ;;
  apply)
    require_yaml
    arch_supported || exit 1
    # Every setting has a default, so a missing config is a working setup and
    # not an error. Say so anyway: the alternative is a run that looks like it
    # read your settings and did not.
    [ -f "$CFG" ] || say "no config at $CFG, so every setting takes its default"
    local workspace_enabled
    workspace_enabled=$(cfg_get enabled true) || exit 1
    [ "$workspace_enabled" = true ] \
      || say "terminal workspace disabled in config, so every component is turned off"
    if on herdr && ! have herdr; then
      # herdr ships an installer that picks the right build and verifies a
      # checksum. Prefer it over matching release asset names ourselves.
      curl -fsSL https://herdr.dev/install.sh | sh >/dev/null 2>&1 \
        && say "herdr installed" || say "herdr install failed, see herdr.dev"
    fi
    on delta   && install_binary delta dandavison/delta x86_64-unknown-linux-gnu
    on diffnav && install_binary diffnav dlvhdr/diffnav Linux_x86_64
    # fzf drives the comparison picker behind acstack-diff pick.
    on diffnav && install_binary fzf junegunn/fzf linux_amd64
    on lazygit && install_binary lazygit jesseduffield/lazygit linux_x86_64
    # The master switch off means nothing of the workspace stays, helpers included.
    if [ "$workspace_enabled" = true ]; then write_helpers; else rm -f "$BIN"/acstack-*; fi
    # A component switched off loses what an earlier apply wrote for it, so
    # enabled: false plus apply is the one way to turn anything off.
    for c in $COMPONENTS; do on "$c" || turn_off "$c"; done
    on tuicr     && apply_tuicr
    on yazi      && apply_yazi
    on markdown  && apply_markdown
    on neovim    && apply_neovim
    on herdr     && apply_herdr
    on herdr     && apply_herdr_numbers
    on delta     && apply_delta
    on remote    && apply_remote
    on gh_dash   && apply_ghdash
    on harlequin && apply_harlequin
    on rex       && apply_rex
    if [ "$workspace_enabled" = true ]; then
      echo "done. open a herdr session and press prefix+? to see the keymap"
    else
      echo "done. enabled is false, so every component is off and the helpers are gone"
    fi
    # Last, so a run that died half way leaves no stamp claiming success.
    write_stamp
    pi_moved_notice
    ;;
  outdated)
    # Exit 2 means "cannot tell", and a missing PyYAML is exactly that.
    # require_yaml exits 1, which every caller reads as "there is something to
    # fetch" and acts on findings this run was never able to produce.
    python3 -c 'import yaml' 2>/dev/null || {
      echo "PyYAML is required to read $CFG, so nothing here can be compared" >&2
      exit 2; }
    [ -f "$EXAMPLE" ] || { echo "no config.example.yaml beside $0" >&2; exit 2; }
    out=$(outdated_report)
    [ -n "$out" ] || exit 0
    printf '%s\n' "$out"
    # An unknown is not a finding: nothing can be done about a tool with no
    # version flag or a GitHub that did not answer. Only a real one exits 1.
    printf '%s\n' "$out" | grep -qE '^(missing|new|stale)' && exit 1
    exit 0
    ;;
  upgrade)
    require_yaml
    arch_supported || exit 1
    shift
    names="$*"
    report=""
    if [ -z "$names" ]; then
      report=$(outdated_report)
      names=$(printf '%s\n' "$report" | awk -F'\t' '$1=="stale"{print $2}')
    fi
    for n in $names; do upgrade_one "$n"; done

    # A new component is a config edit, not a download. Append the block the
    # example ships, comments and all, rather than rewriting the file through
    # yaml - a round trip through the parser drops every comment the user has.
    printf '%s\n' "$report" | awk -F'\t' '$1=="new"{print $2}' | while read -r comp; do
      [ -n "$comp" ] || continue
      ACSTACK_COMP="$comp" py "$EXAMPLE" "$CFG" <<'PY'
import os, re, sys
comp = os.environ["ACSTACK_COMP"]
ship = open(sys.argv[1]).read()
# The block runs from the component's own key to the next top-level key. A
# top-level key is the only thing that starts in column zero and ends in a
# colon, which is what makes a plain text slice safe here.
m = re.search(r"(?ms)^%s:.*?(?=^\S+:|\Z)" % re.escape(comp), ship)
if not m:
    raise SystemExit
block = m.group(0).rstrip() + "\n"
mine = open(sys.argv[2]).read() if os.path.isfile(sys.argv[2]) else ""
if re.search(r"(?m)^%s:" % re.escape(comp), mine):
    raise SystemExit
open(sys.argv[2], "a").write(("" if mine.endswith("\n\n") else "\n") + block)
print("  %s added to your config, with its comments" % comp)
PY
    done

    say "run apply to install anything new"
    ;;
  disable)
    # Exactly what a user does by hand: set the component's enabled key to
    # false, then apply, which turns it off.
    comp="${2:?usage: setup.sh disable <$(echo $COMPONENTS | tr ' ' '|')>}"
    case " $COMPONENTS " in *" $comp "*) ;; *)
      echo "$comp is not a component. usage: setup.sh disable <$(echo $COMPONENTS | tr ' ' '|')>" >&2
      exit 1 ;;
    esac
    require_yaml
    cfg_set_disabled "$comp" || exit 1
    say "$comp.enabled: false written to $CFG"
    acstack_tw_main apply
    ;;
  uninstall)
    require_yaml
    for c in $COMPONENTS; do turn_off "$c"; done
    # By prefix, which is why helpers are named acstack-*: anything this
    # script ever wrote goes, including helpers retired in an older version.
    rm -f "$BIN"/acstack-*
    # The one tool uv owns rather than this script. Leaving it behind leaves an
    # environment nothing on the machine points at any more.
    if have uv && uv tool list 2>/dev/null | grep -q '^harlequin '; then
      uv tool uninstall harlequin >/dev/null 2>&1 && say "harlequin removed"
    fi
    say "managed config and helpers removed. binaries left in place, except"
    say "harlequin, which uv owns whole rather than as a file in $BIN"
    pi_moved_notice
    ;;
  *) echo "usage: setup.sh [status|apply|outdated|upgrade|disable <component>|uninstall]"; exit 1 ;;
esac

}
