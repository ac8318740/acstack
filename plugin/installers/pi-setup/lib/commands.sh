# Every pi package and tool with a version worth comparing, in the shape
# terminal-workspace's version_table uses, so its stale_report reads it.
version_table() {
  cat <<'T'
pi	pi	npm	@earendil-works/pi-coding-agent	-
ac-teams	pi	npm	ac-teams	-
billion-context	pi	npm	billion-context	-
pi-plugin-manager	pi	npm	pi-plugin-manager	-
@juicesharp/rpiv-ask-user-question	pi	npm	@juicesharp/rpiv-ask-user-question	-
pi-web-access	pi	npm	pi-web-access	-
pi-lens	pi	npm	pi-lens	-
pi-slash-anywhere	pi	npm	pi-slash-anywhere	-
pi-compact-tools	pi	npm	pi-compact-tools	-
pi-zentui	pi	npm	pi-zentui	-
actionlint	pi	github	rhysd/actionlint	linux_amd64
hadolint	pi	github	hadolint/hadolint	Linux-x86_64
terraform-ls	pi	github	hashicorp/terraform-ls	linux_amd64
tflint	pi	github	terraform-linters/tflint	linux_amd64
terragrunt	pi	github	gruntwork-io/terragrunt	linux_amd64
T
}

# Having this config at all means the user wants pi, so it starts on.
enabled_default() { echo true; }

installed_version() {  # installed_version <name> -> a bare version, or nothing
  local v="" pkg
  case "$1" in
    # 1.1.0
    pi)        find_pi; v=$(pi --version 2>/dev/null | awk '{print $NF}') ;;
    # actionlint version 1.7.7
    actionlint) v=$(actionlint -version 2>/dev/null | awk '{print $2}') ;;
    # Haskell Dockerfile Linter 2.12.0
    hadolint)  v=$(hadolint --version 2>/dev/null | awk '{print $NF}') ;;
    # terraform-ls version 0.36.5
    terraform-ls) v=$(terraform-ls version 2>/dev/null | awk '{print $2}') ;;
    # TFLint version 0.59.1
    tflint)    v=$(tflint --version 2>/dev/null | awk 'NR==1{print $3}') ;;
    # terragrunt version v0.91.2
    terragrunt) v=$(terragrunt --version 2>/dev/null | awk '{print $NF}') ;;
    # pi installs npm packages under its own directory, not npm's global one.
    *) if pkg=$(pi_npm_package "$1"); then
         v=$(json_field "$PI_DIR/npm/node_modules/${pkg#npm:}/package.json" version)
       fi ;;
  esac
  printf '%s' "${v#v}"
}

# pi update never moves a pinned npm source, so a newer release is nothing
# upgrade could fetch. Say so once instead of reporting it stale forever.
pinned_note() {  # pinned_note <name>
  pi_npm_pin "$1" || return 1
  printf 'pinned to %s in pi, which pi update never moves' "$(pi_state pkg "$(pi_npm_package "$1")")"
}

outdated_report() {
  stale_report
  # The ACStack package on pi is pinned to a release, so it falls behind the
  # moment this plugin updates. Both versions are local, so this needs no
  # network and reports even offline.
  if pi_on; then
    local behind; behind=$(pi_acstack_behind)
    [ -n "$behind" ] && printf 'stale\tpi-acstack\t%s -> %s\n' "${behind%%$'\t'*}" "${behind#*$'\t'}"
  fi
}

upgrade_one() {  # upgrade_one <name>
  find_pi
  case "$1" in
    # With no target, pi update updates pi itself and no package.
    pi)        if pi update >/dev/null 2>&1; then
                 say "pi updated"
                 patch_pi_win32_paste
               else
                 say "pi update failed"
               fi ;;
    # Only a pin behind this plugin. A newer pin is the user's choice, and an
    # absent or unpinned ACStack is apply's business.
    pi-acstack)
      [ -n "$(pi_acstack_behind)" ] || { say "pi-acstack: nothing behind this plugin to move"; return 0; }
      pi_add "$PI_ACSTACK@$(acstack_version)" "$PI_ACSTACK" ;;
    hadolint)
      INSTALL_FORCE=1 install_plain_github_binary hadolint hadolint/hadolint Linux-x86_64 ;;
    terragrunt)
      INSTALL_FORCE=1 install_plain_github_binary terragrunt gruntwork-io/terragrunt linux_amd64 ;;
    *) if pkg=$(pi_npm_package "$1"); then
         if pi_npm_pin "$1"; then
           say "$1 is pinned to $(pi_state pkg "$pkg") in pi, which pi update never moves"
           return 0
         fi
         pi update "$pkg" >/dev/null 2>&1 \
           && say "$1 updated" || say "$1 update failed"
       else
         upgrade_from_table "$1"
       fi ;;
  esac
}

pi_on() {
  local active
  active=$(cfg_get pi.enabled true) || exit 1
  [ "$active" = true ]
}

