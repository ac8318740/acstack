---
name: browser-verify
description: Use before frontend edits or agent-browser commands, to verify UI changes, choose headless Chrome or Playwriter, or access verification memory. Default to user checks. Run full verification only when the user is away or asks you to finish alone.
---

# Frontend verification

Frontend work is quick by default: load the rules, edit, run the quick checks, then hand the page to the user to look at. The agent drives the browser itself only when the user is away.

```mermaid
flowchart LR
    R["1. Before the edit<br/>design context and UI rules"] --> E["Edit"]
    E --> S["2. Static checks"]
    S --> M["3. Measure<br/>measure.js"]
    M --> MO{"User away or<br/>asked for full?"}
    MO -->|no, the default| H["Hand back<br/>URL and what to check"]
    MO -->|yes| B["4. Check behavior<br/>agent-browser"]
    B --> J{"Hierarchy or primary<br/>action changed?"}
    J -->|yes| JU["5. Judge"]
    J -->|no| W["6. Update memory"]
    JU --> W
```

## Choose the mode

The mode belongs to the session, or to the team when several agents work together. Set it at the first frontend change, say which in one line, and keep it for later tasks until the user signals otherwise. A team lead sets it and states it in each teammate's brief; teammates use the lead's mode and never ask.

- **Hand back (default)**: steps 1 to 3, then hand back. No behavior driving, no screenshots, no judge, no `frontend-verifier`
- **Full**: steps 1 to 6 with no hand-back. Use it only when the user signals they will be away
    - They say so: "do everything", "only come back when it is done", "work through the whole map"
    - The work is a long autonomous run, such as afk map nodes or an overnight batch
