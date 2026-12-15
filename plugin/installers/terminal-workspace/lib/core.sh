have() { command -v "$1" >/dev/null 2>&1; }

require_yaml() {
  python3 -c 'import yaml' 2>/dev/null || {
    echo "PyYAML is required to read $CFG (pip install --user pyyaml)" >&2
    exit 1
  }
  py "${1:-$CFG}" "$SCRIPT_DIR"/../{terminal-workspace,pi-setup}/config.example.yaml <<'PY' || exit 1
import os, sys, yaml
path, *examples = sys.argv[1:]
if not os.path.lexists(path):
    sys.exit(0)

# A repeated switch is ambiguous even when the parser accepts it.
class Config(yaml.SafeLoader):
    def construct_mapping(self, node, deep=False):
        keys = [k.value for k, _ in node.value]
        if len(keys) != len(set(keys)):
            sys.exit(f"{path}: duplicate mapping key at line {node.start_mark.line + 1}")
        return super().construct_mapping(node, deep)

try:
    with open(path) as f:
        config = yaml.load(f, Loader=Config)
except (OSError, yaml.YAMLError, UnicodeError) as error:
    sys.exit(f"Cannot read {path}: {error}")
if config is None:
    sys.exit(0)  # An empty file uses the defaults.
# A misspelled switch can uninstall a package. The examples identify the
# switches; pi.settings has its own validation and accepts bare `off`.
def validate(section, defaults, prefix=''):
    if not isinstance(section, dict):
        sys.exit(f"{path}: expected a mapping for {prefix.rstrip('.') or 'the config'}")
    for key, default in defaults.items():
        if key not in section:
            continue
        value = section[key]
        if isinstance(default, bool) and not isinstance(value, bool):
            sys.exit(f"{path}: {prefix}{key} must be true or false")
        if isinstance(default, dict) and value is not None and prefix + key != 'pi.settings':
            validate(value, default, prefix + key + '.')

for example in examples:
    with open(example) as f:
        validate(config, yaml.safe_load(f))
PY
}

arch_supported() {
  case "$(uname -m)" in
    x86_64|amd64) return 0 ;;
    *) say "prebuilt binaries are x86_64 only, and this is $(uname -m)"
       say "install herdr, delta, diffnav, and lazygit yourself, then run apply again"
       return 1 ;;
  esac
}
say()  { printf '  %s\n' "$*"; }

py() { python3 - "$@"; }

# Reads one dotted path. require_yaml runs first, so a fallback here means
# the key is absent, never that yaml failed to import.
cfg_get() {  # cfg_get <dotted.path> <default>
  ACSTACK_CFG="$CFG" py "$1" "${2:-}" <<'PY'
import os, sys
import yaml
p = os.environ["ACSTACK_CFG"]
if not os.path.isfile(p):
    print(sys.argv[2]); raise SystemExit
d = yaml.safe_load(open(p)) or {}
for k in sys.argv[1].split("."):
    d = d.get(k) if isinstance(d, dict) else None
    if d is None: break
if isinstance(d, bool): d = "true" if d else "false"
print(d if d is not None else sys.argv[2])
PY
}

# neovim and rex write into a config the user built, so they start off.
# Every other component owns its files outright and starts on.
enabled_default() {  # enabled_default <component>
  case "$1" in neovim|rex) echo false ;; *) echo true ;; esac
}

# Every component with an enabled key, in the order status lists them.
COMPONENTS="herdr gh_dash diffnav delta tuicr lazygit harlequin neovim rex yazi markdown remote"

on() {  # on <component> - true when the master switch and the component are both on
  local active
  active=$(cfg_get "$1.enabled" "$(enabled_default "$1")") || exit 1
  [ "$workspace_enabled" = true ] && [ "$active" = true ]
}

strip_block() {  # strip_block <begin> <end> <file>... - true when a block was removed
  py "$@" <<'PY'
import os, re, sys
b, e, *paths = sys.argv[1:]
hit = False
for p in paths:
    if os.path.isfile(p):
        t = open(p).read()
        n = re.sub(re.escape(b) + r".*?" + re.escape(e) + r"\n?", "", t, flags=re.S)
        if n != t:
            open(p, "w").write(n)
            hit = True
sys.exit(0 if hit else 1)
PY
}

