#!/usr/bin/env bash
# Local test harness for install-herdr-block.sh.
#
# The script installs part of a dev setup on a fresh Linux machine, entirely
# under $HOME, with no root. It has a plan mode that only prints and an apply
# mode that acts. This harness drives it hermetically: every external tool it
# reaches for is either a small fake executable we control (which logs its argv
# so a test can assert on what was called) or is deliberately absent, so the
# result is fully determined by what each case wires up.
#
# The real machine this harness runs on already has herdr and a real
# ~/.config/herdr/config.toml. Nothing real may be
# touched, so PATH is built from scratch per case rather than inherited: only a
# curated whitelist of generic coreutils is let through from the real
# filesystem, and uname / sudo are deliberately NOT on that whitelist so that
# every case controls them via fakes. HOME points at a private temp directory,
# so no write outside the temp dir is possible.
#
# Run it:  bash tests/test-host-install.sh
# Exit code is 0 when every check passes, 1 otherwise.

set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_HERDR="${SCRIPT_DIR}/../plugin/skills/host/install-herdr-block.sh"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

pass=0
fail=0
ok()   { printf '  \033[32mPASS\033[0m %s\n' "$1"; pass=$((pass + 1)); }
no()   { printf '  \033[31mFAIL\033[0m %s\n' "$1"; fail=$((fail + 1)); }

# Every check is about the observable behaviour of a script that was just run,
# so a check can never pass when the script under test is absent: RAN_OK is set
# by run_herdr and gates the whole suite. Once the script exists
# this gate is a no-op.
RAN_OK=0
check() { if [ "${RAN_OK:-0}" = "1" ] && eval "$2"; then ok "$1"; else no "$1"; fi; }

# --- a curated "safe" PATH dir: generic coreutils the scripts may legitimately
# need internally, symlinked from the real filesystem. Deliberately excludes
# uname and sudo, so each case fully controls those. ---------
SAFE_TOOLS_DIR="$WORK/.safe-bin"
mkdir -p "$SAFE_TOOLS_DIR"
for name in bash sh cat grep egrep fgrep sed awk gawk cut tr wc dirname \
            basename readlink realpath env mktemp head tail sort uniq \
            find stat expr date id pwd ls tee xargs \
            mkdir rmdir cp mv rm ln chmod touch install \
            diff cmp sha256sum md5sum; do
  for d in /usr/bin /bin /usr/local/bin; do
    if [ -x "$d/$name" ] && [ ! -e "$SAFE_TOOLS_DIR/$name" ]; then
      ln -s "$d/$name" "$SAFE_TOOLS_DIR/$name"
    fi
  done
done

# ============================================================================
# Fixture builders (fakes)
# ============================================================================

# The platform gate's only input. Logs every invocation so "--help performs no
# detection" is assertable.
fake_uname() { # $1=dir $2=value $3=logfile
  cat > "$1/uname" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$3"
printf '%s\n' '$2'
exit 0
EOF
  chmod +x "$1/uname"
}

# Present on PATH purely so that any attempt to escalate is recorded rather
# than failing with "command not found".
fake_sudo() { # $1=dir $2=logfile
  cat > "$1/sudo" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$2"
exit 0
EOF
  chmod +x "$1/sudo"
}

# ============================================================================
# Per-case environment
# ============================================================================
CN=0
RUNI=0
new_case() {
  CN=$((CN + 1))
  CASE="$WORK/c$CN"
  BIN="$CASE/bin"
  HOME_DIR="$CASE/home"
  CWD_DIR="$CASE/cwd"
  mkdir -p "$BIN" "$HOME_DIR" "$CWD_DIR"
  RUN_PATH="$BIN:$SAFE_TOOLS_DIR"
  RAN_OK=0

  UNAME_LOG="$CASE/uname.log"
  SUDO_LOG="$CASE/sudo.log"
  # Extra environment variables to let through `env -i`, as NAME=value words.
  ENV_EXTRA=()

  # Path the contract fixes for install-herdr-block.sh.
  CFG="$HOME_DIR/.config/herdr/config.toml"

  fake_uname "$BIN" "Linux" "$UNAME_LOG"
  fake_sudo "$BIN" "$SUDO_LOG"
}

# Runs a script fully hermetically: only $RUN_PATH, $HOME_DIR and cwd=$CWD_DIR
# reach it. Everything else the real shell has is stripped by `env -i`.
# Sets $OUT, $EC, $ERR.
_run() { # $1=script, rest=args
  local script="$1"; shift
  RUNI=$((RUNI + 1))
  local stderr_file="$CASE/stderr.$RUNI"
  RAN_OK=0
  [ -f "$script" ] && RAN_OK=1
  OUT="$(cd "$CWD_DIR" && env -i PATH="$RUN_PATH" HOME="$HOME_DIR" "${ENV_EXTRA[@]}" bash "$script" "$@" 2>"$stderr_file")"
  EC=$?
  ERR="$(cat "$stderr_file" 2>/dev/null)"
}
run_herdr() { _run "$SCRIPT_HERDR" "$@"; }

