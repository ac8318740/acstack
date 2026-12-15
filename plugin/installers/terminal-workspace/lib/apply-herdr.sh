apply_herdr() {
  have herdr || { say "herdr not installed, skipping keymap"; return 0; }
  # Every popup runs through acstack-popup. disable reaches here without
  # apply, so after an upgrade the helper may not exist yet.
  [ -x "$BIN/acstack-popup" ] || write_helpers
  mkdir -p "$(dirname "$HERDR_CFG")"; touch "$HERDR_CFG"
  local mod wt diffkey dashkey filekey filetabkey difftabkey dashtabkey
  local pickkey picktabkey gitkey gittabkey dbkey dbtabkey scrollbars
  local theme themeauto themelight toast labels panelsort
  mod=$(cfg_get herdr.chord_modifier alt)
  wt=$(cfg_get herdr.worktrees_directory "~/.herdr/worktrees")
  # f, not d: Windows Terminal keeps alt+shift+d for "duplicate pane", so the
  # tab half of a d pair never reaches herdr. Both diff keys sit on f instead.
  diffkey=$(cfg_get diffnav.popup_key "alt+f")
  dashkey=$(cfg_get gh_dash.popup_key "alt+i")
  filekey=$(cfg_get yazi.popup_key "alt+y")
  filetabkey=$(cfg_get yazi.tab_key "alt+shift+y")
  difftabkey=$(cfg_get diffnav.tab_key "alt+shift+f")
  dashtabkey=$(cfg_get gh_dash.tab_key "alt+shift+i")
  pickkey=$(cfg_get diffnav.pick_key "alt+x")
  picktabkey=$(cfg_get diffnav.pick_tab_key "alt+shift+x")
  gitkey=$(cfg_get lazygit.popup_key "alt+g")
  gittabkey=$(cfg_get lazygit.tab_key "alt+shift+g")
  dbkey=$(cfg_get harlequin.popup_key "alt+q")
  dbtabkey=$(cfg_get harlequin.tab_key "alt+shift+q")
  # herdr counts the scrollbar column inside the pane rect but reports the
  # full rect width to the program running in the pane. A full-screen app then
  # writes one column more than it has, so every wrapped row starts a column
  # left of the row above it. Turning the scrollbar off gives the column back.
  scrollbars=$(cfg_get herdr.pane_scrollbars false)
  # Four settings that are not keys. Each one is empty by default and then
  # written only when the config names it, so a machine that says nothing
  # keeps whatever herdr already paints. The exception is the pane label,
  # which is written either way: several agents in several panes is what this
  # workspace is for, and an unlabelled pane does not say which agent it holds.
  theme=$(cfg_get herdr.theme.name "")
  themeauto=$(cfg_get herdr.theme.auto_switch true)
  themelight=$(cfg_get herdr.theme.light "")
  toast=$(cfg_get herdr.toast_delivery "")
  labels=$(cfg_get herdr.agent_labels_on_pane_borders true)
  panelsort=$(cfg_get herdr.agent_panel_sort "")
  [ "$(cfg_get diffnav.enabled true)" = "true" ] \
    || { diffkey=""; difftabkey=""; pickkey=""; picktabkey=""; }
  [ "$(cfg_get gh_dash.enabled true)" = "true" ] || { dashkey=""; dashtabkey=""; }
  [ "$(cfg_get yazi.enabled true)"    = "true" ] || { filekey=""; filetabkey=""; }
  [ "$(cfg_get lazygit.enabled true)" = "true" ] || { gitkey=""; gittabkey=""; }
  [ "$(cfg_get harlequin.enabled true)" = "true" ] || { dbkey=""; dbtabkey=""; }

  ACSTACK_ARGS="$mod|$wt|$diffkey|$dashkey|$filekey|$filetabkey|$difftabkey|$dashtabkey|$pickkey|$picktabkey|$gitkey|$gittabkey|$dbkey|$dbtabkey|$scrollbars|$theme|$themeauto|$themelight|$toast|$labels|$panelsort|$BEGIN|$END" ACSTACK_BIN="$BIN" py "$HERDR_CFG" <<'PY' || return 1
import os, re, sys
path = sys.argv[1]
# herdr runs a popup with its server's PATH, which can lack $BIN. Each popup
# goes through acstack-popup by absolute path, which puts $BIN back on PATH.
popup = os.path.join(os.environ["ACSTACK_BIN"], "acstack-popup")
(mod, wt, diffkey, dashkey, filekey, filetabkey, difftabkey, dashtabkey,
 pickkey, picktabkey, gitkey, gittabkey, dbkey, dbtabkey, scrollbars,
 theme, themeauto, themelight, toast, labels, panelsort,
 begin, end) = os.environ["ACSTACK_ARGS"].split("|")

# key, command, description, herdr custom-command type, popup size.
# type "shell" takes no size: herdr rejects width/height on a non-popup.
CUSTOM = [
    (diffkey,    "acstack-diff",                  "diff: branch vs dev", "popup", "90%"),
    (difftabkey, "acstack-herdr-tab diff acstack-diff", "diff: branch vs dev (tab)", "shell", None),
    (pickkey,    "acstack-diff pick",             "diff: pick what to compare", "popup", "90%"),
    (picktabkey, "acstack-herdr-tab diffpick acstack-diff pick",
                                                  "diff: pick what to compare (tab)", "shell", None),
    (dashkey,    "acstack-dash",                  "PR dashboard",       "popup", "95%"),
    (dashtabkey, "acstack-herdr-tab dash acstack-dash", "PR dashboard (tab)", "shell", None),
    (filekey,    "yazi",                          "file tree",          "popup", "95%"),
    (filetabkey, "acstack-herdr-tab yazi yazi",         "file tree (tab)",    "shell", None),
    (gitkey,     "lazygit",                       "git: stage, commit, push", "popup", "90%"),
    (gittabkey,  "acstack-herdr-tab lazygit lazygit",
                                                  "git: stage, commit, push (tab)", "shell", None),
    (dbkey,      "acstack-db",                    "db: harlequin SQL editor", "popup", "90%"),
    (dbtabkey,   "acstack-herdr-tab harlequin acstack-db",
                                                  "db: harlequin SQL editor (tab)", "shell", None),
]

def custom_blocks():
    out = []
    for key, cmd, desc, typ, size in CUSTOM:
        if not key:
            continue
        if typ == "popup":
            cmd = f"{popup} {cmd}"
        out += ["", "[[keys.command]]", f'key = "{key}"', f'type = "{typ}"',
                f'command = "{cmd}"', f'description = "{desc}"']
        if size:
            out += [f'width = "{size}"', f'height = "{size}"']
    return out
text = open(path).read() if os.path.isfile(path) else ""
# Drop any previous managed region so this is idempotent.
text = re.sub(re.escape(begin) + r".*?" + re.escape(end) + r"\n?", "", text, flags=re.S)

keys = []
if mod != "none":
    m = mod
    keys = [
        f'focus_agent = "{m}+1..9"',
        f'focus_pane_left  = ["prefix+h", "{m}+h"]',
        f'focus_pane_down  = ["prefix+j", "{m}+j"]',
        f'focus_pane_up    = ["prefix+k", "{m}+k"]',
        f'focus_pane_right = ["prefix+l", "{m}+l"]',
        f'next_agent = "{m}+n"',
        f'previous_agent = "{m}+u"',
        f'next_tab = ["prefix+n", "{m}+right"]',
        f'previous_tab = ["prefix+p", "{m}+left"]',
        f'next_workspace = ["{m}+down"]',
        f'previous_workspace = ["{m}+up"]',
        # herdr puts switch_tab on prefix+1..9 by default. Move it aside so
        # switch_workspace below can have the plain digits.
        f'switch_tab = "prefix+{m}+1..9"',
        f'toggle_sidebar = ["prefix+b", "{m}+s"]',
        # g belongs to git only when lazygit is on. alt+g is lazygit and
        # alt+shift+g is its tab, so goto moves off the letter on both layers:
        # prefix+g one key away from alt+g reads as the same thing. With
        # lazygit off, nothing wants the letter and goto keeps it.
        ('goto = "prefix+t"' if gitkey else f'goto = ["prefix+g", "{m}+g"]'),
        f'zoom = ["prefix+z", "{m}+z"]',
        f'last_pane = "{m}+a"',
        f'new_tab = ["prefix+c", "{m}+c"]',
        f'new_workspace = ["prefix+shift+n", "{m}+w"]',
        # Also off g, for the same reason, and back on it when lazygit is off.
        (f'new_worktree = "{m}+r"' if gitkey
         else f'new_worktree = ["prefix+shift+g", "{m}+r"]'),
        # herdr asks for confirmation before removing, so a chord is safe here.
        f'remove_worktree = "{m}+shift+r"',
        f'split_vertical = ["prefix+v", "{m}+e"]',
        f'split_horizontal = ["prefix+minus", "{m}+minus"]',
    ]

# herdr leaves switch_workspace unbound, so without this there is no way to
# reach a workspace by number at all. It is prefix-only, so it is written even
# when the chord family is off: opting out of alt chords should not cost you
# workspace numbers.
keys.append('switch_workspace = "prefix+1..9"')

# See the comment on `scrollbars` above for what the scrollbar column costs.
# The label is written either way; the sort order only when the config names
# one, because herdr's own default is a reasonable answer and this script has
# no better one.
ui = [
    "pane_scrollbars = " + ("true" if scrollbars == "true" else "false"),
    "show_agent_labels_on_pane_borders = " + ("true" if labels == "true" else "false"),
]
if panelsort:
    ui.append(f'agent_panel_sort = "{panelsort}"')

# A theme, and a toast. Both tables stay empty unless the config names a value,
# so a machine that says nothing about either keeps what herdr already does.
#
# auto_switch asks the attached client for its background colour over OSC 11
# and picks dark_name or light_name from the answer. That is the setting that
# lets one herdr server serve a dark terminal on one device and a light one on
# another - an e-ink panel among them - without either client changing the
# other. dark_name repeats `name` because a client that answers nothing at all
# falls back to dark.
themelines = []
if theme:
    themelines = [f'name = "{theme}"']
    if themelight:
        themelines += [
            "auto_switch = " + ("true" if themeauto == "true" else "false"),
            f'dark_name = "{theme}"',
            f'light_name = "{themelight}"',
        ]

toastlines = [f'delivery = "{toast}"'] if toast else []

# TOML forbids a duplicate key, so a hand-written keymap that already sets
# something this script manages would make the merged file unparseable and
# herdr would reject the lot. Drop our own keys from the user's [keys] table,
# and any [[keys.command]] bound to a key we are about to claim, before
# inserting. Anything we do not manage is left exactly as it was.
def names(lines):
    return {k.split("=", 1)[0].strip() for k in lines if "=" in k}


pending = {"[keys]": keys, "[ui]": ui, "[theme]": themelines,
           "[ui.toast]": toastlines, "[worktrees]": [f'directory = "{wt}"']}
managed = {header: names(lines) for header, lines in pending.items()}
# A theme is one setting spelled across four keys, so it is claimed whole or
# not at all. Claiming only what gets written leaves a hand-written
# `auto_switch` and `light_name` beside the new `name`, and a light client then
# keeps the theme the user is replacing.
if themelines:
    managed["[theme]"] = {"name", "auto_switch", "dark_name", "light_name"}
claimed = {key for key, *_ in CUSTOM if key}


def array_depth(line, depth):
    # Brackets in a binding ("alt+[") or an inline comment are not array delimiters.
    line = re.sub(r'''"(?:\\.|[^"\\])*"|'[^']*'|#.*''', '', line)
    value = line if depth else line.partition("=")[2]
    if not depth and not value.lstrip().startswith("["):
        return 0
    return max(0, depth + value.count("[") - value.count("]"))


def strip_managed(table, names):
    # Drop the settings this script manages, and the comment block that
    # introduced each one. Removing the setting alone strands its comment: the
    # user is left with a run of bare headings describing settings that are no
    # longer there, which reads as a broken config.
    #
    # A key binding can be a multiline array. Dropping the first line
    # alone strands the rest as bare list items, which is invalid TOML - and
    # herdr answers that by rejecting the whole file, so one hand-written
    # binding written that way would cost the user every binding.
    out, pending, depth = [], [], 0
    for ln in table:
        if depth > 0:
            depth = array_depth(ln, depth)
            continue
        stripped = ln.strip()
        if stripped.startswith("#") or not stripped:
            pending.append(ln)
            continue
        if "=" in ln and ln.split("=", 1)[0].strip() in names:
            pending = []
            depth = array_depth(ln, 0)
            continue
        out.extend(pending)
        pending = []
        out.append(ln)
    if depth:
        sys.exit(f"herdr: cannot find the end of a key binding, leaving {path} unchanged")
    out.extend(pending)
    return out


# A table header on its own line, and nothing else. `line.startswith("[")` is
# not enough: a value spanning several lines puts its own list items at the
# start of a line, and `  [1, 2],` would then read as a new table.
HEADER = re.compile(r"^\s*(\[\[?[^\[\]]*\]\]?)\s*(?:#.*)?$")


def tables(lines):
    header, current, depth = None, [], 0
    for line in lines:
        match = HEADER.match(line)
        if not depth and match:
            if current:
                yield header, current
            header, current = match.group(1), []
        elif not match:
            depth = array_depth(line, depth)
        current.append(line)
    if current:
        yield header, current


# Keep each multiline string on one logical line. Its contents can look like
# table headers or bindings, but belong to the user's command.
def logical_lines(text):
    tokens = re.compile(r'''
        \#.*                             # comment
      | "{3}(?:\\[\s\S]|[^"\\]|"(?!""))*"{3,5}  # multiline basic string
      | '{3}[\s\S]*?'{3,5}               # multiline literal string
      | "(?:\\.|[^"\\\n])*" | '[^'\n]*'  # single-line strings
      | \n
    ''', re.VERBOSE)
    start = 0
    for token in tokens.finditer(text):
        if token[0] == "\n":
            yield text[start:token.start()]
            start = token.end()
    if start < len(text):
        yield text[start:]


kept = []
for header, table in tables(logical_lines(text)):
    if header == "[[keys.command]]":
        bound = re.search(r'(?m)^\s*key\s*=\s*"([^"]+)"', "\n".join(line.split("\n", 1)[0] for line in table))
        if bound and bound.group(1) in claimed:
            continue
    lines = pending.pop(header, None)
    if lines:
        kept.extend([table[0], begin, *lines, end])
        table = strip_managed(table[1:], managed[header])
    kept.extend(table)

# Only tables the user didn't declare need a new header.
block = []
for header, lines in pending.items():
    if lines:
        if block:
            block.append("")
        block += [header] + lines
block += custom_blocks()
text = "\n".join(kept).rstrip("\n") + "\n\n" + "\n".join([begin] + block + [end]) + "\n"

try:
    import tomllib
except ImportError:  # Python before 3.11 relies on herdr config check.
    pass
else:
    try:
        tomllib.loads(text)
    except tomllib.TOMLDecodeError as error:
        sys.exit(f"herdr: invalid merged TOML, leaving {path} unchanged: {error}")
open(path, "w").write(text)
PY
  if herdr config check 2>&1 | grep -q "^config: ok"; then
    herdr server reload-config >/dev/null 2>&1
    say "herdr keymap applied and reloaded"
  else
    say "herdr config check failed, review $HERDR_CFG"
    herdr config check 2>&1 | sed 's/^/    /' | head -5
  fi

  local integ; integ=$(cfg_get herdr.integration none)
  if [ "$integ" != "none" ] && [ -n "$integ" ]; then
    if herdr integration install "$integ" >/dev/null 2>&1; then
      say "herdr $integ state hook installed"
      patch_herdr_pi_status
    fi
  fi
}