# Sets <component>.enabled to false by editing that one line, because a round
# trip through yaml would drop every comment in the user's file.
cfg_set_disabled() {  # cfg_set_disabled <component>
  mkdir -p "$(dirname "$CFG")"
  py "$CFG" "$1" <<'PY'
import os, re, sys, yaml
p, comp = sys.argv[1:]
t = open(p).read() if os.path.isfile(p) else ""
expected = yaml.safe_load(t) or {}
present = comp in expected
has_switch = 'enabled' in (expected.get(comp) or {})
expected[comp] = {**(expected.get(comp) or {}), 'enabled': False}
m = re.search(r"(?m)^%s:[ \t]*(#.*)?\n" % re.escape(comp), t)
if not m:
    if present:
        sys.exit("%s in %s is not a plain block; set %s.enabled: false by hand" % (comp, p, comp))
    t += ("" if t.endswith("\n") or not t else "\n") + "%s:\n  enabled: false\n" % comp
else:
    # The block runs to the next line that starts in column zero.
    end = re.search(r"(?m)^\S", t[m.end():])
    end = m.end() + end.start() if end else len(t)
    block, n = re.subn(r"(?m)^([ \t]+enabled:[ \t]*)[^#\n]*?([ \t]*(#.*)?)$",
                       r"\g<1>false\g<2>", t[m.end():end], count=1)
    if not n:
        if has_switch:
            sys.exit(f"Cannot safely edit {p}; set {comp}.enabled: false by hand")
        block = "  enabled: false\n" + block
    t = t[:m.end()] + block + t[end:]
if yaml.safe_load(t) != expected:
    sys.exit(f"Cannot safely edit {p}; set {comp}.enabled: false by hand")
open(p, "w").write(t)
PY
}

# The example config that shipped beside this script. Both `outdated` and the
# stamp read it, so resolve it once.
EXAMPLE="$SCRIPT_DIR/config.example.yaml"
STAMP="$(dirname "$CFG")/terminal-workspace.applied"

# Reads a yaml list into one item per line. cfg_get prints a python list repr
# for a list value, which no caller can use.
cfg_get_list() {  # cfg_get_list <dotted.path> <space-separated default>
  ACSTACK_CFG="$CFG" py "$1" "${2:-}" <<'PY'
import os, sys
import yaml
p = os.environ["ACSTACK_CFG"]
d = (yaml.safe_load(open(p)) or {}) if os.path.isfile(p) else {}
for k in sys.argv[1].split("."):
    d = d.get(k) if isinstance(d, dict) else None
    if d is None: break
print("\n".join(str(x) for x in d) if isinstance(d, list) else sys.argv[2].replace(" ", "\n"))
PY
}

# What `apply` had to offer, recorded so a later run can tell what arrived
# since. Without it, a component added by an upgrade is invisible: cfg_get
# returns its default, apply installs it, and nobody is ever told it is there.
write_stamp() {
  [ -f "$EXAMPLE" ] || return 0
  mkdir -p "$(dirname "$STAMP")"
  { echo "# written by acstack terminal-workspace apply, do not edit"
    py "$EXAMPLE" <<'PY'
import sys
import yaml
for k in (yaml.safe_load(open(sys.argv[1])) or {}):
    print(k)
PY
  } > "$STAMP"
}

install_binary() {  # install_binary <name> <repo> <asset-match>
  local name="$1" repo="$2" match="$3"
  # `upgrade` reinstalls over a binary that is already here. `apply` never
  # does: it installs what is missing and leaves what is not.
  if [ "${INSTALL_FORCE:-0}" != "1" ] && have "$name"; then
    say "$name already installed"; return 0
  fi
  local url json
  # py reads its script from stdin, so the release JSON has to arrive by
  # environment rather than by pipe: a pipe here is silently swallowed by
  # the heredoc and python then reads an empty stdin.
  json=$(curl -sSf "https://api.github.com/repos/$repo/releases/latest" 2>/dev/null)
  [ -z "$json" ] && { say "$name: could not reach the GitHub release API"; return 1; }
  url=$(ACSTACK_JSON="$json" py "$match" <<'PY'
import json, os, sys
try:
    d = json.loads(os.environ["ACSTACK_JSON"])
except ValueError:
    raise SystemExit
for a in d.get("assets", []):
    # yazi publishes .zip only; delta and glow publish .tar.gz. Take either.
    if sys.argv[1] in a["name"] and a["name"].endswith((".tar.gz", ".tgz", ".zip")):
        print(a["browser_download_url"]); break
PY
)
  [ -z "$url" ] && { say "$name: no matching release asset, install manually"; return 1; }
  # Explicit cleanup rather than `trap ... RETURN`: a RETURN trap stays
  # registered for every later function return in this shell, where $tmp is
  # gone and `set -u` then aborts the run.
  local tmp found ar; tmp=$(mktemp -d)
  case "$url" in *.zip) ar="$tmp/a.zip" ;; *) ar="$tmp/a.tgz" ;; esac
  if ! curl -sL "$url" -o "$ar"; then
    rm -rf "$tmp"; say "$name: download failed"; return 1
  fi
  case "$ar" in
    *.zip) have unzip || { rm -rf "$tmp"; say "$name: needs unzip"; return 1; }
           unzip -qo "$ar" -d "$tmp" || { rm -rf "$tmp"; say "$name: unzip failed"; return 1; } ;;
    *)     tar xzf "$ar" -C "$tmp" || { rm -rf "$tmp"; say "$name: untar failed"; return 1; } ;;
  esac
  found=$(find "$tmp" -type f -name "$name" | head -1)
  if [ -z "$found" ]; then
    rm -rf "$tmp"; say "$name: binary not found in archive"; return 1
  fi
  mkdir -p "$BIN"; cp "$found" "$BIN/$name"; chmod +x "$BIN/$name"
  rm -rf "$tmp"
  say "$name installed to $BIN/$name"
}