# ============================================================================
# Assertion helpers
# ============================================================================

# Recursive content+size+symlink-target snapshot, for "writes nothing" and
# "same on-disk result" checks.
snapshot_dir() {
  find "$1" 2>/dev/null | sort | while read -r p; do
    if [ -L "$p" ]; then
      printf '%s|link|%s\n' "$p" "$(readlink "$p" 2>/dev/null)"
    elif [ -f "$p" ]; then
      printf '%s|%s|%s\n' "$p" "$(stat -c '%s' "$p" 2>/dev/null)" "$(sha256sum "$p" 2>/dev/null | cut -d' ' -f1)"
    else
      printf '%s|dir\n' "$p"
    fi
  done
}

# stdout assertions. out_lacks deliberately requires non-empty output, so an
# absence claim can never pass by the script printing nothing at all.
out_has()     { printf '%s\n' "$OUT" | grep -qF -- "$1"; }
out_lacks()   { [ -n "$OUT" ] && ! printf '%s\n' "$OUT" | grep -qF -- "$1"; }

# Combined stdout+stderr, for messages whose stream the contract leaves open.
msg()         { printf '%s\n%s\n' "$OUT" "$ERR"; }
msg_has()     { msg | grep -qF -- "$1"; }
msg_matches() { msg | grep -Eqi -- "$1"; }

# Step lines are numbered from 1 in a stable order, one line per step. This
# picks the line for step N, accepting the common numbering shapes:
#   "1. ...", "1) ...", "[1/5] ...", "Step 1: ...", "1 ..."
nth_line()  { printf '%s\n' "$OUT" | grep -E "^[[:space:]]*(\[|[Ss]tep )?$1[^0-9]" | head -1; }
step_status_present() { nth_line "$1" | grep -Eq '\[(todo\]|done\]|skip:|skipped:)'; }

# A fake's argv log is absent: the fake never ran.
no_log()    { [ ! -f "$1" ]; }

file_has()   { [ -f "$1" ] && grep -qF -- "$2" "$1"; }
file_lacks() { [ -f "$1" ] && ! grep -qF -- "$2" "$1"; }

# Substrings must all be present in the file, each on a later line than the one
# before it.
lines_in_order() { # $1=file, rest=substrings
  local f="$1"; shift
  local prev=0 n s
  [ -f "$f" ] || return 1
  for s in "$@"; do
    n="$(grep -nF -- "$s" "$f" 2>/dev/null | head -1 | cut -d: -f1)"
    [ -n "$n" ] || return 1
    [ "$n" -gt "$prev" ] || return 1
    prev="$n"
  done
  return 0
}

sha() { sha256sum "$1" 2>/dev/null | cut -d' ' -f1; }

# The managed block, exactly.
BLOCK_START='# >>> acstack terminal-workspace >>>'
BLOCK_END='# <<< acstack terminal-workspace <<<'
BLOCK_TABLE='[worktrees]'
BLOCK_DIR_DEFAULT='directory = "~/.herdr/worktrees"'
EXPECTED_BLOCK="$(printf '%s\n%s\n%s\n%s\n' "$BLOCK_START" "$BLOCK_TABLE" "$BLOCK_DIR_DEFAULT" "$BLOCK_END")"

block_text() { sed -n "/^# >>> acstack terminal-workspace >>>\$/,/^# <<< acstack terminal-workspace <<<\$/p" "$1" 2>/dev/null; }
block_is_exactly_default() { [ "$(block_text "$1")" = "$EXPECTED_BLOCK" ]; }
count_in_file() { local n=0; [ -f "$1" ] && n="$(grep -cF -- "$2" "$1")"; printf '%s\n' "${n:-0}"; }

# The block terminal-workspace setup.sh writes: the same two markers around
# [keys], one [[keys.command]] per binding, and [worktrees] at the end. Both
# scripts fence their block with these markers, so this is the block the herdr
# installer must never replace.
write_wide_block() { # $1=file, $2=worktrees directory
  mkdir -p "$(dirname "$1")"
  {
    printf '[ui]\nagent_panel_sort = "recent"\n\n'
    printf '%s\n' "$BLOCK_START"
    printf '[keys]\ngoto = "prefix+t"\n\n'
    printf '[[keys.command]]\nkey = "alt+g"\ncommand = "lazygit"\n\n'
    printf '%s\n' "$BLOCK_TABLE"
    printf 'directory = "%s"\n' "$2"
    printf '%s\n' "$BLOCK_END"
  } > "$1"
}

