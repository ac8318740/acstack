# measure.js rules

What each `measure.js` rule reports. [SKILL.md](SKILL.md#on-a-running-page) explains how to run it and read the result.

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
| `nested-gap` | Visually adjacent buttons (three or more in a row) that are not DOM siblings have unequal gaps. Catches nested flex or grid containers with different gap values, such as 8px inside a group and 12px to the next control. Only near differences (within 2x) count; a much larger gap is a deliberate separator or group break |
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