install_plain_github_binary() {  # install_plain_github_binary <name> <repo> <asset-match>
  local name="$1" repo="$2" match="$3"
  if [ "${INSTALL_FORCE:-0}" != "1" ] && have "$name"; then
    say "$name already installed"; return 0
  fi
  local json url tmp
  json=$(curl -sSf "https://api.github.com/repos/$repo/releases/latest" 2>/dev/null)
  [ -z "$json" ] && { say "$name: could not reach the GitHub release API"; return 1; }
  url=$(ACSTACK_JSON="$json" py "$match" <<'PY'
import json, os, sys
try:
    d = json.loads(os.environ["ACSTACK_JSON"])
except ValueError:
    raise SystemExit
for a in d.get("assets", []):
    if sys.argv[1] in a["name"]:
        print(a["browser_download_url"]); break
PY
)
  [ -z "$url" ] && { say "$name: no matching release asset, install manually"; return 1; }
  tmp=$(mktemp)
  if ! curl -fsSL "$url" -o "$tmp"; then
    rm -f "$tmp"; say "$name: download failed"; return 1
  fi
  mkdir -p "$BIN"; cp "$tmp" "$BIN/$name"; chmod +x "$BIN/$name"
  rm -f "$tmp"
  say "$name installed to $BIN/$name"
}

install_npm_tool() {  # install_npm_tool <command> <package>
  local command="$1" package="$2"
  if have "$command"; then say "$command already installed"; return 0; fi
  have npm || { say "$command: npm not installed, skipping"; return 0; }
  if npm install -g "$package" >/dev/null 2>&1; then
    say "$command installed with npm"
  else
    say "$command install failed, run: npm install -g $package"
  fi
}

install_uv_tool() {  # install_uv_tool <command> <package>
  local command="$1" package="$2"
  if have "$command"; then say "$command already installed"; return 0; fi
  have uv || { say "$command: uv not installed, skipping"; return 0; }
  if uv tool install "$package" >/dev/null 2>&1; then
    say "$command installed with uv"
  else
    say "$command install failed, run: uv tool install $package"
  fi
}

write_helpers() {
  mkdir -p "$BIN"
  # Helpers this script used to write and no longer does. Upgrading otherwise
  # leaves them on PATH, shadowing nothing but confusing everything.
  rm -f "$BIN"/acstack-files "$BIN"/acstack-files-tab "$BIN"/acstack-bridge \
        "$BIN"/acstack-yazi-tab "$BIN"/acstack-tab "$BIN"/acstack-renumber "$BIN"/acstack-md-lib

  local src name written=()
  for src in "$SCRIPT_DIR"/helpers/acstack-*; do
    [ -f "$src" ] || continue
    name=${src##*/}
    cp "$src" "$BIN/$name"
    chmod +x "$BIN/$name"
    written+=("$name")
  done

  # The one helper with a path in the config. The source holds the default, so
  # this carries nothing but a value the user chose.
  ACSTACK_DB_CFG="$(cfg_get harlequin.config_path "~/.acstack/harlequin.toml")" \
    py "$BIN/acstack-db" <<'PY'
import os, re, sys
# A bash single-quoted literal, so a path with a space or a quote in it reaches
# the helper as one word rather than as shell syntax.
v = "'" + os.environ["ACSTACK_DB_CFG"].replace("'", "'\\''") + "'"
p = sys.argv[1]
t = open(p).read()
t, n = re.subn(r"(?m)^DB_CFG_DEFAULT=.*# acstack:config_path$",
               lambda m: "DB_CFG_DEFAULT=" + v + "  # acstack:config_path", t)
if n:
    open(p, "w").write(t)
PY

  say "helpers written: $(IFS=,; echo "${written[*]}" | sed 's/,/, /g')"
}