# The refusal message for a doubled block must name both blocks: either both
# start-marker line numbers, or a word meaning "more than one".
mentions_multiple_blocks() { # $1,$2 = the two start-marker line numbers
  if msg | grep -qw -- "$1" && msg | grep -qw -- "$2"; then
    return 0
  fi
  msg_matches 'more than one|multiple|twice|duplicat|two '
}

echo "Testing: $SCRIPT_HERDR"
echo "Workdir: $WORK"
echo ""

# ############################################################################
# PART 1 - invocation
# ############################################################################

echo "Case 1: install-herdr-block.sh invocation"
new_case
BEFORE="$(snapshot_dir "$HOME_DIR")"
run_herdr --help
AFTER="$(snapshot_dir "$HOME_DIR")"
check "herdr --help exits 0"                          '[ "$EC" -eq 0 ]'
check "herdr --help prints usage to stdout"           '[ -n "$OUT" ]'
check "herdr --help performs no action"               '[ "$BEFORE" = "$AFTER" ]'
check "herdr --help performs no detection (no uname)" 'no_log "$UNAME_LOG"'
check "herdr --help creates no config file"           '[ ! -e "$CFG" ]'

new_case
run_herdr
check "herdr with no mode exits 64"                   '[ "$EC" -eq 64 ]'
check "herdr with no mode writes to stderr"           '[ -n "$ERR" ]'
check "herdr with no mode creates no config"          '[ ! -e "$CFG" ]'

new_case
run_herdr --plan --apply
check "herdr with both modes exits 64"                '[ "$EC" -eq 64 ]'
check "herdr with both modes writes to stderr"        '[ -n "$ERR" ]'
check "herdr with both modes creates no config"       '[ ! -e "$CFG" ]'

new_case
run_herdr --bogus-flag-nobody-defined
check "herdr unknown argument exits 64"               '[ "$EC" -eq 64 ]'
check "herdr unknown argument writes to stderr"       '[ -n "$ERR" ]'

new_case
run_herdr --apply --bogus-flag-nobody-defined
check "herdr unknown argument beside --apply exits 64" '[ "$EC" -eq 64 ]'
check "herdr unknown argument beside --apply errors"   '[ -n "$ERR" ]'

# ############################################################################
# PART 2 - platform gate (Linux only)
# ############################################################################

echo "Case 2: install-herdr-block.sh platform gate"
new_case
fake_uname "$BIN" "Darwin" "$UNAME_LOG"
BEFORE="$(snapshot_dir "$HOME_DIR")"
run_herdr --plan
AFTER="$(snapshot_dir "$HOME_DIR")"
check "herdr --plan on Darwin exits 3"                '[ "$EC" -eq 3 ]'
check "herdr --plan on Darwin prints to stdout"       '[ -n "$OUT" ]'
check "herdr --plan on Darwin names the platform"     'out_has "Darwin"'
check "herdr --plan on Darwin writes nothing"         '[ "$BEFORE" = "$AFTER" ]'

new_case
fake_uname "$BIN" "Darwin" "$UNAME_LOG"
BEFORE="$(snapshot_dir "$HOME_DIR")"
run_herdr --apply
AFTER="$(snapshot_dir "$HOME_DIR")"
check "herdr --apply on Darwin exits 3"               '[ "$EC" -eq 3 ]'
check "herdr --apply on Darwin prints to stdout"      '[ -n "$OUT" ]'
check "herdr --apply on Darwin names the platform"    'out_has "Darwin"'
check "herdr --apply on Darwin creates no config"     '[ ! -e "$CFG" ]'
check "herdr --apply on Darwin writes nothing"        '[ "$BEFORE" = "$AFTER" ]'

new_case
fake_uname "$BIN" "MINGW64_NT-10.0" "$UNAME_LOG"
run_herdr --plan
check "herdr --plan on MINGW64 exits 3"               '[ "$EC" -eq 3 ]'
check "herdr --plan on MINGW64 names the platform"    'out_has "MINGW64_NT-10.0"'

new_case
fake_uname "$BIN" "MINGW64_NT-10.0" "$UNAME_LOG"
run_herdr --apply
check "herdr --apply on MINGW64 exits 3"              '[ "$EC" -eq 3 ]'
check "herdr --apply on MINGW64 names the platform"   'out_has "MINGW64_NT-10.0"'

# ############################################################################
# PART 3 - install-herdr-block.sh
# ############################################################################

