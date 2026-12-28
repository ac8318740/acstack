// measure.js: mechanical UI checks, run inside the page.
//
//   agent-browser eval --stdin < measure.js          -> static report for <body>
//   agent-browser eval "acstackMeasure.run({scope: '#panel'})"
//   agent-browser eval "acstackMeasure.snapshot()"   -> record boxes
//   (change state: click, type, toggle)
//   agent-browser eval "acstackMeasure.jiggle({allow: ['.toast']})"
//
// Every finding is {rule, selector, actual, expected}. No dependencies.
(() => {
  const TOL = 0.5; // px rounding slack
  const px = (v) => Math.round(parseFloat(v) * 100) / 100;
  const near = (a, b) => Math.abs(a - b) <= TOL;

  function cssPath(el) {
    if (el.id) return `#${CSS.escape(el.id)}`;
    const tid = el.getAttribute('data-testid');
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.body; n = n.parentElement) {
      if (n.id) { parts.unshift(`#${CSS.escape(n.id)}`); break; }
      let part = n.tagName.toLowerCase();
      const cls = [...n.classList].slice(0, 2).map((c) => `.${CSS.escape(c)}`).join('');
      part += cls;
      const p = n.parentElement;
      if (p) {
        const same = [...p.children].filter((c) => c.tagName === n.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(n) + 1})`;
      }
      parts.unshift(part);
    }
    const path = parts.join(' > ') || el.tagName.toLowerCase();
    return tid ? `${path} [data-testid="${tid}"]` : path;
  }

  function visible(el) {
    if (!el.getClientRects().length) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  }

  function elements(scope) {
    const root = typeof scope === 'string' ? document.querySelector(scope) : scope || document.body;
    if (!root) throw new Error(`measure: no element matches scope ${scope}`);
    return [root, ...root.querySelectorAll('*')].filter((el) =>
      !['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'BR'].includes(el.tagName) && !el.ownerSVGElement && visible(el)); // an icon's paths are its own drawing
  }

  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  // Line boxes of el's own text, so a wide block's empty area never counts as text.
  const textRects = (el) => [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).flatMap((n) => {
    const range = document.createRange();
    range.selectNodeContents(n);
    return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  });

  // Tokens: custom properties declared on :root or html, resolved to px through a probe.
  function tokens(spacingAliases) {
    const names = new Set();
    const walk = (rules) => {
      for (const r of rules) {
        if (r.cssRules && !r.selectorText) { walk(r.cssRules); continue; }
        if (!r.selectorText) continue;
        // Short size names can also mean type or width. Only consider those used for spacing.
        // A shorthand containing var() can leave all its CSSOM longhands empty.
        for (const prop of new Set(['padding', 'margin', 'gap', ...r.style])) {
          if (!/^(padding|margin|gap|row-gap|column-gap)(-|$)/.test(prop)) continue;
          const value = r.style.getPropertyValue(prop);
          for (const [, name] of value.matchAll(/var\(\s*(--(?:x*[sl]|sm|md?|lg))\s*[,)]/g)) spacingAliases.add(name);
        }
        if (!/(^|,)\s*(:root|html)\s*(,|$)/.test(r.selectorText)) continue;
        for (const p of r.style) if (p.startsWith('--')) names.add(p);
      }
    };
    for (const sheet of document.styleSheets) {
      try { walk(sheet.cssRules); } catch { /* cross-origin sheet: unreadable */ }
    }
    const rootStyle = getComputedStyle(document.documentElement);
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
    document.body.appendChild(probe);
    const out = [];
    for (const name of names) {
      const raw = rootStyle.getPropertyValue(name).trim();
      probe.style.width = '';
      probe.style.width = `var(${name})`;
      const w = getComputedStyle(probe).width;
      // Colors and unitless numbers are not lengths; CSS.supports rejects them.
      const length = CSS.supports('width', raw) && !/^\s*[\d.]+\s*$/.test(raw) && /px$/.test(w) ? px(w) : null;
      out.push({ name, raw, length });
    }
    probe.remove();
    return out;
  }

  function scales(toks) {
    const lengths = (re) => {
      const named = toks.filter((t) => t.length !== null && re.test(t.name)).map((t) => t.length);
      return named.length ? named : null;
    };
    const family = (s) => s.split(',')[0].trim().replace(/^["']|["']$/g, '').toLowerCase();
    const families = toks.filter((t) => /font|family/i.test(t.name) && t.length === null && /[a-z]/i.test(t.raw) && !/weight/i.test(t.name)).map((t) => family(t.raw));
    const weights = toks.filter((t) => /weight/i.test(t.name) && /^\d+$/.test(t.raw)).map((t) => +t.raw);
    // Tailwind v4 declares one --spacing unit; its scale has half steps (p-1.5 is 6px) and 1px (p-px).
    const unit = toks.find((t) => t.name === '--spacing' && t.length);
    // No matching tokens means no token scale: the caller falls back to page frequency,
    // never to unrelated length tokens such as --radius.
    return {
      fontSize: lengths(/font-?size|text|type|fs\b/i),
      spacing: lengths(/^--(?!spacing$).*(space|spacing|gap|pad|margin|inset|gutter|sp-)/i) || (unit ? [{ step: unit.length / 2 }, 1] : null),
      family: families.length ? families : null,
      weight: weights.length ? weights : null,
      familyOf: family,
    };
  }

  // Without tokens, the page's frequent values form the scale (used by 2+ elements).
  // Too few values (a lone component) make no scale: then nothing is judged.
  function frequentScale(values) {
    if (values.length < 10) return [];
    const counts = new Map();
    for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
    return [...counts].filter(([, c]) => c >= 2).map(([v]) => v);
  }
  // An empty scale (no tokens, nothing repeated) has no baseline to judge against.
  const inScale = (v, scale) => !scale.length || scale.some((s) =>
    s.step ? near(v, Math.round(v / s.step) * s.step) : typeof s === 'number' ? near(v, s) : s === v);
  const showScale = (scale) => scale[0]?.step ? `a multiple of ${scale[0].step}` : `one of ${[...new Set(scale)].sort((a, b) => a - b).join(', ')}`;

  const parsed = new Map(); // a page has few colours, and each parse needs a canvas
  function rgba(color) {
    if (parsed.has(color)) return parsed.get(color);
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    c.clearRect(0, 0, 1, 1);
    c.fillStyle = color;
    c.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
    parsed.set(color, [r, g, b, a / 255]);
    return parsed.get(color);
  }
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  function background(el) {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== 'none') return null; // gradient or image: cannot judge
      const c = rgba(s.backgroundColor);
      if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    let out = [255, 255, 255];
    for (const [r, g, b, a] of layers.reverse()) out = [r * a + out[0] * (1 - a), g * a + out[1] * (1 - a), b * a + out[2] * (1 - a)];
    return out;
  }

  // Words of the last rendered line of el's own text.
  function lastLineWords(el) {
    const words = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const re = /\S+/g;
      let m;
      while ((m = re.exec(n.textContent))) {
        const range = document.createRange();
        range.setStart(n, m.index);
        range.setEnd(n, m.index + m[0].length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        if (rects.length) words.push({ word: m[0], top: rects[rects.length - 1].top });
      }
    }
    if (!words.length) return null;
    const tops = [...new Set(words.map((w) => Math.round(w.top)))].sort((a, b) => a - b);
    const lines = [];
    for (const t of tops) if (!lines.length || t - lines[lines.length - 1] > 2) lines.push(t);
    if (lines.length < 2) return null;
    const last = lines[lines.length - 1];
    return words.filter((w) => Math.round(w.top) >= last - 2).map((w) => w.word);
  }

  const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[tabindex]:not([tabindex="-1"])';
  const role = (el) => `${el.tagName}|${[...el.classList].sort().join('.')}|${el.getAttribute('role') || ''}`;

  // A solid inset stripe can cross text or a control without moving its box.
  function insetOverlaps(els) {
    const violations = [];
    for (const el of els) {
      const s = getComputedStyle(el);
      const stripe = s.boxShadow.match(/^([^()]+\([^()]+\)) (-?[\d.]+)px 0px 0px 0px inset$/);
      if (!stripe || !+stripe[2] || !rgba(stripe[1])[3]) continue;
      const box = el.getBoundingClientRect();
      const offset = +stripe[2];
      const edge = offset > 0 ? box.left + px(s.borderLeftWidth) : box.right - px(s.borderRightWidth);
      const left = Math.min(edge, edge + offset), right = Math.max(edge, edge + offset);
      for (const child of [el, ...el.querySelectorAll('*')]) {
        if (!visible(child) || +getComputedStyle(child).opacity === 0) continue;
        const rects = child.matches('input,select,textarea,svg') ? [child.getBoundingClientRect()] : textRects(child);
        if (rects.some(r => Math.min(right, r.right) - Math.max(left, r.left) > TOL && r.bottom > box.top && r.top < box.bottom)) {
          violations.push({ rule: 'inset-overlap', selector: cssPath(el), actual: `${Math.abs(offset)}px stripe crosses ${cssPath(child)}`, expected: 'content clear of the inset stripe' });
          break;
        }
      }
    }
    return violations;
  }

  // Buttons near each other, whatever their parents: one height side by side, one width in a column.
  // reported: selectors whose height the same-parent check already judged.
  function buttonSizes(els, reported) {
    const layer = (el) => { while (el && !['absolute', 'fixed', 'sticky'].includes(getComputedStyle(el).position)) el = el.parentElement; return el; };
    // Only a painted box has edges to compare. Taller boxes are cards.
    const painted = (s) => s.backgroundImage !== 'none' || rgba(s.backgroundColor)[3] > 0
      || ['Top', 'Right', 'Bottom', 'Left'].some((e) => px(s[`border${e}Width`]) > 0 && rgba(s[`border${e}Color`])[3] > 0);
    const buttons = els.filter((el) => el.matches('button:not([role]), [role=button], a[href]:not([role])') && el.textContent.trim())
      .map((el) => ({ el, s: getComputedStyle(el), r: el.getBoundingClientRect() }))
      .filter(({ s, r }) => s.display !== 'inline' && r.height <= 56 && painted(s))
      .filter((b, _, all) => !all.some((o) => o !== b && b.el.contains(o.el))) // a clickable row around a button
      .map((b) => ({ ...b, layer: layer(b.el) }));
    const violations = [];
    const add = (rule, b, ref, dim) => violations.push({ rule, selector: cssPath(b.el), actual: `${px(b.r[dim])}px`, expected: `${px(ref.r[dim])}px, as on ${cssPath(ref.el)}` });
    const level = (a, b) => a !== b && a.layer === b.layer && a.r.top < b.r.bottom && b.r.top < a.r.bottom;
    const beside = (a, b) => level(a, b) && Math.max(a.r.left, b.r.left) - Math.min(a.r.right, b.r.right) <= Math.max(a.r.height, b.r.height);
    const twice = (a, b) => Math.max(a.r.width, b.r.width) > 2 * Math.min(a.r.width, b.r.width);
    const shared = (a, b) => { let n = a.el; while (!n.contains(b.el)) n = n.parentElement; return n; };

    // Heights: each run of neighbours against its most common height, the larger on a tie.
    const listRow = (a, b) => twice(a, b) && (a.r.width > b.r.width ? a : b).el.tagName === 'A'; // a link row with an action beside it
    const seen = new Set();
    for (const start of buttons) {
      if (seen.has(start)) continue;
      const row = [start]; seen.add(start);
      for (const a of row) for (const b of buttons) if (!seen.has(b) && beside(a, b) && !listRow(a, b)) { seen.add(b); row.push(b); }
      if (row.some((b) => reported.has(cssPath(b.el)))) continue;
      const count = (b) => row.filter((o) => near(o.r.height, b.r.height)).length;
      const ref = [...row].sort((a, b) => count(b) - count(a) || b.r.height - a.r.height)[0];
      for (const b of row) if (!near(b.r.height, ref.r.height)) add('sibling-height', b, ref, 'height');
    }

    // Widths: only buttons alone on their row. A wrapping group's last lines can hold one button each.
    const inRow = new Set(); const wraps = new Set();
    for (const a of buttons) for (const b of buttons) {
      if (!level(a, b)) continue;
      const box = shared(a, b); const s = getComputedStyle(box);
      // At any distance, a box whose buttons are all level is one row; otherwise it holds columns.
      if (beside(a, b) || buttons.every((o) => o === a || !box.contains(o.el) || level(a, o))) inRow.add(a);
      if (beside(a, b) && (/flex/.test(s.display) ? s.flexWrap !== 'nowrap' : !/grid/.test(s.display))) wraps.add(box);
    }
    const alone = buttons.filter((b) => !inRow.has(b) && ![...wraps].some((w) =>
      [...w.children].some((c) => c.contains(b.el) && c.textContent.trim() === b.el.textContent.trim()))); // a line of the group holds only the button
    for (const a of alone) {
      const gap = (b) => b.r.top - a.r.bottom;
      const below = alone.filter((b) => b !== a && b.layer === a.layer && gap(b) >= 0 && gap(b) <= 2 * a.r.height
        && (near(a.r.left, b.r.left) || near(a.r.right, b.r.right) || near(a.r.left + a.r.right, b.r.left + b.r.right)))
        .sort((x, y) => gap(x) - gap(y))[0];
      // Over twice as wide is a different kind of button, such as a full-width submit.
      if (!below || near(a.r.width, below.r.width) || twice(a, below)) continue;
      const [small, big] = a.r.width < below.r.width ? [a, below] : [below, a];
      add('sibling-width', small, big, 'width');
    }
    return violations;
  }

  function run(opts = {}) {
    const els = elements(opts.scope);
    const spacingAliases = new Set();
    const toks = tokens(spacingAliases);
    const sc = scales(toks);
    const v = insetOverlaps(els);
    const add = (rule, el, actual, expected) => v.push({ rule, selector: cssPath(el), actual, expected });
    const textEls = els.filter(ownText);
    const style = new Map(els.map((el) => [el, getComputedStyle(el)]));

    // 1. Type. Fallback scales come from the whole page, so a small scope is not its own baseline.
    const pageText = elements(document.body).filter(ownText).map((el) => getComputedStyle(el));
    const sizeOf = (s) => px(s.fontSize);
    const famOf = (s) => sc.familyOf(s.fontFamily);
    const weightOf = (s) => +s.fontWeight;
    const sizes = textEls.map((el) => sizeOf(style.get(el)));
    const fams = textEls.map((el) => famOf(style.get(el)));
    const weights = textEls.map((el) => weightOf(style.get(el)));
    const sizeScale = sc.fontSize || frequentScale(pageText.map(sizeOf));
    // Tokens that miss the body's own family are incomplete (Tailwind v4 inlines @theme inline values).
    const famScale = sc.family && inScale(famOf(getComputedStyle(document.body)), sc.family) ? sc.family : frequentScale(pageText.map(famOf));
    const weightScale = sc.weight || frequentScale(pageText.map(weightOf));
    const scaleNote = (fromTokens) => fromTokens ? 'token scale' : 'values used by 2+ elements';
    textEls.forEach((el, i) => {
      if (!inScale(sizes[i], sizeScale)) add('type-size', el, `${sizes[i]}px`, `one of ${[...new Set(sizeScale)].sort((a, b) => a - b).join(', ')}px (${scaleNote(sc.fontSize)})`);
      if (!inScale(fams[i], famScale)) add('type-family', el, fams[i], `one of ${[...new Set(famScale)].join(', ')} (${scaleNote(famScale === sc.family)})`);
      if (!inScale(weights[i], weightScale)) add('type-weight', el, weights[i], `one of ${[...new Set(weightScale)].join(', ')} (${scaleNote(sc.weight)})`);
    });

    // 2. Spacing (horizontal margins skipped: auto margins compute to arbitrary px)
    const SPACING = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginBottom', 'rowGap', 'columnGap'];
    const spacingOf = (list, st) => {
      const out = [];
      for (const el of list) for (const p of SPACING) {
        const val = Math.abs(px(st(el)[p]));
        if (val > 0) out.push([el, p, val]);
      }
      return out;
    };
    const spacingValues = spacingOf(els, (el) => style.get(el));
    const spaceScale = sc.spacing || frequentScale(spacingOf(elements(document.body), getComputedStyle).map((x) => x[2]));
    for (const [el, p, val] of spacingValues) {
      if (inScale(val, spaceScale)) continue;
      const scoped = [...spacingAliases].some(name => {
        const raw = style.get(el).getPropertyValue(name).trim();
        return /^\d+(?:\.\d+)?px$/.test(raw) && near(px(raw), val);
      });
      if (!scoped) add('spacing', el, `${p}: ${val}px`, `${showScale(spaceScale)}px (${scaleNote(sc.spacing)})`);
    }

    // A section heading belongs with the first row below it, even across list wrappers.
    for (const heading of els.filter(el => el.matches('h2,h3,h4,h5,h6,[role="heading"]'))) {
      const next = heading.nextElementSibling;
      if (!style.has(next) || !['static', 'relative'].includes(style.get(heading).position)) continue;
      let block = heading;
      while (!block.previousElementSibling && style.has(block.parentElement) && block.parentElement.matches('section,div,li,ul,ol')) block = block.parentElement;
      const prev = block.previousElementSibling;
      if (!style.has(prev) || prev.matches('h1,h2,h3,h4,h5,h6,[role="heading"]')) continue;
      const h = heading.getBoundingClientRect(), a = prev.getBoundingClientRect(), b = next.getBoundingClientRect();
      if (!near(a.left, h.left) || !near(h.left, b.left) || a.bottom > h.top || h.bottom > b.top) continue;
      const above = px(h.top - a.bottom), below = px(b.top - h.bottom + px(style.get(next).paddingTop));
      if (above <= 8 && below >= above + 8) add('heading-gap', heading, `${above}px above, ${below}px below`, 'More space above the heading than before its first row');
    }

    // Separator lines of neighbouring regions: a few px apart reads as a slip, so they share a line or clearly differ.
    // A box with side borders is a card, and a control's underline marks its state; neither is a separator.
    const drawn = (s, side) => px(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none' && !/^transparent$|, 0\)$/.test(s[`border${side}Color`]);
    // Per direction: the two sides a line is drawn on, the two sides it runs between, its length, a crossing line's length and name.
    const AXES = [['Top', 'Bottom', 'Left', 'Right', 'width', 'height', 'vertical'], ['Left', 'Right', 'Top', 'Bottom', 'height', 'width', 'horizontal']];
    const low = (side) => side.toLowerCase();
    /** What remains visible of rect `r` of `el` once scroll and overflow boxes clip it. */
    const clipTo = (el, r) => {
      let { left, top, right, bottom } = r;
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const c = n.getBoundingClientRect();
        if (s.overflowX !== 'visible') { left = Math.max(left, c.left); right = Math.min(right, c.right); }
        if (s.overflowY !== 'visible') { top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom); }
      }
      return { left, top, right, bottom };
    };
    // A control sits inside a bordered box or clear of it. One that the border of a neighbouring box runs through looks misplaced.
    // A neighbour is a sibling of the control or of one of its ancestors, so a menu open over the page is not compared with the page under it.
    // A badge may sit on a corner on purpose, so this is for a judge.
    const boxes = els.filter((el) => { const r = el.getBoundingClientRect(); return r.width >= 48 && r.height >= 48 && ['Top', 'Bottom', 'Left', 'Right'].some((side) => drawn(style.get(el), side)); });
    for (const el of els.filter((e) => e.matches(INTERACTIVE))) {
      // Only the part on screen counts: a control scrolled under a neighbouring panel is cut off at the scroll box, not crossed by the panel's border.
      const r = clipTo(el, el.getBoundingClientRect());
      const hit = boxes.find((box) => {
        if (box.contains(el) || el.contains(box) || !box.parentElement.contains(el)) return false;
        const b = box.getBoundingClientRect();
        return AXES.some(([s0, s1, c0, c1]) => [s0, s1].some((side) => drawn(style.get(box), side) && b[low(side)] > r[low(s0)] + 2 && b[low(side)] < r[low(s1)] - 2
          && Math.min(r[low(c1)], b[low(c1)]) - Math.max(r[low(c0)], b[low(c0)]) > 2));
      });
      if (hit) v.push({ rule: 'straddle', selector: cssPath(el), judge: true, actual: `the border of ${cssPath(hit)} runs through it`, expected: 'inside the box or clear of it' });
    }
    /** Separator lines in one direction, each { el, side, at: its position, from, to: where it starts and ends }. */
    const separators = ([s0, s1, c0, c1, length]) => {
      const out = [];
      for (const el of els) {
        const s = style.get(el), r = el.getBoundingClientRect();
        if (r[length] < 48 || drawn(s, c0) || drawn(s, c1) || el.matches('a,button,input,select,textarea,[role="tab"],[role="button"]')) continue;
        for (const side of [s0, s1]) if (drawn(s, side)) out.push({ el, side: low(side), at: px(r[low(side)]), from: r[low(c0)], to: r[low(c1)] });
      }
      return out;
    };
    const rules = separators(AXES[0]);
    const offLine = new Set();
    for (const a of rules) for (const b of rules) {
      const gap = b.from - a.to, d = Math.abs(a.at - b.at);
      // Siblings are rows or cells of one group, which the sibling rules cover.
      if (a.el.parentElement === b.el.parentElement || gap < -TOL || gap > 24 || d <= TOL || d > 8 || offLine.has(a.el) || offLine.has(b.el)) continue;
      offLine.add(b.el);
      add('near-line', b.el, `${b.side} line at ${b.at}px`, `${a.at}px, the line of ${cssPath(a.el)} beside it`);
    }

    // Two bars side by side on one line read as one strip, so a different text size in each looks like a slip.
    // A sidebar title can be larger on purpose, so this is for a judge.
    const textSizes = (el) => new Set(textEls.filter(t => el.contains(t)).map(t => px(style.get(t).fontSize)));
    const oddBar = new Set();
    for (const a of rules) for (const b of rules) {
      const ra = a.el.getBoundingClientRect(), rb = b.el.getBoundingClientRect(), gap = b.from - a.to;
      if (a.el.parentElement === b.el.parentElement || gap < -TOL || gap > 24 || !near(a.at, b.at) || !near(ra.top, rb.top) || !near(ra.bottom, rb.bottom) || oddBar.has(b.el)) continue;
      const sa = textSizes(a.el), sb = textSizes(b.el);
      if (!sa.size || !sb.size || [...sb].some(n => sa.has(n))) continue;
      oddBar.add(b.el);
      v.push({ rule: 'bar-type', selector: cssPath(b.el), judge: true, actual: `text at ${[...sb].join(', ')}px`, expected: `${[...sa].join(', ')}px, as in ${cssPath(a.el)}, the bar beside it on the same line` });
    }

    // Two separator lines meet a crossing line from opposite sides (horizontal lines at a vertical one, or vertical
    // lines at a horizontal one): one reaching it while the other stops short breaks the parallel.
    // An inset line can be deliberate, so this is for a judge.
    const stopsShort = new Set();
    for (const axis of AXES) {
      const [s0, s1, c0, c1, , length, name] = axis, lines = separators(axis);
      for (const post of els) {
        const s = style.get(post), r = post.getBoundingClientRect();
        if (r[length] < 48) continue;
        for (const side of [c0, c1]) {
          if (!drawn(s, side)) continue;
          // The border is drawn inside the box, so the crossing line spans from x0 to x1.
          const edge = r[low(side)], width = px(s[`border${side}Width`]);
          const [x0, x1] = side === c0 ? [edge, edge + width] : [edge - width, edge];
          const ends = lines.filter(l => l.at >= r[low(s0)] - TOL && l.at <= r[low(s1)] + TOL)
            .flatMap(l => [{ l, before: true, gap: x0 - l.to }, { l, before: false, gap: l.from - x1 }])
            .filter(e => e.gap >= -width - TOL && e.gap <= 24);
          for (const a of ends) for (const b of ends) {
            if (a.before === b.before || a.gap > TOL || b.gap <= TOL || Math.abs(a.l.at - b.l.at) > 8 || stopsShort.has(b.l.el)) continue;
            stopsShort.add(b.l.el);
            v.push({ rule: 'line-reach', selector: cssPath(b.l.el), judge: true, actual: `${b.l.side} line stops ${px(b.gap)}px short of the ${name} line at ${px(edge)}px`,
              expected: `reaches it, as the line of ${cssPath(a.l.el)} does from the other side` });
          }
        }
      }
    }

    // 3 and 4. Siblings and edges
    const parents = new Set(els.map((el) => el.parentElement).filter(Boolean));
    for (const parent of parents) {
      const kids = [...parent.children].filter((c) => style.has(c) && !['absolute', 'fixed'].includes(style.get(c).position));
      const groupBy = (key) => { const g = new Map(); for (const k of kids) g.set(key(k), [...(g.get(key(k)) || []), k]); return [...g.values()].filter((x) => x.length >= 2); };
      const mode = (vals) => { const c = new Map(); vals.forEach((x) => c.set(x, (c.get(x) || 0) + 1)); return [...c].sort((a, b) => b[1] - a[1])[0][0]; };
      // Padding and height: same role (identical classes), since variants legitimately differ.
      for (const group of groupBy(role)) {
        const pad = (k) => ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].map((p) => px(style.get(k)[p])).join(' ');
        const pads = group.map(pad);
        const common = mode(pads);
        group.forEach((k, i) => { if (pads[i] !== common) add('sibling-padding', k, pads[i], common); });
        // Height only for siblings sharing a row: stacked rows may hold different content.
        const rows = new Map();
        for (const k of group) { const t = Math.round(k.getBoundingClientRect().top); rows.set(t, [...(rows.get(t) || []), k]); }
        for (const row of rows.values()) {
          if (row.length < 2) continue;
          const hs = row.map((k) => px(k.getBoundingClientRect().height));
          const h = mode(hs);
          row.forEach((k, i) => { if (!near(hs[i], h)) add('sibling-height', k, `${hs[i]}px`, `${h}px`); });
        }
      }
      // Gaps and alignment: same tag and ARIA role, so a stray margin class (the slip itself) or a
      // variant does not split the group.
      // Inline boxes sit in running text, so their spacing is the text's.
      const inline = (k) => style.get(k).display === 'inline';
      for (const group of groupBy((k) => inline(k) ? 'inline' : `${k.tagName}|${k.getAttribute('role') || ''}`).filter((g) => !inline(g[0]))) {
        // Even spacing: adjacent siblings sharing a row (a grid's rows included), or all in one column.
        // Only near misses (up to twice the usual gap): a much larger gap is a deliberate separator.
        const rs = group.map((k) => k.getBoundingClientRect());
        const oneCol = rs.every((r) => near(r.left, rs[0].left)) && !rs.every((r) => near(r.top, rs[0].top));
        const pairs = [];
        for (let i = 1; i < group.length; i++) {
          if (kids.indexOf(group[i]) !== kids.indexOf(group[i - 1]) + 1) continue; // something else sits between
          const [a, b] = [rs[i - 1], rs[i]];
          if (near(a.top, b.top)) pairs.push([group[i - 1], group[i], px(Math.max(a.left, b.left) - Math.min(a.right, b.right))]);
          else if (oneCol) pairs.push([group[i - 1], group[i], px(Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom))]);
        }
        if (pairs.length >= 2) {
          const g = mode(pairs.map((p) => p[2]));
          for (const [a, b, d] of pairs) if (!near(d, g) && d <= 2 * g + TOL) add('uneven-gap', b, `${d}px after ${cssPath(a)}`, `${g}px`);
        }
        // Alignment: siblings side by side share a top, centre, or bottom line; a few px off one is a slip.
        // Baseline alignment (flex baseline, or inline boxes of unequal height) legitimately offsets boxes.
        const ps = style.get(parent) || getComputedStyle(parent);
        const byBaseline = /flex|grid/.test(ps.display)
          ? group.some((k) => /baseline/.test(style.get(k).alignSelf === 'auto' ? ps.alignItems : style.get(k).alignSelf))
          : new Set(rs.map((r) => px(r.height))).size > 1;
        if (!oneCol && !byBaseline && rs.every((r) => r.top < rs[0].bottom && r.bottom > rs[0].top)) {
          const lines = rs.map((r) => [r.top, (r.top + r.bottom) / 2, r.bottom].map(px));
          const best = [0, 1, 2].map((a) => { const m = mode(lines.map((l) => l[a])); return { a, m, n: lines.filter((l) => near(l[a], m)).length }; })
            .sort((x, y) => y.n - x.n)[0];
          if ((best.n >= 2 || group.length === 2) && best.n < group.length) group.forEach((k, i) => {
            const d = Math.abs(lines[i][best.a] - best.m);
            if (!near(lines[i][best.a], best.m) && d <= 8) add('misaligned', k, `${['top', 'centre', 'bottom'][best.a]} ${lines[i][best.a]}px`, `${best.m}px (${best.n} of ${group.length} siblings)`);
          });
        }
      }
      // Icon inset: stacked rows (any tag, e.g. a header button above links) that each lead with an icon line
      // the icons up. A few px off is a slip; a larger inset is deliberate nesting. Centred rows share no icon line.
      const atContentStart = (icon) => {
        const p = icon.parentElement; const s = getComputedStyle(p);
        return near(icon.getBoundingClientRect().left, p.getBoundingClientRect().left + px(s.borderLeftWidth) + px(s.paddingLeft));
      };
      const leadIcon = (k) => {
        const icon = k.querySelector('svg, img, [aria-hidden="true"]');
        if (!icon || !icon.getBoundingClientRect().width || !atContentStart(icon)) return null;
        const before = document.createRange(); before.setStart(k, 0); before.setEndBefore(icon);
        return before.toString().trim() ? null : icon;
      };
      const rowsWithIcon = kids.map((k) => [k, leadIcon(k)]).filter(([, icon]) => icon);
      const boxes = rowsWithIcon.map(([k]) => k.getBoundingClientRect());
      const iconWidths = new Set(rowsWithIcon.map(([, icon]) => px(icon.getBoundingClientRect().width)));
      if (rowsWithIcon.length >= 3 && iconWidths.size === 1 && boxes.every((r) => near(r.left, boxes[0].left)) && new Set(boxes.map((r) => px(r.top))).size === boxes.length) {
        const xs = rowsWithIcon.map(([, icon]) => px(icon.getBoundingClientRect().left));
        const m = mode(xs); const n = xs.filter((x) => near(x, m)).length;
        if (n > xs.length / 2) rowsWithIcon.forEach(([k], i) => {
          const d = Math.abs(xs[i] - m);
          if (!near(xs[i], m) && d <= 8) add('misaligned', k, `icon left ${xs[i]}px`, `${m}px (${n} of ${xs.length} rows)`);
        });
      }
      for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
        const a = kids[i].getBoundingClientRect(); const b = kids[j].getBoundingClientRect();
        for (const edge of ['left', 'right']) {
          const d = Math.abs(a[edge] - b[edge]);
          if (d > TOL && d <= 4) add('edge', kids[j], `${edge} ${px(b[edge])}px`, `${px(a[edge])}px, shared with ${cssPath(kids[i])}`);
        }
      }
    }

    v.push(...buttonSizes(els, new Set(v.filter((x) => x.rule === 'sibling-height').map((x) => x.selector))));

    // 5. Wrapping. A lone last-line word is a copy problem. Wrapped text that stops short of a wider element
    // starting at its left edge, with nothing beside it, is held narrow by a width cap.
    const page = elements(document.body).map((x) => [x, x.getBoundingClientRect()]);
    for (const el of textEls) {
      const s = style.get(el);
      if (s.display.startsWith('inline') || s.webkitLineClamp !== 'none') continue; // clamped: the cut is deliberate
      const last = lastLineWords(el);
      if (last && last.length === 1) { add('lone-word', el, `last line "${last[0]}"`, 'rewrite the copy so the last line holds two or more words; change the font size only as a fallback'); continue; }
      if (!last) continue; // one line: not wrapped
      const all = document.createRange(); all.selectNodeContents(el); // child inline boxes too, so a link mid-line counts
      const rs = [...all.getClientRects()].filter((q) => q.width > 0 && q.height > 0);
      const left = Math.min(...rs.map((q) => q.left)); const right = Math.max(...rs.map((q) => q.right));
      const top = Math.min(...rs.map((q) => q.top)); const bottom = Math.max(...rs.map((q) => q.bottom));
      const room = Math.max(48, 0.15 * (right - left)); // more than the next word that did not fit
      const others = page.filter(([x]) => !x.contains(el) && !el.contains(x));
      const wider = others.find(([, r]) => Math.abs(r.left - left) <= TOL + 2 && r.right >= right + room);
      if (!wider) continue;
      const free = { left: right, right: wider[1].right };
      if (others.some(([, r]) => r.right > free.left + 1 && r.left < free.right - 1 && r.bottom > top + 1 && r.top < bottom - 1)) continue;
      add('narrow-text', el, `wraps at ${px(right - left)}px with ${px(free.right - free.left)}px empty beside it`, `use the full width, as ${cssPath(wider[0])} does (drop the width cap)`);
    }

    // 6. Contrast and targets
    for (const el of textEls) {
      const s = style.get(el);
      const fg = rgba(s.color);
      const bg = background(el);
      if (!bg || fg[3] === 0) continue;
      const fgBlend = fg.slice(0, 3).map((c, i) => c * fg[3] + bg[i] * (1 - fg[3]));
      const [l1, l2] = [lum(fgBlend), lum(bg)].sort((a, b) => b - a);
      const ratio = Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
      const size = px(s.fontSize);
      const large = size >= 24 || (size >= 18.66 && +s.fontWeight >= 700);
      const need = large ? 3 : 4.5;
      if (ratio < need) add('contrast', el, `${ratio}:1`, `>= ${need}:1 (WCAG AA)`);
    }
    for (const el of els.filter((e) => e.matches(INTERACTIVE))) {
      if (style.get(el).display === 'inline' && el.tagName === 'A') continue; // inline links are exempt
      const r = el.getBoundingClientRect();
      if (r.width < 24 || r.height < 24) add('target-size', el, `${px(r.width)}x${px(r.height)}px`, 'at least 24x24px');
    }
    // Icon-only buttons read as one set. One of a size no other has, clearly larger than every size the others share, looks oversized.
    // Sets of different sizes (toolbar buttons, smaller ones inside cards) are left alone, and a main action can be larger on purpose, so this is for a judge.
    const icons = els.filter((e) => e.matches('button,[role=button],a[href]') && !e.innerText.trim() && e.querySelector('svg,img'));
    const boxSize = (el) => { const r = el.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}px`; };
    const boxArea = (size) => { const [w, h] = size.split('x'); return parseFloat(w) * parseFloat(h); };
    const bySize = new Map();
    for (const el of icons) bySize.set(boxSize(el), (bySize.get(boxSize(el)) ?? 0) + 1);
    const [largest] = [...bySize].filter(([, n]) => n > 1).map(([size]) => size).sort((a, b) => boxArea(b) - boxArea(a));
    if (largest) for (const el of icons) {
      const size = boxSize(el);
      if (bySize.get(size) === 1 && boxArea(size) > 1.25 * boxArea(largest)) v.push({ rule: 'icon-size', selector: cssPath(el), judge: true, actual: size, expected: `about ${largest}, the largest size other icon buttons share` });
    }

    // 7. Overlapping and clipped text, skipping text no one sees (sr-only, clipped away, opacity 0).
    const seen = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return false;
      for (let n = el; n; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (+s.opacity === 0 || s.clipPath !== 'none' || (s.clip && s.clip !== 'auto')) return false;
      }
      return true;
    };
    const lines = textEls.filter(seen).map((el) => [el, textRects(el)]);
    const shown = lines.map(([el, rects]) => [el, rects.map((r) => clipTo(el, r))]);
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
      const [a, ra] = shown[i]; const [b, rb] = shown[j];
      if (a.contains(b) || b.contains(a)) continue;
      const hit = ra.some((p) => rb.some((q) =>
        Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1));
      if (hit) add('overlap', b, `text overlaps ${cssPath(a)}`, 'no overlapping text');
    }
    for (const [el, rects] of lines) {
      const s = style.get(el);
      if (s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none')) continue; // intended truncation
      // Only an axis that hides overflow clips; overflow-x: hidden alone leaves y scrollable.
      const cutX = /hidden|clip/.test(s.overflowX); const cutY = /hidden|clip/.test(s.overflowY);
      if (!cutX && !cutY) continue;
      const b = el.getBoundingClientRect();
      const box = { left: b.left + el.clientLeft, top: b.top + el.clientTop };
      box.right = box.left + el.clientWidth; box.bottom = box.top + el.clientHeight;
      const out = rects.some((r) => (cutX && (r.left < box.left - 1 || r.right > box.right + 1)) || (cutY && (r.top < box.top - 1 || r.bottom > box.bottom + 1)));
      if (out) add('clipped', el, `text runs past its ${el.clientWidth}x${el.clientHeight}px box`, 'text fits its box');
    }

    // 8. Whitespace: share of the region covered by text, media, and controls, on an 8px grid.
    const area = els[0].getBoundingClientRect();
    const C = 8;
    const cols = Math.ceil(area.width / C); const rowsN = Math.ceil(area.height / C);
    const covered = new Set();
    const content = [...textEls.flatMap(textRects),
      ...els.filter((e) => e.matches('img,svg,video,canvas,input,select,textarea,button,[role=img]')).map((e) => e.getBoundingClientRect())];
    for (const r of content) {
      for (let y = Math.max(0, Math.floor((r.top - area.top) / C)); y < Math.min(rowsN, Math.ceil((r.bottom - area.top) / C)); y++) {
        for (let x = Math.max(0, Math.floor((r.left - area.left) / C)); x < Math.min(cols, Math.ceil((r.right - area.left) / C)); x++) covered.add(y * cols + x);
      }
    }

    return {
      tokens: toks.length,
      contentCoverage: cols && rowsN ? `${Math.round((covered.size / (cols * rowsN)) * 100)}%` : null,
      scale: { fontSize: sizeScale, spacing: spaceScale, family: famScale, weight: weightScale, fromTokens: !!(sc.fontSize || sc.spacing) },
      distinctFontSizes: [...new Set(sizes)].sort((a, b) => a - b),
      violations: v,
    };
  }

  // Jiggle: boxes before and after a state change, measured once motion has settled.
  // Boxes are in document coordinates, so a focus-triggered scroll does not read as motion.
  const box = (r) => `${px(r.x)},${px(r.y)} ${px(r.w)}x${px(r.h)}`;
  let before = null;
  function boxes(scope) {
    return new Map(elements(scope).map((el) => { const r = el.getBoundingClientRect(); return [el, { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }]; }));
  }
  // Match actions within a named region or a shared component, never by DOM position.
  function controlSlots(elements, root) {
    const slots = new Map();
    for (const el of elements) {
      if (!el.matches('a[href],button,[role=button],[role=link],input,select,textarea')) continue;
      const region = el.parentElement?.closest(':is(nav,header,footer,form,section,aside,dialog,[role])[aria-label]');
      const container = region && (!root || root.contains(region)) ? region : root;
      const name = el.getAttribute('data-testid') || (['prev', 'next'].includes(el.rel) && el.rel) ||
        el.ariaLabel || el.getAttribute('name') || el.textContent.trim();
      if (!container || !name || name.length > 80) continue;
      const key = JSON.stringify([container.tagName, container.role, container.ariaLabel, el.role || el.tagName, name]);
      if (slots.has(key)) { slots.set(key, null); continue; }
      const bar = container.getBoundingClientRect();
      const mid = bar.left + bar.width / 2;
      // A stretched button can keep its box while its label moves to the opposite edge.
      const lines = el.childElementCount ? [] : textRects(el);
      const rect = lines.length === 1 ? lines[0] : el.getBoundingClientRect();
      const side = rect.right < mid - TOL ? 'left' : rect.left > mid + TOL ? 'right' : null;
      const r = { x: rect.left + scrollX, y: rect.top + scrollY, w: rect.width, h: rect.height };
      slots.set(key, side && { el, r, side, width: px(bar.width) });
    }
    return slots;
  }
  // opts.control (an element or selector) marks the element the user is about to act on; then
  // observers also record shifts and resizes that are gone again by the time the page settles.
  function snapshot(opts = {}) {
    if (before?.stop) before.stop();
    const control = typeof opts.control === 'string' ? document.querySelector(opts.control) : opts.control || null;
    before = { scope: opts.scope, boxes: boxes(opts.scope), control, during: new Set() };
    before.slots = controlSlots(before.boxes.keys());
    const seenSize = new Map();
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const size = `${px(e.contentRect.width)}x${px(e.contentRect.height)}`;
        if (seenSize.has(e.target) && seenSize.get(e.target) !== size) before.during.add(e.target);
        seenSize.set(e.target, size); // the first callback per element reports its starting size
      }
    });
    for (const el of before.boxes.keys()) ro.observe(el);
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) for (const s of e.sources || []) {
        const el = s.node?.nodeType === 1 ? s.node : s.node?.parentElement;
        if (el) before.during.add(el);
      }
    });
    try { po.observe({ type: 'layout-shift' }); } catch { /* not Chromium: end-state diff only */ }
    before.stop = () => { ro.disconnect(); po.disconnect(); };
    return { recorded: before.boxes.size };
  }
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  async function settle() {
    await frame(); // let transitions triggered by the change start
    // Finite animations jump to their end state: the result is the same, without waiting for them.
    for (const a of document.getAnimations()) if (Number.isFinite(a.effect?.getComputedTiming().endTime)) try { a.finish(); } catch { /* paused at an unreachable end */ }
    await frame();
    await frame();
  }
  // Elements whose box changed since snapshot, minus descendants carried along by a moved parent.
  async function changes() {
    if (!before) throw new Error('measure: call acstackMeasure.snapshot() before the state change');
    // Read temporary highlights before settle waits for them to disappear.
    await frame();
    await settle();
    const after = boxes(before.scope);
    const moved = new Map();
    for (const [el, a] of before.boxes) {
      const b = after.get(el);
      if (!b) continue;
      const d = { dx: b.x - a.x, dy: b.y - a.y, dw: b.w - a.w, dh: b.h - a.h };
      if (Object.values(d).some((x) => Math.abs(x) > TOL)) moved.set(el, { a, b, d });
    }
    const starts = [...moved].filter(([el, { d }]) => {
      const p = moved.get(el.parentElement);
      return !(p && near(p.d.dx, d.dx) && near(p.d.dy, d.dy) && near(d.dw, 0) && near(d.dh, 0));
    });
    // Ignore text width and vertical reflow. Flag only a complete switch of sides.
    if (before.slots.size) for (const [key, next] of controlSlots(after.keys())) {
      const prev = before.slots.get(key);
      if (!prev || !next || prev.side === next.side || !near(prev.width, next.width) || moved.has(next.el)) continue;
      starts.push([next.el, { a: prev.r, b: next.r, switched: true }]);
    }
    const snap = before;
    snap.stop();
    before = null;
    return { snap, after, moved, starts };
  }
  async function jiggle(opts = {}) {
    const stripes = before ? insetOverlaps(elements(before.scope)) : [];
    const { starts } = await changes();
    const allow = (opts.allow || []).join(',');
    return { violations: stripes.concat(starts.filter(([el]) => !(allow && el.closest(allow))).map(([el, { a, b, switched }]) =>
      ({ rule: switched ? 'jiggle-control' : 'jiggle', selector: cssPath(el), actual: box(b), expected: box(a) }))) };
  }

  // Interaction: after the user acts on snapshot's control, sort every change.
  //   expected: the control's own content, its aria-controls region, and containers that grew with them
  //   suspect:  the control itself moving or resizing, elements above or beside it moving,
  //             shared chrome (header, nav, footer) moving, and transient move-and-back changes
  //   judge:    everything else (usually content below the control), left to the reader
  const CHROME = 'header,nav,footer,[role=banner],[role=navigation],[role=contentinfo]';
  const LAYOUT_CHANGE = 5;
  async function interaction() {
    const { snap, after, moved, starts } = await changes();
    const ctl = snap.control;
    const c0 = snap.boxes.get(ctl);
    if (!ctl || !c0) throw new Error('measure: interaction() needs snapshot({control}) on a visible element');
    const regions = (ctl.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)).filter(Boolean);
    const inRegion = (el) => regions.some((r) => r === el || r.contains(el));
    const ctlChanged = moved.has(ctl);
    const out = { control: cssPath(ctl), expected: [], suspect: [], judge: [] };
    const raw = new Map(); // finding -> boxes before and after
    const add = (kind, rule, el, a, b, because) => {
      const f = { rule, selector: cssPath(el), actual: box(b), expected: box(a), because };
      raw.set(f, { a, b }); out[kind].push(f);
    };
    const FEEDBACK = '[aria-invalid="true"],[role="alert"]';
    const submits = ctl.form && ctl.type === 'submit'; // submitting expectedly grows fields with messages
    for (const [el, { a, b, switched }] of starts) {
      if (switched) add('suspect', 'jiggle-control', el, a, b, 'the control switched sides in the same region');
      else if (el === ctl) add('suspect', 'jiggle-control', el, a, b, 'the control moved or resized when used');
      else if (el.matches(FEEDBACK) || el.querySelector(FEEDBACK) || (submits && ctl.form.contains(el) && b.h > a.h + TOL))
        add('expected', 'feedback', el, a, b, 'shows validation or an alert');
      else if (ctl.contains(el)) add('expected', 'own-content', el, a, b, 'inside the control');
      else if (inRegion(el)) add('expected', 'controlled-region', el, a, b, 'inside its aria-controls region');
      else if (el.contains(ctl) || regions.some((r) => el.contains(r))) {
        if (regions.some((r) => el.contains(r))) add('expected', 'region-container', el, a, b, 'holds the aria-controls region');
        else if (!ctlChanged) add('judge', 'container-resized', el, a, b, 'holds the control');
        // else: a consequence of the control resizing, already reported
      } else if (el.closest(CHROME) && !el.closest(CHROME).contains(ctl)) add('suspect', 'jiggle-chrome', el, a, b, 'shared page chrome moved');
      else if (a.y + a.h <= c0.y + TOL) add('suspect', 'jiggle-above', el, a, b, 'above the control');
      else if (Math.min(a.y + a.h, c0.y + c0.h) - Math.max(a.y, c0.y) > TOL) add('suspect', 'jiggle-beside', el, a, b, 'beside the control');
      else add('judge', 'jiggle-below', el, a, b, 'below the control');
    }
    // Transient: changed while the page settled, back where it started at the end.
    for (const el of snap.during) {
      const a = snap.boxes.get(el); const b = after.get(el);
      if (!a || !b || moved.has(el) || el === ctl.parentElement) continue;
      if (ctl.contains(el) || inRegion(el) || (el !== ctl && el.contains(ctl))) continue;
      if ([...snap.during].some((p) => p !== el && p.contains(el) && !p.contains(ctl))) continue; // report the outermost
      add('suspect', 'jiggle-transient', el, a, b, 'moved or resized, then returned');
    }
    // Something that only moved, below content that expectedly grew or appeared (an opened
    // region, a validation message), was pushed down by it.
    const anchors = [...regions.map((r) => r.getBoundingClientRect().top + scrollY),
      ...out.expected.filter((e) => e.rule === 'feedback' || e.rule === 'controlled-region').map((e) => raw.get(e).a.y)];
    const pushed = (f) => {
      const { a, b } = raw.get(f);
      return Math.abs(a.w - b.w) <= TOL && Math.abs(a.h - b.h) <= TOL && b.y > a.y && anchors.some((y) => y <= a.y + TOL);
    };
    for (const kind of ['suspect', 'judge']) {
      const move = out[kind].filter((f) => f.rule !== 'jiggle-transient' && pushed(f));
      out[kind] = out[kind].filter((f) => !move.includes(f));
      out.expected.push(...move.map((f) => ({ ...f, rule: 'pushed-down', because: 'pushed down by content that opened above it' })));
    }
    // Many elements moving is a deliberate rearrangement (a collapsing sidebar, a new tab):
    // one item for the judge instead of a finding per element.
    const movers = [...out.suspect, ...out.judge];
    if (movers.length > LAYOUT_CHANGE) {
      out.judge = [{ rule: 'layout-change', selector: out.control, actual: `${movers.length} elements moved, e.g. ${movers.slice(0, 3).map((x) => x.selector.split(' > ').pop()).join(', ')}`,
        expected: 'only the control and what it controls', because: 'a large rearrangement is usually deliberate' }];
      out.suspect = [];
    }
    return out;
  }

  // Interactive elements: ARIA roles and native controls, with the viewport point a click would use.
  // Chrome's computedRole is not used: each call rebuilds the accessibility tree (~2 s on a real page).
  const ACT_ROLES = new Set(['button', 'checkbox', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'combobox', 'radio', 'option', 'treeitem', 'textbox', 'searchbox', 'spinbutton', 'slider', 'DisclosureTriangle']);
  function roleOf(el) {
    if (el.getAttribute('role')) return el.getAttribute('role');
    const t = el.type;
    return { BUTTON: 'button', SUMMARY: 'DisclosureTriangle', SELECT: 'combobox', TEXTAREA: 'textbox',
      INPUT: { checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', button: 'button', submit: 'button', reset: 'button' }[t] || 'textbox' }[el.tagName] || '';
  }
  // Controls in scope, DOM order.
  const CANDIDATES = 'button,a[href],input,select,textarea,summary,[role],[tabindex],[contenteditable]';
  function actable(scope) {
    const root = typeof scope === 'string' ? document.querySelector(scope) : scope || document.body;
    if (!root) throw new Error(`measure: no element matches scope ${scope}`);
    return [root, ...root.querySelectorAll(CANDIDATES)].filter((el) => el.matches(CANDIDATES) && !el.ownerSVGElement && visible(el)
      && ACT_ROLES.has(roleOf(el)) && !el.disabled && !el.closest('[inert],[aria-hidden=true]') && el.getBoundingClientRect().width >= 1);
  }
  function controls(opts = {}) {
    const found = actable(opts.scope);
    return found.slice(0, opts.max || 12).map((el, index) => ({ index, role: roleOf(el), selector: cssPath(el),
      name: (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent).trim().slice(0, 40) }));
  }
  // Scroll control `index` into view and snapshot around it; returns the point to click.
  function prepare(index, opts = {}) {
    const el = actable(opts.scope)[index];
    if (!el) return null;
    document.querySelectorAll('[data-acstack-control]').forEach((e) => e.removeAttribute('data-acstack-control'));
    el.setAttribute('data-acstack-control', ''); // the driver clicks it by this selector
    el.scrollIntoView({ block: 'center', inline: 'center' });
    snapshot({ scope: opts.scope, control: el });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, role: roleOf(el) };
  }

  // Cross-page: instances of the given React components on this page, found through React's
  // fiber tree, with the box and styles of each host element they render (first 40, DOM order).
  // types: [[name, component], ...]. Props that are not primitives, and className and style,
  // are left out of propsKey, so a className override counts as a difference, not a variant.
  const SNAP_PROPS = ['fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'color', 'backgroundColor', 'zIndex',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft'];
  // Child indexes from <body>: one node contains another when its path is a prefix.
  const domPath = (el) => { const out = []; for (; el && el !== document.body; el = el.parentElement) out.unshift([...el.parentElement.children].indexOf(el)); return out.join('.'); };
  // opts.mark: tag the first visible element of the first instance with data-acstack-scope,
  // so run() and controls() can be scoped to it.
  function instances(types, opts = {}) {
    document.querySelectorAll('[data-acstack-scope]').forEach((el) => el.removeAttribute('data-acstack-scope'));
    const byType = new Map();
    for (const [name, t] of types) { byType.set(t, name); if (t?.type) byType.set(t.type, name); }
    const out = [];
    const fiberRoots = [document.body, ...document.body.querySelectorAll('*')].flatMap((el) => {
      const k = Object.keys(el).find((key) => key.startsWith('__reactContainer$'));
      return k && el[k] ? [el[k].stateNode?.current ?? el[k]] : []; // the root's live tree, not the first one
    });
    // Host elements the instance renders itself: its own markup, not children a page passed in.
    // React dev builds record each element's creator in _debugOwner; production builds lack it, so all count.
    const ownedBy = (host, f) => {
      if (!('_debugOwner' in host)) return true;
      for (let o = host._debugOwner; o; o = o._debugOwner) if (o === f || o === f.alternate) return true;
      return false;
    };
    const ownHosts = (f) => {
      const acc = [];
      const walk = (c) => {
        for (; c; c = c.sibling) {
          if (c.tag === 4) continue; // portal, rendered elsewhere
          if (c.tag === 5 && c.stateNode?.nodeType === 1 && ownedBy(c, f)) acc.push(c.stateNode);
          walk(c.child);
        }
      };
      walk(f.child);
      return acc;
    };
    const stack = [...fiberRoots];
    while (stack.length) {
      const f = stack.pop();
      const name = byType.get(f.type) ?? byType.get(f.elementType);
      if (name && !f.memoizedProps?.asChild) { // asChild: the element is its child's, styled by the caller
        const props = Object.entries(f.memoizedProps || {}).filter(([k, val]) =>
          !['className', 'style', 'children'].includes(k) && ['string', 'number', 'boolean'].includes(typeof val));
        if (typeof f.memoizedProps?.children === 'string') props.push(['children', f.memoizedProps.children]);
        const nodes = [];
        const seen = new Map(); // tag -> count, so paths survive page children placed between own nodes
        const hosts = [];
        for (const el of ownHosts(f)) {
          const tag = el.tagName.toLowerCase();
          seen.set(tag, (seen.get(tag) || 0) + 1);
          if (!visible(el)) continue;
          hosts.push(el);
          if (nodes.length >= 40) continue;
          const r = el.getBoundingClientRect(); const s = getComputedStyle(el); const p = el.parentElement;
          const node = { path: `${tag}${seen.get(tag)}`, selector: cssPath(el), text: el.textContent.trim().slice(0, 80),
            w: px(r.width), h: px(r.height), x: px(r.left + scrollX), parentW: p ? px(p.clientWidth) : null,
            classes: (el.getAttribute('class') || '').split(/\s+/).filter(Boolean), style: el.getAttribute('style') || '',
            dom: domPath(el), chrome: !!el.closest(CHROME) };
          for (const k of SNAP_PROPS) node[k] = s[k];
          nodes.push(node);
        }
        let top = hosts[0];
        while (top && !hosts.every((el) => top.contains(el))) top = top.parentElement;
        if (opts.mark && !document.querySelector('[data-acstack-scope]')) top?.setAttribute('data-acstack-scope', '');
        const controls = [...controlSlots(hosts, top)].flatMap(([key, slot]) => slot ?
          [{ key, selector: cssPath(slot.el), width: slot.width, side: slot.side }] : []);
        const cls = f.memoizedProps?.className;
        out.push({ component: name, propsKey: JSON.stringify(props.sort()), className: typeof cls === 'string' ? cls : '', nodes, controls });
      }
      for (let c = f.child; c; c = c.sibling) stack.push(c);
    }
    return out;
  }

  window.acstackMeasure = { run, snapshot, jiggle, settle, interaction, controls, prepare, instances };
  return run(window.ACSTACK_MEASURE_OPTIONS || {});
})();
