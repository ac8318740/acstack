#!/usr/bin/env bash
# Runs skills/browser-verify/measure.js against tests/fixtures/frontend-measure.html
# in headless Chrome through agent-browser, and checks that each planted
# violation is caught while the clean region stays clean.
#
# Run it:  bash tests/test-frontend-measure.sh
# Exit code is 0 when every check passes, 1 otherwise. Without agent-browser
# the suite reports its checks as skipped.

set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
MEASURE="${ROOT}/plugin/skills/browser-verify/measure.js"
FIXTURE="${ROOT}/tests/fixtures/frontend-measure.html"
CHECKS=23

pass=0
fail=0
ok() { printf '  \033[32mPASS\033[0m %s\n' "$1"; pass=$((pass + 1)); }
no() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; fail=$((fail + 1)); }

if ! command -v agent-browser >/dev/null 2>&1; then
  echo "  SKIP agent-browser is not installed"
  echo "Result: 0 passed, 0 failed, ${CHECKS} skipped"
  exit 0
fi

export AGENT_BROWSER_SESSION="acstack-measure-test-$$"
trap 'agent-browser close >/dev/null 2>&1' EXIT
ab() { agent-browser "$@"; }
# --no-sandbox: VMs and containers often lack user namespaces for Chrome's sandbox.
if ! ab --args "--no-sandbox" open about:blank >/dev/null || ! node -e '
  const html = require("fs").readFileSync(process.argv[1], "utf8");
  console.log(`document.open(); document.write(${JSON.stringify(html)}); document.close()`);
' "$FIXTURE" | ab eval --stdin >/dev/null; then
  no "open fixture in headless Chrome"
  echo "Result: ${pass} passed, $((fail + CHECKS - 1)) failed"
  exit 1
fi