echo "Case 3: herdr --plan when the config file is absent"
new_case
BEFORE="$(snapshot_dir "$HOME_DIR")"
BEFORE_CWD="$(snapshot_dir "$CWD_DIR")"
run_herdr --plan
AFTER="$(snapshot_dir "$HOME_DIR")"
AFTER_CWD="$(snapshot_dir "$CWD_DIR")"
check "plan on an absent config exits 0"                 '[ "$EC" -eq 0 ]'
check "plan names the default config path"               'out_has "$CFG"'
check "plan reports step 1 with a status"                'step_status_present 1'
check "plan reports work still to do"                    'out_has "[todo]"'
check "plan reports nothing as [done]"                   'out_lacks "[done]"'
check "plan creates no config file"                      '[ ! -e "$CFG" ]'
check "plan creates no config directory"                 '[ ! -e "$HOME_DIR/.config/herdr" ]'
check "plan leaves HOME untouched"                       '[ "$BEFORE" = "$AFTER" ]'
check "plan leaves cwd untouched"                        '[ "$BEFORE_CWD" = "$AFTER_CWD" ]'
check "plan never mentions sudo"                         'out_lacks "sudo"'
check "plan never invokes sudo"                          'no_log "$SUDO_LOG"'

echo "Case 4: herdr --apply when the config file is absent"
new_case
run_herdr --apply
check "apply on an absent config exits 0"                '[ "$EC" -eq 0 ]'
check "apply creates the parent directory"               '[ -d "$HOME_DIR/.config/herdr" ]'
check "apply creates the config file"                    '[ -f "$CFG" ]'
check "config carries the start marker"                  'file_has "$CFG" "$BLOCK_START"'
check "config carries the [worktrees] table"             'file_has "$CFG" "$BLOCK_TABLE"'
check "config carries the default directory line"        'file_has "$CFG" "$BLOCK_DIR_DEFAULT"'
check "config carries the end marker"                    'file_has "$CFG" "$BLOCK_END"'
check "the four block lines appear in order"             'lines_in_order "$CFG" "$BLOCK_START" "$BLOCK_TABLE" "$BLOCK_DIR_DEFAULT" "$BLOCK_END"'
check "the block is exactly the four contract lines"     'block_is_exactly_default "$CFG"'
check "the tilde path is written literally, unexpanded"  'file_lacks "$CFG" "$HOME_DIR/.herdr"'
check "apply reports the work as [done]"                 'out_has "[done]"'
check "apply never mentions sudo"                        'out_lacks "sudo"'
check "apply never invokes sudo"                         'no_log "$SUDO_LOG"'

echo "Case 5: herdr --apply on a config with no managed block"
new_case
mkdir -p "$(dirname "$CFG")"
cat > "$CFG" <<'FIXTURE'
# hand written herdr config
[theme]
name = "dark"
FIXTURE
BEFORE_SHA="$(sha "$CFG")"
run_herdr --plan
check "plan on a block-less config exits 0"              '[ "$EC" -eq 0 ]'
check "plan on a block-less config reports [todo]"       'out_has "[todo]"'
check "plan on a block-less config changes nothing"      '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
run_herdr --apply
check "apply on a block-less config exits 0"             '[ "$EC" -eq 0 ]'
check "apply reports the work as [done]"                 'out_has "[done]"'
check "the leading comment survives"                     'file_has "$CFG" "# hand written herdr config"'
check "the [theme] table survives"                       'file_has "$CFG" "[theme]"'
check "the theme name survives"                          'file_has "$CFG" "name = \"dark\""'
check "pre-existing lines keep their original order"     'lines_in_order "$CFG" "# hand written herdr config" "[theme]" "name = \"dark\""'
check "the block is appended after existing content"     'lines_in_order "$CFG" "name = \"dark\"" "$BLOCK_START" "$BLOCK_END"'
check "the block is exactly the four contract lines"     'block_is_exactly_default "$CFG"'
check "exactly one start marker exists"                  '[ "$(count_in_file "$CFG" "$BLOCK_START")" -eq 1 ]'
check "exactly one end marker exists"                    '[ "$(count_in_file "$CFG" "$BLOCK_END")" -eq 1 ]'

echo "Case 6: herdr on a config whose block already matches"
new_case
mkdir -p "$(dirname "$CFG")"
{
  printf '# top of file\n'
  printf '[theme]\nname = "dark"\n'
  printf '%s\n' "$BLOCK_START"
  printf '%s\n' "$BLOCK_TABLE"
  printf '%s\n' "$BLOCK_DIR_DEFAULT"
  printf '%s\n' "$BLOCK_END"
} > "$CFG"
BEFORE_SHA="$(sha "$CFG")"
run_herdr --plan
check "plan on an up-to-date config exits 0"             '[ "$EC" -eq 0 ]'
check "plan on an up-to-date config reports [skip:"      'out_has "[skip:"'
check "plan on an up-to-date config has no [todo]"       'out_lacks "[todo]"'
check "plan on an up-to-date config changes nothing"     '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
run_herdr --apply
check "apply on an up-to-date config exits 0"            '[ "$EC" -eq 0 ]'
check "apply on an up-to-date config reports [skipped:"  'out_has "[skipped:"'
check "apply on an up-to-date config has no [done]"      'out_lacks "[done]"'
check "apply leaves the file byte-identical"             '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'