# pi used to be a terminal-workspace component. Move its settings and its
# record of what it changed, once, so nothing apply did before is forgotten.
# A block switched off there moves too, so it stays off here; the old example
# shipped one with enabled: false, and the old component treated a missing key as off.
migrate_from_tw() {
  if [ ! -e "$CFG" ] && [ -e "$TW_CFG" ]; then
    require_yaml "$TW_CFG"
    py "$TW_CFG" "$CFG" <<'PY' || exit 1
import pathlib, sys, yaml
src, dst = map(pathlib.Path, sys.argv[1:])
old = yaml.safe_load(src.read_text()) or {}
if 'pi' in old:
    config = {'pi': {'enabled': False, **(old['pi'] or {})}}
    block = yaml.safe_dump(config, sort_keys=False)
    if yaml.safe_load(block) != config:
        sys.exit(f"Could not migrate pi settings from {src}")
    dst.parent.mkdir(parents=True, exist_ok=True)
    with dst.open('x') as f:
        f.write('# Moved from terminal-workspace.yaml by pi-setup.\n' + block)
    print(f"  pi settings moved from {src} to {dst}; delete the pi block there")
PY
  fi
  if [ ! -e "$PI_OWNED" ] && [ -e "$TW_OWNED" ]; then
    mkdir -p "$(dirname "$PI_OWNED")"
    mv "$TW_OWNED" "$PI_OWNED" && say "pi ownership record moved to $PI_OWNED"
  fi
}

acstack_pi_main() {
  ACTION="${1:-status}"
  # status and outdated only read, so they read the old record where it still sits.
  case "$ACTION" in
    status|outdated) [ -e "$PI_OWNED" ] || [ ! -e "$TW_OWNED" ] || PI_OWNED="$TW_OWNED" ;;
    apply|upgrade|disable|uninstall) require_yaml; migrate_from_tw ;;
  esac
  case "$ACTION" in
  status)
    echo "config: $CFG $([ -f "$CFG" ] && echo '(found)' || echo '(missing, using defaults)')"
    [ -f "$CFG" ] || ! grep -q '^pi:' "$TW_CFG" 2>/dev/null \
      || say "pi settings still sit in $TW_CFG; apply moves them"
    find_pi
    # Read from pi's own files, so a pi installed by hand shows too.
    have pi && say "pi: $(installed_version pi)" || say "pi: not installed"
    for id in "$PI_ACSTACK" $(version_table | awk -F'\t' '$2=="pi" && $3=="npm" && $1!="pi"{print $1}' | while read -r name; do pi_npm_package "$name"; done); do
      src=$(pi_state pkg "$id") && say "pi package: $src" || say "pi package: $id not installed"
    done
    if [ -e "$PI_QUESTION_BRIDGE" ] || [ -L "$PI_QUESTION_BRIDGE" ]; then
      pi_state owns file "$PI_QUESTION_BRIDGE" \
        && say "pi question blocked bridge: managed ($PI_QUESTION_BRIDGE)" \
        || say "pi question blocked bridge: user-owned path ($PI_QUESTION_BRIDGE)"
    else
      say "pi question blocked bridge: absent ($PI_QUESTION_BRIDGE)"
    fi
    [ -e "$PI_RETRO_EXT" ] && say "pi agentic-retro extension: present" \
      || say "pi agentic-retro extension: absent"
    grep -qsF "$PI_MD_BEGIN" "$PI_DIR"/AGENTS.override.md "$PI_DIR"/AGENTS.md "$PI_DIR"/AGENTS.MD \
      "$PI_DIR"/CLAUDE.md "$PI_DIR"/CLAUDE.MD \
      && say "pi delegation line: present" || say "pi delegation line: absent"
    [ -f "$PI_DIR/auth.json" ] && say "pi login: logged in" \
      || say "pi login: not logged in - run pi, then /login"
    ;;
  apply)
    arch_supported || exit 1
    [ -f "$CFG" ] || say "no config at $CFG, so every setting takes its default"
    if pi_on; then
      apply_pi
    else
      say "pi.enabled is false, so what apply added to pi is taken back"
      [ -f "$PI_OWNED" ] && remove_pi
    fi
    ;;
  outdated)
    python3 -c 'import yaml' 2>/dev/null || {
      echo "PyYAML is required to read $CFG, so nothing here can be compared" >&2
      exit 2; }
    out=$(outdated_report)
    [ -n "$out" ] || exit 0
    printf '%s\n' "$out"
    printf '%s\n' "$out" | grep -qE '^stale' && exit 1
    exit 0
    ;;
  upgrade)
    shift
    names="$*"
    [ -n "$names" ] || names=$(outdated_report | awk -F'\t' '$1=="stale"{print $2}')
    for n in $names; do upgrade_one "$n"; done
    ;;
  disable)
    cfg_set_disabled pi || exit 1
    say "pi.enabled: false written to $CFG"
    acstack_pi_main apply
    ;;
  uninstall)
    [ -f "$PI_OWNED" ] && remove_pi
    say "pi stays, with its logins and sessions: npm uninstall -g @earendil-works/pi-coding-agent"
    ;;
  *) echo "usage: setup.sh [status|apply|outdated|upgrade [name...]|disable|uninstall]"; exit 1 ;;
  esac
}