# Rules found in a region, as a sorted unique list.
rules() { ab --json eval "acstackMeasure.run({scope: '$1'})" | node -e '
  const r = JSON.parse(require("fs").readFileSync(0, "utf8")).data.result;
  console.log([...new Set(r.violations.map((v) => v.rule))].sort().join(" "));'; }
expect() { # region, expected rules, label
  local got; got="$(rules "$1")"
  [ "$got" = "$2" ] && ok "$3" || no "$3 (expected '$2', got '$got')"
}

ab eval --stdin < "$MEASURE" >/dev/null || no "measure.js loads"
expect '#clean' '' 'clean region reports nothing'
expect '#off-font' 'type-size' 'off-scale font size'
expect '#padding' 'sibling-padding' 'unequal sibling padding'
expect '#lone' 'lone-word' 'lone last-line word'
expect '#narrow' 'narrow-text' 'wrapped text held narrower than its component'
expect '#edges' 'edge' 'near-miss shared edge'
expect '#contrast' 'contrast' 'low contrast'
expect '#target' 'target-size' 'small target'
expect '#gaps' 'uneven-gap' 'uneven sibling gaps'
expect '#nested-gaps' 'nested-gap' 'uneven gaps across nested containers'
expect '#overlap' 'overlap' 'overlapping text'
expect '#clipped' 'clipped' 'clipped text'
got="$(ab --json eval "acstackMeasure.run({scope: '#clean'}).contentCoverage")"
[[ "$got" =~ \"[0-9]+%\" ]] && ok "content coverage reported" || no "content coverage reported (got '$got')"

# A temporary inset highlight can cross text without moving anything.
ab eval "document.body.insertAdjacentHTML('beforeend', '<article id=flash><span>Question</span></article>'); acstackMeasure.snapshot({scope: '#flash'})" >/dev/null
ab eval "document.querySelector('#flash').animate([{boxShadow:'inset 3px 0 blue'}, {boxShadow:'inset 3px 0 transparent'}], 800); true" >/dev/null
got="$(ab --json eval 'acstackMeasure.jiggle()')"
[[ "$got" == *'inset-overlap'* ]] && ok 'checks highlight before it fades' || no "missed highlight ($got)"
ab eval "document.querySelector('#flash').style.boxShadow='inset 3px 0 blue'" >/dev/null
expect '#flash' 'inset-overlap' 'inset stripe crosses text'
ab eval "document.querySelector('#flash').style.padding='var(--space-2)'" >/dev/null
expect '#flash' '' 'padded highlight leaves text clear'

# Jiggle: a 300ms transition must be awaited, not measured on the same tick.
ab eval "acstackMeasure.snapshot({scope: '#moving'})" >/dev/null
ab eval "document.querySelector('#moving').classList.add('busy')" >/dev/null
got="$(ab --json eval "acstackMeasure.jiggle()" | node -e '
  const v = JSON.parse(require("fs").readFileSync(0, "utf8")).data.result.violations;
  console.log(v.map((x) => x.selector + " " + x.expected + " -> " + x.actual).join("; "));')"
[[ "$got" == "#slide "* ]] && ok "jiggle caught after the transition" || no "jiggle caught after the transition (got '$got')"
x() { echo "$got" | sed -E 's/^#slide ([0-9.]+),.* -> ([0-9.]+),.*/\1 \2/'; }
read -r x0 x1 <<<"$(x)"
[ "$(node -e "console.log(Math.round($x1 - $x0))")" = "16" ] && ok "jiggle measured the settled position" || no "jiggle measured the settled position ($x0 -> $x1)"

ab eval "acstackMeasure.snapshot({scope: '#steady'})" >/dev/null
ab eval "document.querySelector('#steady-save').textContent = 'Saving'" >/dev/null
got="$(ab --json eval "acstackMeasure.jiggle()" | node -e '
  console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).data.result.violations.length);')"
[ "$got" = "0" ] && ok "fixed-width label change does not jiggle" || no "fixed-width label change does not jiggle (got $got)"

# A page transition replaces the navigation DOM, including the Next link.
ab eval '
  window.pager = (side, label) => {
    document.querySelector("#pager")?.remove();
    document.body.insertAdjacentHTML("beforeend", `<nav id="pager" aria-label="Steps" style="display:flex;justify-content:${side};width:600px"><a href="#next" rel="next">${label}</a></nav>`);
  }; pager("start", "Next"); acstackMeasure.snapshot({scope:"#pager"})' >/dev/null
got="$(ab --json eval 'pager("end", "Next"); acstackMeasure.jiggle()')"
[[ "$got" == *'jiggle-control'* ]] && ok 'remounted Next switched sides' || no "missed pager shift ($got)"
got="$(ab --json eval 'acstackMeasure.snapshot({scope:"#pager"}); pager("end", "Next: another chapter"); acstackMeasure.jiggle()')"
[[ "$got" == *'"violations":[]'* ]] && ok 'longer Next title stays anchored' || no "false pager shift ($got)"

# Same button bounds, different visible alignment. Duplicate actions are ambiguous.
ab eval '
  window.actions = (side, count) => {
    document.querySelector("#actions")?.remove();
    document.body.insertAdjacentHTML("beforeend", `<div id="actions" role="toolbar" aria-label="Editor" style="width:600px">${`<button style="width:100%;text-align:${side}">Save</button>`.repeat(count)}</div>`);
  }; actions("left", 1); acstackMeasure.snapshot({scope:"#actions"})' >/dev/null
got="$(ab --json eval 'actions("right", 1); acstackMeasure.jiggle()')"
[[ "$got" == *'jiggle-control'* ]] && ok 'remounted action text switched sides' || no "missed action shift ($got)"
got="$(ab --json eval 'acstackMeasure.snapshot({scope:"#actions"}); actions("left", 2); acstackMeasure.jiggle()')"
[[ "$got" == *'"violations":[]'* ]] && ok 'ambiguous actions ignored' || no "false action shift ($got)"

echo "Result: ${pass} passed, ${fail} failed"
[ "$fail" -eq 0 ]