apply_herdr_numbers() {
  have herdr || return 0
  [ "$(cfg_get herdr.renumber_plugin true)" = "true" ] || return 0

  local dir="$ACSTACK_ROOT/herdr-numbers"
  mkdir -p "$dir"
  # An absolute command: herdr runs argv without a shell and resolves relative
  # commands from the plugin root, not from PATH.
  cat > "$dir/herdr-plugin.toml" <<H
id = "acstack.herdr-numbers"
name = "ACStack workspace numbers"
version = "1.0.0"
min_herdr_version = "0.8.0"
description = "Keep the sidebar numbers matching prefix+1..9"
platforms = ["linux", "macos", "windows"]

# Every event that can move a sidebar row. workspace.moved and
# workspace.reordered are deliberately absent: the realignment emits both, so
# hooking them would loop forever. The helper is idempotent, so the overlap
# between the workspace and worktree events costs nothing.
[[events]]
on = "workspace.created"
command = ["$BIN/acstack-herdr-renumber"]

[[events]]
on = "workspace.closed"
command = ["$BIN/acstack-herdr-renumber"]

[[events]]
on = "worktree.created"
command = ["$BIN/acstack-herdr-renumber"]

[[events]]
on = "worktree.opened"
command = ["$BIN/acstack-herdr-renumber"]

[[events]]
on = "worktree.removed"
command = ["$BIN/acstack-herdr-renumber"]
H

  if herdr plugin list 2>/dev/null | grep -q "acstack.herdr-numbers"; then
    say "herdr numbers plugin already linked"
  elif herdr plugin link "$dir" >/dev/null 2>&1; then
    say "herdr numbers plugin linked, sidebar numbers stay aligned"
  else
    say "herdr plugin link failed; run acstack-herdr-renumber by hand"
  fi
}

# Keep herdr's own writer as the sole pane authority; reapply after it is replaced.
patch_herdr_pi_status() {
  python3 "$SCRIPT_DIR/lib/patch-herdr-pi.py" "$PI_DIR/extensions/herdr-agent-state.ts" "$@" \
    || say "pi: herdr background status patch was not applied; reporter left unchanged"
}