echo "Case 7: herdr replaces a stale managed block in place"
new_case
mkdir -p "$(dirname "$CFG")"
{
  printf '# top comment\n'
  printf '[theme]\nname = "dark"\n'
  printf '%s\n' "$BLOCK_START"
  printf '[worktrees]\n'
  printf 'directory = "/old/place"\n'
  printf 'extra = true\n'
  printf '%s\n' "$BLOCK_END"
  printf '[tail]\nkeep = 1\n'
} > "$CFG"
BEFORE_SHA="$(sha "$CFG")"
run_herdr --plan
check "plan on a stale block exits 0"                    '[ "$EC" -eq 0 ]'
check "plan on a stale block reports [todo]"             'out_has "[todo]"'
check "plan on a stale block changes nothing"            '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
run_herdr --apply
check "apply on a stale block exits 0"                   '[ "$EC" -eq 0 ]'
check "apply on a stale block reports [done]"            'out_has "[done]"'
check "the stale directory value is gone"                'file_lacks "$CFG" "/old/place"'
check "the stale extra key is gone"                      'file_lacks "$CFG" "extra = true"'
check "the default directory line is present"            'file_has "$CFG" "$BLOCK_DIR_DEFAULT"'
check "the block holds only the four contract lines"     'block_is_exactly_default "$CFG"'
check "the leading comment survives"                     'file_has "$CFG" "# top comment"'
check "the [theme] table survives"                       'file_has "$CFG" "[theme]"'
check "the trailing [tail] table survives"               'file_has "$CFG" "[tail]"'
check "the trailing key survives"                        'file_has "$CFG" "keep = 1"'
check "content before and after the block keeps order"   'lines_in_order "$CFG" "# top comment" "[theme]" "$BLOCK_START" "$BLOCK_END" "[tail]" "keep = 1"'
check "still exactly one start marker"                   '[ "$(count_in_file "$CFG" "$BLOCK_START")" -eq 1 ]'
check "still exactly one end marker"                     '[ "$(count_in_file "$CFG" "$BLOCK_END")" -eq 1 ]'

echo "Case 8: herdr refuses a config with two managed blocks"
new_case
mkdir -p "$(dirname "$CFG")"
{
  printf '# top comment\n'
  printf '%s\n' "$BLOCK_START"
  printf '[worktrees]\n'
  printf 'directory = "/first"\n'
  printf '%s\n' "$BLOCK_END"
  printf '[theme]\nname = "dark"\n'
  printf '%s\n' "$BLOCK_START"
  printf '[worktrees]\n'
  printf 'directory = "/second"\n'
  printf '%s\n' "$BLOCK_END"
} > "$CFG"
BEFORE_SHA="$(sha "$CFG")"
FIRST_LN="$(grep -nF -- "$BLOCK_START" "$CFG" | head -1 | cut -d: -f1)"
SECOND_LN="$(grep -nF -- "$BLOCK_START" "$CFG" | tail -1 | cut -d: -f1)"
run_herdr --plan
check "plan on a doubled block exits 4"                  '[ "$EC" -eq 4 ]'
check "plan on a doubled block says something"           '[ -n "$OUT$ERR" ]'
check "plan names both blocks"                           'mentions_multiple_blocks "$FIRST_LN" "$SECOND_LN"'
check "plan on a doubled block changes nothing"          '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
run_herdr --apply
check "apply on a doubled block exits 4"                 '[ "$EC" -eq 4 ]'
check "apply on a doubled block says something"          '[ -n "$OUT$ERR" ]'
check "apply names both blocks"                          'mentions_multiple_blocks "$FIRST_LN" "$SECOND_LN"'
check "apply on a doubled block changes nothing"         '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
check "apply on a doubled block adds no third block"     '[ "$(count_in_file "$CFG" "$BLOCK_START")" -eq 2 ]'

echo "Case 9: herdr refuses an unmanaged [worktrees] table"
new_case
mkdir -p "$(dirname "$CFG")"
{
  printf '# top comment\n'
  printf '[worktrees]\n'
  printf 'directory = "/somewhere/else"\n'
  printf '[theme]\nname = "dark"\n'
} > "$CFG"
BEFORE_SHA="$(sha "$CFG")"
run_herdr --plan
check "plan on an unmanaged [worktrees] exits 4"         '[ "$EC" -eq 4 ]'
check "plan on an unmanaged [worktrees] says something"  '[ -n "$OUT$ERR" ]'
check "plan names the [worktrees] table"                 'msg_has "[worktrees]"'
check "plan says the table would be defined twice"       'msg_matches "twice|duplicat|redefin|two [a-z]*definition"'
check "plan on an unmanaged [worktrees] changes nothing" '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
run_herdr --apply
check "apply on an unmanaged [worktrees] exits 4"        '[ "$EC" -eq 4 ]'
check "apply names the [worktrees] table"                'msg_has "[worktrees]"'
check "apply says the table would be defined twice"      'msg_matches "twice|duplicat|redefin|two [a-z]*definition"'
check "apply on an unmanaged [worktrees] writes nothing" '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
check "apply adds no managed block"                      'file_lacks "$CFG" "$BLOCK_START"'