- When the signal is unclear, ask one question before the first frontend change of the session (the host's question tool), with hand back as the recommended answer
- Switch when the user's signal changes, such as "I'm heading out, finish it" or "I'm back"

The parent session runs steps 1 to 3. In full mode, steps 4 to 6 run in the parent, or in the `frontend-verifier` agent when the project sets `workflow.frontend_verification: true`.

## Hand back

Leave the dev server running on `127.0.0.1` and end with a short message:

```text
Ready to check: http://127.0.0.1:<port>/<page>
- <the one or two behaviors the change is for, e.g. "Save shows Saving, then Saved">
- <anything measure.js flagged as intended or could not judge>
- <a narrow-width or state to try, when the change affects one>
Quick checks: build, lint, test, measure.js <pass, or what is open>
```

Keep it to what only a person looking at the page can confirm, three or four items at most. Fix any measure.js violation before handing back unless it is intended.

## Project configuration

The project folder is the path `~/.acstack/bin/acstack project-data path` prints. `<project folder>/project.yaml` may set:

- `frontend.directory` (default `frontend/`), `frontend.dev_server_url`, `frontend.dev_server_check`, and `frontend.commands.dev|build|lint|test`
- `workflow.frontend_verification: true`, which makes the `frontend-verifier` agent run on final frontend code in full mode
- `workflow.design_review`, the design gate that adds impeccable's checks (see [`impeccable.md`](impeccable.md))
- `frontend.browser.mode`, `frontend.browser.fallback`, and `frontend.browser.cdp_port`, used only for a real-Chrome connection (see Browser choice)

Without configuration, the rules, measure.js, and agent-browser still work by hand. Do not create configuration for general work. Report an unreadable or invalid file instead of treating it as absent.

## 1. Before the edit: design context and UI rules

Load design context once per task, before your first edit under `frontend.directory`. When the design gate is on, follow step 0 of [`impeccable.md`](impeccable.md).

The rules below apply to every user interface edit, in any project, with or without configuration. The user's explicit direction overrides a rule. Token values live in the project's design system; these rules are generic.

- A different font, font size, or weight needs a purpose: emphasis, de-emphasis, or hierarchy
    - Reuse the project's font family and a small type scale; equivalent text uses identical typography
- Use the spacing scale (shared tokens or repeated gaps and padding); a one-off offset usually hides a layout error
- Give same-role siblings (bar buttons, list rows) equal padding and height
- Give buttons beside each other one height, and buttons stacked in a column one width, even when each sits in its own row
    - e.g., "Export report" and "Duplicate" at the right end of two card rows share a width instead of following their labels
    - Side-by-side buttons, such as "Cancel" and "Discard draft", may differ in width
- Align related elements to shared edges or baselines; use consistent indentation to show hierarchy
- Center status text and controls on the same row, including inside nested action groups; a centered parent does not align its children
- Nothing jiggles: a state change (label, pending, error, hover) must not move or resize anything it does not mean to
    - Reserve space for changing labels and for scrollbars, so overflow never shifts text or rewraps lines
- Content fills its component's width with equal horizontal padding; text wraps only after filling it, and no last line holds a single word
- Rank the content of each surface you add or change before you style it, including small ones such as a tooltip, a menu, or an empty state
    - Primary is what the reader came for, and each surface has one. Secondary supports it. Tertiary is rarely needed: hints, shortcuts, and metadata
    - Show the rank with order, contrast, weight, size, and space. Quiet what matters less (muted color, later position, below a divider) before you make anything louder
        - e.g., a filter's tooltip leads with what the filter shows and ends with "Right-click to show only this type" in muted text
    - Give permanent space to what most readers need on every visit. Move the rest into a tooltip, a disclosure, or a details panel
    - Check the result by reading only the emphasized words: they carry the message, and the primary action is obvious without explanation
- Render dropdown menus with the shared project component and tokens, never browser-native option menus or per-screen copies
- Match new rows and controls to the ones the app already renders, and compare them on screen before handing back
    - Open a host screen with the same kind of element (a list, a toolbar, a search field) and compare row height, row pitch (top of one row to the top of the next), padding, alignment, control height and radius, and the focus ring
        - e.g., sidebar rows that match a table's 32px height but sit in cards with an 8px gap repeat every 40px, so they break the table's 32px rhythm
    - Use the shared search, select, and toolbar components; a raw input or select needs its own reason
    - Show one focus ring: the app's own, never a browser outline on top of it
    - Keep section headers of one kind at one height, and let every row of a list fill its width
    - Paint a row's hover and selected background across the whole row, with the label inset from its edge; an icon action inside the row either shares that background or has its own visible boundary or gap
    - On a wide screen, keep a toolbar's controls on one row when they fit; let it wrap only when the width runs out
    - Give a scroll container's bar its own thin rail: `scrollbar-gutter: stable` so content keeps its geometry when it starts or stops overflowing, at least 8px between content and the edge so an overlay bar covers nothing, and the same bar size on hover
    - Keep keyboard navigation (arrows, Home/End, Enter/Space, Escape, Tab), screen-reader semantics, visible focus, dismissal, and viewport fit
- No text overlaps other text or is clipped by its box
- Match whitespace to the screen's purpose: generous on a marketing or simple page, tight on a dense tool or data view
- Meet WCAG AA contrast and a 24x24px minimum target size

## 2. Static checks

When configured frontend files changed (`git status --porcelain -- <frontend.directory>`, including untracked files and excluding deletions), run the configured `frontend.commands.build`, `lint`, and `test`. When the design gate is on, run the detector, audit, and polish in [`impeccable.md`](impeccable.md) before browser work.

## 3. Measure

### Changed files, no dev server (prototype)

From the repo root, one line checks the uncommitted changes:

```bash
node <this skill's directory>/ui-check.mjs
```

It runs source checks on the added lines (including `raw-control`: a raw `<select>` or text `<input>` added in markup when another tracked component file already renders one), then, best effort, bundles the changed React components with the repo's own esbuild, mounts them and up to three nearby pages in headless Chrome, measures what the changed files render, uses each of their controls once, drags one item where they render a reorder surface (only with `ACSTACK_UI_DRAG=1`), and compares shared components across pages. It prints `{findings, review, skipped}`: up to 10 ranked findings to fix, items for you to judge (`review`), and one line per component it could not mount. When something would block, it checks the changed files as committed on the same pages and drops findings that were already there. Optional flags: `--repo <dir>`, `--limit <n>`, `--no-browser`, `--stats`, and `--stop`.

The browser layer runs in a per-repo background process that keeps Chrome and the builds warm, listens only on an owner-only Unix socket, and exits after 30 idle minutes. `hooks/ui-check.mjs` runs it at the end of every turn that changed UI files (Claude Code and Codex Stop and SubagentStop; the pi extension's `agent_before_settle`), on the files that turn changed, and blocks once with what it found. Each subagent is checked against its own start. Test, fixture, and story files are skipped. A standalone HTML page that neither defines nor uses tokens and loads no local stylesheet or module script (such as a generated report) gets no token findings. The hook starts the browser layer after each edit, so the result is ready when the turn ends. It lets the turn end on any error, and after 15 seconds it drops the browser result and decides on the source findings alone. Chrome resolves no hostnames (a literal IP address still connects), and the bundle sees only `.env.example` and `.env.sample` values.

### On a running page

`measure.js` (beside this file) reads computed styles and geometry in the page and reports violations. Run it first; it is cheaper and more exact than reading screenshots.

Start the dev server bound to `127.0.0.1` when it is not running. In full mode, stop it at the end when you started it; in hand-back mode, leave it running for the user.

```bash
MEASURE="<this skill's directory>/measure.js"
agent-browser open <dev_server_url>/<page>
agent-browser eval --stdin < "$MEASURE"                                 # whole page
agent-browser eval "acstackMeasure.run({scope: '[data-testid=panel]'})"  # the changed region
```

Loading the file defines `window.acstackMeasure` and returns a report for `<body>`. Navigation clears it, so load it again after `open` or a reload.

| Rule | What it reports |
|---|---|
| `type-size`, `type-family`, `type-weight` | Text off the scale; `distinctFontSizes` lists the sizes in the region, and each needs a purpose |
| `spacing` | Padding, vertical margin, or gap off the spacing scale |
| `sibling-padding`, `sibling-height` | Same-role siblings with unequal padding, or unequal height within one row. `sibling-height` also compares neighbouring text buttons with a visible background or border, whatever their classes or parents. A clickable row around a button, and a link over twice as wide as the button beside it, are exempt |
| `sibling-width` | Text buttons stacked near each other, on a shared left edge, right edge, or centre line, with unequal widths, even in different parents. Buttons need a visible background or border. Rows with several buttons, wrapped groups, and widths more than double the other are exempt |
| `edge` | Sibling left or right edges within 4px of each other but not equal |
| `near-line` | Separator lines of side-by-side regions (such as a sidebar's tab strip and the page's top bar) that sit up to 8px apart instead of on one line |
| `line-reach` | Two separator lines meet a crossing line from opposite sides (horizontal lines at a vertical line, or vertical lines at a horizontal one), and one stops up to 24px short while the other reaches it. Marked `judge: true`: the turn-end check lists it for review and never blocks on it |
| `bar-type` | Two bars side by side on one line (such as a sidebar's tab strip and the page's top bar) share no text size. Marked `judge: true`, as `line-reach` is |
| `heading-gap` | A section heading sits closer to the preceding block than to the content it introduces |
| `icon-size` | An icon-only button of a size no other icon-only button has, more than a quarter larger in area than the largest size the others share. Marked `judge: true`, since a main action can be larger on purpose |
| `icon-centre` | An icon-only control with a visible box (painted at rest, selected, or with a hover background) whose drawn icon sits more than 2px off the control's centre. The drawing is measured from its largest shapes, so a small badge dot or a 1px optical nudge passes |
| `icon-cursor` | A clickable icon-only control with the default cursor while most of the page's other controls show a pointer. Marked `judge: true`: a page that keeps default cursors on buttons gets no advisory |
| `group-align` | In a one-line flex toolbar holding both control groups (two or more controls in a painted or bordered track, such as segmented buttons, or an unpainted `role=group`, `radiogroup`, or `toolbar` whose buttons paint themselves, measured by the band those buttons cover) and standalone controls with a visible box, a standalone control more than 1px taller, shorter, higher, or lower than the groups' most common height and centre line. Painted boxes count, so a `::after` that stretches every hit area to the same size does not hide the difference |
| `hidden-slot` | A sibling in a toolbar row that takes 16px or more of room but shows nothing (`visibility: hidden`, opacity 0, or empty), while a flex group beside it wraps. Says when the wrapped group's last item would fit in that room |
| `wrap-orphan` | A wrapping flex group whose last item sits alone on its line. Marked `judge: true`; reported only when no hidden slot explains it |
| `wrap-centre` | A control beside a wrapped group, centred between the group's lines instead of on one of them |
| `column-inset` | Content after a heading, in its column (its siblings, or its header wrapper's), whose visible left edge starts 4 to 64px right of the heading's text with nothing drawn to explain the indent, such as a bare `figure` keeping its browser-default 40px margin. Objective when the inset is the element's browser-default margin, otherwise `judge: true`. Painted, bordered, or shadowed boxes, lists, quotes, definitions, tables, and an author-indented subsection with its own subheading are exempt |
| `label-inset` | A short single-line label or heading directly above a form control (or a row holding one) whose text starts 3 to 12px off the left edge of what it labels. Marked `judge: true` |
| `scrollbar-overlap` | An overflowing scroll container whose text, icons, small controls, or painted cells end within 8px of the right edge once the bar takes no room, as overlay bars do. A row's own background running to the edge passes |
| `scrollbar-shift` | A scroll container with `overflow-y: auto` and no `scrollbar-gutter: stable` whose content moves or resizes when a classic scrollbar appears. Measured by laying the content out with and without the bar's width, so it runs whether or not the browser draws classic bars. Also counts the column edges a fixed header above the container stops sharing with its rows |
| `scrollbar-hover` | A style rule that changes a scrollbar's width, height, thumb border, or `scrollbar-width` on hover, for a scroll container in scope |
| `straddle` | A control that the border of a neighbouring box runs through, such as a toolbar button half over the edge of the panel below it. Marked `judge: true`, since a badge may sit on a corner on purpose |
| `uneven-gap` | Three or more same-role siblings in one row or column with unequal gaps |
| `misaligned` | Side-by-side same-role siblings where one sits up to 8px off the top, centre, or bottom line the others share, or stacked rows (such as a navigation group) where one row's leading icon sits up to 8px off the others' |
| `overlap`, `clipped` | Text drawn over other text, or cut off by its own box (ellipsis and line clamps are exempt). Text hidden under an opaque layer it is not part of, such as a sheet over the page, is not overlap |
| `text-overflow` | Text that spills past the edge of its own painted box (a keycap, badge, or chip squeezed narrower than its text) |
| `lone-word` | A wrapped text block whose last line holds one word; rewrite the copy, and change the font size only as a fallback |
| `narrow-text` | Wrapped text that stops short of a wider element starting at its left edge, with empty space beside it; drop the width cap |
| `contrast` | Text below WCAG AA (4.5:1, or 3:1 for large text) |
| `target-size` | An interactive element smaller than 24x24px (inline links are exempt) |
| `jiggle` | A box that moved or resized across a state change |
| `drag-snapback` | After a drop, an item that moves back before it settles, or a neighbour that crosses back (see Drag and drop) |
| `row-height` | A single-line row or header of a different height from elements with the same tag, classes, and font size elsewhere on the page, such as one section header made taller by a button |
| `row-width` | A painted row that stops short of its list's width while most rows fill it |
| `row-rhythm` | With a scope: a list whose row height or pitch (top to next top) differs by more than 4px and a fifth from the longest list outside the scope, sidebars and navigation included. A list is a parent whose children are mostly rows; group headers between rows belong to it, and separators such as `hr` are skipped. Marked `judge: true`, since a settings list beside a dense table may differ on purpose; the finding names the host list |
| `native-control` | A browser-native select in the scope while the page outside it has its own dropdown trigger |
| `control-match` | With a scope: a field or dropdown trigger whose height, radius, font size, or border differs from the most common one of the same kind outside the scope. Marked `judge: true` |
| `partial-highlight` | A hover or selected background that covers only part of its row: a bare icon control (no background, border, or gap) sits right beside it unpainted, such as an add button before a section header's disclosure. Without such a control, uneven uncovered margins go to review (`judge: true`). Hover backgrounds come from style rules with `:hover` or `:focus-visible`, since a script cannot hover. Rows that paint themselves, pill chips, toolbar buttons under half the row's width, and rows with a separate control in the uncovered part are exempt |
| `flush-text` | Text or an icon less than 4px from the edge of its hover or selected background, such as a breadcrumb button with no padding whose icon touches the hover's left edge. A label a truncating box clips counts up to that box, so an ellipsis inside padding passes. Hidden text, unpainted links, and focus rings do not count |
| `stacked-toolbar` | At a viewport at least 1024px wide, toolbar controls split over two or more rows that would fit on one row: their widths (stretched fields at their content width) plus the gaps fit the container. A column of single controls, such as a nav, and forms with labels are exempt |
| `focus-ring` | A text field or select whose focus ring differs from the host's same kind of control, or, without a host, a browser outline drawn on top of the app's own ring. Objective when a browser outline doubles another ring, otherwise `judge: true`. `run` focuses up to 12 fields to read this and restores focus; pass `focus: false` to skip it |

- Each violation is `{rule, selector, actual, expected}`. `probes` counts what `run()` found to check (`elements`, `scrollers`, and hover rules read) and its time in ms; a check with nothing to apply to does no further work
- The host rules (`row-rhythm`, `control-match`, `native-control`, and `focus-ring` against a host) compare the scope with the rest of the page, so pass the changed region as `scope`. Inside a page, the turn-end check does this for each changed component
- While a modal is open (`dialog:modal` or `[aria-modal=true]`), `run()` checks only the modal and popovers open above it; the covered page behind it is inert and is skipped. A scope inside the modal is checked as given
- `contentCoverage` is the share of the region covered by text, media, and controls. Judge it against the screen's purpose and against a similar screen in the project: a low share suits a marketing page, and a dense tool should run higher
- The scale comes from the custom properties on `:root`. Token names choose the category (`font-size`, `space`, `font-family`, `weight`); without tokens, values used by two or more elements form the scale when the region has at least 10 values, so outliers stand out; a smaller region is not judged
- Fix each violation or state why it is intended. A heuristic can be wrong; an unexplained violation is not done

### Jiggle across states

Jiggle needs clicks, so it runs in full mode. In hand-back mode, list the state changes for the user to try instead.

Record boxes, change the state, then compare. `jiggle` waits for every finite animation and transition to finish plus two animation frames before measuring, so a same-tick reading cannot pass by accident. Never replace this with a fixed sleep.

```bash
agent-browser eval "acstackMeasure.snapshot({scope: '#toolbar'})"
agent-browser click @e5                                       # the state change
agent-browser eval "acstackMeasure.jiggle({allow: ['.spinner']})"
```

`interaction()` also catches a toggle that jumps when collapsing removes a list's overflow and the scroll position clamps, as a `jiggle-control` suspect. Compare related pages in the same tab without reloading. `jiggle-control` catches a control or its single-line label switching sides in the same named region, even if the page replaces the control. The cross-page check also flags side changes in shared components for review. Both checks skip ambiguous matches, such as two Save buttons, and containers that changed width.

### Drag and drop

Each check discovers reorder surfaces first, with no input: a draggable item (a drag marker such as `aria-roledescription="sortable"` or `data-movable="true"`, or its own `grab` or `move` cursor) among two or more same-kind siblings. A marked grip inside a row makes the row the item, and the drag presses the grip; a marked row with its own grip (a drag-handle attribute or a grab-cursor child) is pressed at that grip. A press that moves nothing is reported as not engaged instead of passing. Links, editable text, sliders, and disabled items are never dragged. A page without a surface costs that one call: no drag, wait, or request guard. A drag library in the project's dependencies is not a reason to drag.

A drop can save, and Chrome cannot stop WebSocket or delayed writes, so the turn-end check drags only with `ACSTACK_UI_DRAG=1` in its environment, set only for a disposable preview or fixture. A hook whose setting differs from the running daemon's replaces the daemon, so a change applies on the next check. Without it, a found surface is reported in the stats and not dragged. With it, the check drags one item exactly onto its neighbour's place, at most twice per check. Requests other than GET, HEAD, and OPTIONS fail before they leave while it drags and settles, and the result names how many it blocked. `drag-snapback` reports an item, tracked by its logical key (a `data-*id` or `data-*key` attribute, then `data-row`, its id, label, or text and field values; its DOM node when two items share a key), that moves back on either axis by more than 3px between the moment before release and settling, such as a block dropped at y 259 that redraws at 219 and returns to 259. A drop that stays where it was released, or slides once to its slot (250 to 259), passes. To check a drag by hand, in a state you can throw away:

```bash
agent-browser eval "acstackMeasure.draggables()"              # [] means nothing to drag
agent-browser eval "acstackMeasure.prepareDrag(0)"            # {from, to}: press at from, move to to
agent-browser eval "acstackMeasure.dragWatch(0)"              # with the pointer still down
agent-browser eval "acstackMeasure.dragResult()"              # after release: {violations, frames, ms}
```

Native HTML drag (`draggable="true"`) is found but not driven.

For a rail that expands into a drawer, check both directions at desktop and narrow widths. Compare the toggle and icon bounds on each animation frame through settlement. The drawer edge should move smoothly while the toggle stays anchored. Inspect the open drawer for a leftover rail, empty gutter, or duplicate divider. With reduced motion enabled, check the same end states without requiring animation.

`allow` lists selectors meant to move. Check normal, pending, error, and narrow layouts (`agent-browser set viewport 390 844`).

## 4. Check behavior

Drive the change with agent-browser. Page output is the main cost, so act and assert on known targets first and read the page only when you need to find something:

| Command | Purpose |
|---|---|
| `agent-browser open <url>` | Navigate |
| `find testid <id> click`, `find role button click --name Save`, `find label Email fill "a@b.c"` | Act on a known element without a snapshot |
| `get text <sel>`, `get url`, `is visible <sel>`, `get count <sel>` | Assert without a snapshot |
| `snapshot -i -c -s "<region selector>"` | Interactive refs (`@e1`, ...) for one region, compacted; drop `-s` only to see the whole page |
| `diff snapshot` | Only what changed since the last snapshot |
| `click @eN`, `fill @eN "text"`, `type @eN "text"`, `hover @eN`, `press <Key>` | Interact through a snapshot ref; `type` sends keystrokes for search-as-you-type fields |
| `wait <sel>`, `wait --text "..."`, `wait --url <pattern>`, `wait --load networkidle` | Wait for a condition; never `wait <ms>` |
| `batch --bail "open <url>" "wait <sel>" "get text <sel>"` | Several steps in one call, stopping at the first failure |
| `console`, `errors` | Console logs and page errors |
| `set viewport <w> <h>` | Resize the viewport |
| `screenshot /abs/path.png` | Screenshot for step 5 or a `measure.js` finding; use an absolute path |

- Every command starts with `agent-browser`; the table omits it
- Prefer `data-testid`, then role and accessible name, then label or text; CSS selectors are a last resort
- Old refs go stale after anything that changes the DOM (navigation, a click that opens something, hot reload); use `diff snapshot` to see the change and get fresh refs
- Take screenshots only to judge visuals; use `get` and `is` to learn what the page says
- Report console errors even when the page looks right
- Use a named session (`--session <task>`) and run `agent-browser close` at the end

## 5. Judge, only when hierarchy or the primary action changes

Skip this step for changes that keep hierarchy and the primary action as they were. Otherwise launch a clean-context reviewer (the `reviewer` agent, or a general agent) with only the screenshots and a one-line statement of what the screen is for. It scores each item pass or fail with one sentence of reason:

1. The hierarchy is clear: the most important content reads first
2. The primary action is obvious and singular
3. A new user could use the screen without explanation

Treat a fail as a finding to fix or to put to the user.

## Browser choice

Use headless Chrome through agent-browser by default (install with `npm install -g agent-browser`, then `agent-browser install` when no Chrome is present). `agent-browser open` launches it; no CDP port or config file is needed. On VMs and containers where Chrome reports "No usable sandbox", write `{"args": "--no-sandbox"}` to `~/.agent-browser/config.json` once instead of passing `--args` on every call. Never set `AGENT_BROWSER_CDP` or `AGENT_BROWSER_CONFIG` in a shell profile: it sends every headless run to the bridge, which fails whenever the bridge is down.

Use the user's real Chrome only for checks headless cannot do: a real profile or single sign-on, platform fonts or scrollbars, Windows rendering, or a GPU. Then:

1. Run `~/.acstack/bin/acstack config browser-mode --json`. It answers from the project's `frontend.browser.mode` and the host's declared modes, and prints `{mode, preferred, reason, fallback}`
    - Exit 1 prints one message on stderr naming the fix (`/acstack:setup` or `/acstack:host`). Report it verbatim
    - When `mode` is not `remote`, the real-Chrome check cannot run here; use the fallbacks below
2. When `mode` is `remote`, pass `--config "<project folder>/agent-browser.json"` to each agent-browser command (an `export AGENT_BROWSER_CONFIG` lasts only for the shell call it runs in). Check the bridge once first: `curl -sf --max-time 3 http://127.0.0.1:<cdp_port>/json/version` (port `19988` by default)
3. If that fails, do not retry or wait. Report that the bridge is down, point to the `bridge` skill (it owns bridge setup and diagnosis), and continue headless with the fallbacks below

When real Chrome is unavailable, check as much as headless can and keep going:

- **Fonts:** confirm the app's web fonts loaded with `document.fonts.check`; only system fallback fonts differ
- **Scrollbars and layout:** headless reserves scrollbar width too, so check overflow and layout there
- **Real profile or sign-on:** use the test login or dev auth bypass recorded in verification memory
- **GPU:** headless renders WebGL and canvas in software; check correctness there

List what only real Chrome can confirm (text smoothing, GPU-specific bugs) in the report for the user to check in one pass at the end. Stop only when the core check needs the user's real session and verification memory records no test login; report that as a missing setup step for the project.

Never kill the user's browser. Close only sessions you opened.

## Verification memory

Verification memory holds what the next run needs to know about this project: how to reach a screen, sign in, find a stable selector, or avoid a trap. It lives in `<project folder>/verification/`:

```text
verification/
  VERIFICATION-KNOWLEDGE.md   index: facts every run needs, then one line per topic file
  <topic>.md                  recipes and traps for one area, e.g. auth.md, library.md
```

- Read the index first, then only the topic files for the area you touch
- Keep the index short. Extend the existing topic and split it only when verifiers need to load the areas separately.
- An entry states a current fact or recipe: what, how (the exact command or selector), and why when it is not obvious
- Replace entries; never append an incident log. Rewrite a wrong entry, delete a stale one, and merge duplicates. Dates, run narratives, and "learned on" notes do not belong
- Record what the next run would otherwise rediscover, not what happened this run
- Follow the `writing` skill
- The project folder sits outside Git; keep no knowledge files elsewhere