echo "Case 10: herdr --worktree-dir overrides the directory line"
new_case
run_herdr --apply --worktree-dir /custom/path
check "apply with --worktree-dir exits 0"                '[ "$EC" -eq 0 ]'
check "the block carries the custom directory"           'file_has "$CFG" "directory = \"/custom/path\""'
check "the default directory is not written"             'file_lacks "$CFG" "~/.herdr/worktrees"'
check "the markers are still the managed ones"           'file_has "$CFG" "$BLOCK_START"'
check "the block still carries [worktrees]"              'file_has "$CFG" "$BLOCK_TABLE"'
check "the four block lines still appear in order"       'lines_in_order "$CFG" "$BLOCK_START" "$BLOCK_TABLE" "directory = \"/custom/path\"" "$BLOCK_END"'

new_case
run_herdr --plan --worktree-dir /custom/path
check "plan with --worktree-dir exits 0"                 '[ "$EC" -eq 0 ]'
check "plan with --worktree-dir writes nothing"          '[ ! -e "$CFG" ]'

echo "Case 11: herdr --config overrides the config path"
new_case
ALT="$HOME_DIR/elsewhere/herdr.toml"
run_herdr --apply --config "$ALT"
check "apply with --config exits 0"                      '[ "$EC" -eq 0 ]'
check "the chosen config file is created"                '[ -f "$ALT" ]'
check "the chosen config carries the block"              'block_is_exactly_default "$ALT"'
check "the default config path is left alone"            '[ ! -e "$CFG" ]'

new_case
ALT="$HOME_DIR/elsewhere/herdr.toml"
run_herdr --plan --config "$ALT"
check "plan with --config exits 0"                       '[ "$EC" -eq 0 ]'
check "plan with --config names the chosen path"         'out_has "$ALT"'
check "plan with --config writes nothing"                '[ ! -e "$ALT" ]'

echo "Case 12: herdr --apply is idempotent"
new_case
run_herdr --apply
EC1="$EC"
AFTER_FIRST="$(snapshot_dir "$HOME_DIR")"
SHA_FIRST="$(sha "$CFG")"
run_herdr --apply
AFTER_SECOND="$(snapshot_dir "$HOME_DIR")"
check "first apply exits 0"                              '[ "$EC1" -eq 0 ]'
check "second apply exits 0"                             '[ "$EC" -eq 0 ]'
check "second apply reports nothing as [done]"           'out_lacks "[done]"'
check "second apply reports a [skipped: ...] step"       'out_has "[skipped:"'
check "second apply leaves the file byte-identical"      '[ "$(sha "$CFG")" = "$SHA_FIRST" ]'
check "second apply leaves the same on-disk result"      '[ "$AFTER_FIRST" = "$AFTER_SECOND" ]'
check "second apply adds no second block"                '[ "$(count_in_file "$CFG" "$BLOCK_START")" -eq 1 ]'

echo "Case 13: herdr --plan after a completed --apply"
BEFORE="$(snapshot_dir "$HOME_DIR")"
run_herdr --plan
AFTER="$(snapshot_dir "$HOME_DIR")"
check "plan after apply exits 0"                         '[ "$EC" -eq 0 ]'
check "plan after apply reports nothing as [todo]"       'out_lacks "[todo]"'
check "plan after apply reports a [skip: ...] step"      'out_has "[skip:"'
check "plan after apply writes nothing"                  '[ "$BEFORE" = "$AFTER" ]'

# ############################################################################
# PART 4 - the Windows Subsystem for Linux is not supported
#
# The Windows Subsystem for Linux is a Linux environment running on Windows. It
# reports `Linux` from `uname -s`, so the platform gate alone lets it through,
# and this install is not supported there. Two markers give it away: the WSL_DISTRO_NAME environment
# variable, and the word microsoft in /proc/sys/kernel/osrelease. The osrelease
# path comes from --osrelease-file so a test can supply its own.
# ############################################################################

echo "Case 14: herdr refuses WSL named by WSL_DISTRO_NAME"
new_case
ENV_EXTRA=(WSL_DISTRO_NAME="Ubuntu-22.04")
BEFORE="$(snapshot_dir "$HOME_DIR")"
run_herdr --plan
AFTER="$(snapshot_dir "$HOME_DIR")"
check "herdr --plan under WSL exits 3"                   '[ "$EC" -eq 3 ]'
check "herdr --plan under WSL says something"            '[ "$EC" -eq 3 ] && [ -n "$OUT$ERR" ]'
check "herdr --plan under WSL names the environment"     'msg_matches "WSL|Windows Subsystem"'
check "herdr --plan under WSL writes nothing"            '[ "$EC" -eq 3 ] && [ "$BEFORE" = "$AFTER" ]'
run_herdr --apply
AFTER="$(snapshot_dir "$HOME_DIR")"
check "herdr --apply under WSL exits 3"                  '[ "$EC" -eq 3 ]'
check "herdr --apply under WSL names the environment"    'msg_matches "WSL|Windows Subsystem"'
check "herdr --apply under WSL creates no config"        '[ "$EC" -eq 3 ] && [ ! -e "$CFG" ]'
check "herdr --apply under WSL writes nothing"           '[ "$EC" -eq 3 ] && [ "$BEFORE" = "$AFTER" ]'

echo "Case 15: herdr refuses WSL named by the osrelease file"
new_case
OSR="$CASE/osrelease-wsl"
printf '5.15.146.1-microsoft-standard-WSL2\n' > "$OSR"
OSR_CAPS="$CASE/osrelease-wsl-caps"
printf '4.4.0-19041-Microsoft\n' > "$OSR_CAPS"
BEFORE="$(snapshot_dir "$HOME_DIR")"
run_herdr --plan --osrelease-file "$OSR"
AFTER="$(snapshot_dir "$HOME_DIR")"
check "herdr --plan on a microsoft osrelease exits 3"    '[ "$EC" -eq 3 ]'
check "herdr --plan on a microsoft osrelease explains"   'msg_matches "WSL|Windows Subsystem"'
check "herdr --plan on a microsoft osrelease writes none" '[ "$EC" -eq 3 ] && [ "$BEFORE" = "$AFTER" ]'
run_herdr --apply --osrelease-file "$OSR"
AFTER="$(snapshot_dir "$HOME_DIR")"
check "herdr --apply on a microsoft osrelease exits 3"   '[ "$EC" -eq 3 ]'
check "herdr --apply on a microsoft osrelease writes none" '[ "$EC" -eq 3 ] && [ "$BEFORE" = "$AFTER" ]'
check "herdr --apply on a microsoft osrelease no config"  '[ "$EC" -eq 3 ] && [ ! -e "$CFG" ]'
run_herdr --plan --osrelease-file "$OSR_CAPS"
check "a capitalised Microsoft is detected by herdr too" '[ "$EC" -eq 3 ]'

echo "Case 16: a plain Linux host is untouched by the WSL checks"
new_case
OSR_OK="$CASE/osrelease-plain"
printf '6.8.0-138-generic\n' > "$OSR_OK"
ENV_EXTRA=(WSL_DISTRO_NAME="")
run_herdr --plan --osrelease-file "$OSR_OK"
check "herdr plans normally on a plain Linux host"       '[ "$EC" -eq 0 ]'
run_herdr --apply --osrelease-file "$OSR_OK"
check "herdr applies normally on a plain Linux host"     '[ "$EC" -eq 0 ]'
check "herdr writes the block on a plain Linux host"     'block_is_exactly_default "$CFG"'

new_case
ENV_EXTRA=(WSL_DISTRO_NAME="")
run_herdr --plan
check "an empty WSL_DISTRO_NAME alone still plans herdr" '[ "$EC" -eq 0 ]'

# An osrelease file that is not there says nothing about the environment. A
# machine with no /proc/sys/kernel/osrelease is not the Windows Subsystem for
# Linux, so the run carries on rather than refusing on a missing file.
new_case
MISSING_OSR="$CASE/no-such-osrelease"
run_herdr --plan --osrelease-file "$MISSING_OSR"
check "herdr plans on when the osrelease file is absent" '[ "$EC" -eq 0 ]'
run_herdr --apply --osrelease-file "$MISSING_OSR"
check "herdr applies when the osrelease file is absent"  '[ "$EC" -eq 0 ]'
check "herdr writes the block with no osrelease file"    'block_is_exactly_default "$CFG"'

# ############################################################################
# PART 5 - guard branches
# ############################################################################

echo "Case 17: herdr refuses a config path that is not a regular file"
new_case
NOTAFILE="$HOME_DIR/notafile.toml"
mkdir -p "$NOTAFILE"
BEFORE="$(snapshot_dir "$HOME_DIR")"
run_herdr --plan --config "$NOTAFILE"
AFTER="$(snapshot_dir "$HOME_DIR")"
check "plan on a directory config exits 4"               '[ "$EC" -eq 4 ]'
check "plan on a directory config says why"              '[ -n "$OUT$ERR" ]'
check "plan on a directory config names the path"        'msg_has "$NOTAFILE"'
check "plan on a directory config changes nothing"       '[ "$BEFORE" = "$AFTER" ]'
run_herdr --apply --config "$NOTAFILE"
AFTER="$(snapshot_dir "$HOME_DIR")"
check "apply on a directory config exits 4"              '[ "$EC" -eq 4 ]'
check "apply on a directory config says why"             '[ -n "$OUT$ERR" ]'
check "apply on a directory config changes nothing"      '[ "$BEFORE" = "$AFTER" ]'
check "apply writes nothing inside that directory"       '[ -z "$(ls -A "$NOTAFILE")" ]'

echo "Case 18: herdr refuses a fence that does not pair up"
new_case
mkdir -p "$(dirname "$CFG")"
{
  printf '# top comment\n'
  printf '%s\n' "$BLOCK_START"
  printf '[worktrees]\n'
  printf 'directory = "/x"\n'
} > "$CFG"
BEFORE_SHA="$(sha "$CFG")"
run_herdr --plan
check "plan on a block that never closes exits 4"        '[ "$EC" -eq 4 ]'
check "plan on a block that never closes says why"       '[ -n "$OUT$ERR" ]'
check "plan on a block that never closes changes none"   '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
run_herdr --apply
check "apply on a block that never closes exits 4"       '[ "$EC" -eq 4 ]'
check "apply on a block that never closes changes none"  '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
check "apply on a block that never closes adds no end"   '[ "$(count_in_file "$CFG" "$BLOCK_END")" -eq 0 ]'

new_case
mkdir -p "$(dirname "$CFG")"
{
  printf '# top comment\n'
  printf '%s\n' "$BLOCK_END"
  printf '[theme]\nname = "dark"\n'
} > "$CFG"
BEFORE_SHA="$(sha "$CFG")"
run_herdr --plan
check "plan on a stray end marker exits 4"               '[ "$EC" -eq 4 ]'
check "plan on a stray end marker says why"              '[ -n "$OUT$ERR" ]'
check "plan on a stray end marker changes nothing"       '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
run_herdr --apply
check "apply on a stray end marker exits 4"              '[ "$EC" -eq 4 ]'
check "apply on a stray end marker changes nothing"      '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'

new_case
mkdir -p "$(dirname "$CFG")"
{
  printf '%s\n' "$BLOCK_END"
  printf '# middle\n'
  printf '%s\n' "$BLOCK_START"
  printf '[worktrees]\n'
} > "$CFG"
BEFORE_SHA="$(sha "$CFG")"
run_herdr --apply
check "apply on a closed-then-opened fence exits 4"      '[ "$EC" -eq 4 ]'
check "apply on a closed-then-opened fence changes none" '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'

echo "Case 19: herdr leaves a terminal-workspace block that already sets the directory"
new_case
write_wide_block "$CFG" '~/.herdr/worktrees'
BEFORE_SHA="$(sha "$CFG")"
run_herdr --plan
check "plan on a wide block that agrees exits 0"         '[ "$EC" -eq 0 ]'
check "plan on a wide block that agrees reports [skip:"  'out_has "[skip:"'
check "plan on a wide block that agrees has no [todo]"   'out_lacks "[todo]"'
check "plan on a wide block that agrees changes nothing" '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
run_herdr --apply
check "apply on a wide block that agrees exits 0"        '[ "$EC" -eq 0 ]'
check "apply on a wide block that agrees skips"          'out_has "[skipped:"'
check "apply leaves the wide block byte-identical"       '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
check "the keymap survives"                              'file_has "$CFG" "goto = \"prefix+t\""'
check "the popup key binding survives"                   'file_has "$CFG" "command = \"lazygit\""'

echo "Case 20: herdr refuses a terminal-workspace block naming another directory"
new_case
write_wide_block "$CFG" '/somewhere/else'
BEFORE_SHA="$(sha "$CFG")"
run_herdr --plan
check "plan on a wide block that disagrees exits 4"      '[ "$EC" -eq 4 ]'
check "plan names the tables it does not own"            'msg_has "[keys]"'
check "plan points at terminal-workspace setup.sh"       'msg_has "setup.sh"'
check "plan on a wide block that disagrees writes none"  '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
run_herdr --apply
check "apply on a wide block that disagrees exits 4"     '[ "$EC" -eq 4 ]'
check "apply on a wide block that disagrees writes none" '[ "$(sha "$CFG")" = "$BEFORE_SHA" ]'
check "the keymap survives the refusal"                  'file_has "$CFG" "goto = \"prefix+t\""'
check "the popup binding survives the refusal"           'file_has "$CFG" "command = \"lazygit\""'
check "the other directory is left in place"             'file_has "$CFG" "directory = \"/somewhere/else\""'
check "no second block is appended"                      '[ "$(count_in_file "$CFG" "$BLOCK_START")" -eq 1 ]'

echo ""
echo "----------------------------------------"
printf 'Result: %d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || exit 1
